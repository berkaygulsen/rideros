import assert from 'node:assert/strict';
import { test } from 'node:test';

import { due, nextStep, progress, secondsToNext, STAGES, TOTAL_MS, type Step } from './escalation.ts';

/** Runs the countdown the way the screen does and records what fired when. */
function run(ticks: number[]): { at: number; steps: Step[] }[] {
  const taken: Step[] = [];
  const log: { at: number; steps: Step[] }[] = [];
  for (const at of ticks) {
    const steps = due(at, taken);
    if (steps.length > 0) {
      taken.push(...steps);
      log.push({ at, steps });
    }
  }
  return log;
}

test('the alarm is immediate and nothing else is', () => {
  assert.deepEqual(due(0, []), ['alarm']);
});

test('the stages fire in order, once each', () => {
  const log = run([0, 1000, 5000, 9999, 10_000, 20_000, 30_000, 45_000, 60_000, 90_000]);
  assert.deepEqual(log, [
    { at: 0, steps: ['alarm'] },
    { at: 10_000, steps: ['ask'] },
    { at: 30_000, steps: ['group'] },
    { at: 60_000, steps: ['contacts'] },
  ]);
});

// The one that matters on a real phone: a timer the OS throttled, or an app
// that was suspended, jumps from 8 seconds to 35. Both missed stages have to
// happen, not just the newest -- otherwise the group is never told.
test('a jumped timer does everything it missed', () => {
  const log = run([8000, 35_000]);
  assert.deepEqual(log, [
    { at: 8000, steps: ['alarm'] },
    { at: 35_000, steps: ['ask', 'group'] },
  ]);
});

test('cancelling is simply never asking again', () => {
  // The screen unmounts at 20 seconds; nothing after that is ever called, so
  // the group and the contacts are never told. That is the whole of cancel.
  const log = run([0, 10_000, 20_000]);
  assert.deepEqual(
    log.flatMap((entry) => entry.steps),
    ['alarm', 'ask'],
  );
});

test('the countdown says what is coming and when', () => {
  assert.equal(nextStep(0), 'ask');
  assert.equal(secondsToNext(0), 10);
  assert.equal(nextStep(10_000), 'group');
  assert.equal(secondsToNext(29_000), 1);
  assert.equal(nextStep(30_000), 'contacts');
  assert.equal(secondsToNext(59_500), 1);
});

test('after the last stage there is nothing left to count', () => {
  assert.equal(nextStep(TOTAL_MS), null);
  assert.equal(secondsToNext(TOTAL_MS + 1), null);
});

// One ring over the whole minute, not three that reset: a rider needs to see
// one thing running out, not three separate countdowns.
test('the ring runs once across the whole minute', () => {
  assert.equal(progress(0), 0);
  assert.equal(progress(30_000), 0.5);
  assert.equal(progress(TOTAL_MS), 1);
  assert.equal(progress(TOTAL_MS * 2), 1);
  assert.equal(progress(-5), 0);
});

// The irreversible one is last. If this ever stops being true, somebody has
// reordered the ladder and a false alarm now rings a family first.
test('the emergency contact is the last thing that happens', () => {
  const last = STAGES[STAGES.length - 1];
  assert.equal(last.step, 'contacts');
  assert.equal(last.at, TOTAL_MS);
  assert.ok(STAGES.every((stage, i) => i === 0 || stage.at > STAGES[i - 1].at));
});
