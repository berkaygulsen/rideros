import { request, type ApiErrorReason, type ClubPost, type PostAuthor } from './api';

/**
 * Likes and comments on a club post.
 *
 * Kept out of `api.ts` only to keep that file from growing without end; the
 * conventions are the same — one thin typed function per endpoint, the token
 * first, `request` doing the fetch and the error shaping.
 */

/** One plain-text reply. No attachments and no nesting: a feed, not a forum. */
export type ClubComment = {
  id: string;
  post_id: string;
  /** Null only if the writer's account is gone. */
  author: PostAuthor | null;
  body: string;
  created_at: string;
};

/**
 * The counter block a post card renders. The like endpoints return it on its
 * own, so tapping a heart does not have to refetch the post.
 */
export type ClubPostSocial = {
  post_id: string;
  like_count: number;
  comment_count: number;
  /** Whether *you* liked it, not the author. */
  liked: boolean;
};

/**
 * A post as the feed now returns it. The server sends `like_count`,
 * `comment_count` and `liked` on every post and pinned-post payload; this is
 * `ClubPost` with those three, so a screen can patch a card in place from a
 * like response instead of re-reading the page.
 */
export type ClubPostWithSocial = ClubPost & Omit<ClubPostSocial, 'post_id'>;

/** The reasons these endpoints add on top of the shared {@link ApiErrorReason}. */
export type ClubSocialErrorReason = ApiErrorReason | 'comment_not_found' | 'comment_empty';

/** The server caps a comment here and refuses anything longer. */
export const MAX_COMMENT_LENGTH = 1000;

/**
 * Liking twice is idempotent, so this is safe to fire on every tap: a double
 * tap and a retry over a flaky connection both end at one like.
 */
export function likePost(token: string, postId: string): Promise<ClubPostSocial> {
  return request<ClubPostSocial>(`/v1/posts/${encodeURIComponent(postId)}/like`, token, {
    method: 'POST',
  });
}

/** Also idempotent: removing a like that was never there is not an error. */
export function unlikePost(token: string, postId: string): Promise<ClubPostSocial> {
  return request<ClubPostSocial>(`/v1/posts/${encodeURIComponent(postId)}/like`, token, {
    method: 'DELETE',
  });
}

/**
 * Oldest first, which is how a thread reads. `after` is the created_at of the
 * newest comment already on screen, so paging forward never repeats one.
 */
export function listComments(
  token: string,
  postId: string,
  options: { after?: string; limit?: number } = {},
): Promise<{ comments: ClubComment[] }> {
  const query = new URLSearchParams();
  if (options.after) {
    query.set('after', options.after);
  }
  if (options.limit) {
    query.set('limit', String(options.limit));
  }
  const suffix = query.toString() ? `?${query.toString()}` : '';
  return request<{ comments: ClubComment[] }>(
    `/v1/posts/${encodeURIComponent(postId)}/comments${suffix}`,
    token,
  );
}

/**
 * The body is trimmed server-side; empty is `comment_empty` and anything over
 * {@link MAX_COMMENT_LENGTH} is `invalid_field`.
 */
export function createComment(token: string, postId: string, body: string): Promise<ClubComment> {
  return request<ClubComment>(`/v1/posts/${encodeURIComponent(postId)}/comments`, token, {
    method: 'POST',
    body: { body },
  });
}

/** Your own always; anyone else's needs moderator or above. */
export function deleteComment(token: string, commentId: string): Promise<{ status: string }> {
  return request<{ status: string }>(`/v1/comments/${encodeURIComponent(commentId)}`, token, {
    method: 'DELETE',
  });
}
