-- name: AwardRespect :one
-- Writes one event, or does nothing at all if it is already there.
--
-- The ON CONFLICT is the whole idempotency story: replaying a ride summary,
-- a client retrying a request, or two riders acknowledging the same SOS in
-- the same second all land here and the second one returns no row. Callers
-- read "no row" as "already paid", which is not an error.
INSERT INTO respect_events (user_id, kind, points, source_key)
VALUES ($1, $2, $3, $4)
ON CONFLICT (user_id, kind, source_key) DO NOTHING
RETURNING *;

-- name: AddUserRespect :exec
-- The derived total, moved in the same transaction as the event above so the
-- two cannot disagree. GREATEST keeps the CHECK (respect >= 0) honest when a
-- revocation arrives for points an older build awarded differently.
UPDATE users
SET respect    = GREATEST(0, respect + sqlc.arg('delta')::int),
    updated_at = now()
WHERE id = sqlc.arg('id');

-- name: CountRespectToday :one
-- The two caps in one read: how many points of this kind the rider has taken
-- in the last rolling day, and how many in total. Rolling rather than
-- calendar so that a cap cannot be reset by waiting for midnight in whichever
-- timezone the server happens to be in.
SELECT
    COALESCE(count(*) FILTER (WHERE kind = sqlc.arg('kind')), 0)::int AS kind_count,
    COALESCE(sum(points), 0)::int                                     AS total_points
FROM respect_events
WHERE user_id = sqlc.arg('user_id')
  AND revoked_at IS NULL
  AND created_at > now() - interval '24 hours';

-- name: RevokeRespect :one
-- Takes back the points for something that turned out not to have happened.
-- The row stays: a rider who loses points is owed the reason.
UPDATE respect_events
SET revoked_at = now()
WHERE user_id = sqlc.arg('user_id')
  AND kind = sqlc.arg('kind')
  AND source_key = sqlc.arg('source_key')
  AND revoked_at IS NULL
RETURNING *;

-- name: ListRespectEvents :many
-- A rider's own ledger, newest first. Revoked rows are included on purpose:
-- "why did I lose five points" is exactly the question this answers.
SELECT * FROM respect_events
WHERE user_id = $1
ORDER BY created_at DESC
LIMIT $2;

-- name: CountRespectByKind :many
-- How many live events of each kind a rider has. The badge rules read this,
-- and so does the profile screen's breakdown.
SELECT kind, count(*)::int AS count
FROM respect_events
WHERE user_id = $1 AND revoked_at IS NULL
GROUP BY kind;

-- name: AwardBadge :one
-- Idempotent by primary key. Returns no row when they already had it, which
-- is how the caller knows whether to send the notification.
INSERT INTO badges (user_id, badge)
VALUES ($1, $2)
ON CONFLICT (user_id, badge) DO NOTHING
RETURNING *;

-- name: ListBadges :many
SELECT * FROM badges
WHERE user_id = $1
ORDER BY awarded_at ASC;

-- name: ListBadgesForUsers :many
-- Every badge held by anyone in a list, for the club member list and the
-- board: one read rather than one per rider.
SELECT * FROM badges
WHERE user_id = ANY (sqlc.arg('user_ids')::uuid[])
ORDER BY user_id, awarded_at ASC;

-- name: SetUserBoardPrefs :one
UPDATE users
SET novice       = COALESCE(sqlc.narg('novice'), novice),
    board_opt_in = COALESCE(sqlc.narg('board_opt_in'), board_opt_in),
    updated_at   = now()
WHERE id = sqlc.arg('id')
RETURNING *;

-- --- the boards -----------------------------------------------------------

-- name: ClubBoard :many
-- One month of one club, on two axes and never on a third.
--
-- The axes are kilometres and smoothness, and there is no time column here at
-- all -- not hidden, not ordered by, not returned. That is the product rule
-- and this query is where it is actually enforced.
--
-- A ride whose top speed went past the national ceiling is in none of the
-- sums. It is counted separately so the app can say "two rides are not on the
-- board" rather than silently disagreeing with the rider's own history, which
-- is the difference between a rule and a bug.
--
-- Smoothness is weighted by distance: a rider with one perfect ten-kilometre
-- ride does not outrank one with a month of good four-hundred-kilometre days.
SELECT
    u.id,
    u.username,
    u.display_name,
    u.avatar_url,
    u.respect,
    u.novice,
    COALESCE(sum(s.distance_m) FILTER (WHERE NOT s.over_limit), 0)::bigint AS distance_m,
    COALESCE(sum(s.duration_s) FILTER (WHERE NOT s.over_limit), 0)::bigint AS duration_s,
    count(s.ride_id) FILTER (WHERE NOT s.over_limit)::int                  AS rides,
    count(s.ride_id) FILTER (WHERE s.over_limit)::int                      AS excluded_rides,
    -- The two halves of the weighted average rather than the average itself:
    -- a month with nothing scored has to read as "no score", and a division
    -- that Postgres returns as NULL is a nullable column sqlc has to guess
    -- at. Go divides, and Go decides that nought scored metres means null.
    COALESCE(sum(s.safety_score::double precision * s.distance_m)
         FILTER (WHERE NOT s.over_limit AND s.safety_score IS NOT NULL), 0)::double precision AS score_weight,
    COALESCE(sum(s.distance_m)
         FILTER (WHERE NOT s.over_limit AND s.safety_score IS NOT NULL), 0)::bigint AS scored_m
