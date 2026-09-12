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

export function getVoiceToken(token: string, rideId: string): Promise<VoiceToken> {
  return request<VoiceToken>(`/v1/rides/${encodeURIComponent(rideId)}/voice/token`, token, {
    method: 'POST',
  });
}
