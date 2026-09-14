-- name: CreateRideSchedule :one
INSERT INTO ride_schedules (
    owner_id, club_id, channel_id, title, visibility,
    weekday, minute_of_day, timezone, next_start_at
)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
RETURNING *;

-- name: GetRideSchedule :one
SELECT * FROM ride_schedules
WHERE id = $1;

-- name: ListRideSchedulesForUser :many
SELECT * FROM ride_schedules
WHERE owner_id = $1
ORDER BY next_start_at ASC;

-- name: ListRideSchedulesForClub :many
SELECT * FROM ride_schedules
WHERE club_id = $1 AND active
ORDER BY next_start_at ASC;

-- name: SetRideScheduleActive :one
UPDATE ride_schedules
SET active = $2, updated_at = now()
WHERE id = $1
RETURNING *;

-- name: DeleteRideSchedule :exec
DELETE FROM ride_schedules
WHERE id = $1;

-- name: ClaimDueRideSchedules :many
-- Materialise an occurrence `lead` before it starts, so people can see and
-- join it beforehand. The UPDATE is the claim: two tickers cannot take the
-- same row, so a restart mid-run never duplicates a ride.
UPDATE ride_schedules
SET next_start_at = next_start_at + interval '7 days', updated_at = now()
WHERE id IN (
    SELECT id FROM ride_schedules
    WHERE active AND next_start_at <= now() + sqlc.arg('lead')::interval
    ORDER BY next_start_at ASC
    LIMIT $1
    FOR UPDATE SKIP LOCKED
)
RETURNING *;

-- name: SetRideScheduleNextStart :exec
-- Used to catch up after downtime: rather than stepping a week per tick, the
-- next occurrence is recomputed from now.
UPDATE ride_schedules
SET next_start_at = $2, updated_at = now()
WHERE id = $1;

-- name: SetRideScheduleLastRide :exec
UPDATE ride_schedules
SET last_ride_id = $2
WHERE id = $1;

-- name: ClaimRidesNeedingReminder :many
-- One reminder per ride: the UPDATE stamps it, so a restart cannot resend.
UPDATE rides
SET reminder_sent_at = now()
WHERE id IN (
    SELECT id FROM rides
    WHERE status = 'draft'
      AND reminder_sent_at IS NULL
      AND starts_at IS NOT NULL
      AND starts_at <= now() + sqlc.arg('lead')::interval
      AND starts_at > now()
    ORDER BY starts_at ASC
    LIMIT $1
    FOR UPDATE SKIP LOCKED
)
RETURNING *;
