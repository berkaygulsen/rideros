-- Road intelligence: what is on the road ahead, and how long anyone should
-- believe it.
--
-- The whole feature lives or dies on staleness. A two-week-old "radar" pin is
-- worse than no pin at all: it trains riders to ignore the ones that are real.
-- So every reported hazard carries an expiry from the moment it is dropped,
-- the riders who pass it vote on whether it is still there, and a hazard
-- nobody will vouch for stops being returned.
--
-- Two classes share the table because they share every read path. A reported
-- hazard expires; a permanent one (a fixed EDS gantry, a chronic accident
-- black spot) never does and is kept honest by the same votes.

CREATE TABLE hazards (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    -- Null for the permanent layer, which nobody reported, and for a rider
    -- who has since deleted their account. The pin outlives the reporter.
    reporter_id uuid REFERENCES users (id) ON DELETE SET NULL,
    -- These strings are the CHECK below and the client mirrors them, so
    -- adding one is a migration. Lifetimes live in domain.HazardLives.
    kind        text NOT NULL CHECK (kind IN (
        'speed_camera', 'police', 'accident', 'oil', 'gravel',
        'roadworks', 'pothole', 'animal'
    )),
    lat         double precision NOT NULL CHECK (lat BETWEEN -90 AND 90),
    lng         double precision NOT NULL CHECK (lng BETWEEN -180 AND 180),
    -- The direction the reporter was travelling, degrees clockwise from north.
    -- Null means "both carriageways": a permanent black spot, or a fix that
    -- arrived without a heading because the rider had just set off.
    --
    -- This is the difference between a useful warning and an infuriating one.
    -- Oil on the other side of a dual carriageway is not the rider's problem,
    -- and an app that says it is gets muted within a week.
    heading     double precision CHECK (heading IS NULL OR (heading >= 0 AND heading < 360)),
    -- The permanent layer: no expiry, community-verified, seeded or entered
    -- by hand. There is no official feed to import, so this is deliberately
    -- just a flag rather than a second table -- every query would join it back.
    --
    --   INSERT INTO hazards (kind, lat, lng, permanent)
    --   VALUES ('speed_camera', 41.0675, 29.0092, true);
    permanent   boolean NOT NULL DEFAULT false,
    -- When this stops being believed. Null exactly when permanent.
    expires_at  timestamptz,
    confirms    int NOT NULL DEFAULT 0 CHECK (confirms >= 0),
    denials     int NOT NULL DEFAULT 0 CHECK (denials >= 0),
    created_at  timestamptz NOT NULL DEFAULT now(),
    updated_at  timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT hazards_permanent_never_expires
        CHECK ((permanent AND expires_at IS NULL) OR (NOT permanent AND expires_at IS NOT NULL))
);

-- ponytail: a plain btree on (lat, lng) served with a bounding box, not
-- PostGIS. Postgres walks the latitude range and filters longitude, which at
-- a country's worth of pins (tens of thousands) is a few hundred rows and
-- well under a millisecond. The ceiling is roughly a million live pins or a
-- query box wider than a city; past either, add PostGIS and a GiST index on
-- geography(Point), or store a geohash prefix and query that. Nothing above
-- the SQL layer knows the difference: Nearby() already takes a centre and a
-- radius, not a box.
CREATE INDEX hazards_bbox_idx ON hazards (lat, lng);
-- The sweep that expires pins, and nothing else, reads this.
CREATE INDEX hazards_expiry_idx ON hazards (expires_at) WHERE NOT permanent;

-- One rider, one vote per hazard. This is the whole defence against a single
-- rider burying a pin they dislike, or propping up one they dropped.
--
-- ponytail: a rider who passes the same radar every morning can only vouch
-- for it once, ever. If commuters turn out to be the ones keeping the map
-- alive, add the day to the key (hazard_id, user_id, date_trunc('day', ...))
-- and let the vote repeat daily.
CREATE TABLE hazard_votes (
    hazard_id   uuid NOT NULL REFERENCES hazards (id) ON DELETE CASCADE,
    user_id     uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    -- "Is it still there?" -- true keeps it alive, false pushes it out.
    still_there boolean NOT NULL,
    created_at  timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (hazard_id, user_id)
);

-- Fuel range, on the bike the rider already owns.
--
-- No motorcycle exposes its fuel level to a phone, so the estimate is built
-- from three figures a rider does know: how big the tank is, what the bike
-- drinks, and the odometer reading at the last fill. Any of them may be
-- missing -- a rider who never fills these in simply has no range readout,
-- which is better than a confident wrong number on a mountain road.
ALTER TABLE bikes
    ADD COLUMN tank_l              double precision CHECK (tank_l IS NULL OR (tank_l > 0 AND tank_l <= 100)),
    ADD COLUMN consumption_l_100km double precision CHECK (consumption_l_100km IS NULL OR (consumption_l_100km > 0 AND consumption_l_100km <= 50)),
    -- The odometer when the tank was last filled. Everything ridden since is
    -- fuel burnt.
    ADD COLUMN filled_at_m         bigint CHECK (filled_at_m IS NULL OR filled_at_m >= 0);

-- Same reasoning as 0002: no policies, so PostgREST can reach none of it.
ALTER TABLE hazards ENABLE ROW LEVEL SECURITY;
ALTER TABLE hazard_votes ENABLE ROW LEVEL SECURITY;
