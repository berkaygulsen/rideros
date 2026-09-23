/**
 * The sensor half of a ride: how far over the bike went, how roughly it was
 * ridden, and whether it has stopped moving in a way that means trouble.
 *
 * A module with state rather than a hook, for the same reason road-watch.ts
 * is one: the part that matters runs with no screen mounted. A rider who has
 * come off is not looking at their phone, and a crash detector that only
 * works while the ride screen is in the foreground is a crash detector that
 * works on the sofa.
 *
 * The decisions themselves live next door in pure functions -- lean.ts,
 * crash.ts, score.ts, escalation.ts, blackbox.ts -- and are tested there.
 * What is here is the awkward half: the sensor subscription, the sample rate,
 * the battery, the countdown's timer, and the one request that goes out when
 * the countdown runs out.
 *
 * Battery budget. The accelerometer is the expensive thing in this file, and
 * the rate is the whole of the cost, so it is not a constant:
 *
 *   - 20 Hz while the bike is moving, because an impact peak lasts about
 *     fifty milliseconds and a slower loop simply does not see it;
 *   - 5 Hz stopped at lights, where there is nothing to catch;
 *   - 5 Hz in cooling mode, where the screen is off and the only thing still
 *     wanted is the safety net.
 *
 * The black box records at four hertz whatever the sensor is doing: a minute
 * of telemetry is for reconstructing a crash, not for analysing a suspension.
 */
import { DeviceMotion, type DeviceMotionMeasurement } from 'expo-sensors';
import * as Battery from 'expo-battery';
import { Vibration } from 'react-native';

import { raiseSos, resolveSos, setRideTelemetry } from './api';
import { EMPTY_RING, push as pushFrame, snapshot, type Frame, type Ring } from './blackbox';
import {
  DEFAULT_SENSITIVITY,
  feed,
  NO_CRASH,
  SENSITIVITY,
  totalG,
  type CrashState,
} from './crash';
import { due, type Step } from './escalation';
import {
  calibrationFrom,
  clampLean,
  leanDeg,
  NO_LEAN,
  staticRollDeg,
  trackLean,
  CALIBRATION_MS,
  type Calibration,
  type LeanMaxima,
  type Motion,
} from './lean';
import { countPair, NO_COUNTS, safetyScore, type RideCounts, type SpeedSample } from './score';
import { prefs, setPref } from './prefs';
import { say, stopSpeaking } from './speech';
import i18n from '@/i18n';

/** Sensor intervals, in milliseconds. See the battery note above. */
const FAST_MS = 50;
const SLOW_MS = 200;
/** Above this road speed the bike is moving and the fast rate is warranted. */
const MOVING_MS = 2;
/** One black-box frame every quarter second, whatever the sensor rate is. */
const FRAME_MS = 250;
/** How often the countdown redraws and checks what is due. */
const TICK_MS = 500;

/**
 * Battery level at which the screen goes off on its own.
 *
 * Not a warning: a warning is something a rider reads at a petrol station,
 * and this has to happen while they are riding. Below this the ride keeps
 * recording and keeps talking, and the screen stops costing anything.
 */
const BATTERY_FLOOR = 0.15;

/**
 * How long the screen may stay lit on a ride before the same thing happens.
 *
 * ponytail: a proxy for heat, and an unashamedly crude one. Neither iOS nor
 * Android exposes a thermal reading through any Expo surface -- iOS has
 * ProcessInfo.thermalState but nothing in expo-* wraps it, and reading it
 * means a native module. What is observable from here is that a phone
 * clamped to a handlebar in July, screen at full brightness, charging off the
 * bike, is hot after about an hour, and that a phone which shuts itself down
 * mid-ride is worse than one that dimmed itself at minute sixty. So: an hour
 * and a half of screen, then the screen goes and the measuring carries on.
 *
 * The ceiling is that it fires on a cool day too, which is why it is a mode
 * the rider can tap out of rather than a lock. The upgrade is a small native
 * module exposing thermalState on iOS and BatteryManager temperature on
 * Android; everything below reads `cooling` and would not change.
 */
const SCREEN_BUDGET_MS = 90 * 60_000;

export type CoolingReason = 'battery' | 'heat' | null;

