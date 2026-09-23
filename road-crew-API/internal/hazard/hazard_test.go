package hazard

import (
	"context"
	"errors"
	"math"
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
	return env{svc: New(Deps{Pool: pool}), q: sqlcdb.New(pool), pool: pool}
}

func wantReason(t *testing.T, err error, kind error, reason string) {
	t.Helper()
	if !errors.Is(err, kind) || domain.ReasonOf(err) != reason {
		t.Fatalf("want %v/%s, got %v (reason %q)", kind, reason, err, domain.ReasonOf(err))
	}
}

func deg(v float64) *float64 { return &v }

// Somewhere with no other test's pins on it. Each test picks its own patch so
// packages can run in parallel against one database, the way testdb expects.
func patch() (float64, float64) {
	// A pseudo-random spot in the deep ocean, unique per call.
	id := uuid.New()
	lat := -40 - float64(id[0])/32 // -40 .. -48
	lng := -140 - float64(id[1])/8 // -140 .. -172
	return lat, lng
}

// --- geometry, no database ------------------------------------------------

// The box has to be wide enough east to west or every search silently misses
// hazards beside the road. At Istanbul's latitude a longitude degree is three
// quarters of a latitude one, and forgetting that is the classic bug.
func TestBoxIsWideEnoughAtIstanbulsLatitude(t *testing.T) {
	const lat, lng = 41.0082, 28.9784
	box := BoxAround(lat, lng, 10_000)

	// Every corner of the box must be at least the radius away, or the box
	// is cutting off hazards inside the circle it is supposed to contain.
	// A metre of slack: the box is built from a spherical earth and measured
	// against the same one, so the only gap is floating point.
	if d := MetresBetween(lat, lng, box.MaxLat, lng); d < 9_999 {
		t.Fatalf("north edge is %.0f m out, want at least 10000", d)
	}
	if d := MetresBetween(lat, lng, lat, box.MaxLng); d < 9_999 {
		t.Fatalf("east edge is %.0f m out, want at least 10000", d)
	}
	// And not absurdly wider than it needs to be: 1.6x the radius would mean
	// reading twice the rows for nothing.
	if d := MetresBetween(lat, lng, lat, box.MaxLng); d > 11_000 {
		t.Fatalf("east edge is %.0f m out, want it snug", d)
	}
	// Longitude spans more degrees than latitude here, which is the whole
	// point of the cosine.
	if (box.MaxLng - lng) <= (box.MaxLat - lat) {
		t.Fatal("longitude span is not wider than the latitude one")
	}
}

// Near the pole the cosine goes to zero and a naive box goes to infinity.
func TestBoxStaysFiniteAtThePole(t *testing.T) {
	box := BoxAround(89.999, 10, 50_000)
	for _, v := range []float64{box.MinLat, box.MaxLat, box.MinLng, box.MaxLng} {
		if math.IsNaN(v) || math.IsInf(v, 0) {
			t.Fatalf("box is %v", box)
		}
	}
	if box.MinLng < -180 || box.MaxLng > 180 || box.MaxLat > 90 {
		t.Fatalf("box left the planet: %v", box)
	}
}

// The direction filter is what stops the app shouting about the opposite
// carriageway, which is the fastest way to have it muted.
func TestDirectionFilter(t *testing.T) {
	cases := []struct {
		name        string
		rider, pin  *float64
		wantWarning bool
	}{
		{"same way", deg(90), deg(95), true},
		{"gentle bend", deg(10), deg(60), true},
		{"other carriageway", deg(0), deg(180), false},
		{"across the junction", deg(0), deg(90), false},
		// 350 and 10 degrees are twenty degrees apart, not three hundred.
		{"either side of north", deg(350), deg(10), true},
		// Not knowing has to resolve towards telling the rider: silence about
		// spilled diesel is worse than one wrong warning.
		{"pin has no heading", deg(0), nil, true},
		{"rider has no heading", nil, deg(180), true},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			if got := SameDirection(c.rider, c.pin); got != c.wantWarning {
				t.Fatalf("SameDirection = %v, want %v", got, c.wantWarning)
			}
		})
	}
}

