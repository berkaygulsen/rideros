// Enforces the Info.plist usage strings for APIs our dependencies link.
//
// Apple's upload check (error 90683) requires a purpose string whenever the
// binary *references* a protected API, even when the app never calls it:
// react-native-webrtc links the camera APIs for its video path, which this app
// does not use. Removing the key gets the build rejected, and the string the
// webrtc config plugin supplies by default is a generic placeholder, so set
// our own text here.
//
// This plugin must stay first in app.json's plugin list: Expo runs the
// last-registered mod first, so registering first means running last and
// winning over the defaults other plugins write.
const { withInfoPlist } = require('expo/config-plugins');

const USAGE_STRINGS = {
  NSCameraUsageDescription:
    'Rider OS uses the camera to scan ride invite QR codes. Group voice is audio only and never uses video.',
};

// expo-secure-store adds this, but the app stores nothing behind biometrics.
// Apple's scan does not flag it today; if a future upload does, give it a
// truthful string here instead of deleting it.
const UNUSED_KEYS = ['NSFaceIDUsageDescription'];

module.exports = function withIosPlistCleanup(config) {
  return withInfoPlist(config, (mod) => {
    Object.assign(mod.modResults, USAGE_STRINGS);
    for (const key of UNUSED_KEYS) {
      delete mod.modResults[key];
    }
    return mod;
  });
};
