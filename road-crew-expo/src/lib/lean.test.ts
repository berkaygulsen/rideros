import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  calibrationFrom,
  CALIBRATION_SPREAD_DEG,
  clampLean,
  G,
  leanDeg,
  LEAN_MIN_SPEED_MS,
  MAX_LEAN_DEG,
  NO_LEAN,
  staticRollDeg,
  trackLean,
  yawRate,
  type Calibration,
  type Motion,
} from './lean.ts';

const UPRIGHT: Calibration = { offsetDeg: 0, at: 0 };

/** A phone standing upright in its cradle, not turning. */
function still(over: Partial<Motion> = {}): Motion {
  return {
    gravity: { x: 0, y: -G, z: 0 },
    rotationRate: { x: 0, y: 0, z: 0 },
    ...over,
  };
}

test('an upright phone reads no roll', () => {
  assert.equal(Math.round(staticRollDeg(still().gravity) ?? NaN), 0);
});

test('gravity swinging to the right reads as a right-hand lean', () => {
  // 30 degrees over: gravity is (sin30, -cos30) * g.
  const gravity = { x: G * 0.5, y: -G * Math.cos(Math.PI / 6), z: 0 };
  assert.equal(Math.round(staticRollDeg(gravity) ?? NaN), 30);
});

test('a phone in free fall has no direction to report', () => {
  assert.equal(staticRollDeg({ x: 0, y: 0, z: 0 }), null);
});

// The reason this file exists. A bike in a steady corner is balanced: the
// accelerometer reads "down" through the bike's own axis and a naive
// implementation shows nearly zero lean at 40 degrees.
test('a balanced corner is read from speed and yaw, not from gravity', () => {
  // 25 m/s (90 km/h) through a bend the bike is yawing at 0.25 rad/s.
  // tan(lean) = 25 * 0.25 / 9.807 = 0.637 -> 32.5 degrees.
  const motion: Motion = {
    // Gravity still points straight "down" the phone, as it does in a
    // balanced corner. A gravity-only reading would say zero here.
    gravity: { x: 0, y: -G, z: 0 },
    rotationRate: { x: 0, y: -0.25, z: 0 },
    speedMs: 25,
  };
  assert.equal(Math.round(staticRollDeg(motion.gravity) ?? NaN), 0, 'the trap this avoids');
  const lean = leanDeg(motion, UPRIGHT);
  assert.ok(lean != null);
  assert.equal(Math.round(lean), 33);
});

test('the yaw axis is found from gravity, so the mount angle does not matter', () => {
  // The same bend, with the phone clamped on its side: gravity along -x,
  // and the bike's vertical axis therefore the phone's x axis.
  const sideways: Motion = {
    gravity: { x: -G, y: 0, z: 0 },
    rotationRate: { x: -0.25, y: 0, z: 0 },
    speedMs: 25,
  };
  assert.equal(Math.round(leanDeg(sideways, UPRIGHT) ?? NaN), 33);
});

test('a left-hand bend leans left', () => {
  const motion: Motion = {
    gravity: { x: 0, y: -G, z: 0 },
    rotationRate: { x: 0, y: 0.25, z: 0 },
    speedMs: 25,
  };
  const lean = leanDeg(motion, UPRIGHT);
  assert.ok(lean != null && lean < 0, `expected a left lean, got ${lean}`);
});

test('yaw is null when there is no gravity to project onto', () => {
  assert.equal(yawRate({ gravity: { x: 0, y: 0, z: 0 }, rotationRate: { x: 1, y: 1, z: 1 } }), null);
});

// Below walking pace v*omega means nothing, and a bike being wheeled really
// is leaning, so the static reading takes over.
test('at a standstill the tilt of the phone is the answer', () => {
  const tipped: Motion = {
    gravity: { x: G * 0.5, y: -G * Math.cos(Math.PI / 6), z: 0 },
    rotationRate: { x: 0, y: 2, z: 0 },
    speedMs: 0,
  };
  assert.equal(Math.round(leanDeg(tipped, UPRIGHT) ?? NaN), 30);
});

test('a fix with no speed falls back to the static reading', () => {
  const tipped: Motion = {
    gravity: { x: G * 0.5, y: -G * Math.cos(Math.PI / 6), z: 0 },
    rotationRate: { x: 0, y: 0, z: 0 },
  };
  assert.equal(Math.round(leanDeg(tipped, UPRIGHT) ?? NaN), 30);
});

test('just under the speed floor still uses the static reading', () => {
  const motion: Motion = {
    gravity: { x: 0, y: -G, z: 0 },
    rotationRate: { x: 0, y: -0.25, z: 0 },
    speedMs: LEAN_MIN_SPEED_MS - 0.1,
  };
  assert.equal(Math.round(leanDeg(motion, UPRIGHT) ?? NaN), 0);
});

// The product rule: an uncalibrated angle is a lie, and a lie is worse than
// a gap. Nothing may quietly substitute zero.
test('without calibration there is no angle at all', () => {
  assert.equal(leanDeg(still({ speedMs: 25 }), null), null);
});

test('the mount offset comes out of the static reading', () => {
  const cradle: Calibration = { offsetDeg: 20, at: 0 };
  // The phone reads 30 in a cradle that reads 20 standing still: 10 of lean.
  const motion: Motion = {
    gravity: { x: G * 0.5, y: -G * Math.cos(Math.PI / 6), z: 0 },
    rotationRate: { x: 0, y: 0, z: 0 },
    speedMs: 0,
  };
  assert.equal(Math.round(leanDeg(motion, cradle) ?? NaN), 10);
});

test('calibration averages a steady hold', () => {
  const samples = Array.from({ length: 40 }, (_, i) => 20 + (i % 2 === 0 ? 0.5 : -0.5));
  const cal = calibrationFrom(samples, 1234);
  assert.ok(cal);
  assert.equal(Math.round(cal.offsetDeg), 20);
  assert.equal(cal.at, 1234);
});

// A rider who calibrates while still rolling gets told to do it again rather
// than given an offset that poisons every angle for the rest of the ride.
test('calibration refuses readings that wandered', () => {
  const wandering = Array.from({ length: 40 }, (_, i) => i * (CALIBRATION_SPREAD_DEG / 10));
  assert.equal(calibrationFrom(wandering, 0), null);
});

test('calibration refuses too few samples', () => {
  assert.equal(calibrationFrom([1, 1, 1], 0), null);
});

test('a phone off its mount clamps rather than reporting a hundred degrees', () => {
  assert.equal(clampLean(140), MAX_LEAN_DEG);
  assert.equal(clampLean(-140), -MAX_LEAN_DEG);
  assert.equal(clampLean(NaN), 0);
});

test('the maxima keep each side separately', () => {
  let maxima = NO_LEAN;
  for (const deg of [10, -35, 22, -8, 41, null, NaN]) {
    maxima = trackLean(maxima, deg as number | null);
  }
  assert.deepEqual(maxima, { leftDeg: 35, rightDeg: 41 });
});
