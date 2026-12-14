/**
 * The weather where the rider is, and where they are about to be.
 *
 * For a car this is trivia. On a motorcycle rain is the decision: whether to
 * set off, whether to stop and put the waterproofs on while they are still
 * dry, whether the bend ahead is about to stop gripping. Ten minutes of
 * warning is the difference between pulling under a bridge and riding in it.
 *
 * Open-Meteo, because it needs no API key: nothing here has to be kept
 * secret, nothing expires, and a key in a mobile binary is not a secret
 * anyway. Forecasts are looked up for two points — under the rider and a
 * stretch up the road along their heading — because a front twenty
 * kilometres ahead is the one they are going to ride into.
 *
 * The parsing and the arithmetic are pure and tested; only `fetchWeather`
 * touches the network.
 */
import type { Coords } from './group.ts';

/** Mean earth radius, the figure WGS84 quotes. Same as ./group.ts uses. */
const EARTH_RADIUS_M = 6_371_008.8;
const toRadians = (degrees: number) => (degrees * Math.PI) / 180;
const toDegrees = (radians: number) => (radians * 180) / Math.PI;

/**
 * How far up the road to look. Twenty-five kilometres is about a quarter of
 * an hour at motorway speed and half an hour on a mountain road: long enough
 * to be worth knowing, short enough that the rider will actually get there.
 */
export const LOOK_AHEAD_KM = 25;

/** Rain in the next this-many hours counts as "coming". */
export const HORIZON_H = 3;

/** Below this an hour's precipitation is drizzle the forecast is unsure of. */
export const RAIN_MM = 0.2;

/** Or this much confidence in rain, even when the amount is small. */
export const RAIN_PROBABILITY = 60;

/**
 * Gusts past this are the ones that move a bike across a lane — the reason
 * bridges and open valleys are worth a word. Roughly the point at which the
 * Beaufort scale stops calling it a fresh breeze.
 */
export const GUST_WARN_KMH = 50;

/** The point `km` up the road along a bearing. */
export function pointAhead(from: Coords, headingDeg: number, km: number): Coords {
  const angular = (km * 1000) / EARTH_RADIUS_M;
  const bearing = toRadians(headingDeg);
  const lat1 = toRadians(from.lat);
  const lng1 = toRadians(from.lng);
  const lat2 = Math.asin(
    Math.sin(lat1) * Math.cos(angular) + Math.cos(lat1) * Math.sin(angular) * Math.cos(bearing),
  );
  const lng2 =
    lng1 +
    Math.atan2(
      Math.sin(bearing) * Math.sin(angular) * Math.cos(lat1),
      Math.cos(angular) - Math.sin(lat1) * Math.sin(lat2),
    );
  // Wrap longitude back into range rather than returning 190 degrees east.
  return { lat: toDegrees(lat2), lng: (((toDegrees(lng2) + 540) % 360) - 180) };
}

/** What Open-Meteo returns under `hourly`, as much of it as is used here. */
export type HourlySeries = {
  time: string[];
  precipitation?: (number | null)[];
  precipitation_probability?: (number | null)[];
};

export type RainAhead = {
  /** Minutes until the first hour that is forecast wet. Never negative. */
  inMinutes: number;
  mm: number;
  probability: number;
};

/**
 * When the rain starts, or null if it does not within the horizon.
 *
 * Hourly resolution: Open-Meteo's fifteen-minute series is not available
 * everywhere and a motorcyclist deciding whether to stop for waterproofs is
 * served well enough by "within the hour".
 *
 * ponytail: swap for `minutely_15` where it exists if riders say the timing
 * is too vague — the shape of the answer does not change.
 */
export function rainAhead(
  hourly: HourlySeries | undefined,
  now: number,
  horizonH = HORIZON_H,
): RainAhead | null {
  if (!hourly?.time?.length) {
    return null;
  }
  const horizon = now + horizonH * 3_600_000;
  for (let i = 0; i < hourly.time.length; i += 1) {
    const at = Date.parse(hourly.time[i]);
    if (Number.isNaN(at) || at > horizon) {
      continue;
    }
    const mm = hourly.precipitation?.[i] ?? 0;
    const probability = hourly.precipitation_probability?.[i] ?? 0;
    if (mm < RAIN_MM && probability < RAIN_PROBABILITY) {
      continue;
    }
    // An hour already under way reads as "now" rather than as a negative
    // countdown: it is raining, and the rider can see that better than we can.
    return {
      inMinutes: Math.max(0, Math.round((at - now) / 60_000)),
      mm,
      probability,
    };
  }
  return null;
}

