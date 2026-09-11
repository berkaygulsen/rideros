import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

/**
 * Supabase session storage backed by Keychain / Android Keystore.
 *
 * A session JSON is larger than SecureStore's ~2 KB value limit, so values
 * are split into chunks: `<key>.n` holds the chunk count, `<key>.<i>` the parts.
 * Sessions saved to AsyncStorage by older builds are moved over on first read.
 *
 * AFTER_FIRST_UNLOCK: the token must stay readable while the phone is locked
 * mid-ride, otherwise background token refresh and voice reconnect fail.
 */
const CHUNK_SIZE = 1800;

const options: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK,
};

const countKey = (key: string) => `${key}.n`;
const chunkKey = (key: string, index: number) => `${key}.${index}`;

async function readCount(key: string): Promise<number | null> {
  const raw = await SecureStore.getItemAsync(countKey(key), options);
  if (raw == null) {
    return null;
  }
  const n = Number(raw);
  return Number.isInteger(n) && n >= 0 ? n : null;
}

async function deleteChunks(key: string, from: number, to: number): Promise<void> {
  for (let i = from; i < to; i += 1) {
    await SecureStore.deleteItemAsync(chunkKey(key, i), options);
  }
}

const secureStorage = {
  async getItem(key: string): Promise<string | null> {
    const count = await readCount(key);
    if (count == null) {
      const legacy = await AsyncStorage.getItem(key);
      if (legacy != null) {
        await secureStorage.setItem(key, legacy);
        await AsyncStorage.removeItem(key);
      }
      return legacy;
    }
    const parts: string[] = [];
    for (let i = 0; i < count; i += 1) {
      const part = await SecureStore.getItemAsync(chunkKey(key, i), options);
      if (part == null) {
        return null;
      }
      parts.push(part);
    }
    return parts.join('');
  },

  async setItem(key: string, value: string): Promise<void> {
    const previous = (await readCount(key)) ?? 0;
    const count = Math.max(1, Math.ceil(value.length / CHUNK_SIZE));
    for (let i = 0; i < count; i += 1) {
      await SecureStore.setItemAsync(
        chunkKey(key, i),
        value.slice(i * CHUNK_SIZE, (i + 1) * CHUNK_SIZE),
        options,
      );
    }
    await SecureStore.setItemAsync(countKey(key), String(count), options);
    await deleteChunks(key, count, previous);
  },

  async removeItem(key: string): Promise<void> {
    const count = (await readCount(key)) ?? 0;
    await deleteChunks(key, 0, count);
    await SecureStore.deleteItemAsync(countKey(key), options);
    await AsyncStorage.removeItem(key);
  },
};

// SecureStore has no web implementation; the web build keeps AsyncStorage.
export const sessionStorage = Platform.OS === 'web' ? AsyncStorage : secureStorage;
