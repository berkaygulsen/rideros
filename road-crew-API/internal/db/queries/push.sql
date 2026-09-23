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

-- name: ListRideMemberIDs :many
-- Everyone still in the ride except whoever triggered the notification. Unlike
-- ListRidePushTokens this includes riders with no push token: they still get
-- the notification in the app.
SELECT m.user_id
FROM ride_members m
WHERE m.ride_id = $1
  AND m.status = 'joined'
  AND m.user_id <> $2;

-- name: ListClubMemberIDs :many
SELECT m.user_id
FROM club_members m
WHERE m.club_id = $1
  AND m.status = 'joined'
  AND m.user_id <> $2;

-- name: InsertNotifications :exec
-- One row per recipient, written in a single statement.
INSERT INTO notifications (user_id, kind, subject, ride_id, club_id, bike_id, segment_id)
SELECT unnest(@user_ids::uuid[]), @kind, @subject, @ride_id, @club_id, @bike_id, @segment_id;

-- name: ListNotifications :many
SELECT *
FROM notifications
WHERE user_id = @user_id
  AND (sqlc.narg('before')::timestamptz IS NULL OR created_at < sqlc.narg('before'))
ORDER BY created_at DESC
LIMIT @page_limit;

-- name: CountUnreadNotifications :one
SELECT count(*) FROM notifications WHERE user_id = $1 AND read_at IS NULL;

-- name: MarkNotificationsRead :exec
UPDATE notifications SET read_at = now()
WHERE user_id = $1 AND read_at IS NULL;

-- name: ListUserPushTokens :many
-- One rider's devices. Used by the notifications that are about their own
-- things -- a service falling due, a bike left standing -- rather than about
-- something a group did.
SELECT p.token, u.locale
FROM push_tokens p
INNER JOIN users u ON u.id = p.user_id
WHERE p.user_id = $1;
