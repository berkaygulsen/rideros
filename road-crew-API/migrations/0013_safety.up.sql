-- Telemetry and safety: what happens when a rider stops moving and nobody
-- knows about it yet.
--
-- Four things live here, and they are all one story. A crash is detected on
-- the phone; the seconds before it are already in memory and get written down
-- (black_boxes); an alert opens and works its way outwards through people who
-- might actually come (sos_alerts, emergency_contacts); and for the rider who
-- set off alone in the first place there is a link their mother can open in a
-- browser without installing anything (follow_links).
--
-- What is deliberately NOT here: blood group, allergies, medication. Those
-- are health data -- özel nitelikli kişisel veri, KVKK art. 6 -- and the one
-- moment they matter is a stranger reading them off the screen of the phone
-- that is lying next to the rider. That needs no server, so they stay in the
-- phone's keychain and never cross the wire. The only ICE data here is the
-- contact list, because the escalation ladder below runs on the server and
-- cannot ring somebody it has never heard of.

-- Who to reach when the rider cannot answer.
--
-- Ordinary personal data, not health data, and it never leaves its owner:
-- no endpoint returns another rider's contacts, and an SOS tells the group
-- that a contact was reached, never who they are or what their number is.
CREATE TABLE emergency_contacts (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id    uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    name       text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
    -- Free text rather than a validated E.164 number. A rider typing their
    -- mother's number at a petrol station in gloves gets it wrong in a dozen
    -- ways, and refusing "0532 111 22 33" because it has spaces in it is how
    -- a safety feature ends up switched off. The phone dials it as typed.
    phone      text NOT NULL CHECK (length(phone) BETWEEN 3 AND 32),
    -- "Eşim", "Annem", "Kuzenim Ali". Shown to the rider, nobody else.
    relation   text NOT NULL DEFAULT '' CHECK (length(relation) <= 40),
    -- A Rider OS account, when the contact happens to have one. Then the
    -- ladder's last rung is a push rather than an SMS the server cannot send.
    contact_id uuid REFERENCES users (id) ON DELETE SET NULL,
    -- The order the ladder tries them in. First one first.
    position   int NOT NULL DEFAULT 0,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX emergency_contacts_user_idx ON emergency_contacts (user_id, position);

-- One alert, working outwards.
--
-- The ladder is the whole point. Today's SOS reaches the riders on the same
-- ride, which is nobody at all when the rider set off alone -- the exact case
-- the feature exists for. So an alert climbs: the group, then the clubs the
-- rider belongs to, then the people whose numbers they wrote down. A minute
-- per rung, and the moment anyone answers it stops climbing.
--
-- It is a table rather than a goroutine's local state because the one thing
-- an escalation may not do is stop because the server was restarted between
-- the second rung and the third.
CREATE TABLE sos_alerts (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id    uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    -- Null for a rider who is not on a ride at all. That is not an edge case;
    -- it is Emre on the way to work.
    ride_id    uuid REFERENCES rides (id) ON DELETE SET NULL,
    -- Whether a thumb or the accelerometer started this. The difference
    -- matters to whoever receives it: a held button means the rider was
    -- conscious a second ago.
    source     text NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'crash')),
    lat        double precision CHECK (lat IS NULL OR lat BETWEEN -90 AND 90),
    lng        double precision CHECK (lng IS NULL OR lng BETWEEN -180 AND 180),
    note       text NOT NULL DEFAULT '' CHECK (length(note) <= 500),
    -- 0 group, 1 club, 2 emergency contacts, 3 finished. domain.SOSStage*.
    stage      int NOT NULL DEFAULT 0 CHECK (stage BETWEEN 0 AND 3),
    -- When the next rung is due. Null means the ladder has stopped, for any
    -- of the three reasons it can: answered, cancelled, or out of rungs.
    next_at    timestamptz,
    -- Somebody on one of the rungs said they are on their way. The ladder
    -- stops here: twenty more phones buzzing helps nobody once help is coming.
    acked_at   timestamptz,
    acked_by   uuid REFERENCES users (id) ON DELETE SET NULL,
    -- The rider themselves said they are fine. Different from acked_at on
    -- purpose: one ends the emergency, the other only answers it.
    resolved_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT sos_alerts_stopped_has_no_next
        CHECK (next_at IS NULL OR (acked_at IS NULL AND resolved_at IS NULL))
);

