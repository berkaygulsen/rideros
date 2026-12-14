/**
 * The wind gate: when a rider's microphone is allowed through to the group.
 *
 * An open mic is the right default on a bike — a rider in winter gloves at 100
 * km/h cannot find a button — but an open mic also sends the wind to nineteen
 * other helmets for two hours. The gate closes the channel while nobody is
 * talking and opens it the instant somebody is.
 *
 * Two decisions shape everything here.
 *
 * The threshold is **measured, never guessed**. A level set in a quiet garage
 * is meaningless at 90 km/h: wind noise on a motorcycle is louder than speech
 * in a living room, and it changes with the bike, the helmet, the visor and
 * the speed. So the rider measures the ambience where they are, on the move,
 * and the numbers below are the margin around that measurement.
 *
 * And the gate **fails open**. Every unknown here — a level sink that goes
 * quiet, a mic that reports nothing, a threshold nobody measured — resolves to
 * a live microphone. A rider who cannot say "dur" is a worse outcome than a
 * rider whose wind the group hears.
 */

/** The floor of the scale: the level sinks report RMS in 0..1, and 0 is here. */
export const SILENCE_DB = -60;

/**
 * How far above the measured ambience a sound has to be to count as speech.
 *
 * A tuning knob, not a derivation. Wind is not flat — a gust or an overtaking
 * lorry sits several dB above the average — and the helmet mic is inches from
 * the mouth, so speech normally lands 15-20 dB over the noise floor. Too low
 * and every gust opens the channel; too high and a quiet "dur" never gets out.
 * Verify on the bike (POC 5/6) before trusting it.
 */
export const MARGIN_DB = 6;

/**
 * Which part of the measured ambience counts as the noise floor.
 *
 * Not the average and not the peak. The three seconds may contain a cough or a
 * passing car, and the mean would drag the threshold up over the rider's own
 * voice for the rest of the ride; the peak would do it worse. The upper
 * quartile keeps the normal top of the wind under the gate while a short
 * transient only moves it by a fraction of a dB.
 */
export const FLOOR_PERCENTILE = 0.75;

/** How long the gate stays open after the level falls back under the bar. */
export const HANGOVER_MS = 1200;

/** How long "measure the ambience" listens for. */
export const MEASURE_MS = 3000;

/**
 * Fewer readings than this in MEASURE_MS and the measurement is refused rather
 * than believed: it means the level sink was barely delivering, and a threshold
 * built on four samples of a gust would shut the rider up all day.
 */
export const MIN_SAMPLES = 12;

/** Above this the bar would be so close to clipping that nothing opens it. */
const CEILING_DB = -6;

/** RMS amplitude (0..1, what both platform sinks report) as dBFS. */
export function toDb(rms: number): number {
  if (!(rms > 0)) {
    return SILENCE_DB;
  }
  return Math.max(SILENCE_DB, 20 * Math.log10(Math.min(1, rms)));
}

/**
 * The threshold to gate on, from a few seconds of ambience in dBFS, or null
 * when too little was heard to stand behind — the caller keeps the mic open
 * and asks the rider to measure again.
 */
export function thresholdFrom(samplesDb: number[]): number | null {
  if (samplesDb.length < MIN_SAMPLES) {
    return null;
  }
  const sorted = [...samplesDb].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.floor(sorted.length * FLOOR_PERCENTILE));
  const floor = sorted[index] as number;
  return Math.min(CEILING_DB, Math.max(SILENCE_DB + MARGIN_DB, floor + MARGIN_DB));
}

/** How long the gate has left to stay open. `openUntil` is a clock reading. */
export type Gate = { openUntil: number };

/** Shut, and the state to start from: an app that just opened is not mid-word. */
export const SHUT: Gate = { openUntil: 0 };

/**
 * One level reading. Opening is immediate — the first syllable is exactly the
 * one a rider shouts — and closing waits out the hangover so the gate does not
 * chop the gaps between words out of a sentence.
 */
export function feed(gate: Gate, db: number, thresholdDb: number, at: number): Gate {
  return db >= thresholdDb ? { openUntil: at + HANGOVER_MS } : gate;
}

/** Whether the microphone should be passing audio at `at`. */
export function isOpen(gate: Gate, at: number): boolean {
  return at < gate.openUntil;
}
