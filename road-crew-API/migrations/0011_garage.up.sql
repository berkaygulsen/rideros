-- The garage: the bikes a rider owns, what each one still owes in service,
-- and what it has cost so far.
--
-- Distances are metres everywhere, the same unit ride_sessions.distance_m
-- already speaks, so a finished ride adds to an odometer without a rounding
-- step in between. The app divides by a thousand once, at the edge.

CREATE TABLE bikes (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id        uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    -- What the rider calls it ("Kırmızı"), which is not the model.
    name            text NOT NULL,
    make            text NOT NULL DEFAULT '',
    model           text NOT NULL DEFAULT '',
    -- Nullable on purpose: a rider who does not remember the year still has
    -- a bike, and a plateless bike (off-road, newly bought, in transfer) is
    -- an ordinary bike here.
    year            int,
    plate           text,
    odometer_m      bigint NOT NULL DEFAULT 0 CHECK (odometer_m >= 0),
    photo_url       text,
    -- Exactly one bike is the one a finished ride writes its kilometres to.
    active          boolean NOT NULL DEFAULT false,
    -- Where it was left. Written when a ride ends, read by the map.
    parked_lat      double precision,
    parked_lng      double precision,
    parked_at       timestamptz,
    -- The idle warning ("twenty days, check the battery and the tyres") hangs
    -- off this rather than off a second table.
    last_ridden_at  timestamptz,
    idle_days       int NOT NULL DEFAULT 20 CHECK (idle_days BETWEEN 3 AND 365),
    idle_notified_at timestamptz,
    created_at      timestamptz NOT NULL DEFAULT now(),
    updated_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX bikes_owner_idx ON bikes (owner_id);
-- One active bike per rider, enforced where it cannot drift: a partial unique
-- index rather than a column the application has to keep honest.
CREATE UNIQUE INDEX bikes_one_active_idx ON bikes (owner_id) WHERE active;

-- A ride's kilometres reach a bike exactly once. Without this, a replayed
-- End would add the same ride twice and the odometer would quietly lie.
ALTER TABLE ride_sessions
    ADD COLUMN odometer_applied boolean NOT NULL DEFAULT false;

-- One thing that falls due, on either axis or both.
--
-- Chain oil is kilometres. Muayene is a date. Engine oil is honestly both --
-- five thousand kilometres or a year, whichever arrives first -- so the row
-- carries both and whichever is nearer wins. Rows with neither are rejected.
CREATE TABLE bike_reminders (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    bike_id         uuid NOT NULL REFERENCES bikes (id) ON DELETE CASCADE,
    -- Names the thing, so the app can label and sort it in the rider's own
    -- language. 'custom' is the escape hatch and carries its own label.
    -- These strings are the CHECK below and the client mirrors them, so
    -- adding one is a migration.
    kind            text NOT NULL CHECK (kind IN (
        'chain', 'oil', 'tyres', 'brake_pads', 'air_filter',
        'inspection', 'insurance', 'kasko', 'mtv', 'brake_fluid', 'tyre_age',
        'custom'
    )),
    label           text NOT NULL DEFAULT '',
    -- Kilometre axis: how far between services, and the odometer reading at
    -- the last one. "Done" moves last_done_m to today's odometer.
    interval_m      bigint CHECK (interval_m IS NULL OR interval_m > 0),
    last_done_m     bigint,
    -- Date axis: when it is next due, and -- for the ones that recur on their
    -- own, like brake fluid every two years -- how far ahead "done" pushes it.
    due_at          timestamptz,
    interval_days   int CHECK (interval_days IS NULL OR interval_days > 0),
    last_done_at    timestamptz,
    -- Stamped when the rider was warned, cleared when it is done, so one
    -- cycle produces one push instead of one an hour.
    notified_at     timestamptz,
    created_at      timestamptz NOT NULL DEFAULT now(),
    updated_at      timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT bike_reminders_has_axis CHECK (interval_m IS NOT NULL OR due_at IS NOT NULL)
);

CREATE INDEX bike_reminders_bike_idx ON bike_reminders (bike_id);

-- The expense book. Every service, every invoice photo, every figure that
-- ends up in the logbook a second-hand buyer asks for.
CREATE TABLE bike_expenses (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    bike_id         uuid NOT NULL REFERENCES bikes (id) ON DELETE CASCADE,
    -- Set when the entry came from marking a reminder done; null for a
    -- one-off (a tow, a pair of gloves). The reminder may later be deleted
    -- without taking the money with it.
    reminder_id     uuid REFERENCES bike_reminders (id) ON DELETE SET NULL,
    title           text NOT NULL,
    -- Minor units (kuruş). Money in a float is a bug waiting for a receipt.
    amount_minor    bigint NOT NULL DEFAULT 0 CHECK (amount_minor >= 0),
    currency        text NOT NULL DEFAULT 'TRY',
    -- The odometer at the time, which is what makes the logbook readable:
    -- "oil at 18,400" says more than a date does.
    odometer_m      bigint,
    photo_url       text,
    note            text NOT NULL DEFAULT '',
    occurred_at     timestamptz NOT NULL DEFAULT now(),
    created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX bike_expenses_bike_idx ON bike_expenses (bike_id, occurred_at DESC);

-- Same reasoning as 0002: no policies, so PostgREST can reach none of it.
ALTER TABLE bikes ENABLE ROW LEVEL SECURITY;
ALTER TABLE bike_reminders ENABLE ROW LEVEL SECURITY;
ALTER TABLE bike_expenses ENABLE ROW LEVEL SECURITY;

-- A garage notification is about a bike, the way a ride notification is about
-- a ride: without this the row in the bell would have nowhere to open.
ALTER TABLE notifications
    ADD COLUMN bike_id uuid REFERENCES bikes (id) ON DELETE CASCADE;
