-- name: InsertRideEvent :one
INSERT INTO ride_events (ride_id, user_id, type, payload, lat, lng)
VALUES ($1, $2, $3, $4, $5, $6)
RETURNING *;

-- name: ListRideEvents :many
SELECT
    e.id,
    e.user_id,
    e.type,
    e.payload,
    e.lat,
    e.lng,
    e.created_at,
    u.username,
    u.display_name
FROM ride_events e
LEFT JOIN users u ON u.id = e.user_id
WHERE e.ride_id = $1
ORDER BY e.created_at ASC;
