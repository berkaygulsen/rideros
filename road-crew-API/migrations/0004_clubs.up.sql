-- Clubs are the persistent group a ride never was: the same people, week after
-- week, with a feed to organise in between rides.

CREATE TABLE clubs (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    code            text UNIQUE NOT NULL,
    name            text NOT NULL,
    description     text NOT NULL DEFAULT '',
    avatar_url      text,
    visibility      text NOT NULL DEFAULT 'private' CHECK (visibility IN ('public', 'private')),
    invite_token    text UNIQUE NOT NULL,
    -- Never changes, and carries no permission: who may do what lives in
    -- club_members.role, because a club can have several owners.
    created_by      uuid NOT NULL REFERENCES users (id),
    created_at      timestamptz NOT NULL DEFAULT now(),
    updated_at      timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE club_members (
    club_id         uuid NOT NULL REFERENCES clubs (id) ON DELETE CASCADE,
    user_id         uuid NOT NULL REFERENCES users (id),
    role            text NOT NULL CHECK (role IN ('owner', 'moderator', 'member')),
    status          text NOT NULL CHECK (status IN ('joined', 'left', 'banned')),
    joined_at       timestamptz,
    left_at         timestamptz,
    PRIMARY KEY (club_id, user_id)
);

CREATE INDEX club_members_user_id_idx ON club_members (user_id);
-- The "last owner" guard counts these on every demotion and removal.
CREATE INDEX club_members_owners_idx ON club_members (club_id) WHERE role = 'owner' AND status = 'joined';

CREATE TABLE club_channels (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    club_id         uuid NOT NULL REFERENCES clubs (id) ON DELETE CASCADE,
    name            text NOT NULL,
    -- Who may post. An announcements channel is just 'moderators'.
    post_policy     text NOT NULL DEFAULT 'everyone' CHECK (post_policy IN ('everyone', 'moderators')),
    position        int NOT NULL DEFAULT 0,
    created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX club_channels_club_id_idx ON club_channels (club_id, position, created_at);

CREATE TABLE club_posts (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    channel_id      uuid NOT NULL REFERENCES club_channels (id) ON DELETE CASCADE,
    -- Denormalised so authorisation never needs to join back to the channel.
    club_id         uuid NOT NULL REFERENCES clubs (id) ON DELETE CASCADE,
    user_id         uuid REFERENCES users (id),
    body            text NOT NULL DEFAULT '',
    -- [{ "url": "...", "width": 1200, "height": 900, "mime": "image/jpeg" }]
    attachments     jsonb NOT NULL DEFAULT '[]'::jsonb,
    -- A scheduled ride announced in the feed: the post renders as a join card.
    ride_id         uuid REFERENCES rides (id) ON DELETE SET NULL,
    pinned_at       timestamptz,
    -- Soft delete: moderation should leave a trace, not a hole in the thread.
    deleted_at      timestamptz,
    created_at      timestamptz NOT NULL DEFAULT now(),
    edited_at       timestamptz
);

CREATE INDEX club_posts_channel_idx ON club_posts (channel_id, created_at DESC);
CREATE INDEX club_posts_pinned_idx ON club_posts (club_id, pinned_at DESC) WHERE pinned_at IS NOT NULL;
-- One feed card per ride, so re-announcing cannot duplicate it.
CREATE UNIQUE INDEX club_posts_ride_idx ON club_posts (ride_id) WHERE ride_id IS NOT NULL;

-- A ride can belong to a club. Club members join it without an invite code.
ALTER TABLE rides ADD COLUMN club_id uuid REFERENCES clubs (id) ON DELETE SET NULL;
CREATE INDEX rides_club_id_idx ON rides (club_id, starts_at DESC);

-- Same reasoning as 0002: nothing reaches these tables except the Go API.
ALTER TABLE clubs ENABLE ROW LEVEL SECURITY;
ALTER TABLE club_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE club_channels ENABLE ROW LEVEL SECURITY;
ALTER TABLE club_posts ENABLE ROW LEVEL SECURITY;
