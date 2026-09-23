-- name: AddRideMember :one
INSERT INTO ride_members (ride_id, user_id, role, status, joined_at)
VALUES ($1, $2, $3, 'joined', now())
RETURNING *;

-- name: GetRideMember :one
SELECT * FROM ride_members
WHERE ride_id = $1 AND user_id = $2;

-- name: RejoinRideMember :one
UPDATE ride_members
SET status = 'joined', role = $3, joined_at = now(), left_at = NULL
WHERE ride_id = $1 AND user_id = $2 AND status = 'left'
RETURNING *;

-- name: LeaveRideMember :one
UPDATE ride_members
SET status = 'left', left_at = now()
WHERE ride_id = $1 AND user_id = $2 AND status = 'joined'
RETURNING *;

-- name: ListRideMembers :many
SELECT
    m.ride_id,
    m.user_id,
    m.role,
    m.status,
    m.joined_at,
    m.left_at,
    m.duty,
    m.checked_in_at,
    m.checkin_lat,
    m.checkin_lng,
    u.username,
    u.display_name,
    u.avatar_url,
    -- So the group screen can say "there is a new rider with you, leave some
    -- room". Addressed at the group and never at them, and it ranks nothing.
    u.novice
FROM ride_members m
INNER JOIN users u ON u.id = m.user_id
WHERE m.ride_id = $1
ORDER BY m.joined_at ASC NULLS LAST, u.username ASC;

-- name: ListJoinedMembers :many
SELECT * FROM ride_members
WHERE ride_id = $1 AND status = 'joined';

-- name: CountJoinedMembers :one
SELECT count(*)::int AS count
FROM ride_members
WHERE ride_id = $1 AND status = 'joined';

-- name: SetMemberRole :one
UPDATE ride_members
SET role = $3
WHERE ride_id = $1 AND user_id = $2 AND status = 'joined'
RETURNING *;

-- name: ClearLeaderRole :exec
UPDATE ride_members
SET role = 'rider'
WHERE ride_id = $1 AND role = 'leader' AND status = 'joined';

-- name: KickRideMember :one
UPDATE ride_members
SET status = 'kicked', left_at = now()
WHERE ride_id = $1 AND user_id = $2 AND status = 'joined'
RETURNING *;
