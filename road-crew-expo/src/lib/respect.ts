/**
 * The scoreboard, and what the app is allowed to put on one.
 *
 * The server decides every point; nothing here can award anything and nothing
 * here is trusted by the server. What lives on this side is the arithmetic of
 * presentation: which axis a board is sorted on, how far a rider is from the
 * next badge, which rides were kept off the table and why, and the wording
 * that goes next to a new rider's name.
 *
 * Two rules run through all of it and both are product decisions rather than
 * technical ones:
 *
 *   - There is no "fastest". Not as a column, not as a sort, not hidden
 *     behind a toggle. The two axes are kilometres and smoothness, and
 *     `BoardAxis` is deliberately a closed union so that adding a third is a
 *     change somebody has to argue for rather than one that slips in.
 *
 *   - The default table is the rider against themselves. A club board is the
 *     second tab, and the public one is off until somebody turns it on.
 *
 * No imports: read by `node --test` as well as by the app.
 */

/** What a rider can earn points for. Mirrors domain.Respect* on the server. */
export type RespectKind =
  | 'sos_help'
  | 'hazard_verified'
  | 'service_done'
  | 'clean_ride'
  | 'mentor'
  | 'novice_ride'
  | 'sweep'
  | 'invite_rode'
  // A smooth pass through a named stretch of road. The smallest award there
  // is, and it pays for the pass being smooth rather than for the pass: going
  // through a segment on its own is worth nothing at all.
  | 'smooth_segment';

/** The permanent ones. Mirrors domain.Badge*. */
export type BadgeKey =
  | 'road_angel'
  | 'mentor'
  | 'caretaker'
  | 'explorer'
  | 'closer'
  | 'smooth_rider';

export type BadgeRule = {
  badge: BadgeKey;
  kind: RespectKind;
  count: number;
};

export type RespectProfile = {
  respect: number;
  novice: boolean;
  board_opt_in: boolean;
  badges: { badge: BadgeKey; awarded_at: string }[];
  counts: Partial<Record<RespectKind, number>>;
  points: Partial<Record<RespectKind, number>>;
  caps: Partial<Record<RespectKind, number>>;
  rules: BadgeRule[];
};

export type BoardEntry = {
  user_id: string;
  username: string;
  display_name: string;
  avatar_url: string | null;
  respect: number;
  novice: boolean;
  distance_m: number;
  duration_s: number;
  rides: number;
  excluded_rides: number;
  /** 0..100, or null when nothing that month carried a score. */
  smoothness: number | null;
  badges: BadgeKey[];
};

export type MonthRow = {
  month: string;
  distance_m: number;
  duration_s: number;
  rides: number;
  excluded_rides: number;
  smoothness: number | null;
};

/**
 * The only two axes there are.
 *
 * A closed union rather than a string, so that "fastest" cannot be added by
 * typing it somewhere — it would not compile. That is the point: the rule
 * this whole phase turns on is easier to keep when the type system keeps it.
 */
export type BoardAxis = 'distance' | 'smoothness';

export const BOARD_AXES: BoardAxis[] = ['distance', 'smoothness'];

/**
 * A rider with fewer scored kilometres than this has no smoothness ranking.
 *
 * Without a floor, whoever rode one careful lap of the neighbourhood tops the
 * smoothness table every month and everybody else stops looking at it. Fifty
 * kilometres is a Sunday morning, which is the smallest thing worth ranking.
 */
export const MIN_SMOOTHNESS_M = 50_000;

/**
 * Sorts a board on one axis.
 *
 * Riders who do not qualify on the chosen axis go to the bottom in a stable
 * order rather than being dropped: a club table that quietly loses members is
 * a table people assume is broken. Ties break on username so that the same
 * month always renders in the same order.
 */
export function sortBoard(entries: BoardEntry[], axis: BoardAxis): BoardEntry[] {
  const ranked = [...entries];
  ranked.sort((a, b) => {
    const av = rankValue(a, axis);
    const bv = rankValue(b, axis);
    if (av == null && bv == null) {
      return a.username.localeCompare(b.username);
    }
    if (av == null) {
      return 1;
    }
    if (bv == null) {
      return -1;
    }
    if (av !== bv) {
      return bv - av;
    }
    return a.username.localeCompare(b.username);
  });
  return ranked;
}

/** What a rider is worth on one axis, or null when they do not qualify. */
export function rankValue(entry: BoardEntry, axis: BoardAxis): number | null {
  if (axis === 'distance') {
    return entry.distance_m > 0 ? entry.distance_m : null;
  }
  if (entry.smoothness == null || entry.distance_m < MIN_SMOOTHNESS_M) {
    return null;
  }
  return entry.smoothness;
}

/**
 * Where a rider stands in their own club, on one axis. 1-based; null when
 * they do not qualify, which the screen says in words rather than as a dash.
 */
export function placeOf(
  entries: BoardEntry[],
  userId: string,
  axis: BoardAxis,
): number | null {
  const ranked = sortBoard(entries, axis);
  const index = ranked.findIndex((e) => e.user_id === userId);
  if (index < 0 || rankValue(ranked[index], axis) == null) {
    return null;
  }
  return index + 1;
}

