import Constants, { ExecutionEnvironment } from 'expo-constants';
import { Platform } from 'react-native';

import { env } from './env';

export function isLiveKitNativeAvailable(): boolean {
  if (Platform.OS === 'web') {
    return false;
  }
  if (Constants.executionEnvironment === ExecutionEnvironment.StoreClient) {
    return false;
  }
  if (Constants.appOwnership === 'expo') {
    return false;
  }
  return true;
}

export function registerLiveKitGlobals(): void {
  if (!isLiveKitNativeAvailable()) {
    return;
  }
  // Lazy: the native module is missing in Expo Go and on web.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { registerGlobals } = require('@livekit/react-native') as {
    registerGlobals: () => void;
  };
  registerGlobals();
}

/** Go often returns ws://localhost; a physical device cannot use that. */
export function resolveLiveKitUrl(apiUrl: string | undefined): string {
  const fallback = env.livekitUrl;
  if (!apiUrl) {
    return fallback;
  }
  try {
    const parsed = new URL(apiUrl.replace(/^ws/i, 'http'));
    if (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1') {
      return fallback || apiUrl;
    }
  } catch {
    return fallback || apiUrl;
  }
  return apiUrl;
}
