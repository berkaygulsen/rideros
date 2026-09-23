/**
 * Settings that belong to this phone rather than to this rider.
 *
 * Glove mode and the spoken warnings are about the hardware in the tank bag:
 * whether there is a headset paired, whether the gloves are winter ones,
 * whether it rains here. Putting them on the profile would follow a rider to
 * a borrowed phone with no intercom and start it talking to itself, and would
 * cost a migration and a round trip to read a boolean the location task needs
 * sixty times a minute.
 *
 * Read through a memory cache, because the background location task cannot
 * await AsyncStorage on every fix and still be a battery budget.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';

import type { Sensitivity } from './crash';
import type { Calibration } from './lean';

const KEY = 'rider-os.prefs';

export type Prefs = {
  /**
   * Bigger targets on the ride screen and a lock against the phantom touches
   * a wet screen produces. Default off: it costs screen space, and a rider in
   * summer gloves on a dry day does not need it.
   */
  gloveMode: boolean;
  /** Spoken hazard, weather and fuel warnings. */
  voiceWarnings: boolean;
  /** Reporting hazards at all — the map, the pad, the pins. */
  hazardsEnabled: boolean;
  /**
   * What the phone reads as upright in the cradle it is clamped in.
   *
   * This belongs to the phone more than anything else here does: it is a
   * property of a specific handset in a specific mount, and carrying it to a
   * borrowed phone would make every angle it showed wrong by the difference
   * between two cradles. Null means the ritual has not been done, and the HUD
   * says so rather than showing an angle it cannot stand behind.
   */
  leanCalibration: Calibration | null;
  /**
   * How hard the phone has to be hit before it starts counting down. The
   * same 4 g is a disaster in traffic and a Tuesday on a gravel track, and a
   * rider who cannot turn this down is a rider who turns the feature off.
   */
  crashSensitivity: Sensitivity;
  /** Crash detection at all. On by default; the whole point is that it is. */
  crashDetection: boolean;
};

export const DEFAULT_PREFS: Prefs = {
  gloveMode: false,
  voiceWarnings: true,
  hazardsEnabled: true,
  leanCalibration: null,
  crashSensitivity: 'city',
  crashDetection: true,
};

let cache: Prefs = DEFAULT_PREFS;
let loaded = false;

/**
 * The current settings, synchronously. Before loadPrefs has finished this is
 * the defaults, which is the right answer for the first second of a ride:
 * warnings on, lock off.
 */
export function prefs(): Prefs {
  return cache;
}

/** Fills the cache from disk. Called once, at startup. */
export async function loadPrefs(): Promise<Prefs> {
  if (loaded) {
    return cache;
  }
  try {
    const raw = await AsyncStorage.getItem(KEY);
    if (raw) {
      // Spread over the defaults so a build that adds a setting reads the
      // stored ones rather than starting from undefined.
      cache = { ...DEFAULT_PREFS, ...(JSON.parse(raw) as Partial<Prefs>) };
    }
  } catch {
    // Unreadable settings are the defaults. Nothing here is worth an error
    // screen on the way into a ride.
  }
  loaded = true;
  return cache;
}

/** Changes one setting and writes the lot back. */
export async function setPref<K extends keyof Prefs>(key: K, value: Prefs[K]): Promise<Prefs> {
  cache = { ...cache, [key]: value };
  loaded = true;
  try {
    await AsyncStorage.setItem(KEY, JSON.stringify(cache));
  } catch {
    // It will hold for this session and be the default next time, which is
    // better than refusing the toggle.
  }
  return cache;
}
