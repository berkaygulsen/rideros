-- Phase 7, and the only table the website writes to.
--
-- Two forms on the marketing site land here: a business that wants to be in
-- the partner network (0017_network's `partners`), and a club or creator that
-- wants the club credit code (0017_network's `club_credit_events`). Both are
-- the same shape -- somebody's name, how to reach them, and a paragraph -- so
-- they are one table with a `kind`, not two tables that would drift apart.
--
-- What this table is NOT: a self-service directory. Nothing here is ever read
-- by a rider and nothing here becomes a `partners` row by itself. A row is an
-- inbox item; somebody rings the number, and only then does a partner row get
-- written by hand. See the head of 0017: a directory anybody can add
-- themselves to is a directory of whoever wanted to be in it most, and the
-- one thing a rider on a hard shoulder cannot afford is a listing that was
-- bought.
--
-- There is no user_id. The applicant has no account -- that is the whole
-- point of the form -- so this is the one place in the product holding a name
-- and a phone number that belongs to nobody. KVKK: collected for this
-- application only, named as such in the aydınlatma metni, and the lengths
-- below are the whole of what can be stored.
CREATE TABLE applications (
    id      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    -- 'partner'   a business: tow, service, gear, tyre
    -- 'affiliate' a club or a creator after the club credit code
    kind    text NOT NULL CHECK (kind IN ('partner', 'affiliate')),
    -- For 'partner' one of partner.ValidKind -- the same four strings as
    -- partners.kind, so an accepted application is a copy, not a mapping.
    -- For 'affiliate' it is 'club' or 'creator'. Validated in Go rather than
    -- here, because the two sets depend on kind and a CHECK spanning both
    -- would have to be rewritten every time either moves.
    category text NOT NULL CHECK (length(btrim(category)) BETWEEN 1 AND 40),
    name    text NOT NULL CHECK (length(btrim(name)) BETWEEN 2 AND 120),
    -- Empty for a creator applying as themselves.
    company text NOT NULL DEFAULT '' CHECK (length(company) <= 120),
    -- Plain text, like partners.city: a tow operator says "Bolu", not a
    -- coordinate, and this is a label rather than a join.
    city    text NOT NULL DEFAULT '' CHECK (length(city) <= 80),
    -- Free text, same reasoning as partners.phone: a number refused for
    -- having a space in it is a number that never gets rung.
    phone   text NOT NULL DEFAULT '' CHECK (length(phone) <= 32),
    email   text NOT NULL CHECK (length(btrim(email)) BETWEEN 5 AND 160),
    note    text NOT NULL DEFAULT '' CHECK (length(note) <= 1000),
    created_at timestamptz NOT NULL DEFAULT now()
);

-- The only query there will ever be: "what came in, newest first", filtered
-- by which form it came from.
CREATE INDEX applications_kind_idx ON applications (kind, created_at DESC);

-- Same reasoning as 0002: no policies, so PostgREST can reach none of it.
-- This one matters more than most -- it is unauthenticated personal data.
ALTER TABLE applications ENABLE ROW LEVEL SECURITY;
