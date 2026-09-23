/**
 * A rider alone on the road is still on a ride: the map, the track, the history
 * row and SOS all come from the same place a group ride uses. Only the parts
 * that need other people — invite, voice, seats — fall away, which is what the
 * 'solo' visibility marks. No second data model.
 */
export const SOLO = 'solo';

type OpenRide = { visibility: string; status: string };

/**
 * The solo ride already open, if any. Tapping "ride alone" twice, or coming
 * back after the app was killed mid-ride, must resume rather than start a
 * second ride and split the track in two.
 */
export function openSolo<T extends OpenRide>(rides: T[]): T | undefined {
  return rides.find(
    (ride) => ride.visibility === SOLO && (ride.status === 'live' || ride.status === 'draft'),
  );
}
