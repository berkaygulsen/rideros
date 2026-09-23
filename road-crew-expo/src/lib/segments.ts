/**
 * Named stretches of road, and the one axis a segment board is allowed.
 *
 * This is the competitor's "Sector Conqueror" with the ranking taken out and
 * a different one put in. Theirs is elapsed time on public road, pushed with
 * a notification when somebody takes your crown. Ours is smoothness — steady
 * speed, gentle throttle and brakes — and the same competitive feeling comes
 * out of it without anybody being nudged into riding a bend faster than they
 * did last week.
 *
 * Three rules run through everything here, and all three are product
 * decisions rather than technical ones:
 *
 *   - There is no time. Not as a column, not as a sort, not behind a toggle
 *     and not in the API: the server does not store when a pass ended, so a
 *     duration cannot be reconstructed by anybody, us included.
 *     `SegmentAxis` is a closed union of exactly one member so that adding a
 *     second is a change somebody has to argue for in a pull request rather
 *     than one that slips in as a string.
 *
 *   - The default table is the rider against themselves. The club is second
 *     and the public one is off until the rider turns it on, which is the
 *     same `board_opt_in` switch the monthly board respects.
 *
 *   - A pass past the national speed ceiling is on no board, and the screen
 *     says so rather than hiding it. A table that quietly disagrees with a
 *     rider's own history is a bug as far as that rider is concerned.
 *
 * The matching engine is NOT here and is not mirrored here. Whether a ride
 * went through a segment is decided once, on the server, off a trace the
 * server already holds — for the same reason no endpoint accepts a number of
 * respect points. What lives on this side is presentation arithmetic.
 *
 * No imports: read by `node --test` as well as by the app.
 */

/** Who can see a segment. Mirrors the CHECK in 0016_segments. */
export type SegmentVisibility = 'private' | 'club' | 'public';

/** Which table is being looked at, in the order the app offers them. */
export type SegmentScope = 'me' | 'club' | 'public';

export const SEGMENT_SCOPES: SegmentScope[] = ['me', 'club', 'public'];

/**
 * The only axis a segment board has.
 *
 * A union of one, which looks silly and is the point: the moment somebody
 * types `'fastest'` anywhere near a segment board, it does not compile. The
 * monthly board has the same guard with two members, for the same reason.
 */
export type SegmentAxis = 'smoothness';

export type Segment = {
  id: string;
  name: string;
  visibility: SegmentVisibility;
  club_id: string | null;
  length_m: number;
  /** The geometry. Empty on the list read, filled on the detail read. */
  points: { lat: number; lng: number }[];
  /** True when this rider made it, which is who may delete it. */
  mine: boolean;
  passes: number;
  my_passes: number;
  created_at: string;
};

export type SegmentPass = {
  id: string;
  ride_id: string;
  /** Which way round. The two directions of a road are two boards. */
  reverse: boolean;
  entered_at: string;
  /** 0..100, or null when the trace through here was too sparse to judge. */
  smoothness: number | null;
  harsh_events: number;
  /** Past the speed ceiling, so on no board. The speed itself is never sent. */
  over_limit: boolean;
  /** Part of it was ridden with no signal: a tunnel, or a valley. */
  had_gap: boolean;
};

export type SegmentEntry = {
  user_id: string;
  username: string;
  display_name: string;
  avatar_url: string | null;
  novice: boolean;
  /** 0..100, or null when nothing they did here carried a score. */
  best: number | null;
  passes: number;
  excluded_passes: number;
};

/** One pass on the ride summary, with what the rider had done here before. */
export type RideSegmentPass = SegmentPass & {
  segment_id: string;
  segment_name: string;
  length_m: number;
  /** Their best before this pass, or null when this was the first time. */
  previous_best: number | null;
};

/** Mirrors domain.SegmentMinM: under two kilometres is a corner, not a road. */
export const SEGMENT_MIN_M = 2000;

/** Mirrors domain.SegmentMaxM: past fifty kilometres it is a day, not a road. */
export const SEGMENT_MAX_M = 50_000;

/**
 * Whether a slice a rider has picked out of their ride is a segment yet.
 *
 * Checked on the phone as they drag so that the button says what is wrong
 * before they tap it, and checked again on the server because the phone is
 * not trusted with it.
 */
