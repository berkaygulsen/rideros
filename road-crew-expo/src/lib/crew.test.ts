import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  BREAKAWAY_M,
  BREAKAWAY_MS,
  CORNER_PASS_M,
  cornerStatus,
  integrity,
  rollCall,
  trackBreakaway,
  trackCorners,
  type BreakawayState,
  type CornerMark,
  type RollMember,
} from './crew.ts';
import { GROUP_MARGIN_KM, kmToStop } from './fuel.ts';

const rider = (id: string, behindM: number | undefined, online = true) => ({
  id,
  online,
  behindM,
});

test('integrity reads the group in one word', () => {
  assert.equal(integrity(120, 0), 'together');
  assert.equal(integrity(2400, 0), 'stretched');
  // One rider genuinely off the back outranks any amount of spread.
  assert.equal(integrity(120, 1), 'split');
});

test('a gap has to hold before anybody is told about it', () => {
  const t0 = 1_000_000;
  const riders = [rider('a', 0), rider('b', BREAKAWAY_M + 500)];

  let out = trackBreakaway(riders, {}, t0);
  assert.deepEqual(out.detachedIds, [], 'announced on the first fix');
  assert.equal(out.state.b.since, t0);

  // Halfway through the window: still nothing.
  out = trackBreakaway(riders, out.state, t0 + BREAKAWAY_MS / 2);
  assert.deepEqual(out.detachedIds, []);

  out = trackBreakaway(riders, out.state, t0 + BREAKAWAY_MS);
  assert.deepEqual(out.newlyDetachedIds, ['b']);
  assert.deepEqual(out.detachedIds, ['b']);

  // And exactly once: the next fix still has them detached, not newly so.
  out = trackBreakaway(riders, out.state, t0 + BREAKAWAY_MS + 3000);
  assert.deepEqual(out.detachedIds, ['b']);
  assert.deepEqual(out.newlyDetachedIds, []);
});

test('a tunnel is not a breakaway', () => {
  const t0 = 1_000_000;
  // The rider is already well off the back when their fixes stop arriving.
  const before = [rider('a', 0), rider('b', BREAKAWAY_M + 900)];
  const dark = [rider('a', 0), rider('b', BREAKAWAY_M + 900, false)];

  let out = trackBreakaway(before, {}, t0);
  // A minute underground. Long enough for the window to have elapsed twice.
  out = trackBreakaway(dark, out.state, t0 + BREAKAWAY_MS * 2);
  assert.deepEqual(out.detachedIds, [], 'stale position counted as a gap');
  assert.equal(out.state.b.since, t0 + BREAKAWAY_MS * 2, 'clock not restarted');

  // Back in the light and still behind: the window starts from the moment
  // the app could see them again, not from before the tunnel.
  out = trackBreakaway(before, out.state, t0 + BREAKAWAY_MS * 2 + 1000);
  assert.deepEqual(out.detachedIds, []);
});

test('catching up is announced, and the hysteresis band holds the candidate', () => {
  const t0 = 1_000_000;
  let state: BreakawayState = {};
  let out = trackBreakaway([rider('b', BREAKAWAY_M + 400)], state, t0);
  out = trackBreakaway([rider('b', BREAKAWAY_M + 400)], out.state, t0 + BREAKAWAY_MS);
  assert.deepEqual(out.newlyDetachedIds, ['b']);

  // Closing to just under the detach distance is not rejoining: without the
  // band, a rider on the threshold would flap.
  out = trackBreakaway([rider('b', BREAKAWAY_M - 100)], out.state, t0 + BREAKAWAY_MS + 5000);
  assert.deepEqual(out.rejoinedIds, []);
  assert.deepEqual(out.detachedIds, ['b']);

  out = trackBreakaway([rider('b', 300)], out.state, t0 + BREAKAWAY_MS + 9000);
  assert.deepEqual(out.rejoinedIds, ['b']);
  assert.deepEqual(out.detachedIds, []);
  assert.equal(out.state.b, undefined);

  // A rider with no agreed front behind them is never a candidate at all.
  state = trackBreakaway([rider('c', undefined)], {}, t0).state;
  assert.deepEqual(state, {});
});

// --- corner marking -------------------------------------------------------

const mark = (over: Partial<CornerMark> = {}): CornerMark => ({
  id: 'm1',
  ride_id: 'r1',
  marker_id: 'marker',
  lat: 41.0,
  lng: 29.0,
  passed: [],
  expected: 3,
  sweep_passed: false,
  has_sweep: true,
  released_at: null,
  released_by: null,
  ...over,
});

