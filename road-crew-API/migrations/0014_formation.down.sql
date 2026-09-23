DROP TABLE IF EXISTS corner_mark_passes;
DROP TABLE IF EXISTS corner_marks;
DROP INDEX IF EXISTS ride_members_duty_idx;
ALTER TABLE ride_members
    DROP COLUMN IF EXISTS checkin_lng,
    DROP COLUMN IF EXISTS checkin_lat,
    DROP COLUMN IF EXISTS checked_in_at,
    DROP COLUMN IF EXISTS duty;