/** The countdown between "something happened" and "somebody knows". */
export type Alert = {
  startedAt: number;
  /** Which stages have fired, so a throttled timer cannot skip one. */
  taken: Step[];
  /** The server's alert, once the group stage has raised one. */
  alertId: string | null;
  /** Whether the accelerometer or a thumb started this. */
  source: 'manual' | 'crash';
  /** Set when the raise failed, so the screen can offer 112 rather than lie. */
  failed: boolean;
};

export type TelemetryState = {
  /** Degrees, positive right. Null when uncalibrated or not yet known. */
  leanDeg: number | null;
  maxima: LeanMaxima;
  calibration: Calibration | null;
  /** The two-second ritual is running. */
  calibrating: boolean;
  cooling: boolean;
  coolingReason: CoolingReason;
  counts: RideCounts;
  /** 0..100, or null on a ride too short to say anything about. */
  score: number | null;
  alert: Alert | null;
};

const EMPTY: TelemetryState = {
  leanDeg: null,
  maxima: NO_LEAN,
  calibration: null,
  calibrating: false,
  cooling: false,
  coolingReason: null,
  counts: NO_COUNTS,
  score: null,
  alert: null,
};

let state: TelemetryState = EMPTY;
let listeners: ((state: TelemetryState) => void)[] = [];

let motionSub: { remove: () => void } | null = null;
let batterySub: { remove: () => void } | null = null;
let ticker: ReturnType<typeof setInterval> | null = null;

let rideId: string | null = null;
let token: string | null = null;
let screenLitSince = 0;

let crash: CrashState = NO_CRASH;
let ring: Ring = EMPTY_RING;
let lastFrameAt = 0;
let lastSpeed: SpeedSample | null = null;
let here: { lat: number; lng: number } | null = null;
let intervalMs = SLOW_MS;
/** Static roll readings collected during the calibration ritual. */
let calibrationSamples: number[] | null = null;

export function telemetryState(): TelemetryState {
  return state;
}

/** The ride screen's window onto all of this. Returns its own unsubscribe. */
export function subscribeTelemetry(fn: (state: TelemetryState) => void): () => void {
  listeners.push(fn);
  return () => {
    listeners = listeners.filter((item) => item !== fn);
  };
}

function publish(patch: Partial<TelemetryState>): void {
  state = { ...state, ...patch };
  for (const fn of listeners) {
    fn(state);
  }
}

// --- the loop -------------------------------------------------------------

/**
 * Starts measuring. Called when tracking starts, alongside the GPS.
 *
 * Never throws: a device with no gyroscope, or one that refuses the sensor,
 * still has a map, a track and an SOS button. Everything here is an addition
 * to a ride, not a condition of one.
 */
export async function startTelemetry(id: string, accessToken: string): Promise<void> {
  stopTelemetry();
  rideId = id;
  token = accessToken;
  screenLitSince = Date.now();
  state = { ...EMPTY, calibration: prefs().leanCalibration };
  publish({});

  try {
    if (!(await DeviceMotion.isAvailableAsync())) {
      return;
    }
    setRate(SLOW_MS);
    motionSub = DeviceMotion.addListener(onMotion);
  } catch {
    // No sensor, no permission, an emulator. The ride is unaffected.
  }

  try {
    await refreshCooling();
    batterySub = Battery.addBatteryLevelListener(() => void refreshCooling());
  } catch {
    // No battery API: the screen budget below still covers the heat case.
  }
}

/** Stops everything and forgets the ride. */
export function stopTelemetry(): void {
  motionSub?.remove();
  motionSub = null;
  batterySub?.remove();
  batterySub = null;
  if (ticker) {
    clearInterval(ticker);
    ticker = null;
  }
  Vibration.cancel();
  rideId = null;
  token = null;
  crash = NO_CRASH;
  ring = EMPTY_RING;
  lastSpeed = null;
  here = null;
  lastFrameAt = 0;
  calibrationSamples = null;
  intervalMs = SLOW_MS;
  state = EMPTY;
  for (const fn of listeners) {
    fn(state);
  }
}

function setRate(ms: number): void {
  if (intervalMs === ms) {
    return;
  }
  intervalMs = ms;
  try {
    DeviceMotion.setUpdateInterval(ms);
  } catch {
    // Some devices ignore the request and run at their own rate. Everything
    // downstream works off timestamps, so a different rate is not a bug.
  }
}

