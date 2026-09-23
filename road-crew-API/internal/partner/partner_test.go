package partner

import (
	"context"
	"testing"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/road-crew/api/internal/db/sqlcdb"
	"github.com/road-crew/api/internal/domain"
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

// newPartner inserts one. There is no seeded partner data in this product and
// no endpoint that creates one -- the directory is entered by hand, because a
// directory anyone can add themselves to is a directory of whoever wanted to
// be in it most, and a rider on a hard shoulder cannot afford a bought
// listing.
func (e env) newPartner(t *testing.T, kind string, lat, lng float64) uuid.UUID {
	t.Helper()
	var id uuid.UUID
	err := e.pool.QueryRow(context.Background(), `
		INSERT INTO partners (kind, name, city, phone, lat, lng, verified)
		VALUES ($1, $2, 'İstanbul', '0212 000 00 00', $3, $4, true)
		RETURNING id`, kind, "test "+uuid.NewString()[:8], lat, lng).Scan(&id)
	if err != nil {
		t.Fatalf("insert partner: %v", err)
	}
	return id
}

// The example row in 0017 is documentation, not data. It is inactive and its
// name says ÖRNEK, and no query in the product may ever return it -- a rider
// ringing an invented tow company at midnight is the exact failure this
// feature exists to prevent.
func TestTheExampleRowIsNeverReturned(t *testing.T) {
	e := setup(t)
	rows, err := e.svc.Nearby(context.Background(), NearbyInput{City: "İstanbul", Kind: KindTow})
	if err != nil {
		t.Fatalf("nearby: %v", err)
	}
	for _, row := range rows {
		if row.Partner.Name == "ÖRNEK — anlaşmalı çekici (gerçek değil)" {
			t.Fatal("the example partner row is reachable from the app")
		}
	}
}

// Near me is a ring, not a rectangle. The box narrows and the true distance
// decides, the same split the hazard map uses.
func TestNearbyMeasuresDistanceNotTheBox(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	const lat, lng = 41.0, 29.0

	near := e.newPartner(t, KindTow, lat+0.02, lng) // ~2.2 km north
	far := e.newPartner(t, KindTow, lat+0.5, lng)   // ~55 km north

	rows, err := e.svc.Nearby(ctx, NearbyInput{
		Lat: ptr(lat), Lng: ptr(lng), RadiusKM: 10, Kind: KindTow,
	})
	if err != nil {
		t.Fatalf("nearby: %v", err)
	}
	found := map[uuid.UUID]int{}
	for _, row := range rows {
		found[row.Partner.ID] = row.DistanceM
	}
	if _, ok := found[near]; !ok {
		t.Fatal("a partner 2 km away was not in a 10 km search")
	}
	if _, ok := found[far]; ok {
		t.Fatal("a partner 55 km away was in a 10 km search")
	}
	if d := found[near]; d < 2000 || d > 2600 {
		t.Fatalf("distance came back as %d m, want about 2.2 km", d)
	}

	// The radius has a ceiling. A tow truck ninety kilometres away is not a
	// tow truck, it is a two-hour wait.
	_, err = e.svc.Nearby(ctx, NearbyInput{Lat: ptr(lat), Lng: ptr(lng), RadiusKM: MaxRadiusKM + 1})
	if domain.ReasonOf(err) != domain.ReasonInvalidField {
		t.Fatalf("an absurd radius was accepted: %v", err)
	}
}

// The call carries the bike, frozen into a sentence. Not a live join: a tow
// operator arguing three weeks later about which bike they were told to
// collect needs what was on their screen that night.
func TestCallingCarriesTheBikeAndDoesNotDial(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	rider := testdb.NewUser(t, e.pool)
	p := e.newPartner(t, KindTow, 41.0, 29.0)

	year := int32(2019)
	bike, err := e.q.CreateBike(ctx, sqlcdb.CreateBikeParams{
		OwnerID: rider,
		Name:    "Kırmızı",
		Make:    "Yamaha",
		Model:   "MT-07",
		Year:    &year,
		Active:  true,
	})
	if err != nil {
		t.Fatalf("create bike: %v", err)
	}

	call, row, err := e.svc.Call(ctx, rider, p, CallInput{
		Lat: ptr(41.0), Lng: ptr(29.0), BikeID: &bike.ID,
	})
	if err != nil {
		t.Fatalf("call: %v", err)
	}
	if call.BikeText != "Yamaha MT-07 2019" {
		t.Fatalf("the operator was sent %q; they need the make, model and year", call.BikeText)
	}
	// The nickname is deliberately not in it: "Kırmızı" tells a stranger
	// nothing about whether they need the wide ramp.
	if row.Phone == "" {
		t.Fatal("the call did not hand back a number for the rider to dial")
	}

	// A second tap inside the window is the same call. A rider with one glove
	// off on a hard shoulder taps the big button more than once.
	_, _, err = e.svc.Call(ctx, rider, p, CallInput{Lat: ptr(41.0), Lng: ptr(29.0)})
	if domain.ReasonOf(err) != domain.ReasonCallThrottled {
		t.Fatalf("a second tap made a second call: %v", err)
	}
}

// The review gate, and the attack it exists for: a competitor with five
// accounts and a one-star campaign. Calling leaves a row, and a row is a
// phone number's worth of friction.
func TestOnlySomebodyWhoRangCanRate(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	rider := testdb.NewUser(t, e.pool)
	p := e.newPartner(t, KindService, 41.0, 29.0)

	_, err := e.svc.Review(ctx, rider, p, ReviewInput{Rating: 1})
	if domain.ReasonOf(err) != domain.ReasonPartnerNotCalled {
		t.Fatalf("a rider who never rang was allowed to rate: %v", err)
	}

	if _, _, err := e.svc.Call(ctx, rider, p, CallInput{}); err != nil {
		t.Fatalf("call: %v", err)
	}
	paid := int32(2200)
	held := true
	if _, err := e.svc.Review(ctx, rider, p, ReviewInput{
		Rating: 5, PaidTRY: &paid, QuoteHeld: &held, Body: "gece geldi, fiyat aynıydı",
	}); err != nil {
		t.Fatalf("review: %v", err)
	}

	row, err := e.q.GetPartner(ctx, p)
	if err != nil {
		t.Fatalf("get partner: %v", err)
	}
	if row.RatingCount != 1 || row.RatingSum != 5 {
		t.Fatalf("rating cache is %d/%d, want 5/1", row.RatingSum, row.RatingCount)
	}

	// Changing your mind moves the average, it does not stack. A rating that
	// can be stacked is a rating the loudest customer owns.
	if _, err := e.svc.Review(ctx, rider, p, ReviewInput{Rating: 2}); err != nil {
		t.Fatalf("re-review: %v", err)
	}
	row, err = e.q.GetPartner(ctx, p)
	if err != nil {
		t.Fatalf("get partner: %v", err)
	}
	if row.RatingCount != 1 || row.RatingSum != 2 {
		t.Fatalf("after a change of mind the cache is %d/%d, want 2/1", row.RatingSum, row.RatingCount)
	}
	if got := Rating(row.RatingSum, row.RatingCount); got == nil || *got != 2 {
		t.Fatalf("average reads %v, want 2", got)
	}
	// And a second rider's rating is a second opinion, not a replacement.
	other := testdb.NewUser(t, e.pool)
	if _, _, err := e.svc.Call(ctx, other, p, CallInput{}); err != nil {
		t.Fatalf("call: %v", err)
	}
	if _, err := e.svc.Review(ctx, other, p, ReviewInput{Rating: 4}); err != nil {
		t.Fatalf("review: %v", err)
	}
	row, _ = e.q.GetPartner(ctx, p)
	if row.RatingCount != 2 || row.RatingSum != 6 {
		t.Fatalf("two riders produced %d/%d, want 6/2", row.RatingSum, row.RatingCount)
	}
}

// Nobody has said anything yet is not the same as "bad". Rounding an empty
// average to 0.0 is how a new partner never gets a first customer.
func TestAnUnratedPartnerHasNoScoreRatherThanZero(t *testing.T) {
	if got := Rating(0, 0); got != nil {
		t.Fatalf("an unrated partner scores %v, want no score at all", *got)
	}
}

func ptr(v float64) *float64 { return &v }
