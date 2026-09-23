/**
 * What is on the road ahead, and whether this rider needs telling about it.
 *
 * The server decides what is still true; this file decides what is still
 * *relevant*, which is a different question and has to be answered on the
 * phone, sixty times a minute, with no network. A pin two kilometres behind
 * the rider is perfectly valid and completely useless.
 *
 * Three filters, in the order they throw work away:
 *
 *   1. is it near enough to matter (WARN_M),
 *   2. is it in front rather than behind (bearing against travel),
 *   3. is it on this carriageway (the pin's own heading against travel).
 *
 * Only imports ./group.ts, which imports nothing: this file is read by
 * `node --test` as well as by the app.
 */
import { metresBetween, type Coords } from './group.ts';

/** Mirrors the server's hazards.kind CHECK; adding one is a migration. */
export type HazardKind =
  | 'speed_camera'
  | 'police'
  | 'accident'
  | 'oil'
  | 'gravel'
  | 'roadworks'
  | 'pothole'
  | 'animal';

/**
 * The order the report pad lays them out in: the two a rider reaches for
 * most often first, so the top-left button — the easiest one to hit with a
 * thumb without looking — is the one most often wanted.
 */
export const HAZARD_KINDS: HazardKind[] = [
  'speed_camera',
  'police',
  'accident',
  'oil',
  'gravel',
  'roadworks',
  'pothole',
  'animal',
];

export type Hazard = {
  id: string;
  kind: string;
  lat: number;
  lng: number;
  /** Degrees clockwise from north; null means both carriageways. */
  heading: number | null;
  permanent: boolean;
  expires_at: string | null;
  confirms: number;
  denials: number;
  /** This rider reported it: they may remove it, and may not vouch for it. */
  mine: boolean;
};

/** The rider's own position, as a location fix gives it. */
export type Fix = Coords & {
  /** Degrees clockwise from north, when the fix carried one. */
  heading?: number;
  /** Metres per second, when the fix carried one. */
  speed?: number;
};

/**
 * How far out the rider is warned. The spec asks for a kilometre to a
 * kilometre and a half: far enough to roll off the throttle rather than
 * grab a brake, near enough that the warning is about this bend and not the
 * next town.
 *
 * The warning fires at the first fix inside WARN_M, so a rider at 130 km/h
 * hears it about forty seconds out and one at 50 km/h about a hundred.
 */
export const WARN_M = 1500;

/**
 * Past this the warning is too late to act on and is dropped rather than
 * spoken. A queue that was blocked by a minute of group chatter must not
 * shout "gravel in one kilometre" over the gravel.
 */
export const WARN_MIN_M = 250;

/** How close counts as having reached it, which is when it is worth asking. */
export const ASK_M = 200;

/**
 * How far off the direction of travel something can be and still count as
 * being on this road. Wide enough for a sweeping bend, narrow enough to keep
 * the opposite carriageway and the parallel service road out.
 *
 * Mirrors domain.HazardHeadingToleranceDeg on the server, which applies the
 * same rule to the query.
 */
export const HEADING_TOLERANCE_DEG = 60;

const toRadians = (degrees: number) => (degrees * Math.PI) / 180;
const toDegrees = (radians: number) => (radians * 180) / Math.PI;

/**
 * The compass bearing from one point to another, in degrees clockwise from
 * north. Great-circle rather than flat, because the flat version drifts
 * visibly at Turkish latitudes over a kilometre.
 */
export function bearing(from: Coords, to: Coords): number {
  const lat1 = toRadians(from.lat);
  const lat2 = toRadians(to.lat);
  const dLng = toRadians(to.lng - from.lng);
  const y = Math.sin(dLng) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
  return (toDegrees(Math.atan2(y, x)) + 360) % 360;
}

/**
 * The smaller of the two angles between two bearings, so 350 and 10 degrees
 * are twenty degrees apart rather than three hundred. Getting this wrong
 * means the app goes silent every time a road points north.
 */
export function headingDelta(a: number, b: number): number {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
}

/**
 * Whether a rider travelling `rider` should hear about a hazard reported
 * travelling `hazard`.
 *
 * An unknown heading on either side means yes, and that asymmetry is
 * deliberate. Warning about the far carriageway is annoying; staying quiet
 * about spilled diesel because a fix arrived without a compass reading is
 * dangerous. Not knowing resolves towards telling the rider.
 */
