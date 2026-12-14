import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Location from "expo-location";
import * as TaskManager from "expo-task-manager";
import { Platform } from "react-native";

import i18n from "@/i18n";
import { ApiError, getLocations, getRide, putLocation } from "@/lib/api";
import { shouldQueue } from "@/lib/offline";
import { formation } from "@/lib/group";
import {
  endRideActivity,
  isRideActivityLive,
  isRideActivitySupported,
  startRideActivity,
  updateRideActivity,
} from "@/lib/live-activity";
import { cacheTrace, queueFix, takeQueuedFixes } from "@/lib/offline-store";
import { observe, resetRoadWatch } from "@/lib/road-watch";
import { startTelemetry, stopTelemetry } from "@/lib/telemetry";
import { getAccessToken, supabase } from "@/lib/supabase";

const TASK = "rider-os-ride-location";
const RIDE_KEY = "rider-os.tracking.ride-id";
/** What the Live Activity needs and a location fix does not carry. */
const ACTIVITY_KEY = "rider-os.tracking.activity";

export type TrackingMode = "balanced" | "high";

/**
 * Balanced is the default: a group map does not need a fix per second, and a
 * two-hour ride has to survive on one battery. High is for the rider who wants
 * a tighter trace and is on a charger.
 */
const MODES: Record<TrackingMode, Location.LocationTaskOptions> = {
  balanced: {
    accuracy: Location.Accuracy.Balanced,
    timeInterval: 3000,
    distanceInterval: 15,
  },
  high: {
    accuracy: Location.Accuracy.High,
    timeInterval: 1000,
    distanceInterval: 5,
  },
};

export type PermissionOutcome = {
  foreground: boolean;
  /** False means the map freezes once the screen locks, but the ride still works. */
  background: boolean;
};

/**
 * Fixes are posted over HTTP rather than the ride socket. The socket belongs to
 * a mounted screen; this task keeps running with the screen off, which is the
 * normal state of a phone in a tank bag.
 */
TaskManager.defineTask<{ locations: Location.LocationObject[] }>(
  TASK,
  async ({ data, error }) => {
    if (error || !data?.locations?.length) {
      return;
    }
    const rideId = await AsyncStorage.getItem(RIDE_KEY);
    if (!rideId) {
      // The ride ended while a fix was in flight; stop rather than post to a
      // ride the rider has left.
      await stopRideTracking();
      return;
    }
    const token = await getAccessToken();
    if (!token) {
      return;
    }
    // Only the newest fix matters: the map shows where the rider is now, and the
    // server throttles anything faster than it wants anyway.
    const fix = data.locations[data.locations.length - 1];
    // The road ahead: hazards, the weather up the route, what is left in the
    // tank. It runs here, before the fix is posted, because this task is the
    // only thing still running with the screen off and a warning a rider
    // hears only when they unlock the phone is not a warning.
    const rangeKm = watchRoad(fix, token);
    // The trace, kept locally before anything is sent. It is what the ride
    // screen draws when there is no signal -- over a blank map, because
    // react-native-maps cannot cache tiles. See src/lib/offline.ts.
    await cacheTrace({ lat: fix.coords.latitude, lng: fix.coords.longitude }).catch(() => {});
    const body = {
      lat: fix.coords.latitude,
      lng: fix.coords.longitude,
      heading: normalizeHeading(fix.coords.heading),
      speed: normalizeSpeed(fix.coords.speed),
      accuracy: fix.coords.accuracy ?? undefined,
      range_km: rangeKm ?? undefined,
      ts: Math.round(fix.timestamp),
    };
    try {
      await putLocation(token, rideId, body);
      // The signal is back. Anything the valley swallowed goes now, oldest
      // first; stale fixes are dropped rather than sent, or the group map
      // would draw the rider coming back out of the tunnel backwards.
      await flushQueued(token, rideId);
    } catch (err) {
      if (isRideOver(err)) {
        // The ride finished while the app was not running, so nothing will ever
        // accept another fix. Without this the task keeps GPS and the Android
        // foreground service alive until the rider happens to open the app.
        await stopRideTracking();
        return;
      }
      if (shouldQueue(err instanceof ApiError ? err.status : null)) {
        // No reply at all: the request never arrived, so the fix is worth
        // keeping. An HTTP answer of any kind is not -- a 500 will be
        // answered the same way by the next fix, seconds from now.
        await queueFix({ rideId, ...body }).catch(() => {});
      } else {
        console.warn("location post failed", err);
      }
    }
    // Last, and never in the way: the lock screen is the least important thing
    // this task does.
    await refreshRideActivity(token, rideId);
  },
);

/**
 * Sends what the valley swallowed. Best effort in both directions: a flush
 * that fails drops those fixes rather than putting them back, because they
 * are one of a stream arriving every few seconds and retrying them forever
 * costs more battery than they are worth.
 */
