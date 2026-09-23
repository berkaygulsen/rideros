-- Segments and what riders did on them.
--
-- There is no elapsed time in this file: not selected, not ordered by, not
-- stored. See the head of 0016_segments for why that is structural rather
-- than a convention.

-- name: CreateSegment :one
INSERT INTO segments (
    creator_id, club_id, name, visibility, points, length_m,
    min_lat, max_lat, min_lng, max_lng
)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
RETURNING *;

-- name: GetSegment :one
SELECT * FROM segments
WHERE id = $1;

-- name: DeleteSegment :execrows
-- Creator only, enforced here so a race cannot delete somebody else's road.
DELETE FROM segments
WHERE id = sqlc.arg('id') AND creator_id = sqlc.arg('creator_id');

-- name: CountSegmentsForCreator :one
SELECT count(*)::int AS count FROM segments
WHERE creator_id = $1;

-- name: ListSegmentsForUser :many
-- What this rider is allowed to see: their own, their clubs', and the public
-- ones. Newest first, with how many passes each has so the list can say
-- whether a segment is alive or was made once and forgotten.
SELECT
    sqlc.embed(s),
    (SELECT count(*) FROM segment_passes p WHERE p.segment_id = s.id)::int AS passes,
    (SELECT count(*) FROM segment_passes p
      WHERE p.segment_id = s.id AND p.user_id = sqlc.arg('user_id'))::int AS my_passes
FROM segments s
WHERE s.creator_id = sqlc.arg('user_id')
   OR s.visibility = 'public'
   OR (s.visibility = 'club' AND s.club_id IN (
        SELECT club_id FROM club_members
        WHERE user_id = sqlc.arg('user_id') AND status = 'joined'))
ORDER BY s.created_at DESC
LIMIT sqlc.arg('lim')::int;

-- name: ListSegmentsInBox :many
-- The pre-filter for a finished ride: every segment whose box overlaps the
-- ride's own, that anybody on that ride could be riding.
--
-- Visibility is narrowed again per rider in Go, because a ride carries
-- several riders and a private segment belongs to exactly one of them. This
-- clause is the cheap cut; the exact one cannot be expressed per row here.
SELECT * FROM segments
WHERE min_lat <= sqlc.arg('max_lat')::float8
  AND max_lat >= sqlc.arg('min_lat')::float8
  AND min_lng <= sqlc.arg('max_lng')::float8
  AND max_lng >= sqlc.arg('min_lng')::float8
  AND (visibility = 'public'
       OR creator_id = ANY (sqlc.arg('rider_ids')::uuid[])
       OR club_id = ANY (sqlc.arg('club_ids')::uuid[]))
ORDER BY created_at DESC
LIMIT sqlc.arg('lim')::int;

-- name: ListClubIDsForUsers :many
-- Which clubs the riders on one ride belong to, in one read.
SELECT user_id, club_id FROM club_members
WHERE user_id = ANY (sqlc.arg('user_ids')::uuid[]) AND status = 'joined';

-- name: RecordSegmentPass :one
-- One rider through one segment on one ride. The ON CONFLICT is the same
-- idempotency as respect_events: re-running the ride-end pass changes
-- nothing and returns no row.
INSERT INTO segment_passes (
    segment_id, user_id, ride_id, reverse, entered_at,
    smoothness, harsh_events, max_speed_ms, had_gap
)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
ON CONFLICT (segment_id, user_id, ride_id, reverse) DO NOTHING
RETURNING *;

-- name: ListRideSegmentPasses :many
-- What one rider went through on one ride, for the ride summary.
SELECT sqlc.embed(p), s.name, s.length_m, s.visibility
FROM segment_passes p
INNER JOIN segments s ON s.id = p.segment_id
WHERE p.ride_id = sqlc.arg('ride_id') AND p.user_id = sqlc.arg('user_id')
ORDER BY p.entered_at ASC;

-- name: ListMySegmentPasses :many
-- The default board: the rider against themselves, newest first.
SELECT * FROM segment_passes
WHERE segment_id = sqlc.arg('segment_id')
  AND user_id = sqlc.arg('user_id')
  AND reverse = sqlc.arg('reverse')
ORDER BY entered_at DESC
LIMIT sqlc.arg('lim')::int;

