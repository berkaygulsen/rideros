import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  bestPass,
  clampRange,
  excludedPasses,
  isPersonalRecord,
  lengthState,
  passNote,
  segmentPlace,
  SEGMENT_MIN_M,
  sortSegmentBoard,
  stepFor,
  type RideSegmentPass,
  type SegmentEntry,
  type SegmentPass,
} from './segments.ts';

function entry(over: Partial<SegmentEntry> & { user_id: string }): SegmentEntry {
  return {
    username: over.user_id,
    display_name: over.user_id,
    avatar_url: null,
    novice: false,
    best: null,
    passes: 0,
    excluded_passes: 0,
    ...over,
  };
}

function pass(over: Partial<SegmentPass> & { id: string }): SegmentPass {
  return {
    ride_id: 'r',
    reverse: false,
    entered_at: '2026-09-20T09:00:00Z',
    smoothness: null,
    harsh_events: 0,
    over_limit: false,
    had_gap: false,
    ...over,
  };
}

function ridePass(over: Partial<RideSegmentPass> & { id: string }): RideSegmentPass {
  return {
    ...pass(over),
    segment_id: 's',
    segment_name: 'Riva kuzey',
    length_m: 6000,
    previous_best: null,
    ...over,
  };
}

test('the board ranks on smoothness and there is nothing else to rank on', () => {
  const board = [
    entry({ user_id: 'a', best: 71, passes: 9 }),
    entry({ user_id: 'b', best: 94, passes: 1 }),
    entry({ user_id: 'c', best: 88, passes: 4 }),
  ];
  assert.deepEqual(
    sortSegmentBoard(board).map((e) => e.user_id),
    ['b', 'c', 'a'],
  );
  // One careful pass beats nine scrappy ones, and how long any of them took
  // is not a number this module has ever been given.
  assert.equal(segmentPlace(board, 'b'), 1);
});

test('riders with no score stay on the board at the bottom', () => {
  const board = [
    entry({ user_id: 'rode', best: 60 }),
    entry({ user_id: 'zed' }),
    entry({ user_id: 'also' }),
  ];
  const ranked = sortSegmentBoard(board);
  assert.equal(ranked.length, 3, 'nobody is dropped from their own club board');
  assert.equal(ranked[0].user_id, 'rode');
  assert.deepEqual(
    ranked.slice(1).map((e) => e.user_id),
    ['also', 'zed'],
    'a stable order among the unscored, so the table does not shuffle itself',
  );
  assert.equal(segmentPlace(board, 'zed'), null);
});

test('passes kept off the board are counted rather than hidden', () => {
  assert.equal(
    excludedPasses([
      entry({ user_id: 'a', best: 90, excluded_passes: 2 }),
      entry({ user_id: 'b', best: 80 }),
    ]),
    2,
  );
});

test('a pass past the speed ceiling is nobody’s best', () => {
  const passes = [
    pass({ id: 'slowAndSmooth', smoothness: 88 }),
    // Smoother on paper, and it went past the ceiling, so it counts for
    // nothing at all. This is the whole rule of the phase in one assertion.
    pass({ id: 'fast', smoothness: 99, over_limit: true }),
  ];
  assert.equal(bestPass(passes)?.id, 'slowAndSmooth');
  assert.equal(bestPass([pass({ id: 'only', over_limit: true, smoothness: 100 })]), null);
  assert.equal(bestPass([]), null);
});

test('a personal record is a record only when it counted', () => {
  assert.equal(isPersonalRecord(ridePass({ id: 'first', smoothness: 62 })), true);
  assert.equal(
    isPersonalRecord(ridePass({ id: 'better', smoothness: 71, previous_best: 62 })),
    true,
  );
  assert.equal(
    isPersonalRecord(ridePass({ id: 'worse', smoothness: 55, previous_best: 62 })),
    false,
  );
  assert.equal(
    isPersonalRecord(ridePass({ id: 'equal', smoothness: 62, previous_best: 62 })),
    false,
    'matching your own best is not beating it',
  );
  assert.equal(
    isPersonalRecord(ridePass({ id: 'fast', smoothness: 100, over_limit: true })),
    false,
    'a pass that is on no board cannot be a record on one',
  );
});

test('the line under a pass never says how fast it was', () => {
  const fast = passNote(ridePass({ id: 'f', smoothness: 97, over_limit: true }));
  assert.equal(fast.key, 'segments.note.overLimit');
  assert.deepEqual(fast.params, {}, 'no number a rider could go and beat');

  assert.equal(passNote(ridePass({ id: 'r', smoothness: 80 })).key, 'segments.note.record');
  assert.equal(
    passNote(ridePass({ id: 'g', smoothness: 80, previous_best: 90, had_gap: true })).key,
    'segments.note.gap',
  );
  assert.equal(
    passNote(ridePass({ id: 'p', smoothness: 80, previous_best: 90 })).key,
    'segments.note.scored',
  );
  assert.equal(passNote(ridePass({ id: 'n' })).key, 'segments.note.unscored');
});

test('a corner is not a segment and a day is not one either', () => {
  assert.equal(lengthState(400), 'short');
  assert.equal(lengthState(SEGMENT_MIN_M - 1), 'short');
  assert.equal(lengthState(SEGMENT_MIN_M), 'ok');
  assert.equal(lengthState(12_000), 'ok');
  assert.equal(lengthState(80_000), 'long');
});

test('the range a rider drags always names a slice that exists', () => {
  assert.deepEqual(clampRange(0, 100, 100), { from: 0, to: 100 });
  assert.deepEqual(clampRange(-5, 100, 100), { from: 0, to: 100 });
  assert.deepEqual(clampRange(10, 500, 100), { from: 10, to: 100 });
  // Dragging the ends past each other leaves two points, never a negative
  // slice the server would refuse.
  assert.deepEqual(clampRange(60, 20, 100), { from: 60, to: 62 });
  assert.deepEqual(clampRange(99, 99, 100), { from: 98, to: 100 });
  assert.equal(stepFor(100), 5);
  assert.equal(stepFor(4), 1, 'the stepper always moves at least one point');
});
