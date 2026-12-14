-- Puts the columns back as 0013 declared them, so a rollback lands on a
-- schema the previous build can write to. The readings themselves are gone:
-- the up migration dropped them, and nothing on the phone kept a copy.
ALTER TABLE ride_sessions
    ADD COLUMN max_lean_left_deg  double precision CHECK (max_lean_left_deg IS NULL OR max_lean_left_deg BETWEEN 0 AND 65),
    ADD COLUMN max_lean_right_deg double precision CHECK (max_lean_right_deg IS NULL OR max_lean_right_deg BETWEEN 0 AND 65);
