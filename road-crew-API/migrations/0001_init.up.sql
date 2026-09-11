CREATE TABLE users (
    id              uuid PRIMARY KEY,
    username        text UNIQUE NOT NULL,
    display_name    text NOT NULL DEFAULT '',
    avatar_url      text,
    locale          text NOT NULL DEFAULT 'en',
    unit_system     text NOT NULL DEFAULT 'metric' CHECK (unit_system IN ('metric', 'imperial')),
    created_at      timestamptz NOT NULL DEFAULT now(),
    updated_at      timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE rides (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    code            text UNIQUE NOT NULL,
    owner_id        uuid NOT NULL REFERENCES users (id),
    title           text NOT NULL,
    visibility      text NOT NULL DEFAULT 'private' CHECK (visibility IN ('public', 'private')),
    status          text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'live', 'ended', 'cancelled')),
    starts_at       timestamptz,
    ends_at         timestamptz,
    started_at      timestamptz,
    ended_at        timestamptz,
    invite_token    text UNIQUE NOT NULL,
    created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX rides_owner_id_idx ON rides (owner_id);
CREATE INDEX rides_status_starts_at_idx ON rides (status, starts_at);

CREATE TABLE ride_members (
    ride_id         uuid NOT NULL REFERENCES rides (id) ON DELETE CASCADE,
    user_id         uuid NOT NULL REFERENCES users (id),
    role            text NOT NULL CHECK (role IN ('owner', 'leader', 'rider')),
    status          text NOT NULL CHECK (status IN ('invited', 'joined', 'left', 'kicked')),
    joined_at       timestamptz,
    left_at         timestamptz,
    PRIMARY KEY (ride_id, user_id)
);

CREATE INDEX ride_members_user_id_idx ON ride_members (user_id);

CREATE TABLE ride_sessions (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    ride_id         uuid NOT NULL REFERENCES rides (id) ON DELETE CASCADE,
    user_id         uuid NOT NULL REFERENCES users (id),
    started_at      timestamptz NOT NULL,
    ended_at        timestamptz,
    distance_m      int NOT NULL DEFAULT 0,
    duration_s      int NOT NULL DEFAULT 0
);

CREATE TABLE ride_routes (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    ride_id         uuid NOT NULL REFERENCES rides (id) ON DELETE CASCADE,
    encoded_polyline text,
    points          jsonb,
    distance_m      int NOT NULL DEFAULT 0,
    created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE ride_events (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    ride_id         uuid NOT NULL REFERENCES rides (id) ON DELETE CASCADE,
    user_id         uuid REFERENCES users (id),
    type            text NOT NULL,
    payload         jsonb NOT NULL DEFAULT '{}'::jsonb,
    lat             float8,
    lng             float8,
    created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX ride_events_ride_id_created_at_idx ON ride_events (ride_id, created_at);
