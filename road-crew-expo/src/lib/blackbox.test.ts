import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  EMPTY_RING,
  fromSamples,
  MAX_FRAMES,
  push,
  snapshot,
  toCSV,
  WINDOW_MS,
  type Ring,
} from './blackbox.ts';

/** Fills the ring at four hertz for a number of seconds. */
function record(seconds: number, fromMs = 0): Ring {
  let ring = EMPTY_RING;
  for (let t = 0; t < seconds * 1000; t += 250) {
    ring = push(ring, { t: fromMs + t, speed: 25, lean: 10, lat: 41, lng: 29 });
  }
  return ring;
}

test('the ring keeps the last minute and no more', () => {
  const ring = record(300);
  const span = ring.frames[ring.frames.length - 1].t - ring.frames[0].t;
  assert.ok(span <= WINDOW_MS, `kept ${span} ms`);
  assert.ok(span >= WINDOW_MS - 500, `only kept ${span} ms`);
});

test('a runaway clock cannot turn the ring into a leak', () => {
  // Every frame at the same instant: the window filter keeps all of them, so
  // the frame cap is the only thing standing between this and a memory leak.
  let ring = EMPTY_RING;
  for (let i = 0; i < MAX_FRAMES * 3; i += 1) {
    ring = push(ring, { t: 1000, speed: i });
  }
  assert.equal(ring.frames.length, MAX_FRAMES);
  // The oldest were dropped, not the newest: the seconds nearest the crash
  // are the ones worth keeping.
  assert.equal(ring.frames[ring.frames.length - 1].speed, MAX_FRAMES * 3 - 1);
});

test('pushing does not mutate the ring being uploaded', () => {
  const first = record(10);
  const before = first.frames.length;
  push(first, { t: 10_000, speed: 0 });
  assert.equal(first.frames.length, before);
});

// A recording has to read the same whatever the phone's clock said, so the
// crash is zero and everything before it is negative.
test('the snapshot is rebased on the moment of the crash', () => {
  const ring = record(30);
  const frames = snapshot(ring, 29_750);
  assert.equal(frames[frames.length - 1].t, 0);
  assert.ok(frames[0].t < 0);
  assert.ok(frames.every((frame) => frame.t <= 0));
  assert.ok(frames.every((frame) => frame.t >= -WINDOW_MS));
});

test('the snapshot drops anything after the crash', () => {
  let ring = record(30);
  ring = push(ring, { t: 40_000, speed: 99 });
  const frames = snapshot(ring, 29_750);
  assert.ok(frames.every((frame) => frame.speed !== 99));
});

test('an empty ring snapshots to nothing rather than throwing', () => {
  assert.deepEqual(snapshot(EMPTY_RING, 1000), []);
});

test('the CSV has a header and one row per frame', () => {
  const csv = toCSV([
    { t: -1000, lat: 41.0082, lng: 28.9784, speed: 22.5, lean: 31.24 },
    { t: 0, speed: 0 },
  ]);
  const lines = csv.split('\n');
  assert.equal(lines[0], 't_ms,lat,lng,speed_ms,lean_deg');
  assert.equal(lines[1], '-1000,41.008200,28.978400,22.50,31.2');
  // A missing reading is an empty cell, not a nought: nobody reading this in
  // a claims file should think the bike was upright when the phone simply
  // had not been calibrated.
  assert.equal(lines[2], '0,,,0.00,');
  assert.equal(lines.length, 3);
});

test('samples that came back from the server rebuild cleanly', () => {
  assert.deepEqual(fromSamples([{ t: -1, speed: 2 }, null, { nope: 1 }, 'x']), [
    { t: -1, speed: 2 },
  ]);
  assert.deepEqual(fromSamples('not a list'), []);
  assert.deepEqual(fromSamples(undefined), []);
});
