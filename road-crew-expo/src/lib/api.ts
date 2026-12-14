import type { CornerMark, Duty, GroupSignal } from './crew';
import { env } from './env';
import type {
  BadgeKey,
  BoardEntry,
  MonthRow,
  RespectKind,
  RespectProfile,
} from './respect';
import type {
  RideSegmentPass,
  Segment,
  SegmentEntry,
  SegmentPass,
  SegmentScope,
  SegmentVisibility,
} from './segments';

export type { CornerMark, Duty, GroupSignal };
export type { BadgeKey, BoardEntry, MonthRow, RespectKind, RespectProfile };
export type {
  RideSegmentPass,
  Segment,
  SegmentEntry,
  SegmentPass,
  SegmentScope,
  SegmentVisibility,
};

export type UnitSystem = 'metric' | 'imperial';
export type Plan = 'free' | 'pro';

export type UserProfile = {
  id: string;
  username: string;
  display_name: string;
  avatar_url: string | null;
  locale: string;
  unit_system: UnitSystem;
  /**
   * The store's own answer, owned by RevenueCat. What the app offers; what
   * it allows is decided by the server.
   */
  plan: Plan;
  /**
   * Entitled, by either route. A rider whose club spent its till on them
   * reads `plan: 'free'` and `pro: true`, which is not a bug -- see
   * pro_grant_until. Every gate on the server reads this, so every screen
   * that gates something has to read it too rather than `plan`.
   */
  pro: boolean;
  /** When club-granted Pro runs out. Null for almost everybody. */
  pro_grant_until: string | null;
  /**
   * Behaviour points. Read-only everywhere: no request body in this file
   * sets it, because the server is the only thing that awards it.
   */
  respect: number;
  /** "I am new to this." Self-declared; nothing in the app shames it. */
  novice: boolean;
  /** Whether this rider asked to be on the public board. Default false. */
  board_opt_in: boolean;
  created_at: string;
  updated_at: string;
};

export type UpsertMeBody = {
  username?: string;
  display_name?: string;
  avatar_url?: string | null;
  locale?: string;
  unit_system?: UnitSystem;
};

/**
 * Stable machine-readable error reasons from the Go API (`error.reason`).
 * Branch on these, never on `message`. See .docs/API.md.
 */
export type ApiErrorReason =
  | 'invalid_json'
  | 'invalid_field'
  | 'missing_token'
  | 'invalid_token'
  | 'not_member'
  | 'segment_not_found'
  | 'segment_range'
  | 'segment_length'
  | 'segment_no_route'
  | 'segment_limit'
  | 'segment_visibility'
  | 'segment_scope'
  | 'owner_only'
  | 'kicked'
  | 'invite_required'
  | 'user_not_found'
  | 'ride_not_found'
  | 'membership_not_found'
  | 'username_taken'
  | 'ride_full'
  | 'ride_closed'
  | 'ride_not_live'
  | 'ride_not_editable'
  | 'ride_cannot_start'
  | 'ride_cannot_end'
  | 'ride_cannot_cancel'
  | 'owner_cannot_leave'
  | 'code_exhausted'
  | 'sos_throttled'
  | 'club_not_found'
  | 'not_club_member'
  | 'club_role_required'
  | 'banned'
  | 'club_full'
  | 'last_owner'
  | 'channel_not_found'
  | 'post_not_found'
  | 'last_channel'
  | 'post_empty'
  | 'attachment_too_large'
  | 'attachment_type'
  | 'media_unavailable'
  | 'club_paused'
  | 'pro_required'
  | 'ride_full_free'
  | 'history_too_old'
  | 'schedule_not_found'
  | 'bike_not_found'
  | 'bike_limit'
  | 'reminder_not_found'
  | 'reminder_kind'
  | 'reminder_axis'
  | 'expense_not_found'
  | 'hazard_not_found'
  | 'hazard_kind'
  | 'hazard_own_pin'
  | 'contact_not_found'
  | 'contact_limit'
  | 'alert_not_found'
  | 'alert_closed'
  | 'follow_not_found'
  | 'black_box_too_big'
  | 'leader_only'
  | 'duty_invalid'
  | 'signal_kind'
  | 'mark_not_found'
  | 'mark_closed'
  | 'mark_own_pass'
  | 'respect_capped'
  | 'board_month'
  // The volunteer pool. angel_off is not a mistake the rider made -- they
  // switched it off on another device -- so the screen offers the switch
  // rather than apologising.
  | 'angel_off'
  | 'angel_throttled'
  // The partner network. partner_not_called is the review gate.
  | 'partner_not_found'
  | 'partner_kind'
  | 'partner_not_called'
  | 'partner_rating'
  | 'call_throttled'
  // The club till.
  | 'no_credit'
  | 'credit_grantee'
  | 'database_unavailable'
  | 'redis_unavailable';

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    /** Empty for 500s and for errors raised on the client. */
    public reason: ApiErrorReason | '' = '',
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

function apiBase(): string {
  const base = env.apiUrl.replace(/\/$/, '');
  if (!base) {
    throw new ApiError(0, 'not_ready', 'API URL is not configured');
  }
  return base;
}

async function parseError(response: Response): Promise<ApiError> {
  try {
    const body: unknown = await response.json();
    if (
      body &&
      typeof body === 'object' &&
      'error' in body &&
      body.error &&
      typeof body.error === 'object'
    ) {
      const err = body.error as { code?: unknown; reason?: unknown; message?: unknown };
      const code = typeof err.code === 'string' ? err.code : 'internal';
      const message = typeof err.message === 'string' ? err.message : 'internal error';
      const reason = typeof err.reason === 'string' ? (err.reason as ApiErrorReason) : '';
      return new ApiError(response.status, code, message, reason);
    }
  } catch {
    // fall through
  }
  return new ApiError(response.status, 'internal', 'internal error');
}