// A heading of exactly 360 is what `heading % 360` on a float eventually
// produces, and a compass that returns nonsense must not stop a report.
func TestHeadingIsNormalisedRatherThanRefused(t *testing.T) {
	if v := validHeading(deg(360)); v == nil || *v != 0 {
		t.Fatalf("360 became %v, want 0", v)
	}
	if v := validHeading(deg(-90)); v == nil || *v != 270 {
		t.Fatalf("-90 became %v, want 270", v)
	}
	if v := validHeading(deg(math.NaN())); v != nil {
		t.Fatalf("NaN became %v, want unknown", v)
	}
}

// Every kind a rider can tap has to have a lifetime, or a pin lands on the
// map and never leaves.
func TestEveryKindExpires(t *testing.T) {
	for _, kind := range domain.HazardKinds {
		life, ok := domain.HazardLives[kind]
		if !ok || life <= 0 {
			t.Fatalf("%s has no lifetime", kind)
		}
	}
	if len(domain.HazardLives) != len(domain.HazardKinds) {
		t.Fatalf("%d lifetimes for %d kinds", len(domain.HazardLives), len(domain.HazardKinds))
	}
}

// --- the map ---------------------------------------------------------------

// The point of the whole feature: a pin is believed for as long as the thing
// it describes tends to last, and not a minute longer.
func TestReportedHazardExpiresWithItsKind(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	rider := testdb.NewUser(t, e.pool)
	lat, lng := patch()

	row, err := e.svc.Report(ctx, rider, ReportInput{
		Kind: domain.HazardSpeedCamera, Lat: lat, Lng: lng, Heading: deg(90),
	})
	if err != nil {
		t.Fatal(err)
	}
	if row.ExpiresAt == nil {
		t.Fatal("a reported hazard was given no expiry")
	}
	left := time.Until(*row.ExpiresAt)
	if left < 3*time.Hour+50*time.Minute || left > 4*time.Hour+time.Minute {
		t.Fatalf("a speed trap lives %v, want about four hours", left)
	}

	// And an expired one is simply not there any more. Wound back by hand,
	// because waiting half an hour for an animal pin to lapse is not a test.
	oil, err := e.svc.Report(ctx, rider, ReportInput{Kind: domain.HazardOil, Lat: lat, Lng: lng})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := e.pool.Exec(ctx,
		"UPDATE hazards SET expires_at = now() - interval '1 minute' WHERE id = $1", oil.ID,
	); err != nil {
		t.Fatal(err)
	}
	found, err := e.svc.Nearby(ctx, NearbyInput{Lat: lat, Lng: lng, RadiusKM: 1})
	if err != nil {
		t.Fatal(err)
	}
	for _, h := range found {
		if h.Kind == domain.HazardOil {
			t.Fatal("an expired pin came back from a query")
		}
	}
}

// Six riders in a group hit the same gravel within seconds. One pin with six
// confirmations says the same thing; six pins say the map is broken.
func TestASecondReportConfirmsRatherThanDuplicates(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	first := testdb.NewUser(t, e.pool)
	second := testdb.NewUser(t, e.pool)
	lat, lng := patch()

	a, err := e.svc.Report(ctx, first, ReportInput{
		Kind: domain.HazardGravel, Lat: lat, Lng: lng, Heading: deg(90),
	})
	if err != nil {
		t.Fatal(err)
	}
	// Eighty metres up the road, same direction: the same gravel.
	b, err := e.svc.Report(ctx, second, ReportInput{
		Kind: domain.HazardGravel, Lat: lat, Lng: lng + 0.001, Heading: deg(95),
	})
	if err != nil {
		t.Fatal(err)
	}
	if b.ID != a.ID {
		t.Fatal("a second report on the same gravel made a second pin")
	}
	if b.Confirms != 1 {
		t.Fatalf("confirms = %d, want the second rider's vote", b.Confirms)
	}
	// It also bought the pin its life back.
	if !b.ExpiresAt.After(*a.ExpiresAt) {
		t.Fatalf("a confirmation did not extend the pin: %v then %v", a.ExpiresAt, b.ExpiresAt)
	}

	// Gravel on the far carriageway is not this gravel.
	opposite, err := e.svc.Report(ctx, second, ReportInput{
		Kind: domain.HazardGravel, Lat: lat, Lng: lng, Heading: deg(270),
	})
	if err != nil {
		t.Fatal(err)
	}
	if opposite.ID == a.ID {
		t.Fatal("a report from the opposite direction folded into the first pin")
	}
}

