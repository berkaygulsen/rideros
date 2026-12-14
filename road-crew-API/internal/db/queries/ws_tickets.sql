-- The socket handshake credential: 0019_ws_tickets.

-- name: CreateWSTicket :one
-- Minted by an ordinary authenticated request, so the only thing that ever
-- travels in a URL is the short-lived token this row is the hash of.
INSERT INTO ws_tickets (token_hash, user_id, scope, resource_id, expires_at)
VALUES ($1, $2, $3, $4, now() + make_interval(secs => sqlc.arg('ttl_s')::int))
RETURNING expires_at;

-- name: RedeemWSTicket :one
-- The whole design, in one statement. Reading the row and destroying it is
-- the same write, so a ticket is single-use by construction rather than by a
-- flag somebody has to remember to set: two sockets racing on the same token
-- cannot both win, and a replay out of an access log finds nothing at all.
--
-- An expired row is not returned and is left where it is; the daily sweep
-- takes it. Returning the scope rather than checking it here is deliberate --
-- the caller knows which room it is about to open and compares, so a ticket
-- for another ride is burnt and refused rather than quietly accepted.
DELETE FROM ws_tickets
WHERE token_hash = $1 AND expires_at > now()
RETURNING user_id, scope, resource_id;

-- name: DeleteExpiredWSTickets :execrows
-- Tickets nobody used. A redeemed one is already gone, and every read checks
-- the clock, so a row left here is inert -- only untidy.
DELETE FROM ws_tickets
WHERE expires_at < now();