FROM club_members cm
INNER JOIN users u ON u.id = cm.user_id
LEFT JOIN (
    SELECT
        rs.ride_id,
        rs.user_id,
        rs.distance_m,
        rs.duration_s,
        rs.safety_score,
        (rs.max_speed_ms IS NOT NULL AND rs.max_speed_ms > sqlc.arg('speed_ceiling')::double precision) AS over_limit
    FROM ride_sessions rs
    INNER JOIN rides r ON r.id = rs.ride_id
    WHERE r.status = 'ended'
      AND r.ended_at >= sqlc.arg('since')::timestamptz
      AND r.ended_at < sqlc.arg('until')::timestamptz
) s ON s.user_id = cm.user_id
WHERE cm.club_id = sqlc.arg('club_id') AND cm.status = 'joined'
GROUP BY u.id
ORDER BY distance_m DESC, u.username ASC;

-- name: PublicBoard :many
-- The same month, for riders who asked to be on it and nobody else.
--
-- opt-in is checked here rather than in Go because this is the read that
-- could leak: a rider who never tapped the switch must be absent from the
-- result set, not filtered out of it somewhere upstream.
SELECT
    u.id,
    u.username,
    u.display_name,
    u.avatar_url,
    u.respect,
    u.novice,
    COALESCE(sum(s.distance_m), 0)::bigint AS distance_m,
    COALESCE(sum(s.duration_s), 0)::bigint AS duration_s,
    count(s.ride_id)::int                  AS rides,
    COALESCE(sum(s.safety_score::double precision * s.distance_m)
         FILTER (WHERE s.safety_score IS NOT NULL), 0)::double precision AS score_weight,
    COALESCE(sum(s.distance_m)
         FILTER (WHERE s.safety_score IS NOT NULL), 0)::bigint AS scored_m
FROM users u
INNER JOIN ride_sessions s ON s.user_id = u.id
INNER JOIN rides r ON r.id = s.ride_id
WHERE u.board_opt_in
  AND r.status = 'ended'
  AND r.ended_at >= sqlc.arg('since')::timestamptz
  AND r.ended_at < sqlc.arg('until')::timestamptz
  -- Off the board entirely, not flagged: on a public table there is nobody
  -- who knows the rider well enough for a flag to mean anything.
  AND (s.max_speed_ms IS NULL OR s.max_speed_ms <= sqlc.arg('speed_ceiling')::double precision)
GROUP BY u.id
HAVING sum(s.distance_m) > 0
ORDER BY distance_m DESC, u.username ASC
LIMIT sqlc.arg('lim')::int;

-- name: MyBoardMonths :many
-- The default view: your own months, so the first table a rider sees is a
-- comparison with themselves. Newest month first.
SELECT
    date_trunc('month', r.ended_at)::timestamptz AS month,
    COALESCE(sum(s.distance_m), 0)::bigint       AS distance_m,
    COALESCE(sum(s.duration_s), 0)::bigint       AS duration_s,
    count(*)::int                                AS rides,
    count(*) FILTER (
        WHERE s.max_speed_ms IS NOT NULL
          AND s.max_speed_ms > sqlc.arg('speed_ceiling')::double precision
    )::int AS excluded_rides,
    COALESCE(sum(s.safety_score::double precision * s.distance_m)
         FILTER (WHERE s.safety_score IS NOT NULL), 0)::double precision AS score_weight,
    COALESCE(sum(s.distance_m)
         FILTER (WHERE s.safety_score IS NOT NULL), 0)::bigint AS scored_m
FROM ride_sessions s
INNER JOIN rides r ON r.id = s.ride_id
WHERE s.user_id = sqlc.arg('user_id')
  AND r.status = 'ended'
  AND r.ended_at IS NOT NULL
  AND r.ended_at >= sqlc.arg('since')::timestamptz
GROUP BY 1
ORDER BY 1 DESC;

-- --- what a finished ride earned ------------------------------------------

-- name: ListRideRespectRows :many
-- Everything the ride-end award pass needs, in one read: who rode, how far,
-- how smoothly, what duty they held, and whether they have marked themselves
-- new. Riders who left part-way are included -- they still rode.
SELECT
    m.user_id,
    m.role,
    m.duty,
    m.status,
    u.novice,
    COALESCE(s.distance_m, 0)::int AS distance_m,
    s.safety_score,
    s.max_speed_ms
FROM ride_members m
INNER JOIN users u ON u.id = m.user_id
LEFT JOIN ride_sessions s ON s.ride_id = m.ride_id AND s.user_id = m.user_id
WHERE m.ride_id = $1 AND m.status IN ('joined', 'left');

-- name: CountEndedRidesFor :one
-- How many finished rides this rider has ever been on. One means the ride
-- that just ended was their first, which is what "the friend you invited
-- actually rode" is made of -- and it can only ever be true once per rider,
-- for anybody, which is the anti-farming property.
SELECT count(*)::int AS count
FROM ride_sessions s
INNER JOIN rides r ON r.id = s.ride_id
WHERE s.user_id = $1 AND r.status = 'ended';

-- name: SetRideMaxSpeed :exec
-- Kept apart from SetRideTelemetry so that a build sending the older payload
-- keeps working: a missing top speed is null, and null rides stay on the
-- board rather than being treated as fast.
UPDATE ride_sessions
SET max_speed_ms = sqlc.arg('max_speed_ms')
WHERE ride_id = sqlc.arg('ride_id') AND user_id = sqlc.arg('user_id');