-- name: SegmentPersonalBest :one
-- The rider's best scored pass on this segment, in this direction, ignoring
-- one row -- the one that has just been written, so the caller can ask "was
-- this better than everything before it". Minus one means there was no
-- earlier scored pass at all, which is not the same as a pass that scored
-- nought -- the first is a first time, the second is a bad day.
SELECT COALESCE(max(smoothness), -1)::int AS best
FROM segment_passes
WHERE segment_id = sqlc.arg('segment_id')
  AND user_id = sqlc.arg('user_id')
  AND reverse = sqlc.arg('reverse')
  AND id <> sqlc.arg('except_id')
  AND smoothness IS NOT NULL
  AND (max_speed_ms IS NULL OR max_speed_ms <= sqlc.arg('speed_ceiling')::float8);

-- name: SegmentClubBoard :many
-- One club on one segment in one direction, ranked on smoothness.
--
-- No time column exists to rank on, and that is enforced by the schema
-- rather than by this query being careful. Passes that went past the
-- national ceiling are in none of the figures and are counted separately, so
-- the app can say "two passes are not on this board" instead of quietly
-- disagreeing with the rider's own history.
SELECT
    u.id,
    u.username,
    u.display_name,
    u.avatar_url,
    u.novice,
    -- Minus one when this rider has no scored pass on the board, which
    -- Go turns back into "no score". Not nought: nought is a bad day.
    COALESCE(max(p.smoothness) FILTER (WHERE NOT p.over_limit), -1)::int AS best,
    count(*) FILTER (WHERE NOT p.over_limit)::int          AS passes,
    count(*) FILTER (WHERE p.over_limit)::int              AS excluded_passes
FROM club_members cm
INNER JOIN users u ON u.id = cm.user_id
INNER JOIN (
    SELECT
        sp.user_id,
        sp.smoothness,
        sp.entered_at,
        (sp.max_speed_ms IS NOT NULL
         AND sp.max_speed_ms > sqlc.arg('speed_ceiling')::float8) AS over_limit
    FROM segment_passes sp
    WHERE sp.segment_id = sqlc.arg('segment_id') AND sp.reverse = sqlc.arg('reverse')
) p ON p.user_id = cm.user_id
WHERE cm.club_id = sqlc.arg('club_id') AND cm.status = 'joined'
GROUP BY u.id
ORDER BY best DESC NULLS LAST, u.username ASC
LIMIT sqlc.arg('lim')::int;

-- name: SegmentPublicBoard :many
-- The opt-in one. Riders who never tapped the switch are absent from the
-- result set rather than filtered out of it upstream -- this is the read that
-- could leak, so the consent is checked here.
SELECT
    u.id,
    u.username,
    u.display_name,
    u.avatar_url,
    u.novice,
    COALESCE(max(p.smoothness), -1)::int AS best,
    count(*)::int          AS passes
FROM users u
INNER JOIN segment_passes p ON p.user_id = u.id
WHERE u.board_opt_in
  AND p.segment_id = sqlc.arg('segment_id')
  AND p.reverse = sqlc.arg('reverse')
  AND p.smoothness IS NOT NULL
  AND (p.max_speed_ms IS NULL OR p.max_speed_ms <= sqlc.arg('speed_ceiling')::float8)
GROUP BY u.id
ORDER BY best DESC, u.username ASC
LIMIT sqlc.arg('lim')::int;

-- name: SegmentClubLeader :one
-- Whoever is top of a club's segment board, ignoring one rider.
--
-- Read straight after a pass is written, with the rider who just passed
-- excluded: if their new score beats this one, this is the rider who has
-- just lost the top spot and is the only person told about it.
SELECT p.user_id, COALESCE(max(p.smoothness), -1)::int AS best
FROM segment_passes p
INNER JOIN club_members cm
    ON cm.user_id = p.user_id
   AND cm.club_id = sqlc.arg('club_id')
   AND cm.status = 'joined'
WHERE p.segment_id = sqlc.arg('segment_id')
  AND p.reverse = sqlc.arg('reverse')
  AND p.user_id <> sqlc.arg('except_user')
  AND p.smoothness IS NOT NULL
  AND (p.max_speed_ms IS NULL OR p.max_speed_ms <= sqlc.arg('speed_ceiling')::float8)
GROUP BY p.user_id
ORDER BY best DESC
LIMIT 1;
