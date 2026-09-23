/**
 * Where the offline queue and the road cache actually live.
 *
 * Split from offline.ts so that the arithmetic in there stays importable by
 * `node --test` -- the same split announce.ts and escalation.ts use. Nothing
 * in this file makes a decision; it reads, writes, and never throws.
 *
 * The AsyncStorage pattern is prefs.ts's: a memory cache in front of the
 * disk, because the background location task runs sixty times a minute and
 * cannot await a disk read on every fix.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';

import {
  EMPTY_CACHE,
  appendTrace,
  drainFixes,
  enqueueFix,
  type QueuedFix,
  type RoadCache,
} from './offline';

const QUEUE_KEY = 'rider-os.offline.queue';
const CACHE_KEY = 'rider-os.offline.road';

let queue: QueuedFix[] = [];
let cache: RoadCache = EMPTY_CACHE;
let loaded = false;

/** Fills both caches from disk. Called once, at startup, beside loadPrefs. */
export async function loadOffline(): Promise<void> {
  if (loaded) {
    return;
  }
  loaded = true;
  queue = (await read<QueuedFix[]>(QUEUE_KEY)) ?? [];
  cache = (await read<RoadCache>(CACHE_KEY)) ?? EMPTY_CACHE;
}

async function read<T>(key: string): Promise<T | null> {
  try {
    const raw = await AsyncStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    // Unreadable or half-written storage is "nothing cached". Never an error
    // screen: this whole file exists for the moment things are going wrong.
    return null;
  }
}

async function write(key: string, value: unknown): Promise<void> {
  try {
    await AsyncStorage.setItem(key, JSON.stringify(value));
  } catch {
    // It holds for this session, which is the session that matters.
  }
}

/** Remembers a fix the network would not take. */
export async function queueFix(fix: QueuedFix): Promise<void> {
  queue = enqueueFix(queue, fix);
  await write(QUEUE_KEY, queue);
}

/**
 * Hands back the fixes worth sending for this ride and empties the queue.
 *
 * Emptied before they are sent rather than after: a fix is one of a stream
 * arriving every few seconds, and losing one to a failed flush is nothing,
 * while replaying the whole queue every three seconds because the flush keeps
 * failing is a battery and a data bill.
 */
export async function takeQueuedFixes(rideId: string): Promise<QueuedFix[]> {
  if (queue.length === 0) {
    return [];
  }
  const { send } = drainFixes(queue, rideId, Date.now());
  queue = [];
  await write(QUEUE_KEY, queue);
  return send;
}

/** How many fixes are waiting, for the "signal yok" line on the ride screen. */
export function queuedCount(): number {
  return queue.length;
}

/** The road cache, synchronously. Empty before loadOffline has finished. */
export function roadCache(): RoadCache {
  return cache;
}

/** Adds a point to the cached trace. Thinned; see appendTrace. */
export async function cacheTrace(point: { lat: number; lng: number }): Promise<void> {
  const trace = appendTrace(cache.trace, point);
  if (trace === cache.trace) {
    return; // Too close to the last one to be worth a write.
  }
  cache = { ...cache, trace, at: Date.now() };
  await write(CACHE_KEY, cache);
}

/**
 * Keeps what the road ahead looked like while there was still a network.
 *
 * Called from the hazard and segment reads that already happen, never on a
 * fetch of its own: a background download to fill a cache is the kind of
 * thing that turns a two-hour ride into a ninety-minute one.
 */
export async function cacheRoad(
  part: Partial<Pick<RoadCache, 'hazards' | 'segments'>>,
): Promise<void> {
  cache = { ...cache, ...part, at: Date.now() };
  await write(CACHE_KEY, cache);
}

/** A new ride starts with an empty trace; the old one is history now. */
export async function resetRoadCache(): Promise<void> {
  cache = EMPTY_CACHE;
  queue = [];
  await write(CACHE_KEY, cache);
  await write(QUEUE_KEY, queue);
}
