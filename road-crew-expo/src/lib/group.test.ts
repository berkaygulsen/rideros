import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  formation,
  maxSpeed,
  metresBetween,
  routeLengthM,
  type Positioned,
} from './group.ts';

/** One degree of latitude is a shade over 111 km everywhere. */
const rider = (
  user_id: string,
  lat: number,
  lng: number,
  extra: Partial<Positioned> = {},
): Positioned => ({ user_id, lat, lng, online: true, ...extra });

test('distance matches the known length of a degree of latitude', () => {
  const metres = metresBetween(rider('a', 41, 29), rider('b', 42, 29));
  assert.ok(Math.abs(metres - 111_195) < 50, `got ${metres}`);
});

test('a lone rider has no formation', () => {
  const result = formation([rider('a', 41.1, 29.05, { heading: 0 })]);
  assert.deepEqual(result, { spreadM: 0, frontId: null, behindM: {} });
});

test('spread is the widest gap in the group, not the gap to the front', () => {
  // Three riders strung out along a meridian: a at the back, c at the front.
  const result = formation([
    rider('a', 41.0, 29.0, { heading: 0 }),
    rider('b', 41.005, 29.0, { heading: 0 }),
    rider('c', 41.01, 29.0, { heading: 0 }),
  ]);
  assert.ok(Math.abs(result.spreadM - 1112) < 20, `spread ${result.spreadM}`);
});

test('the front rider is the one furthest along the way everyone is pointing', () => {
  const heading = 0; // due north
  const result = formation([
    rider('back', 41.0, 29.0, { heading }),
    rider('front', 41.01, 29.0, { heading }),
  ]);
  assert.equal(result.frontId, 'front');
  assert.equal(result.behindM.front, 0);
  assert.ok(Math.abs(result.behindM.back - 1112) < 20, `back ${result.behindM.back}`);
});

test('riding south flips which end of the line leads', () => {
  const heading = 180;
  const result = formation([
    rider('north', 41.01, 29.0, { heading }),
    rider('south', 41.0, 29.0, { heading }),
  ]);
  assert.equal(result.frontId, 'south');
  assert.equal(result.behindM.south, 0);
});

test('a stale rider is left out of every figure', () => {
  const result = formation([
    rider('a', 41.0, 29.0, { heading: 0 }),
    rider('b', 41.001, 29.0, { heading: 0 }),
    rider('lost', 41.5, 29.0, { heading: 0, online: false }),
  ]);
  assert.ok(result.spreadM < 200, `spread ${result.spreadM}`);
  assert.equal('lost' in result.behindM, false);
});

test('without a heading there is a spread but nobody is called the leader', () => {
  const result = formation([rider('a', 41.0, 29.0), rider('b', 41.01, 29.0)]);
  assert.ok(result.spreadM > 1000);
  assert.equal(result.frontId, null);
  assert.deepEqual(result.behindM, {});
});

test('riders pointing opposite ways are not given a front', () => {
  const result = formation([
    rider('a', 41.0, 29.0, { heading: 0 }),
    rider('b', 41.01, 29.0, { heading: 180 }),
  ]);
  assert.ok(result.spreadM > 1000);
  assert.equal(result.frontId, null);
});

test('a rider ahead of the pack is never reported as behind it', () => {
  // b overshot the turn and sits past the front along the travel axis.
  const result = formation([
    rider('a', 41.0, 29.0, { heading: 90 }),
    rider('b', 41.0, 29.01, { heading: 90 }),
  ]);
  assert.equal(result.frontId, 'b');
  assert.ok(Object.values(result.behindM).every((m) => m >= 0));
});

test('max speed comes out of the saved track, in metres per second', () => {
  // 0.001 degrees of latitude is about 111 m; over 10 s that is ~11 m/s.
  const route = [
    { lat: 41.0, lng: 29.0, ts: '2026-09-20T08:00:00Z' },
    { lat: 41.001, lng: 29.0, ts: '2026-09-20T08:00:10Z' },
    { lat: 41.004, lng: 29.0, ts: '2026-09-20T08:00:20Z' },
  ];
  const speed = maxSpeed(route);
  assert.ok(speed != null);
  // The fast leg is 333 m in 10 s.
  assert.ok(Math.abs(speed - 33.3) < 1, `got ${speed}`);
});

test('max speed ignores a fix that teleports', () => {
  const route = [
    { lat: 41.0, lng: 29.0, ts: '2026-09-20T08:00:00Z' },
    { lat: 48.0, lng: 29.0, ts: '2026-09-20T08:00:10Z' },
    { lat: 41.001, lng: 29.0, ts: '2026-09-20T08:00:20Z' },
  ];
  assert.equal(maxSpeed(route), undefined);
});

test('max speed needs a long enough gap to divide by', () => {
  const route = [
    { lat: 41.0, lng: 29.0, ts: '2026-09-20T08:00:00Z' },
    { lat: 41.0005, lng: 29.0, ts: '2026-09-20T08:00:01Z' },
  ];
  assert.equal(maxSpeed(route), undefined);
});

test('an empty or single-point track has no speed to report', () => {
  assert.equal(maxSpeed([]), undefined);
  assert.equal(maxSpeed([{ lat: 41, lng: 29, ts: '2026-09-20T08:00:00Z' }]), undefined);
});

test('a route is as long as the ground under it', () => {
  // Two legs of a known length: the figure a rider watches while they pick
  // the two ends of a new segment, and the one the server measures again.
  const a = { lat: 41.0, lng: 29.0 };
  const b = { lat: 41.0, lng: 29.02 };
  const c = { lat: 41.02, lng: 29.02 };
  const expected = metresBetween(a, b) + metresBetween(b, c);
  assert.ok(Math.abs(routeLengthM([a, b, c]) - expected) < 0.001);
  assert.equal(routeLengthM([]), 0);
  assert.equal(routeLengthM([a]), 0, 'one fix is a place, not a road');
});
