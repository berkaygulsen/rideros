-- name: GetUser :one
SELECT * FROM users
WHERE id = $1;

-- name: CreateUser :one
INSERT INTO users (id, username, display_name, avatar_url, locale, unit_system)
VALUES ($1, $2, $3, $4, $5, $6)
RETURNING *;

-- name: UpdateUser :one
UPDATE users
SET
    username = COALESCE(sqlc.narg('username'), username),
    display_name = COALESCE(sqlc.narg('display_name'), display_name),
    avatar_url = COALESCE(sqlc.narg('avatar_url'), avatar_url),
    locale = COALESCE(sqlc.narg('locale'), locale),
    unit_system = COALESCE(sqlc.narg('unit_system'), unit_system),
    updated_at = now()
WHERE id = sqlc.arg('id')
RETURNING *;

-- name: UsernameTaken :one
SELECT EXISTS(
    SELECT 1 FROM users
    WHERE username = sqlc.arg('username') AND id <> sqlc.arg('id')
);
