/**
 * The group staying a group.
 *
 * `group.ts` works out the shape of the formation from everyone's positions.
 * This is what the app does about that shape: decides that somebody has
 * genuinely fallen off the back rather than ridden through a tunnel, counts
 * riders past a junction somebody is holding, and turns a list of members
 * into a roll call a leader reads in one glance at a petrol station.
 *
 * All of it is pure, and all of it runs on data every phone already has.
 * Every client on a ride receives every rider's fix on the ride socket, so no
 * part of this needs a server to tell it that Ali is two kilometres back —
 * which matters most for Ali, whose own phone can say so without a round trip
 * through Istanbul first.
 *
 * The one rule everything here is arranged around: a false "somebody has been
 * left behind" is more expensive than a missed one. A group that is told
 * twice about a tunnel stops believing the third warning, which is the one
 * that was real.
 *
 * No imports beyond ./group: read by `node --test` as well as by the app.
 */
import { metresBetween, type Coords } from './group.ts';

/** Where a rider sits in the formation. Mirrors domain.Duty* on the server. */
export type Duty = 'lead' | 'sweep' | 'marker';

/** One-tap shouts across the group. Mirrors domain.Signal*. */
export type GroupSignal = 'rest' | 'wait' | 'rolling';

/** Why a held junction was let go. Mirrors domain.ReleaseBy*. */
export type ReleaseReason = 'sweep' | 'all' | 'manual';

/** A junction somebody is holding, as the server reports it. */
export type CornerMark = {
  id: string;
  ride_id: string;
  marker_id: string;
  lat: number;
  lng: number;
  passed: string[];
  expected: number;
  sweep_passed: boolean;
  has_sweep: boolean;
  released_at: string | null;
  released_by: ReleaseReason | null;
};

// --- how together the group is -------------------------------------------

/**
 * Past this much front-to-back the group is strung out: still one group, but
 * the rider at the back can no longer see the rider at the front, which is
 * when junctions start getting missed.
 */
export const STRETCHED_M = 800;

/**
 * Past this far off the front, a rider is not lagging any more — they are on
 * their own. Deliberately well above rider-rows' LAGGING_M of 1500: that one
 * colours a card amber, this one says somebody's name out loud, and the two
 * should not fire at the same distance.
 *
 * Two kilometres is roughly a minute at open-road speed, which is about how
 * far ahead a group gets while one rider deals with a red light.
 */
export const BREAKAWAY_M = 2000;

/**
 * And it has to stay that way for this long. The gap alone is nothing: a
 * rider held at a junction while the group carries on is two kilometres back
 * within a minute and caught up a minute later, and announcing that is how
 * riders learn to ignore the announcement.
 */
export const BREAKAWAY_MS = 45_000;

/**
 * Back inside this and the rider is with the group again. Lower than
 * BREAKAWAY_M on purpose: without the gap between the two, a rider sitting
 * exactly on the threshold generates a detach and a rejoin every few seconds.
 */
export const REJOIN_M = 1200;

export type Integrity = 'together' | 'stretched' | 'split';

/** The group's shape in one word, for the pill on the HUD and for the voice. */
export function integrity(spreadM: number, detachedCount: number): Integrity {
  if (detachedCount > 0) {
    return 'split';
  }
  return spreadM > STRETCHED_M ? 'stretched' : 'together';
}

/** What the subset of a rider row this needs looks like. */
export type Tracked = {
  id: string;
  online: boolean;
  behindM: number | undefined;
};

/**
 * One rider's open gap: when it opened, and whether the group has already
 * been told about it. `told` is what stops a detachment being announced on
 * every fix for the rest of the ride.
 */
export type BreakawayEntry = { since: number; told: boolean };

export type BreakawayState = Record<string, BreakawayEntry>;

export type Breakaway = {
  state: BreakawayState;
  /** Riders whose gap has held long enough to be real. */
  detachedIds: string[];
  /** Of those, the ones that crossed the line on this tick. Say these. */
  newlyDetachedIds: string[];
  /** Riders who were detached and are back with the group. Say these too. */
  rejoinedIds: string[];
};

