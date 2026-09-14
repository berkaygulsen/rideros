DROP INDEX IF EXISTS rides_reminder_idx;
ALTER TABLE rides DROP COLUMN IF EXISTS reminder_sent_at;
DROP TABLE IF EXISTS ride_schedules;
ALTER TABLE users DROP COLUMN IF EXISTS plan_expires_at;