function onMotion(measurement: DeviceMotionMeasurement): void {
  const now = Date.now();
  const gravity = measurement.accelerationIncludingGravity;
  if (!gravity) {
    return;
  }

  // The calibration ritual: two seconds of "hold it straight", collected as
  // raw static roll so the offset it produces is the mount's own angle.
  if (calibrationSamples) {
    const roll = staticRollDeg(gravity);
    if (roll != null) {
      calibrationSamples.push(roll);
    }
    return;
  }

  const motion: Motion = {
    gravity,
    // expo-sensors reports the gyroscope in degrees per second, on axes it
    // calls alpha/beta/gamma for x/y/z. Everything in lean.ts is radians on
    // x/y/z, which is what the maths wants.
    rotationRate: measurement.rotationRate
      ? {
          x: toRadians(measurement.rotationRate.alpha),
          y: toRadians(measurement.rotationRate.beta),
          z: toRadians(measurement.rotationRate.gamma),
        }
      : { x: 0, y: 0, z: 0 },
    speedMs: lastSpeed?.speedMs,
  };

  const deg = leanDeg(motion, state.calibration);
  const maxima = trackLean(state.maxima, deg);
  if (deg !== state.leanDeg || maxima !== state.maxima) {
    publish({ leanDeg: deg, maxima });
  }

  // Crash detection runs off the magnitude, which needs no calibration: lean
  // angle is a feature, this is a safety net, and a rider who never did the
  // two-second ritual still gets it.
  if (prefs().crashDetection) {
    const g = totalG(gravity.x, gravity.y, gravity.z);
    const thresholds = SENSITIVITY[prefs().crashSensitivity ?? DEFAULT_SENSITIVITY];
    const before = crash.crashed;
    crash = feed(crash, { at: now, totalG: g, speedMs: lastSpeed?.speedMs }, thresholds);
    if (crash.crashed && !before) {
      beginAlert('crash');
    }
  }

  if (now - lastFrameAt >= FRAME_MS) {
    lastFrameAt = now;
    ring = pushFrame(ring, frameOf(now, deg));
  }
}

function frameOf(now: number, deg: number | null): Frame {
  const frame: Frame = { t: now };
  if (here) {
    frame.lat = here.lat;
    frame.lng = here.lng;
  }
  if (lastSpeed) {
    frame.speed = lastSpeed.speedMs;
  }
  if (deg != null) {
    frame.lean = clampLean(deg);
  }
  return frame;
}

const toRadians = (deg: number) => (deg * Math.PI) / 180;

/**
 * One location fix, handed over by road-watch so there is a single place the
 * ride's position stream is read.
 *
 * Speed is what makes both halves of this file work: without it the lean
 * angle falls back to the static reading and the crash gate never arms.
 */
export function observeFix(fix: { lat: number; lng: number; speed?: number }): void {
  here = { lat: fix.lat, lng: fix.lng };
  const speed = fix.speed;
  if (speed == null || !Number.isFinite(speed)) {
    return;
  }
  const sample: SpeedSample = { at: Date.now(), speedMs: speed };
  if (lastSpeed) {
    const counts = countPair(state.counts, lastSpeed, sample);
    if (counts !== state.counts) {
      publish({ counts, score: safetyScore(counts) });
    }
  }
  lastSpeed = sample;
  // The rate follows the bike, not the screen: the expensive sampling only
  // happens where there is something to catch.
  setRate(speed > MOVING_MS && !state.cooling ? FAST_MS : SLOW_MS);
}

// --- calibration ----------------------------------------------------------

/**
 * The two-second ritual.
 *
 * Resolves false when the readings wandered, which is a rider who calibrated
 * while still rolling or with the phone in their hand. Being asked to do it
 * again is cheap; an offset that is wrong by however much they were leaning
 * poisons every angle for the rest of the ride.
 */
