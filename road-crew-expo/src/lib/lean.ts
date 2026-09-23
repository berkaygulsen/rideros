/**
 * How far over the bike was.
 *
 * The obvious way to do this is wrong, and the reason is worth writing down
 * because every naive lean-angle app ships it: a motorcycle in a steady
 * corner is *balanced*. The resultant of gravity and the centrifugal force
 * points straight down through the bike's own vertical axis, which is exactly
 * what an accelerometer strapped to the bike measures as "down". So an
 * accelerometer that reads 40 degrees of lean at a standstill reads roughly
 * zero at 40 degrees in a corner. It is not a bug in the sensor; it is why a
 * rider can hold a cup of coffee through a bend.
 *
 * So the angle comes from the other direction. In a steady corner the lean
 * is fixed by how fast the bike is going and how tightly it is turning:
 *
 *     tan(lean) = v * ω / g
 *
 * where v is road speed and ω is the rate the bike is yawing — both of which
 * the phone already has: speed from the fix the location task is posting
 * anyway, yaw rate from the gyroscope. No magnetometer, no integration, no
 * drift.
 *
 * The gravity vector still earns its place twice. It is how the yaw axis is
 * found at all (the component of the gyro's rotation about "down"), which is
 * what makes the result independent of how the phone is clamped to the bars.
 * And below walking pace, where v·ω is meaningless, it is the only reading
 * there is — a bike being wheeled out of a garage really is leaning.
 *
 * Calibration is what makes the second of those honest. A phone in a cradle
 * angled 20 degrees towards the rider reads 20 degrees of lean standing
 * still, and a HUD that shows that number is lying. Two seconds of "hold it
 * straight" fixes it, and an uncalibrated app says so rather than quietly
 * showing a wrong angle.
 *
 * No imports: read by `node --test` as well as by the app.
 */

/** Metres per second squared. The one everybody means by g. */
export const G = 9.80665;

/**
 * Past this the bike is on its side rather than leaning. Knee-down on a track
 * is about 55; a MotoGP bike reaches 64 and this app is not on one.
 */
export const MAX_LEAN_DEG = 65;

/**
 * Below this the v·ω angle is noise — a bike doing 2 m/s can be yawing hard
 * in a car park while standing perfectly upright. About 14 km/h.
 */
export const LEAN_MIN_SPEED_MS = 4;

/** How long the rider holds the bike straight for the calibration ritual. */
export const CALIBRATION_MS = 2000;

/**
 * The most the readings may wander during those two seconds. A rider who
 * calibrates while still rolling, or with the phone in their hand, has to be
 * told to try again rather than given a garbage offset that poisons every
 * angle for the rest of the ride.
 */
export const CALIBRATION_SPREAD_DEG = 4;

/** Fewest samples worth believing. DeviceMotion at 20 Hz gives forty. */
export const CALIBRATION_MIN_SAMPLES = 12;

/** A three-axis reading in the device's own frame. */
export type Vec3 = { x: number; y: number; z: number };

/**
 * What the phone knows this instant.
 *
 * `gravity` is acceleration including gravity, in m/s². `rotationRate` is the
 * gyroscope in radians per second. `speedMs` comes from the location fix, not
 * from the sensors, and may be missing on the first fix of a ride.
 */
export type Motion = {
  gravity: Vec3;
  rotationRate: Vec3;
  speedMs?: number;
};

/**
 * What the phone reads as "upright" in the cradle it is actually clamped in.
 *
 * Stored rather than recomputed because a rider recalibrates when they move
 * the mount, not every ride — and a ride that starts with the bike already on
 * its side stand must not calibrate itself to that.
 */
export type Calibration = {
  /** Degrees the static reading is out by. Subtracted from every reading. */
  offsetDeg: number;
  /** When it was taken, so the app can say "calibrated this morning". */
  at: number;
};

/**
 * Roll of the phone relative to true down, in degrees, positive to the right.
 *
 * Portrait, screen towards the rider: gravity is (0, -g, 0) with the phone
 * upright and swings into +x as the bike goes over to the right, so the angle
 * is the one between the measured vector and straight down. Any other mount
 * orientation shows up as a constant offset, which is precisely what
 * calibration removes.
 *
 * Returns null when the vector is too short to have a direction — a phone in
 * genuine free fall, which on a motorcycle means it has left the mount.
 */
export function staticRollDeg(gravity: Vec3): number | null {
  const magnitude = Math.hypot(gravity.x, gravity.y, gravity.z);
  if (!Number.isFinite(magnitude) || magnitude < G / 4) {
    return null;
  }
  return (Math.atan2(gravity.x, -gravity.y) * 180) / Math.PI;
}

