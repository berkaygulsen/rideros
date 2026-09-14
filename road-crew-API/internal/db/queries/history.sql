-- name: UpsertRideSession :exec
INSERT INTO ride_sessions (ride_id, user_id, started_at, ended_at, distance_m, duration_s)
VALUES ($1, $2, $3, $4, $5, $6)
ON CONFLICT (ride_id, user_id) DO UPDATE
SET started_at = EXCLUDED.started_at,
    ended_at   = EXCLUDED.ended_at,
    distance_m = EXCLUDED.distance_m,
    duration_s = EXCLUDED.duration_s;

-- name: UpsertRideRoute :exec
INSERT INTO ride_routes (ride_id, points, distance_m)
VALUES ($1, $2, $3)
ON CONFLICT (ride_id) DO UPDATE
SET points     = EXCLUDED.points,
    distance_m = EXCLUDED.distance_m,
    created_at = now();

-- name: GetRideRoute :one
SELECT * FROM ride_routes
WHERE ride_id = $1;

-- name: ListRideSessions :many
SELECT
    s.user_id,
    s.started_at,
    s.ended_at,
    s.distance_m,
    s.duration_s,
    u.username,
    u.display_name,
    u.avatar_url
FROM ride_sessions s
INNER JOIN users u ON u.id = s.user_id
WHERE s.ride_id = $1
ORDER BY s.distance_m DESC, u.username ASC;

-- name: ListEndedRidesForUser :many
-- Riders who left part-way still rode, so their history keeps the ride.
SELECT
    sqlc.embed(r),
    s.distance_m,
    s.duration_s
FROM rides r
INNER JOIN ride_members m ON m.ride_id = r.id
LEFT JOIN ride_sessions s ON s.ride_id = r.id AND s.user_id = m.user_id
WHERE m.user_id = $1
  AND m.status IN ('joined', 'left')
  AND r.status = 'ended'
ORDER BY r.ended_at DESC NULLS LAST
LIMIT $2 OFFSET $3;
