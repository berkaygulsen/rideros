#!/usr/bin/env node
// Renders assets/brand/*.svg into every PNG the app ships.
//
// The SVGs in assets/brand/ are the source of truth; the PNGs below are
// generated, so never hand-edit them. Run after changing the logo:
//
//   npm run brand
//
// iOS icons must not carry an alpha channel (App Store Connect rejects them),
// so those are flattened; Android layers keep their transparency.
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

/** @type {{svg: string, out: string, size: number, opaque?: boolean}[]} */
const targets = [
  { svg: 'rider-os-icon.svg', out: 'assets/icon.png', size: 1024, opaque: true },
  { svg: 'rider-os-icon.svg', out: 'assets/images/favicon.png', size: 64, opaque: true },
  { svg: 'rider-os-icon.svg', out: 'assets/brand/preview-icon-512.png', size: 512, opaque: true },
  { svg: 'rider-os-mark-android.svg', out: 'assets/images/android-icon-foreground.png', size: 1024 },
  { svg: 'rider-os-background.svg', out: 'assets/images/android-icon-background.png', size: 1024, opaque: true },
  { svg: 'rider-os-mark-mono.svg', out: 'assets/images/android-icon-monochrome.png', size: 1024 },
  { svg: 'rider-os-mark.svg', out: 'assets/splash-icon.png', size: 512 },
  // iOS 18 home-screen appearances: dark and tinted are composited by the
  // system, so they ship with a transparent background.
  { svg: 'rider-os-mark.svg', out: 'assets/icon-dark.png', size: 1024 },
  { svg: 'rider-os-mark-tinted.svg', out: 'assets/icon-tinted.png', size: 1024 },
  // Android status-bar glyph, one file per density. Android keeps only the
  // alpha channel, so these stay white on transparent.
  { svg: 'rider-os-notification.svg', out: 'assets/notification/mdpi.png', size: 24 },
  { svg: 'rider-os-notification.svg', out: 'assets/notification/hdpi.png', size: 36 },
  { svg: 'rider-os-notification.svg', out: 'assets/notification/xhdpi.png', size: 48 },
  { svg: 'rider-os-notification.svg', out: 'assets/notification/xxhdpi.png', size: 72 },
  { svg: 'rider-os-notification.svg', out: 'assets/notification/xxxhdpi.png', size: 96 },
];

for (const { svg, out, size, opaque } of targets) {
  const source = await readFile(path.join(root, 'assets/brand', svg));
  const outPath = path.join(root, out);
  await mkdir(path.dirname(outPath), { recursive: true });

  let pipeline = sharp(source).resize(size, size);
  // Flattening onto the brand background keeps antialiased edges clean
  // instead of compositing them against black.
  pipeline = opaque ? pipeline.flatten({ background: '#0B0D10' }).removeAlpha() : pipeline.ensureAlpha();

  const info = await pipeline.png({ compressionLevel: 9 }).toFile(outPath);
  console.log(`${out.padEnd(46)} ${info.width}x${info.height}  alpha=${info.channels === 4}`);
}