/**
 * The rate the bike is turning about its own vertical axis, radians per
 * second, positive for a right-hand bend.
 *
 * The projection of the gyro onto the gravity direction, which is what makes
 * the whole thing mount-independent: whichever way the phone is twisted in
 * its cradle, "down" is still down and the component of rotation about it is
 * still yaw.
 */
export function yawRate(motion: Motion): number | null {
  const { gravity, rotationRate } = motion;
  const magnitude = Math.hypot(gravity.x, gravity.y, gravity.z);
  if (!Number.isFinite(magnitude) || magnitude < G / 4) {
    return null;
  }
  // The bike's vertical axis points up, which is minus the gravity vector, so
  // a rotation of +ω about "up" projects onto ĝ as -ω. A right-hand bend is a
  // clockwise turn seen from above, which is negative about "up" — and
  // therefore positive along ĝ. Which is to say: the dot product with the
  // measured gravity direction already has the sign staticRollDeg uses, with
  // no negation needed. Two sign flips that cancel are worth spelling out,
  // because the only symptom of getting this wrong is a ride summary that
  // says the rider is much better at left-handers than they are.
  const dot =
    (rotationRate.x * gravity.x + rotationRate.y * gravity.y + rotationRate.z * gravity.z) /
    magnitude;
  return Number.isFinite(dot) ? dot : null;
}

/**
 * The lean angle, in degrees, positive to the right — or null when nothing
 * here can honestly produce one.
 *
 * Null rather than zero is the whole point. Zero means "upright", and a HUD
 * that shows zero because the phone has not been calibrated, or because the
 * fix carried no speed, is telling the rider something it does not know.
 */
export function leanDeg(motion: Motion, calibration: Calibration | null): number | null {
  if (!calibration) {
    return null;
  }
  const speed = motion.speedMs;
  if (speed != null && Number.isFinite(speed) && speed >= LEAN_MIN_SPEED_MS) {
    const omega = yawRate(motion);
    if (omega == null) {
      return null;
    }
    // tan(lean) = v·ω / g. atan rather than atan2: the sign is carried by ω
    // and the denominator is a positive constant.
    const radians = Math.atan((speed * omega) / G);
    return clampLean((radians * 180) / Math.PI);
  }

  // Walking pace or slower. The balanced-corner problem does not apply, so
  // the tilt of the gravity vector is the honest reading — once the mount's
  // own angle is taken out of it.
  const raw = staticRollDeg(motion.gravity);
  if (raw == null) {
    return null;
  }
  return clampLean(raw - calibration.offsetDeg);
}

/**
 * Clamps rather than discards. A phone that has come off its mount reports a
 * hundred degrees, and the right answer to that is "as far over as a bike
 * goes", not a gap in the trace.
 */
export function clampLean(deg: number): number {
  if (!Number.isFinite(deg)) {
    return 0;
  }
  return Math.max(-MAX_LEAN_DEG, Math.min(MAX_LEAN_DEG, deg));
}

/**
 * Turns two seconds of "hold it straight" into a mount offset.
 *
 * Refuses rather than averages when the readings wandered: a rider who
 * calibrated while still rolling would otherwise get an offset that is wrong
 * by however much they happened to be leaning, silently, for the rest of the
 * ride. Being told to do it again is cheap; a lying angle is not.
 */
export function calibrationFrom(samples: number[], now: number): Calibration | null {
  const usable = samples.filter((deg) => Number.isFinite(deg));
  if (usable.length < CALIBRATION_MIN_SAMPLES) {
    return null;
  }
  const min = Math.min(...usable);
  const max = Math.max(...usable);
  if (max - min > CALIBRATION_SPREAD_DEG) {
    return null;
  }
  const mean = usable.reduce((sum, deg) => sum + deg, 0) / usable.length;
  return { offsetDeg: Number(mean.toFixed(2)), at: now };
}

/**
 * The two numbers a rider actually wants at the end of a ride: how far over
 * they got each way.
 *
 * Separate sides because the interesting part is the difference. It is nearly
 * always there, nearly always the same side, and it is the one thing on a
 * ride summary that makes somebody go out and practise.
 */
export type LeanMaxima = { leftDeg: number; rightDeg: number };

export const NO_LEAN: LeanMaxima = { leftDeg: 0, rightDeg: 0 };

export function trackLean(maxima: LeanMaxima, deg: number | null): LeanMaxima {
  if (deg == null || !Number.isFinite(deg)) {
    return maxima;
  }
  if (deg < 0) {
    const left = Math.max(maxima.leftDeg, -deg);
    return left === maxima.leftDeg ? maxima : { ...maxima, leftDeg: left };
  }
  const right = Math.max(maxima.rightDeg, deg);
  return right === maxima.rightDeg ? maxima : { ...maxima, rightDeg: right };
}
