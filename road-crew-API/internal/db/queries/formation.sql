-- name: SetMemberDuty :one
UPDATE ride_members
SET duty = sqlc.narg('duty')
WHERE ride_id = sqlc.arg('ride_id')
  AND user_id = sqlc.arg('user_id')
  AND status = 'joined'
RETURNING *;

-- name: ClearRideDuty :exec
-- A duty has one holder; handing it to someone else takes it off whoever had
-- it, in the same transaction, so the unique index is never the thing that
-- refuses a reassignment.
UPDATE ride_members
SET duty = NULL
WHERE ride_id = $1 AND duty = $2;

-- name: CheckInRideMember :one
UPDATE ride_members
SET checked_in_at = now(),
    checkin_lat = sqlc.narg('lat'),
    checkin_lng = sqlc.narg('lng')
WHERE ride_id = sqlc.arg('ride_id')
  AND user_id = sqlc.arg('user_id')
  AND status = 'joined'
RETURNING *;

-- name: CreateCornerMark :one
INSERT INTO corner_marks (ride_id, marker_id, lat, lng)
VALUES ($1, $2, $3, $4)
RETURNING *;

-- name: GetOpenCornerMarkFor :one
SELECT * FROM corner_marks
WHERE ride_id = $1 AND marker_id = $2 AND released_at IS NULL;

-- name: GetCornerMark :one
SELECT * FROM corner_marks
WHERE id = $1;

-- name: GetCornerMarkForUpdate :one
-- Locked so two riders passing at the same moment cannot both decide they
-- were the last one and release the mark twice.
SELECT * FROM corner_marks
WHERE id = $1
FOR UPDATE;

-- name: ListOpenCornerMarks :many
SELECT * FROM corner_marks
WHERE ride_id = $1 AND released_at IS NULL
ORDER BY created_at ASC;

-- name: AddCornerMarkPass :exec
INSERT INTO corner_mark_passes (mark_id, user_id)
VALUES ($1, $2)
ON CONFLICT (mark_id, user_id) DO NOTHING;

-- name: ListCornerMarkPassers :many
SELECT user_id FROM corner_mark_passes
WHERE mark_id = $1
ORDER BY at ASC;

-- name: ReleaseCornerMark :one
UPDATE corner_marks
SET released_at = now(), released_by = $2
WHERE id = $1 AND released_at IS NULL
RETURNING *;
