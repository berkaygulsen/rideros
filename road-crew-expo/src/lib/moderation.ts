import { request, type ApiErrorReason } from './api';

/**
 * Reporting and blocking.
 *
 * Kept out of `api.ts` for the same reason `club-social.ts` is — to stop that
 * file growing without end — and following the same conventions: one thin
 * typed function per endpoint, the token first, `request` doing the fetch and
 * the error shaping.
 *
 * The two halves do different jobs. A report is a message to us: it is
 * written down, it changes nothing the reporter can see, and someone has to
 * read it. A block is a message to the app: it takes effect on the next read,
 * needs nobody's agreement, and the blocked rider is never told.
 */

/** What can be reported. The id in a report means one of these. */
export type ReportTargetKind = 'post' | 'comment';

/**
 * Why. Mirrors the constants in the API's `internal/domain` and the CHECK
 * constraint behind them, so adding one here alone would only produce
 * `report_reason` from the server.
 */
export type ReportReason = 'spam' | 'harassment' | 'hate' | 'sexual' | 'violence' | 'other';

/**
 * The list in the order a report sheet should offer it: the two people
 * actually pick first, then the rest, then the escape hatch. Map over this
 * rather than writing the options out, so a new reason reaches every sheet.
 */
export const REPORT_REASONS: readonly ReportReason[] = [
  'spam',
  'harassment',
  'hate',
  'sexual',
  'violence',
  'other',
];

/** The server caps the optional note here and refuses anything longer. */
export const MAX_REPORT_NOTE_LENGTH = 1000;

/** The filed report, echoed back so a confirmation can name what was sent. */
export type Report = {
  id: string;
  target_kind: ReportTargetKind;
  target_id: string;
  reason: ReportReason;
  /** Trimmed server-side; empty rather than null when nothing was typed. */
  note: string;
  created_at: string;
};

/** One row of the caller's own block list, enough to render and undo it. */
export type BlockedUser = {
  user_id: string;
  username: string;
  display_name: string;
  avatar_url: string | null;
  created_at: string;
};

/**
 * The reasons these endpoints add on top of the shared {@link ApiErrorReason}.
 *
 * `already_reported` is worth treating as success: the reporter's intent was
 * honoured the first time, and telling them off for tapping twice helps
 * nobody. `block_self` should never reach a user — hide the control on your
 * own content instead.
 */
export type ModerationErrorReason =
  | ApiErrorReason
  | 'already_reported'
  | 'block_self'
  | 'report_reason'
  | 'report_target'
  | 'comment_not_found';

/**
 * Files one report. Reporting the same thing twice is refused with
 * `already_reported` rather than filed again, so that a count on a piece of
 * content means "this many different riders", not "this many taps".
 *
 * Nothing about the feed changes: reporting is not blocking, and a rider who
 * wants the content gone from their own app has to do both.
 */
export function reportContent(
  token: string,
  target: { kind: ReportTargetKind; id: string },
  reason: ReportReason,
  note?: string,
): Promise<Report> {
  return request<Report>('/v1/reports', token, {
    method: 'POST',
    body: {
      target_kind: target.kind,
      target_id: target.id,
      reason,
      ...(note ? { note } : {}),
    },
  });
}

/**
 * Hides a rider's posts and comments from the caller, from the next read
 * onwards. One-directional: it changes nothing about what they see of you.
 *
 * Idempotent, so this is safe to fire on every tap. Refresh whatever feed is
 * on screen afterwards — the filtering happens server-side, so cached pages
 * still hold their content.
 */
export function blockUser(token: string, userId: string): Promise<{ status: string }> {
  return request<{ status: string }>(`/v1/users/${encodeURIComponent(userId)}/block`, token, {
    method: 'POST',
  });
}

/** Also idempotent: lifting a block that was never there is not an error. */
export function unblockUser(token: string, userId: string): Promise<{ status: string }> {
  return request<{ status: string }>(`/v1/users/${encodeURIComponent(userId)}/block`, token, {
    method: 'DELETE',
  });
}

/**
 * The caller's own list, newest first. It is the only way back: a blocked
 * rider's content is gone from the feed, so the block cannot be undone from
 * whatever prompted it — a settings screen has to offer this.
 */
export function listBlocks(token: string): Promise<{ blocks: BlockedUser[] }> {
  return request<{ blocks: BlockedUser[] }>('/v1/blocks', token);
}
