import { requireOptionalNativeModule } from 'expo-modules-core';
import { Platform } from 'react-native';

/**
 * The ride's lock screen / Dynamic Island activity on iOS.
 *
 * Every function here is a no-op that resolves rather than throws when the
 * activity cannot exist: on Android, on iOS below 16.2, in Expo Go and any
 * other build without the native module, and when the rider has Live Activities
 * switched off in Settings. This runs on a phone strapped to a moving
 * motorcycle — a decoration on the lock screen is never worth taking a ride
 * down with it, so nothing below can reject.
 *
 * Native side: modules/rider-live-activity (the RiderLiveActivity Expo module).
 * The widget target that draws it: plugins/withLiveActivity.js.
 */

type NativeLiveActivity = {
  /** False when the rider has turned Live Activities off for this app. */
  isSupported(): boolean;
  start(title: string): Promise<boolean>;
  update(
    elapsedSeconds: number,
    distanceM: number,
    spreadM: number,
    sos: boolean,
  ): Promise<boolean>;
  end(): Promise<boolean>;
};

/**
 * Null on Android and wherever the module was not linked. requireOptional
 * returns null instead of throwing, but it is still wrapped: a missing native
 * runtime altogether (tests, web) should not take the import down with it.
 */
const native: NativeLiveActivity | null = (() => {
  if (Platform.OS !== 'ios') {
    return null;
  }
  try {
    return requireOptionalNativeModule<NativeLiveActivity>('RiderLiveActivity');
  } catch {
    return null;
  }
})();

/** What the three figures on the activity read, straight off the live ride. */
export type RideActivityState = {
  /** Seconds since the ride started. */
  elapsedSeconds: number;
  /** The rider's own distance so far, in metres. */
  distanceM: number;
  /** Front rider to back rider, in metres. */
  spreadM: number;
  /** Someone in the group pressed SOS; the activity turns red. */
  sos: boolean;
};

/**
 * Whether an activity is on screen: true, false, or null for "nobody has asked
 * yet". Null matters — expo-location can relaunch the JS in the background
 * after the app was killed, and the activity from before the kill is still
 * running even though this module has just been loaded fresh. The native side
 * re-adopts it on the first update, so an unknown state has to be treated as
 * worth trying rather than as a no.
 */
let live: boolean | null = null;

/** Runs `work`, swallowing anything it throws. Returns false when it did. */
async function quietly(work: () => Promise<boolean>): Promise<boolean> {
  try {
    return await work();
  } catch {
    // Unsupported OS, revoked permission, a throttled request: all of them are
    // "no activity", none of them are worth a rejected promise mid-ride.
    return false;
  }
}

/** Puts the ride on the lock screen. Silently does nothing when it cannot. */
export async function startRideActivity({ title }: { title: string }): Promise<void> {
  if (!native) {
    return;
  }
  live = await quietly(() => native.start(title));
}

/** Pushes the current figures. Silently does nothing when there is no activity. */
export async function updateRideActivity(state: RideActivityState): Promise<void> {
  if (!native || live === false) {
    return;
  }
  // The rider dismissed it, or the system ended it: remember that, so the
  // caller can stop assembling figures nothing will draw.
  live = await quietly(() =>
    native.update(
      Math.max(0, Math.round(state.elapsedSeconds)),
      Math.max(0, state.distanceM),
      Math.max(0, state.spreadM),
      state.sos,
    ),
  );
}

/** Takes the ride off the lock screen. Safe to call when none is running. */
export async function endRideActivity(): Promise<void> {
  live = false;
  if (!native) {
    return;
  }
  await quietly(() => native.end());
}

/**
 * Whether it is still worth gathering figures for the activity. False on
 * Android, in Expo Go, once the rider has swiped the activity away and once the
 * ride has ended — the answer that stops the caller doing work for a lock
 * screen nobody is looking at.
 */
export function isRideActivityLive(): boolean {
  return native != null && live !== false;
}

/**
 * Whether an activity could be shown at all right now. Nothing in this module
 * needs to ask first — the calls above are already total — but a settings
 * screen may want to explain why the lock screen stays empty.
 */
export function isRideActivitySupported(): boolean {
  if (!native) {
    return false;
  }
  try {
    return native.isSupported();
  } catch {
    return false;
  }
}