// Two riders saying it is gone takes a pin off every map. One does not:
// a rider who passed on the far side, or missed a van behind a bridge, must
// not be able to delete a real warning for everyone behind them.
func TestTwoDenialsDropAPin(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	reporter := testdb.NewUser(t, e.pool)
	lat, lng := patch()

	pin, err := e.svc.Report(ctx, reporter, ReportInput{
		Kind: domain.HazardPolice, Lat: lat, Lng: lng,
	})
	if err != nil {
		t.Fatal(err)
	}

	visible := func() bool {
		found, err := e.svc.Nearby(ctx, NearbyInput{Lat: lat, Lng: lng, RadiusKM: 1})
		if err != nil {
			t.Fatal(err)
		}
		for _, h := range found {
			if h.ID == pin.ID {
				return true
			}
		}
		return false
	}

	doubter := testdb.NewUser(t, e.pool)
	if _, err := e.svc.Vote(ctx, doubter, pin.ID, false); err != nil {
		t.Fatal(err)
	}
	if !visible() {
		t.Fatal("one rider's 'gone' took the pin off the map")
	}

	// The same rider saying it again changes nothing at all: that is the only
	// thing between this map and one angry thumb.
	if _, err := e.svc.Vote(ctx, doubter, pin.ID, false); err != nil {
		t.Fatal(err)
	}
	if !visible() {
		t.Fatal("one rider voting twice dropped the pin")
	}

	if _, err := e.svc.Vote(ctx, testdb.NewUser(t, e.pool), pin.ID, false); err != nil {
		t.Fatal(err)
	}
	if visible() {
		t.Fatal("two riders said it was gone and the pin is still on the map")
	}
}

// Nobody vouches for their own pin, in either direction: not by voting, and
// not by reporting the same thing twice from the same phone.
func TestARiderCannotVouchForTheirOwnPin(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	rider := testdb.NewUser(t, e.pool)
	lat, lng := patch()

	pin, err := e.svc.Report(ctx, rider, ReportInput{Kind: domain.HazardOil, Lat: lat, Lng: lng})
	if err != nil {
		t.Fatal(err)
	}
	_, err = e.svc.Vote(ctx, rider, pin.ID, true)
	wantReason(t, err, domain.ErrConflict, domain.ReasonHazardOwnPin)

	again, err := e.svc.Report(ctx, rider, ReportInput{Kind: domain.HazardOil, Lat: lat, Lng: lng})
	if err != nil {
		t.Fatal(err)
	}
	if again.ID != pin.ID || again.Confirms != 0 {
		t.Fatalf("a rider confirmed their own pin: %+v", again)
	}
}

