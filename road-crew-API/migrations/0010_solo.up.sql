-- A ride with one rider and no invite. Everything else about it -- track,
-- history, SOS -- is an ordinary ride, so it stays in the same table instead
-- of growing a second one.
ALTER TABLE rides DROP CONSTRAINT IF EXISTS rides_visibility_check;
ALTER TABLE rides ADD CONSTRAINT rides_visibility_check
    CHECK (visibility IN ('public', 'private', 'solo'));
