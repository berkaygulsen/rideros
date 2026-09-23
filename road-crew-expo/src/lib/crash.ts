/**
 * Deciding that a rider has come off, without deciding it when they have not.
 *
 * A false alarm is more expensive than a missed one here, and not by a little.
 * A missed crash leaves the rider exactly where an app without this feature
 * would have left them. A false one rings a mother at midnight, and the
 * second time it happens the rider turns the feature off — at which point
 * every crash is missed, for ever. So the bar is three signals, all of them,
 * in order:
 *
 *   1. an impact. A peak in total acceleration well past anything a road
 *      surface produces.
 *   2. then stillness. A bike that is still being ridden after the bump was
 *      not a crash; it was a pothole, or the phone falling into the tank bag.
 *   3. then a speed that has gone to nothing and stayed there.
 *
 * Any two of them happen all the time. All three, in that order, inside the
 * same few seconds, is a motorcycle lying on a road.
 *
 * There is a fourth condition that is not a signal but a gate: the bike has
 * to have been moving beforehand. Without it, dropping the phone while
 * mounting it in a car park is a crash.
 *
 * Thresholds are a setting, not a constant. The same 4 g that means disaster
 * on a city commute is a Tuesday on a gravel track, and a rider who cannot
 * turn the sensitivity down is a rider who turns the feature off.
 *
 * No imports: read by `node --test` as well as by the app.
 */

/**
 * Where the rider says they ride.
 *
 * 'city' is the default because it is where most riding happens and where the
 * road is smoothest. 'trail' is for anyone whose normal Sunday involves the
 * bike leaving the ground. 'closed' is a track day, where the bike is crashed
 * and picked up again by marshals and the app has no business calling anyone.
 */
export type Sensitivity = 'city' | 'trail' | 'closed';

export type Thresholds = {
  /** Total acceleration, in g, that counts as an impact. */
  impactG: number;
  /** Below this much movement, in g away from 1, the phone is lying still. */
  stillG: number;
  /** How long it has to stay still, in ms. */
  stillMs: number;
  /** At or below this road speed, in m/s, the bike has stopped. */
  stoppedMs: number;
  /** The bike had to be doing at least this before the impact, in m/s. */
  armedMs: number;
  /**
   * How long after the impact the other two signals have to arrive. Past
   * this the impact is forgotten: a bump ten seconds before a red light is
   * not a crash followed by a stop.
   */
  windowMs: number;
};

export const SENSITIVITY: Record<Sensitivity, Thresholds> = {
  // A pothole at speed peaks around 2.5 g through a handlebar mount; a
  // kerbed front wheel rather more. Four is past both and comfortably under
  // a fall, which starts around 6.
  city: {
    impactG: 4,
    stillG: 0.25,
    stillMs: 6000,
    stoppedMs: 1.5,
    armedMs: 5,
    windowMs: 12_000,
  },
  // Off road the bike lands hard several times a minute and the rider is
  // usually fine. Higher bar, longer stillness, and a lower speed gate
  // because trail riding happens at 20 km/h.
  trail: {
    impactG: 7,
    stillG: 0.3,
    stillMs: 10_000,
    stoppedMs: 1.5,
    armedMs: 3,
    windowMs: 15_000,
  },
  // A track day. Somebody is already watching the corner the rider went down
  // in, and a phone ringing an emergency contact about it is worse than
  // useless. Deliberately almost unreachable rather than switched off: the
  // rider still rides home afterwards.
  closed: {
    impactG: 9,
    stillG: 0.2,
    stillMs: 20_000,
    stoppedMs: 1,
    armedMs: 8,
    windowMs: 25_000,
  },
};

export const DEFAULT_SENSITIVITY: Sensitivity = 'city';

/**
 * How long after an impact the speed reading is not believed.
 *
 * A GPS fix describes where the phone was a second or two ago, and the fix
 * that arrives at the moment of a crash still carries the speed the bike was
 * doing on the way into it. Without this grace the "they rode away, so they
 * are fine" rule fires on the impact sample itself and cancels every real
 * crash there has ever been.
 *
 * ponytail: one constant rather than a per-sensitivity figure. It is a
 * property of how GPS works, not of what the rider is riding on.
 */
export const SPEED_SETTLE_MS = 2500;

export type Sample = {
  /** Epoch milliseconds. */
  at: number;
  /** Total acceleration magnitude in g, gravity included. Upright still = 1. */
  totalG: number;
  /** Road speed in m/s from the location fix, or undefined between fixes. */
  speedMs?: number;
};

