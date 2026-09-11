// Android: keep the microphone alive while the ride runs in the background.
//
// Android 14+ blocks background microphone access unless the app runs a
// foreground service of type "microphone". Notifee ships that service
// (app.notifee.core.ForegroundService) declared as "shortService", which
// Android stops after ~3 minutes. This plugin re-declares it as a microphone
// service and adds the permissions it needs. src/lib/voice-foreground.ts
// starts and stops it around a voice session.
const { AndroidConfig, withAndroidManifest } = require('expo/config-plugins');

const NOTIFEE_SERVICE = 'app.notifee.core.ForegroundService';

const PERMISSIONS = [
  'android.permission.FOREGROUND_SERVICE',
  'android.permission.FOREGROUND_SERVICE_MICROPHONE',
  'android.permission.POST_NOTIFICATIONS',
  'android.permission.RECORD_AUDIO',
  'android.permission.BLUETOOTH_CONNECT',
  'android.permission.WAKE_LOCK',
];

function withVoiceForegroundService(config) {
  config = AndroidConfig.Permissions.withPermissions(config, PERMISSIONS);

  return withAndroidManifest(config, (mod) => {
    const manifest = mod.modResults.manifest;
    manifest.$ = manifest.$ || {};
    manifest.$['xmlns:tools'] = 'http://schemas.android.com/tools';

    const app = AndroidConfig.Manifest.getMainApplicationOrThrow(mod.modResults);
    app.service = (app.service || []).filter(
      (service) => service.$['android:name'] !== NOTIFEE_SERVICE,
    );
    app.service.push({
      $: {
        'android:name': NOTIFEE_SERVICE,
        'android:exported': 'false',
        'android:foregroundServiceType': 'microphone',
        'tools:replace': 'android:foregroundServiceType',
      },
    });
    return mod;
  });
}

module.exports = withVoiceForegroundService;
