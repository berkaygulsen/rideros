-- Lock the tables away from Supabase's REST API.
--
-- The mobile app ships the Supabase publishable key, so anyone can extract it
-- and call PostgREST directly. Every read and write in this product goes
-- through the Go API instead, which connects as the table owner and therefore
-- bypasses RLS. Enabling RLS with no policies leaves the anon and
-- authenticated roles with no access at all, which is exactly what we want.
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE rides ENABLE ROW LEVEL SECURITY;
ALTER TABLE ride_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE ride_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE ride_routes ENABLE ROW LEVEL SECURITY;
ALTER TABLE ride_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE schema_migrations ENABLE ROW LEVEL SECURITY;