// A permanent pin -- a camera gantry, a black spot -- has no clock, and takes
// rather more than two passing opinions to remove.
func TestPermanentHazardsOutliveTheirVotes(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	lat, lng := patch()

	pin, err := e.q.CreateHazard(ctx, sqlcdb.CreateHazardParams{
		Kind: domain.HazardSpeedCamera, Lat: lat, Lng: lng, Permanent: true,
	})
	if err != nil {
		t.Fatal(err)
	}
	if pin.ExpiresAt != nil {
		t.Fatal("a permanent hazard was given an expiry")
	}

	for i := 0; i < domain.HazardDenyLimit+1; i++ {
		if _, err := e.svc.Vote(ctx, testdb.NewUser(t, e.pool), pin.ID, false); err != nil {
			t.Fatal(err)
		}
	}
	found, err := e.svc.Nearby(ctx, NearbyInput{Lat: lat, Lng: lng, RadiusKM: 1})
	if err != nil {
		t.Fatal(err)
	}
	if len(found) != 1 || found[0].ID != pin.ID {
		t.Fatalf("three doubters removed a camera gantry: %+v", found)
	}

	for i := domain.HazardDenyLimit + 1; i < domain.HazardPermanentDenyLimit; i++ {
		if _, err := e.svc.Vote(ctx, testdb.NewUser(t, e.pool), pin.ID, false); err != nil {
			t.Fatal(err)
		}
	}
	found, err = e.svc.Nearby(ctx, NearbyInput{Lat: lat, Lng: lng, RadiusKM: 1})
	if err != nil {
		t.Fatal(err)
	}
	if len(found) != 0 {
		t.Fatalf("a gantry the whole town says is gone is still on the map: %+v", found)
	}
}

