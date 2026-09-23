ALTER TABLE ride_sessions
    DROP COLUMN IF EXISTS max_lean_right_deg,
    DROP COLUMN IF EXISTS max_lean_left_deg,
    DROP COLUMN IF EXISTS harsh_accels,
    DROP COLUMN IF EXISTS harsh_brakes,
    DROP COLUMN IF EXISTS safety_score;
DROP TABLE IF EXISTS follow_links;
DROP TABLE IF EXISTS black_boxes;
DROP TABLE IF EXISTS sos_alerts;
DROP TABLE IF EXISTS emergency_contacts;