/**
 * Who has actually been left behind, given where everyone is now and what was
 * true last time this ran.
 *
 * The tunnel guard is the whole point, and it is one line: a rider whose
 * fixes have stopped arriving is not a candidate at all. Under the Bosphorus,
 * in a valley outside Ağva, in a car park with no sky — the app knows where
 * they were, not where they are, and "Ali is two kilometres back" said about
 * a stale position is a lie. Those riders are reported separately, as signal
 * lost, which is a different sentence and a different colour.
 *
 * The cost is a rider who genuinely drops back and then loses signal, who
 * reads as lost rather than detached. That is the right way round: the group
 * is told something is wrong either way, and only one of the two wordings can
 * be wrong about which.
 */
export function trackBreakaway(
  riders: Tracked[],
  previous: BreakawayState,
  now: number,
): Breakaway {
  const state: BreakawayState = {};
  const detachedIds: string[] = [];
  const newlyDetachedIds: string[] = [];
  const rejoinedIds: string[] = [];

  for (const rider of riders) {
    const was = previous[rider.id];

    if (!rider.online) {
      // A gap in the signal, not a gap in the road. Whatever the group has
      // already been told stands; anything that was still only a suspicion
      // starts its clock again, because the minute they spent underground
      // is a minute nobody measured.
      if (was) {
        state[rider.id] = was.told ? was : { since: now, told: false };
      }
      continue;
    }

    const behind = rider.behindM;
    if (behind == null || !Number.isFinite(behind)) {
      continue; // no agreed direction of travel, so no front to be behind
    }
    if (behind <= REJOIN_M) {
      if (was?.told) {
        rejoinedIds.push(rider.id);
      }
      continue;
    }
    // Between REJOIN_M and BREAKAWAY_M an existing candidate is kept but a
    // new one is not started: that band is the hysteresis, and without it a
    // rider sitting on the threshold detaches and rejoins every few seconds.
    if (behind <= BREAKAWAY_M && !was) {
      continue;
    }

    const since = was?.since ?? now;
    const detached = was?.told === true || now - since >= BREAKAWAY_MS;
    state[rider.id] = { since, told: detached };
    if (detached) {
      detachedIds.push(rider.id);
      if (!was?.told) {
        newlyDetachedIds.push(rider.id);
      }
    }
  }

  return { state, detachedIds, newlyDetachedIds, rejoinedIds };
}

// --- corner marking -------------------------------------------------------

/**
 * How close this phone's own fix has to come to a junction before it counts
 * as having arrived at it.
 *
 * A hundred and twenty metres is wide enough for a phone GPS at speed next to
 * a flyover and narrow enough not to catch the parallel road. It is generous
 * on purpose: missing a rider costs the marker a wait, and the manual release
 * is the way out of that, whereas catching a rider who never came past would
 * send the group off without them.
 */
export const CORNER_PASS_M = 120;

/** What this phone has seen itself do at each open junction. */
export type CornerProgress = Record<string, 'near' | 'passed'>;

/**
 * Which junctions this rider has just gone past.
 *
 * Arriving is not passing. A rider queueing at the lights sits inside the
 * radius for a minute with the marker still in front of them, and a mark that
 * released on arrival would send the marker off while half the group was
 * still waiting to turn. So it takes both halves: inside the radius, then
 * outside it again.
 *
 * ponytail: a plain radius, so a rider who turns round and comes back counts
 * twice. The server's primary key throws the second one away, which is why
 * this can afford to be this simple.
 */
export function trackCorners(
  marks: CornerMark[],
  fix: Coords,
  selfId: string,
  previous: CornerProgress,
): { progress: CornerProgress; passedIds: string[] } {
  const progress: CornerProgress = {};
  const passedIds: string[] = [];

  for (const mark of marks) {
    if (mark.released_at != null || mark.marker_id === selfId) {
      continue;
    }
    const seen = previous[mark.id];
    if (seen === 'passed') {
      progress[mark.id] = 'passed';
      continue;
    }
    const near = metresBetween(fix, mark) <= CORNER_PASS_M;
    if (near) {
      progress[mark.id] = 'near';
    } else if (seen === 'near') {
      progress[mark.id] = 'passed';
      passedIds.push(mark.id);
    }
  }
  return { progress, passedIds };
}

