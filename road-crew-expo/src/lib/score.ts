/**
 * How the ride was ridden, in one number the rider will not argue with.
 *
 * The temptation is to score speed. Speed is easy to measure and it is what
 * every insurer asks for, and it is the wrong thing: a scoring system that
 * punishes speed on an empty D-road and rewards a crawl through a city is
 * describing traffic, not riding. What this counts instead is the thing both
 * the rider and the insurer actually mean by "rough" — how hard the speed
 * changes. A late brake, a snatched throttle, a gap taken at the last moment.
 * Those are the three things a rider notices in someone else and never in
 * themselves, which is the entire value of writing them down.
 *
 * The counts, not the score, are the honest part. The score is an opinion
 * about the counts; the counts are what happened. Both go on the ride
 * summary, and only the counts are ever shown as a reason.
 *
 * No imports: read by `node --test` as well as by the app.
 */

/** One speed reading. The location fixes the ride is already posting. */
export type SpeedSample = {
  /** Epoch milliseconds. */
  at: number;
  /** Road speed in m/s. */
  speedMs: number;
};

export type RideCounts = {
  harshBrakes: number;
  harshAccels: number;
  /** Metres covered above walking pace, which is what the score is spread over. */
  movingM: number;
  /**
   * The fastest reading of the ride, in m/s.
   *
   * It is counted here because this is where the speed samples already are,
   * and it is never shown anywhere. Its one job is to keep a ride that went
   * past the national ceiling off the monthly boards — the thing that stops a
   * kilometre table from quietly becoming a speed table. Displaying it, or
   * ranking anything by it, is the feature this product exists not to have.
   */
  topSpeedMs: number;
};

export const NO_COUNTS: RideCounts = {
  harshBrakes: 0,
  harshAccels: 0,
  movingM: 0,
  topSpeedMs: 0,
};

/**
 * Deceleration, in m/s², past which a brake was hard rather than firm.
 *
 * A motorcycle stops at about 8 m/s² before the front lets go; normal
 * town riding sits under 2. Three and a half is a brake the rider felt
 * through the bars and the pillion complained about — hard enough to mean
 * something, common enough that a real ride registers a few.
 */
export const HARSH_BRAKE_MS2 = 3.5;

/**
 * Acceleration past which the throttle was snatched. Lower than the braking
 * figure because a motorcycle can out-accelerate its own brakes and the
 * interesting behaviour is not "quick", it is "abrupt".
 */
export const HARSH_ACCEL_MS2 = 3.0;

/**
 * Below this, speed readings are GPS noise rather than riding. A phone
 * standing at a red light reports half a metre per second in every direction.
 */
export const MOVING_MS = 2;

/**
 * The longest gap between two fixes that can still be compared.
 *
 * Past it the rider was in a tunnel or out of signal, and the difference
 * between the speed before and the speed after is not an acceleration, it is
 * two unrelated numbers. Counting it would give every rider who goes through
 * the Eurasia tunnel a terrible score.
 */
export const MAX_GAP_MS = 6000;

/**
 * Faster than this is a lost GPS fix, not a motorcycle: 90 m/s is 324 km/h.
 * Used only to clamp the top-speed reading, never to score anything.
 */
export const MAX_PLAUSIBLE_MS = 90;

/**
 * Feeds one pair of consecutive fixes in.
 *
 * Pairwise rather than over the whole list so the ride screen can count as it
 * goes, with a two-hour ride costing two numbers of memory rather than two
 * thousand samples.
 */
export function countPair(counts: RideCounts, a: SpeedSample, b: SpeedSample): RideCounts {
  const dt = (b.at - a.at) / 1000;
  if (!(dt > 0) || dt * 1000 > MAX_GAP_MS) {
    return counts;
  }
  if (!Number.isFinite(a.speedMs) || !Number.isFinite(b.speedMs)) {
    return counts;
  }

  let next = counts;
  const mean = (a.speedMs + b.speedMs) / 2;
  if (mean > MOVING_MS) {
    next = { ...next, movingM: next.movingM + mean * dt };
  }
  // Clamped to what a motorcycle can actually do: a phone that briefly
  // reports 300 m/s has lost its fix, and one bad sample must not be what
  // takes a rider's month off the board.
  const top = Math.min(Math.max(a.speedMs, b.speedMs), MAX_PLAUSIBLE_MS);
  if (top > next.topSpeedMs) {
    next = { ...next, topSpeedMs: top };
  }

  const rate = (b.speedMs - a.speedMs) / dt;
  // A brake that takes the bike from 3 m/s to 0 is a normal stop, not a
  // harsh one: the rate looks alarming because the speed is small.
  if (rate <= -HARSH_BRAKE_MS2 && a.speedMs > MOVING_MS * 2) {
    next = { ...next, harshBrakes: next.harshBrakes + 1 };
  } else if (rate >= HARSH_ACCEL_MS2 && b.speedMs > MOVING_MS * 2) {
    next = { ...next, harshAccels: next.harshAccels + 1 };
  }
  return next;
}

/** The same thing over a whole list, which is what the tests and an export want. */
export function countRide(samples: SpeedSample[]): RideCounts {
  let counts = NO_COUNTS;
  for (let i = 1; i < samples.length; i += 1) {
    counts = countPair(counts, samples[i - 1], samples[i]);
  }
  return counts;
}

/**
 * The rate at which a rider does something abrupt, per hundred kilometres.
 * The only figure that compares a commute with a tour.
 */
export function eventsPer100km(counts: RideCounts): number | null {
  if (counts.movingM < MIN_SCORED_M) {
    return null;
  }
  const events = counts.harshBrakes + counts.harshAccels;
  return (events / counts.movingM) * 100_000;
}

/**
 * Under two kilometres there is nothing to score. One hard brake on the way
 * out of a car park would otherwise read as a hundred per hundred kilometres
 * and hand a rider a zero for a trip to the shops.
 */
export const MIN_SCORED_M = 2000;

/**
 * 0..100, or null when the ride was too short to say anything about.
 *
 * Null rather than a default. A ride with no score has to read as "no score"
 * on the summary, because a 100 nobody earned is worth as much as a 0 nobody
 * deserved.
 *
 * ponytail: linear from nothing to forty events per hundred kilometres, which
 * is the point at which a rider is doing something abrupt every two and a
 * half kilometres. It is a straight line because nobody has the data to
 * justify a curve yet, and a curve tuned on a guess is a worse lie than a
 * line everyone can see through. The upgrade is real distributions from real
 * rides; the shape is one function and nothing above it needs to change.
 */
export function safetyScore(counts: RideCounts): number | null {
  const rate = eventsPer100km(counts);
  if (rate == null) {
    return null;
  }
  const score = 100 - (rate / SCORE_FLOOR_RATE) * 100;
  return Math.max(0, Math.min(100, Math.round(score)));
}

/** The rate at which the score reaches zero. See the note on safetyScore. */
export const SCORE_FLOOR_RATE = 40;

/**
 * The word to put next to the number.
 *
 * A number alone gets argued with; a word gets acted on. Kept to four so the
 * boundaries are obvious and nobody chases a point.
 */
export type ScoreBand = 'smooth' | 'steady' | 'busy' | 'rough';

export function scoreBand(score: number): ScoreBand {
  if (score >= 85) {
    return 'smooth';
  }
  if (score >= 65) {
    return 'steady';
  }
  if (score >= 40) {
    return 'busy';
  }
  return 'rough';
}
