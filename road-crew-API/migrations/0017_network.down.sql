ALTER TABLE users DROP COLUMN IF EXISTS pro_grant_until;
DROP TABLE IF EXISTS club_credit_events;
ALTER TABLE clubs DROP COLUMN IF EXISTS pro_credits;
DROP TABLE IF EXISTS partner_reviews;
DROP TABLE IF EXISTS partner_calls;
DROP TABLE IF EXISTS partners;
-- Alerts that had climbed past the old ceiling would break the restored
-- CHECK, so they are pulled back to the last rung the old ladder had.
UPDATE sos_alerts SET stage = 3 WHERE stage > 3;
ALTER TABLE sos_alerts DROP CONSTRAINT IF EXISTS sos_alerts_stage_check;
ALTER TABLE sos_alerts ADD CONSTRAINT sos_alerts_stage_check CHECK (stage BETWEEN 0 AND 3);
DROP TABLE IF EXISTS sos_volunteer_pings;
DROP TABLE IF EXISTS road_angels;
