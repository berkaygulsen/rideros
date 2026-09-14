-- When the subscription runs out. NULL means "no end", which is how a plan
-- granted by hand behaves. Read together with plan: a missed webhook then
-- degrades to free on its own instead of leaving Pro on forever.
ALTER TABLE users ADD COLUMN plan_expires_at timestamptz;

-- Recurring rides: "every Saturday at 08:00". The server materialises a real
-- ride ahead of each occurrence so people can see and join it beforehand.
CREATE TABLE ride_schedules (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id        uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    -- Set when the schedule belongs to a club; the ride is announced there.
    club_id         uuid REFERENCES clubs (id) ON DELETE CASCADE,
    channel_id      uuid REFERENCES club_channels (id) ON DELETE SET NULL,
    title           text NOT NULL,
    visibility      text NOT NULL DEFAULT 'private' CHECK (visibility IN ('public', 'private')),
    -- 0 = Sunday .. 6 = Saturday, matching Go's time.Weekday.
    weekday         int NOT NULL CHECK (weekday BETWEEN 0 AND 6),
    -- Minutes past midnight, in the schedule's own timezone rather than UTC:
    -- "08:00 every Saturday" must survive a daylight saving change.
    minute_of_day   int NOT NULL CHECK (minute_of_day BETWEEN 0 AND 1439),
    timezone        text NOT NULL DEFAULT 'UTC',
    active          boolean NOT NULL DEFAULT true,
    -- When the next ride starts, not when it is created.
    next_start_at   timestamptz NOT NULL,
    last_ride_id    uuid REFERENCES rides (id) ON DELETE SET NULL,
    created_at      timestamptz NOT NULL DEFAULT now(),
    updated_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX ride_schedules_due_idx ON ride_schedules (next_start_at) WHERE active;
CREATE INDEX ride_schedules_owner_idx ON ride_schedules (owner_id);
CREATE INDEX ride_schedules_club_idx ON ride_schedules (club_id);

-- One reminder per ride, so a restart cannot push the same one twice.
ALTER TABLE rides ADD COLUMN reminder_sent_at timestamptz;
CREATE INDEX rides_reminder_idx ON rides (starts_at)
    WHERE status = 'draft' AND reminder_sent_at IS NULL;

ALTER TABLE ride_schedules ENABLE ROW LEVEL SECURITY;
