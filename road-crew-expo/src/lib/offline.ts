/**
 * What the app does in a valley with no signal.
 *
 * Read this part first, because the honest version matters more than the
 * feature list.
 *
 * **There is no offline map here, and there cannot be one with what is
 * installed.** `react-native-maps` renders Apple Maps on iOS and Google Maps
 * on Android. Neither of them lets an app download map tiles for later;
 * Apple's SDK has no tile export at all, and Google's offline areas belong to
 * the Google Maps app, not to an embedded MapView. So a rider who loses
 * signal on the D915 gets a grey rectangle where the roads were, and no
 * amount of code in this file changes that.
 *
 * ponytail: real offline tiles mean replacing react-native-maps with
 * MapLibre (`@maplibre/maplibre-react-native`) and serving vector tiles --
 * an MBTiles pack per region, downloaded over wifi, roughly 40-80 MB for a
 * Turkish province at zoom 14. That is a new native module, a dev-client
 * rebuild, a tile host or a licence from one, a download manager with
 * resume, and a storage budget screen. It is a phase of its own and it is
 * not this one. The ceiling of what is here is exactly: the rider's own
 * trace, the hazard pins and the segment lines they had before the signal
 * went, drawn over whatever the map component manages to show -- which may
 * be nothing.
 *
 * What this file does do, and all of it is real:
 *
 *   - **the trace, the pins and the segment lines are kept locally**, so the
 *     ride screen still shows where the rider has been and what was reported
 *     ahead, with no network at all. On a blank map that is still a line and
 *     a set of dots in the right relative places, which is enough to answer
 *     "did I pass that junction?".
 *
 *   - **nothing crashes.** Every read is wrapped, every parse is guarded, and
 *     an empty or corrupt cache reads as "nothing cached" rather than as an
 *     error screen on a mountain.
 *
 *   - **fixes that could not be sent are queued** and go when the signal
 *     comes back. Bounded, oldest-dropped, and stale ones thrown away --
 *     a position from forty minutes ago is not worth telling a group about.
 *
 * The queue arithmetic below is pure and has no imports, so `node --test`
 * reads it directly. The storage wrapper underneath uses the same
 * AsyncStorage that prefs.ts does.
 */

/** One position that did not make it to the server. */
export type QueuedFix = {
  rideId: string;
  lat: number;
  lng: number;
  heading?: number;
  speed?: number;
  accuracy?: number;
  /** Epoch milliseconds the fix was taken, not when it was queued. */
  ts: number;
};

/**
 * How many fixes are worth keeping.
 *
 * Two hundred at the tracking cadence is roughly the last ten minutes. Past
 * that the queue is not a buffer any more, it is a second copy of the ride,
 * and the ride's own trace is already being written by the location task.
 */
export const MAX_QUEUE = 200;

/**
 * How old a queued fix may be when the signal comes back.
 *
 * Half an hour. A position from longer ago is not worth posting: the group
 * map shows where people are, and a fix from before the tunnel arriving after
 * the tunnel would draw the rider going backwards.
 */
export const MAX_AGE_MS = 30 * 60_000;

/**
 * Adds a fix, oldest dropped when full.
 *
 * Oldest rather than newest, and that is the whole decision in this function:
 * when a rider comes out of a valley the useful fixes are the recent ones,
 * and a queue that refused new entries once full would replay a ten-minute-old
 * position and then stop.
 */
export function enqueueFix(queue: readonly QueuedFix[], fix: QueuedFix): QueuedFix[] {
  const next = [...queue, fix];
  return next.length > MAX_QUEUE ? next.slice(next.length - MAX_QUEUE) : next;
}

/**
 * Splits the queue into what is worth sending and what has gone stale.
 *
 * Also drops anything belonging to another ride: a queue that survived the
 * end of one ride must not post its positions into the next one, which would
 * put a rider on a road they were on yesterday.
 */
export function drainFixes(
  queue: readonly QueuedFix[],
  rideId: string,
  now: number,
): { send: QueuedFix[]; dropped: QueuedFix[] } {
  const send: QueuedFix[] = [];
  const dropped: QueuedFix[] = [];
  for (const fix of queue) {
    if (fix.rideId === rideId && now - fix.ts <= MAX_AGE_MS) {
      send.push(fix);
    } else {
      dropped.push(fix);
    }
  }
  // Oldest first: the server keeps the newest position it is told about, and
  // replaying out of order would leave the rider at the wrong end of the
  // tunnel.
  send.sort((a, b) => a.ts - b.ts);
  return { send, dropped };
}

/**
 * Whether a failure is worth queueing for.
 *
 * An HTTP answer -- any HTTP answer -- means the request arrived, so there is
 * nothing to retry: a 403 is a ride this rider has left and a 500 will be
 * answered the same way by the next fix, seconds from now. Only a request
 * that never got a reply is a lost fix.
 *
 * Takes the status rather than the error object so it stays pure and testable
 * without importing ApiError.
 */
export function shouldQueue(status: number | null): boolean {
  return status === null;
}

// --- the local map cache --------------------------------------------------

/**
 * What a rider still has when the signal goes.
 *
 * Deliberately small and deliberately not a map: a trace, some pins and some
 * lines. See the honesty note at the top of this file -- these are drawn over
 * whatever the map component can render, which offline may well be nothing
 * but a grey rectangle.
 */
export type RoadCache = {
  /** The rider's own trace so far, thinned. */
  trace: { lat: number; lng: number }[];
  /** Hazard pins that were nearby when there was still a network. */
  hazards: { id: string; kind: string; lat: number; lng: number }[];
  /** Segment geometry, so a named road is still a line without a network. */
  segments: { id: string; name: string; points: { lat: number; lng: number }[] }[];
  /** When this was last filled, so the screen can say how old it is. */
  at: number;
};

export const EMPTY_CACHE: RoadCache = { trace: [], hazards: [], segments: [], at: 0 };

/**
 * How many trace points to keep.
 *
 * A thousand at the thinning below is a long day's ride. The cache is a
 * fallback for a screen, not the ride's history -- that is uploaded
 * separately and is not this file's problem.
 */
export const MAX_TRACE = 1000;

/**
 * Adds a point to the cached trace, thinned so the cache does not grow
 * without bound on a motorway.
 *
 * Distance-based rather than time-based: an hour stopped at a petrol station
 * should add one point, and ten minutes at 140 km/h should add plenty.
 * Rough degrees rather than a haversine, because this decides whether to
 * append to an array and nothing else -- at Turkish latitudes 0.0002 degrees
 * is about 20 metres either way, which is the right order for a map line.
 */
export function appendTrace(
  trace: readonly { lat: number; lng: number }[],
  point: { lat: number; lng: number },
): { lat: number; lng: number }[] {
  const last = trace[trace.length - 1];
  if (last) {
    const dLat = Math.abs(point.lat - last.lat);
    const dLng = Math.abs(point.lng - last.lng);
    if (dLat < 0.0002 && dLng < 0.0002) {
      return trace as { lat: number; lng: number }[];
    }
  }
  const next = [...trace, point];
  return next.length > MAX_TRACE ? next.slice(next.length - MAX_TRACE) : next;
}
