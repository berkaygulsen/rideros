-- The website's inbox: 0018_applications.

-- One row per submitted form. There is no read query here on purpose -- the
-- rows are looked at in psql by whoever rings the number, and an endpoint
-- that lists unauthenticated personal data is an endpoint somebody will one
-- day forget to put behind a token.

-- name: CreateApplication :one
INSERT INTO applications (kind, category, name, company, city, phone, email, note)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
RETURNING *;