export async function request<T>(
  path: string,
  token: string | null,
  init: { method: string; body?: unknown } = { method: 'GET' },
): Promise<T> {
  const headers: Record<string, string> = {};
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  if (init.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  const response = await fetch(`${apiBase()}${path}`, {
    method: init.method,
    headers,
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
  });

  if (!response.ok) {
    throw await parseError(response);
  }

  return (await response.json()) as T;
}

export function getMe(token: string): Promise<UserProfile> {
  return request<UserProfile>('/v1/users/me', token);
}

export function upsertMe(token: string, body: UpsertMeBody): Promise<UserProfile> {
  return request<UserProfile>('/v1/users/me', token, { method: 'POST', body });
}

/** Deletes the account: profile, owned rides and the Supabase auth user. */
export function deleteAccount(token: string): Promise<{ status: 'deleted' }> {
  return request<{ status: 'deleted' }>('/v1/users/me', token, { method: 'DELETE' });
}

export type RideStatus = 'draft' | 'live' | 'ended' | 'cancelled';
/**
 * 'solo' is a ride of one: no invite, no voice room, no seats. Clubs share this
 * type and the server rejects 'solo' for them.
 */
export type RideVisibility = 'public' | 'private' | 'solo';
export type MemberRole = 'owner' | 'leader' | 'rider';
export type MemberStatus = 'joined' | 'left' | 'kicked';

export type RideSummary = {
  id: string;
  code: string;
  owner_id: string;
  title: string;
  visibility: RideVisibility;
  status: RideStatus;
  starts_at: string | null;
  ends_at: string | null;
  started_at: string | null;
  ended_at: string | null;
  created_at: string;
};

export type RideMember = {
  user_id: string;
  username: string;
  display_name: string;
  avatar_url: string | null;
  role: MemberRole;
  status: MemberStatus;
  joined_at: string;
  /**
   * Where this rider sits in the formation, which is a separate question from
   * what they may administer: the owner of a ride is very often its sweep.
   */
  duty: Duty | null;
  /** The roll call. Null until the rider says they are at the meeting point. */
  checked_in_at: string | null;
  /** Null again for a rider who checked in without sharing where from. */
  checkin_lat: number | null;
  checkin_lng: number | null;
  /**
   * Whether this rider has marked themselves new. The group screen turns it
   * into "there is a new rider with you, leave some room" — addressed at
   * everyone else, never at them, and it ranks nothing.
   */
  novice: boolean;
};

export type RideDetail = RideSummary & {
  members: RideMember[];
  /** How many riders this ride may hold; the owner's plan sets it. */
  capacity: number;
};

export type JoinPreview = {
  id: string;
  code: string;
  title: string;
  visibility: RideVisibility;
  status: RideStatus;
  member_count: number;
  /** Enough to recognise the ride before signing in. */
  owner_name: string;
  starts_at: string | null;
  capacity: number;
};

export type VoiceToken = {
  token: string;
  url: string;
  room: string;
  expires_at: string;
};

export type CreateRideBody = {
  title: string;
  visibility?: RideVisibility;
  starts_at?: string | null;
  ends_at?: string | null;
};

export function createRide(token: string, body: CreateRideBody): Promise<RideDetail> {
  return request<RideDetail>('/v1/rides', token, { method: 'POST', body });
}

export function getRide(token: string, rideId: string): Promise<RideDetail> {
  return request<RideDetail>(`/v1/rides/${encodeURIComponent(rideId)}`, token);
}

/** The owner's edits: everything but capacity, which the plan decides. */
export function updateRide(
  token: string,
  rideId: string,
  body: { title?: string; visibility?: RideVisibility; starts_at?: string | null },
): Promise<RideDetail> {
  return request<RideDetail>(`/v1/rides/${encodeURIComponent(rideId)}`, token, {
    method: 'PATCH',
    body,
  });
}

export function joinRide(
  token: string,
  rideId: string,
  body: { code?: string; invite_token?: string } = {},
): Promise<RideDetail> {
  return request<RideDetail>(`/v1/rides/${encodeURIComponent(rideId)}/join`, token, {
    method: 'POST',
    body,
  });
}

export function startRide(token: string, rideId: string): Promise<RideDetail> {
  return request<RideDetail>(`/v1/rides/${encodeURIComponent(rideId)}/start`, token, {
    method: 'POST',
  });
}

export function cancelRide(token: string, rideId: string): Promise<RideDetail> {
  return request<RideDetail>(`/v1/rides/${encodeURIComponent(rideId)}/cancel`, token, {
    method: 'POST',
  });
}

export function leaveRide(token: string, rideId: string): Promise<{ status: 'left' }> {
  return request<{ status: 'left' }>(`/v1/rides/${encodeURIComponent(rideId)}/leave`, token, {
    method: 'POST',
  });
}

export function endRide(token: string, rideId: string): Promise<RideDetail> {
  return request<RideDetail>(`/v1/rides/${encodeURIComponent(rideId)}/end`, token, {
    method: 'POST',
  });
}

export function getJoinPreview(code: string): Promise<JoinPreview> {
  return request<JoinPreview>(`/v1/join/${encodeURIComponent(code)}`, null);
}

export type RideInvite = {
  code: string;
  invite_token: string;
  link: string;
};

export function getRideInvite(token: string, rideId: string): Promise<RideInvite> {
  return request<RideInvite>(`/v1/rides/${encodeURIComponent(rideId)}/invite`, token);
}

export function rotateRideInvite(token: string, rideId: string): Promise<RideInvite> {
  return request<RideInvite>(`/v1/rides/${encodeURIComponent(rideId)}/invite/rotate`, token, {
    method: 'POST',
  });
}

export function listRides(token: string, status?: RideStatus): Promise<{ rides: RideSummary[] }> {
  const query = status ? `?status=${status}` : '';
  return request<{ rides: RideSummary[] }>(`/v1/rides${query}`, token);
}

export function kickMember(token: string, rideId: string, userId: string): Promise<RideDetail> {
  return request<RideDetail>(
    `/v1/rides/${encodeURIComponent(rideId)}/members/${encodeURIComponent(userId)}`,
    token,
    { method: 'DELETE' },
  );
}

export function transferOwner(token: string, rideId: string, userId: string): Promise<RideDetail> {
  return request<RideDetail>(`/v1/rides/${encodeURIComponent(rideId)}/owner`, token, {
    method: 'POST',
    body: { user_id: userId },
  });
}

export function setRideLeader(token: string, rideId: string, userId: string): Promise<RideDetail> {
  return request<RideDetail>(`/v1/rides/${encodeURIComponent(rideId)}`, token, {
    method: 'PATCH',
    body: { leader_id: userId },
  });
}

// --- Group integrity ------------------------------------------------------

/**
 * Hands a duty to a rider, or takes it back with null. Owner or leader only,
 * because duties are handed out at the roadside by whoever is running the
 * ride, which on a club ride is not always the person who created it.
 */
export function setRideDuty(
  token: string,
  rideId: string,
  userId: string,
  duty: Duty | null,
): Promise<{ members: RideMember[] }> {
  return request<{ members: RideMember[] }>(
    `/v1/rides/${encodeURIComponent(rideId)}/members/${encodeURIComponent(userId)}/duty`,
    token,
    { method: 'POST', body: { duty } },
  );
}

/**
 * "I'm here." The position is optional and is what turns a name on a list
 * into a time the leader can wait for; a rider who declines still checks in.
 */
export function checkInRide(
  token: string,
  rideId: string,
  fix?: { lat: number; lng: number },
): Promise<{ members: RideMember[] }> {
  return request<{ members: RideMember[] }>(`/v1/rides/${encodeURIComponent(rideId)}/checkin`, token, {
    method: 'POST',
    body: fix ?? {},
  });
}

/**
 * One tap, one word, to the whole group. Nothing is stored: it comes straight
 * back down everyone's ride socket, this rider's included, which is what
 * makes the button feel like it worked.
 */
export function sendGroupSignal(
  token: string,
  rideId: string,
  kind: GroupSignal,
): Promise<{ status: string }> {
  return request<{ status: string }>(`/v1/rides/${encodeURIComponent(rideId)}/signal`, token, {
    method: 'POST',
    body: { kind },
  });
}

/** Starts holding a junction. Pressing it twice holds the same junction. */
export function markCorner(
  token: string,
  rideId: string,
  fix: { lat: number; lng: number },
): Promise<CornerMark> {
  return request<CornerMark>(`/v1/rides/${encodeURIComponent(rideId)}/corner-marks`, token, {
    method: 'POST',
    body: fix,
  });
}

/** The junctions being held right now; everything after this is on the socket. */
export function listCornerMarks(token: string, rideId: string): Promise<{ marks: CornerMark[] }> {
  return request<{ marks: CornerMark[] }>(
    `/v1/rides/${encodeURIComponent(rideId)}/corner-marks`,
    token,
  );
}

/** This phone telling the mark its rider has gone past. See crew.trackCorners. */
export function passCorner(token: string, markId: string): Promise<CornerMark> {
  return request<CornerMark>(`/v1/corner-marks/${encodeURIComponent(markId)}/pass`, token, {
    method: 'POST',
  });
}

/** The marker giving up and riding on. Recorded as such, and said as such. */
export function releaseCorner(token: string, markId: string): Promise<CornerMark> {
  return request<CornerMark>(`/v1/corner-marks/${encodeURIComponent(markId)}/release`, token, {
    method: 'POST',
  });
}

/** One rider's last known position, as the live map sees it. */
export type RiderState = {
  user_id: string;
  lat: number;
  lng: number;
  heading?: number;
  speed?: number;
  ts: string;
  online: boolean;
  distance_m: number;
  /** Absent for riders who have not told the garage what their bike holds. */
  range_km?: number;
};

export type LocationFix = {
  lat: number;
  lng: number;
  heading?: number;
  speed?: number;
  accuracy?: number;
  /**
   * Kilometres left in the tank, worked out on this phone from the active
   * bike. It rides along with the fix so the group learns its lowest range
   * without asking twenty phones for their garage.
   */
  range_km?: number;
  /** Epoch milliseconds. */
  ts?: number;
};

/** HTTP fallback for clients that cannot hold the ride socket open. */
export function putLocation(
  token: string,
  rideId: string,
  fix: LocationFix,
): Promise<{ accepted: boolean }> {
  return request<{ accepted: boolean }>(`/v1/rides/${encodeURIComponent(rideId)}/location`, token, {
    method: 'PUT',
    body: fix,
  });
}

export function getLocations(token: string, rideId: string): Promise<{ riders: RiderState[] }> {
  return request<{ riders: RiderState[] }>(
    `/v1/rides/${encodeURIComponent(rideId)}/locations`,
    token,
  );
}

export type SosAlert = {
  id: string;
  user_id: string;
  lat: number | null;
  lng: number | null;
  note: string;
  created_at: string;
};

/**
 * The ride-scoped SOS: everyone on this ride, and nobody else.
 *
 * Superseded by raiseSos for everything the app does, because this one
 * reaches the members of a ride and a rider who set off alone has none. Kept
 * because the endpoint is still there and an older build still calls it.
 */
export function sendSos(
  token: string,
  rideId: string,
  body: { lat?: number; lng?: number; note?: string } = {},
): Promise<SosAlert> {
  return request<SosAlert>(`/v1/rides/${encodeURIComponent(rideId)}/sos`, token, {
    method: 'POST',
    body,
  });
}

export type HistoryItem = RideSummary & {
  distance_m: number;
  duration_s: number;
};

export type HistorySession = {
  user_id: string;
  username: string;
  display_name: string;
  avatar_url: string | null;
  started_at: string;
  ended_at: string | null;
  distance_m: number;
  duration_s: number;
};

export type HistoryEvent = {
  id: string;
  user_id: string | null;
  display_name: string | null;
  type: string;
  lat: number | null;
  lng: number | null;
  payload: { note?: string };
  created_at: string;
};

export type TrackPoint = { lat: number; lng: number; ts: string };

export type HistoryDetail = {
  ride: RideSummary;
  distance_m: number;
  sessions: HistorySession[];
  events: HistoryEvent[];
  route: TrackPoint[];
};

export function listHistory(token: string, limit = 30, offset = 0): Promise<{ rides: HistoryItem[] }> {
  return request<{ rides: HistoryItem[] }>(`/v1/history?limit=${limit}&offset=${offset}`, token);
}

export function getHistory(token: string, rideId: string): Promise<HistoryDetail> {
  return request<HistoryDetail>(`/v1/history/${encodeURIComponent(rideId)}`, token);
}

/** One row in the bell. The text is rendered client-side from kind + subject. */
export type AppNotification = {
  id: string;
  kind:
    | 'sos'
    | 'ride_started'
    | 'ride_ended'
    | 'club_post'
    | 'club_ride'
    | 'ride_soon'
    | 'service_due'
    | 'document_due'
    | 'bike_idle'
    // The one row in the bell that is purely good news. Its subject is the
    // badge's key rather than its name, so a rider who switches language
    // does not scroll a Turkish history.
    | 'badge'
    // Segments. Two, and never a third: you beat yourself, or somebody in
    // your own club edged past you on a smoothness board. A stranger beating
    // you is not a notification this product sends, because that is the one
    // that sends somebody back out at night to take it back.
    | 'segment_record'
    | 'segment_board'
    // The fourth rung of the SOS ladder: a stranger nearby needs help. The
    // payload behind it carries a distance and a bearing and no coordinates
    // at all -- tapping "I am going" is what opens the position, and only
    // for whoever taps it first. See src/lib/angel.ts.
    | 'angel_call';
  subject: string;
  ride_id: string | null;
  club_id: string | null;
  /** Set by the garage notifications; the subject is the bike's name. */
  bike_id: string | null;
  /** Set by the segment notifications; the subject is the segment's name. */
  segment_id: string | null;
  created_at: string;
  read: boolean;
};

export function listNotifications(
  token: string,
  options: { before?: string; limit?: number } = {},
): Promise<{ notifications: AppNotification[]; unread: number }> {
  const query = new URLSearchParams();
  if (options.before) {
    query.set('before', options.before);
  }
  if (options.limit) {
    query.set('limit', String(options.limit));
  }
  const suffix = query.toString() ? `?${query.toString()}` : '';
  return request<{ notifications: AppNotification[]; unread: number }>(
    `/v1/notifications${suffix}`,
    token,
  );
}

/** Clears the badge; the list a rider has opened is a list they have seen. */
export function markNotificationsRead(token: string): Promise<{ status: string }> {
  return request<{ status: string }>('/v1/notifications/read', token, { method: 'POST' });
}

export function registerPushToken(
  token: string,
  pushToken: string,
  platform: 'ios' | 'android',
): Promise<{ status: string }> {
  return request<{ status: string }>('/v1/push/tokens', token, {
    method: 'POST',
    body: { token: pushToken, platform },
  });
}

export function deletePushToken(token: string, pushToken: string): Promise<{ status: string }> {
  return request<{ status: string }>('/v1/push/tokens', token, {
    method: 'DELETE',
    body: { token: pushToken },
  });
}

// --- Pro ------------------------------------------------------------------

export type RideStats = {
  rides: number;
  distance_m: number;
  duration_s: number;
  longest_m: number;
  longest_s: number;
};

export function getRideStats(token: string): Promise<RideStats> {
  return request<RideStats>('/v1/history/stats', token);
}

/** GPX comes back as a file body, not JSON. */
export async function getRideGPX(
  token: string,
  rideId: string,
): Promise<{ body: string; filename: string }> {
  const response = await fetch(`${apiBase()}/v1/history/${encodeURIComponent(rideId)}/gpx`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!response.ok) {
    throw await parseError(response);
  }
  const disposition = response.headers.get('Content-Disposition') ?? '';
  const match = /filename="?([^"]+)"?/i.exec(disposition);
  return { body: await response.text(), filename: match?.[1] ?? 'ride.gpx' };
}

