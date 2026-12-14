import { PermissionsAndroid, Platform, type Permission } from 'react-native';

export type VoicePermissions = {
  microphone: boolean;
  /** Android 12+: needed to route audio to a Bluetooth intercom. */
  bluetooth: boolean;
  /** Android 13+: needed to show the foreground service notification. */
  notifications: boolean;
};

/**
 * Asks for everything a ride voice session needs, up front and while the app
 * is in the foreground (Android 14 refuses to start a microphone foreground
 * service before RECORD_AUDIO is granted). iOS prompts for the microphone on
 * first capture; Bluetooth routing needs no permission there.
 */
export async function ensureVoicePermissions(): Promise<VoicePermissions> {
  if (Platform.OS !== 'android') {
    return { microphone: true, bluetooth: true, notifications: true };
  }

  const P = PermissionsAndroid.PERMISSIONS;
  const api = typeof Platform.Version === 'number' ? Platform.Version : 0;
  const wanted: Permission[] = [P.RECORD_AUDIO];
  if (api >= 31) {
    wanted.push(P.BLUETOOTH_CONNECT);
  }
  if (api >= 33) {
    wanted.push(P.POST_NOTIFICATIONS);
  }

  const result = await PermissionsAndroid.requestMultiple(wanted);
  const granted = (permission: Permission, minApi: number) =>
    api < minApi || result[permission] === PermissionsAndroid.RESULTS.GRANTED;

  return {
    microphone: granted(P.RECORD_AUDIO, 0),
    bluetooth: granted(P.BLUETOOTH_CONNECT, 31),
    notifications: granted(P.POST_NOTIFICATIONS, 33),
  };
}
