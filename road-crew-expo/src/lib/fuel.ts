/**
 * How far the tank still goes.
 *
 * No motorcycle tells a phone how much petrol is in it, and the ones with a
 * range readout on the dash get it from a float sensor and a rolling average
 * the phone cannot see. So this is arithmetic on three things the rider does
 * know: what the tank holds, what the bike drinks, and the odometer reading
 * when they last filled it. Everything ridden since is fuel burnt.
 *
 * That makes the estimate optimistic in exactly the way a rider needs it not
 * to be — it assumes the last fill was to the brim and that today's riding is
 * like the average. Hence RESERVE_FRACTION below, and hence the estimate
 * being shown as a figure to plan around rather than a countdown to trust.
 *
 * No imports: read by `node --test` as well as by the app.
 */

/** The three figures, as the garage stores them. */
export type FuelBike = {
  tank_l: number | null;
  consumption_l_100km: number | null;
  filled_at_km: number | null;
  odometer_km: number;
};

/**
 * What the app refuses to count on. The last few litres of any tank are
 * partly air, partly sediment and partly wherever the pickup is not, and the
 * consumption figure is an average that a headwind ruins. A tenth of the tank
 * held back is the difference between "you have 40 km" and pushing.
 */
export const RESERVE_FRACTION = 0.1;

/**
 * Kilometres left before the usable part of the tank runs out, or null when
 * the rider has not given the app enough to work with.
 *
 * Null is a first-class answer here. A made-up range on a mountain road at
 * dusk is worse than an empty space on the screen.
 */
export function rangeKm(bike: FuelBike): number | null {
  const { tank_l: tank, consumption_l_100km: consumption, filled_at_km: filled } = bike;
  if (tank == null || consumption == null || filled == null) {
    return null;
  }
  if (!(tank > 0) || !(consumption > 0)) {
    return null;
  }
  const usableKm = ((tank * (1 - RESERVE_FRACTION)) / consumption) * 100;
  const sinceKm = bike.odometer_km - filled;
  // A negative "since" means the odometer was corrected downwards after the
  // fill. Treat it as a fresh tank rather than as more range than exists.
  const ridden = sinceKm > 0 ? sinceKm : 0;
  return Math.max(0, Math.round(usableKm - ridden));
}

/** Below this the app starts saying so, out loud, once. */
export const LOW_RANGE_KM = 50;

/** How much of the usable tank is left, 0..1, or null without the figures. */
export function tankFraction(bike: FuelBike): number | null {
  const left = rangeKm(bike);
  if (left == null) {
    return null;
  }
  const full = fullRangeKm(bike);
  if (full == null || full <= 0) {
    return null;
  }
  return Math.min(1, left / full);
}

/** What a full tank is worth on this bike, for the gauge behind the figure. */
export function fullRangeKm(bike: FuelBike): number | null {
  const { tank_l: tank, consumption_l_100km: consumption } = bike;
  if (tank == null || consumption == null || !(tank > 0) || !(consumption > 0)) {
    return null;
  }
  return Math.round(((tank * (1 - RESERVE_FRACTION)) / consumption) * 100);
}

export type RiderRange = { user_id: string; range_km?: number };

/**
 * The rider in the group who will need a petrol station first.
 *
 * A group stops when its thirstiest bike says so, not when the leader feels
 * like it — which in practice means somebody shouting the question across a
 * forecourt and getting four answers. Riders who have not filled in their
 * bike's figures simply are not in this calculation; a group where nobody has
 * gives back null, and the screen shows nothing rather than a false floor.
 *
 * It works off the range each rider's own phone already puts on their
 * location fix, so there is nothing to fan out: the group's stop is decided
 * from data that was going over the wire anyway.
 */
/**
 * How much of the thirstiest bike's remaining range the group does not get to
 * spend. A stop is a petrol station somebody has to reach and then queue at,
 * and arriving with nothing left is how a group ends up pushing a bike down
 * a slip road. Twenty-five kilometres is one exit's worth of options.
 */
export const GROUP_MARGIN_KM = 25;

/**
 * How far the group can still ride before it has to stop, from the smallest
 * range in it. Null when nobody has given the app enough to work with; zero
 * when the answer is "now".
 *
 * The margin is what makes this different from just showing the lowest range:
 * the number a leader wants is not "Ali has 40 km left", it is "we have 15 km
 * to find a station", and the second is the one that fits in a sentence
 * spoken through a helmet.
 */
export function kmToStop(lowestKm: number | null | undefined): number | null {
  if (lowestKm == null || !Number.isFinite(lowestKm)) {
    return null;
  }
  return Math.max(0, Math.round(lowestKm - GROUP_MARGIN_KM));
}

/**
 * Below this the group is told, out loud, once. Far enough out that there is
 * still a choice of where to stop, close enough that the answer is not "some
 * time this afternoon".
 */
export const REST_WARN_KM = 20;

export function lowestRange<T extends RiderRange>(riders: T[]): T | undefined {
  let lowest: T | undefined;
  for (const rider of riders) {
    if (rider.range_km == null || !Number.isFinite(rider.range_km)) {
      continue;
    }
    if (lowest?.range_km == null || rider.range_km < lowest.range_km) {
      lowest = rider;
    }
  }
  return lowest;
}
