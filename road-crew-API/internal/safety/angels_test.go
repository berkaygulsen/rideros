package safety

import (
	"context"
	"math"
	"testing"

	"github.com/google/uuid"
	"github.com/road-crew/api/internal/db/sqlcdb"
	"github.com/road-crew/api/internal/domain"
	"github.com/road-crew/api/internal/respect"
	"github.com/road-crew/api/internal/testdb"
)

// The ring widens, and it widens in one place. If the radius ever stops
// living in the stage number this is the test that says so.
func TestTheRingWidensWithTheRung(t *testing.T) {
	cases := []struct {
		stage  int
		want   float64
		isRing bool
	}{
		{domain.SOSStageGroup, 0, false},
		{domain.SOSStageClub, 0, false},
		{domain.SOSStageContacts, 0, false},
		{domain.SOSStageAngels, 5, true},
		{domain.SOSStageAngelsWide, 15, true},
		{domain.SOSStageDone, 0, false},
	}
	for _, c := range cases {
		got, ok := domain.AngelRadiusKM(c.stage)
		if ok != c.isRing {
			t.Fatalf("stage %d: volunteer rung %v, want %v", c.stage, ok, c.isRing)
		}
		if got != c.want {
			t.Fatalf("stage %d: radius %v km, want %v", c.stage, got, c.want)
		}
	}
	// The ordering is the product decision: strangers last, and only one
	// widening. A build that reversed these would wake the whole province
	// before it woke the rider's own club.
	if domain.SOSStageAngels <= domain.SOSStageContacts {
		t.Fatal("volunteers are being woken before the rider's own emergency contacts")
	}
	narrow, _ := domain.AngelRadiusKM(domain.SOSStageAngels)
	wide, _ := domain.AngelRadiusKM(domain.SOSStageAngelsWide)
	if narrow >= wide {
		t.Fatalf("the second ring (%v km) is not wider than the first (%v km)", wide, narrow)
	}
}

// A stored volunteer position is a square, not a point. The rounding happens
// on the server because a client is not something to trust with somebody
// else's privacy guarantee, and this is the test that keeps it there.
func TestAVolunteersPositionIsStoredCoarse(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	angel := testdb.NewUser(t, e.pool)

	if _, err := e.svc.EnableAngel(ctx, angel); err != nil {
		t.Fatalf("enable: %v", err)
	}
	// A precise fix, to seven decimal places: about a centimetre.
	const preciseLat, preciseLng = 41.0123456, 29.0198765
	if _, err := e.svc.RefreshAngel(ctx, angel, preciseLat, preciseLng); err != nil {
		t.Fatalf("refresh: %v", err)
	}

	row, err := e.q.GetRoadAngel(ctx, angel)
	if err != nil {
		t.Fatalf("read back: %v", err)
	}
	if row.Lat == nil || row.Lng == nil {
		t.Fatal("no position was stored at all")
	}
	if *row.Lat == preciseLat || *row.Lng == preciseLng {
		t.Fatalf("the precise fix was stored verbatim: %v, %v", *row.Lat, *row.Lng)
	}
	// Two decimal places, and nothing finer.
	for _, v := range []float64{*row.Lat, *row.Lng} {
		if math.Abs(v*100-math.Round(v*100)) > 1e-9 {
			t.Fatalf("%v is finer than the %d-decimal grid", v, domain.AngelGridDecimals)
		}
	}
}

// Opting out deletes the row, and the position goes with it. A flag would
// leave the last square sitting in the table, and a rider who switched the
// feature off is entitled to assume it did not.
func TestOptingOutTakesThePositionWithIt(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	angel := testdb.NewUser(t, e.pool)

	if _, err := e.svc.EnableAngel(ctx, angel); err != nil {
		t.Fatalf("enable: %v", err)
	}
	if _, err := e.svc.RefreshAngel(ctx, angel, 41.01, 29.02); err != nil {
		t.Fatalf("refresh: %v", err)
	}
	if err := e.svc.DisableAngel(ctx, angel); err != nil {
		t.Fatalf("disable: %v", err)
	}

	st, err := e.svc.AngelStatus(ctx, angel)
	if err != nil {
		t.Fatalf("status: %v", err)
	}
	if st.Enabled {
		t.Fatal("still opted in after switching off")
	}
	var n int
	if err := e.pool.QueryRow(ctx,
		`SELECT count(*) FROM road_angels WHERE user_id = $1`, angel).Scan(&n); err != nil {
		t.Fatalf("count: %v", err)
	}
	if n != 0 {
		t.Fatal("the row -- and the last known position with it -- survived the opt-out")
	}

	// And a position update from somebody who is not in the pool is refused
	// rather than quietly creating a row.
	if _, err := e.svc.RefreshAngel(ctx, angel, 41.01, 29.02); domain.ReasonOf(err) != domain.ReasonAngelOff {
		t.Fatalf("a non-volunteer's position update returned %v, want angel_off", err)
	}
}

