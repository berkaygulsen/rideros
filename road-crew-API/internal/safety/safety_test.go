package safety

import (
	"context"
	"encoding/json"
	"errors"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/road-crew/api/internal/db/sqlcdb"
	"github.com/road-crew/api/internal/domain"
	"github.com/road-crew/api/internal/respect"
	"github.com/road-crew/api/internal/testdb"
)

type env struct {
	svc  *Service
	q    *sqlcdb.Queries
	pool *pgxpool.Pool
}

func setup(t *testing.T) env {
	t.Helper()
	pool := testdb.Pool(t)
	// No Live, no Push and no Users: this package's job is the ladder and the
	// links, and every fan-out is best-effort by construction. A test that
	// needed Redis to check that an escalation advances would be testing
	// Redis.
	return env{
		svc:  New(Deps{Pool: pool, FollowBaseURL: "https://example.test"}),
		q:    sqlcdb.New(pool),
		pool: pool,
	}
}

func wantReason(t *testing.T, err error, kind error, reason string) {
	t.Helper()
	if !errors.Is(err, kind) || domain.ReasonOf(err) != reason {
		t.Fatalf("want %v/%s, got %v (reason %q)", kind, reason, err, domain.ReasonOf(err))
	}
}

// ride makes a live solo ride, which is the shape this whole phase is about:
// one rider, nobody else on it, and an SOS that has to reach somebody anyway.
func (e env) ride(t *testing.T, owner uuid.UUID) uuid.UUID {
	t.Helper()
	id := uuid.New()
	if _, err := e.q.CreateRide(context.Background(), sqlcdb.CreateRideParams{
		ID:          id,
		Code:        id.String()[:8],
		OwnerID:     owner,
		Title:       "test",
		Visibility:  domain.VisibilitySolo,
		InviteToken: id.String(),
	}); err != nil {
		t.Fatalf("create ride: %v", err)
	}
	return id
}

func (e env) setStatus(t *testing.T, rideID uuid.UUID, status string) {
	t.Helper()
	_, err := e.pool.Exec(context.Background(), `UPDATE rides SET status = $2 WHERE id = $1`, rideID, status)
	if err != nil {
		t.Fatalf("set status: %v", err)
	}
}

// due drags an alert's next rung into the past, so the sweep can be tested
// without waiting a minute per rung.
func (e env) due(t *testing.T, alertID uuid.UUID) {
	t.Helper()
	_, err := e.pool.Exec(context.Background(),
		`UPDATE sos_alerts SET next_at = now() - interval '1 second' WHERE id = $1`, alertID)
	if err != nil {
		t.Fatalf("make due: %v", err)
	}
}

// --- the ladder -----------------------------------------------------------

// The whole point of this phase. Today's SOS goes to the members of a ride,
// which for a rider who set off alone is nobody at all. The ladder has to
// climb past that empty first rung on its own.
func TestSoloAlertClimbsPastTheEmptyGroup(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	rider := testdb.NewUser(t, e.pool)
	rideID := e.ride(t, rider)

	alert, err := e.svc.Raise(ctx, rider, RaiseInput{RideID: &rideID, Source: domain.SOSSourceCrash})
	if err != nil {
		t.Fatalf("raise: %v", err)
	}
	if alert.Stage != domain.SOSStageGroup {
		t.Fatalf("new alert is at stage %d, want the group", alert.Stage)
	}
	if alert.NextAt == nil {
		t.Fatal("a fresh alert has no next rung scheduled; it would never climb")
	}

	rungs := []int32{
		domain.SOSStageClub,
		domain.SOSStageContacts,
		// The volunteer pool, narrow ring then wide. They climb like every
		// other rung: the radius lives in the stage number, so widening and
		// climbing are the same operation and a restart mid-climb resumes at
		// the right ring. See domain.AngelRadiusKM.
		domain.SOSStageAngels,
		domain.SOSStageAngelsWide,
		domain.SOSStageDone,
	}
	for _, want := range rungs {
		e.due(t, alert.ID)
		if err := e.svc.sweep(ctx); err != nil {
			t.Fatalf("sweep: %v", err)
		}
		alert = e.get(t, alert.ID)
		if alert.Stage != want {
			t.Fatalf("after a sweep the alert is at stage %d, want %d", alert.Stage, want)
		}
	}
	// Out of rungs: nothing further is scheduled, so the sweep stops looking
	// at it rather than sending the contacts tier every five seconds forever.
	if alert.NextAt != nil {
		t.Fatalf("a finished ladder is still scheduled for %v", alert.NextAt)
	}
}

