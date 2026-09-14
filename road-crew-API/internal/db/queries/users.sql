-- name: GetUser :one
SELECT * FROM users
WHERE id = $1;

-- name: CreateUser :one
INSERT INTO users (id, username, display_name, avatar_url, locale, unit_system)
VALUES ($1, $2, $3, $4, $5, $6)
RETURNING *;

-- name: UpdateUser :one
UPDATE users
SET
    username = COALESCE(sqlc.narg('username'), username),
    display_name = COALESCE(sqlc.narg('display_name'), display_name),
    avatar_url = CASE WHEN sqlc.arg('set_avatar_url')::bool THEN sqlc.narg('avatar_url')::text ELSE avatar_url END,
    locale = COALESCE(sqlc.narg('locale'), locale),
    unit_system = COALESCE(sqlc.narg('unit_system'), unit_system),
    updated_at = now()
WHERE id = sqlc.arg('id')
RETURNING *;

-- name: SetUserPlan :one
-- Written by the billing webhook, and by hand to put the field-test group on Pro.
UPDATE users
SET plan = $2,
    plan_expires_at = sqlc.narg('plan_expires_at')::timestamptz,
    updated_at = now()
WHERE id = $1
RETURNING *;

-- name: ListLiveRidesOwnedBy :many
SELECT id FROM rides
WHERE owner_id = $1 AND status = 'live';

-- name: DeleteRidesOwnedBy :exec
-- Cascades to that ride's members, routes, sessions and events.
DELETE FROM rides WHERE owner_id = $1;

-- name: DeleteMembershipsOfUser :exec
DELETE FROM ride_members WHERE user_id = $1;

-- name: DeleteSessionsOfUser :exec
DELETE FROM ride_sessions WHERE user_id = $1;

-- name: DetachEventsOfUser :exec
-- Keeps the ride's history (SOS, join/leave) without pointing at a deleted user.
UPDATE ride_events SET user_id = NULL WHERE user_id = $1;

-- name: DeleteUser :exec
DELETE FROM users WHERE id = $1;
