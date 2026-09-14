-- One row per rider per ride, and one route per ride, so the end-of-ride
-- write can be replayed (a retry, a crash between steps) without duplicating.
CREATE UNIQUE INDEX ride_sessions_ride_user_idx ON ride_sessions (ride_id, user_id);
CREATE UNIQUE INDEX ride_routes_ride_idx ON ride_routes (ride_id);

-- Expo push tokens. A device token is globally unique, so it is the primary
-- key: reinstalling under another account moves the token to that user.
CREATE TABLE push_tokens (
    token           text PRIMARY KEY,
    user_id         uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    platform        text NOT NULL CHECK (platform IN ('ios', 'android')),
    created_at      timestamptz NOT NULL DEFAULT now(),
    updated_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX push_tokens_user_id_idx ON push_tokens (user_id);

-- Same reasoning as 0002: nothing reaches these tables except the Go API.
ALTER TABLE push_tokens ENABLE ROW LEVEL SECURITY;