func (e env) get(t *testing.T, id uuid.UUID) sqlcdb.SosAlert {
	t.Helper()
	row, err := e.q.GetSOSAlert(context.Background(), id)
	if err != nil {
		t.Fatalf("get alert: %v", err)
	}
	return row
}

// One answer is enough. A friend saying "I am going" must stop the climb, or
// the rider's mother is woken up about a crash somebody is already at.
func TestAnswerStopsTheClimb(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	rider := testdb.NewUser(t, e.pool)
	friend := testdb.NewUser(t, e.pool)
	rideID := e.ride(t, rider)

	alert, err := e.svc.Raise(ctx, rider, RaiseInput{RideID: &rideID})
	if err != nil {
		t.Fatalf("raise: %v", err)
	}
	acked, err := e.svc.Ack(ctx, friend, alert.ID)
	if err != nil {
		t.Fatalf("ack: %v", err)
	}
	if acked.AckedBy == nil || *acked.AckedBy != friend {
		t.Fatalf("ack did not record who answered: %+v", acked.AckedBy)
	}
	if acked.NextAt != nil {
		t.Fatal("an answered alert is still scheduled to climb")
	}

	// The sweep only looks at rows with a next rung, and ack cleared it. The
	// database will not let anything put one back either, which is the belt
	// to the application logic's braces: an answered alert cannot be
	// rescheduled by a bug, a retry or a hand-written UPDATE.
	_, err = e.pool.Exec(ctx,
		`UPDATE sos_alerts SET next_at = now() - interval '1 second' WHERE id = $1`, alert.ID)
	if err == nil {
		t.Fatal("an answered alert was put back on the ladder")
	}
	if err := e.svc.sweep(ctx); err != nil {
		t.Fatalf("sweep: %v", err)
	}
	if got := e.get(t, alert.ID); got.Stage != domain.SOSStageGroup {
		t.Fatalf("an answered alert climbed to stage %d", got.Stage)
	}
}

// Two friends both tapping "I am coming" within a second of each other is not
// a race, and the second one has to be told the good news rather than an
// error that reads like a failure.
func TestSecondAnswerIsToldItIsAlreadyHandled(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	rider := testdb.NewUser(t, e.pool)
	first := testdb.NewUser(t, e.pool)
	second := testdb.NewUser(t, e.pool)
	rideID := e.ride(t, rider)

	alert, err := e.svc.Raise(ctx, rider, RaiseInput{RideID: &rideID})
	if err != nil {
		t.Fatalf("raise: %v", err)
	}
	if _, err := e.svc.Ack(ctx, first, alert.ID); err != nil {
		t.Fatalf("first ack: %v", err)
	}
	row, err := e.svc.Ack(ctx, second, alert.ID)
	wantReason(t, err, domain.ErrConflict, domain.ReasonAlertClosed)
	// The row comes back with it, so the second friend's screen can say who
	// is already on their way instead of showing a failure.
	if row.AckedBy == nil || *row.AckedBy != first {
		t.Fatal("the conflict did not carry the alert that caused it")
	}
}

// "Ben iyiyim" is the cancel path, and it may only be the rider's own.
func TestOnlyTheRiderCanSayTheyAreFine(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	rider := testdb.NewUser(t, e.pool)
	other := testdb.NewUser(t, e.pool)
	rideID := e.ride(t, rider)

	alert, err := e.svc.Raise(ctx, rider, RaiseInput{RideID: &rideID})
	if err != nil {
		t.Fatalf("raise: %v", err)
	}
	if _, err := e.svc.Resolve(ctx, other, alert.ID); err == nil {
		t.Fatal("a bystander cancelled somebody else's emergency")
	}
	resolved, err := e.svc.Resolve(ctx, rider, alert.ID)
	if err != nil {
		t.Fatalf("resolve: %v", err)
	}
	if resolved.ResolvedAt == nil || resolved.NextAt != nil {
		t.Fatalf("a cancelled alert is still climbing: %+v", resolved)
	}
}

