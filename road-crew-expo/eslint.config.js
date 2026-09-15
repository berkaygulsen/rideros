// https://docs.expo.dev/guides/using-eslint/
const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');
const globals = require('globals');

module.exports = defineConfig([
  expoConfig,
  {
    ignores: ['dist/*', '.expo/*', 'android/*', 'ios/*'],
  },
  {
    // Build-time scripts and config plugins run in Node, not in the app.
    files: ['scripts/**/*.js', 'scripts/**/*.mjs', 'plugins/**/*.js', '*.config.js', 'app.config.js'],
    languageOptions: { globals: globals.node },
  },
]);