// The KVKK rule of the whole feature: the casualty's position is disclosed to
// exactly one person -- whoever said they were coming -- and to nobody else,
// ever, including the eighteen volunteers who were woken and did not answer.
func TestOnlyTheVolunteerWhoAnsweredSeesWhereTheRiderIs(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	casualty := testdb.NewUser(t, e.pool)
	goer := testdb.NewUser(t, e.pool)
	bystander := testdb.NewUser(t, e.pool)
	stranger := testdb.NewUser(t, e.pool)

	lat, lng := 40.7654, 30.3456
	alert, err := e.svc.Raise(ctx, casualty, RaiseInput{Lat: &lat, Lng: &lng})
	if err != nil {
		t.Fatalf("raise: %v", err)
	}
	// Both volunteers were woken. Being woken is not being told where.
	for _, id := range []uuid.UUID{goer, bystander} {
		if _, err := e.q.RecordVolunteerPing(ctx, sqlcdb.RecordVolunteerPingParams{
			AlertID: alert.ID, UserID: id, RadiusKm: 5,
		}); err != nil {
			t.Fatalf("ping: %v", err)
		}
	}

	// Before anybody answers, nobody but the rider can read it.
	for _, id := range []uuid.UUID{goer, bystander, stranger} {
		if _, err := e.svc.ViewAlert(ctx, id, alert.ID); domain.ReasonOf(err) != domain.ReasonAlertNotFound {
			t.Fatalf("a volunteer who has not answered read the alert: %v", err)
		}
	}
	// The rider always can: it is their own alert.
	if _, err := e.svc.ViewAlert(ctx, casualty, alert.ID); err != nil {
		t.Fatalf("the rider cannot read their own alert: %v", err)
	}

	if _, err := e.svc.Ack(ctx, goer, alert.ID); err != nil {
		t.Fatalf("ack: %v", err)
	}

	view, err := e.svc.ViewAlert(ctx, goer, alert.ID)
	if err != nil {
		t.Fatalf("the volunteer who answered cannot read the alert: %v", err)
	}
	if view.Alert.Lat == nil || *view.Alert.Lat != lat || view.Alert.Lng == nil || *view.Alert.Lng != lng {
		t.Fatal("the volunteer who is on their way was not given the position")
	}

	// The one who did not answer is still shut out, and so is a rider who was
	// never called at all. Deliberately the same answer: telling them apart
	// would confirm that an alert with that id exists.
	for _, id := range []uuid.UUID{bystander, stranger} {
		if _, err := e.svc.ViewAlert(ctx, id, alert.ID); domain.ReasonOf(err) != domain.ReasonAlertNotFound {
			t.Fatalf("the position leaked to somebody who is not going: %v", err)
		}
	}
}

// The badge. TestAckOfOwnAlertEarnsNothing already covers the points and the
// double-pay; what is new in this phase is that a rider who answers a
// stranger's call earns "Yol Meleği" the first time, and only the first time.
func TestAnsweringOnceEarnsTheRoadAngelBadgeOnce(t *testing.T) {
	pool := testdb.Pool(t)
	merit := respect.New(respect.Deps{Pool: pool})
	svc := New(Deps{Pool: pool, Respect: merit, FollowBaseURL: "https://example.test"})
	ctx := context.Background()

	goer := testdb.NewUser(t, pool)
	for i := 0; i < 2; i++ {
		casualty := testdb.NewUser(t, pool)
		alert, err := svc.Raise(ctx, casualty, RaiseInput{})
		if err != nil {
			t.Fatalf("raise: %v", err)
		}
		if _, err := svc.Ack(ctx, goer, alert.ID); err != nil {
			t.Fatalf("ack: %v", err)
		}
	}

	var badges int
	if err := pool.QueryRow(ctx,
		`SELECT count(*) FROM badges WHERE user_id = $1 AND badge = $2`,
		goer, domain.BadgeRoadAngel).Scan(&badges); err != nil {
		t.Fatalf("count badges: %v", err)
	}
	if badges != 1 {
		t.Fatalf("two answered calls produced %d Yol Meleği badges, want 1", badges)
	}
}
