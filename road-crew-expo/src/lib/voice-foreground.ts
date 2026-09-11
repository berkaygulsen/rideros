import notifee, {
  AndroidForegroundServiceType,
  AndroidImportance,
} from '@notifee/react-native';
import { Platform } from 'react-native';

/**
 * Android microphone foreground service for ride voice.
 *
 * Without it Android 14+ cuts the microphone as soon as the screen locks.
 * The manifest side lives in plugins/withVoiceForegroundService.js.
 * Start it from the foreground, after RECORD_AUDIO is granted.
 */
const CHANNEL_ID = 'ride-voice';
const NOTIFICATION_ID = 'ride-voice';

let stopRunner: (() => void) | null = null;

if (Platform.OS === 'android') {
  // The service lives as long as this promise is pending.
  notifee.registerForegroundService(
    () =>
      new Promise<void>((resolve) => {
        stopRunner = resolve;
      }),
  );
}

export async function startVoiceForegroundService(text: {
  channelName: string;
  title: string;
  body: string;
}): Promise<void> {
  if (Platform.OS !== 'android') {
    return;
  }
  const channelId = await notifee.createChannel({
    id: CHANNEL_ID,
    name: text.channelName,
    importance: AndroidImportance.LOW,
  });
  await notifee.displayNotification({
    id: NOTIFICATION_ID,
    title: text.title,
    body: text.body,
    android: {
      channelId,
      asForegroundService: true,
      foregroundServiceTypes: [AndroidForegroundServiceType.FOREGROUND_SERVICE_TYPE_MICROPHONE],
      ongoing: true,
      onlyAlertOnce: true,
      pressAction: { id: 'default' },
    },
  });
}

export async function stopVoiceForegroundService(): Promise<void> {
  if (Platform.OS !== 'android') {
    return;
  }
  stopRunner?.();
  stopRunner = null;
  await notifee.stopForegroundService();
  await notifee.cancelNotification(NOTIFICATION_ID);
}
