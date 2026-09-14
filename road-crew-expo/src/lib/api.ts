import { env } from './env';

export type UnitSystem = 'metric' | 'imperial';

export type UserProfile = {
  id: string;
  username: string;
  display_name: string;
  avatar_url: string | null;
  locale: string;
  unit_system: UnitSystem;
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

async function request<T>(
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
};

export type JoinPreview = {
  id: string;
  code: string;
  title: string;
  visibility: RideVisibility;
  status: RideStatus;
  member_count: number;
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