-- The sweep that advances due alerts reads exactly this.
CREATE INDEX sos_alerts_due_idx ON sos_alerts (next_at) WHERE next_at IS NOT NULL;
CREATE INDEX sos_alerts_user_idx ON sos_alerts (user_id, created_at DESC);

-- The sixty seconds before it went quiet.
--
-- Speed, lean and position, sampled on the phone and held in a ring buffer
-- that is overwritten all ride and only ever written down when something
-- happens. That ordering is the privacy property: a ride where nothing goes
-- wrong leaves no telemetry on the server at all.
CREATE TABLE black_boxes (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    alert_id   uuid REFERENCES sos_alerts (id) ON DELETE CASCADE,
    user_id    uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    ride_id    uuid REFERENCES rides (id) ON DELETE SET NULL,
    -- ponytail: an array of {t, lat, lng, speed, lean} in jsonb, not a
    -- timeseries table. Sixty seconds at a few hertz is a few hundred rows
    -- that are only ever read whole, by one person, for one incident. The
    -- ceiling is wanting to query across incidents -- "how fast do people
    -- crash on this bend" -- which is a different product and a different
    -- table.
    samples    jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX black_boxes_user_idx ON black_boxes (user_id, created_at DESC);

-- "Beni izle": a link, not an account.
--
-- Selin's mother is not going to install an app to find out whether her
-- daughter got to Abant. She is going to tap a link in a message. So this is
-- a URL anyone holding it can open, which means every safeguard has to be in
-- the token itself: unguessable, short-lived, and killable.
--
-- The token is never stored. Only its SHA-256 is, so a dump of this table
-- hands an attacker no working links -- the same reason a password table
-- holds hashes. The lookup is by hash, which is why the index is on it.
CREATE TABLE follow_links (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id    uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    -- The ride being followed. When it ends, so does the link, whatever its
    -- expiry says -- a link that outlives the journey is a tracking device.
    ride_id    uuid NOT NULL REFERENCES rides (id) ON DELETE CASCADE,
    token_hash bytea NOT NULL UNIQUE,
    expires_at timestamptz NOT NULL,
    revoked_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX follow_links_ride_idx ON follow_links (ride_id, created_at DESC);

-- How the ride was ridden, not just how far.
--
-- On ride_sessions rather than in a table of its own: it is one row per rider
-- per ride, which is exactly what ride_sessions already is, and every screen
-- that wants the score is already reading the session for the distance.
-- Null everywhere means a ride from a build before this one, or a phone whose
-- rider never calibrated -- both of which must read as "no score" rather than
-- as zero, which would look like the worst ride ever recorded.
ALTER TABLE ride_sessions
    -- 0..100. domain.SafetyScore on the phone works it out; the server only
    -- stores it, because the counts it comes from never leave the phone
    -- except as these three numbers.
    ADD COLUMN safety_score      int CHECK (safety_score IS NULL OR safety_score BETWEEN 0 AND 100),
    ADD COLUMN harsh_brakes      int CHECK (harsh_brakes IS NULL OR harsh_brakes >= 0),
    ADD COLUMN harsh_accels      int CHECK (harsh_accels IS NULL OR harsh_accels >= 0),
    -- Degrees. Separate sides because a rider notices immediately that one of
    -- theirs is smaller, and that is the interesting part -- it is nearly
    -- always the same side, and nearly always the one they are worse at.
    -- Capped at 65: past that the bike is on its side, not leaning.
    ADD COLUMN max_lean_left_deg  double precision CHECK (max_lean_left_deg IS NULL OR max_lean_left_deg BETWEEN 0 AND 65),
    ADD COLUMN max_lean_right_deg double precision CHECK (max_lean_right_deg IS NULL OR max_lean_right_deg BETWEEN 0 AND 65);

-- Same reasoning as 0002: no policies, so PostgREST can reach none of it.
ALTER TABLE emergency_contacts ENABLE ROW LEVEL SECURITY;
ALTER TABLE sos_alerts ENABLE ROW LEVEL SECURITY;
ALTER TABLE black_boxes ENABLE ROW LEVEL SECURITY;
ALTER TABLE follow_links ENABLE ROW LEVEL SECURITY;