/**
 * What the marker's screen says: are they still waiting, and on what.
 *
 * 'sweep' is the only answer that means the group is definitely whole. 'all'
 * means everyone the ride knows about came past, which is the same thing
 * unless somebody's phone died. 'manual' means the marker gave up, and the
 * app says so rather than pretending.
 */
export function cornerStatus(mark: CornerMark): 'waiting' | ReleaseReason {
  if (mark.released_at == null) {
    return 'waiting';
  }
  return mark.released_by ?? 'manual';
}

// --- the roll call --------------------------------------------------------

/**
 * Inside this of the meeting point, a rider who has checked in is here rather
 * than on their way. A petrol station forecourt and its approach road.
 */
export const MEETING_RADIUS_M = 250;

/**
 * The speed an ETA is worked out at.
 *
 * Deliberately a town average rather than a road speed: nearly everybody who
 * is late to a meeting point is late because of traffic between them and it,
 * and an ETA that is optimistic is worse than no ETA — a leader who waits the
 * five minutes it promised and then waits another ten stops using it.
 *
 * ponytail: straight-line distance over a fixed speed, no routing. A routing
 * call per late rider per refresh is a bill and a dependency for a number
 * that is a guess either way; the honest upgrade is showing the rider's own
 * ETA from their phone's navigation, not a better guess on ours.
 */
export const ETA_KMH = 32;

export type RollMember = {
  user_id: string;
  display_name: string;
  username: string;
  status: string;
  checked_in_at: string | null;
  checkin_lat: number | null;
  checkin_lng: number | null;
};

export type RollRow = {
  id: string;
  name: string;
  /** Here, on the way with a distance, or has not said anything at all. */
  state: 'here' | 'enroute' | 'unknown';
  distanceM?: number;
  etaMin?: number;
};

export type RollCall = {
  rows: RollRow[];
  here: number;
  enroute: number;
  unknown: number;
  /** Where everyone is gathering: whoever is running the ride checked in. */
  meetingPoint: Coords | null;
};

/**
 * Who has turned up, who is coming, and who has not said.
 *
 * The meeting point is not configured anywhere; it is wherever the person
 * running the ride checked in from. That is both less to set up and more
 * truthful — a group meets where the leader is standing, not where a pin was
 * dropped on Tuesday.
 */
export function rollCall(members: RollMember[], leaderId: string | null): RollCall {
  const joined = members.filter((m) => m.status === 'joined');
  const leader = joined.find((m) => m.user_id === leaderId);
  const meetingPoint =
    leader?.checkin_lat != null && leader.checkin_lng != null
      ? { lat: leader.checkin_lat, lng: leader.checkin_lng }
      : null;

  const rows = joined.map((member): RollRow => {
    const name = member.display_name || member.username;
    if (member.checked_in_at == null) {
      return { id: member.user_id, name, state: 'unknown' };
    }
    if (meetingPoint == null || member.checkin_lat == null || member.checkin_lng == null) {
      // Checked in without a position, or with nothing to measure against.
      // They said they are here; taking their word for it is the whole point.
      return { id: member.user_id, name, state: 'here' };
    }
    const distanceM = metresBetween(meetingPoint, {
      lat: member.checkin_lat,
      lng: member.checkin_lng,
    });
    if (distanceM <= MEETING_RADIUS_M) {
      return { id: member.user_id, name, state: 'here', distanceM };
    }
    return {
      id: member.user_id,
      name,
      state: 'enroute',
      distanceM,
      etaMin: Math.max(1, Math.round(distanceM / 1000 / (ETA_KMH / 60))),
    };
  });

  const order = { here: 0, enroute: 1, unknown: 2 } as const;
  rows.sort((a, b) => order[a.state] - order[b.state] || (a.distanceM ?? 0) - (b.distanceM ?? 0));

  return {
    rows,
    here: rows.filter((r) => r.state === 'here').length,
    enroute: rows.filter((r) => r.state === 'enroute').length,
    unknown: rows.filter((r) => r.state === 'unknown').length,
    meetingPoint,
  };
}
