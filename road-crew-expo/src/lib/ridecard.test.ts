import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  buildCard,
  cardFilename,
  MAP,
  routePath,
  thin,
  type CardPoint,
} from './ridecard.ts';

const labels = {
  distance: 'MESAFE',
  duration: 'SÜRE',
  lean: 'EN ÇOK YATIŞ',
  riders: 'GRUP',
  solo: 'TEK',
};

/** Pulls the coordinates back out of a path so the geometry can be checked. */
function coords(d: string): { x: number; y: number }[] {
  return d
    .split(/(?=[ML])/)
    .map((seg) => seg.slice(1).trim().split(' ').map(Number))
    .map(([x, y]) => ({ x, y }));
}

test('a route is drawn inside the map box and nowhere else', () => {
  const route: CardPoint[] = [
    { lat: 41.0, lng: 29.0 },
    { lat: 41.2, lng: 29.4 },
    { lat: 40.9, lng: 29.9 },
  ];
  const d = routePath(route);
  assert.ok(d);
  for (const p of coords(d)) {
    assert.ok(p.x >= MAP.x - 0.5 && p.x <= MAP.x + MAP.w + 0.5, `x out of box: ${p.x}`);
    assert.ok(p.y >= MAP.y - 0.5 && p.y <= MAP.y + MAP.h + 0.5, `y out of box: ${p.y}`);
  }
});

test('north is up', () => {
  const d = routePath([
    { lat: 40.0, lng: 29.0 },
    { lat: 41.0, lng: 29.0 },
  ]);
  const [south, north] = coords(d!);
  assert.ok(north.y < south.y, 'the northern point must sit higher on the card');
});

test('the aspect ratio survives: a straight road is a line, not a box', () => {
  // Half a degree north, a thousandth east. It is a line.
  const d = routePath([
    { lat: 41.0, lng: 29.0 },
    { lat: 41.5, lng: 29.001 },
  ]);
  const [a, b] = coords(d!);
  assert.ok(
    Math.abs(a.x - b.x) < 2,
    `a north-south road was stretched sideways: ${Math.abs(a.x - b.x)}`,
  );
  // And it is centred rather than jammed against the left edge.
  assert.ok(a.x > MAP.x + MAP.w / 4, 'a narrow route should be centred');
});

test('a ride with no usable track has no path rather than a broken one', () => {
  assert.equal(routePath([]), null);
  assert.equal(routePath([{ lat: 41, lng: 29 }]), null);
  assert.equal(
    routePath([
      { lat: Number.NaN, lng: 29 },
      { lat: 41, lng: 29 },
    ]),
    null,
    'one point left after filtering is not a route',
  );
});

test('a long track is thinned but never loses its end', () => {
  const long: CardPoint[] = Array.from({ length: 14_000 }, (_, i) => ({
    lat: 41 + i / 100_000,
    lng: 29,
  }));
  const thinned = thin(long, 600);
  assert.ok(thinned.length <= 601, `still ${thinned.length} points`);
  assert.deepEqual(thinned[thinned.length - 1], long[long.length - 1]);
  assert.deepEqual(thinned[0], long[0]);
  // A short track is left alone.
  assert.equal(thin(long.slice(0, 10), 600).length, 10);
});

test('the card carries no speed, and no lean it cannot vouch for', () => {
  const card = buildCard(
    {
      title: 'Riva',
      distance: '124 km',
      duration: '2s 10dk',
      leanDeg: null,
      riders: 1,
      date: '2026-09-20',
      route: [],
    },
    labels,
  );
  const shown = card.stats.map((s) => s.label);
  assert.deepEqual(shown, ['MESAFE', 'SÜRE', 'GRUP']);
  assert.ok(
    !shown.some((l) => /hız|speed|km\/s|mph/i.test(l)),
    'nothing on the card may be a speed',
  );
  assert.equal(card.stats[2].value, 'TEK', 'a solo ride says so rather than "1"');
  assert.equal(card.path, null);
});

test('a calibrated lean angle is a memory of one corner, and it is on the card', () => {
  const card = buildCard(
    {
      title: 'Ağva',
      distance: '210 km',
      duration: '3s',
      leanDeg: 38.4,
      riders: 6,
      date: '2026-09-20',
      route: [],
    },
    labels,
  );
  assert.deepEqual(card.stats[2], { label: 'EN ÇOK YATIŞ', value: '38°' });
  assert.equal(card.stats[3].value, '6');
});

test('the filename survives a Turkish title', () => {
  assert.equal(cardFilename('Şile Ağva Turu', '2026-09-20'), 'sile-agva-turu-20260920.png');
  assert.equal(cardFilename('///', '2026-09-20'), 'ride-20260920.png');
});
