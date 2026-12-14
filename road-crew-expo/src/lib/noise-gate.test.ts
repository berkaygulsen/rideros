import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  HANGOVER_MS,
  MARGIN_DB,
  MIN_SAMPLES,
  SHUT,
  SILENCE_DB,
  feed,
  isOpen,
  thresholdFrom,
  toDb,
} from './noise-gate.ts';

/** `n` readings of the same level, as three seconds of steady wind would give. */
function steady(db: number, n = 60): number[] {
  return Array.from({ length: n }, () => db);
}

test('silence is the floor, full scale is 0 dB', () => {
  assert.equal(toDb(0), SILENCE_DB);
  assert.equal(toDb(1), 0);
  // Half the amplitude is 6 dB down, whatever the platform calls it.
  assert.ok(Math.abs(toDb(0.5) + 6.02) < 0.05);
});

test('the threshold sits a margin over the measured ambience', () => {
  assert.equal(thresholdFrom(steady(-40)), -40 + MARGIN_DB);
});

test('a cough during the measurement does not set the bar', () => {
  // Three seconds of wind with half a second of something loud in it.
  const samples = [...steady(-40, 55), ...steady(-10, 10)];
  const threshold = thresholdFrom(samples) as number;
  assert.ok(threshold < -25, `a transient moved the bar to ${threshold}`);
});

test('too few readings is refused rather than believed', () => {
  assert.equal(thresholdFrom(steady(-40, MIN_SAMPLES - 1)), null);
});

test('a dead mic cannot produce a bar nothing can clear', () => {
  const threshold = thresholdFrom(steady(SILENCE_DB)) as number;
  assert.ok(threshold > SILENCE_DB && threshold < 0);
});

test('speech opens on the first reading and closes after the hangover', () => {
  const bar = -34;
  let gate = SHUT;
  assert.equal(isOpen(gate, 1000), false);

  gate = feed(gate, -20, bar, 1000);
  assert.equal(isOpen(gate, 1000), true);

  // Quiet again, but mid-sentence: the gap between two words stays open.
  gate = feed(gate, -50, bar, 1400);
  assert.equal(isOpen(gate, 1400), true);

  // And once the hangover is spent, it is shut.
  gate = feed(gate, -50, bar, 1000 + HANGOVER_MS + 1);
  assert.equal(isOpen(gate, 1000 + HANGOVER_MS + 1), false);
});

test('wind under the bar never opens the gate', () => {
  const bar = -34;
  let gate = SHUT;
  for (let at = 0; at < 10_000; at += 40) {
    gate = feed(gate, -40, bar, at);
    assert.equal(isOpen(gate, at), false);
  }
});
