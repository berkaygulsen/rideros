#!/usr/bin/env node
// Turns raw simulator captures into store-ready marketing screenshots.
//
//   node scripts/store-shots.mjs <manifest.json>
//
// The captures go in untouched, only scaled: Apple rejects screenshots that do
// not accurately show the app, so the UI is never redrawn or repainted. What
// this adds around it is a headline, a device frame and a background.
//
// Two canvases, because the stores disagree about shape:
//   App Store  1284 x 2778  (6.5", also accepted for 6.7")
//   Play Store 1080 x 1920  (9:16, the tallest ratio Play allows)
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';

const CANVASES = [
  { name: 'appstore', width: 1284, height: 2778 },
  { name: 'play', width: 1080, height: 1920 },
];

const BG = '#0a0c0f';
const ACCENT = '#ff6a00';
const TEXT = '#f4f6f8';
const MUTED = '#98a2b3';
const FONT = "-apple-system, BlinkMacSystemFont, 'Helvetica Neue', Helvetica, Arial, sans-serif";

const escape = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Wraps by character budget; the font is known and the headlines are short. */
function wrap(text, perLine) {
  const lines = [];
  let line = '';
  for (const word of text.split(' ')) {
    if ((line + ' ' + word).trim().length > perLine && line) {
      lines.push(line);
      line = word;
    } else {
      line = (line + ' ' + word).trim();
    }
  }
  if (line) lines.push(line);
  return lines;
}

/** The ground every slide sits on: night, one warm light, a road going past. */
function background(width, height) {
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
  <defs>
    <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#161d2b"/>
      <stop offset="45%" stop-color="${BG}"/>
      <stop offset="100%" stop-color="#06080b"/>
    </linearGradient>
    <radialGradient id="lamp" cx="0.5" cy="0.06" r="0.75">
      <stop offset="0%" stop-color="${ACCENT}" stop-opacity="0.30"/>
      <stop offset="55%" stop-color="${ACCENT}" stop-opacity="0.07"/>
      <stop offset="100%" stop-color="${ACCENT}" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="floor" cx="0.5" cy="1" r="0.7">
      <stop offset="0%" stop-color="#1b2433" stop-opacity="0.55"/>
      <stop offset="100%" stop-color="#1b2433" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="${width}" height="${height}" fill="url(#sky)"/>
  <rect width="${width}" height="${height}" fill="url(#lamp)"/>
  <rect width="${width}" height="${height}" fill="url(#floor)"/>
  <g stroke="#19202e" stroke-width="${Math.max(1, width / 900)}" opacity="0.65">
    <path d="M0 ${height * 0.34}h${width}M0 ${height * 0.68}h${width}"/>
    <path d="M${width * 0.18} 0v${height}M${width * 0.82} 0v${height}"/>
  </g>
  <path d="M${-width * 0.15} ${height * 1.02} C ${width * 0.28} ${height * 0.93}, ${width * 0.34} ${height * 0.8}, ${width * 1.15} ${height * 0.72}"
        fill="none" stroke="${ACCENT}" stroke-width="${width / 260}" stroke-linecap="round"
        stroke-dasharray="${width / 70} ${width / 52}" opacity="0.22"/>
</svg>`);
}

function headline(width, shot) {
  const size = Math.round(width * 0.074);
  const lineHeight = size * 1.12;
  const lines = wrap(shot.headline, 22);

  const rows = lines.map((line, i) => {
    const y = size + i * lineHeight;
    const accent = shot.accent;
    if (accent && line.includes(accent)) {
      const [before, after] = line.split(accent);
      return `<text x="${width / 2}" y="${y}" text-anchor="middle" xml:space="preserve">`
        + `<tspan fill="${TEXT}">${escape(before)}</tspan>`
        + `<tspan fill="${ACCENT}">${escape(accent)}</tspan>`
        + `<tspan fill="${TEXT}">${escape(after)}</tspan></text>`;
    }
    return `<text x="${width / 2}" y="${y}" text-anchor="middle" fill="${TEXT}">${escape(line)}</text>`;
  }).join('\n');

  let height = Math.ceil(lineHeight * lines.length + size * 0.25);
  let sub = '';
  if (shot.sub) {
    const subSize = Math.round(width * 0.033);
    const subLines = wrap(shot.sub, 44);
    sub = subLines.map((line, i) =>
      `<text x="${width / 2}" y="${height + subSize * 1.5 + i * subSize * 1.35}" text-anchor="middle"
             fill="${MUTED}" font-size="${subSize}" font-weight="400">${escape(line)}</text>`).join('\n');
    height += Math.ceil(subSize * 1.5 + subLines.length * subSize * 1.35);
  }

  return {
    height,
    svg: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
  <g font-family="${FONT}" font-size="${size}" font-weight="700" letter-spacing="${-size * 0.025}">
${rows}
  </g>
  <g font-family="${FONT}">
${sub}
  </g>
</svg>`),
  };
}