// The rider looking at the map while stopped sees everything; the rider
// moving sees only what is on their side of the road.
func TestNearbyFiltersByDirectionOnlyWhenMoving(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	rider := testdb.NewUser(t, e.pool)
	lat, lng := patch()

	if _, err := e.svc.Report(ctx, rider, ReportInput{
		Kind: domain.HazardPothole, Lat: lat, Lng: lng, Heading: deg(180),
	}); err != nil {
		t.Fatal(err)
	}

	stopped, err := e.svc.Nearby(ctx, NearbyInput{Lat: lat, Lng: lng, RadiusKM: 1})
	if err != nil {
		t.Fatal(err)
	}
	if len(stopped) != 1 {
		t.Fatalf("a rider with no heading saw %d pins, want 1", len(stopped))
	}

	northbound, err := e.svc.Nearby(ctx, NearbyInput{
		Lat: lat, Lng: lng, RadiusKM: 1, Heading: deg(0),
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(northbound) != 0 {
		t.Fatalf("a northbound rider was warned about a southbound pothole: %+v", northbound)
	}
}

// The box narrows; the caller measures. A pin in the corner of the box but
// outside the circle must not come back.
func TestRadiusIsACircleNotABox(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	rider := testdb.NewUser(t, e.pool)
	lat, lng := patch()

	// Nine tenths of the way to each edge of the box the query will build:
	// comfortably inside the rectangle, and 1.27 times the radius away along
	// the diagonal, so only a real distance check can exclude it.
	box := BoxAround(lat, lng, 1500)
	corner := ReportInput{
		Kind: domain.HazardRoadworks,
		Lat:  lat + 0.9*(box.MaxLat-lat),
		Lng:  lng + 0.9*(box.MaxLng-lng),
	}
	if MetresBetween(lat, lng, corner.Lat, corner.Lng) <= 1500 {
		t.Fatal("the corner of the box is inside the circle; the test proves nothing")
	}
	if _, err := e.svc.Report(ctx, rider, corner); err != nil {
		t.Fatal(err)
	}
	found, err := e.svc.Nearby(ctx, NearbyInput{Lat: lat, Lng: lng, RadiusKM: 1.5})
	if err != nil {
		t.Fatal(err)
	}
	if len(found) != 0 {
		t.Fatalf("a pin %.0f m away came back from a 1500 m search",
			MetresBetween(lat, lng, found[0].Lat, found[0].Lng))
	}
}

// A mis-tap in gloves has to be takeable back, and only by whoever made it.
func TestOnlyTheReporterCanRemoveAPin(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	mine := testdb.NewUser(t, e.pool)
	theirs := testdb.NewUser(t, e.pool)
	lat, lng := patch()

	pin, err := e.svc.Report(ctx, mine, ReportInput{Kind: domain.HazardAnimal, Lat: lat, Lng: lng})
	if err != nil {
		t.Fatal(err)
	}
	wantReason(t, e.svc.Delete(ctx, theirs, pin.ID), domain.ErrNotFound, domain.ReasonHazardNotFound)
	if err := e.svc.Delete(ctx, mine, pin.ID); err != nil {
		t.Fatal(err)
	}
	found, err := e.svc.Nearby(ctx, NearbyInput{Lat: lat, Lng: lng, RadiusKM: 1})
	if err != nil {
		t.Fatal(err)
	}
	if len(found) != 0 {
		t.Fatal("a deleted pin is still on the map")
	}
}

func TestBadInputIsRefused(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	rider := testdb.NewUser(t, e.pool)

	_, err := e.svc.Report(ctx, rider, ReportInput{Kind: "ufo", Lat: 41, Lng: 29})
	wantReason(t, err, domain.ErrInvalid, domain.ReasonHazardKind)

	_, err = e.svc.Report(ctx, rider, ReportInput{Kind: domain.HazardOil, Lat: 91, Lng: 29})
	wantReason(t, err, domain.ErrInvalid, domain.ReasonInvalidField)

	// A rider must not be able to ask for the whole country in one query.
	_, err = e.svc.Nearby(ctx, NearbyInput{Lat: 41, Lng: 29, RadiusKM: 5000})
	wantReason(t, err, domain.ErrInvalid, domain.ReasonInvalidField)

	_, err = e.svc.Vote(ctx, rider, uuid.New(), true)
	wantReason(t, err, domain.ErrNotFound, domain.ReasonHazardNotFound)
}

// --- respect ---------------------------------------------------------------

// A pin earns its reporter something once somebody else has vouched for it,
// and stops earning it the moment the road disagrees. The second half is the
// one worth a test: "geri alınan olayın puanı geri alınır" is easy to say and
// easy to forget to wire.
func TestConfirmedPinPaysAndDeniedPinUnpays(t *testing.T) {
	pool := testdb.Pool(t)
	merit := respect.New(respect.Deps{Pool: pool})
	svc := New(Deps{Pool: pool, Respect: merit})
	q := sqlcdb.New(pool)
	ctx := context.Background()

	reporter := testdb.NewUser(t, pool)
	lat, lng := patch()
	pin, err := svc.Report(ctx, reporter, ReportInput{
		Kind: domain.HazardPolice, Lat: lat, Lng: lng,
	})
	if err != nil {
		t.Fatal(err)
	}

	respectOf := func() int {
		u, err := q.GetUser(ctx, reporter)
		if err != nil {
			t.Fatalf("get user: %v", err)
		}
		return int(u.Respect)
	}

	// A pin nobody has vouched for is worth nothing yet.
	if got := respectOf(); got != 0 {
		t.Fatalf("an unconfirmed pin paid %d, want 0", got)
	}

	if _, err := svc.Vote(ctx, testdb.NewUser(t, pool), pin.ID, true); err != nil {
		t.Fatal(err)
	}
	want := domain.RespectPoints[domain.RespectHazard]
	if got := respectOf(); got != want {
		t.Fatalf("confirmed pin: got %d, want %d", got, want)
	}

	// A second confirmation is the same pin, so it pays no more.
	if _, err := svc.Vote(ctx, testdb.NewUser(t, pool), pin.ID, true); err != nil {
		t.Fatal(err)
	}
	if got := respectOf(); got != want {
		t.Fatalf("a second confirmation paid again: got %d, want %d", got, want)
	}

	// And two riders saying it is gone takes the pin off the map, and the
	// points with it.
	for i := 0; i < domain.HazardDenyLimit; i++ {
		if _, err := svc.Vote(ctx, testdb.NewUser(t, pool), pin.ID, false); err != nil {
			t.Fatal(err)
		}
	}
	if got := respectOf(); got != 0 {
		t.Fatalf("a pin the road disagreed with still pays %d, want 0", got)
	}
}