export type RideSchedule = {
  id: string;
  title: string;
  visibility: RideVisibility;
  /** 0 = Sunday .. 6 = Saturday. */
  weekday: number;
  /** Minutes past midnight, in the schedule's own timezone. */
  minute_of_day: number;
  timezone: string;
  active: boolean;
  next_start_at: string;
  club_id: string | null;
  channel_id: string | null;
};

export function listSchedules(token: string): Promise<{ schedules: RideSchedule[] }> {
  return request<{ schedules: RideSchedule[] }>('/v1/schedules', token);
}

export function createSchedule(
  token: string,
  body: {
    title: string;
    visibility?: RideVisibility;
    weekday: number;
    minute_of_day: number;
    timezone: string;
    club_id?: string | null;
    channel_id?: string | null;
  },
): Promise<RideSchedule> {
  return request<RideSchedule>('/v1/schedules', token, { method: 'POST', body });
}

export function setScheduleActive(
  token: string,
  scheduleId: string,
  active: boolean,
): Promise<RideSchedule> {
  return request<RideSchedule>(`/v1/schedules/${encodeURIComponent(scheduleId)}/active`, token, {
    method: 'POST',
    body: { active },
  });
}

export function deleteSchedule(token: string, scheduleId: string): Promise<{ status: string }> {
  return request<{ status: string }>(`/v1/schedules/${encodeURIComponent(scheduleId)}`, token, {
    method: 'DELETE',
  });
}

export type BillingState = {
  pro: boolean;
  expires_at?: string | null;
  /** False when the server has no store credentials; plans are manual. */
  configured: boolean;
};

/** Called straight after a purchase so the unlock does not wait on a webhook. */
export function syncBilling(token: string): Promise<BillingState> {
  return request<BillingState>('/v1/billing/sync', token, { method: 'POST' });
}

// --- Clubs -------------------------------------------------------------

export type ClubRole = 'owner' | 'moderator' | 'member';
export type PostPolicy = 'everyone' | 'moderators';

/** owner > moderator > member, mirroring the server's own ranking. */
export const CLUB_RANK: Record<ClubRole, number> = { owner: 2, moderator: 1, member: 0 };

export function atLeast(role: ClubRole | undefined, min: ClubRole): boolean {
  return role != null && CLUB_RANK[role] >= CLUB_RANK[min];
}

export type ClubChannel = {
  id: string;
  name: string;
  post_policy: PostPolicy;
  position: number;
};

export type ClubSummary = {
  id: string;
  code: string;
  name: string;
  description: string;
  avatar_url: string | null;
  visibility: RideVisibility;
  created_at: string;
  role?: ClubRole;
};

