import { env } from './env';

export type UnitSystem = 'metric' | 'imperial';
export type Plan = 'free' | 'pro';

export type UserProfile = {
  id: string;
  username: string;
  display_name: string;
  avatar_url: string | null;
  locale: string;
  unit_system: UnitSystem;
  /** What the app offers. What it allows is decided by the server. */
  plan: Plan;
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
export type RideVisibility = 'public' | 'private';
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
};

export type LocationFix = {
  lat: number;
  lng: number;
  heading?: number;
  speed?: number;
  accuracy?: number;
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

/** Coordinates are optional: the server falls back to the last known fix. */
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
  kind: 'sos' | 'ride_started' | 'ride_ended' | 'club_post' | 'club_ride' | 'ride_soon';
  subject: string;
  ride_id: string | null;
  club_id: string | null;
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

export function clubSocketURL(clubId: string, accessToken: string): string {
  const base = apiBase().replace(/^http/i, 'ws');
  return `${base}/v1/clubs/${encodeURIComponent(clubId)}/ws?access_token=${encodeURIComponent(accessToken)}`;
}

/** The ride socket URL, with the bearer token in the query: React Native's
 *  WebSocket cannot reliably attach headers to the handshake. */
export function rideSocketURL(rideId: string, accessToken: string): string {
  const base = apiBase().replace(/^http/i, 'ws');
  return `${base}/v1/rides/${encodeURIComponent(rideId)}/ws?access_token=${encodeURIComponent(accessToken)}`;
}

export function getVoiceToken(token: string, rideId: string): Promise<VoiceToken> {
  return request<VoiceToken>(`/v1/rides/${encodeURIComponent(rideId)}/voice/token`, token, {
    method: 'POST',
  });
}
