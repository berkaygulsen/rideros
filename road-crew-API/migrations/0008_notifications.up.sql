-- What the app shows when a rider opens the bell.
--
-- Push is fire-and-forget: it reaches whoever had the app installed, had a
-- token, and had notifications switched on at that moment. A rider who was
-- out of signal, or who only granted notifications later, has no way to find
-- out a ride started without this table. It also gives the badge something to
-- count.
--
-- Only the kind and its subject are stored, not the rendered sentence: the
-- text is written per language at read time, so a rider who switches the app
-- to English does not scroll a Turkish history.

CREATE TABLE notifications (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id     uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    kind        text NOT NULL,
    -- Fills the %s in the body: a rider's name or a ride's title.
    subject     text NOT NULL DEFAULT '',
    -- Where tapping it should go. Both may be null for a notification that is
    -- only ever read in the list.
    ride_id     uuid REFERENCES rides (id) ON DELETE CASCADE,
    club_id     uuid REFERENCES clubs (id) ON DELETE CASCADE,
    created_at  timestamptz NOT NULL DEFAULT now(),
    read_at     timestamptz
);

-- The only read there is: one rider's list, newest first.
CREATE INDEX notifications_user_idx ON notifications (user_id, created_at DESC);

-- Same reasoning as 0002: no policies, so PostgREST can reach none of it.
ALTER TABLE notifications ENABLE ROW LEVEL SECURITY;