export type ClubDetail = ClubSummary & {
  role: ClubRole;
  member_count: number;
  channels: ClubChannel[];
  /** False when no owner is on Pro: the club reads, but does not run. */
  active: boolean;
};

export type ClubMember = {
  user_id: string;
  username: string;
  display_name: string;
  avatar_url: string | null;
  role: ClubRole;
  joined_at: string | null;
  /** What they have earned, and what they did to earn it. */
  respect: number;
  badges: BadgeKey[];
  /** So the roster can leave a new rider some room. Never a ranking. */
  novice: boolean;
};

export type ClubPreview = {
  id: string;
  code: string;
  name: string;
  description: string;
  visibility: RideVisibility;
  member_count: number;
};

export type PostAuthor = {
  user_id: string;
  username: string;
  display_name: string;
  avatar_url: string | null;
};

export type PostAttachment = {
  url: string;
  width?: number;
  height?: number;
  mime?: string;
};

/** A scheduled ride, as the feed renders it. */
export type PostRide = {
  id: string;
  title: string;
  code: string;
  status: RideStatus;
  starts_at: string | null;
};

export type ClubPost = {
  id: string;
  channel_id: string;
  author: PostAuthor | null;
  body: string;
  attachments: PostAttachment[] | null;
  ride: PostRide | null;
  pinned_at: string | null;
  /** Removed posts keep their place in the thread, without their body. */
  deleted: boolean;
  created_at: string;
  edited_at: string | null;
  /** Filled by the server on every post and pinned-post payload. */
  like_count: number;
  comment_count: number;
  /** Whether the caller liked it, not the author. */
  liked: boolean;
};

export function createClub(
  token: string,
  body: { name: string; description?: string; visibility?: RideVisibility },
): Promise<ClubDetail> {
  return request<ClubDetail>('/v1/clubs', token, { method: 'POST', body });
}

export function listClubs(token: string): Promise<{ clubs: ClubSummary[] }> {
  return request<{ clubs: ClubSummary[] }>('/v1/clubs', token);
}

export function getClub(token: string, clubId: string): Promise<ClubDetail> {
  return request<ClubDetail>(`/v1/clubs/${encodeURIComponent(clubId)}`, token);
}

export function updateClub(
  token: string,
  clubId: string,
  body: {
    name?: string;
    description?: string;
    visibility?: RideVisibility;
    avatar_url?: string | null;
  },
): Promise<ClubDetail> {
  return request<ClubDetail>(`/v1/clubs/${encodeURIComponent(clubId)}`, token, {
    method: 'PATCH',
    body,
  });
}

export function deleteClub(token: string, clubId: string): Promise<{ status: string }> {
  return request<{ status: string }>(`/v1/clubs/${encodeURIComponent(clubId)}`, token, {
    method: 'DELETE',
  });
}

export function getClubInvite(token: string, clubId: string): Promise<RideInvite> {
  return request<RideInvite>(`/v1/clubs/${encodeURIComponent(clubId)}/invite`, token);
}

export function rotateClubInvite(token: string, clubId: string): Promise<RideInvite> {
  return request<RideInvite>(`/v1/clubs/${encodeURIComponent(clubId)}/invite/rotate`, token, {
    method: 'POST',
  });
}

export function joinClub(
  token: string,
  clubId: string,
  body: { code?: string; invite_token?: string } = {},
): Promise<ClubDetail> {
  return request<ClubDetail>(`/v1/clubs/${encodeURIComponent(clubId)}/join`, token, {
    method: 'POST',
    body,
  });
}

export function leaveClub(token: string, clubId: string): Promise<{ status: string }> {
  return request<{ status: string }>(`/v1/clubs/${encodeURIComponent(clubId)}/leave`, token, {
    method: 'POST',
  });
}

export function getClubPreview(code: string): Promise<ClubPreview> {
  return request<ClubPreview>(`/v1/club/${encodeURIComponent(code)}`, null);
}

export function listClubMembers(token: string, clubId: string): Promise<{ members: ClubMember[] }> {
  return request<{ members: ClubMember[] }>(
    `/v1/clubs/${encodeURIComponent(clubId)}/members`,
    token,
  );
}

export function setClubRole(
  token: string,
  clubId: string,
  userId: string,
  role: ClubRole,
): Promise<ClubDetail> {
  return request<ClubDetail>(
    `/v1/clubs/${encodeURIComponent(clubId)}/members/${encodeURIComponent(userId)}/role`,
    token,
    { method: 'POST', body: { role } },
  );
}

export function banClubMember(token: string, clubId: string, userId: string): Promise<ClubDetail> {
  return request<ClubDetail>(
    `/v1/clubs/${encodeURIComponent(clubId)}/members/${encodeURIComponent(userId)}`,
    token,
    { method: 'DELETE' },
  );
}

export function createChannel(
  token: string,
  clubId: string,
  body: { name: string; post_policy?: PostPolicy },
): Promise<ClubChannel> {
  return request<ClubChannel>(`/v1/clubs/${encodeURIComponent(clubId)}/channels`, token, {
    method: 'POST',
    body,
  });
}

export function updateChannel(
  token: string,
  channelId: string,
  body: { name?: string; post_policy?: PostPolicy; position?: number },
): Promise<ClubChannel> {
  return request<ClubChannel>(`/v1/channels/${encodeURIComponent(channelId)}`, token, {
    method: 'PATCH',
    body,
  });
}

export function deleteChannel(token: string, channelId: string): Promise<{ status: string }> {
  return request<{ status: string }>(`/v1/channels/${encodeURIComponent(channelId)}`, token, {
    method: 'DELETE',
  });
}

/** `before` is the created_at of the oldest post on screen (keyset paging). */
export function listPosts(
  token: string,
  channelId: string,
  options: { before?: string; limit?: number } = {},
): Promise<{ posts: ClubPost[] }> {
  const query = new URLSearchParams();
  if (options.before) {
    query.set('before', options.before);
  }
  if (options.limit) {
    query.set('limit', String(options.limit));
  }
  const suffix = query.toString() ? `?${query.toString()}` : '';
  return request<{ posts: ClubPost[] }>(
    `/v1/channels/${encodeURIComponent(channelId)}/posts${suffix}`,
    token,
  );
}

export function createPost(
  token: string,
  channelId: string,
  body: { body?: string; attachments?: PostAttachment[] },
): Promise<ClubPost> {
  return request<ClubPost>(`/v1/channels/${encodeURIComponent(channelId)}/posts`, token, {
    method: 'POST',
    body,
  });
}

export function editPost(token: string, postId: string, body: string): Promise<ClubPost> {
  return request<ClubPost>(`/v1/posts/${encodeURIComponent(postId)}`, token, {
    method: 'PATCH',
    body: { body },
  });
}

export function deletePost(token: string, postId: string): Promise<{ status: string }> {
  return request<{ status: string }>(`/v1/posts/${encodeURIComponent(postId)}`, token, {
    method: 'DELETE',
  });
}

export function pinPost(token: string, postId: string, pinned: boolean): Promise<ClubPost> {
  return request<ClubPost>(`/v1/posts/${encodeURIComponent(postId)}/pin`, token, {
    method: 'POST',
    body: { pinned },
  });
}

/** One post on its own, for the screen a pinned strip or a notification opens. */
export function getPost(token: string, postId: string): Promise<ClubPost> {
  return request<ClubPost>(`/v1/posts/${encodeURIComponent(postId)}`, token);
}

export function listPinned(token: string, clubId: string): Promise<{ posts: ClubPost[] }> {
  return request<{ posts: ClubPost[] }>(`/v1/clubs/${encodeURIComponent(clubId)}/pinned`, token);
}

export function scheduleClubRide(
  token: string,
  clubId: string,
  body: {
    channel_id: string;
    title: string;
    visibility?: RideVisibility;
    starts_at?: string | null;
    ends_at?: string | null;
  },
): Promise<ClubPost> {
  return request<ClubPost>(`/v1/clubs/${encodeURIComponent(clubId)}/rides`, token, {
    method: 'POST',
    body,
  });
}

