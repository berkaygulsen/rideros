// Rasterises the social preview card and the apple-touch-icon.
//
// The API repo has no node_modules, so borrow sharp from the app repo:
//
//   node --experimental-default-type=module \
//     --input-type=module deploy/web/render-og.mjs      # from road-crew-API
//
// In practice:
//   NODE_PATH=../road-crew-expo/node_modules node deploy/web/render-og.mjs
//
// og.svg and the app's icon SVG are the source of truth; never hand-edit the PNGs.
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const here = path.dirname(fileURLToPath(import.meta.url));
const expo = path.resolve(here, '../../../road-crew-expo');
const require = createRequire(path.join(expo, 'package.json'));
const sharp = require('sharp');

// The invite cards carry a <!--MARK--> comment where the helmet goes, so the
// traced path stays in mark.svg alone. og.svg keeps its own copy: it is served
// as /og.svg and has to render on its own.
const mark = (await readFile(path.join(here, 'mark.svg'), 'utf8'))
  .replace(/^[\s\S]*?<svg[^>]*>/, '')
  .replace(/<\/svg>\s*$/, '');

const card = (name) => ({
  svg: path.join(here, `${name}.svg`),
  out: path.join(here, `${name}.png`),
  width: 1200,
  height: 630,
});

const targets = [
  card('og'),
  card('og-join'),
  card('og-club'),
  card('og-join-en'),
  card('og-club-en'),
  card('og-partner'),
  card('og-partner-en'),
  card('og-program'),
  card('og-program-en'),
  {
    svg: path.join(expo, 'assets/brand/rider-os-icon.svg'),
    out: path.join(here, 'icon-180.png'),
    width: 180,
    height: 180,
  },
];

for (const { svg, out, width, height } of targets) {
  const source = (await readFile(svg, 'utf8')).replace('<!--MARK-->', mark);
  await sharp(Buffer.from(source), { density: 300 })
    .resize(width, height, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png()
    .toFile(out);
  console.log(`${path.basename(out)}  ${width}x${height}`);
}
