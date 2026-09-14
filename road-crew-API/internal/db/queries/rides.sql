-- name: CreateRide :one
INSERT INTO rides (
    id, code, owner_id, title, visibility, status, starts_at, ends_at, invite_token
)
VALUES ($1, $2, $3, $4, $5, 'draft', $6, $7, $8)
RETURNING *;

-- name: GetRideByID :one
SELECT * FROM rides
WHERE id = $1;

-- name: GetRideForUpdate :one
-- Locks the ride row so membership changes (join capacity) serialize per ride.
SELECT * FROM rides
WHERE id = $1
FOR UPDATE;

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
    starts_at = CASE WHEN sqlc.arg('set_starts_at')::bool THEN sqlc.narg('starts_at')::timestamptz ELSE starts_at END,
    ends_at = CASE WHEN sqlc.arg('set_ends_at')::bool THEN sqlc.narg('ends_at')::timestamptz ELSE ends_at END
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

-- name: CancelRide :one
UPDATE rides
SET status = 'cancelled', ended_at = now()
WHERE id = $1 AND status = 'draft'
RETURNING *;

-- name: TransferRideOwner :one
UPDATE rides
SET owner_id = $2
WHERE id = $1
RETURNING *;

-- name: RotateRideInvite :one
-- Both the short code and the opaque token change, so a screenshotted QR or a
-- forwarded link stops working the moment the owner rotates.
UPDATE rides
SET code = $2, invite_token = $3
WHERE id = $1
RETURNING *;