/**
 * How many rides the board left out, across everyone shown.
 *
 * Surfaced rather than hidden. A rider whose own history says nine rides and
 * whose club board says seven is a rider who has found a bug, unless the app
 * tells them the other two went past the limit.
 */
export function excludedCount(entries: BoardEntry[]): number {
  return entries.reduce((sum, e) => sum + e.excluded_rides, 0);
}

export type BadgeProgress = {
  badge: BadgeKey;
  kind: RespectKind;
  /** Live events of that kind. */
  have: number;
  need: number;
  earned: boolean;
};

/**
 * Every badge with how close the rider is, earned ones first and then the
 * nearest unearned.
 *
 * Showing the unearned ones is the whole design: "Yol Meleği — bir SOS'a git"
 * is a sentence that tells somebody what this app wants from them, and a grid
 * of only the badges already held tells them nothing at all.
 */
export function badgeProgress(profile: RespectProfile): BadgeProgress[] {
  const held = new Set(profile.badges.map((b) => b.badge));
  const rows = profile.rules.map((rule) => ({
    badge: rule.badge,
    kind: rule.kind,
    have: profile.counts[rule.kind] ?? 0,
    need: rule.count,
    earned: held.has(rule.badge),
  }));
  rows.sort((a, b) => {
    if (a.earned !== b.earned) {
      return a.earned ? -1 : 1;
    }
    // Nearest first among the unearned: the next one to go for.
    return remaining(b) - remaining(a) === 0
      ? a.badge.localeCompare(b.badge)
      : remaining(a) - remaining(b);
  });
  return rows;
}

function remaining(row: { have: number; need: number }): number {
  return Math.max(0, row.need - row.have);
}

/**
 * The rider's own best month, on either axis, out of the months they have.
 *
 * The personal record is the default table because it is the only comparison
 * that is always fair and never pushes anybody onto a road they would not
 * otherwise be on.
 */
export function personalBest(months: MonthRow[], axis: BoardAxis): MonthRow | null {
  let best: MonthRow | null = null;
  for (const row of months) {
    const value =
      axis === 'distance'
        ? row.distance_m
        : row.distance_m >= MIN_SMOOTHNESS_M
          ? row.smoothness
          : null;
    if (value == null || value <= 0) {
      continue;
    }
    const bestValue =
      best == null ? null : axis === 'distance' ? best.distance_m : best.smoothness;
    if (bestValue == null || value > bestValue) {
      best = row;
    }
  }
  return best;
}

/**
 * How a month compares with the one before it, as a signed fraction, or null
 * when there is nothing to compare with.
 *
 * Used for a quiet "+12%" beside the current month. Deliberately not a streak,
 * a rank or a trophy: the thing a rider should feel about last month is
 * interest, not an obligation to beat it.
 */
export function monthDelta(months: MonthRow[], axis: BoardAxis): number | null {
  if (months.length < 2) {
    return null;
  }
  const [current, previous] = months;
  const now = axis === 'distance' ? current.distance_m : current.smoothness;
  const before = axis === 'distance' ? previous.distance_m : previous.smoothness;
  if (now == null || before == null || before <= 0) {
    return null;
  }
  return (now - before) / before;
}

// --- the tone -------------------------------------------------------------

/**
 * What to say to a rider about a ride, in an order that never opens with
 * what went wrong.
 *
 * A new rider gets the encouraging line and never the count of their mistakes;
 * an experienced one gets the count, because they asked for it by not marking
 * themselves new. Both get the same data on the summary screen — this only
 * decides the sentence at the top.
 *
 * The rule the wording follows: say what the rider did, not what they failed
 * to do. "Fren ve gazda 3 sert an" rather than "3 hatalı manevra". Nobody
 * learns to ride better from a phone that tells them off at a petrol station.
 */
export type FeedbackTone = 'novice' | 'standard';

export type RideFeedback = {
  /** An i18n key under `respect.feedback`. */
  key: string;
  /** Counts the sentence needs. Empty for the novice lines, on purpose. */
  params: Record<string, number>;
};

export function rideFeedback(
  tone: FeedbackTone,
  score: number | null,
  harsh: number,
): RideFeedback {
  if (score == null) {
    return { key: 'respect.feedback.tooShort', params: {} };
  }
  if (tone === 'novice') {
    // Three bands, and the worst of them is still an invitation. A new rider
    // who is told they were "rough" puts the phone in a drawer.
    if (score >= 85) {
      return { key: 'respect.feedback.noviceSmooth', params: {} };
    }
    if (score >= 60) {
      return { key: 'respect.feedback.noviceSteady', params: {} };
    }
    return { key: 'respect.feedback.noviceBusy', params: {} };
  }
  if (score >= 85) {
    return { key: 'respect.feedback.smooth', params: {} };
  }
  return { key: 'respect.feedback.counts', params: { n: harsh } };
}

/**
 * Whether the group screen should say "there is a new rider with you".
 *
 * Addressed at the group and never at the novice: the sentence is "leave some
 * room", not "you are slow". It fires for anybody on the ride who is not
 * themselves the new rider.
 */
export function shouldFlagNovice(
  members: { user_id: string; novice: boolean }[],
  selfId: string,
): boolean {
  return members.some((m) => m.novice && m.user_id !== selfId);
}
