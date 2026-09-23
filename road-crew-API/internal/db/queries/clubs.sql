-- name: CreateClub :one
INSERT INTO clubs (id, code, name, description, visibility, invite_token, created_by)
VALUES ($1, $2, $3, $4, $5, $6, $7)
RETURNING *;

-- name: GetClubByID :one
SELECT * FROM clubs
WHERE id = $1;

-- name: GetClubForUpdate :one
-- Locks the club row so concurrent joins and role changes serialise per club.
SELECT * FROM clubs
WHERE id = $1
FOR UPDATE;

-- name: GetClubByCode :one
SELECT * FROM clubs
WHERE code = $1;

-- name: UpdateClub :one
UPDATE clubs
SET name        = COALESCE(sqlc.narg('name'), name),
    description = COALESCE(sqlc.narg('description'), description),
    visibility  = COALESCE(sqlc.narg('visibility'), visibility),
    avatar_url  = CASE WHEN sqlc.arg('set_avatar')::bool THEN sqlc.narg('avatar_url')::text ELSE avatar_url END,
    updated_at  = now()
WHERE id = sqlc.arg('id')
RETURNING *;

-- name: RotateClubInvite :one
UPDATE clubs
SET code = $2, invite_token = $3, updated_at = now()
WHERE id = $1
RETURNING *;

-- name: DeleteClub :exec
DELETE FROM clubs
WHERE id = $1;

-- name: ListClubsForUser :many
SELECT sqlc.embed(c), m.role
FROM clubs c
INNER JOIN club_members m ON m.club_id = c.id
WHERE m.user_id = $1 AND m.status = 'joined'
ORDER BY c.name ASC;

-- name: CountClubMembers :one
SELECT count(*)::int AS count
FROM club_members
WHERE club_id = $1 AND status = 'joined';

-- name: CountClubOwners :one
SELECT count(*)::int AS count
FROM club_members
WHERE club_id = $1 AND status = 'joined' AND role = 'owner';

-- name: ClubHasEntitledOwner :one
-- A club runs while at least one of its owners is on Pro. Any owner counts, so
-- a group whose founder lapses can hand the club to someone who has not.
--
-- Either route to Pro counts, and it has to: a club that spent its own till
-- on its president would otherwise pause the moment the store subscription
-- lapsed, which is precisely the club the till exists for. This is
-- domain.IsPro in SQL; the two must not drift.
SELECT EXISTS (
    SELECT 1
    FROM club_members m
    INNER JOIN users u ON u.id = m.user_id
    WHERE m.club_id = $1
      AND m.status = 'joined'
      AND m.role = 'owner'
      AND (
          (u.plan = 'pro' AND (u.plan_expires_at IS NULL OR u.plan_expires_at > now()))
          OR u.pro_grant_until > now()
      )
)::bool AS active;

-- name: AddClubMember :one
INSERT INTO club_members (club_id, user_id, role, status, joined_at)
VALUES ($1, $2, $3, 'joined', now())
RETURNING *;

-- name: RejoinClubMember :one
UPDATE club_members
SET status = 'joined', role = 'member', joined_at = now(), left_at = NULL
WHERE club_id = $1 AND user_id = $2 AND status = 'left'
RETURNING *;

-- name: GetClubMember :one
SELECT * FROM club_members
WHERE club_id = $1 AND user_id = $2;

-- name: LeaveClubMember :one
UPDATE club_members
SET status = 'left', left_at = now()
WHERE club_id = $1 AND user_id = $2 AND status = 'joined'
RETURNING *;

-- name: BanClubMember :one
UPDATE club_members
SET status = 'banned', left_at = now()
WHERE club_id = $1 AND user_id = $2 AND status = 'joined'
RETURNING *;

-- name: SetClubMemberRole :one
UPDATE club_members
SET role = $3
WHERE club_id = $1 AND user_id = $2 AND status = 'joined'
RETURNING *;

-- name: ListClubMembers :many
-- Blocked members stay on the roster and are flagged instead of hidden: the
-- list is who is in the club, and a club whose member list quietly disagrees
-- with its member count is worse than one that says "you blocked this rider".
SELECT
    m.user_id,
    m.role,
    m.status,
    m.joined_at,
    u.username,
    u.display_name,
    u.avatar_url,
    -- Respect and badges ride along with the roster, because the club member
    -- list is the one screen where "this person went to somebody's SOS" is
    -- worth knowing before you ever ride with them. One query rather than a
    -- second round trip per member.
    u.respect,
    u.novice,
    COALESCE(ARRAY(
        SELECT b.badge FROM badges b WHERE b.user_id = m.user_id ORDER BY b.awarded_at
    ), '{}')::text[] AS badges,
    EXISTS (
        SELECT 1 FROM user_blocks b
        WHERE b.blocker_id = sqlc.arg('viewer') AND b.blocked_id = m.user_id
    ) AS blocked
FROM club_members m
INNER JOIN users u ON u.id = m.user_id
WHERE m.club_id = sqlc.arg('club_id') AND m.status = 'joined'
ORDER BY
    CASE m.role WHEN 'owner' THEN 0 WHEN 'moderator' THEN 1 ELSE 2 END,
    u.username ASC;

-- name: ListClubPushTokens :many
SELECT DISTINCT p.token, u.locale
FROM push_tokens p
INNER JOIN club_members m ON m.user_id = p.user_id
INNER JOIN users u ON u.id = p.user_id
WHERE m.club_id = $1
  AND m.status = 'joined'
  AND p.user_id <> $2;
