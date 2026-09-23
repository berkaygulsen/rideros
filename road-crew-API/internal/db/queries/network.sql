-- The volunteer pool, the partner network and the club till: everything in
-- 0017_network.

-- --- road angels ----------------------------------------------------------

-- name: GetRoadAngel :one
SELECT * FROM road_angels
WHERE user_id = $1;

-- name: EnableRoadAngel :one
-- The row is the opt-in, so this is the switch. ON CONFLICT DO UPDATE rather
-- than DO NOTHING so that RETURNING always has a row to return; nothing about
-- the position is touched, because switching the feature on again should not
-- resurrect a position from three months ago.
INSERT INTO road_angels (user_id)
VALUES ($1)
ON CONFLICT (user_id) DO UPDATE SET updated_at = now()
RETURNING *;

-- name: DisableRoadAngel :execrows
-- Opting out is a delete, not a flag. A volunteer who switches this off wants
-- their last position gone, and a boolean would leave it sitting there.
DELETE FROM road_angels
WHERE user_id = $1;

-- name: SetRoadAngelPosition :one
-- Refreshes the coarse square. Only ever called with coordinates the service
-- has already rounded; the rounding is not done here because a CHECK cannot
-- express it and a trigger would hide it.
--
-- WHERE nothing: the primary key does the work, and a rider who has opted out
-- has no row, so this updates nothing and the caller learns that from
-- pgx.ErrNoRows rather than by asking first.
UPDATE road_angels
SET lat = $2, lng = $3, seen_at = now(), updated_at = now()
WHERE user_id = $1
RETURNING *;

-- name: ListRoadAngelsInBox :many
-- Candidates for one rung of the ladder.
--
-- The box narrows; the true distance is measured in Go on what survives, the
-- same split as ListHazardsInBox. Already-pinged volunteers are excluded here
-- rather than filtered afterwards, because the widened ring contains the
-- narrow one and without this every volunteer inside 5 km is woken twice.
--
-- Ordered by latitude rather than by distance: sorting by distance needs
-- trigonometry the index cannot help with, and the caller sorts the few
-- hundred rows it gets anyway.
SELECT a.user_id, a.lat, a.lng, a.seen_at
FROM road_angels a
WHERE a.lat IS NOT NULL
  AND a.lng IS NOT NULL
  AND a.lat BETWEEN sqlc.arg('min_lat')::float8 AND sqlc.arg('max_lat')::float8
  AND a.lng BETWEEN sqlc.arg('min_lng')::float8 AND sqlc.arg('max_lng')::float8
  AND a.seen_at > now() - make_interval(secs => sqlc.arg('stale_s')::int)
  AND a.user_id <> sqlc.arg('except_user')
  AND NOT EXISTS (
      SELECT 1 FROM sos_volunteer_pings p
      WHERE p.alert_id = sqlc.arg('alert_id') AND p.user_id = a.user_id
  )
ORDER BY a.lat
LIMIT sqlc.arg('lim');

-- name: RecordVolunteerPing :execrows
-- Remembers that this volunteer has been woken for this alert. ON CONFLICT
-- DO NOTHING so two sweeps racing on the same alert cannot push twice.
INSERT INTO sos_volunteer_pings (alert_id, user_id, radius_km)
VALUES ($1, $2, $3)
ON CONFLICT (alert_id, user_id) DO NOTHING;

-- name: ListVolunteerPings :many
-- Everyone who was woken for one alert. Read by the all-clear: a volunteer
-- who has turned their bike round for somebody who turned out to be fine has
-- to be told, or they ride eight kilometres to an empty hard shoulder and
-- never tap "I am coming" again.
SELECT user_id FROM sos_volunteer_pings
WHERE alert_id = $1;

-- --- partners -------------------------------------------------------------

-- name: GetPartner :one
SELECT * FROM partners
WHERE id = $1 AND active;

-- name: ListPartnersInBox :many
-- Nearby, by box, exactly as the hazard map does it. A partner with no
-- coordinates (a mobile tow operator covering a province) is not here; they
-- are found by city instead.
SELECT * FROM partners
WHERE active
  AND lat IS NOT NULL AND lng IS NOT NULL
  AND lat BETWEEN sqlc.arg('min_lat')::float8 AND sqlc.arg('max_lat')::float8
  AND lng BETWEEN sqlc.arg('min_lng')::float8 AND sqlc.arg('max_lng')::float8
  AND (sqlc.narg('kind')::text IS NULL OR kind = sqlc.narg('kind'))
ORDER BY verified DESC, lat
LIMIT sqlc.arg('lim');

-- name: ListPartnersInCity :many
-- The fallback, and the only way to reach a partner with no pin. Case- and
-- accent-insensitive would need a collation; ILIKE on a short label is
-- cheaper than getting that wrong.
SELECT * FROM partners
WHERE active
  AND city ILIKE sqlc.arg('city')
  AND (sqlc.narg('kind')::text IS NULL OR kind = sqlc.narg('kind'))
ORDER BY verified DESC, rating_count DESC, name
LIMIT sqlc.arg('lim');

-- name: RecordPartnerCall :one
INSERT INTO partner_calls (partner_id, user_id, bike_id, bike_text, lat, lng, note)
VALUES ($1, $2, $3, $4, $5, $6, $7)
RETURNING *;

