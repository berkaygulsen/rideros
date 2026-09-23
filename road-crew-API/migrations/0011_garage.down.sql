ALTER TABLE notifications DROP COLUMN IF EXISTS bike_id;
DROP TABLE IF EXISTS bike_expenses;
DROP TABLE IF EXISTS bike_reminders;
DROP TABLE IF EXISTS bikes;
ALTER TABLE ride_sessions DROP COLUMN IF EXISTS odometer_applied;