// --- emergency contacts ---------------------------------------------------

func TestContactsAreCappedAndPrivate(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	rider := testdb.NewUser(t, e.pool)
	stranger := testdb.NewUser(t, e.pool)

	for i := 0; i < domain.MaxEmergencyContacts; i++ {
		if _, err := e.svc.AddContact(ctx, rider, ContactInput{Name: "Anne", Phone: "0532 111 22 33"}); err != nil {
			t.Fatalf("add contact %d: %v", i, err)
		}
	}
	_, err := e.svc.AddContact(ctx, rider, ContactInput{Name: "Bir daha", Phone: "0532 111 22 34"})
	wantReason(t, err, domain.ErrConflict, domain.ReasonContactLimit)

	mine, err := e.svc.ListContacts(ctx, rider)
	if err != nil {
		t.Fatalf("list: %v", err)
	}
	if len(mine) != domain.MaxEmergencyContacts {
		t.Fatalf("got %d contacts, want %d", len(mine), domain.MaxEmergencyContacts)
	}
	// Somebody else's list is empty, not forbidden: there is no path here
	// that takes a user id from a caller at all.
	theirs, err := e.svc.ListContacts(ctx, stranger)
	if err != nil {
		t.Fatalf("list stranger: %v", err)
	}
	if len(theirs) != 0 {
		t.Fatalf("a stranger can see %d of this rider's contacts", len(theirs))
	}
	// And a contact id alone is not permission to touch it.
	if err := e.svc.DeleteContact(ctx, stranger, mine[0].ID); err == nil {
		t.Fatal("a stranger deleted somebody else's emergency contact")
	}
}

// A phone number typed in gloves at a petrol station has spaces and a leading
// zero in it. Refusing that is how a safety feature ends up switched off.
func TestPhoneNumbersAreTakenAsTyped(t *testing.T) {
	e := setup(t)
	rider := testdb.NewUser(t, e.pool)
	for _, phone := range []string{"0532 111 22 33", "+90 532 111 22 33", "05321112233"} {
		row, err := e.svc.AddContact(context.Background(), rider, ContactInput{Name: "Anne", Phone: phone})
		if err != nil {
			t.Fatalf("%q was refused: %v", phone, err)
		}
		if row.Phone != phone {
			t.Fatalf("stored %q, want %q", row.Phone, phone)
		}
		if err := e.svc.DeleteContact(context.Background(), rider, row.ID); err != nil {
			t.Fatalf("cleanup: %v", err)
		}
	}
}

// --- follow links ---------------------------------------------------------

// The token is the whole credential, so the table must not hold it: a dump of
// follow_links has to be worthless.
func TestFollowTokenIsNeverStored(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	rider := testdb.NewUser(t, e.pool)
	rideID := e.ride(t, rider)
	e.setStatus(t, rideID, domain.StatusLive)

	link, err := e.svc.CreateFollow(ctx, rider, rideID, 0)
	if err != nil {
		t.Fatalf("create: %v", err)
	}
	if len(link.Token) < 40 {
		t.Fatalf("token is only %d characters; it is the whole credential", len(link.Token))
	}

	var stored []byte
	if err := e.pool.QueryRow(ctx, `SELECT token_hash FROM follow_links WHERE id = $1`, link.ID).Scan(&stored); err != nil {
		t.Fatalf("read back: %v", err)
	}
	if string(stored) == link.Token {
		t.Fatal("the token itself is in the database")
	}
	// It still has to resolve, or the hash would be pointless in the other
	// direction.
	if _, err := e.svc.Follow(ctx, link.Token); err != nil {
		t.Fatalf("the minted token does not open its own link: %v", err)
	}
}