-- name: HasCalledPartner :one
-- The review gate. A rating from somebody who never rang the shop is a rating
-- about something else.
SELECT EXISTS (
    SELECT 1 FROM partner_calls
    WHERE partner_id = $1 AND user_id = $2
)::bool AS called;

-- name: CountRecentPartnerCalls :one
-- One rider, one partner, lately. The throttle: a stranded rider tapping the
-- button four times in a panic is one call, not four rows and four pushes.
SELECT count(*)::int AS count
FROM partner_calls
WHERE partner_id = $1
  AND user_id = $2
  AND created_at > now() - make_interval(secs => sqlc.arg('window_s')::int);

-- name: UpsertPartnerReview :one
-- One review per rider per partner, replaced rather than added to: a rating
-- that can be stacked is a rating the loudest customer owns.
--
-- The caller reads GetMyPartnerReviewForUpdate first, inside the same
-- transaction, so it knows whether this is a first review (count goes up by
-- one) or a change of mind (count stays, sum moves by the difference).
INSERT INTO partner_reviews (partner_id, user_id, rating, paid_try, quote_held, body)
VALUES (
    sqlc.arg('partner_id'), sqlc.arg('user_id'), sqlc.arg('rating'),
    sqlc.narg('paid_try'), sqlc.narg('quote_held'), sqlc.arg('body')
)
ON CONFLICT (partner_id, user_id) DO UPDATE
SET rating     = EXCLUDED.rating,
    paid_try   = EXCLUDED.paid_try,
    quote_held = EXCLUDED.quote_held,
    body       = EXCLUDED.body,
    updated_at = now()
RETURNING *;

-- name: GetMyPartnerReviewForUpdate :one
-- Locked, so two devices submitting a rating at the same second cannot both
-- read "no previous review" and both add one to the count.
SELECT * FROM partner_reviews
WHERE partner_id = $1 AND user_id = $2
FOR UPDATE;

-- name: MovePartnerRating :one
-- The cached total, moved by a difference rather than recounted. Same shape
-- as users.respect: the reviews are the ledger, these two columns are the
-- derived answer, and both move inside one transaction.
UPDATE partners
SET rating_sum   = rating_sum + sqlc.arg('sum_delta'),
    rating_count = rating_count + sqlc.arg('count_delta'),
    updated_at   = now()
WHERE id = sqlc.arg('id')
RETURNING *;

-- name: ListPartnerReviews :many
-- Public, with a name attached: an anonymous price report is a rumour.
SELECT r.id, r.rating, r.paid_try, r.quote_held, r.body, r.created_at,
       u.username, u.display_name, u.avatar_url
FROM partner_reviews r
INNER JOIN users u ON u.id = r.user_id
WHERE r.partner_id = $1
ORDER BY r.created_at DESC
LIMIT $2;

-- name: GetMyPartnerReview :one
SELECT * FROM partner_reviews
WHERE partner_id = $1 AND user_id = $2;

-- --- the club till --------------------------------------------------------

-- name: AddClubCreditEvent :one
-- One line in the ledger. ON CONFLICT DO NOTHING, so a replayed join or a
-- retried grant returns no row and the caller leaves the balance alone --
-- exactly the respect_events bargain, and the whole of the double-count
-- defence.
INSERT INTO club_credit_events (club_id, delta, kind, source_key, user_id)
VALUES ($1, $2, $3, $4, $5)
ON CONFLICT (club_id, kind, source_key) DO NOTHING
RETURNING *;

-- name: MoveClubCredits :one
-- The cached balance. The CHECK (pro_credits >= 0) on the column is what
-- makes overspending impossible rather than merely unlikely: two grants
-- racing for the last credit, one of them fails on the constraint and its
-- whole transaction -- ledger line included -- rolls back.
UPDATE clubs
SET pro_credits = pro_credits + sqlc.arg('delta'),
    updated_at  = now()
WHERE id = sqlc.arg('id')
RETURNING *;

-- name: CountClubCreditsEarnedSince :one
-- What the monthly cap reads. Joins only: spending does not count against
-- what a club may earn.
SELECT COALESCE(sum(delta), 0)::int AS earned
FROM club_credit_events
WHERE club_id = $1
  AND kind = 'join'
  AND created_at > now() - make_interval(days => sqlc.arg('days')::int);

-- name: ListClubCreditEvents :many
SELECT e.*, u.username, u.display_name
FROM club_credit_events e
LEFT JOIN users u ON u.id = e.user_id
WHERE e.club_id = $1
ORDER BY e.created_at DESC
LIMIT $2;

-- name: GrantProUntil :one
-- Extends a rider's granted Pro, never shortens it.
--
-- GREATEST of now() and what is already there, so a member who has three
-- weeks left gets four weeks and one day rather than being reset to a month
-- from today. The store's own columns are not touched here and never are:
-- billing.Sync owns those and would overwrite anything written to them.
UPDATE users
SET pro_grant_until = GREATEST(now(), COALESCE(pro_grant_until, now()))
                      + make_interval(days => sqlc.arg('days')::int),
    updated_at      = now()
WHERE id = sqlc.arg('id')
RETURNING *;
