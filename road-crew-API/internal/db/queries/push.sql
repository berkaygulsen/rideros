-- name: UpsertPushToken :exec
INSERT INTO push_tokens (token, user_id, platform)
VALUES ($1, $2, $3)
ON CONFLICT (token) DO UPDATE
SET user_id    = EXCLUDED.user_id,
    platform   = EXCLUDED.platform,
    updated_at = now();

-- name: DeletePushToken :exec
DELETE FROM push_tokens
WHERE token = $1 AND user_id = $2;

-- name: ListRidePushTokens :many
-- Everyone still in the ride except the rider who triggered the notification.
-- The locale comes along so the text can be written in the reader's language.
SELECT DISTINCT p.token, u.locale
FROM push_tokens p
INNER JOIN ride_members m ON m.user_id = p.user_id
INNER JOIN users u ON u.id = p.user_id
WHERE m.ride_id = $1
  AND m.status = 'joined'
  AND p.user_id <> $2;

-- name: DeletePushTokens :exec
DELETE FROM push_tokens
WHERE token = ANY($1::text[]);
