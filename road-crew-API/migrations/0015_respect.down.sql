ALTER TABLE ride_sessions DROP COLUMN IF EXISTS max_speed_ms;
DROP TABLE IF EXISTS badges;
DROP TABLE IF EXISTS respect_events;
ALTER TABLE users
    DROP COLUMN IF EXISTS board_opt_in,
    DROP COLUMN IF EXISTS novice,
    DROP COLUMN IF EXISTS respect;
