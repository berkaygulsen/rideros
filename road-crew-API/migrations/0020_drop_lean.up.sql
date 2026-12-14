-- The lean angle comes out of the product.
--
-- It was the one number in here that measured going quickly, and a number a
-- rider can see is a number a rider rides towards. Telling somebody they got
-- to 38 degrees on Sunday is an invitation to find 40 next weekend, on the
-- same public road, with the same oncoming traffic. Nothing else in this
-- schema works that way -- the segment board ranks smoothness and refuses to
-- record a time, and ride_sessions keeps harsh braking and harsh acceleration
-- because those are the things a rider should want fewer of.
--
-- Dropped rather than left to rot. The columns arrived in 0013, the table is
-- new and holds almost nothing, and a column nobody writes is a column
-- somebody wires a chart to in two years.
--
-- Crash detection, the black box, the graduated SOS and the smoothness score
-- are untouched: they are the feedback that keeps a rider alive rather than
-- the feedback that eggs them on.
ALTER TABLE ride_sessions
    DROP COLUMN IF EXISTS max_lean_right_deg,
    DROP COLUMN IF EXISTS max_lean_left_deg;

-- The black box's jsonb samples carried a `lean` key alongside {t, lat, lng,
-- speed}. New recordings do not write one; old ones keep whatever they have,
-- because rewriting the minute before somebody's crash to tidy a schema is
-- not a trade worth making. The server stopped reading the key in this same
-- change, so it is inert either way.
