-- name: LikeClubPost :exec
-- Liking twice is the same as liking once: the client can fire on every tap.
INSERT INTO club_post_likes (post_id, user_id)
VALUES ($1, $2)
ON CONFLICT (post_id, user_id) DO NOTHING;

-- name: UnlikeClubPost :exec
DELETE FROM club_post_likes
WHERE post_id = $1 AND user_id = $2;

-- name: GetClubPostSocial :one
-- The three numbers a post card needs, for one post, in one round trip.
SELECT
    (SELECT count(*) FROM club_post_likes l WHERE l.post_id = p.id) AS like_count,
    (SELECT count(*) FROM club_post_comments c
        WHERE c.post_id = p.id AND c.deleted_at IS NULL
          AND NOT EXISTS (
              SELECT 1 FROM user_blocks b
              WHERE b.blocker_id = sqlc.arg('viewer') AND b.blocked_id = c.user_id
          )) AS comment_count,
    EXISTS (
        SELECT 1 FROM club_post_likes v
        WHERE v.post_id = p.id AND v.user_id = sqlc.arg('viewer')
    ) AS liked
FROM club_posts p
WHERE p.id = sqlc.arg('post_id');

-- name: CreateClubPostComment :one
INSERT INTO club_post_comments (post_id, user_id, body)
VALUES ($1, $2, $3)
RETURNING *;

-- name: GetClubPostComment :one
SELECT * FROM club_post_comments
WHERE id = $1;

-- name: ListClubPostComments :many
-- Oldest first, which is how a thread reads. `after` is the created_at of the
-- newest comment already on screen, so paging forward never repeats one.
-- `viewer` is whose blocks apply, the same argument the feed already takes.
SELECT
    c.id,
    c.post_id,
    c.user_id,
    c.body,
    c.created_at,
    u.username,
    u.display_name,
    u.avatar_url
FROM club_post_comments c
LEFT JOIN users u ON u.id = c.user_id
WHERE c.post_id = sqlc.arg('post_id')
  AND c.deleted_at IS NULL
  AND (sqlc.narg('after')::timestamptz IS NULL OR c.created_at > sqlc.narg('after'))
  -- A blocked author's replies are gone from the thread for the viewer who
  -- blocked them, and only for them.
  AND NOT EXISTS (
      SELECT 1 FROM user_blocks b
      WHERE b.blocker_id = sqlc.arg('viewer') AND b.blocked_id = c.user_id
  )
ORDER BY c.created_at
LIMIT sqlc.arg('limit');

-- name: SoftDeleteClubPostComment :one
UPDATE club_post_comments
SET deleted_at = now()
WHERE id = $1 AND deleted_at IS NULL
RETURNING *;