async function flushQueued(token: string, rideId: string): Promise<void> {
  try {
    const pending = await takeQueuedFixes(rideId);
    for (const fix of pending) {
      await putLocation(token, rideId, {
        lat: fix.lat,
        lng: fix.lng,
        heading: fix.heading,
        speed: fix.speed,
        accuracy: fix.accuracy,
        ts: fix.ts,
      });
    }
  } catch (err) {
    console.warn("offline flush failed", err);
  }
}

/**
 * Hands the fix to the road watch, and never lets it break the ride.
 *
 * Everything it does is a nicety next to reporting a position: if the hazard
 * fetch throws, the weather service is down or there is no speech engine on
 * the device, the rider is still on the map and still has SOS.
 */
function watchRoad(fix: Location.LocationObject, token: string): number | null {
  try {
    return observe(
      {
        lat: fix.coords.latitude,
        lng: fix.coords.longitude,
        heading: normalizeHeading(fix.coords.heading),
        speed: normalizeSpeed(fix.coords.speed),
      },
      token,
    );
  } catch (err) {
    console.warn("road watch failed", err);
    return null;
  }
}

/** True when the server will not accept fixes for this ride again. */
function isRideOver(error: unknown): boolean {
  if (!(error instanceof ApiError)) {
    return false; // Offline, or the server is having a moment: keep going.
  }
  switch (error.reason) {
    case "ride_closed":
    case "ride_not_live":
    case "ride_not_found":
    case "not_member":
    case "membership_not_found":
    case "kicked":
      return true;
    default:
      // A 401 is a token problem, not a finished ride; getAccessToken retries.
      return error.status === 403 || error.status === 404;
  }
}

/** The server rejects anything outside 0-359.99; -1 means "unknown" on iOS. */
function normalizeHeading(heading: number | null): number | undefined {
  if (heading == null || heading < 0) {
    return undefined;
  }
  return heading % 360;
}

/** Negative speed means "unknown"; the server caps at 200 m/s. */
function normalizeSpeed(speed: number | null): number | undefined {
  if (speed == null || speed < 0) {
    return undefined;
  }
  return Math.min(speed, 200);
}

/**
 * The ride's Live Activity (iOS lock screen and Dynamic Island).
 *
 * It hangs off tracking rather than off the ride screen because it has to keep
 * moving with the screen closed and the phone locked, which is the only state
 * that makes a lock-screen activity worth having. Every call into
 * src/lib/live-activity.ts is already a no-op everywhere it cannot work, so
 * nothing below is conditional on the platform.
 */

/** Ride facts a location fix does not carry, stashed when tracking starts. */
type ActivityContext = {
  /** Epoch milliseconds the ride started, for the elapsed clock. */
  startedAt: number;
  /** The rider's own id, to find their distance among the group's positions. */
  selfId: string;
};

/**
 * An SOS is a moment, not a mode: the activity stays red for this long after
 * one, then goes back to normal on its own.
 */
const SOS_WINDOW_MS = 5 * 60_000;

let sosUntil = 0;

/**
 * Turns the activity red. Held in memory only: a ride that outlives the app
 * process comes back without it, which is the right answer — an alert nobody
 * is looking at any more should not still be flashing an hour later.
 */
export function markRideSos(): void {
  sosUntil = Date.now() + SOS_WINDOW_MS;
}

export function clearRideSos(): void {
  sosUntil = 0;
}

/** One refresh at a time: a slow link must not queue them up behind each other. */
let refreshing = false;

/**
 * Pushes the three figures the in-app HUD shows. Costs one GET per fix, which
 * is the only way to learn the group's spread with no socket open.
 */
async function refreshRideActivity(token: string, rideId: string): Promise<void> {
  // Android, Expo Go, an activity the rider has swiped away: the GET below is
  // the only extra network this feature costs, so do not spend it on a lock
  // screen that will never show it.
  if (refreshing || !isRideActivityLive()) {
    return;
  }
  refreshing = true;
  try {
    const raw = await AsyncStorage.getItem(ACTIVITY_KEY);
    if (!raw) {
      return;
    }
    const context = JSON.parse(raw) as ActivityContext;
    const { riders } = await getLocations(token, rideId);
    const self = riders.find((rider) => rider.user_id === context.selfId);
    await updateRideActivity({
      elapsedSeconds: (Date.now() - context.startedAt) / 1000,
      distanceM: self?.distance_m ?? 0,
      // formation() drops riders whose fixes have gone stale, so this is the
      // same figure LiveHud labels YAYILIM.
      spreadM: formation(riders).spreadM,
      sos: sosUntil > Date.now(),
    });
  } catch {
    // A missed refresh costs a stale tile for a few seconds. The fix above has
    // already been posted, which is the part that matters.
  } finally {
    refreshing = false;
  }
}

