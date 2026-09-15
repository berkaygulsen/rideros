-- Likes and comments: the two things a feed needs before people start using
-- it as one. A like is the cheap acknowledgement that stops every post
-- collecting five "+1" comments; a comment is the thread itself.

CREATE TABLE club_post_likes (
    post_id         uuid NOT NULL REFERENCES club_posts (id) ON DELETE CASCADE,
    -- Cascading here is what makes liking twice a no-op rather than a row to
    -- clean up: the composite key below is the whole uniqueness rule.
    user_id         uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    created_at      timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (post_id, user_id)
);

-- "Did I like this?" is answered per viewer on every feed page.
CREATE INDEX club_post_likes_user_idx ON club_post_likes (user_id);

CREATE TABLE club_post_comments (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    post_id         uuid NOT NULL REFERENCES club_posts (id) ON DELETE CASCADE,
    user_id         uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    body            text NOT NULL,
    created_at      timestamptz NOT NULL DEFAULT now(),
    -- Soft delete, for the same reason club_posts has one: moderation should
    -- leave a trace rather than a hole in the thread.
    deleted_at      timestamptz
);

-- Oldest first, which is how a comment thread reads.
CREATE INDEX club_post_comments_post_idx ON club_post_comments (post_id, created_at)
    WHERE deleted_at IS NULL;

-- Same reasoning as 0002: nothing reaches these tables except the Go API.
ALTER TABLE club_post_likes ENABLE ROW LEVEL SECURITY;
ALTER TABLE club_post_comments ENABLE ROW LEVEL SECURITY;
