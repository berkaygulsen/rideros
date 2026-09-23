/**
 * Everything the app learns about the road while the rider is on it.
 *
 * One entry point, `observe`, called from the background location task for
 * every fix — with the screen off, the phone locked and the app not on
 * screen, which is where a phone in a tank bag spends a ride. It owns three
 * things that all hang off the same stream of positions:
 *
 *   - the hazard pins ahead, and the one spoken warning each of them gets;
 *   - the question a rider is asked once they reach a pin ("still there?");
 *   - the weather up the road and what is left in the tank.
 *
 * It is a module with state rather than a hook because a hook needs a mounted
 * screen and this has to work without one. The ride screen subscribes to it
 * for the map and the overlays; the task drives it.
 *
 * The battery budget is the design constraint. A fix arrives every three
 * seconds; none of the three concerns above may cost a request that often.
 * So each has its own interval and its own cache, and the per-fix work is
 * arithmetic on a list already in memory.
 */
import {
  listHazards,
  refreshAngelPosition,
  listBikes,
  voteHazard,
  type BikeDetail,
  type HazardPin,
} from './api';
import { isTerse } from './announce';
import { rangeKm as rangeOf, LOW_RANGE_KM } from './fuel';
import { metresBetween, type Coords } from './group';
import { approaching, isExpired, needsRefresh, reached, type Fix } from './hazards';
import { hazardPhrase } from './hazards-ui';
import { cacheRoad } from './offline-store';
import { prefs } from './prefs';
import { say, stopSpeaking } from './speech';
import { observeFix } from './telemetry';
import { fetchWeather, type Conditions } from './weather';
import i18n from '@/i18n';

/**
 * A box big enough to cover a quarter of an hour at motorway speed, so the
 * refetch is a few times an hour rather than a few times a minute.
 */
const RADIUS_KM = 25;
/** Pins expire; a cache older than this may be holding ghosts. */
const HAZARD_MAX_AGE_MS = 10 * 60_000;
/** Weather does not change in three seconds, or in three minutes. */
const WEATHER_INTERVAL_MS = 20 * 60_000;
/** The garage only changes when the rider changes it. */
const BIKE_INTERVAL_MS = 15 * 60_000;
/** How long the "is it still there?" question stays on screen unanswered. */
export const QUESTION_MS = 25_000;

export type RoadState = {
  /** The pins in range, for the map. */
  hazards: HazardPin[];
  /** The warning just spoken, so the screen can show it too. Cleared on its own. */
  warning: { hazard: HazardPin; distanceM: number; at: number } | null;
  /** The pin the rider has just reached and is being asked about. */
  question: { hazard: HazardPin; at: number } | null;
  weather: Conditions | null;
  /** Kilometres left in this rider's tank, or null without the figures. */
  rangeKm: number | null;
};

const EMPTY: RoadState = {
  hazards: [],
  warning: null,
  question: null,
  weather: null,
  rangeKm: null,
};

let state: RoadState = EMPTY;
let listeners: ((state: RoadState) => void)[] = [];

let cache: { centre: Coords; radiusKm: number; at: number } | null = null;
/** Spoken once each, per ride. A second warning about the same pin is noise. */
const announced = new Set<string>();
const asked = new Set<string>();
let weatherAt = 0;
let rainAnnounced = false;
let bike: BikeDetail | null = null;
let bikeAt = 0;
let lowFuelAnnounced = false;
/** Metres ridden this session, because the server's odometer only moves at the end. */
let riddenM = 0;
let lastFix: Coords | null = null;
/** One refresh in flight at a time: a slow link must not queue them up. */
let refreshing = false;

export function roadState(): RoadState {
  return state;
}

/** The ride screen's window onto all of this. Returns its own unsubscribe. */
export function subscribeRoad(fn: (state: RoadState) => void): () => void {
  listeners.push(fn);
  return () => {
    listeners = listeners.filter((item) => item !== fn);
  };
}

function publish(patch: Partial<RoadState>): void {
  state = { ...state, ...patch };
  for (const fn of listeners) {
    fn(state);
  }
}

/**
 * One location fix. Returns the rider's remaining range so the caller can put
 * it on the wire with the fix — that is how the group learns whose tank is
 * lowest without asking twenty phones for their garage.
 *
 * Nothing here is awaited. The three refreshes fetch in the background and
 * land in the cache for a later fix; the work done on *this* fix is arithmetic
 * over a list already in memory. That matters because the caller's next line
 * is posting the position, and a slow forecast server has no business holding
 * a rider off everyone else's map.
 *
 * The cost is that the first fix of a ride warns about nothing and reports no
 * range. The second one, three seconds later, does.
 */