export function listClubRides(
  token: string,
  clubId: string,
  limit = 40,
): Promise<{ rides: RideSummary[] }> {
  return request<{ rides: RideSummary[] }>(
    `/v1/clubs/${encodeURIComponent(clubId)}/rides?limit=${limit}`,
    token,
  );
}

/**
 * Photos go through the API, not straight to storage, so the membership check
 * that guards a post guards its attachments too.
 */
export async function uploadClubMedia(
  token: string,
  clubId: string,
  file: { uri: string; mime: string; name: string },
): Promise<PostAttachment> {
  const form = new FormData();
  // React Native's FormData takes this shape for a file; the web types do not
  // describe it, hence the cast.
  form.append('file', {
    uri: file.uri,
    type: file.mime,
    name: file.name,
  } as unknown as Blob);

  const response = await fetch(`${apiBase()}/v1/clubs/${encodeURIComponent(clubId)}/media`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: form,
  });
  if (!response.ok) {
    throw await parseError(response);
  }
  return (await response.json()) as PostAttachment;
}

// --- Garage ---------------------------------------------------------------

/**
 * Distances cross the wire in kilometres. The server counts metres, because
 * that is what a ride reports, and divides once at its own edge — no screen
 * here has to remember a factor of a thousand.
 */
export type Bike = {
  id: string;
  name: string;
  make: string;
  model: string;
  year: number | null;
  /** Optional: a bike in transfer, or an off-road one, has no plate. */
  plate: string | null;
  odometer_km: number;
  photo_url: string | null;
  /** The one a finished ride writes its kilometres to. Exactly one per rider. */
  active: boolean;
  parked_lat: number | null;
  parked_lng: number | null;
  parked_at: string | null;
  last_ridden_at: string | null;
  /**
   * The three figures the range estimate is built from. Null until the rider
   * fills them in, and the app shows no range until all three are there —
   * a made-up range on a mountain road is worse than a blank.
   */
  tank_l: number | null;
  consumption_l_100km: number | null;
  filled_at_km: number | null;
  /** How long standing still before the battery-and-tyres warning. */
  idle_days: number;
  created_at: string;
};

export type BikeReminder = {
  id: string;
  /** See ReminderKind in ./garage; 'custom' carries its own label. */
  kind: string;
  label: string;
  interval_km: number | null;
  last_done_km: number | null;
  due_at: string | null;
  interval_days: number | null;
  last_done_at: string | null;
};

export type BikeExpense = {
  id: string;
  reminder_id: string | null;
  title: string;
  /** Kuruş. Money in a float is a bug waiting for a receipt. */
  amount_minor: number;
  currency: string;
  odometer_km: number | null;
  photo_url: string | null;
  note: string;
  occurred_at: string;
};

export type BikeYearTotal = { year: number; total_minor: number; entries: number };

export type BikeDetail = Bike & {
  reminders: BikeReminder[];
  expenses: BikeExpense[];
  by_year: BikeYearTotal[];
  total_minor: number;
};

export function listBikes(token: string): Promise<{ bikes: BikeDetail[] }> {
  return request<{ bikes: BikeDetail[] }>('/v1/garage/bikes', token);
}

export function getBike(token: string, bikeId: string): Promise<BikeDetail> {
  return request<BikeDetail>(`/v1/garage/bikes/${encodeURIComponent(bikeId)}`, token);
}

export function createBike(
  token: string,
  body: {
    name: string;
    make?: string;
    model?: string;
    year?: number | null;
    plate?: string | null;
    odometer_km?: number;
    photo_url?: string | null;
  },
): Promise<BikeDetail> {
  return request<BikeDetail>('/v1/garage/bikes', token, { method: 'POST', body });
}

/** null clears a nullable field; leaving it out keeps what is stored. */
export function updateBike(
  token: string,
  bikeId: string,
  body: {
    name?: string;
    make?: string;
    model?: string;
    year?: number | null;
    plate?: string | null;
    photo_url?: string | null;
    odometer_km?: number;
    idle_days?: number;
  },
): Promise<BikeDetail> {
  return request<BikeDetail>(`/v1/garage/bikes/${encodeURIComponent(bikeId)}`, token, {
    method: 'PATCH',
    body,
  });
}

export function deleteBike(token: string, bikeId: string): Promise<{ status: string }> {
  return request<{ status: string }>(`/v1/garage/bikes/${encodeURIComponent(bikeId)}`, token, {
    method: 'DELETE',
  });
}

export function setActiveBike(token: string, bikeId: string): Promise<BikeDetail> {
  return request<BikeDetail>(`/v1/garage/bikes/${encodeURIComponent(bikeId)}/active`, token, {
    method: 'POST',
  });
}

/** Where the bike was left. Sent when a ride ends and on "parked here". */
export function setBikeParking(
  token: string,
  bikeId: string,
  fix: { lat: number; lng: number },
): Promise<BikeDetail> {
  return request<BikeDetail>(`/v1/garage/bikes/${encodeURIComponent(bikeId)}/parking`, token, {
    method: 'POST',
    body: fix,
  });
}

export function addBikeReminder(
  token: string,
  bikeId: string,
  body: {
    kind: string;
    label?: string;
    interval_km?: number | null;
    due_at?: string | null;
    interval_days?: number | null;
  },
): Promise<BikeDetail> {
  return request<BikeDetail>(`/v1/garage/bikes/${encodeURIComponent(bikeId)}/reminders`, token, {
    method: 'POST',
    body,
  });
}

/** This is what makes the defaults a suggestion rather than a rule. */
export function updateBikeReminder(
  token: string,
  reminderId: string,
  body: {
    label?: string;
    interval_km?: number | null;
    due_at?: string | null;
    interval_days?: number | null;
  },
): Promise<BikeDetail> {
  return request<BikeDetail>(`/v1/garage/reminders/${encodeURIComponent(reminderId)}`, token, {
    method: 'PATCH',
    body,
  });
}

/**
 * "Done": the counter restarts and, if money or a photo came with it, the
 * expense book gets an entry — the one moment the rider still has the receipt.
 */
export function completeBikeReminder(
  token: string,
  reminderId: string,
  body: { amount_minor?: number; currency?: string; photo_url?: string | null; note?: string } = {},
): Promise<BikeDetail> {
  return request<BikeDetail>(
    `/v1/garage/reminders/${encodeURIComponent(reminderId)}/done`,
    token,
    { method: 'POST', body },
  );
}

export function deleteBikeReminder(
  token: string,
  reminderId: string,
): Promise<{ status: string }> {
  return request<{ status: string }>(
    `/v1/garage/reminders/${encodeURIComponent(reminderId)}`,
    token,
    { method: 'DELETE' },
  );
}

export function addBikeExpense(
  token: string,
  bikeId: string,
  body: {
    title: string;
    amount_minor?: number;
    currency?: string;
    photo_url?: string | null;
    note?: string;
    occurred_at?: string | null;
  },
): Promise<BikeDetail> {
  return request<BikeDetail>(`/v1/garage/bikes/${encodeURIComponent(bikeId)}/expenses`, token, {
    method: 'POST',
    body,
  });
}

export function deleteBikeExpense(token: string, expenseId: string): Promise<{ status: string }> {
  return request<{ status: string }>(
    `/v1/garage/expenses/${encodeURIComponent(expenseId)}`,
    token,
    { method: 'DELETE' },
  );
}

/**
 * The bike's own photo and the invoice photos, through the same route: the
 * bytes are the same and owning the bike is the only check either needs.
 */
export async function uploadBikeMedia(
  token: string,
  bikeId: string,
  file: { uri: string; mime: string; name: string },
): Promise<PostAttachment> {
  const form = new FormData();
  form.append('file', {
    uri: file.uri,
    type: file.mime,
    name: file.name,
  } as unknown as Blob);

  const response = await fetch(`${apiBase()}/v1/garage/bikes/${encodeURIComponent(bikeId)}/media`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: form,
  });
  if (!response.ok) {
    throw await parseError(response);
  }
  return (await response.json()) as PostAttachment;
}