// Expired, revoked, ended and never-existed are one answer, so a prober
// learns nothing from the difference.
func TestFollowLinkDies(t *testing.T) {
	e := setup(t)
	ctx := context.Background()

	t.Run("revoked", func(t *testing.T) {
		rider := testdb.NewUser(t, e.pool)
		rideID := e.ride(t, rider)
		e.setStatus(t, rideID, domain.StatusLive)
		link, err := e.svc.CreateFollow(ctx, rider, rideID, 0)
		if err != nil {
			t.Fatalf("create: %v", err)
		}
		if err := e.svc.RevokeFollow(ctx, rider, rideID); err != nil {
			t.Fatalf("revoke: %v", err)
		}
		_, err = e.svc.Follow(ctx, link.Token)
		wantReason(t, err, domain.ErrNotFound, domain.ReasonFollowNotFound)
	})

	t.Run("expired", func(t *testing.T) {
		rider := testdb.NewUser(t, e.pool)
		rideID := e.ride(t, rider)
		e.setStatus(t, rideID, domain.StatusLive)
		link, err := e.svc.CreateFollow(ctx, rider, rideID, 0)
		if err != nil {
			t.Fatalf("create: %v", err)
		}
		if _, err := e.pool.Exec(ctx,
			`UPDATE follow_links SET expires_at = now() - interval '1 minute' WHERE id = $1`, link.ID); err != nil {
			t.Fatalf("expire: %v", err)
		}
		_, err = e.svc.Follow(ctx, link.Token)
		wantReason(t, err, domain.ErrNotFound, domain.ReasonFollowNotFound)
	})

	t.Run("nonsense", func(t *testing.T) {
		_, err := e.svc.Follow(ctx, "not-a-token")
		wantReason(t, err, domain.ErrNotFound, domain.ReasonFollowNotFound)
	})

	// A ride that has ended still resolves -- the page has to be able to say
	// "she got there" -- but it carries no position. Where somebody stopped
	// is their home address about half the time.
	t.Run("ended ride keeps its last position off the page", func(t *testing.T) {
		rider := testdb.NewUser(t, e.pool)
		rideID := e.ride(t, rider)
		e.setStatus(t, rideID, domain.StatusLive)
		link, err := e.svc.CreateFollow(ctx, rider, rideID, 0)
		if err != nil {
			t.Fatalf("create: %v", err)
		}
		e.setStatus(t, rideID, domain.StatusEnded)
		view, err := e.svc.Follow(ctx, link.Token)
		if err != nil {
			t.Fatalf("follow: %v", err)
		}
		if !view.Finished {
			t.Fatal("an ended ride does not read as finished")
		}
		if view.Lat != nil || view.Lng != nil {
			t.Fatalf("an ended ride still reports a position: %v, %v", view.Lat, view.Lng)
		}
	})
}

// A link that outlives the journey by days is a tracking device, whoever set
// it up.
func TestFollowTTLIsCapped(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	rider := testdb.NewUser(t, e.pool)
	rideID := e.ride(t, rider)

	_, err := e.svc.CreateFollow(ctx, rider, rideID, domain.FollowMaxTTL+time.Hour)
	wantReason(t, err, domain.ErrInvalid, domain.ReasonInvalidField)

	link, err := e.svc.CreateFollow(ctx, rider, rideID, 0)
	if err != nil {
		t.Fatalf("default ttl: %v", err)
	}
	if left := time.Until(link.ExpiresAt); left > domain.FollowMaxTTL {
		t.Fatalf("the default link lives %v, past the ceiling", left)
	}
}

// --- black box ------------------------------------------------------------

func TestBlackBoxRefusesWhatIsNotARecording(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	rider := testdb.NewUser(t, e.pool)

	if _, err := e.svc.StoreBlackBox(ctx, rider, nil, nil, json.RawMessage(`[]`)); err == nil {
		t.Fatal("an empty recording was accepted")
	}
	if _, err := e.svc.StoreBlackBox(ctx, rider, nil, nil, json.RawMessage(`{"nope":1}`)); err == nil {
		t.Fatal("something that is not a list of samples was accepted")
	}

	// A sample with a position off the planet is a client bug, and storing it
	// would put a pin in the Gulf of Guinea on an insurance report.
	bad := json.RawMessage(`[{"t":0,"lat":999,"lng":0}]`)
	if _, err := e.svc.StoreBlackBox(ctx, rider, nil, nil, bad); err == nil {
		t.Fatal("an impossible position was accepted")
	}

	// The `lean` key is what a build from before the angle was removed still
	// sends. It is not a field any more and is simply not read -- an old
	// phone's recording still has to be storable, because the rider it
	// belongs to is the one having the crash.
	good := json.RawMessage(`[{"t":-1000,"lat":41.0,"lng":29.0,"speed":22.5,"lean":31.2},{"t":0,"lat":41.001,"lng":29.001,"speed":0}]`)
	row, err := e.svc.StoreBlackBox(ctx, rider, nil, nil, good)
	if err != nil {
		t.Fatalf("store: %v", err)
	}
	var back []Sample
	if err := json.Unmarshal(row.Samples, &back); err != nil {
		t.Fatalf("stored samples do not read back: %v", err)
	}
	if len(back) != 2 || back[0].Speed == nil || *back[0].Speed != 22.5 {
		t.Fatalf("the recording came back wrong: %+v", back)
	}
	if back[0].T != -1000 {
		t.Fatalf("the recording's clock came back wrong: %+v", back[0])
	}
}

