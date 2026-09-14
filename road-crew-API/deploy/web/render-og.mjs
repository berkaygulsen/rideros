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

const targets = [
  { svg: path.join(here, 'og.svg'), out: path.join(here, 'og.png'), width: 1200, height: 630 },
  {
    svg: path.join(expo, 'assets/brand/rider-os-icon.svg'),
    out: path.join(here, 'icon-180.png'),
    width: 180,
    height: 180,
  },
];

for (const { svg, out, width, height } of targets) {
  await sharp(await readFile(svg), { density: 300 })
    .resize(width, height, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png()
    .toFile(out);
  console.log(`${path.basename(out)}  ${width}x${height}`);
}
