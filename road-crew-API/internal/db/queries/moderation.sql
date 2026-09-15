-- name: CreateReport :one
-- A plain insert: the unique constraint is what refuses a second report of
-- the same thing by the same rider, and the service turns that violation into
-- `already_reported` rather than losing it silently.
INSERT INTO reports (reporter_id, target_kind, target_id, reason, note)
VALUES ($1, $2, $3, $4, $5)
RETURNING *;

-- name: BlockUser :exec
-- Blocking twice is the same as blocking once: a block is a state, not a
-- statement, so the client can fire on every tap.
INSERT INTO user_blocks (blocker_id, blocked_id)
VALUES ($1, $2)
ON CONFLICT (blocker_id, blocked_id) DO NOTHING;

-- name: UnblockUser :exec
-- Removing a block that was never there is a no-op, not a 404.
DELETE FROM user_blocks
WHERE blocker_id = $1 AND blocked_id = $2;

-- name: ListUserBlocks :many
-- The caller's own list, newest first, so a settings screen can undo one.
SELECT
    b.blocked_id,
    b.created_at,
    u.username,
    u.display_name,
    u.avatar_url
FROM user_blocks b
INNER JOIN users u ON u.id = b.blocked_id
WHERE b.blocker_id = $1
ORDER BY b.created_at DESC;