export function sameDirection(rider: number | undefined, hazard: number | null): boolean {
  if (rider == null || hazard == null || !Number.isFinite(rider)) {
    return true;
  }
  return headingDelta(rider, hazard) <= HEADING_TOLERANCE_DEG;
}

/**
 * Whether the hazard is in front of the rider rather than behind.
 *
 * Separate from sameDirection, and both are needed: a pin on the right road
 * pointing the right way is still nothing to announce once it is in the
 * mirrors. Without a heading everything within range counts as ahead, which
 * is the safe reading of "we do not know where this rider is pointing".
 */
export function isAhead(fix: Fix, hazard: Coords): boolean {
  if (fix.heading == null || !Number.isFinite(fix.heading)) {
    return true;
  }
  return headingDelta(fix.heading, bearing(fix, hazard)) <= HEADING_TOLERANCE_DEG;
}

export type Approach<T extends Hazard = Hazard> = { hazard: T; distanceM: number };

/**
 * The hazards worth speaking about right now, nearest first.
 *
 * `announced` is the set of ids already spoken this ride: a hazard is
 * announced exactly once, however many fixes arrive while the rider closes on
 * it. Repeating it every three seconds for a kilometre would be worse than
 * saying nothing, and would train riders to turn the voice off.
 */
export function approaching<T extends Hazard>(
  hazards: T[],
  fix: Fix,
  announced: ReadonlySet<string>,
): Approach<T>[] {
  const out: Approach<T>[] = [];
  for (const hazard of hazards) {
    if (announced.has(hazard.id)) {
      continue;
    }
    const distanceM = metresBetween(fix, hazard);
    if (distanceM > WARN_M || distanceM < WARN_MIN_M) {
      continue;
    }
    if (!isAhead(fix, hazard) || !sameDirection(fix.heading, hazard.heading)) {
      continue;
    }
    out.push({ hazard, distanceM });
  }
  return out.sort((a, b) => a.distanceM - b.distanceM);
}

/**
 * The one hazard the rider has just reached and can therefore vouch for.
 *
 * Asking about something a kilometre away would be asking them to guess; the
 * question only means anything once they are on top of it. Their own pins are
 * never offered, because a single phone would then be enough to keep a hazard
 * on the map forever — the server refuses those votes anyway.
 */
export function reached<T extends Hazard>(
  hazards: T[],
  fix: Fix,
  asked: ReadonlySet<string>,
): T | undefined {
  let best: T | undefined;
  let bestDistance = Infinity;
  for (const hazard of hazards) {
    if (hazard.mine || asked.has(hazard.id)) {
      continue;
    }
    const distanceM = metresBetween(fix, hazard);
    if (distanceM > ASK_M || distanceM >= bestDistance) {
      continue;
    }
    best = hazard;
    bestDistance = distanceM;
  }
  return best;
}

/**
 * Whether the cached set of pins still covers where the rider is.
 *
 * Hazards are fetched by box and kept in memory, because one HTTP request per
 * GPS fix would be a request every three seconds, all ride, on a phone whose
 * battery has to last two hours. A refetch is due when the rider has ridden
 * far enough that the edge of the cached circle is getting close, or when the
 * cache is simply old.
 */
export function needsRefresh(
  cache: { centre: Coords; radiusKm: number; at: number } | null,
  fix: Coords,
  now: number,
  maxAgeMs: number,
): boolean {
  if (!cache) {
    return true;
  }
  if (now - cache.at >= maxAgeMs) {
    return true;
  }
  // Refetch once the rider is two thirds of the way to the edge: at 130 km/h
  // that leaves about four minutes of cached pins in hand, which is more than
  // enough for a request to complete or to fail and be retried.
  return metresBetween(cache.centre, fix) >= cache.radiusKm * 1000 * 0.66;
}

/** Whether a pin has run out of time, for a cache the app is still holding. */
export function isExpired(hazard: Hazard, now: number): boolean {
  if (hazard.permanent || !hazard.expires_at) {
    return false;
  }
  const at = new Date(hazard.expires_at).getTime();
  return !Number.isNaN(at) && at <= now;
}
