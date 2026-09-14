-- name: CreateClubChannel :one
INSERT INTO club_channels (club_id, name, post_policy, position)
VALUES ($1, $2, $3, $4)
RETURNING *;

-- name: ListClubChannels :many
SELECT * FROM club_channels
WHERE club_id = $1
ORDER BY position ASC, created_at ASC;

-- name: GetClubChannel :one
SELECT * FROM club_channels
WHERE id = $1;

-- name: UpdateClubChannel :one
UPDATE club_channels
SET name        = COALESCE(sqlc.narg('name'), name),
    post_policy = COALESCE(sqlc.narg('post_policy'), post_policy),
    position    = COALESCE(sqlc.narg('position'), position)
WHERE id = sqlc.arg('id')
RETURNING *;

-- name: DeleteClubChannel :exec
DELETE FROM club_channels
WHERE id = $1;

-- name: CountClubChannels :one
SELECT count(*)::int AS count
FROM club_channels
WHERE club_id = $1;
