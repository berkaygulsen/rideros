-- name: CreateClubPost :one
INSERT INTO club_posts (channel_id, club_id, user_id, body, attachments, ride_id)
VALUES ($1, $2, $3, $4, $5, $6)
RETURNING *;

-- name: GetClubPost :one
SELECT * FROM club_posts
WHERE id = $1;

-- name: ListClubPosts :many
-- Newest first, keyset paginated: `before` is the created_at of the oldest row
-- already on screen, so inserts above never shift the page under the reader.
SELECT
    p.id,
    p.channel_id,
    p.user_id,
    p.body,
    p.attachments,
    p.ride_id,
    p.pinned_at,
    p.deleted_at,
    p.created_at,
    p.edited_at,
    u.username,
    u.display_name,
    u.avatar_url,
    r.title AS ride_title,
    r.code AS ride_code,
    r.status AS ride_status,
    r.starts_at AS ride_starts_at
FROM club_posts p
LEFT JOIN users u ON u.id = p.user_id
LEFT JOIN rides r ON r.id = p.ride_id
WHERE p.channel_id = $1
  AND (sqlc.narg('before')::timestamptz IS NULL OR p.created_at < sqlc.narg('before'))
ORDER BY p.created_at DESC
LIMIT $2;

-- name: ListPinnedClubPosts :many
SELECT
    p.id,
    p.channel_id,
    p.user_id,
    p.body,
    p.attachments,
    p.ride_id,
    p.pinned_at,
    p.deleted_at,
    p.created_at,
    p.edited_at,
    u.username,
    u.display_name,
    u.avatar_url,
    r.title AS ride_title,
    r.code AS ride_code,
    r.status AS ride_status,
    r.starts_at AS ride_starts_at
FROM club_posts p
LEFT JOIN users u ON u.id = p.user_id
LEFT JOIN rides r ON r.id = p.ride_id
WHERE p.club_id = $1 AND p.pinned_at IS NOT NULL AND p.deleted_at IS NULL
ORDER BY p.pinned_at DESC;

-- name: SetClubPostPinned :one
UPDATE club_posts
SET pinned_at = CASE WHEN sqlc.arg('pinned')::bool THEN now() ELSE NULL END
WHERE id = sqlc.arg('id') AND deleted_at IS NULL
RETURNING *;

-- name: SoftDeleteClubPost :one
UPDATE club_posts
SET deleted_at = now(), pinned_at = NULL
WHERE id = $1 AND deleted_at IS NULL
RETURNING *;

-- name: EditClubPost :one
UPDATE club_posts
SET body = $2, edited_at = now()
WHERE id = $1 AND deleted_at IS NULL
RETURNING *;

-- name: ListClubRides :many
SELECT r.* FROM rides r
WHERE r.club_id = $1
ORDER BY COALESCE(r.starts_at, r.created_at) DESC
LIMIT $2;

-- name: SetRideClub :one
UPDATE rides
SET club_id = $2
WHERE id = $1
RETURNING *;