/**
 * Looks up the ride's title and start time, then opens the activity. Called
 * without awaiting so a slow lookup never delays the GPS starting.
 */
async function openRideActivity(rideId: string): Promise<void> {
  // Nothing to open on Android, in Expo Go, or when the rider has turned Live
  // Activities off — and no reason to spend a round trip finding out.
  if (!isRideActivitySupported()) {
    return;
  }
  try {
    const token = await getAccessToken();
    if (!token) {
      return;
    }
    const [ride, session] = await Promise.all([
      getRide(token, rideId),
      supabase?.auth.getSession() ?? Promise.resolve(null),
    ]);
    const selfId = session?.data.session?.user.id;
    if (!selfId) {
      return;
    }
    // The ride may have been left while this was in flight; starting an
    // activity for it now would leave one nothing ever ends.
    if ((await AsyncStorage.getItem(RIDE_KEY)) !== rideId) {
      return;
    }
    await AsyncStorage.setItem(
      ACTIVITY_KEY,
      JSON.stringify({
        startedAt: ride.started_at ? new Date(ride.started_at).getTime() : Date.now(),
        selfId,
      } satisfies ActivityContext),
    );
    await startRideActivity({ title: ride.title });
  } catch {
    // No title, no activity. The ride is unaffected.
  }
}

export async function requestTrackingPermissions(): Promise<PermissionOutcome> {
  const foreground = await Location.requestForegroundPermissionsAsync();
  if (!foreground.granted) {
    return { foreground: false, background: false };
  }
  // Android only offers "Allow all the time" after foreground is granted, and
  // iOS escalates the same way. A refusal here is survivable.
  const background = await Location.requestBackgroundPermissionsAsync();
  return { foreground: true, background: background.granted };
}

export async function startRideTracking(
  rideId: string,
  mode: TrackingMode,
): Promise<void> {
  await AsyncStorage.setItem(RIDE_KEY, rideId);
  // The accelerometer starts with the GPS, not with the ride screen: a rider
  // who has come off is not looking at their phone, and a crash detector that
  // only runs in the foreground is one that works on the sofa.
  const accessToken = await getAccessToken();
  if (accessToken) {
    await startTelemetry(rideId, accessToken);
  }
  if (await Location.hasStartedLocationUpdatesAsync(TASK)) {
    await Location.stopLocationUpdatesAsync(TASK);
  }
  await Location.startLocationUpdatesAsync(TASK, {
    ...MODES[mode],
    showsBackgroundLocationIndicator: true,
    pausesUpdatesAutomatically: false,
    // Android runs location updates in their own foreground service; the voice
    // service cannot host them because expo-location owns this one.
    foregroundService:
      Platform.OS === "android"
        ? {
            notificationTitle: i18n.t("ride.tracking.title"),
            notificationBody: i18n.t("ride.tracking.body"),
            notificationColor: "#FF6A00",
          }
        : undefined,
  });
  // Deliberately not awaited: it needs a round trip for the ride's title, and
  // the caller is waiting to know that the GPS is running, not the lock screen.
  void openRideActivity(rideId);
}

export async function stopRideTracking(): Promise<void> {
  // Yesterday's pins, yesterday's kilometres and anything half-spoken go with
  // the ride that produced them.
  resetRoadWatch();
  // Including the ring buffer: a minute of telemetry from a ride that is over
  // has nothing to be evidence of, and keeping it would mean the one place it
  // lives stops being "only while something might happen".
  stopTelemetry();
  await AsyncStorage.removeItem(RIDE_KEY);
  await AsyncStorage.removeItem(ACTIVITY_KEY);
  clearRideSos();
  await endRideActivity();
  if (await Location.hasStartedLocationUpdatesAsync(TASK)) {
    await Location.stopLocationUpdatesAsync(TASK);
  }
}

/**
 * Clears tracking left running by a force-kill: the task survives the app, and
 * a rider who never returns would otherwise keep broadcasting.
 */
export async function stopOrphanedTracking(): Promise<void> {
  const rideId = await AsyncStorage.getItem(RIDE_KEY);
  if (rideId) {
    return;
  }
  // The same force-kill leaves the Live Activity on the lock screen with
  // nothing left holding a handle to it.
  await AsyncStorage.removeItem(ACTIVITY_KEY);
  await endRideActivity();
  if (await Location.hasStartedLocationUpdatesAsync(TASK)) {
    await Location.stopLocationUpdatesAsync(TASK);
  }
}

/** The rider's own last fix, for centring the map before the first update. */
export async function getCurrentFix(): Promise<Location.LocationObject | null> {
  try {
    return await Location.getLastKnownPositionAsync({ maxAge: 60_000 });
  } catch {
    return null;
  }
}