/**
 * A one-shot handshake ticket.
 *
 * React Native's WebSocket cannot reliably attach headers to a handshake, so
 * something has to travel in the query string, and everything that keeps an
 * access log writes a query string down. It used to be the Supabase access
 * token — the whole account, for the rest of its hour. Now it is this: minted
 * by the POST below with the bearer token in an Authorization header where it
 * belongs, valid for about a minute, spent by the first handshake that uses
 * it, and good for one ride or one club and nothing else.
 *
 * Every reconnect asks for a new one. The old one is gone by definition.
 */
export type SocketTicket = {
  ticket: string;
  expires_at: string;
};

export function getRideSocketTicket(token: string, rideId: string): Promise<SocketTicket> {
  return request<SocketTicket>(`/v1/rides/${encodeURIComponent(rideId)}/ws/ticket`, token, {
    method: 'POST',
  });
}

export function getClubSocketTicket(token: string, clubId: string): Promise<SocketTicket> {
  return request<SocketTicket>(`/v1/clubs/${encodeURIComponent(clubId)}/ws/ticket`, token, {
    method: 'POST',
  });
}

export function clubSocketURL(clubId: string, ticket: string): string {
  const base = apiBase().replace(/^http/i, 'ws');
  return `${base}/v1/clubs/${encodeURIComponent(clubId)}/ws?ticket=${encodeURIComponent(ticket)}`;
}

export function rideSocketURL(rideId: string, ticket: string): string {
  const base = apiBase().replace(/^http/i, 'ws');
  return `${base}/v1/rides/${encodeURIComponent(rideId)}/ws?ticket=${encodeURIComponent(ticket)}`;
}

export function getVoiceToken(token: string, rideId: string): Promise<VoiceToken> {
  return request<VoiceToken>(`/v1/rides/${encodeURIComponent(rideId)}/voice/token`, token, {
    method: 'POST',
  });
}

// --- Hazards --------------------------------------------------------------

/** See HazardKind in ./hazards; adding one is a server migration. */
export type HazardPin = {
  id: string;
  kind: string;
  lat: number;
  lng: number;
  /** Degrees clockwise from north; null means both carriageways. */
  heading: number | null;
  /** The fixed layer: a camera gantry, a black spot. It never expires. */
  permanent: boolean;
  expires_at: string | null;
  confirms: number;
  denials: number;
  /** This rider dropped it: they may remove it, and may not vouch for it. */
  mine: boolean;
  created_at: string;
};

/**
 * What is on the road around a point.
 *
 * Called once per box rather than once per fix: at three seconds a fix, the
 * other way is twelve hundred requests on a two-hour ride, which is a flat
 * battery and a rate limit. `heading` is sent while moving so the far
 * carriageway is filtered server-side, and left out while stopped.
 */
export function listHazards(
  token: string,
  query: { lat: number; lng: number; radius_km?: number; heading?: number },
): Promise<{ hazards: HazardPin[] }> {
  const params = new URLSearchParams({
    lat: String(query.lat),
    lng: String(query.lng),
  });
  if (query.radius_km != null) {
    params.set('radius_km', String(query.radius_km));
  }
  if (query.heading != null) {
    params.set('heading', String(query.heading));
  }
  return request<{ hazards: HazardPin[] }>(`/v1/hazards?${params.toString()}`, token);
}

/**
 * Drops a pin. A report landing on top of an existing one of the same kind,
 * pointing the same way, comes back as that one with another confirmation —
 * six riders hitting the same gravel make one pin, not six.
 */
export function reportHazard(
  token: string,
  body: { kind: string; lat: number; lng: number; heading?: number },
): Promise<HazardPin> {
  return request<HazardPin>('/v1/hazards', token, { method: 'POST', body });
}

/** "Is it still there?" — a yes renews its life, two noes take it off. */
export function voteHazard(
  token: string,
  hazardId: string,
  stillThere: boolean,
): Promise<HazardPin> {
  return request<HazardPin>(`/v1/hazards/${encodeURIComponent(hazardId)}/vote`, token, {
    method: 'POST',
    body: { still_there: stillThere },
  });
}

/** Takes back a mis-tap. Only the rider who dropped it can. */
export function deleteHazard(token: string, hazardId: string): Promise<{ status: string }> {
  return request<{ status: string }>(`/v1/hazards/${encodeURIComponent(hazardId)}`, token, {
    method: 'DELETE',
  });
}

/**
 * The tank, what the bike drinks, and the fill.
 *
 * `filled` is separate from the numbers because it is an event, not a field:
 * it means "take today's odometer as the mark", which is the only thing a
 * rider at a pump in gloves can be asked for.
 */
export function setBikeFuel(
  token: string,
  bikeId: string,
  body: { tank_l?: number | null; consumption_l_100km?: number | null; filled?: boolean },
): Promise<BikeDetail> {
  return request<BikeDetail>(`/v1/garage/bikes/${encodeURIComponent(bikeId)}/fuel`, token, {
    method: 'POST',
    body,
  });
}

// --- Telemetry and safety -------------------------------------------------

/**
 * An alert that climbs.
 *
 * `stage` is how far out it has reached: 0 the ride, 1 the rider's clubs, 2
 * the numbers they wrote down, 3 volunteers within 5 km, 4 volunteers within
 * 15 km, 5 out of rungs. `next_at` is when the next one goes, and is null
 * once the ladder has stopped -- answered, cancelled, or finished.
 * `stage_seconds` comes from the server so the countdown on screen is not a
 * number this app guessed.
 */
export type SafetyAlert = {
  id: string;
  user_id: string;
  ride_id: string | null;
  source: 'manual' | 'crash';
  lat: number | null;
  lng: number | null;
  note: string;
  stage: number;
  next_at: string | null;
  acked_at: string | null;
  acked_by: string | null;
  resolved_at: string | null;
  created_at: string;
  stage_seconds: number;
};

/** One instant of the minute before a crash. See src/lib/blackbox.ts. */
export type BlackBoxFrame = {
  t: number;
  lat?: number;
  lng?: number;
  speed?: number;
};

export type BlackBoxRecording = {
  id: string;
  alert_id: string | null;
  ride_id: string | null;
  samples: BlackBoxFrame[];
  created_at: string;
};

/**
 * Raises an alert and hands over the black box in the same request.
 *
 * `ride_id` is optional and that is the point: a rider on the way to work has
 * no ride to hang an SOS on, and the ladder is what reaches somebody anyway.
 */
export function raiseSos(
  token: string,
  body: {
    ride_id?: string;
    source?: 'manual' | 'crash';
    lat?: number;
    lng?: number;
    note?: string;
    black_box?: BlackBoxFrame[];
  },
): Promise<SafetyAlert> {
  return request<SafetyAlert>('/v1/safety/sos', token, { method: 'POST', body });
}

/** "I am on my way." The first answer stops the climb. */
export function ackSos(token: string, alertId: string): Promise<SafetyAlert> {
  return request<SafetyAlert>(`/v1/safety/sos/${encodeURIComponent(alertId)}/ack`, token, {
    method: 'POST',
  });
}

/** "Ben iyiyim." Only the rider it belongs to may say it. */
export function resolveSos(token: string, alertId: string): Promise<SafetyAlert> {
  return request<SafetyAlert>(`/v1/safety/sos/${encodeURIComponent(alertId)}/resolve`, token, {
    method: 'POST',
  });
}

export function listSos(token: string): Promise<{ alerts: SafetyAlert[] }> {
  return request<{ alerts: SafetyAlert[] }>('/v1/safety/sos', token);
}

/**
 * An emergency contact.
 *
 * `reachable` means they also have an account here, which is the difference
 * between the last rung of the ladder being a push the server sends and a
 * message this phone has to send itself.
 */
export type EmergencyContact = {
  id: string;
  name: string;
  phone: string;
  relation: string;
  reachable: boolean;
  position: number;
  created_at: string;
};

export function listContacts(
  token: string,
): Promise<{ contacts: EmergencyContact[]; max: number }> {
  return request<{ contacts: EmergencyContact[]; max: number }>('/v1/safety/contacts', token);
}

export function addContact(
  token: string,
  body: { name: string; phone: string; relation?: string },
): Promise<EmergencyContact> {
  return request<EmergencyContact>('/v1/safety/contacts', token, { method: 'POST', body });
}

