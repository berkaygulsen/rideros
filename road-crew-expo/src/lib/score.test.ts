import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  countRide,
  eventsPer100km,
  HARSH_BRAKE_MS2,
  MAX_GAP_MS,
  MIN_SCORED_M,
  MAX_PLAUSIBLE_MS,
  NO_COUNTS,
  safetyScore,
  scoreBand,
  type SpeedSample,
} from './score.ts';

/** A stretch at a constant speed, one fix every second. */
function cruise(fromMs: number, seconds: number, speedMs: number): SpeedSample[] {
  return Array.from({ length: seconds }, (_, i) => ({
    at: fromMs + i * 1000,
    speedMs,
  }));
}

test('a smooth ride counts nothing', () => {
  const counts = countRide(cruise(0, 600, 25));
  assert.equal(counts.harshBrakes, 0);
  assert.equal(counts.harshAccels, 0);
  assert.ok(counts.movingM > 14_000);
});

test('a hard brake is counted once', () => {
  const counts = countRide([
    ...cruise(0, 60, 25),
    { at: 60_000, speedMs: 25 },
    { at: 61_000, speedMs: 20 },
  ]);
  assert.equal(counts.harshBrakes, 1);
});

test('a snatched throttle is counted separately', () => {
  const counts = countRide([
    { at: 0, speedMs: 10 },
    { at: 1000, speedMs: 14 },
  ]);
  assert.equal(counts.harshAccels, 1);
  assert.equal(counts.harshBrakes, 0);
});

// Rolling to a stop from walking pace looks violent as a rate and is not.
test('coming to a stop from a crawl is not a harsh brake', () => {
  const counts = countRide([
    { at: 0, speedMs: 3 },
    { at: 500, speedMs: 0 },
  ]);
  assert.equal(counts.harshBrakes, 0);
});

// A rider who goes through a tunnel comes out with a five-minute gap in their
// fixes. Comparing across it would hand them a terrible score for nothing.
test('a gap in the fixes is not an acceleration', () => {
  const counts = countRide([
    { at: 0, speedMs: 30 },
    { at: MAX_GAP_MS + 1000, speedMs: 0 },
  ]);
  assert.deepEqual(counts, NO_COUNTS);
});

test('a brake exactly at the threshold counts', () => {
  const counts = countRide([
    { at: 0, speedMs: 20 },
    { at: 1000, speedMs: 20 - HARSH_BRAKE_MS2 },
  ]);
  assert.equal(counts.harshBrakes, 1);
});

// Under a couple of kilometres there is nothing to say. A trip to the shops
// with one firm brake in it must not come back as a zero.
test('a very short ride has no score at all', () => {
  const counts = countRide([
    { at: 0, speedMs: 20 },
    { at: 1000, speedMs: 10 },
  ]);
  assert.equal(safetyScore(counts), null);
  assert.equal(eventsPer100km(counts), null);
});

test('a clean hour scores at the top', () => {
  const counts = countRide(cruise(0, 3600, 25));
  assert.ok(counts.movingM > MIN_SCORED_M);
  assert.equal(safetyScore(counts), 100);
});

test('the score falls as the events pile up', () => {
  // An hour at 25 m/s is 90 km. Ten abrupt moments in it is about eleven per
  // hundred kilometres, which should cost real points but not everything.
  const base = cruise(0, 3600, 25);
  const rough: SpeedSample[] = [...base];
  for (let i = 0; i < 10; i += 1) {
    const at = 100_000 + i * 100_000;
    rough.push({ at, speedMs: 25 }, { at: at + 1000, speedMs: 19 });
  }
  rough.sort((a, b) => a.at - b.at);

  const clean = safetyScore(countRide(base));
  const score = safetyScore(countRide(rough));
  assert.ok(score != null && clean != null);
  assert.ok(score < clean, `rough ${score} should be under clean ${clean}`);
  assert.ok(score > 50, `rough ${score} should not be a disaster`);
});

test('the score never leaves 0..100', () => {
  const hopeless: SpeedSample[] = [];
  for (let i = 0; i < 2000; i += 1) {
    hopeless.push({ at: i * 2000, speedMs: 25 }, { at: i * 2000 + 1000, speedMs: 5 });
  }
  const score = safetyScore(countRide(hopeless));
  assert.ok(score != null && score >= 0 && score <= 100, `got ${score}`);
});

test('the bands cover the whole range', () => {
  assert.equal(scoreBand(100), 'smooth');
  assert.equal(scoreBand(85), 'smooth');
  assert.equal(scoreBand(84), 'steady');
  assert.equal(scoreBand(65), 'steady');
  assert.equal(scoreBand(64), 'busy');
  assert.equal(scoreBand(40), 'busy');
  assert.equal(scoreBand(39), 'rough');
  assert.equal(scoreBand(0), 'rough');
});

test('the top speed is tracked, clamped, and scores nothing', () => {
  // A steady 25 m/s cruise with one impossible fix in the middle: the bad
  // sample must not be what takes a rider's month off the board.
  const counts = countRide([
    { at: 0, speedMs: 25 },
    { at: 1000, speedMs: 26 },
    { at: 2000, speedMs: 400 },
    { at: 3000, speedMs: 25 },
  ]);
  assert.equal(counts.topSpeedMs, MAX_PLAUSIBLE_MS);

  const ordinary = countRide(cruise(0, 60, 25));
  assert.equal(ordinary.topSpeedMs, 25);
  // And it is not in the score: the same ride ridden faster scores the same.
  assert.equal(safetyScore(countRide(cruise(0, 600, 12))), 100);
  assert.equal(safetyScore(countRide(cruise(0, 600, 30))), 100);
});
