import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  badgeProgress,
  excludedCount,
  MIN_SMOOTHNESS_M,
  monthDelta,
  personalBest,
  placeOf,
  rankValue,
  rideFeedback,
  shouldFlagNovice,
  sortBoard,
  type BoardEntry,
  type MonthRow,
  type RespectProfile,
} from './respect.ts';

function entry(over: Partial<BoardEntry> & { user_id: string }): BoardEntry {
  return {
    username: over.user_id,
    display_name: over.user_id,
    avatar_url: null,
    respect: 0,
    novice: false,
    distance_m: 0,
    duration_s: 0,
    rides: 0,
    excluded_rides: 0,
    smoothness: null,
    badges: [],
    ...over,
  };
}

test('the distance board ranks on kilometres and nothing else', () => {
  const board = [
    entry({ user_id: 'a', distance_m: 100_000, duration_s: 3600 }),
    // Half the distance in a quarter of the time. If anything anywhere ranked
    // on speed, this rider would be first; they are second.
    entry({ user_id: 'b', distance_m: 50_000, duration_s: 900 }),
    entry({ user_id: 'c', distance_m: 400_000, duration_s: 40_000 }),
  ];
  assert.deepEqual(
    sortBoard(board, 'distance').map((e) => e.user_id),
    ['c', 'a', 'b'],
  );
});

test('smoothness needs enough kilometres to mean anything', () => {
  const lap = entry({ user_id: 'lap', distance_m: 4_000, smoothness: 100 });
  const month = entry({ user_id: 'month', distance_m: 900_000, smoothness: 88 });

  // One careful lap of the neighbourhood does not top the table.
  assert.equal(rankValue(lap, 'smoothness'), null);
  assert.equal(rankValue(month, 'smoothness'), 88);
  assert.deepEqual(
    sortBoard([lap, month], 'smoothness').map((e) => e.user_id),
    ['month', 'lap'],
  );
  // And the floor is the thing that decides it, not the score.
  const justOver = entry({ user_id: 'x', distance_m: MIN_SMOOTHNESS_M, smoothness: 70 });
  assert.equal(rankValue(justOver, 'smoothness'), 70);
});

test('riders who do not qualify stay on the board at the bottom', () => {
  const board = [
    entry({ user_id: 'rode', distance_m: 20_000 }),
    entry({ user_id: 'away' }),
    entry({ user_id: 'also' }),
  ];
  const ranked = sortBoard(board, 'distance');
  assert.equal(ranked.length, 3, 'nobody is dropped from their own club board');
  assert.equal(ranked[0].user_id, 'rode');
  // A stable order among the unranked, so the table does not shuffle itself.
  assert.deepEqual(ranked.slice(1).map((e) => e.user_id), ['also', 'away']);
  assert.equal(placeOf(board, 'away', 'distance'), null);
  assert.equal(placeOf(board, 'rode', 'distance'), 1);
});

test('rides kept off the board are counted rather than hidden', () => {
  const board = [
    entry({ user_id: 'a', distance_m: 90_000, excluded_rides: 2 }),
    entry({ user_id: 'b', distance_m: 10_000 }),
  ];
  assert.equal(excludedCount(board), 2);
});

test('badge progress shows the unearned ones, nearest first', () => {
  const profile: RespectProfile = {
    respect: 40,
    novice: false,
    board_opt_in: false,
    badges: [{ badge: 'road_angel', awarded_at: '2026-01-01T00:00:00Z' }],
    counts: { sos_help: 1, hazard_verified: 8, clean_ride: 1 },
    points: {},
    caps: {},
    rules: [
      { badge: 'road_angel', kind: 'sos_help', count: 1 },
      { badge: 'explorer', kind: 'hazard_verified', count: 10 },
      { badge: 'smooth_rider', kind: 'clean_ride', count: 10 },
    ],
  };
  const rows = badgeProgress(profile);
  assert.equal(rows[0].badge, 'road_angel');
  assert.equal(rows[0].earned, true);
  // Two pins away beats nine clean rides away.
  assert.equal(rows[1].badge, 'explorer');
  assert.equal(rows[1].have, 8);
  assert.equal(rows[2].badge, 'smooth_rider');
});

const months: MonthRow[] = [
  { month: '2026-09', distance_m: 220_000, duration_s: 0, rides: 6, excluded_rides: 1, smoothness: 82 },
  { month: '2026-08', distance_m: 200_000, duration_s: 0, rides: 5, excluded_rides: 0, smoothness: 90 },
  { month: '2026-07', distance_m: 20_000, duration_s: 0, rides: 1, excluded_rides: 0, smoothness: 99 },
];

test('the personal best is on the chosen axis, under the same floor', () => {
  assert.equal(personalBest(months, 'distance')?.month, '2026-09');
  // July scored 99 but on twenty kilometres, so it is not the best month.
  assert.equal(personalBest(months, 'smoothness')?.month, '2026-08');
  assert.equal(personalBest([], 'distance'), null);
});

test('the month delta compares with the month before, or says nothing', () => {
  assert.equal(monthDelta(months, 'distance'), 0.1);
  assert.equal(monthDelta(months.slice(0, 1), 'distance'), null);
  assert.equal(
    monthDelta(
      [
        { ...months[0], smoothness: null },
        months[1],
      ],
      'smoothness',
    ),
    null,
  );
});

test('a new rider is never told off', () => {
  // The same bad ride, two riders. The novice gets an invitation; the
  // experienced rider gets the count they did not opt out of.
  const novice = rideFeedback('novice', 35, 9);
  assert.equal(novice.key, 'respect.feedback.noviceBusy');
  assert.deepEqual(novice.params, {}, 'no count is put in front of a new rider');

  const standard = rideFeedback('standard', 35, 9);
  assert.equal(standard.key, 'respect.feedback.counts');
  assert.deepEqual(standard.params, { n: 9 });

  // And a ride too short to judge says so to both of them.
  assert.equal(rideFeedback('novice', null, 0).key, 'respect.feedback.tooShort');
  assert.equal(rideFeedback('standard', null, 0).key, 'respect.feedback.tooShort');
});

test('the group is told there is a new rider, the new rider is not', () => {
  const members = [
    { user_id: 'new', novice: true },
    { user_id: 'old', novice: false },
  ];
  assert.equal(shouldFlagNovice(members, 'old'), true);
  assert.equal(shouldFlagNovice(members, 'new'), false, 'never addressed at them');
  assert.equal(shouldFlagNovice([{ user_id: 'old', novice: false }], 'old'), false);
});
