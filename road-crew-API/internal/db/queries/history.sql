-- name: UpsertRideSession :exec
INSERT INTO ride_sessions (ride_id, user_id, started_at, ended_at, distance_m, duration_s)
VALUES ($1, $2, $3, $4, $5, $6)
ON CONFLICT (ride_id, user_id) DO UPDATE
SET started_at = EXCLUDED.started_at,
    ended_at   = EXCLUDED.ended_at,
    -- A replay runs after the live track has been cleared, so it arrives with
    -- nothing to report. Keeping the larger value makes a second write
    -- harmless instead of resetting a real ride to zero kilometres.
    distance_m = GREATEST(ride_sessions.distance_m, EXCLUDED.distance_m),
    duration_s = GREATEST(ride_sessions.duration_s, EXCLUDED.duration_s);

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
  -- Free riders see a window; Pro passes NULL and sees everything.
  AND (sqlc.narg('since')::timestamptz IS NULL OR r.ended_at >= sqlc.narg('since'))
ORDER BY r.ended_at DESC NULLS LAST
LIMIT $2 OFFSET $3;

-- name: GetRideStats :one
-- What a rider has actually done: only rides they were on, only ended ones.
SELECT
    count(*)::int AS rides,
    COALESCE(sum(s.distance_m), 0)::bigint AS distance_m,
    COALESCE(sum(s.duration_s), 0)::bigint AS duration_s,
    COALESCE(max(s.distance_m), 0)::int AS longest_m,
    COALESCE(max(s.duration_s), 0)::int AS longest_s
FROM ride_sessions s
INNER JOIN rides r ON r.id = s.ride_id
WHERE s.user_id = $1 AND r.status = 'ended';
