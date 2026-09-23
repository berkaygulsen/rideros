/**
 * Turning raw live positions into the rows the live screen draws: who is in
 * front, how far back everyone else is, and who has gone quiet.
 *
 * Kept apart from the components so the rule for "this rider is falling
 * behind" is written once and can be tested without rendering a map.
 */
import type { Duty } from './crew.ts';
import { formation, type Positioned } from './group.ts';

/** Past this far off the front a rider is no longer with the group. */
export const LAGGING_M = 1500;

export type RiderRow = {
  id: string;
  name: string;
  /** What fits under a 56pt avatar: the first word of the name. */
  first: string;
  initials: string;
  isSelf: boolean;
  online: boolean;
  /** Metres behind the front rider; undefined when there is no agreed front. */
  behindM: number | undefined;
  isFront: boolean;
  lagging: boolean;
  /** Lead, sweep or marker. Null for nearly everyone. */
  duty: Duty | null;
  /** Metres per second, straight off the rider's own GPS. */
  speed: number | undefined;
  /** Epoch milliseconds of their last fix, for the "N min ago" label. */
  at: number;
};

export type Group = {
  rows: RiderRow[];
  spreadM: number;
  /** Riders further than LAGGING_M off the front, still reporting. */
  laggingCount: number;
  /** Riders whose fixes have stopped arriving. */
  lostCount: number;
};

type LiveRider = Positioned & { speed?: number; ts: string };
type NamedMember = { user_id: string; display_name: string; duty?: Duty | null };

/** "Emre K." → "EK"; Turkish needs the locale-aware upper case for i → İ. */
function initialsOf(name: string): string {
  const letters = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part.slice(0, 1))
    .join('');
  return letters.toLocaleUpperCase('tr') || '?';
}

export function group(riders: LiveRider[], members: NamedMember[], selfId: string): Group {
  const { spreadM, frontId, behindM } = formation(riders);
  const names = new Map(members.map((m) => [m.user_id, m.display_name]));
  const duties = new Map(members.map((m) => [m.user_id, m.duty ?? null]));

  const rows: RiderRow[] = riders
    .filter((rider) => names.has(rider.user_id))
    .map((rider) => {
      const name = names.get(rider.user_id) ?? '';
      const behind = behindM[rider.user_id];
      return {
        id: rider.user_id,
        name,
        first: name.split(/\s+/)[0] ?? name,
        initials: initialsOf(name),
        isSelf: rider.user_id === selfId,
        online: rider.online,
        behindM: behind,
        isFront: rider.user_id === frontId,
        // A rider nobody can hear from is "lost", not "lagging": their last
        // known gap is stale and saying they are 200 m back would be a lie.
        lagging: rider.online && behind != null && behind > LAGGING_M,
        duty: duties.get(rider.user_id) ?? null,
        speed: rider.speed,
        at: new Date(rider.ts).getTime(),
      };
    })
    .sort((a, b) => {
      if (a.online !== b.online) {
        return a.online ? -1 : 1;
      }
      return (a.behindM ?? Number.MAX_SAFE_INTEGER) - (b.behindM ?? Number.MAX_SAFE_INTEGER);
    });

  return {
    rows,
    spreadM,
    laggingCount: rows.filter((row) => row.lagging).length,
    lostCount: rows.filter((row) => !row.online).length,
  };
}
