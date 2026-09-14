import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';

import { deletePushToken, registerPushToken } from './api';
import { requireToken } from './session';

const STORED_TOKEN = 'rider-os.push.token';

// A ride notification is worth interrupting for: SOS is the whole point.
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});

function projectId(): string | undefined {
  return (
    Constants.expoConfig?.extra?.eas?.projectId ??
    Constants.easConfig?.projectId
  );
}

/**
 * Asks for permission and hands the Expo token to the API. Silent on failure:
 * push is a convenience, and a rider who declines it still gets every alert
 * on screen while the app is open.
 */
export async function registerForPush(): Promise<void> {
  if (!Device.isDevice) {
    return; // simulators never receive a real token
  }
  const id = projectId();
  if (!id) {
    return;
  }
  try {
    const existing = await Notifications.getPermissionsAsync();
    const granted =
      existing.granted || (await Notifications.requestPermissionsAsync()).granted;
    if (!granted) {
      return;
    }
    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync('ride-alerts', {
        name: 'Ride alerts',
        importance: Notifications.AndroidImportance.HIGH,
        lightColor: '#FF6A00',
      });
    }
    const { data } = await Notifications.getExpoPushTokenAsync({ projectId: id });
    await registerPushToken(await requireToken(), data, Platform.OS === 'ios' ? 'ios' : 'android');
    await AsyncStorage.setItem(STORED_TOKEN, data);
  } catch (error) {
    console.warn('push registration failed', error);
  }
}

/** Called on sign-out so the next owner of this device is not alerted. */
export async function unregisterPush(): Promise<void> {
  const stored = await AsyncStorage.getItem(STORED_TOKEN);
  if (!stored) {
    return;
  }
  await AsyncStorage.removeItem(STORED_TOKEN);
  try {
    await deletePushToken(await requireToken(), stored);
  } catch (error) {
    console.warn('push unregistration failed', error);
  }
}

export type PushPayload = {
  type?: 'sos' | 'ride_started' | 'ride_ended' | 'club_post' | 'club_ride';
  ride_id?: string;
  club_id?: string;
};

export function payloadOf(response: Notifications.NotificationResponse): PushPayload {
  return (response.notification.request.content.data ?? {}) as PushPayload;
}