// The recording goes with the alert in one request: a phone about to be
// underneath a motorcycle gets one chance to talk, not two.
func TestRaiseCarriesTheBlackBoxWithIt(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	rider := testdb.NewUser(t, e.pool)
	rideID := e.ride(t, rider)

	alert, err := e.svc.Raise(ctx, rider, RaiseInput{
		RideID:   &rideID,
		Source:   domain.SOSSourceCrash,
		BlackBox: json.RawMessage(`[{"t":0,"lat":41.0,"lng":29.0,"speed":0}]`),
	})
	if err != nil {
		t.Fatalf("raise: %v", err)
	}
	rows, err := e.svc.ListBlackBoxes(ctx, rider, &rideID, 10)
	if err != nil {
		t.Fatalf("list: %v", err)
	}
	if len(rows) != 1 || rows[0].AlertID == nil || *rows[0].AlertID != alert.ID {
		t.Fatalf("the recording is not attached to the alert: %+v", rows)
	}

	// And nobody else can read it.
	stranger := testdb.NewUser(t, e.pool)
	theirs, err := e.svc.ListBlackBoxes(ctx, stranger, &rideID, 10)
	if err != nil {
		t.Fatalf("list stranger: %v", err)
	}
	if len(theirs) != 0 {
		t.Fatalf("a stranger can read %d of this rider's recordings", len(theirs))
	}
}

// A recording that never uploaded must not stop the alert. The rider is on
// the floor; the insurance paperwork can wait.
func TestABadRecordingDoesNotStopTheAlert(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	rider := testdb.NewUser(t, e.pool)

	alert, err := e.svc.Raise(ctx, rider, RaiseInput{
		Source:   domain.SOSSourceCrash,
		BlackBox: json.RawMessage(`this is not json`),
	})
	if err != nil {
		t.Fatalf("a malformed recording killed the SOS: %v", err)
	}
	if alert.NextAt == nil {
		t.Fatal("the alert was raised but is not scheduled to climb")
	}
}

// --- telemetry ------------------------------------------------------------

// What the server learns about a rider's style is the score and the two
// counts behind it -- how often they grabbed the brakes and how often they
// snapped the throttle open. Both are things a rider should want fewer of.
// There is deliberately no lean angle here and no place to put one.
func TestTelemetryKeepsTheScoreAndTheCountsBehindIt(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	rider := testdb.NewUser(t, e.pool)
	rideID := e.ride(t, rider)

	err := e.svc.SetTelemetry(ctx, rider, rideID, Telemetry{
		Score:       72,
		HarshBrakes: 3,
		HarshAccels: 1,
	})
	if err != nil {
		t.Fatalf("set: %v", err)
	}
	row, err := e.svc.Telemetry(ctx, rider, rideID)
	if err != nil {
		t.Fatalf("get: %v", err)
	}
	if row.SafetyScore == nil || *row.SafetyScore != 72 {
		t.Fatalf("score came back as %v", row.SafetyScore)
	}
	if row.HarshBrakes == nil || *row.HarshBrakes != 3 {
		t.Fatalf("harsh brakes came back as %v", row.HarshBrakes)
	}
	if row.HarshAccels == nil || *row.HarshAccels != 1 {
		t.Fatalf("harsh accels came back as %v", row.HarshAccels)
	}
}