export function updateContact(
  token: string,
  contactId: string,
  body: { name?: string; phone?: string; relation?: string },
): Promise<EmergencyContact> {
  return request<EmergencyContact>(`/v1/safety/contacts/${encodeURIComponent(contactId)}`, token, {
    method: 'PATCH',
    body,
  });
}

export function deleteContact(token: string, contactId: string): Promise<{ status: string }> {
  return request<{ status: string }>(`/v1/safety/contacts/${encodeURIComponent(contactId)}`, token, {
    method: 'DELETE',
  });
}

/** A rider's own recordings, and nobody else's. */
export function listRecordings(
  token: string,
  rideId?: string,
): Promise<{ recordings: BlackBoxRecording[] }> {
  const query = rideId ? `?ride_id=${encodeURIComponent(rideId)}` : '';
  return request<{ recordings: BlackBoxRecording[] }>(`/v1/safety/black-box${query}`, token);
}

/**
 * "Beni izle": a link the rider's family can open in a browser.
 *
 * The token comes back exactly once, in this response, because the server
 * stores only its hash. A rider who loses the link revokes it and makes a new
 * one -- there is nothing to look up.
 */
export type FollowLink = {
  id: string;
  url: string;
  expires_at: string;
};

export function createFollowLink(
  token: string,
  rideId: string,
  ttlSeconds?: number,
): Promise<FollowLink> {
  return request<FollowLink>(`/v1/rides/${encodeURIComponent(rideId)}/follow`, token, {
    method: 'POST',
    body: ttlSeconds != null ? { ttl_s: ttlSeconds } : {},
  });
}

/** Kills every link out on this ride. One button, not a list with crosses. */
export function revokeFollowLinks(token: string, rideId: string): Promise<{ status: string }> {
  return request<{ status: string }>(`/v1/rides/${encodeURIComponent(rideId)}/follow`, token, {
    method: 'DELETE',
  });
}

/** Active links, without their tokens: only the hashes were ever stored. */
export function listFollowLinks(
  token: string,
): Promise<{ links: { id: string; ride_id: string; expires_at: string; created_at: string }[] }> {
  return request<{
    links: { id: string; ride_id: string; expires_at: string; created_at: string }[];
  }>('/v1/safety/follow', token);
}

/**
 * How the ride was ridden. Nulls all the way down for a ride from before
 * this feature, or one too short to score -- which has to read as "no score"
 * rather than as nought.
 */
export type RideTelemetry = {
  score: number | null;
  harsh_brakes: number | null;
  harsh_accels: number | null;
};

export function setRideTelemetry(
  token: string,
  rideId: string,
  body: {
    score: number;
    harsh_brakes: number;
    harsh_accels: number;
    /**
     * The fastest the phone saw, in m/s. Optional, and never read back: it
     * is the gate that keeps a ride past the national ceiling off the
     * monthly boards, and nothing displays it.
     */
    max_speed_ms?: number;
  },
): Promise<{ status: string }> {
  return request<{ status: string }>(`/v1/rides/${encodeURIComponent(rideId)}/telemetry`, token, {
    method: 'PUT',
    body,
  });
}

export function getRideTelemetry(token: string, rideId: string): Promise<RideTelemetry> {
  return request<RideTelemetry>(`/v1/rides/${encodeURIComponent(rideId)}/telemetry`, token);
}

// --- community: respect, badges and the two boards ------------------------
//
// Nothing here posts a number of points. The only writes are the two switches
// a rider owns about themselves, which is the whole client-side authorisation
// story: the app asks what it has and never tells the server what it earned.

/** The rider's own total, badges, breakdown, and the current rules. */
export function getRespect(token: string): Promise<RespectProfile> {
  return request<RespectProfile>('/v1/respect', token);
}

export type RespectEvent = {
  id: string;
  kind: RespectKind;
  points: number;
  /** True when the thing behind it turned out not to have happened. */
  revoked: boolean;
  created_at: string;
};

/**
 * The ledger, revoked rows included. "Why did I lose five points" is exactly
 * the question it exists to answer, and a score nobody can account for is a
 * score people assume is rigged.
 */
export function listRespectEvents(
  token: string,
  limit?: number,
): Promise<{ events: RespectEvent[] }> {
  const query = limit ? `?limit=${limit}` : '';
  return request<{ events: RespectEvent[] }>(`/v1/respect/events${query}`, token);
}

/** The two switches a rider owns: am I new, and am I on the public board. */
export function setRespectPrefs(
  token: string,
  body: { novice?: boolean; board_opt_in?: boolean },
): Promise<UserProfile> {
  return request<UserProfile>('/v1/respect/prefs', token, { method: 'POST', body });
}

/**
 * The default table: the rider's own months, newest first.
 *
 * First and on its own path, because the comparison that is always fair and
 * never pushes anybody onto a road is the one with themselves.
 */
export function getMyBoard(token: string): Promise<{ months: MonthRow[] }> {
  return request<{ months: MonthRow[] }>('/v1/respect/board', token);
}

/** One month of one club, on two axes: kilometres and smoothness. */
export function getClubBoard(
  token: string,
  clubId: string,
  month?: string,
): Promise<{ month: string; entries: BoardEntry[] }> {
  const query = month ? `?month=${encodeURIComponent(month)}` : '';
  return request<{ month: string; entries: BoardEntry[] }>(
    `/v1/clubs/${encodeURIComponent(clubId)}/board${query}`,
    token,
  );
}

/** The opt-in one. Riders who never tapped the switch are simply not in it. */
export function getPublicBoard(
  token: string,
  month?: string,
): Promise<{ month: string; entries: BoardEntry[] }> {
  const query = month ? `?month=${encodeURIComponent(month)}` : '';
  return request<{ month: string; entries: BoardEntry[] }>(
    `/v1/respect/board/public${query}`,
    token,
  );
}

// --- segments: named roads, and the one axis they are ranked on -----------
//
// Nothing here posts a pass, a time or a position. A pass is decided by the
// server when a ride ends, off the trace it already holds; the app asks what
// happened and never tells it. Same authorisation story as respect, and for
// the same reason — a client that could claim a pass is a client somebody
// would make claim one.

/**
 * Makes a segment out of part of a ride the rider was on.
 *
 * `from` and `to` index the `route` that `getHistory` returned, half open.
 * There is no other way to create one: no coordinates are accepted and no map
 * provider is asked, so every segment in this product is a piece of road
 * somebody has actually ridden.
 */
export function createSegment(
  token: string,
  body: {
    ride_id: string;
    name: string;
    from: number;
    to: number;
    visibility: SegmentVisibility;
    club_id?: string;
  },
): Promise<Segment> {
  return request<Segment>('/v1/segments', token, { method: 'POST', body });
}

/** The rider's own, their clubs', and the public ones. No geometry. */
export function listSegments(token: string): Promise<{ segments: Segment[] }> {
  return request<{ segments: Segment[] }>('/v1/segments', token);
}

export type SegmentBoard = {
  segment: Segment;
  scope: SegmentScope;
  reverse: boolean;
  /** Filled for the "me" scope: the rider's own passes, newest first. */
  mine: SegmentPass[];
  /** Filled for the club and public scopes. */
  entries: SegmentEntry[];
};

/**
 * One segment and one of its three boards.
 *
 * "me" is the default, here and on the screen. The rider's own passes are the
 * only comparison that is always fair and never puts anybody on a road they
 * would not otherwise be on; the club is second and the public one is off
 * until the rider turns on `board_opt_in`.
 */
export function getSegment(
  token: string,
  segmentId: string,
  options: { scope?: SegmentScope; reverse?: boolean } = {},
): Promise<SegmentBoard> {
  const query = new URLSearchParams();
  if (options.scope) {
    query.set('scope', options.scope);
  }
  if (options.reverse) {
    query.set('reverse', '1');
  }
  const suffix = query.toString() ? `?${query.toString()}` : '';
  return request<SegmentBoard>(
    `/v1/segments/${encodeURIComponent(segmentId)}${suffix}`,
    token,
  );
}

