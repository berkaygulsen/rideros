import { ApiError, type ApiErrorReason } from './api';

const byReason: Partial<Record<ApiErrorReason, string>> = {
  missing_token: 'voice.errors.unauthorized',
  invalid_token: 'voice.errors.unauthorized',
  not_member: 'voice.errors.notMember',
  membership_not_found: 'voice.errors.notMember',
  owner_only: 'voice.errors.ownerOnly',
  kicked: 'voice.errors.kicked',
  invite_required: 'voice.errors.inviteRequired',
  ride_not_found: 'voice.errors.notFound',
  ride_full: 'voice.errors.full',
  ride_closed: 'voice.errors.closed',
  ride_not_live: 'voice.errors.notLive',
  ride_cannot_start: 'voice.errors.cannotStart',
  sos_throttled: 'voice.errors.sosThrottled',
  database_unavailable: 'voice.errors.notReady',
  redis_unavailable: 'voice.errors.notReady',
};

const byCode: Record<string, string> = {
  unauthorized: 'voice.errors.unauthorized',
  forbidden: 'voice.errors.notMember',
  conflict: 'voice.errors.conflict',
  not_found: 'voice.errors.notFound',
  not_ready: 'voice.errors.notReady',
};

export function rideErrorKey(error: unknown): string {
  if (error instanceof TypeError) {
    return 'voice.errors.network';
  }
  if (!(error instanceof ApiError)) {
    return 'voice.errors.generic';
  }
  return (error.reason && byReason[error.reason]) || byCode[error.code] || 'voice.errors.generic';
}

/** Errors after which retrying the same voice connection cannot succeed. */
export function isTerminalVoiceError(error: unknown): boolean {
  if (!(error instanceof ApiError)) {
    return false;
  }
  return (
    error.status === 401 ||
    error.status === 403 ||
    error.status === 404 ||
    error.reason === 'ride_not_live' ||
    error.reason === 'ride_closed'
  );
}