export function lengthState(metres: number): 'short' | 'long' | 'ok' {
  if (metres < SEGMENT_MIN_M) {
    return 'short';
  }
  if (metres > SEGMENT_MAX_M) {
    return 'long';
  }
  return 'ok';
}

/**
 * Sorts a segment board. Smoothest first; riders with no score at the bottom
 * in a stable order rather than dropped, so a club table cannot quietly lose
 * a member and look broken.
 */
export function sortSegmentBoard(entries: SegmentEntry[]): SegmentEntry[] {
  const ranked = [...entries];
  ranked.sort((a, b) => {
    if (a.best == null && b.best == null) {
      return a.username.localeCompare(b.username);
    }
    if (a.best == null) {
      return 1;
    }
    if (b.best == null) {
      return -1;
    }
    if (a.best !== b.best) {
      return b.best - a.best;
    }
    return a.username.localeCompare(b.username);
  });
  return ranked;
}

/** Where a rider stands, 1-based, or null when they have no score here. */
export function segmentPlace(entries: SegmentEntry[], userId: string): number | null {
  const ranked = sortSegmentBoard(entries);
  const index = ranked.findIndex((e) => e.user_id === userId);
  if (index < 0 || ranked[index].best == null) {
    return null;
  }
  return index + 1;
}

/** How many passes the board left out across everybody shown. */
export function excludedPasses(entries: SegmentEntry[]): number {
  return entries.reduce((sum, e) => sum + e.excluded_passes, 0);
}

/**
 * The rider's own best pass, which is the default comparison on every screen
 * that shows a segment. Passes past the ceiling are not eligible: they are on
 * no board, including this one.
 */
export function bestPass(passes: SegmentPass[]): SegmentPass | null {
  let best: SegmentPass | null = null;
  for (const pass of passes) {
    if (pass.over_limit || pass.smoothness == null) {
      continue;
    }
    if (best == null || pass.smoothness > (best.smoothness ?? -1)) {
      best = pass;
    }
  }
  return best;
}

/** Whether this pass beat everything the rider had done here before. */
export function isPersonalRecord(pass: RideSegmentPass): boolean {
  if (pass.over_limit || pass.smoothness == null) {
    return false;
  }
  return pass.previous_best == null || pass.smoothness > pass.previous_best;
}

export type PassNote = {
  /** An i18n key under `segments.note`. */
  key: string;
  params: Record<string, number>;
};

/**
 * The one line under a pass on the ride summary, in the order that matters.
 *
 * The speed line comes first and says the pass does not count, never how fast
 * it was: a number somebody was shown is a number they will go and try to
 * beat, which is the entire failure this feature is arranged around.
 *
 * A personal record comes before the plain score, because it is the only
 * thing on this screen worth a rider's attention, and the wording is about
 * them rather than about anybody else.
 */
export function passNote(pass: RideSegmentPass): PassNote {
  if (pass.over_limit) {
    return { key: 'segments.note.overLimit', params: {} };
  }
  if (pass.smoothness == null) {
    return { key: 'segments.note.unscored', params: {} };
  }
  if (isPersonalRecord(pass)) {
    return { key: 'segments.note.record', params: { score: pass.smoothness } };
  }
  if (pass.had_gap) {
    return { key: 'segments.note.gap', params: { score: pass.smoothness } };
  }
  return {
    key: 'segments.note.scored',
    params: { score: pass.smoothness, best: pass.previous_best ?? pass.smoothness },
  };
}

/**
 * Clamps the two ends a rider is dragging to a slice that exists.
 *
 * Kept here rather than in the screen so the arithmetic that decides what
 * gets sent to the server is tested rather than tapped at.
 */
export function clampRange(
  from: number,
  to: number,
  total: number,
): { from: number; to: number } {
  const start = Math.max(0, Math.min(from, total - 2));
  const end = Math.max(start + 2, Math.min(to, total));
  return { from: start, to: end };
}

/** How far a stepper moves the end of a selection: a twentieth of the ride. */
export function stepFor(total: number): number {
  return Math.max(1, Math.round(total / 20));
}