export function observe(fix: Fix, token: string): number | null {
  accumulate(fix);

  // The sensors need the fix as much as the hazard map does: the lean angle
  // is worked out from speed and yaw rate together, and the crash detector
  // will not arm until it has seen the bike moving. Handing it over here
  // rather than subscribing to location twice keeps one stream of positions
  // and one battery budget.
  observeFix(fix);

  if (prefs().hazardsEnabled) {
    void refreshHazards(fix, token);
    warnAboutHazards(fix);
    askAboutHazard(fix);
  }
  void refreshWeather(fix);
  void refreshBike(token);

  return state.rangeKm;
}

/** Distance covered since the last fix, which is fuel burnt. */
function accumulate(fix: Fix): void {
  if (lastFix) {
    const moved = metresBetween(lastFix, fix);
    // Below five metres it is GPS jitter, not travel — the same floor the
    // server uses on the ride's own distance.
    if (moved >= 5) {
      riddenM += moved;
    }
  }
  lastFix = { lat: fix.lat, lng: fix.lng };
}

async function refreshHazards(fix: Fix, token: string): Promise<void> {
  const now = Date.now();
  if (refreshing || !needsRefresh(cache, fix, now, HAZARD_MAX_AGE_MS)) {
    // Between fetches, drop anything that has run out while it sat here. The
    // whole point of the feature is not showing stale pins, and a cache is
    // exactly where a stale pin would survive.
    const live = state.hazards.filter((hazard) => !isExpired(hazard, now));
    if (live.length !== state.hazards.length) {
      publish({ hazards: live });
    }
    return;
  }
  refreshing = true;
  try {
    // No heading in the query: the box is cached and reused while the rider
    // turns, so it has to hold both carriageways. The direction filter is
    // applied per fix below, where the current heading is known.
    const { hazards } = await listHazards(token, {
      lat: fix.lat,
      lng: fix.lng,
      radius_km: RADIUS_KM,
    });
    cache = { centre: { lat: fix.lat, lng: fix.lng }, radiusKm: RADIUS_KM, at: now };
    publish({ hazards });
    // Kept on disk as well as in memory, so the pins survive the app being
    // killed in a valley and come back with the ride screen. They are drawn
    // over whatever the map component manages to render, which offline may
    // be nothing at all -- see the honesty note in src/lib/offline.ts.
    void cacheRoad({
      hazards: hazards.map((h) => ({ id: h.id, kind: h.kind, lat: h.lat, lng: h.lng })),
    }).catch(() => {});
    // The volunteer square, refreshed on the back of a fetch that was going
    // to happen anyway. This is the whole of how a Yol Meleği's position is
    // kept current: no background task, no extra GPS wakeup, no schedule of
    // its own. A rider who has not opened the app in a week simply stops
    // being a candidate, which is the correct answer.
    void refreshAngel(fix, token);
  } catch {
    // Out of signal in a valley. The pins already in memory still cover the
    // road behind and, usually, the road ahead.
  } finally {
    refreshing = false;
  }
}

/**
 * How often the volunteer square is worth updating.
 *
 * An hour. It is rounded to about a kilometre anyway, so a finer cadence
 * would write the same two numbers back repeatedly; and the staleness window
 * the server applies is a week, so an hour is two orders of magnitude inside
 * it.
 */
const ANGEL_INTERVAL_MS = 60 * 60_000;
let angelAt = 0;

async function refreshAngel(fix: Fix, token: string): Promise<void> {
  if (Date.now() - angelAt < ANGEL_INTERVAL_MS) {
    return;
  }
  angelAt = Date.now();
  try {
    await refreshAngelPosition(token, fix.lat, fix.lng);
  } catch {
    // A 403 means this rider is not in the pool, which is the usual case and
    // not a failure. Anything else is a network blip, and the next fetch an
    // hour from now will do.
  }
}

function warnAboutHazards(fix: Fix): void {
  const found = approaching(state.hazards, fix, announced);
  if (found.length === 0) {
    return;
  }
  // Only the nearest, even when three are in range: three sentences in a row
  // is a rider taking their mind off the road for ten seconds. The others
  // stay unannounced and come up on their own fix.
  const { hazard, distanceM } = found[0];
  announced.add(hazard.id);
  say({
    id: hazard.id,
    channel: 'hazard',
    text: hazardPhrase(
      i18n.t.bind(i18n),
      i18n.language,
      hazard.kind,
      distanceM,
      isTerse(fix.speed),
    ),
    speedMs: fix.speed,
  });
  publish({ warning: { hazard, distanceM, at: Date.now() } });
}

