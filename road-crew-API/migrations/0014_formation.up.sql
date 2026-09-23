-- Group integrity: duties, the roll call, and corner marking.
--
-- Three things, and they are the same story told at three moments of a ride.
--
-- Before it starts, the leader needs to know who actually turned up. That is
-- four columns on ride_members rather than a table: it is one row per rider
-- per ride, which is exactly what ride_members already is, and every screen
-- that wants the roll call is already reading the member list.
--
-- While it runs, somebody has to be the sweep -- the rider who closes the
-- door, behind whom there is nobody. A duty is not a role: the owner of a
-- ride can be its sweep, and the leader can be the one holding a junction.
-- So duty sits beside role instead of inside it, and role keeps meaning who
-- may administer the ride.
--
-- And at every junction, corner marking: one rider stops, waits until the
-- last one is past, then rides on. Counting that by eye is the thing that
-- does not work in a group of twenty-five, which is why it is a table.

ALTER TABLE ride_members
    -- Null for nearly everyone. 'lead' rides at the front, 'sweep' closes the
    -- door, 'marker' is the rider currently holding junctions. domain.Duty*.
    ADD COLUMN duty          text CHECK (duty IS NULL OR duty IN ('lead', 'sweep', 'marker')),
    -- The roll call. A rider who has pressed "I'm here" and, when they were
    -- willing to say so, where they were when they pressed it -- which is what
    -- turns "on the way" into a time the leader can wait for.
    ADD COLUMN checked_in_at timestamptz,
    ADD COLUMN checkin_lat   double precision CHECK (checkin_lat IS NULL OR checkin_lat BETWEEN -90 AND 90),
    ADD COLUMN checkin_lng   double precision CHECK (checkin_lng IS NULL OR checkin_lng BETWEEN -180 AND 180);

-- One lead, one sweep, one marker per ride. Two riders both believing they
-- are the sweep is worse than having none, because the group then waits for
-- whichever of them is behind and rides off in front of the other.
CREATE UNIQUE INDEX ride_members_duty_idx ON ride_members (ride_id, duty) WHERE duty IS NOT NULL;

-- A junction somebody is holding.
--
-- Dropped by the rider who stopped, not by the leader and not by a detector
-- watching for stationary riders. A leader cannot tap anything while riding,
-- and "stopped rider with riders behind" is also a traffic light, a petrol
-- station and a photograph -- the false alarm that teaches everyone to ignore
-- the real one. The rider standing at the corner is stationary already and
-- knows exactly what they are doing.
CREATE TABLE corner_marks (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    ride_id     uuid NOT NULL REFERENCES rides (id) ON DELETE CASCADE,
    marker_id   uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    lat         double precision NOT NULL CHECK (lat BETWEEN -90 AND 90),
    lng         double precision NOT NULL CHECK (lng BETWEEN -180 AND 180),
    -- Set the moment the mark may be abandoned. Until then the marker waits.
    released_at timestamptz,
    -- Why: the sweep came past ('sweep'), everyone the ride knows about came
    -- past ('all'), or the marker gave up and rode on ('manual'). Worth
    -- storing because they are not equally trustworthy, and the app says so.
    released_by text CHECK (released_by IS NULL OR released_by IN ('sweep', 'all', 'manual')),
    created_at  timestamptz NOT NULL DEFAULT now()
);

-- A rider holds one junction at a time. A second tap is the same junction.
CREATE UNIQUE INDEX corner_marks_open_idx ON corner_marks (ride_id, marker_id) WHERE released_at IS NULL;
CREATE INDEX corner_marks_ride_idx ON corner_marks (ride_id, created_at DESC);

-- Who has gone past, one row each.
--
-- Written by each rider's own phone when its own fix lands inside the mark's
-- radius, not by the server watching the location stream. Every client
-- already receives the mark and already has its own GPS, so the count costs
-- one request per rider per junction instead of a geo-query per fix per
-- rider. The primary key is the deduplication: a rider crawling past a
-- junction in traffic sends this several times and is counted once.
CREATE TABLE corner_mark_passes (
    mark_id uuid NOT NULL REFERENCES corner_marks (id) ON DELETE CASCADE,
    user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    at      timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (mark_id, user_id)
);

-- Same reasoning as 0002: no policies, so PostgREST can reach none of it.
ALTER TABLE corner_marks ENABLE ROW LEVEL SECURITY;
ALTER TABLE corner_mark_passes ENABLE ROW LEVEL SECURITY;