export async function calibrate(): Promise<boolean> {
  let owned = false;
  if (!motionSub) {
    // Calibrating from the settings screen, with no ride running.
    try {
      if (!(await DeviceMotion.isAvailableAsync())) {
        return false;
      }
      DeviceMotion.setUpdateInterval(FAST_MS);
      motionSub = DeviceMotion.addListener(onMotion);
      owned = true;
    } catch {
      return false;
    }
  }

  calibrationSamples = [];
  publish({ calibrating: true });
  await new Promise((resolve) => setTimeout(resolve, CALIBRATION_MS));

  const samples = calibrationSamples ?? [];
  calibrationSamples = null;
  const calibration = calibrationFrom(samples, Date.now());
  publish({ calibrating: false, calibration: calibration ?? state.calibration });

  if (owned) {
    motionSub?.remove();
    motionSub = null;
    intervalMs = SLOW_MS;
  }
  if (!calibration) {
    return false;
  }
  await setPref('leanCalibration', calibration);
  return true;
}

// --- heat and battery -----------------------------------------------------

/**
 * Decides whether the screen should go dark, and says so once.
 *
 * Never turns cooling off on its own: a rider who taps the screen back on
 * gets it back, and a phone that dims and brightens and dims again on the
 * motorway is worse than one that stays dim.
 */
async function refreshCooling(): Promise<void> {
  if (state.cooling) {
    return;
  }
  let reason: CoolingReason = null;
  try {
    const level = await Battery.getBatteryLevelAsync();
    const charging = (await Battery.getBatteryStateAsync()) === Battery.BatteryState.CHARGING;
    if (level >= 0 && level <= BATTERY_FLOOR && !charging) {
      reason = 'battery';
    }
  } catch {
    // No battery reading. The screen budget below still applies.
  }
  if (!reason && screenLitSince > 0 && Date.now() - screenLitSince >= SCREEN_BUDGET_MS) {
    reason = 'heat';
  }
  if (!reason) {
    return;
  }
  publish({ cooling: true, coolingReason: reason });
  // Said out loud, because a rider whose screen has just gone black needs to
  // know it was deliberate. Silence here reads as a crashed app.
  say({
    id: 'cooling',
    channel: 'nav',
    text: i18n.t(reason === 'battery' ? 'telemetry.speech.battery' : 'telemetry.speech.cooling'),
    speedMs: lastSpeed?.speedMs,
  });
}

/** The rider tapping the black screen. Measurement never stopped. */
export function wakeScreen(): void {
  screenLitSince = Date.now();
  publish({ cooling: false, coolingReason: null });
}

/** Called on a timer by the ride screen so the heat proxy can come due. */
export function checkCooling(): void {
  void refreshCooling();
}

// --- the alert ------------------------------------------------------------

/**
 * Opens the countdown.
 *
 * Both paths land here: the accelerometer deciding a rider has come off, and
 * a thumb on the SOS button. They differ only in the source that travels with
 * the alert -- a held button means the rider was conscious a second ago, and
 * whoever receives it should be told which of the two this was.
 *
 * The countdown itself is a tick over pure functions in escalation.ts. Doing
 * it with four timers would mean four things to cancel, and cancelling is the
 * part that has to be perfect.
 */
export function beginAlert(source: 'manual' | 'crash'): void {
  if (state.alert) {
    return;
  }
  // A held SOS button is not a question. The rider spent a second confirming
  // it and is asking for help now, so the two stages that exist to find out
  // whether they are conscious are already answered: the countdown starts
  // thirty seconds in, the group is told on this tick, and what is left
  // running is the emergency contact and the cancel button.
  const manual = source === 'manual';
  publish({
    alert: {
      startedAt: Date.now() - (manual ? 30_000 : 0),
      taken: manual ? ['alarm', 'ask'] : [],
      alertId: null,
      source,
      failed: false,
    },
  });
  if (ticker) {
    clearInterval(ticker);
  }
  ticker = setInterval(tick, TICK_MS);
  tick();
}

function tick(): void {
  const alert = state.alert;
  if (!alert) {
    return;
  }
  const elapsed = Date.now() - alert.startedAt;
  const steps = due(elapsed, alert.taken);
  if (steps.length === 0) {
    // Still publish, so the ring on screen keeps moving.
    publish({ alert: { ...alert } });
    return;
  }
  publish({ alert: { ...alert, taken: [...alert.taken, ...steps] } });
  for (const step of steps) {
    runStep(step);
  }
}

