#!/usr/bin/env node
// Guards the native configuration that is easy to break silently and only
// shows up as a failed ride (or an App Review rejection).
//
// Uses `expo config --type introspect`, so it needs no native build.
const { execFileSync } = require('node:child_process');

const out = execFileSync('npx', ['expo', 'config', '--type', 'introspect', '--json'], {
  encoding: 'utf8',
  env: { ...process.env, EXPO_NO_DOTENV: '1' },
  maxBuffer: 64 * 1024 * 1024,
});
const config = JSON.parse(out.slice(out.indexOf('{')));
const android = config._internal.modResults.android.manifest.manifest;
const plist = config._internal.modResults.ios.infoPlist;
const problems = [];

// --- Android: background voice needs a microphone foreground service ---
const kept = new Set(
  (android['uses-permission'] || [])
    .filter((p) => p.$['tools:node'] !== 'remove')
    .map((p) => p.$['android:name']),
);
const required = [
  'android.permission.RECORD_AUDIO',
  'android.permission.FOREGROUND_SERVICE',
  'android.permission.FOREGROUND_SERVICE_MICROPHONE',
  'android.permission.FOREGROUND_SERVICE_LOCATION',
  'android.permission.ACCESS_FINE_LOCATION',
  'android.permission.POST_NOTIFICATIONS',
  'android.permission.BLUETOOTH_CONNECT',
  'android.permission.CAMERA',
];
const missing = required.filter((p) => !kept.has(p));
if (missing.length) {
  problems.push(`missing Android permissions: ${missing.join(', ')}`);
}

// Permissions dependencies pull in but the app never uses.
const unwanted = ['android.permission.SYSTEM_ALERT_WINDOW'];
const leaked = unwanted.filter((p) => kept.has(p));
if (leaked.length) {
  problems.push(`unused Android permissions are being shipped: ${leaked.join(', ')}`);
}

const service = (android.application[0].service || []).find(
  (s) => s.$['android:name'] === 'app.notifee.core.ForegroundService',
);
if (!service) {
  problems.push('notifee ForegroundService is not declared');
} else {
  if (service.$['android:foregroundServiceType'] !== 'microphone|location') {
    problems.push(
      `foregroundServiceType is ${service.$['android:foregroundServiceType']}, want microphone|location`,
    );
  }
  if (service.$['tools:replace'] !== 'android:foregroundServiceType') {
    problems.push('service must use tools:replace="android:foregroundServiceType"');
  }
}
if (android.$['xmlns:tools'] !== 'http://schemas.android.com/tools') {
  problems.push('Android manifest is missing the tools namespace');
}

// --- Android: the status-bar glyph the foreground service needs ---
const fs = require('node:fs');
const path = require('node:path');
for (const density of ['mdpi', 'hdpi', 'xhdpi', 'xxhdpi', 'xxxhdpi']) {
  const file = path.join(__dirname, '..', 'assets', 'notification', `${density}.png`);
  if (!fs.existsSync(file)) {
    problems.push(`assets/notification/${density}.png is missing (run npm run brand)`);
  }
}

// --- iOS: App Store hygiene ---
if (!plist.NSMicrophoneUsageDescription) {
  problems.push('NSMicrophoneUsageDescription is missing');
}
if (!(plist.UIBackgroundModes || []).includes('audio')) {
  problems.push('UIBackgroundModes must include audio, or voice stops when the screen locks');
}
if (!(plist.UIBackgroundModes || []).includes('location')) {
  problems.push('UIBackgroundModes must include location, or the live map freezes when the screen locks');
}
if (!plist.NSLocationWhenInUseUsageDescription) {
  problems.push('NSLocationWhenInUseUsageDescription is missing');
}
if (!plist.NSLocationAlwaysAndWhenInUseUsageDescription) {
  problems.push('NSLocationAlwaysAndWhenInUseUsageDescription is missing');
}
// Apple rejects uploads without a purpose string for APIs the binary links
// (error 90683), and rejects the dependency's generic placeholder text.
// expo-sensors reads Core Motion for the lean angle and the crash detector.
// Without this string iOS denies the sensor and the review rejects the build.
if (!plist.NSMotionUsageDescription) {
  problems.push('NSMotionUsageDescription is missing; expo-sensors (lean angle, crash detection) needs it');
}

if (!plist.NSCameraUsageDescription) {
  problems.push('NSCameraUsageDescription is missing; Apple rejects the upload (error 90683)');
} else if (plist.NSCameraUsageDescription.includes('$(PRODUCT_NAME)')) {
  problems.push('NSCameraUsageDescription is still the placeholder text from the webrtc plugin');
}
if (plist.NSFaceIDUsageDescription) {
  problems.push('NSFaceIDUsageDescription is back in Info.plist; nothing in the app uses biometrics');
}
if (plist.ITSAppUsesNonExemptEncryption !== false) {
  problems.push('ITSAppUsesNonExemptEncryption should be false (export compliance)');
}
const privacy = config.ios?.privacyManifests?.NSPrivacyAccessedAPITypes;
if (!privacy || privacy.length === 0) {
  problems.push('ios.privacyManifests is missing (required-reason APIs)');
}

if (problems.length) {
  console.error(`Native config check failed:\n- ${problems.join('\n- ')}`);
  process.exit(1);
}
console.log('Native config OK: Android mic foreground service, iOS permissions and privacy manifest.');
