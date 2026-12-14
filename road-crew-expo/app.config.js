// app.json stays the source of truth; this only injects what cannot be a
// literal there. The Android Google Maps key is per-environment and must not
// be committed, so it comes from the environment (EAS secret in CI, .env
// locally). iOS uses Apple Maps and needs no key.
const config = require('./app.json');

module.exports = () => {
  const expo = { ...config.expo };
  const apiKey = process.env.GOOGLE_MAPS_API_KEY;
  if (apiKey) {
    expo.android = {
      ...expo.android,
      config: { ...expo.android.config, googleMaps: { apiKey } },
    };
  }
  return { ...config, expo };
};