function runStep(step: Step): void {
  switch (step) {
    case 'alarm':
      // ponytail: the phone's own vibrator and the speech engine at full
      // volume, not a siren. A real alarm tone needs an audio module this
      // app does not ship, and adding one for a single asset is a native
      // rebuild and an App Store review for a sound. The ceiling is obvious
      // -- a vibrating phone in a tank bag is not audible to a passer-by --
      // and the upgrade is expo-audio with one looping file.
      Vibration.vibrate([0, 600, 300, 600, 300], true);
      say({ id: 'sos-alarm', channel: 'hazard', text: i18n.t('sos.speech.alarm') });
      break;
    case 'ask':
      say({ id: 'sos-ask', channel: 'hazard', text: i18n.t('sos.speech.areYouOk') });
      break;
    case 'group':
      void raise();
      break;
    case 'contacts':
      say({ id: 'sos-contacts', channel: 'hazard', text: i18n.t('sos.speech.contacts') });
      break;
  }
}

/**
 * Raises the alert with the server, black box and all.
 *
 * One request, not two: a phone that is about to be underneath a motorcycle
 * gets one chance to talk. From here the server's own ladder keeps climbing
 * -- group, clubs, emergency contacts -- on its own clock, which is what
 * covers the rider whose phone nobody is going to touch again.
 */
async function raise(): Promise<void> {
  const alert = state.alert;
  if (!alert || !token) {
    return;
  }
  try {
    const raised = await raiseSos(token, {
      ride_id: rideId ?? undefined,
      source: alert.source,
      lat: here?.lat,
      lng: here?.lng,
      black_box: snapshot(ring, Date.now()),
    });
    publish({ alert: { ...(state.alert ?? alert), alertId: raised.id } });
  } catch {
    // Out of signal in a valley, which is exactly where this matters most.
    // The screen has to say so and offer 112 rather than show a countdown
    // that reached nobody.
    publish({ alert: { ...(state.alert ?? alert), failed: true } });
  }
}

/**
 * "Ben iyiyim."
 *
 * Stops the countdown here and, if the server was already told, tells it the
 * alarm is over -- which fans an all-clear out to everyone who was woken.
 * Without that, the next real SOS from this rider is met with "he did this
 * last week too".
 */
export function cancelAlert(): void {
  const alert = state.alert;
  if (!alert) {
    return;
  }
  if (ticker) {
    clearInterval(ticker);
    ticker = null;
  }
  Vibration.cancel();
  stopSpeaking();
  // A rider standing beside their bike must not be asked again ten seconds
  // later by the same impact.
  crash = NO_CRASH;
  publish({ alert: null });

  if (alert.alertId && token) {
    const id = alert.alertId;
    const accessToken = token;
    void resolveSos(accessToken, id).catch(() => {
      // The alarm is off on this phone either way. The server's ladder stops
      // at the next rung when nobody answers, which is the failure mode this
      // degrades to.
    });
  }
}

// --- the end of the ride --------------------------------------------------

/**
 * Sends the ride's telemetry up as the rider stops.
 *
 * The counts the score comes from never leave the phone; these five numbers
 * are the whole of what the server learns about how somebody rides.
 */
export async function finishTelemetry(accessToken: string, id: string): Promise<void> {
  const { counts, maxima } = state;
  const score = safetyScore(counts);
  if (score == null) {
    // A ride too short to score is a ride with nothing to say. Sending zeroes
    // would put "0/100" on a trip to the shops.
    return;
  }
  try {
    await setRideTelemetry(accessToken, id, {
      score,
      harsh_brakes: counts.harshBrakes,
      harsh_accels: counts.harshAccels,
      max_lean_left_deg: Number(maxima.leftDeg.toFixed(1)),
      max_lean_right_deg: Number(maxima.rightDeg.toFixed(1)),
      // Never displayed, on this phone or anywhere else. It exists so the
      // server can keep a ride that went past the national ceiling off the
      // monthly boards, which is what stops a kilometre table turning into a
      // speed table.
      max_speed_ms: Number(counts.topSpeedMs.toFixed(1)),
    });
  } catch {
    // A missing score costs a tile on a summary screen. It is not worth an
    // error in front of a rider who has just taken their helmet off.
  }
}

/** The recording as it stands, for the export on the ride summary. */
export function currentRecording(): Frame[] {
  return snapshot(ring, Date.now());
}
