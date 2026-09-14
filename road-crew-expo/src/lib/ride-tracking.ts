import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Location from "expo-location";
import * as TaskManager from "expo-task-manager";
import { Platform } from "react-native";

import i18n from "@/i18n";
import { ApiError, putLocation } from "@/lib/api";
import { getAccessToken } from "@/lib/supabase";

const TASK = "rider-os-ride-location";
const RIDE_KEY = "rider-os.tracking.ride-id";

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
    try {
      await putLocation(token, rideId, {
        lat: fix.coords.latitude,
        lng: fix.coords.longitude,
        heading: normalizeHeading(fix.coords.heading),
        speed: normalizeSpeed(fix.coords.speed),
        accuracy: fix.coords.accuracy ?? undefined,
        ts: Math.round(fix.timestamp),
      });
    } catch (err) {
      if (isRideOver(err)) {
        // The ride finished while the app was not running, so nothing will ever
        // accept another fix. Without this the task keeps GPS and the Android
        // foreground service alive until the rider happens to open the app.
        await stopRideTracking();
        return;
      }
      // A dropped fix is not worth retrying: another one is seconds away.
      console.warn("location post failed", err);
    }
  },
);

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
}

export async function stopRideTracking(): Promise<void> {
  await AsyncStorage.removeItem(RIDE_KEY);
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
  if (!rideId && (await Location.hasStartedLocationUpdatesAsync(TASK))) {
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
