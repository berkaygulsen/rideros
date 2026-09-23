-- Segments: a named stretch of road, and what a rider did on it.
--
-- This is the phase the competitor calls "Sector Conqueror" and ranks by lap
-- time. We are building the same feeling and refusing the same ranking. The
-- reasoning is in 0015 and it has not changed: a public leaderboard for
-- elapsed time on a public road is a race, a race on the D020 on a Sunday
-- morning ends with a funeral, and the app that hosted it comes off the
-- store. So the axis here is smoothness -- steady speed, gentle throttle and
-- brakes -- and there is no time axis anywhere.
--
-- The strongest guarantee this migration makes is structural rather than
-- procedural: a pass records WHEN the rider entered the segment and never
-- when they left. A duration cannot be reconstructed from this table by
-- anyone, including us, including a future version of us in a hurry. That is
-- deliberate, it costs one column, and it is worth more than any amount of
-- "we simply will not add that sort".

-- A stretch of road worth riding twice.
--
-- Always made from a ride somebody actually rode: there is no map provider
-- in this product and no hand-typed coordinates. A rider picks part of their
-- own trace out of their history and names it.
CREATE TABLE segments (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    -- Null when the rider who made it has deleted their account. The road
    -- outlives the account, and so do everybody else's passes on it.
    creator_id uuid REFERENCES users (id) ON DELETE SET NULL,
    -- Set exactly when visibility = 'club'. The club owns who can see it and
    -- whose board it appears on.
    club_id    uuid REFERENCES clubs (id) ON DELETE CASCADE,
    name       text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 60),
    -- 'private' (only the creator), 'club', 'public'.
    visibility text NOT NULL CHECK (visibility IN ('private', 'club', 'public')),
    -- The geometry, as a jsonb array of {"lat":..,"lng":..}, resampled to an
    -- even node spacing when it is created. Same shape as ride_routes.points
    -- minus the timestamps, so one decoder reads both.
    --
    -- Even spacing is what makes "90% of the segment was covered" mean 90% of
    -- the road rather than 90% of however many fixes the phone happened to
    -- record on that stretch.
    points     jsonb NOT NULL,
    length_m   int NOT NULL CHECK (length_m > 0),
    -- The bounding box, padded by the matching tolerance when it is written.
    -- This is the pre-filter: a finished ride asks for the segments whose box
    -- overlaps its own, and only those are run through the matcher.
    --
    -- ponytail: a plain btree and a box, not PostGIS -- the same call as
    -- 0012_hazards and for the same reason. Postgres walks the latitude range
    -- and filters the rest; at a country's worth of segments (thousands, not
    -- millions -- every one is hand-made by a rider) that is a few rows. The
    -- ceiling is roughly a hundred thousand segments or a ride whose own box
    -- covers half the country, where the LIMIT in ListSegmentsInBox starts
    -- throwing away real candidates. The upgrade is PostGIS with a GiST index
    -- on geography(LineString), or a geohash-prefix column per segment node;
    -- nothing above the SQL layer knows the difference, because the matcher
    -- already takes a list of candidates rather than a query.
    min_lat    double precision NOT NULL,
    max_lat    double precision NOT NULL,
    min_lng    double precision NOT NULL,
    max_lng    double precision NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT segments_club_visibility
        CHECK ((visibility = 'club') = (club_id IS NOT NULL))
);

CREATE INDEX segments_bbox_idx ON segments (min_lat, max_lat);
CREATE INDEX segments_creator_idx ON segments (creator_id, created_at DESC);
CREATE INDEX segments_club_idx ON segments (club_id, created_at DESC) WHERE club_id IS NOT NULL;

-- One rider going through one segment once, on one ride.
CREATE TABLE segment_passes (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    segment_id uuid NOT NULL REFERENCES segments (id) ON DELETE CASCADE,
    user_id    uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    ride_id    uuid NOT NULL REFERENCES rides (id) ON DELETE CASCADE,
    -- Which way round. The two directions of a mountain road are two
    -- different roads to ride and they are two different boards; mixing them
    -- would rank a descent against a climb, which nobody would accept.
    reverse    boolean NOT NULL,
    -- When the rider entered the segment. There is no exited_at, on purpose:
    -- see the comment at the top of this file. Nothing in the product needs
    -- it and its absence is the guarantee.
    entered_at timestamptz NOT NULL,
    -- 0..100 on the same scale as ride_sessions.safety_score and score.ts,
    -- computed over the part of the trace inside the segment. Null when the
    -- trace through here was too sparse to say anything, which reads as "no
    -- score" rather than as nought.
    smoothness int CHECK (smoothness IS NULL OR smoothness BETWEEN 0 AND 100),
    -- The counts the score came from. The honest part: a score is an opinion
    -- about the counts, the counts are what happened.
    harsh_events int NOT NULL DEFAULT 0 CHECK (harsh_events >= 0),
    -- The fastest reading inside the segment, in m/s. Stored, never shown,
    -- never ranked, never returned to a client. Its one job is the same as
    -- ride_sessions.max_speed_ms: a pass that went past the national ceiling
    -- is off the board and counted as excluded. Null means the trace was too
    -- sparse to judge, which is not the same as slow.
    max_speed_ms double precision
        CHECK (max_speed_ms IS NULL OR (max_speed_ms >= 0 AND max_speed_ms <= 200)),
    -- True when part of the segment was crossed with no fixes at all -- a
    -- tunnel, or a valley with no signal. Shown next to the score, because a
    -- rider whose Bolu tunnel pass scores oddly is owed the reason.
    had_gap    boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT now()
);

-- The idempotency, and the same story as respect_events: re-running the
-- ride-end pass, or a retry, lands here and changes nothing. A rider who
-- genuinely rides a segment out and back on one ride gets two rows, because
-- the direction differs.
CREATE UNIQUE INDEX segment_passes_once_idx
    ON segment_passes (segment_id, user_id, ride_id, reverse);
-- The board read: best pass per rider on one segment in one direction.
CREATE INDEX segment_passes_board_idx
    ON segment_passes (segment_id, reverse, smoothness DESC);
-- The rider's own history, and the ride summary's "what did I go through".
CREATE INDEX segment_passes_user_idx ON segment_passes (user_id, entered_at DESC);
CREATE INDEX segment_passes_ride_idx ON segment_passes (ride_id);

-- Where a segment notification lands when it is tapped.
--
-- Told-you-beat-yourself is worth nothing if the row in the bell is a dead
-- end: the whole of that notification is "go and look at the board". Same
-- shape as the ride, club and bike columns already there.
ALTER TABLE notifications
    ADD COLUMN segment_id uuid REFERENCES segments (id) ON DELETE CASCADE;

-- Same reasoning as 0002: no policies, so PostgREST can reach none of it.
ALTER TABLE segments ENABLE ROW LEVEL SECURITY;
ALTER TABLE segment_passes ENABLE ROW LEVEL SECURITY;