function askAboutHazard(fix: Fix): void {
  const now = Date.now();
  // A question nobody answered has gone stale: the rider is past it.
  if (state.question && now - state.question.at > QUESTION_MS) {
    publish({ question: null });
  }
  if (state.question) {
    return;
  }
  const hazard = reached(state.hazards, fix, asked);
  if (!hazard) {
    return;
  }
  asked.add(hazard.id);
  say({
    id: `ask:${hazard.id}`,
    channel: 'hazard',
    text: i18n.t('hazard.speech.stillThere', { hazard: i18n.t(`hazard.kind.${hazard.kind}`) }),
    speedMs: fix.speed,
  });
  publish({ question: { hazard, at: now } });
}

/**
 * The rider's answer. Sent to the server, which renews the pin's life on a
 * yes and counts against it on a no — two noes and it is off everyone's map.
 *
 * ponytail: answered with a thumb on a big target rather than out loud. A
 * spoken "yes"/"no" needs speech recognition, which is its own native module
 * and its own false-positive problem at 120 km/h; the voice asks the
 * question, the glove answers it.
 */
export async function answerQuestion(token: string, stillThere: boolean): Promise<void> {
  const pending = state.question;
  publish({ question: null });
  if (pending) {
    await recordVote(token, pending.hazard.id, stillThere);
  }
}

/**
 * The same vote, from a tap on the pin rather than from the prompt.
 *
 * Worth having both: the prompt catches the rider going past at the moment
 * they can see it, and the map catches the one stopped at a petrol station
 * who knows the radar they passed half an hour ago has gone. Stale pins die
 * either way.
 */
export async function recordVote(
  token: string,
  hazardId: string,
  stillThere: boolean,
): Promise<void> {
  try {
    const updated = await voteHazard(token, hazardId, stillThere);
    publish({
      hazards: state.hazards.map((hazard) => (hazard.id === updated.id ? updated : hazard)),
    });
  } catch {
    // A vote is a courtesy to the next rider, not something to interrupt this
    // one about. It will be asked again on another ride.
  }
}

/** Takes a pin the rider has just deleted straight off the map. */
export function forgetHazard(hazardId: string): void {
  publish({ hazards: state.hazards.filter((hazard) => hazard.id !== hazardId) });
}

/** Dismisses the question without answering: the rider did not see it. */
export function dismissQuestion(): void {
  publish({ question: null });
}

async function refreshWeather(fix: Fix): Promise<void> {
  const now = Date.now();
  if (now - weatherAt < WEATHER_INTERVAL_MS) {
    return;
  }
  weatherAt = now;
  try {
    const weather = await fetchWeather(fix);
    publish({ weather });
    // Rain up the road is the one thing here worth saying out loud, and
    // saying once: waterproofs go on at a lay-by, not at every fix.
    if (weather.ahead && !rainAnnounced) {
      rainAnnounced = true;
      say({
        id: 'rain',
        channel: 'weather',
        text: i18n.t('weather.speech.rain', { minutes: weather.ahead.inMinutes }),
        speedMs: fix.speed,
      });
    }
  } catch {
    // No forecast is no forecast. The screen shows the last one, or nothing.
  }
}

async function refreshBike(token: string): Promise<void> {
  const now = Date.now();
  // On the clock alone, never on "we have no bike yet": a rider with nothing
  // in the garage would otherwise fetch it on every single fix, all ride.
  if (now - bikeAt >= BIKE_INTERVAL_MS) {
    bikeAt = now;
    try {
      const { bikes } = await listBikes(token);
      bike = bikes.find((item) => item.active) ?? null;
    } catch {
      // Keep whatever was last known; the arithmetic below still works.
    }
  }
  if (!bike) {
    return;
  }
  // The server's odometer only moves when a ride ends, so today's kilometres
  // are added here. Without this the range would sit still all ride and then
  // drop by two hundred at the end of it.
  const left = rangeOf({
    tank_l: bike.tank_l,
    consumption_l_100km: bike.consumption_l_100km,
    filled_at_km: bike.filled_at_km,
    odometer_km: bike.odometer_km + riddenM / 1000,
  });
  if (left !== state.rangeKm) {
    publish({ rangeKm: left });
  }
  if (left != null && left <= LOW_RANGE_KM && !lowFuelAnnounced) {
    lowFuelAnnounced = true;
    say({ id: 'fuel', channel: 'fuel', text: i18n.t('fuel.speech.low', { km: left }) });
  }
}

/**
 * Forgets the ride. Called when tracking stops, so the next ride starts with
 * an empty map rather than yesterday's pins, gets its warnings again, and
 * does not carry yesterday's kilometres into this tank.
 */
export function resetRoadWatch(): void {
  state = EMPTY;
  cache = null;
  announced.clear();
  asked.clear();
  weatherAt = 0;
  rainAnnounced = false;
  bike = null;
  bikeAt = 0;
  lowFuelAnnounced = false;
  riddenM = 0;
  lastFix = null;
  stopSpeaking();
  for (const fn of listeners) {
    fn(state);
  }
}
