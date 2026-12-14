-- The website's inbox: 0018_applications.

-- One row per submitted form. There is no read query here on purpose -- the
-- rows are looked at in psql by whoever rings the number, and an endpoint
-- that lists unauthenticated personal data is an endpoint somebody will one
-- day forget to put behind a token.

-- name: CreateApplication :one
INSERT INTO applications (kind, category, name, company, city, phone, email, note)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
RETURNING *;

-- name: DeleteOldApplications :execrows
-- The inbox empties itself.
--
-- A row here is a name, a phone number and an e-mail belonging to somebody
-- with no account, kept only long enough to ring them back. Nobody remembers
-- to clear an inbox, so the clock does it: see domain.ApplicationRetention.
DELETE FROM applications
WHERE created_at < now() - make_interval(days => sqlc.arg('max_age_days')::int);