/** Metres due north of the mark, which is all this needs to move a rider. */
const northOf = (metres: number) => ({ lat: 41.0 + metres / 111_320, lng: 29.0 });

test('a rider counts as past a junction only after arriving and leaving', () => {
  const marks = [mark()];

  // Still approaching: nothing.
  let out = trackCorners(marks, northOf(CORNER_PASS_M * 4), 'ali', {});
  assert.deepEqual(out.passedIds, []);
  assert.equal(out.progress.m1, undefined);

  // At the junction, queueing. The marker is still in front of them.
  out = trackCorners(marks, northOf(CORNER_PASS_M / 2), 'ali', out.progress);
  assert.deepEqual(out.passedIds, [], 'released while the rider was waiting');
  assert.equal(out.progress.m1, 'near');

  // Through it.
  out = trackCorners(marks, northOf(CORNER_PASS_M * 3), 'ali', out.progress);
  assert.deepEqual(out.passedIds, ['m1']);

  // And only once, however many fixes arrive afterwards.
  out = trackCorners(marks, northOf(CORNER_PASS_M * 9), 'ali', out.progress);
  assert.deepEqual(out.passedIds, []);
  assert.equal(out.progress.m1, 'passed');
});

test('the marker never counts themselves, and a released mark is done with', () => {
  const marks = [mark()];
  let out = trackCorners(marks, northOf(10), 'marker', {});
  out = trackCorners(marks, northOf(400), 'marker', out.progress);
  assert.deepEqual(out.passedIds, []);

  const released = [mark({ released_at: '2026-09-23T10:00:00Z', released_by: 'sweep' })];
  out = trackCorners(released, northOf(10), 'ali', {});
  out = trackCorners(released, northOf(400), 'ali', out.progress);
  assert.deepEqual(out.passedIds, []);
});

test('corner status says how much the release is worth', () => {
  assert.equal(cornerStatus(mark()), 'waiting');
  assert.equal(cornerStatus(mark({ released_at: 'x', released_by: 'sweep' })), 'sweep');
  assert.equal(cornerStatus(mark({ released_at: 'x', released_by: 'all' })), 'all');
  // A release with no recorded reason is the weakest one, not the strongest.
  assert.equal(cornerStatus(mark({ released_at: 'x', released_by: null })), 'manual');
});

// --- roll call ------------------------------------------------------------

const member = (id: string, over: Partial<RollMember> = {}): RollMember => ({
  user_id: id,
  display_name: id,
  username: id,
  status: 'joined',
  checked_in_at: null,
  checkin_lat: null,
  checkin_lng: null,
  ...over,
});

test('the roll call sorts into here, on the way and no word', () => {
  const at = '2026-09-23T08:00:00Z';
  const call = rollCall(
    [
      member('hakan', { checked_in_at: at, checkin_lat: 41.0, checkin_lng: 29.0 }),
      member('silent'),
      // Eight kilometres away: on the way, with a time on it.
      member('berk', { checked_in_at: at, checkin_lat: 41.072, checkin_lng: 29.0 }),
      // On the forecourt.
      member('ali', { checked_in_at: at, checkin_lat: 41.0009, checkin_lng: 29.0 }),
      member('gone', { status: 'left', checked_in_at: at }),
    ],
    'hakan',
  );

  assert.equal(call.rows.length, 4, 'a rider who left is still on the list');
  assert.equal(call.here, 2);
  assert.equal(call.enroute, 1);
  assert.equal(call.unknown, 1);
  assert.deepEqual(
    call.rows.map((r) => r.state),
    ['here', 'here', 'enroute', 'unknown'],
  );

  const berk = call.rows.find((r) => r.id === 'berk');
  assert.ok(berk?.etaMin != null && berk.etaMin > 5 && berk.etaMin < 30, `eta ${berk?.etaMin}`);
  assert.equal(call.rows.find((r) => r.id === 'silent')?.etaMin, undefined);
});

test('a check-in without a position still counts as being here', () => {
  const call = rollCall([member('ali', { checked_in_at: '2026-09-23T08:00:00Z' })], 'hakan');
  assert.equal(call.rows[0].state, 'here');
  assert.equal(call.meetingPoint, null);
});

// --- the group stop -------------------------------------------------------

test('the stop is the thirstiest bike minus what nobody gets to spend', () => {
  assert.equal(kmToStop(120), 120 - GROUP_MARGIN_KM);
  assert.equal(kmToStop(null), null);
  assert.equal(kmToStop(undefined), null);
  // Already inside the margin: the answer is "now", not a negative number.
  assert.equal(kmToStop(10), 0);
});