/** A plain bezel and a soft floor shadow: frame the capture, do not imitate a handset. */
function frame(width, height, radius) {
  const pad = Math.round(width * 0.09);
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width + pad * 2}" height="${height + pad * 2}">
  <defs>
    <filter id="glow" x="-30%" y="-30%" width="160%" height="160%">
      <feGaussianBlur stdDeviation="${pad * 0.35}"/>
    </filter>
  </defs>
  <rect x="${pad}" y="${pad + pad * 0.18}" width="${width}" height="${height}" rx="${radius}"
        fill="#000" opacity="0.55" filter="url(#glow)"/>
  <rect x="${pad}" y="${pad}" width="${width}" height="${height}" rx="${radius}"
        fill="none" stroke="#39445a" stroke-width="${Math.max(2, width / 300)}"/>
</svg>`);
}

async function compose(canvas, shot, outDir) {
  const { width, height } = canvas;

  const head = headline(width, shot);
  const topGap = Math.round(height * 0.052);

  const src = sharp(shot.file);
  const meta = await src.metadata();
  // The device is wide and bleeds off the bottom edge, the way most store
  // screenshots are laid out: the top of the screen is what sells it.
  const shotWidth = Math.round(width * 0.78);
  const shotHeight = Math.round((meta.height / meta.width) * shotWidth);
  const shotLeft = Math.round((width - shotWidth) / 2);
  const shotTop = topGap + head.height + Math.round(height * 0.045);
  const radius = Math.round(shotWidth * 0.075);

  // The device runs off the bottom of the canvas on the shorter Play shape, so
  // only the part that lands on it is composited: sharp refuses an overhang.
  const visibleHeight = Math.min(shotHeight, height - shotTop);

  const full = await sharp(shot.file)
    .resize(shotWidth, shotHeight)
    .composite([{
      input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${shotWidth}" height="${shotHeight}"><rect width="${shotWidth}" height="${shotHeight}" rx="${radius}" fill="#fff"/></svg>`),
      blend: 'dest-in',
    }])
    .png()
    .toBuffer();
  // A second pass: extract in the same pipeline as composite would crop the
  // input rather than the result.
  const rounded = visibleHeight < shotHeight
    ? await sharp(full).extract({ left: 0, top: 0, width: shotWidth, height: visibleHeight }).png().toBuffer()
    : full;

  const pad = Math.round(shotWidth * 0.09);
  const frameHeight = Math.max(1, Math.min(shotHeight + pad * 2, height - (shotTop - pad)));
  const frameFull = await sharp(frame(shotWidth, shotHeight, radius)).png().toBuffer();
  const framed = frameHeight < shotHeight + pad * 2
    ? await sharp(frameFull).extract({ left: 0, top: 0, width: shotWidth + pad * 2, height: frameHeight }).png().toBuffer()
    : frameFull;

  const out = path.join(outDir, `${canvas.name}-${shot.name}.png`);
  await sharp(background(width, height))
    .composite([
      { input: head.svg, top: topGap, left: 0 },
      { input: framed, top: shotTop - pad, left: shotLeft - pad },
      { input: rounded, top: shotTop, left: shotLeft },
    ])
    .png()
    .toFile(out);
  return out;
}

const manifest = JSON.parse(await readFile(process.argv[2], 'utf8'));
await mkdir(manifest.out, { recursive: true });
for (const shot of manifest.shots) {
  for (const canvas of CANVASES) {
    console.log(await compose(canvas, shot, manifest.out));
  }
}
