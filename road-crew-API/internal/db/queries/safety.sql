-- name: ListEmergencyContacts :many
SELECT * FROM emergency_contacts
WHERE user_id = $1
ORDER BY position ASC, created_at ASC;

-- name: CountEmergencyContacts :one
SELECT count(*)::int AS count
FROM emergency_contacts
WHERE user_id = $1;

-- name: CreateEmergencyContact :one
INSERT INTO emergency_contacts (user_id, name, phone, relation, contact_id, position)
VALUES ($1, $2, $3, $4, $5, $6)
RETURNING *;

-- name: UpdateEmergencyContact :one
-- The user_id in the WHERE is the authorisation: a contact id alone is not
-- permission to edit it, and the row simply does not exist for anyone else.
UPDATE emergency_contacts
SET name       = COALESCE(sqlc.narg('name'), name),
    phone      = COALESCE(sqlc.narg('phone'), phone),
    relation   = COALESCE(sqlc.narg('relation'), relation),
    position   = COALESCE(sqlc.narg('position'), position),
    updated_at = now()
WHERE id = sqlc.arg('id') AND user_id = sqlc.arg('user_id')
RETURNING *;

-- name: DeleteEmergencyContact :execrows
DELETE FROM emergency_contacts
WHERE id = $1 AND user_id = $2;

-- name: ListUserClubIDs :many
-- The second rung of the ladder: everyone the rider actually rides with,
-- rather than everyone within fifteen kilometres. A volunteer pool comes
-- later; club mates exist today and answer the phone.
SELECT club_id
FROM club_members
WHERE user_id = $1 AND status = 'joined';

-- --- alerts ---------------------------------------------------------------

-- name: CreateSOSAlert :one
-- next_at is the clock the ladder runs on: this alert has just gone to the
-- group, and unless somebody answers, the next rung is due in stage_s.
INSERT INTO sos_alerts (user_id, ride_id, source, lat, lng, note, stage, next_at)
VALUES ($1, $2, $3, $4, $5, $6, 0,
        now() + make_interval(secs => sqlc.arg('stage_s')::int))
RETURNING *;

-- name: GetSOSAlert :one
SELECT * FROM sos_alerts
WHERE id = $1;

-- name: ListDueSOSAlerts :many
-- Rungs that have come due. Locked so two API instances sweeping at the same
-- second cannot both send the club tier; a row another sweep already holds is
-- skipped rather than waited for, because it is being dealt with.
SELECT * FROM sos_alerts
WHERE next_at IS NOT NULL AND next_at <= now()
ORDER BY next_at ASC
LIMIT $1
FOR UPDATE SKIP LOCKED;

-- name: AdvanceSOSAlert :one
-- Moves to the next rung. next_at goes null on the last one, which is how the
-- ladder stops without anything having to remember that it did.
UPDATE sos_alerts
SET stage   = sqlc.arg('stage'),
    next_at = sqlc.narg('next_at')
WHERE id = sqlc.arg('id')
  AND acked_at IS NULL
  AND resolved_at IS NULL
RETURNING *;

-- name: AckSOSAlert :one
-- "I am on my way." The first answer wins and stops the climb; a second one
-- changes nothing, so two friends both tapping it is not a race.
UPDATE sos_alerts
SET acked_at = now(),
    acked_by = sqlc.arg('acked_by'),
    next_at  = NULL
WHERE id = sqlc.arg('id')
  AND acked_at IS NULL
  AND resolved_at IS NULL
RETURNING *;

-- name: ResolveSOSAlert :one
-- The rider themselves: "I am fine." Only they can say it, which is why
-- user_id is in the WHERE and not just checked in Go.
UPDATE sos_alerts
SET resolved_at = now(),
    next_at     = NULL
WHERE id = sqlc.arg('id')
  AND user_id = sqlc.arg('user_id')
  AND resolved_at IS NULL
RETURNING *;

-- name: GetSOSAlertForViewer :one
-- One alert, read by somebody who is not the rider it belongs to.
--
-- This is the privacy rule of the volunteer rung, and it is a WHERE clause
-- rather than a check in Go on purpose. A volunteer is woken by a push that
-- carries an alert id and a rough direction and NO coordinates. Tapping "I am
-- coming" acks the alert; only then does acked_by match and only then does
-- this query return a row with lat and lng in it. Every other volunteer who
-- was woken for the same alert reads nothing, forever: the first answer wins,
-- and the eighteen riders who did not answer never learn where the casualty
-- is. A rider who was never called at all is not in sos_volunteer_pings and
-- gets nothing either way.
SELECT
    a.*,
    -- The rider's own name, for the screen the volunteer is about to look at.
    u.display_name,
    u.username
