-- name: CreateHazard :one
-- The expiry is worked out here rather than in Go so that one clock decides
-- both when a pin dies and when a confirmation renews it. Two clocks a
-- second apart would make the first confirmation of a fresh pin shorten it.
INSERT INTO hazards (reporter_id, kind, lat, lng, heading, permanent, expires_at)
VALUES ($1, $2, $3, $4, $5, sqlc.arg('permanent')::bool,
        CASE WHEN sqlc.arg('permanent')::bool THEN NULL
             ELSE now() + make_interval(secs => sqlc.arg('life_s')::int) END)
RETURNING *;

-- name: GetHazard :one
SELECT * FROM hazards
WHERE id = $1;

-- name: DeleteHazard :exec
DELETE FROM hazards
WHERE id = $1;

-- name: ListHazardsInBox :many
-- Everything still worth believing inside a bounding box.
--
-- Three things disqualify a pin: it has run out of time, enough riders have
-- said it is gone, or -- on a permanent one -- rather more riders have. The
-- two thresholds are passed in rather than written here so domain owns them;
-- the client shows the same arithmetic on the pin it is about to drop.
--
-- ponytail: a box, not a circle. The corners reach about 40% further than the
-- radius asks for, which costs a handful of extra rows the caller filters by
-- true distance anyway. A circle here means PostGIS.
SELECT * FROM hazards
WHERE lat BETWEEN sqlc.arg('min_lat')::float8 AND sqlc.arg('max_lat')::float8
  AND lng BETWEEN sqlc.arg('min_lng')::float8 AND sqlc.arg('max_lng')::float8
  AND (permanent OR expires_at > now())
  AND denials < CASE WHEN permanent
                     THEN sqlc.arg('permanent_deny_limit')::int
                     ELSE sqlc.arg('deny_limit')::int END
ORDER BY permanent DESC, created_at DESC
LIMIT $1;

-- name: FindNearbyHazard :one
-- The same hazard, already on the map.
--
-- Two riders in the same group hitting the same gravel produce two reports a
-- hundred metres apart, and a map with two pins on one patch of gravel is a
-- map nobody trusts. A report that lands on top of an existing one of the
-- same kind, pointing the same way, is a confirmation instead of a new pin.
--
-- The box is squared off the way ListHazardsInBox is; the caller measures the
-- real distance on the handful of rows this returns.
SELECT * FROM hazards
WHERE kind = $1
  AND lat BETWEEN sqlc.arg('min_lat')::float8 AND sqlc.arg('max_lat')::float8
  AND lng BETWEEN sqlc.arg('min_lng')::float8 AND sqlc.arg('max_lng')::float8
  AND (permanent OR expires_at > now())
ORDER BY permanent DESC, created_at DESC
LIMIT 1;

-- name: RecordHazardVote :execrows
-- Returns 1 when this rider had not voted on this hazard before, 0 when they
-- had. Only a first vote moves the counters, which is what stops one rider
-- burying a pin by tapping "gone" five times.
INSERT INTO hazard_votes (hazard_id, user_id, still_there)
VALUES ($1, $2, $3)
ON CONFLICT (hazard_id, user_id) DO NOTHING;

-- name: ConfirmHazard :one
-- "Still there" buys the hazard its own full lifetime again, counted from
-- now -- but never shortens one that had longer left, so a confirmation can
-- only ever help. A permanent hazard has no clock to wind; the vote count is
-- the only thing that moves.
UPDATE hazards
SET confirms   = confirms + 1,
    expires_at = CASE WHEN permanent THEN NULL
                      ELSE GREATEST(expires_at, now() + make_interval(secs => sqlc.arg('life_s')::int))
                 END,
    updated_at = now()
WHERE id = $1
RETURNING *;

-- name: DenyHazard :one
UPDATE hazards
SET denials    = denials + 1,
    updated_at = now()
WHERE id = $1
RETURNING *;

-- name: DeleteExpiredHazards :execrows
-- Housekeeping, not correctness: every read already filters on the clock, so
-- a row left here is invisible, only wasteful. Run rarely.
DELETE FROM hazards
WHERE NOT permanent
  AND expires_at < now() - make_interval(days => sqlc.arg('grace_days')::int);

-- name: SetBikeFuel :one
-- The tank, what it drinks, and -- when the rider has just filled it -- the
-- odometer to count the next tank from.
UPDATE bikes
SET tank_l              = CASE WHEN sqlc.arg('clear_tank')::bool THEN NULL
                               ELSE COALESCE(sqlc.narg('tank_l'), tank_l) END,
    consumption_l_100km = CASE WHEN sqlc.arg('clear_consumption')::bool THEN NULL
                               ELSE COALESCE(sqlc.narg('consumption_l_100km'), consumption_l_100km) END,
    filled_at_m         = CASE WHEN sqlc.arg('fill')::bool THEN odometer_m
                               ELSE filled_at_m END,
    updated_at          = now()
WHERE id = $1
RETURNING *;
