-- name: CreateBike :one
INSERT INTO bikes (owner_id, name, make, model, year, plate, odometer_m, photo_url, active)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
RETURNING *;

-- name: ListBikes :many
SELECT * FROM bikes
WHERE owner_id = $1
ORDER BY active DESC, created_at ASC;

-- name: GetBike :one
SELECT * FROM bikes
WHERE id = $1;

-- name: UpdateBike :one
-- Every field is optional: COALESCE keeps the stored value when the PATCH
-- left it out. The nullable columns that a rider may want to clear -- year,
-- plate, photo -- take a separate "clear" flag, because null on the wire
-- cannot mean both "unchanged" and "remove it".
UPDATE bikes
SET name       = COALESCE(sqlc.narg('name'), name),
    make       = COALESCE(sqlc.narg('make'), make),
    model      = COALESCE(sqlc.narg('model'), model),
    year       = CASE WHEN sqlc.arg('clear_year')::bool THEN NULL
                      ELSE COALESCE(sqlc.narg('year'), year) END,
    plate      = CASE WHEN sqlc.arg('clear_plate')::bool THEN NULL
                      ELSE COALESCE(sqlc.narg('plate'), plate) END,
    photo_url  = CASE WHEN sqlc.arg('clear_photo')::bool THEN NULL
                      ELSE COALESCE(sqlc.narg('photo_url'), photo_url) END,
    odometer_m = COALESCE(sqlc.narg('odometer_m'), odometer_m),
    idle_days  = COALESCE(sqlc.narg('idle_days'), idle_days),
    updated_at = now()
WHERE id = $1
RETURNING *;

-- name: DeleteBike :exec
DELETE FROM bikes
WHERE id = $1;

-- name: ClearActiveBike :exec
UPDATE bikes SET active = false, updated_at = now()
WHERE owner_id = $1 AND active;

-- name: SetActiveBike :one
UPDATE bikes SET active = true, updated_at = now()
WHERE id = $1
RETURNING *;

-- name: SetBikeParking :one
UPDATE bikes
SET parked_lat = $2, parked_lng = $3, parked_at = now(), updated_at = now()
WHERE id = $1
RETURNING *;

-- name: ApplyRideToOdometers :exec
-- A finished ride's kilometres, onto each rider's own active bike, exactly
-- once. The CTE is the claim: a session already applied is not claimed again,
-- so a replayed End cannot double-count a ride.
--
-- A rider with no active bike is skipped rather than claimed, so adding a
-- bike tomorrow still picks up tomorrow's rides.
WITH claimed AS (
    UPDATE ride_sessions s
    SET odometer_applied = true
    WHERE s.ride_id = $1
      AND NOT s.odometer_applied
      AND s.distance_m > 0
      AND EXISTS (SELECT 1 FROM bikes b WHERE b.owner_id = s.user_id AND b.active)
    RETURNING s.user_id, s.distance_m, s.ended_at
)
UPDATE bikes b
SET odometer_m     = b.odometer_m + c.distance_m,
    last_ridden_at = GREATEST(b.last_ridden_at, COALESCE(c.ended_at, now())),
    -- It has just been ridden, so the next idle spell starts from scratch.
    idle_notified_at = NULL,
    updated_at     = now()
FROM claimed c
WHERE b.owner_id = c.user_id AND b.active;

-- name: CreateBikeReminder :one
INSERT INTO bike_reminders (
    bike_id, kind, label, interval_m, last_done_m, due_at, interval_days, last_done_at
)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
RETURNING *;

-- name: ListBikeReminders :many
SELECT * FROM bike_reminders
WHERE bike_id = $1
ORDER BY created_at ASC;

-- name: GetBikeReminder :one
-- Joined to the bike because authorisation, and the kilometres left, both
-- live on the owner's side of the relation.
SELECT sqlc.embed(r), b.owner_id, b.odometer_m
FROM bike_reminders r
INNER JOIN bikes b ON b.id = r.bike_id
WHERE r.id = $1;

-- name: UpdateBikeReminder :one
UPDATE bike_reminders
SET label         = COALESCE(sqlc.narg('label'), label),
    interval_m    = CASE WHEN sqlc.arg('clear_interval_m')::bool THEN NULL
                         ELSE COALESCE(sqlc.narg('interval_m'), interval_m) END,
    -- A kilometre axis added to a date-only reminder starts counting from
    -- today's odometer, which the caller passes: inheriting NULL would read
    -- as zero and fire the moment it was saved.
    last_done_m   = CASE WHEN sqlc.arg('clear_interval_m')::bool THEN NULL
                         ELSE COALESCE(sqlc.narg('last_done_m'), last_done_m) END,
    due_at        = CASE WHEN sqlc.arg('clear_due_at')::bool THEN NULL
                         ELSE COALESCE(sqlc.narg('due_at'), due_at) END,
    interval_days = CASE WHEN sqlc.arg('clear_interval_days')::bool THEN NULL
                         ELSE COALESCE(sqlc.narg('interval_days'), interval_days) END,
    -- Moving the goalposts is a fresh cycle: warn again when it comes due.
    notified_at   = NULL,
    updated_at    = now()