/** Creator only. Everyone else's passes go with it. */
export function deleteSegment(token: string, segmentId: string): Promise<{ status: string }> {
  return request<{ status: string }>(`/v1/segments/${encodeURIComponent(segmentId)}`, token, {
    method: 'DELETE',
  });
}

/** What this ride went through, for the summary screen. */
export function getRideSegments(
  token: string,
  rideId: string,
): Promise<{ passes: RideSegmentPass[] }> {
  return request<{ passes: RideSegmentPass[] }>(
    `/v1/history/${encodeURIComponent(rideId)}/segments`,
    token,
  );
}

// --- the volunteer pool ---------------------------------------------------

/**
 * "Yol Meleği": whether this rider has agreed to be woken when somebody
 * nearby has crashed.
 *
 * `findable` is derived rather than stored, so this screen and the server's
 * own ladder cannot disagree about whether a stale square still counts.
 * `stale_after_s` comes from the server for the same reason every other
 * number here does: it is policy, and an app with a stale copy of a policy
 * tells a rider something untrue.
 */
export type AngelStatus = {
  enabled: boolean;
  seen_at: string | null;
  findable: boolean;
  stale_after_s: number;
};

export function getAngel(token: string): Promise<AngelStatus> {
  return request<AngelStatus>('/v1/safety/angel', token);
}

/** The opt-in switch, both ways. Switching off deletes the stored square. */
export function setAngel(token: string, enabled: boolean): Promise<AngelStatus> {
  return request<AngelStatus>('/v1/safety/angel', token, {
    method: 'POST',
    body: { enabled },
  });
}

/**
 * Refreshes the coarse square a volunteer can be found in.
 *
 * Called only when the app already has a fix for its own reasons -- a ride
 * ending, the hazard map being read. There is no background task behind this
 * and there must not be: the whole reason the pool is acceptable on battery
 * and under KVKK is that it costs no extra GPS wakeups at all. The server
 * rounds what arrives to about a kilometre before storing it.
 */
export function refreshAngelPosition(
  token: string,
  lat: number,
  lng: number,
): Promise<AngelStatus> {
  return request<AngelStatus>('/v1/safety/angel/position', token, {
    method: 'PUT',
    body: { lat, lng },
  });
}

/**
 * One alert, read by the volunteer who answered it.
 *
 * 404 until this rider has acked. That is not a client rule to be polite
 * about -- it is a WHERE clause on the server, and it is the whole privacy
 * story: the casualty's position reaches exactly one person, the one who
 * said they were coming.
 */
export function viewSosAlert(
  token: string,
  alertId: string,
): Promise<{ alert: SafetyAlert; name: string }> {
  return request<{ alert: SafetyAlert; name: string }>(
    `/v1/safety/sos/${encodeURIComponent(alertId)}`,
    token,
  );
}

// --- the partner network --------------------------------------------------

export type PartnerKind = 'tow' | 'service' | 'gear' | 'tyre';

export type Partner = {
  id: string;
  kind: PartnerKind;
  name: string;
  city: string;
  district: string;
  phone: string;
  lat: number | null;
  lng: number | null;
  hours: string;
  open_247: boolean;
  /** Agreed discounts, one line each. Read before the rider rings. */
  deals: string[];
  /**
   * What the business said in public before anybody was desperate. Null means
   * they would not say, which the screen shows rather than hides: a partner
   * who will not publish a call-out fee is information.
   */
  callout_fee_try: number | null;
  verified: boolean;
  /** Null until somebody has rated them. Not zero -- see partner.Rating. */
  rating: number | null;
  rating_count: number;
  distance_m: number | null;
};

/**
 * Who can come and get me.
 *
 * Either a position and a radius, or a city. The second exists because a
 * mobile tow operator covering a province has no pin at all.
 *
 * An empty list is an ordinary answer and the screen says so in words. There
 * is no invented partner data in this product: a list of plausible-looking
 * tow companies is how a rider ends up ringing a dead number at midnight.
 */
export function listPartners(
  token: string,
  options: { lat?: number; lng?: number; radiusKm?: number; city?: string; kind?: PartnerKind } = {},
): Promise<{ partners: Partner[] }> {
  const query = new URLSearchParams();
  if (options.lat != null && options.lng != null) {
    query.set('lat', String(options.lat));
    query.set('lng', String(options.lng));
    if (options.radiusKm) {
      query.set('radius_km', String(options.radiusKm));
    }
  }
  if (options.city) {
    query.set('city', options.city);
  }
  if (options.kind) {
    query.set('kind', options.kind);
  }
  const suffix = query.toString() ? `?${query.toString()}` : '';
  return request<{ partners: Partner[] }>(`/v1/partners${suffix}`, token);
}

export function getPartner(token: string, partnerId: string): Promise<Partner> {
  return request<Partner>(`/v1/partners/${encodeURIComponent(partnerId)}`, token);
}

/**
 * What the one-tap button gets back.
 *
 * `confirm_before_dial` is always true and the screen must honour it: this
 * call records what would be sent and hands over the number, and the rider is
 * the one who decides whether the phone rings. Placing a call from a tap on a
 * wet screen is how an app gets uninstalled.
 */
export type PartnerCall = {
  id: string;
  partner: Partner;
  sent: { bike: string; lat: number | null; lng: number | null; note: string };
  confirm_before_dial: boolean;
  created_at: string;
};

export function callPartner(
  token: string,
  partnerId: string,
  body: { lat?: number; lng?: number; bike_id?: string; note?: string } = {},
): Promise<PartnerCall> {
  return request<PartnerCall>(`/v1/partners/${encodeURIComponent(partnerId)}/call`, token, {
    method: 'POST',
    body,
  });
}

export type PartnerReview = {
  id: string;
  rating: number;
  /** What it actually cost. The most useful number in the feature. */
  paid_try: number | null;
  /** Did the bill match the quote? Null means no quote was given. */
  quote_held: boolean | null;
  body: string;
  username: string;
  display_name: string;
  avatar_url: string | null;
  created_at: string;
};

export function listPartnerReviews(
  token: string,
  partnerId: string,
): Promise<{ reviews: PartnerReview[] }> {
  return request<{ reviews: PartnerReview[] }>(
    `/v1/partners/${encodeURIComponent(partnerId)}/reviews`,
    token,
  );
}

/** Refused with `partner_not_called` to anybody who never rang them. */
export function reviewPartner(
  token: string,
  partnerId: string,
  body: { rating: number; paid_try?: number; quote_held?: boolean; body?: string },
): Promise<{ id: string; rating: number }> {
  return request<{ id: string; rating: number }>(
    `/v1/partners/${encodeURIComponent(partnerId)}/reviews`,
    token,
    { method: 'POST', body },
  );
}

// --- the club's till ------------------------------------------------------

export type ClubCreditEvent = {
  id: string;
  /** Positive earned, negative spent. */
  delta: number;
  kind: 'join' | 'grant';
  username: string;
  created_at: string;
};

/**
 * What a club has earned for bringing riders here, and what it can spend it
 * on.
 *
 * Credit, never cash: a percentage paid to a club president is a tax filing
 * their club has never had to make, over a couple of hundred lira. `code` is
 * the club's ordinary invite code -- there is no second affiliate code,
 * because a club that has to hand out two hands out the wrong one.
 *
 * The prices come from the server rather than being hard-coded here: they are
 * policy, and an app with a stale copy of one lies to a president.
 */
export type ClubTill = {
  balance: number;
  per_join: number;
  per_pro_month: number;
  monthly_cap: number;
  earned_this_month: number;
  code: string;
  link: string;
  events: ClubCreditEvent[];
};

export function getClubTill(token: string, clubId: string): Promise<ClubTill> {
  return request<ClubTill>(`/v1/clubs/${encodeURIComponent(clubId)}/credits`, token);
}

/** Owner only. Spends the till on Pro for one member of the club. */
export function grantClubPro(
  token: string,
  clubId: string,
  userId: string,
  months = 1,
): Promise<ClubTill> {
  return request<ClubTill>(`/v1/clubs/${encodeURIComponent(clubId)}/credits/grant`, token, {
    method: 'POST',
    body: { user_id: userId, months },
  });
}
