ALTER TABLE bikes
    DROP COLUMN IF EXISTS filled_at_m,
    DROP COLUMN IF EXISTS consumption_l_100km,
    DROP COLUMN IF EXISTS tank_l;
DROP TABLE IF EXISTS hazard_votes;
DROP TABLE IF EXISTS hazards;
