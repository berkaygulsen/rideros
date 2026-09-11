-- name: CreateRide :one
INSERT INTO rides (
    id, code, owner_id, title, visibility, status, starts_at, ends_at, invite_token
)
VALUES ($1, $2, $3, $4, $5, 'draft', $6, $7, $8)
RETURNING *;

-- name: GetRideByID :one
SELECT * FROM rides
WHERE id = $1;

-- name: GetRideByCode :one
SELECT * FROM rides
WHERE code = $1;

-- name: ListRidesForUser :many
SELECT r.* FROM rides r
INNER JOIN ride_members m ON m.ride_id = r.id
WHERE m.user_id = sqlc.arg('user_id')
  AND m.status = 'joined'
  AND (sqlc.narg('status')::text IS NULL OR r.status = sqlc.narg('status'))
ORDER BY r.created_at DESC;

-- name: UpdateRide :one
UPDATE rides
SET
    title = COALESCE(sqlc.narg('title'), title),
    visibility = COALESCE(sqlc.narg('visibility'), visibility),
    starts_at = COALESCE(sqlc.narg('starts_at'), starts_at),
    ends_at = COALESCE(sqlc.narg('ends_at'), ends_at)
WHERE id = sqlc.arg('id')
RETURNING *;

-- name: StartRide :one
UPDATE rides
SET status = 'live', started_at = now()
WHERE id = $1 AND status = 'draft'
RETURNING *;

-- name: EndRide :one
UPDATE rides
SET status = 'ended', ended_at = now()
WHERE id = $1 AND status = 'live'
RETURNING *;
