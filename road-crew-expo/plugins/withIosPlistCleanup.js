// Removes Info.plist usage strings that dependencies add but the app never
// needs. Shipping a permission we do not use invites App Review questions.
//
// - NSCameraUsageDescription comes from @config-plugins/react-native-webrtc.
//   Bring it back (with a real description) when the QR scanner lands.
// - NSFaceIDUsageDescription comes from expo-secure-store, which only needs
//   biometrics when a value is stored with requireAuthentication.
const { withInfoPlist } = require('expo/config-plugins');

const UNUSED_KEYS = ['NSCameraUsageDescription', 'NSFaceIDUsageDescription'];

module.exports = function withIosPlistCleanup(config) {
  return withInfoPlist(config, (mod) => {
    for (const key of UNUSED_KEYS) {
      delete mod.modResults[key];
    }
    return mod;
  });
};
