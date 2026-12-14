import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  feed,
  NO_CRASH,
  SENSITIVITY,
  totalG,
  type CrashState,
  type Sample,
} from './crash.ts';

const TH = SENSITIVITY.city;

/**
 * Plays a sequence of samples through and returns the state, so a test reads
 * as the ten seconds it describes rather than as a pile of assignments.
 */
function play(samples: Sample[], th = TH): CrashState {
  return samples.reduce<CrashState>((state, sample) => feed(state, sample, th), NO_CRASH);
}

/** Seconds of a bike riding normally, one sample every 250 ms. */
function riding(fromMs: number, seconds: number, speedMs = 20): Sample[] {
  const out: Sample[] = [];
  for (let t = 0; t < seconds * 1000; t += 250) {
    out.push({ at: fromMs + t, totalG: 1 + (t % 500 === 0 ? 0.4 : -0.3), speedMs });
  }
  return out;
}

/** Seconds of a phone lying on tarmac. */
function lyingStill(fromMs: number, seconds: number): Sample[] {
  const out: Sample[] = [];
  for (let t = 0; t < seconds * 1000; t += 250) {
    out.push({ at: fromMs + t, totalG: 1.01, speedMs: 0 });
  }
  return out;
}

// The one that has to work.
test('impact, then stillness, then a speed of nothing is a crash', () => {
  const state = play([
    ...riding(0, 20),
    { at: 20_000, totalG: 7.2, speedMs: 20 },
    ...lyingStill(20_250, 8),
  ]);
  assert.equal(state.crashed, true);
  assert.ok(state.peakG >= 7);
});

// Each of the three on its own has to do nothing at all, because each of them
// happens on every single ride.
test('an impact alone is a pothole', () => {
  const state = play([
    ...riding(0, 20),
    { at: 20_000, totalG: 7.2, speedMs: 20 },
    ...riding(20_250, 20),
  ]);
  assert.equal(state.crashed, false);
});

test('stopping alone is a red light', () => {
  const state = play([...riding(0, 20), ...lyingStill(20_000, 30)]);
  assert.equal(state.crashed, false);
});

test('stillness alone is a phone left on a bench', () => {
  const state = play(lyingStill(0, 60));
  assert.equal(state.crashed, false);
});

// The gate: the bike has to have been going somewhere. Otherwise dropping the
// phone while clipping it into the cradle rings the rider's mother.
test('dropping the phone in a car park is not a crash', () => {
  const state = play([
    { at: 0, totalG: 1, speedMs: 0 },
    { at: 500, totalG: 9.5, speedMs: 0 },
    ...lyingStill(1000, 20),
  ]);
  assert.equal(state.crashed, false);
});

// The most important false negative to avoid ruling in: a rider who picks the
// bike up and rides away was fine, and the state has to let go of the impact.
test('riding away after a bump forgets it', () => {
  const state = play([
    ...riding(0, 20),
    { at: 20_000, totalG: 7.2, speedMs: 20 },
    { at: 20_250, totalG: 1, speedMs: 0.5 },
    { at: 21_000, totalG: 1, speedMs: 0.5 },
    ...riding(22_000, 20),
  ]);
  assert.equal(state.crashed, false);
  assert.equal(state.impactAt, null);
});

// A bump well before a stop is a bump and then a stop, not a crash.
test('the window closes on an impact nothing followed', () => {
  const state = play([
    ...riding(0, 10),
    { at: 10_000, totalG: 7.2, speedMs: 20 },
    ...riding(10_250, 20),
    ...lyingStill(31_000, 20),
  ]);
  assert.equal(state.crashed, false);
});

// A bike sliding down a road bounces several times; the clock has to run from
// the last of them, not the first, or the stillness test passes while the
// bike is still moving.
test('a second bounce restarts the stillness clock', () => {
  const state = play([
    ...riding(0, 20),
    { at: 20_000, totalG: 7.2, speedMs: 20 },
    { at: 21_000, totalG: 3.5, speedMs: 0 },
    { at: 23_000, totalG: 2.9, speedMs: 0 },
    // Only five seconds of quiet after the last bounce: not enough yet.
    ...lyingStill(23_250, 5),
  ]);
  assert.equal(state.crashed, false);

  const later = [
    ...riding(0, 20),
    { at: 20_000, totalG: 7.2, speedMs: 20 },
    { at: 21_000, totalG: 3.5, speedMs: 0 },
    { at: 23_000, totalG: 2.9, speedMs: 0 },
    ...lyingStill(23_250, 8),
  ];
  assert.equal(play(later).crashed, true);
});

// Sensitivity is a setting because the same 4 g is a disaster in traffic and
// a Tuesday on a gravel track.
test('the same landing is a crash in the city and not on a trail', () => {
  const landing: Sample[] = [
    ...riding(0, 20, 8),
    { at: 20_000, totalG: 5.5, speedMs: 8 },
    ...lyingStill(20_250, 12),
  ];
  assert.equal(play(landing, SENSITIVITY.city).crashed, true);
  assert.equal(play(landing, SENSITIVITY.trail).crashed, false);
});

test('a track day takes a great deal of convincing', () => {
  const off: Sample[] = [
    ...riding(0, 20, 40),
    { at: 20_000, totalG: 8, speedMs: 40 },
    ...lyingStill(20_250, 15),
  ];
  assert.equal(play(off, SENSITIVITY.closed).crashed, false);
});

// Once it has fired it stays fired: the countdown owns what happens next, and
// a state machine that un-crashes itself would cancel the alarm.
test('a crash does not un-crash', () => {
  const crashed = play([
    ...riding(0, 20),
    { at: 20_000, totalG: 7.2, speedMs: 20 },
    ...lyingStill(20_250, 8),
  ]);
  const after = feed(crashed, { at: 40_000, totalG: 1, speedMs: 25 }, TH);
  assert.equal(after.crashed, true);
});

test('totalG is one for a phone sitting on a table', () => {
  assert.equal(Math.round(totalG(0, -9.80665, 0) * 100) / 100, 1);
  assert.equal(totalG(NaN, 0, 0), 1);
});
