import { ApiError, type ApiErrorReason } from "./api";

const byReason: Partial<Record<ApiErrorReason, string>> = {
  missing_token: "voice.errors.unauthorized",
  invalid_token: "voice.errors.unauthorized",
  not_member: "voice.errors.notMember",
  membership_not_found: "voice.errors.notMember",
  owner_only: "voice.errors.ownerOnly",
  kicked: "voice.errors.kicked",
  invite_required: "voice.errors.inviteRequired",
  ride_not_found: "voice.errors.notFound",
  ride_full: "voice.errors.full",
  ride_closed: "voice.errors.closed",
  ride_not_live: "voice.errors.notLive",
  ride_cannot_start: "voice.errors.cannotStart",
  sos_throttled: "voice.errors.sosThrottled",
  club_not_found: "club.errors.notFound",
  not_club_member: "club.errors.notMember",
  club_role_required: "club.errors.roleRequired",
  banned: "club.errors.banned",
  club_full: "club.errors.full",
  last_owner: "club.errors.lastOwner",
  last_channel: "club.errors.lastChannel",
  channel_not_found: "club.errors.notFound",
  post_not_found: "club.errors.postNotFound",
  post_empty: "club.errors.postEmpty",
  attachment_too_large: "club.errors.photoTooLarge",
  attachment_type: "club.errors.photoType",
  media_unavailable: "club.errors.photosOff",
  club_paused: "club.errors.paused",
  pro_required: "paywall.errors.proRequired",
  ride_full_free: "paywall.errors.rideFullFree",
  history_too_old: "paywall.errors.historyTooOld",
  schedule_not_found: "paywall.errors.scheduleNotFound",
  database_unavailable: "errors.serverBusy",
  redis_unavailable: "errors.serverBusy",
};

const byCode: Record<string, string> = {
  unauthorized: "voice.errors.unauthorized",
  forbidden: "voice.errors.notMember",
  conflict: "voice.errors.conflict",
  not_found: "voice.errors.notFound",
  not_ready: "errors.serverBusy",
};

/**
 * Every screen in the app funnels its failures through here, so the buckets
 * that anything can fall into — a network error, an unrecognised code — must
 * read sensibly on a club page or a schedule form, not only under the voice
 * dock. Only the ride-specific reasons keep ride-specific wording.
 */
export function rideErrorKey(error: unknown): string {
  if (error instanceof TypeError) {
    return "errors.network";
  }
  if (!(error instanceof ApiError)) {
    return "errors.generic";
  }
  return (
    (error.reason && byReason[error.reason]) ||
    byCode[error.code] ||
    "errors.generic"
  );
}

/** True when the way past this error is an upgrade, not a retry. */
export function isProError(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    (error.reason === "pro_required" ||
      error.reason === "ride_full_free" ||
      error.reason === "history_too_old")
  );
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
    error.reason === "ride_not_live" ||
    error.reason === "ride_closed"
  );
}
