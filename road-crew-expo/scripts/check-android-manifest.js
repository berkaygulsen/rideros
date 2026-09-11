#!/usr/bin/env node
// Fails if the generated Android manifest loses the microphone foreground
// service. Without it, voice stops when the screen locks on Android 14+.
// Uses `expo config --type introspect`, so no native build is needed.
const { execFileSync } = require('node:child_process');

const out = execFileSync('npx', ['expo', 'config', '--type', 'introspect', '--json'], {
  encoding: 'utf8',
  env: { ...process.env, EXPO_NO_DOTENV: '1' },
  maxBuffer: 64 * 1024 * 1024,
});
const config = JSON.parse(out.slice(out.indexOf('{')));
const manifest = config._internal.modResults.android.manifest.manifest;

const permissions = new Set((manifest['uses-permission'] || []).map((p) => p.$['android:name']));
const required = [
  'android.permission.RECORD_AUDIO',
  'android.permission.FOREGROUND_SERVICE',
  'android.permission.FOREGROUND_SERVICE_MICROPHONE',
  'android.permission.POST_NOTIFICATIONS',
  'android.permission.BLUETOOTH_CONNECT',
];
const missing = required.filter((p) => !permissions.has(p));

const services = manifest.application[0].service || [];
const service = services.find((s) => s.$['android:name'] === 'app.notifee.core.ForegroundService');

const problems = [];
if (missing.length) {
  problems.push(`missing permissions: ${missing.join(', ')}`);
}
if (!service) {
  problems.push('notifee ForegroundService is not declared');
} else {
  if (service.$['android:foregroundServiceType'] !== 'microphone') {
    problems.push(`foregroundServiceType is ${service.$['android:foregroundServiceType']}, want microphone`);
  }
  if (service.$['tools:replace'] !== 'android:foregroundServiceType') {
    problems.push('service must use tools:replace="android:foregroundServiceType"');
  }
}
if (manifest.$['xmlns:tools'] !== 'http://schemas.android.com/tools') {
  problems.push('manifest is missing the tools namespace');
}

if (problems.length) {
  console.error(`Android manifest check failed:\n- ${problems.join('\n- ')}`);
  process.exit(1);
}
console.log('Android manifest OK: microphone foreground service and permissions present.');
