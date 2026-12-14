-- A ticket, so a live credential stops riding in a WebSocket URL.
--
-- React Native cannot put a header on a WebSocket handshake, so the ride and
-- the club sockets carried the rider's Supabase access token in the query
-- string. A query string is written down by nginx, by every proxy in between
-- and by anything that keeps an access log -- and that token is the whole
-- account, for the rest of its hour.
--
-- This table is what goes in the URL instead. A normal authenticated request
-- (Authorization header, no query string) mints a row; the socket hands the
-- token straight back and the row is deleted in the same statement. What ends
-- up in an access log is therefore a credential that is already spent, that
-- would have expired within a minute anyway, and that never opened anything
-- but one room.
--
-- The token itself is not stored. Only its SHA-256 is -- the same as
-- follow_links in 0013, and for the same reason: a dump of this table hands
-- an attacker no working tickets.
CREATE TABLE ws_tickets (
    -- The hash is the identity: there is nothing else to look a row up by,
    -- and a primary key on it is the index the redeem needs.
    token_hash  bytea NOT NULL PRIMARY KEY,
    user_id     uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    -- 'ride' or 'club'. Not a foreign key, because resource_id points at one
    -- of two tables depending on this column. It does not have to be one: the
    -- socket still runs its own membership check after redeeming, so this
    -- pair is a scope -- "this ticket opens that room and no other" -- rather
    -- than an authorisation of its own.
    scope       text NOT NULL CHECK (scope IN ('ride', 'club')),
    resource_id uuid NOT NULL,
    expires_at  timestamptz NOT NULL,
    created_at  timestamptz NOT NULL DEFAULT now()
);

-- Housekeeping only. A redeemed ticket has already deleted itself, so what
-- collects here is tickets nobody used -- a phone that asked and then lost
-- signal. Swept on the same daily tick as the dead follow links.
CREATE INDEX ws_tickets_expiry_idx ON ws_tickets (expires_at);

-- Same reasoning as 0002: no policies, so PostgREST can reach none of it.
ALTER TABLE ws_tickets ENABLE ROW LEVEL SECURITY;
