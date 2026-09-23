-- The network half of phase 6: the people and the businesses a rider can
-- actually reach when the bike stops moving, and what a club earns for
-- bringing riders here.
--
-- Three things live here and they are one story: a rider is stuck somewhere
-- on the D100 at half past eleven at night. Somebody has to come. That is
-- either another motorcyclist who happens to be near (road_angels), or a
-- tow truck who will not invent a price because the rider is desperate
-- (partners, partner_reviews), and the club that brought all of them here
-- gets something back for it that is not cash (club_credit_events).
--
-- What is deliberately NOT here: a live location stream for volunteers.
-- A pool of riders broadcasting their position all day so that one of them
-- can be found once a month is a KVKK problem, a battery problem and a
-- product nobody would switch on. See the comment on road_angels.

-- --- the volunteer pool ---------------------------------------------------

-- "Yol Meleği": a rider who has agreed to be woken up when somebody nearby
-- has crashed.
--
-- The row IS the opt-in. There is no `enabled` column, because a rider who
-- switches this off wants their last position gone, not flagged -- so the
-- switch is a DELETE and the data goes with it. That is the only design here
-- that satisfies "veri sahibi kullanıcı" without a second explanation.
--
-- The position is the hard part and it is solved by giving up something:
--
--   * it is COARSE. Rounded to two decimal places -- about 1.1 km at this
--     latitude -- server-side, before it is written, so a client that sends
--     a precise fix still only gets a square stored. Good enough to answer
--     "is this rider roughly within 5 km", useless for following anybody.
--
--   * it is STALE by design. It is written when the app already has a fix
--     for its own reasons (a ride ending, the hazard map being read), never
--     on a schedule of its own. Zero extra battery, zero extra GPS wakeups.
--     A rider who has not opened the app in a week is simply not a candidate.
--
--   * it is NEVER read by another rider. No endpoint returns this table.
--     Its only consumer is the SOS ladder, which turns it into a push and
--     throws the coordinates away. The volunteer's position does not travel;
--     the alert does.
--
-- The live query the product plan asks for ("konum yalnızca bir çağrı anında
-- sorgulanır") is the push itself: the candidate's phone is what knows where
-- it is, and tapping "I am coming" is what sends a real fix -- to the ladder,
-- as an ack, not to this table.
CREATE TABLE road_angels (
    user_id    uuid PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
    -- Null until the app has had a fix to spare. A volunteer with no position
    -- is still a volunteer, they are simply never the nearest one.
    lat        double precision CHECK (lat IS NULL OR lat BETWEEN -90 AND 90),
    lng        double precision CHECK (lng IS NULL OR lng BETWEEN -180 AND 180),
    seen_at    timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

-- ponytail: a plain btree on latitude, not PostGIS -- the same call as
-- 0012_hazards and 0016_segments and for the same reason. Postgres walks the
-- latitude band and the longitude and staleness filters run on the few
-- hundred rows that survive. The ceiling is a city dense enough that a 15 km
-- latitude band holds more volunteers than ListRoadAngelsInBox's LIMIT, at
-- which point the pool stops being "the nearest" and becomes "some of the
-- nearest". The upgrade is PostGIS with a GiST index on geography(Point), or
-- a geohash prefix column; notifyAngels already takes a list of candidates
-- and sorts by true distance, so nothing above the SQL layer changes.
CREATE INDEX road_angels_lat_idx ON road_angels (lat) WHERE lat IS NOT NULL;

-- Who has already been woken for one alert.
--
-- The ring widens (5 km, then 15 km) and the wider ring contains the narrow
-- one. Without this table every volunteer inside 5 km would be pushed twice,
-- which is exactly the behaviour that teaches people to switch the feature
-- off.
CREATE TABLE sos_volunteer_pings (
    alert_id   uuid NOT NULL REFERENCES sos_alerts (id) ON DELETE CASCADE,
    user_id    uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    -- Which ring caught them. Kept for the one question worth asking of this
    -- table later: does widening to 15 km actually find anybody?
    radius_km  int NOT NULL CHECK (radius_km > 0),
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (alert_id, user_id)
);

-- The ladder grew two rungs, so its CHECK has to grow with it. The stages are
-- domain.SOSStage*: 0 group, 1 club, 2 contacts, 3 volunteers at 5 km,
-- 4 volunteers at 15 km, 5 finished.
--
-- The radius lives in the stage number rather than in a column of its own, so
-- the sweep that advances an alert by one is unchanged: widening the ring and
-- climbing a rung are the same operation.
ALTER TABLE sos_alerts DROP CONSTRAINT sos_alerts_stage_check;
ALTER TABLE sos_alerts ADD CONSTRAINT sos_alerts_stage_check CHECK (stage BETWEEN 0 AND 5);

-- --- the partner network --------------------------------------------------

-- A business a stranded rider can ring.
--
-- Hand-entered by us, not self-registered: a directory anyone can add
-- themselves to is a directory of whoever wanted to be in it most, and the
-- one thing a rider on a hard shoulder cannot afford is a listing that was
-- bought. `verified` says whether somebody here has actually spoken to them.
CREATE TABLE partners (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    -- These strings are mirrored by the client for its labels and its icons,
    -- so adding one is a migration. 'tow' is the one that matters at 2 a.m.;
    -- the rest are daylight problems.
    kind       text NOT NULL CHECK (kind IN ('tow', 'service', 'gear', 'tyre')),
    name       text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
    -- Where they are, in words, because a rider explaining where they are
    -- stuck says "Bolu" before they say a coordinate. Plain text rather than
    -- a city table: Turkey has 81 provinces and this is a label, not a join.
    city       text NOT NULL DEFAULT '' CHECK (length(city) <= 60),
    district   text NOT NULL DEFAULT '' CHECK (length(district) <= 60),
    -- Free text, dialled as typed. Same reasoning as emergency_contacts.phone
    -- in 0013: a number refused for having a space in it is a number that
    -- never gets rung.
    phone      text NOT NULL CHECK (length(btrim(phone)) BETWEEN 3 AND 32),
    -- Null for a business with no fixed address worth pinning (a mobile tow
    -- operator covering a province). They are then found by city, not by box.
    lat        double precision CHECK (lat IS NULL OR lat BETWEEN -90 AND 90),
    lng        double precision CHECK (lng IS NULL OR lng BETWEEN -180 AND 180),
    -- ponytail: opening hours as free text ("7/24", "Hafta içi 09:00-19:00"),
    -- not a structured weekly table. The only question the app asks of it is
    -- "shall I show this to a rider right now", and at 2 a.m. the only answer
    -- that matters is whether the row says 7/24 -- which is what open_247
    -- below is for. The ceiling is wanting to grey out a shop that closed
    -- twenty minutes ago; the upgrade is a jsonb of per-weekday minute
    -- ranges, and nothing but this column changes.
    hours      text NOT NULL DEFAULT '' CHECK (length(hours) <= 200),
    open_247   boolean NOT NULL DEFAULT false,
    -- The agreed discounts, one line each ("Çekici: üye %15", "Lastik
    -- işçiliği ücretsiz"). A list the rider can read before they ring, which
    -- is the whole difference between this and a coupon code.
    deals      jsonb NOT NULL DEFAULT '[]'::jsonb,
    -- Price transparency, and the reason this column exists at all: the
    -- "gece yarısı 3 kat fiyat" problem. A partner who publishes a call-out
    -- fee has said a number in public before the rider was desperate, and
    -- partner_reviews.paid_try is how the community checks whether it held.
    -- Null means they would not say, which the app shows as exactly that.
    callout_fee_try int CHECK (callout_fee_try IS NULL OR callout_fee_try >= 0),
    -- Somebody from Rider OS has spoken to them and the terms above are real.
    verified   boolean NOT NULL DEFAULT false,
    -- The community score, cached the same way users.respect is: the reviews
    -- are the ledger, these two are the derived total, and both move in one
    -- transaction.
    rating_sum   int NOT NULL DEFAULT 0 CHECK (rating_sum >= 0),
    rating_count int NOT NULL DEFAULT 0 CHECK (rating_count >= 0),
    -- Switched off rather than deleted, so the calls and reviews that point
    -- at a shop that has closed keep pointing at something.
    active     boolean NOT NULL DEFAULT true,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX partners_lat_idx ON partners (lat) WHERE active AND lat IS NOT NULL;
CREATE INDEX partners_city_idx ON partners (kind, city) WHERE active;

-- One "I am stuck, come and get me".
--
-- Written before the phone dials, which is deliberate: the rider taps once,
-- the partner's screen (or their phone's SMS, later) has the position and the
-- bike on it, and only then does the app ask "shall I ring them?". The call
-- record is what makes a review trustworthy -- only somebody who actually
-- called can rate -- and what makes a repeat call throttleable.
CREATE TABLE partner_calls (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    partner_id uuid NOT NULL REFERENCES partners (id) ON DELETE CASCADE,
    user_id    uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    -- What was sent, frozen. Not a join to bikes: a tow operator arguing
    -- three weeks later about which bike they were told to collect needs the
    -- sentence that was on their screen, not today's name for that bike.
    -- "Yamaha MT-07 2019" -- make, model, year, from 0011_garage.
    bike_text  text NOT NULL DEFAULT '' CHECK (length(bike_text) <= 120),
    bike_id    uuid REFERENCES bikes (id) ON DELETE SET NULL,
    lat        double precision CHECK (lat IS NULL OR lat BETWEEN -90 AND 90),
    lng        double precision CHECK (lng IS NULL OR lng BETWEEN -180 AND 180),
    note       text NOT NULL DEFAULT '' CHECK (length(note) <= 300),
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX partner_calls_user_idx ON partner_calls (user_id, created_at DESC);
-- The review gate reads exactly this: "has this rider ever called this shop".
CREATE INDEX partner_calls_pair_idx ON partner_calls (partner_id, user_id, created_at DESC);

-- What it was actually like, and what it actually cost.
--
-- One review per rider per partner, updated rather than added to, because a
-- rating that can be stacked is a rating the loudest customer owns.
CREATE TABLE partner_reviews (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    partner_id  uuid NOT NULL REFERENCES partners (id) ON DELETE CASCADE,
    user_id     uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    rating      int NOT NULL CHECK (rating BETWEEN 1 AND 5),
    -- The number. Optional, because not everybody wants to say, and useless
    -- to demand -- but it is the single most valuable field in this file:
    -- five riders reporting what a night-time tow off the O-4 cost is a
    -- price list no partner can argue with.
    paid_try    int CHECK (paid_try IS NULL OR paid_try >= 0),
    -- Did the bill match what was quoted on the phone? Null means no quote
    -- was given, which is itself worth showing.
    quote_held  boolean,
    body        text NOT NULL DEFAULT '' CHECK (length(body) <= 600),
    created_at  timestamptz NOT NULL DEFAULT now(),
    updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX partner_reviews_once_idx ON partner_reviews (partner_id, user_id);
CREATE INDEX partner_reviews_partner_idx ON partner_reviews (partner_id, created_at DESC);

-- --- the club's till ------------------------------------------------------

-- Pro credit a club has earned, and Pro it has spent.
--
-- Credit rather than cash, and the reason is not squeamishness: a percentage
-- paid to a club president in Turkey is a stopaj question, an invoice, and a
-- tax filing that club has never had to make -- for maybe two hundred lira a
-- month. Credit that turns into Pro for the club's own members is worth more
-- to them, costs us the same, and is nobody's taxable income.
--
-- The shape is respect_events: a ledger with an idempotency key, plus a
-- cached total on the parent row, both moved in one transaction.
ALTER TABLE clubs ADD COLUMN pro_credits int NOT NULL DEFAULT 0 CHECK (pro_credits >= 0);

CREATE TABLE club_credit_events (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    club_id    uuid NOT NULL REFERENCES clubs (id) ON DELETE CASCADE,
    -- Positive earned, negative spent. Never zero: a ledger line that changes
    -- nothing is a line somebody will spend an afternoon explaining.
    delta      int NOT NULL CHECK (delta <> 0),
    -- 'join'  a rider joined this club (+)
    -- 'grant' the club turned credit into Pro for one of its members (-)
    kind       text NOT NULL CHECK (kind IN ('join', 'grant')),
    -- The idempotency. For 'join' it is the rider who joined, so a rider who
    -- leaves and rejoins ten times earns the club exactly one credit, ever.
    -- For 'grant' it is the request's own id, so a retried grant that already
    -- landed does not spend the till twice.
    source_key text NOT NULL,
    -- The member who received the Pro, on a 'grant'.
    user_id    uuid REFERENCES users (id) ON DELETE SET NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);

-- The whole of the double-count defence, in one line.
CREATE UNIQUE INDEX club_credit_events_once_idx
    ON club_credit_events (club_id, kind, source_key);
CREATE INDEX club_credit_events_club_idx ON club_credit_events (club_id, created_at DESC);
-- The monthly cap reads this: how many joins has this club been paid for
-- lately. A club that has found a way to manufacture members finds a ceiling.
CREATE INDEX club_credit_events_earned_idx
    ON club_credit_events (club_id, created_at DESC) WHERE kind = 'join';

-- Pro that was given, not bought.
--
-- A separate column from plan/plan_expires_at on purpose, and it is the only
-- way this can work: billing.Sync overwrites plan from whatever RevenueCat
-- says on every webhook, so a month granted by a club would vanish the next
-- time the store said anything about that rider. RevenueCat owns those two
-- columns; the club till owns this one; domain.IsPro reads all three and the
-- rider is entitled if either says so.
ALTER TABLE users ADD COLUMN pro_grant_until timestamptz;

-- Same reasoning as 0002: no policies, so PostgREST can reach none of it.
ALTER TABLE road_angels ENABLE ROW LEVEL SECURITY;
ALTER TABLE sos_volunteer_pings ENABLE ROW LEVEL SECURITY;
ALTER TABLE partners ENABLE ROW LEVEL SECURITY;
ALTER TABLE partner_calls ENABLE ROW LEVEL SECURITY;
ALTER TABLE partner_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE club_credit_events ENABLE ROW LEVEL SECURITY;

-- --- one example row ------------------------------------------------------
--
-- ÖRNEK / EXAMPLE ONLY. This is documentation that happens to be SQL: it
-- shows the shape a real partner row takes, and it is inserted with
-- active = false so that no query in the product will ever return it and no
-- rider will ever ring it. The name says ÖRNEK as well, so that anybody who
-- finds it in a psql session knows within one second what they are looking at.
--
-- There is no seeded partner data in this product and there will not be until
-- somebody has actually signed an agreement with a business. An empty partner
-- list that says "bu bölgede anlaşmalı servis yok" is honest; a list of
-- plausible-looking invented tow companies is how a rider ends up ringing a
-- disconnected number at midnight.
INSERT INTO partners (kind, name, city, district, phone, hours, open_247, deals, callout_fee_try, verified, active)
VALUES (
    'tow',
    'ÖRNEK — anlaşmalı çekici (gerçek değil)',
    'İstanbul', 'Kadıköy',
    '0000 000 00 00',
    '7/24',
    true,
    '["ÖRNEK: üyelere çekici %15 indirim", "ÖRNEK: şehir içi ilk 20 km sabit fiyat"]'::jsonb,
    1500,
    false,
    false
);