WHERE id = $1
RETURNING *;

-- name: CompleteBikeReminder :one
-- "Done": the kilometre counter restarts from today's odometer, and a
-- recurring date one rolls forward by its own interval. A one-off date
-- (this year's muayene) keeps its date until the rider sets the next.
UPDATE bike_reminders
SET last_done_m  = CASE WHEN interval_m IS NOT NULL THEN sqlc.arg('odometer_m')::bigint
                        ELSE last_done_m END,
    last_done_at = now(),
    due_at       = CASE WHEN interval_days IS NOT NULL
                        THEN now() + make_interval(days => interval_days)
                        ELSE due_at END,
    notified_at  = NULL,
    updated_at   = now()
WHERE id = $1
RETURNING *;

-- name: DeleteBikeReminder :exec
DELETE FROM bike_reminders
WHERE id = $1;

-- name: ClaimDueBikeReminders :many
-- One push per cycle: the UPDATE stamps notified_at, so a restart cannot
-- resend and two tickers cannot both take the same row.
--
-- Due means either axis has arrived, allowing for the lead the caller wants:
-- the last few hundred kilometres before a chain service, or the fortnight
-- before an inspection expires.
UPDATE bike_reminders r
SET notified_at = now()
WHERE r.id IN (
    SELECT r2.id
    FROM bike_reminders r2
    INNER JOIN bikes b ON b.id = r2.bike_id
    WHERE r2.notified_at IS NULL
      AND (
        (r2.interval_m IS NOT NULL
            AND b.odometer_m + sqlc.arg('lead_m')::bigint
                >= COALESCE(r2.last_done_m, 0) + r2.interval_m)
        OR (r2.due_at IS NOT NULL AND r2.due_at <= now() + sqlc.arg('lead')::interval)
      )
    ORDER BY r2.created_at ASC
    LIMIT $1
    FOR UPDATE SKIP LOCKED
)
RETURNING r.*, (SELECT owner_id FROM bikes WHERE id = r.bike_id) AS owner_id,
               (SELECT name FROM bikes WHERE id = r.bike_id) AS bike_name;

-- name: ClaimIdleBikes :many
-- Bikes nobody has ridden for their own idle window. Stamping the bike is
-- the claim, and a ride clears the stamp, so one idle spell warns once.
--
-- Only the active bike: a second bike deliberately stored for the winter is
-- not a rider who forgot theirs, and nothing clears its stamp anyway.
-- ponytail: if riders ask to be warned about stored bikes too, drop the
-- active filter and clear idle_notified_at on any odometer change.
UPDATE bikes b
SET idle_notified_at = now()
WHERE b.id IN (
    SELECT b2.id FROM bikes b2
    WHERE b2.active
      AND b2.idle_notified_at IS NULL
      -- A bike that has never been ridden counts from when it was added,
      -- which is what a rider who added one and left it alone expects.
      AND COALESCE(b2.last_ridden_at, b2.created_at)
          <= now() - make_interval(days => b2.idle_days)
    ORDER BY b2.created_at ASC
    LIMIT $1
    FOR UPDATE SKIP LOCKED
)
RETURNING *;

-- name: CreateBikeExpense :one
INSERT INTO bike_expenses (
    bike_id, reminder_id, title, amount_minor, currency, odometer_m, photo_url, note, occurred_at
)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8, COALESCE(sqlc.narg('occurred_at')::timestamptz, now()))
RETURNING *;

-- name: ListBikeExpenses :many
SELECT * FROM bike_expenses
WHERE bike_id = $1
ORDER BY occurred_at DESC;

-- name: GetBikeExpense :one
SELECT sqlc.embed(e), b.owner_id
FROM bike_expenses e
INNER JOIN bikes b ON b.id = e.bike_id
WHERE e.id = $1;

-- name: DeleteBikeExpense :exec
DELETE FROM bike_expenses
WHERE id = $1;

-- name: SumBikeExpensesByYear :many
-- What the logbook and the yearly summary are made of. Years with nothing
-- spent simply do not appear.
SELECT date_part('year', occurred_at)::int AS year,
       SUM(amount_minor)::bigint AS total_minor,
       count(*)::int AS entries
FROM bike_expenses
WHERE bike_id = $1
GROUP BY 1
ORDER BY 1 DESC;
