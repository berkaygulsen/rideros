/**
 * Where everyone sits relative to everyone else.
 *
 * A group ride has no planned route, so there is no "distance to the finish"
 * to report. What a rider actually wants to know is whether the group is still
 * together and who has fallen off the back — both of which come out of the live
 * positions alone.
 */

/** The subset of a rider's live state the maths here needs. */
export type Positioned = {
  user_id: string;
  lat: number;
  lng: number;
  /** Degrees clockwise from north, when the fix carried one. */
  heading?: number;
  /** A rider whose last fix has gone stale is left out of every figure. */
  online: boolean;
};

export type Formation = {
  /**
   * How strung out the group is: the distance from the rider at the front to
   * the one at the back once a direction of travel is known, and the widest
   * gap between any two riders before then.
   */
  spreadM: number;
  /** The rider at the head of the line, or null when heading is unknown. */
  frontId: string | null;
  /** Metres behind the front rider, keyed by user id. Absent without a front. */
  behindM: Record<string, number>;
};

/** Mean earth radius, the figure WGS84 quotes. */
const EARTH_RADIUS_M = 6_371_008.8;

const toRadians = (degrees: number) => (degrees * Math.PI) / 180;

/** Anything with coordinates: a rider, a hazard pin, a point on a track. */
export type Coords = { lat: number; lng: number };

/** Great-circle distance in metres. */
export function metresBetween(a: Coords, b: Coords): number {
  const dLat = toRadians(b.lat - a.lat);
  const dLng = toRadians(b.lng - a.lng);
  const lat1 = toRadians(a.lat);
  const lat2 = toRadians(b.lat);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * The group's direction of travel as a unit vector in the local east/north
 * plane, averaged over whoever reported a heading. Returns null when nobody
 * did, or when the headings cancel out — riders on both sides of a hairpin
 * have no single "forward" and guessing one would put the wrong name in front.
 */
function travelDirection(riders: Positioned[]): { east: number; north: number } | null {
  let east = 0;
  let north = 0;
  let seen = 0;
  for (const rider of riders) {
    if (rider.heading == null || !Number.isFinite(rider.heading)) {
      continue;
    }
    const radians = toRadians(rider.heading);
    east += Math.sin(radians);
    north += Math.cos(radians);
    seen += 1;
  }
  if (seen === 0) {
    return null;
  }
  const length = Math.hypot(east, north);
  // Below a tenth of the unit length the headings are effectively opposed.
  if (length < 0.1) {
    return null;
  }
  return { east: east / length, north: north / length };
}

/** Metres east and north of an origin, close enough over a few kilometres. */
function offsetFrom(origin: Positioned, rider: Positioned): { east: number; north: number } {
  return {
    east: EARTH_RADIUS_M * toRadians(rider.lng - origin.lng) * Math.cos(toRadians(origin.lat)),
    north: EARTH_RADIUS_M * toRadians(rider.lat - origin.lat),
  };
}

export function formation(riders: Positioned[]): Formation {
  const live = riders.filter(
    (rider) => rider.online && Number.isFinite(rider.lat) && Number.isFinite(rider.lng),
  );
  if (live.length < 2) {
    return { spreadM: 0, frontId: null, behindM: {} };
  }

  const direction = travelDirection(live);
  if (!direction) {
    // Without a heading, fall back to the widest gap between any two riders:
    // twenty riders is 190 pairs, and a ride caps out at twenty.
    let widest = 0;
    for (let i = 0; i < live.length; i += 1) {
      for (let j = i + 1; j < live.length; j += 1) {
        widest = Math.max(widest, metresBetween(live[i], live[j]));
      }
    }
    return { spreadM: widest, frontId: null, behindM: {} };
  }

  const origin = live[0];
  const along = live.map((rider) => {
    const offset = offsetFrom(origin, rider);
    return {
      id: rider.user_id,
      distance: offset.east * direction.east + offset.north * direction.north,
    };
  });
  const front = along.reduce((a, b) => (b.distance > a.distance ? b : a));

  const behindM: Record<string, number> = {};
  let spreadM = 0;
  for (const rider of along) {
    const behind = Math.max(0, front.distance - rider.distance);
    behindM[rider.id] = behind;
    spreadM = Math.max(spreadM, behind);
  }
  return { spreadM, frontId: front.id, behindM };
}

/** A GPS point on a finished ride: no speed stored, only where and when. */
export type Trace = { lat: number; lng: number; ts: string };

/**
 * The fastest the rider actually went, worked out from the saved track.
 *
 * Nothing records speed on a finished ride, but consecutive fixes give it away.
 * Two guards keep a single bad fix from inventing a number: segments shorter
 * than MIN_SEGMENT_MS are merged into the next one, because a 300 ms gap turns
 * GPS jitter into triple digits, and anything above MAX_PLAUSIBLE_MS is thrown
 * out as a glitch rather than a motorcycle.
 */
const MIN_SEGMENT_MS = 5_000;
/** 360 km/h. Faster than that is a jump between fixes, not a rider. */
const MAX_PLAUSIBLE_MS = 100;

export function maxSpeed(route: Trace[]): number | undefined {
  let best: number | undefined;
  let anchor: { point: Trace; at: number } | null = null;

  for (const point of route) {
    const at = new Date(point.ts).getTime();
    if (Number.isNaN(at)) {
      continue;
    }
    if (!anchor) {
      anchor = { point, at };
      continue;
    }
    const elapsed = at - anchor.at;
    if (elapsed < MIN_SEGMENT_MS) {
      continue; // too short to divide by; wait for the next fix
    }
    const speed = metresBetween(anchor.point, point) / (elapsed / 1000);
    if (speed <= MAX_PLAUSIBLE_MS) {
      best = best == null ? speed : Math.max(best, speed);
    }
    anchor = { point, at };
  }
  return best;
}

/**
 * How far a stretch of a saved track actually runs, along the ground.
 *
 * Here rather than in segments.ts because this module already owns route
 * geometry, and because the figure a rider watches while they drag the two
 * ends of a new segment has to be the same figure the server measures when
 * it decides whether what they picked is a road or a corner.
 */
export function routeLengthM(route: Coords[]): number {
  let total = 0;
  for (let i = 1; i < route.length; i += 1) {
    total += metresBetween(route[i - 1], route[i]);
  }
  return total;
}
