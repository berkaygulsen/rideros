-- What a rider is entitled to. Free is everything a group ride needs: voice,
-- the live map, SOS and history. Pro is what only the organiser feels --
-- today, keeping a club.
--
-- This is a cache of the subscription, not the subscription: when billing
-- arrives it gets its own table with receipts and renewal dates, and a webhook
-- writes this column. Reads happen on every club create, so they stay one row.
ALTER TABLE users
    ADD COLUMN plan text NOT NULL DEFAULT 'free' CHECK (plan IN ('free', 'pro'));
