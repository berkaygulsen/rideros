UPDATE rides SET visibility = 'private' WHERE visibility = 'solo';
ALTER TABLE rides DROP CONSTRAINT IF EXISTS rides_visibility_check;
ALTER TABLE rides ADD CONSTRAINT rides_visibility_check
    CHECK (visibility IN ('public', 'private'));
