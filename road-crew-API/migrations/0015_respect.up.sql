-- Community and the part of it that is worth measuring.
--
-- The whole of this migration turns on one decision: respect is earned by
-- behaviour, never by distance. A board that pays per kilometre is a board
-- that sends people out to ride kilometres they did not want to ride, and the
-- competitor's "fastest time on this bend" is worse still -- it is a
-- leaderboard for public roads and it ends with somebody's funeral and an app
-- pulled from the store. So nothing here pays for speed, and nothing pays for
-- distance on its own.
--
-- What it pays for is the list in the product plan: going to an SOS, a hazard
-- pin somebody else vouched for, service done on time, a smooth ride, riding
-- with a novice, closing the door for a group, and bringing somebody who
-- actually rode.

-- Every point that was ever awarded, one row each.
--
-- The total on users is derived and could be rebuilt from this table at any
-- time; this is the source of truth, and it exists so that three questions
-- have answers: why do I have this many points (the rider asks), was this
-- awarded twice (the idempotency key answers), and can it be taken back (the
-- revoked column answers).
CREATE TABLE respect_events (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id    uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    -- domain.Respect*. These strings are the client's list too, so adding one
    -- is a migration. Deliberately no CHECK constraint naming them: the point
    -- values live in Go and a kind with no entry there awards nothing, which
    -- is a safer failure than a constraint violation on a hot path like
    -- answering an SOS.
    kind       text NOT NULL,
    -- What the points were worth when they were awarded. Stored rather than
    -- looked up, so that changing domain.RespectPoints next year does not
    -- silently rewrite every rider's history.
    points     int NOT NULL CHECK (points > 0),
    -- The thing this is about, as a string the caller composes:
    -- "sos:<uuid>", "hazard:<uuid>", "ride:<uuid>", "ride:<uuid>:novice:<uuid>",
    -- "reminder:<uuid>:2026-09-23", "invited:<uuid>".
    --
    -- Text rather than a uuid because the granularity differs per kind: an
    -- SOS is answered once ever, a reminder is completed every few thousand
    -- kilometres, and a mentor is paid per novice per ride. One column and
    -- one unique index covers all of them, and no kind needs its own table.
    source_key text NOT NULL,
    -- Set when the thing that earned the points turned out not to have
    -- happened: a hazard pin the road disagreed with. The points come off the
    -- total; the row stays, because a rider who loses points is owed the
    -- reason. Badges are NOT revoked -- see 'badges' below.
    revoked_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now()
);

-- The idempotency. Answering the same SOS twice, replaying a ride's summary,
-- or a client retrying a request all land on this and change nothing.
CREATE UNIQUE INDEX respect_events_source_idx
    ON respect_events (user_id, kind, source_key);
-- The two reads there are: a rider's own ledger, and the daily cap check,
-- which asks "how many of this kind today".
CREATE INDEX respect_events_user_idx ON respect_events (user_id, created_at DESC);

-- What a rider has, and what they have chosen to show.
ALTER TABLE users
    -- Derived from respect_events, maintained in the same transaction as the
    -- event so the two can never disagree. It is here rather than computed on
    -- read because every club member row wants it and a club has 500 of them.
    ADD COLUMN respect      int NOT NULL DEFAULT 0 CHECK (respect >= 0),
    -- "I am new to this." Self-declared, because there is no licence database
    -- to ask and because the only person who loses by lying is the liar: the
    -- flag buys softer feedback and somebody riding beside you, not points.
    --
    -- Nothing in the app shames it. The group screen says "there is a new
    -- rider with you, leave some room", never anything addressed at them.
    ADD COLUMN novice       boolean NOT NULL DEFAULT false,
    -- Opt-in to the public board. Default false and it stays false until the
    -- rider taps it: a club board is people you ride with, a public board is
    -- the whole country, and those are not the same consent.
    ADD COLUMN board_opt_in boolean NOT NULL DEFAULT false;

-- The permanent, concrete ones. "Yol Meleği" is the whole idea: it means you
-- went to somebody, and it means that for the rest of your time here.
--
-- A badge is never taken away, even when the event behind it is revoked. That
-- is deliberate and it is the difference between a badge and a score: the
-- score says what you are doing lately, the badge says what you did once.
CREATE TABLE badges (
    user_id    uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    -- domain.Badge*. The client mirrors these for its labels and artwork.
    badge      text NOT NULL,
    awarded_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, badge)
);

-- How fast the rider ever went on this ride, in metres per second.
--
-- This number exists for exactly one purpose and is never displayed: a ride
-- that went past the national ceiling does not appear on any board. It is the
-- thing that stops a monthly kilometre table from quietly becoming a monthly
-- speed table, which is the failure mode the whole phase is arranged around.
--
-- Null for every ride recorded before this migration, and for any phone that
-- never sent telemetry. Null is not "slow": those rides are simply unjudged,
-- and they stay on the board.
ALTER TABLE ride_sessions
    ADD COLUMN max_speed_ms double precision
        CHECK (max_speed_ms IS NULL OR (max_speed_ms >= 0 AND max_speed_ms <= 200));

-- Same reasoning as 0002: no policies, so PostgREST can reach none of it.
ALTER TABLE respect_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE badges ENABLE ROW LEVEL SECURITY;
