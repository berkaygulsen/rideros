-- Reporting and blocking: what an app with a feed has to have before a store
-- will carry it, and what a club needs before the first argument.
--
-- The two halves answer different questions. A report is a message to us: a
-- rider says this post crosses a line and someone has to look. A block is a
-- message to the app: this person's words are not to reach me again, and it
-- takes effect immediately without anyone reviewing anything.

CREATE TABLE reports (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    reporter_id     uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    -- Polymorphic on purpose, and therefore without a foreign key: the target
    -- is a row in club_posts or club_post_comments depending on the kind, and
    -- one column cannot reference both. The API checks the target exists
    -- before inserting, and the target's own soft delete is what keeps a
    -- report readable after the content is removed -- which is exactly when a
    -- report is most worth reading.
    target_kind     text NOT NULL CHECK (target_kind IN ('post', 'comment')),
    target_id       uuid NOT NULL,
    -- A short fixed list, mirrored by constants in internal/domain so the
    -- client and the server cannot drift apart.
    reason          text NOT NULL CHECK (reason IN (
        'spam', 'harassment', 'hate', 'sexual', 'violence', 'other'
    )),
    -- Optional free text. Empty rather than null: nobody branches on the
    -- difference between "left blank" and "not offered".
    note            text NOT NULL DEFAULT '',
    created_at      timestamptz NOT NULL DEFAULT now(),
    -- One report per person per thing. Unlike a like, a report is a statement
    -- rather than a toggle, so the second one is refused rather than silently
    -- swallowed: a count on this table has to mean "N different riders", not
    -- "N taps". The API turns the violation into `already_reported`, which
    -- the app can show as the same confirmation.
    CONSTRAINT reports_once_per_target UNIQUE (reporter_id, target_kind, target_id)
);

-- The read that matters when someone looks at a queue: everything filed
-- against one piece of content, newest first.
CREATE INDEX reports_target_idx ON reports (target_kind, target_id, created_at DESC);

CREATE TABLE user_blocks (
    -- Who stopped seeing whom. One-directional: blocking is not a mutual
    -- state, and the blocked rider is never told.
    blocker_id      uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    blocked_id      uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    created_at      timestamptz NOT NULL DEFAULT now(),
    -- The composite key is the whole uniqueness rule, as it is for likes:
    -- blocking twice is the same as blocking once.
    PRIMARY KEY (blocker_id, blocked_id),
    -- Blocking yourself would empty your own feed. Refused in the service
    -- too, with a reason the app can show; this is the backstop.
    CONSTRAINT user_blocks_not_self CHECK (blocker_id <> blocked_id)
);

-- Every feed query asks "which authors has this viewer blocked?", so the
-- primary key's leading column already serves it. The reverse -- "who blocked
-- this rider?" -- is only needed when an account is deleted, and the cascade
-- handles that.

-- Same reasoning as 0002: nothing reaches these tables except the Go API.
-- A block list in particular is the sort of thing that must never be readable
-- by the person blocked.
ALTER TABLE reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_blocks ENABLE ROW LEVEL SECURITY;
