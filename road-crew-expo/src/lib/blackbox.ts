/**
 * The minute before it went quiet.
 *
 * A ring buffer that is overwritten all ride and only ever written down when
 * something happens. That ordering is the privacy property, not an
 * optimisation: a ride where nothing goes wrong leaves no telemetry anywhere
 * but in a few kilobytes of RAM that the next ride overwrites. Nothing is
 * uploaded, nothing is stored, nothing exists to be subpoenaed or leaked.
 *
 * What it holds is what an insurer, a lawyer or a rider arguing with a driver
 * actually needs: how fast, how far over, and where, second by second, for the
 * minute leading up to the impact. Not video, not audio, not anything that
 * needs a permission dialog.
 *
 * No imports: read by `node --test` as well as by the app.
 */

export type Frame = {
  /**
   * Epoch milliseconds while the buffer is live; rewritten to milliseconds
   * *before the crash* (so: negative) by `snapshot`, because a recording
   * should read the same whatever the phone's clock said.
   */
  t: number;
  lat?: number;
  lng?: number;
  /** Road speed, m/s. */
  speed?: number;
  /** Lean angle in degrees, positive right. Absent when uncalibrated. */
  lean?: number;
};

/**
 * How far back the recording goes. Sixty seconds is what the accident
 * reconstruction people ask for and about as far back as anything is still
 * relevant to what happened.
 */
export const WINDOW_MS = 60_000;

/**
 * The most frames kept. At the sensor loop's four hertz a minute is 240, so
 * this is headroom rather than a limit -- it exists so that a bug in the
 * caller's clock cannot turn a ring buffer into a memory leak.
 */
export const MAX_FRAMES = 600;

export type Ring = { frames: Frame[] };

export const EMPTY_RING: Ring = { frames: [] };

/**
 * Adds a frame and drops whatever has fallen out of the window.
 *
 * Returns a new ring rather than mutating, because the one thing this must
 * not do is hand the same array to `snapshot` that the sensor loop is still
 * writing into -- the upload would then race the next frame and the recording
 * would be of the seconds *after* the crash.
 */
export function push(ring: Ring, frame: Frame): Ring {
  const cutoff = frame.t - WINDOW_MS;
  const frames = ring.frames.filter((item) => item.t >= cutoff);
  frames.push(frame);
  // Trim from the front: the oldest second is the one worth losing.
  return { frames: frames.length > MAX_FRAMES ? frames.slice(frames.length - MAX_FRAMES) : frames };
}

/**
 * The recording, with time rebased so the moment of the crash is zero and
 * everything before it is negative.
 *
 * Absolute timestamps would make every reading of this file depend on what
 * the phone's clock happened to say, which on a phone that has been off for a
 * week in a garage is not much.
 */
export function snapshot(ring: Ring, at: number): Frame[] {
  return ring.frames
    .filter((frame) => frame.t >= at - WINDOW_MS && frame.t <= at)
    .map((frame) => ({ ...frame, t: Math.round(frame.t - at) }));
}

/**
 * CSV, because the person who ends up reading this has Excel and an insurance
 * claim, not a JSON viewer.
 *
 * Header row named in English regardless of the app's language: the file goes
 * to an adjuster or a lawyer, and a column called "yatış" in a spreadsheet
 * that lands in a European claims system helps nobody.
 */
export function toCSV(frames: Frame[]): string {
  const rows = ['t_ms,lat,lng,speed_ms,lean_deg'];
  for (const frame of frames) {
    rows.push(
      [
        frame.t,
        fixed(frame.lat, 6),
        fixed(frame.lng, 6),
        fixed(frame.speed, 2),
        fixed(frame.lean, 1),
      ].join(','),
    );
  }
  return rows.join('\n');
}

/** An empty cell rather than a zero: the reading was missing, not nought. */
function fixed(value: number | undefined, places: number): string {
  return value == null || !Number.isFinite(value) ? '' : value.toFixed(places);
}

/**
 * Rebuilds the ring from a recording that came back from the server, so the
 * export path is the same whether the rider is looking at this ride or one
 * from last spring.
 */
export function fromSamples(samples: unknown): Frame[] {
  if (!Array.isArray(samples)) {
    return [];
  }
  return samples.filter(
    (item): item is Frame =>
      typeof item === 'object' && item !== null && typeof (item as Frame).t === 'number',
  );
}