// A ride from before this feature has no score, and that has to read as "no
// score" rather than as nought, which would look like the worst ride ever
// recorded.
func TestNoTelemetryIsNullRatherThanZero(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	rider := testdb.NewUser(t, e.pool)
	rideID := e.ride(t, rider)

	row, err := e.svc.Telemetry(ctx, rider, rideID)
	if err != nil {
		t.Fatalf("get: %v", err)
	}
	if row.SafetyScore != nil {
		t.Fatalf("a ride with no telemetry reports a score of %v", *row.SafetyScore)
	}
}

// The telemetry write must not clobber the distance the history replay puts
// on the same row, in either order.
func TestTelemetryAndDistanceShareTheSessionRow(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	rider := testdb.NewUser(t, e.pool)
	rideID := e.ride(t, rider)

	// Telemetry arrives first, which is the awkward order: the phone reports
	// as the rider stops, before the server has written the session.
	if err := e.svc.SetTelemetry(ctx, rider, rideID, Telemetry{Score: 80}); err != nil {
		t.Fatalf("telemetry: %v", err)
	}
	ended := time.Now()
	if err := e.q.UpsertRideSession(ctx, sqlcdb.UpsertRideSessionParams{
		RideID:    rideID,
		UserID:    rider,
		StartedAt: ended.Add(-time.Hour),
		EndedAt:   &ended,
		DistanceM: 42_000,
		DurationS: 3600,
	}); err != nil {
		t.Fatalf("session: %v", err)
	}

	row, err := e.svc.Telemetry(ctx, rider, rideID)
	if err != nil {
		t.Fatalf("get: %v", err)
	}
	if row.SafetyScore == nil || *row.SafetyScore != 80 {
		t.Fatalf("the history write wiped the score: %v", row.SafetyScore)
	}
	var distance int32
	if err := e.pool.QueryRow(ctx,
		`SELECT distance_m FROM ride_sessions WHERE ride_id = $1 AND user_id = $2`,
		rideID, rider).Scan(&distance); err != nil {
		t.Fatalf("read distance: %v", err)
	}
	if distance != 42_000 {
		t.Fatalf("the telemetry write cost the ride its distance: %d", distance)
	}
}

// --- respect ---------------------------------------------------------------

// The one abuse this award is exposed to: raise an alert on a forecourt, then
// answer it from the same phone. The ack query already refuses a second
// answer, so an alert can only ever pay one person -- which makes "not
// yourself" the whole of what is left to check.
func TestAckOfOwnAlertEarnsNothing(t *testing.T) {
	pool := testdb.Pool(t)
	merit := respect.New(respect.Deps{Pool: pool})
	svc := New(Deps{Pool: pool, Respect: merit, FollowBaseURL: "https://example.test"})
	q := sqlcdb.New(pool)
	ctx := context.Background()

	rider := testdb.NewUser(t, pool)
	helper := testdb.NewUser(t, pool)

	mine, err := svc.Raise(ctx, rider, RaiseInput{Source: domain.SOSSourceManual})
	if err != nil {
		t.Fatalf("raise: %v", err)
	}
	if _, err := svc.Ack(ctx, rider, mine.ID); err != nil {
		t.Fatalf("ack own: %v", err)
	}
	u, err := q.GetUser(ctx, rider)
	if err != nil {
		t.Fatalf("get user: %v", err)
	}
	if u.Respect != 0 {
		t.Fatalf("answering your own SOS paid %d, want 0", u.Respect)
	}

	// Somebody else answering the next one is paid, once, however many times
	// the request is retried.
	theirs, err := svc.Raise(ctx, rider, RaiseInput{Source: domain.SOSSourceManual})
	if err != nil {
		t.Fatalf("raise: %v", err)
	}
	if _, err := svc.Ack(ctx, helper, theirs.ID); err != nil {
		t.Fatalf("ack: %v", err)
	}
	// A second ack is refused by the query, so the points cannot move again.
	_, _ = svc.Ack(ctx, helper, theirs.ID)

	h, err := q.GetUser(ctx, helper)
	if err != nil {
		t.Fatalf("get helper: %v", err)
	}
	if int(h.Respect) != domain.RespectPoints[domain.RespectSOSHelp] {
		t.Fatalf("helper: got %d, want %d", h.Respect, domain.RespectPoints[domain.RespectSOSHelp])
	}
}
