#!/usr/bin/env node
/**
 * Moves the user-facing version in app.json on for the next release.
 *
 * EAS increments the build number on every build, but its autoIncrement does
 * not touch the version string, so 1.0.1 -> 1.0.2 happens here. Run it before
 * `eas build`; the build number keeps climbing on its own either way.
 *
 *   node scripts/bump-version.mjs          1.0.1 -> 1.0.2
 *   node scripts/bump-version.mjs minor    1.0.2 -> 1.1.0
 *   node scripts/bump-version.mjs major    1.1.0 -> 2.0.0
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const APP_JSON = join(dirname(fileURLToPath(import.meta.url)), '..', 'app.json');
const PART = process.argv[2] ?? 'patch';

if (!['patch', 'minor', 'major'].includes(PART)) {
  console.error(`Unknown part "${PART}". Use patch, minor or major.`);
  process.exit(1);
}

const raw = readFileSync(APP_JSON, 'utf8');
const config = JSON.parse(raw);
const current = config.expo.version;

const parts = current.split('.').map(Number);
if (parts.length !== 3 || parts.some((n) => !Number.isInteger(n) || n < 0)) {
  console.error(`app.json version "${current}" is not major.minor.patch.`);
  process.exit(1);
}

const [major, minor, patch] = parts;
const next =
  PART === 'major'
    ? `${major + 1}.0.0`
    : PART === 'minor'
      ? `${major}.${minor + 1}.0`
      : `${major}.${minor}.${patch + 1}`;

// Rewritten rather than re-serialised: app.json is hand-edited and a JSON
// round trip would reformat every line it touches into one diff.
const updated = raw.replace(`"version": "${current}"`, `"version": "${next}"`);
if (updated === raw) {
  console.error(`Could not find "version": "${current}" in app.json.`);
  process.exit(1);
}
writeFileSync(APP_JSON, updated);

console.log(`${current} -> ${next}`);