FROM sos_alerts a
INNER JOIN users u ON u.id = a.user_id
WHERE a.id = sqlc.arg('id')
  AND (
      a.user_id = sqlc.arg('viewer')
      OR a.acked_by = sqlc.arg('viewer')
  );

-- name: ListRecentSOSAlerts :many
SELECT * FROM sos_alerts
WHERE user_id = $1
ORDER BY created_at DESC
LIMIT $2;

-- --- black box ------------------------------------------------------------

-- name: InsertBlackBox :one
INSERT INTO black_boxes (alert_id, user_id, ride_id, samples)
VALUES ($1, $2, $3, $4)
RETURNING *;

-- name: ListBlackBoxes :many
-- A rider's own recordings, newest first, optionally narrowed to one ride so
-- the ride summary can offer the export next to the track it belongs to.
SELECT * FROM black_boxes
WHERE user_id = $1
  AND (sqlc.narg('ride_id')::uuid IS NULL OR ride_id = sqlc.narg('ride_id'))
ORDER BY created_at DESC
LIMIT $2;

-- name: DeleteOldBlackBoxes :execrows
-- A crash recording has a shelf life. See domain.BlackBoxRetention for why it
-- is two years and not "until the account is deleted".
DELETE FROM black_boxes
WHERE created_at < now() - make_interval(days => sqlc.arg('max_age_days')::int);

-- --- follow links ---------------------------------------------------------

-- name: CreateFollowLink :one
INSERT INTO follow_links (user_id, ride_id, token_hash, expires_at)
VALUES ($1, $2, $3, now() + make_interval(secs => sqlc.arg('ttl_s')::int))
RETURNING *;

-- name: GetFollowTarget :one
-- Everything the public page is allowed to know, in one read: whether the
-- link is still alive, whose it is, and whether the journey is still running.
-- Nothing about the rider beyond a display name -- no username to search for,
-- no avatar, no other rides.
SELECT
    f.id,
    f.user_id,
    f.ride_id,
    f.expires_at,
    u.display_name,
    u.username,
    r.title,
    r.status
FROM follow_links f
INNER JOIN users u ON u.id = f.user_id
INNER JOIN rides r ON r.id = f.ride_id
WHERE f.token_hash = $1
  AND f.revoked_at IS NULL
  AND f.expires_at > now();

-- name: ListFollowLinks :many
SELECT * FROM follow_links
WHERE user_id = $1
  AND revoked_at IS NULL
  AND expires_at > now()
ORDER BY created_at DESC;

-- name: RevokeRideFollowLinks :execrows
-- Kills every link this rider has out on this ride.
--
-- One button rather than a list with a cross beside each row: a rider in
-- gloves who wants to stop being followed wants it to stop, not to audit
-- which of three links is the one their brother has. The ride's own status is
-- the backstop -- an ended ride reports nothing whatever its links say -- but
-- a rider who changed their mind mid-journey needs this to be immediate.
UPDATE follow_links
SET revoked_at = now()
WHERE ride_id = $1 AND user_id = $2 AND revoked_at IS NULL;

-- name: DeleteExpiredFollowLinks :execrows
-- Housekeeping. Every read already checks the clock, so a row left here is
-- inert, only untidy -- and a dead token nobody can use is still a token.
DELETE FROM follow_links
WHERE expires_at < now() - make_interval(days => sqlc.arg('grace_days')::int);

-- --- ride telemetry -------------------------------------------------------

-- name: SetRideTelemetry :exec
-- How the ride was ridden. Inserts rather than updates because the phone
-- reports this as the rider stops, which can land before the server has
-- written the session row from the track.
--
-- started_at is only used when this arrives first; the real one overwrites it
-- moments later. The telemetry columns are never touched by that write, and
-- distance stays at zero here so the GREATEST in UpsertRideSession keeps
-- whichever number is real.
INSERT INTO ride_sessions (
    ride_id, user_id, started_at,
    safety_score, harsh_brakes, harsh_accels
)
VALUES ($1, $2, now(), $3, $4, $5)
ON CONFLICT (ride_id, user_id) DO UPDATE
SET safety_score = EXCLUDED.safety_score,
    harsh_brakes = EXCLUDED.harsh_brakes,
    harsh_accels = EXCLUDED.harsh_accels;

-- name: GetRideTelemetry :one
SELECT safety_score, harsh_brakes, harsh_accels
FROM ride_sessions
WHERE ride_id = $1 AND user_id = $2;