export type CrashState = {
  /** The bike has been moving fast enough for a crash to be possible. */
  armed: boolean;
  /** When the impact was seen, or null. */
  impactAt: number | null;
  /** The peak of that impact, in g, for the black box and the report. */
  peakG: number;
  /** When the phone last moved, which is what "still since" is counted from. */
  movedAt: number | null;
  /** The last speed seen at or below the stopped threshold, or null. */
  stoppedAt: number | null;
  /** True once all three have lined up. Latched: it does not un-crash. */
  crashed: boolean;
};

export const NO_CRASH: CrashState = {
  armed: false,
  impactAt: null,
  peakG: 0,
  movedAt: null,
  stoppedAt: null,
  crashed: false,
};

/**
 * One sample in, the new state out.
 *
 * Pure and total: no clock, no timers, no side effects. The caller feeds it
 * from the sensor loop and acts on `crashed` going true. Written this way
 * because the interesting behaviour is a sequence of samples over ten
 * seconds, and the only sane way to be confident about that is to write the
 * sequence down in a test rather than to ride a motorcycle into a kerb.
 */
export function feed(state: CrashState, sample: Sample, th: Thresholds): CrashState {
  if (state.crashed) {
    return state;
  }
  const { at, totalG } = sample;
  const speed = sample.speedMs;
  const moving = Math.abs(totalG - 1) > th.stillG;

  let next: CrashState = {
    ...state,
    movedAt: moving ? at : state.movedAt,
  };

  // The gate. A phone dropped on a driveway is not a crash, whatever the
  // accelerometer says, because the bike was never going anywhere.
  if (speed != null && speed >= th.armedMs) {
    next = { ...next, armed: true };
  }

  // Signal one. Only the first peak in a window matters: a bike sliding down
  // a road produces a dozen, and restarting the clock on each of them would
  // push the stillness test out past the window every time.
  if (next.armed && totalG >= th.impactG && next.impactAt == null) {
    next = { ...next, impactAt: at, peakG: totalG, movedAt: at, stoppedAt: null };
  } else if (next.impactAt != null && totalG > next.peakG) {
    next = { ...next, peakG: totalG };
  }

  const impactAt = next.impactAt;
  if (impactAt == null) {
    return next;
  }

  // The window. An impact that produced neither stillness nor a stop inside
  // it was a pothole, and the rider is still riding.
  if (at - impactAt > th.windowMs) {
    return { ...next, armed: false, impactAt: null, peakG: 0, stoppedAt: null };
  }

  // Signal three, tracked before two so a fix arriving late still counts.
  if (speed != null) {
    if (speed <= th.stoppedMs) {
      next = { ...next, stoppedAt: next.stoppedAt ?? at };
    } else if (at - impactAt >= SPEED_SETTLE_MS) {
      // Moving again, and long enough after the impact that this is a real
      // reading rather than the lagging fix from the way in. The rider rode
      // away from whatever that was, which is the single most reliable
      // "they are fine" there is.
      return { ...next, impactAt: null, peakG: 0, stoppedAt: null };
    }
  }

  // Signal two. Counted from the last movement rather than from the impact,
  // so a bike that bounces twice before settling still has to lie still.
  const stillSince = next.movedAt ?? impactAt;
  const stillEnough = at - stillSince >= th.stillMs;
  const stopped = next.stoppedAt != null;

  if (stillEnough && stopped) {
    return { ...next, crashed: true };
  }
  return next;
}

/**
 * Forgets everything. Called when a ride ends, and when a rider cancels an
 * alert — a rider who has picked the bike up and is standing beside it must
 * not be asked again ten seconds later.
 */
export function resetCrash(): CrashState {
  return NO_CRASH;
}

/**
 * Total acceleration in g from a three-axis reading in m/s².
 *
 * ponytail: the magnitude, not the vertical component. A crash is not fussy
 * about direction and the magnitude needs no orientation, which means it
 * needs no calibration either — so crash detection keeps working on a phone
 * whose owner never did the two-second ritual. That is deliberate: lean angle
 * is a feature, this is a safety net.
 */
export function totalG(x: number, y: number, z: number): number {
  const magnitude = Math.hypot(x, y, z);
  return Number.isFinite(magnitude) ? magnitude / 9.80665 : 1;
}
