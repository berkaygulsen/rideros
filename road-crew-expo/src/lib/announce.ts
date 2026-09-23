/**
 * Who gets to talk inside the helmet.
 *
 * There are four sources of sound on a motorcycle and only one pair of ears:
 * the group channel, our own warnings, navigation, and music. The order is
 * not negotiable — a rider mid-sentence to their group must not be talked
 * over by the app — so a warning that arrives while someone is speaking waits
 * for the gap rather than fighting for it.
 *
 * Waiting has a cost, though, and it is the interesting part: a warning about
 * gravel in a kilometre is worthless once the rider is on the gravel. So
 * every queued line carries a deadline, and one that misses it is dropped,
 * never spoken late. Silence beats a lie about where the hazard is.
 *
 * Everything here is pure. The speaking itself, the LiveKit "someone is
 * talking" flag and the timers live in ./speech.ts, which drives this.
 */

/**
 * What the app itself says, most urgent first. The group channel is not on
 * this list because the app never speaks for it — it is the thing being
 * waited for.
 */
export type Channel = 'hazard' | 'group' | 'weather' | 'fuel' | 'nav';

const RANK: Record<Channel, number> = {
  // Something on the road, now. This is the only one that is about safety.
  hazard: 4,
  // The group: somebody has been left behind, the sweep is past the junction,
  // the stop is coming. Above the weather because every one of these is about
  // a person rather than a forecast, and because the window in which "you can
  // go now" is useful to a rider standing at a junction is about four seconds.
  group: 3,
  // Rain ahead: minutes of notice, worth interrupting navigation for.
  weather: 2,
  // Fuel: important, never urgent. A tank does not empty in the next corner.
  fuel: 1,
  nav: 0,
};

export type Utterance = {
  /**
   * Identifies the thing being announced, not the sentence. Queueing the same
   * id twice keeps the newer text (distances go stale) and does not produce
   * two announcements.
   */
  id: string;
  channel: Channel;
  text: string;
  /** Epoch milliseconds after which saying this would be worse than silence. */
  expiresAt: number;
  /** 0..1, set from road speed by volumeFor. */
  volume: number;
};

/**
 * The queue never grows past a handful. If four warnings are already waiting
 * for a gap in the conversation, a fifth is noise: by the time it is spoken
 * the rider is past whatever it was about. Lowest rank is dropped first.
 */
export const MAX_QUEUED = 4;

/**
 * Adds a line, in priority order, and returns the new queue.
 *
 * Sorted on insert rather than on read so that whatever the drain manages to
 * say before the road goes quiet again is the most urgent thing there was.
 */
export function enqueue(queue: Utterance[], item: Utterance): Utterance[] {
  const next = queue.filter((queued) => queued.id !== item.id);
  next.push(item);
  next.sort((a, b) => RANK[b.channel] - RANK[a.channel] || a.expiresAt - b.expiresAt);
  return next.slice(0, MAX_QUEUED);
}

export type DrainState = {
  now: number;
  /** Someone on the group channel has the floor. */
  groupSpeaking: boolean;
  /** The app is already saying something. */
  busy: boolean;
};

/**
 * What to say next, and what to throw away.
 *
 * Returns the whole outcome rather than mutating, so the caller can log the
 * dropped lines and the tests can read them. `speak` is null whenever the
 * rider is owed silence — which is most of the time, and is the point.
 */
export function drain(
  queue: Utterance[],
  state: DrainState,
): { speak: Utterance | null; queue: Utterance[]; dropped: Utterance[] } {
  const dropped = queue.filter((item) => item.expiresAt <= state.now);
  const alive = queue.filter((item) => item.expiresAt > state.now);
  if (state.groupSpeaking || state.busy || alive.length === 0) {
    return { speak: null, queue: alive, dropped };
  }
  return { speak: alive[0], queue: alive.slice(1), dropped };
}

/**
 * How long a warning is still worth saying, from the moment it is queued.
 *
 * Tied to speed, because "in one kilometre" stops being true at a rate that
 * depends on how fast the rider is going: eight seconds of silence costs a
 * rider at 130 km/h nearly three hundred metres, and one in town forty.
 * Below a walking pace the distance is not moving, so the line keeps for a
 * good while.
 */
export function lifetimeMs(speedMs: number | undefined, marginM = 400): number {
  const speed = speedMs != null && Number.isFinite(speedMs) && speedMs > 1 ? speedMs : 1;
  return Math.min(30_000, Math.max(4_000, (marginM / speed) * 1000));
}

/**
 * Road speed in metres per second, in kilometres per hour, which is the only
 * unit anything below thinks in.
 */
const kmh = (speedMs: number | undefined) =>
  speedMs != null && Number.isFinite(speedMs) && speedMs > 0 ? speedMs * 3.6 : 0;

/**
 * Past this the wind is loud enough that a sentence is not heard, only a
 * word. Below it there is room to say where the thing is.
 */
export const TERSE_KMH = 100;

/**
 * Whether to say "radar" or "one kilometre to a speed trap".
 *
 * At 140 km/h under an open visor the rider gets perhaps one word before the
 * wind takes the rest, and a word they catch is worth more than a sentence
 * they do not. At 60 the distance is useful and there is time for it.
 */
export function isTerse(speedMs: number | undefined): boolean {
  return kmh(speedMs) >= TERSE_KMH;
}

/**
 * How loud, 0..1. Wind noise rises steeply with speed, so a level set at a
 * standstill is inaudible on a motorway and one set on a motorway is a shout
 * at the lights.
 *
 * ponytail: linear from town speed to motorway speed. Wind noise is nearer
 * cubic in reality, but the ceiling here is the headset's own volume curve,
 * which we cannot see; if riders report the ramp feels wrong, the honest fix
 * is a sensitivity slider, not a better polynomial.
 */
export function volumeFor(speedMs: number | undefined): number {
  const speed = kmh(speedMs);
  const ramp = Math.min(1, Math.max(0, (speed - 30) / 90));
  return Number((0.65 + 0.35 * ramp).toFixed(2));
}

/**
 * Distance rounded to something a person would say out loud: "five hundred
 * metres", "one kilometre". Nobody says "one point two seven kilometres",
 * and a synthesiser reading that out takes four seconds to do it.
 */
export function spokenDistanceM(distanceM: number): number {
  if (distanceM >= 900) {
    return Math.round(distanceM / 500) * 500;
  }
  return Math.max(100, Math.round(distanceM / 100) * 100);
}