export type Conditions = {
  temperatureC: number | null;
  /** Kilometres per hour, as Open-Meteo is asked for it. */
  windKmh: number | null;
  gustKmh: number | null;
  /** True when the gusts are strong enough to move a bike across a lane. */
  windy: boolean;
  /** Rain where the rider is now. */
  here: RainAhead | null;
  /** Rain up the road, which is the one worth speaking about. */
  ahead: RainAhead | null;
};

type OpenMeteoPoint = {
  current?: {
    temperature_2m?: number | null;
    wind_speed_10m?: number | null;
    wind_gusts_10m?: number | null;
  };
  hourly?: HourlySeries;
};

/** Turns one or two Open-Meteo points into the handful of figures shown. */
export function conditionsOf(points: OpenMeteoPoint[], now: number): Conditions {
  const here = points[0];
  const ahead = points[1] ?? points[0];
  const gust = here?.current?.wind_gusts_10m ?? null;
  return {
    temperatureC: here?.current?.temperature_2m ?? null,
    windKmh: here?.current?.wind_speed_10m ?? null,
    gustKmh: gust,
    windy: gust != null && gust >= GUST_WARN_KMH,
    here: rainAhead(here?.hourly, now),
    ahead: rainAhead(ahead?.hourly, now),
  };
}

const ENDPOINT = 'https://api.open-meteo.com/v1/forecast';

/**
 * Current conditions and the next few hours, here and up the road.
 *
 * One request for both points: Open-Meteo takes comma-separated coordinates
 * and answers with an array, which on a phone paying for every radio wake-up
 * is worth more than the tidier two calls would be.
 *
 * Throws on a network or server failure. Every caller treats weather as a
 * nicety — no ride has ever depended on it — so they all swallow it.
 */
export async function fetchWeather(
  fix: Coords & { heading?: number },
  lookAheadKm = LOOK_AHEAD_KM,
): Promise<Conditions> {
  const points: Coords[] = [fix];
  if (fix.heading != null && Number.isFinite(fix.heading)) {
    points.push(pointAhead(fix, fix.heading, lookAheadKm));
  }
  // Two decimals is ~1.1 km, which a weather model's grid cannot tell apart
  // anyway, and it is the same coarsening the road-angel pool uses. Four
  // decimals would hand a third party the rider's position to eleven metres
  // for nothing in return.
  const query = new URLSearchParams({
    latitude: points.map((p) => p.lat.toFixed(2)).join(','),
    longitude: points.map((p) => p.lng.toFixed(2)).join(','),
    current: 'temperature_2m,wind_speed_10m,wind_gusts_10m',
    hourly: 'precipitation,precipitation_probability',
    forecast_hours: String(HORIZON_H + 1),
    timeformat: 'unixtime',
    timezone: 'UTC',
  });

  const response = await fetch(`${ENDPOINT}?${query.toString()}`);
  if (!response.ok) {
    throw new Error(`open-meteo ${response.status}`);
  }
  const body: unknown = await response.json();
  // A single coordinate comes back as an object, several as an array. Asking
  // for one point is the ordinary case for a rider who is stopped.
  const list = (Array.isArray(body) ? body : [body]) as OpenMeteoPoint[];
  return conditionsOf(normaliseTimes(list), Date.now());
}

/**
 * `timeformat=unixtime` gives seconds, which Date.parse cannot read. Turning
 * them into ISO strings here keeps rainAhead working off one representation,
 * and unixtime is worth asking for: the alternative is local-time strings
 * with no offset, which parse as the *phone's* timezone and quietly shift the
 * forecast by however many hours the rider is from home.
 */
function normaliseTimes(points: OpenMeteoPoint[]): OpenMeteoPoint[] {
  return points.map((point) => {
    const times = point.hourly?.time;
    if (!times?.length) {
      return point;
    }
    return {
      ...point,
      hourly: {
        ...point.hourly,
        time: times.map((t) =>
          typeof t === 'number' ? new Date(t * 1000).toISOString() : String(t),
        ),
      },
    };
  });
}
