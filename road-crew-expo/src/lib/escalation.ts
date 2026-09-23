/**
 * The minute between "something happened" and "somebody knows".
 *
 * This is the part of crash detection a rider experiences, and it is designed
 * around one question: what does a rider who is completely fine have to do to
 * stop it, and how easily can they do it with a glove on and a bike on top of
 * their leg?
 *
 * Answer: one large target, for the whole minute, never moving. Everything
 * else is arranged around that.
 *
 *   0 s   an alarm, loud, and the cancel button. Loud because the phone is in
 *         a tank bag and the rider is wearing a helmet, and because a passer-by
 *         hearing it is a feature.
 *   10 s  the app asks out loud. A rider who is winded but conscious answers
 *         by tapping; one who is not, does not.
 *   30 s  the group is told. Reversible in the sense that matters -- they are
 *         the people already on this road.
 *   60 s  the emergency contact. This is the one that cannot be taken back,
 *         which is why it is last.
 *
 * The server's own ladder keeps climbing after that, on its own clock, for
 * the rider who is unconscious and whose phone has stopped being touched. The
 * two are independent on purpose: this timeline needs no network, and the
 * server's needs no app.
 *
 * No imports: read by `node --test` as well as by the app.
 */

/**
 * What the app does at a given second.
 *
 * 'alarm' is the siren and the screen. 'ask' is the spoken question.
 * 'group' raises the alert with the server, which tells the ride. 'contacts'
 * is the emergency contact, reached from this phone because a contact without
 * a Rider OS account cannot be reached any other way.
 */
export type Step = 'alarm' | 'ask' | 'group' | 'contacts';

export type Stage = { at: number; step: Step };

export const STAGES: Stage[] = [
  { at: 0, step: 'alarm' },
  { at: 10_000, step: 'ask' },
  { at: 30_000, step: 'group' },
  { at: 60_000, step: 'contacts' },
];

/** The whole countdown, which is how long the cancel button has to stay put. */
export const TOTAL_MS = 60_000;

/**
 * Which steps have come due and have not been taken yet.
 *
 * Returns a list rather than one step because a phone that was asleep, or a
 * timer the OS throttled, can jump from 8 seconds to 35 in one tick -- and
 * the right behaviour then is to do both the things that were missed, not to
 * silently skip to the newest.
 */
export function due(elapsedMs: number, taken: readonly Step[]): Step[] {
  return STAGES.filter((stage) => elapsedMs >= stage.at && !taken.includes(stage.step)).map(
    (stage) => stage.step,
  );
}

/**
 * Seconds left before the next thing happens, for the countdown on screen.
 * Null once the last stage has passed, where the screen stops counting and
 * says what it did instead.
 */
export function secondsToNext(elapsedMs: number): number | null {
  const next = STAGES.find((stage) => stage.at > elapsedMs);
  if (!next) {
    return null;
  }
  return Math.max(0, Math.ceil((next.at - elapsedMs) / 1000));
}

/** What the countdown is counting towards, for the line under the clock. */
export function nextStep(elapsedMs: number): Step | null {
  return STAGES.find((stage) => stage.at > elapsedMs)?.step ?? null;
}

/**
 * How far round the ring to draw, 0..1.
 *
 * Over the whole minute rather than per stage: a ring that resets three times
 * reads as three separate countdowns, and the rider needs to see one thing
 * running out.
 */
export function progress(elapsedMs: number): number {
  return Math.max(0, Math.min(1, elapsedMs / TOTAL_MS));
}
