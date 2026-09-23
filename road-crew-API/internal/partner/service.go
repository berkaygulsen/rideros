// Package partner is the businesses a rider can reach from inside the app:
// tow trucks, authorised service, gear shops, tyre fitters.
//
// The product this replaces is a phone number written on the back of a
// receipt and a price invented at the roadside. So three things matter here
// and nothing else does:
//
//   - one tap. A rider standing on a hard shoulder with the bike on its side
//     should not be typing a make and model into a form. The call carries the
//     position and the bike (from the garage: make, model, year -- which is
//     what tells a tow operator whether they need the wide ramp) and it is
//     recorded before the phone dials.
//
//   - the phone is never dialled without the rider saying so. The server
//     answers a call with the number and what was sent; the app shows both
//     and asks. Automatically placing a call from a background tap is how an
//     app gets uninstalled, and a glove on a wet screen taps things.
//
//   - the price. partners.callout_fee_try is what the business said in
//     public before anybody was desperate; partner_reviews.paid_try is what
//     riders actually paid. Five riders reporting what a night tow off the
//     O-4 cost is a price list no operator can argue with, and it is the only
//     answer to "gece yarısı 3 kat fiyat" that does not need a lawyer.
//
// There is no seeded partner data and no self-registration. An empty list
// that says so is honest; a list of plausible invented tow companies is how
// a rider ends up ringing a disconnected number at midnight.
package partner

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"math"
	"strconv"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/road-crew/api/internal/db/sqlcdb"
	"github.com/road-crew/api/internal/domain"
	"github.com/road-crew/api/internal/hazard"
	"github.com/road-crew/api/internal/location"
)

// What a partner does. Mirrored by the client for its labels and icons, so
// adding one is a migration.
const (
	KindTow     = "tow"
	KindService = "service"
	KindGear    = "gear"
	KindTyre    = "tyre"
)

func ValidKind(v string) bool {
	switch v {
	case KindTow, KindService, KindGear, KindTyre:
		return true
	}
	return false
}

const (
	// How far a "near me" search reaches before it gives up and offers the
	// city list instead. A tow truck ninety kilometres away is not a tow
	// truck, it is a two-hour wait.
	MaxRadiusKM = 80
	// One box query's ceiling, before the true-distance filter.
	boxLimit = 200
	// What a list read returns. A rider on a hard shoulder reads three of
	// these, not forty.
	MaxResults = 25
	// One page of reviews.
	MaxReviews = 50
	// A second tap on the call button inside this window is the same call.
	// A stranded rider taps four times; that is one incident, not four rows
	// and four notifications to a business.
	CallWindow = 10 * time.Minute
	MaxNote    = 300
)

type Deps struct {
	Pool *pgxpool.Pool
	Log  *slog.Logger
}

type Service struct {
	pool *pgxpool.Pool
	q    *sqlcdb.Queries
	log  *slog.Logger
}

func New(d Deps) *Service {
	if d.Log == nil {
		d.Log = slog.Default()
	}
	return &Service{pool: d.Pool, q: sqlcdb.New(d.Pool), log: d.Log}
}

// Listing is one partner plus how far away they are, which the caller knows
// and the row does not.
type Listing struct {
	Partner sqlcdb.Partner
	// Metres from the search point. -1 when the search was by city and there
	// is nothing to measure from.
	DistanceM int
}

type NearbyInput struct {
	// Either a position...
	Lat, Lng *float64
	RadiusKM float64
	// ...or a city name. A mobile tow operator covering a province has no pin
	// and is only ever found this way.
	City string
	// Empty means every kind.
	Kind string
}

// Nearby is the list a stranded rider reads.
//
// Box first, true distance after, exactly as the hazard map does it: see the
// index comment in 0017_network for what that costs and when it stops working.
func (s *Service) Nearby(ctx context.Context, in NearbyInput) ([]Listing, error) {
	if in.Kind != "" && !ValidKind(in.Kind) {
		return nil, domain.E(domain.ErrInvalid, domain.ReasonPartnerKind, "kind")
	}
	var kind *string
	if in.Kind != "" {
		kind = &in.Kind
	}

	city := strings.TrimSpace(in.City)
	if in.Lat == nil || in.Lng == nil {
		if city == "" {
			return nil, domain.E(domain.ErrInvalid, domain.ReasonInvalidField, "lat")
		}
		rows, err := s.q.ListPartnersInCity(ctx, sqlcdb.ListPartnersInCityParams{
			City: city,
			Kind: kind,
			Lim:  MaxResults,
		})
		if err != nil {
			return nil, err
		}
		out := make([]Listing, 0, len(rows))
		for _, row := range rows {
			out = append(out, Listing{Partner: row, DistanceM: -1})
		}
		return out, nil
	}

	if err := (location.Point{Lat: *in.Lat, Lng: *in.Lng}).Validate(); err != nil {
		return nil, err
	}
	if in.RadiusKM <= 0 || in.RadiusKM > MaxRadiusKM || math.IsNaN(in.RadiusKM) {
		return nil, domain.E(domain.ErrInvalid, domain.ReasonInvalidField, "radius_km")
	}

	radiusM := in.RadiusKM * 1000
	box := hazard.BoxAround(*in.Lat, *in.Lng, radiusM)
	rows, err := s.q.ListPartnersInBox(ctx, sqlcdb.ListPartnersInBoxParams{
		MinLat: box.MinLat,
		MaxLat: box.MaxLat,
		MinLng: box.MinLng,
		MaxLng: box.MaxLng,
		Kind:   kind,
		Lim:    boxLimit,
	})
	if err != nil {
		return nil, err
	}

	out := make([]Listing, 0, len(rows))
	for _, row := range rows {
		if row.Lat == nil || row.Lng == nil {
			continue
		}
		d := hazard.MetresBetween(*in.Lat, *in.Lng, *row.Lat, *row.Lng)
		if d > radiusM {
			continue
		}
		out = append(out, Listing{Partner: row, DistanceM: int(math.Round(d))})
	}
	// Nearest first, and only then by whether we have verified them: at the
	// roadside distance beats every other consideration, and the verified
	// flag is what breaks a tie between two shops on the same street.
	sortByDistanceThenVerified(out)
	if len(out) > MaxResults {
		out = out[:MaxResults]
	}
	return out, nil
}

func sortByDistanceThenVerified(rows []Listing) {
	for i := 1; i < len(rows); i++ {
		for j := i; j > 0 && less(rows[j], rows[j-1]); j-- {
			rows[j], rows[j-1] = rows[j-1], rows[j]
		}
	}
}

func less(a, b Listing) bool {
	if a.DistanceM != b.DistanceM {
		return a.DistanceM < b.DistanceM
	}
	return a.Partner.Verified && !b.Partner.Verified
}

func (s *Service) Get(ctx context.Context, id uuid.UUID) (sqlcdb.Partner, error) {
	row, err := s.q.GetPartner(ctx, id)
	if errors.Is(err, pgx.ErrNoRows) {
		return sqlcdb.Partner{}, domain.E(domain.ErrNotFound, domain.ReasonPartnerNotFound, "partner")
	}
	return row, err
}

// --- the call -------------------------------------------------------------

type CallInput struct {
	Lat, Lng *float64
	// The rider's bike. Optional: a rider whose garage is empty is still
	// stranded, and the call goes without it rather than being refused.
	BikeID *uuid.UUID
	Note   string
}

// Call is what the one-tap button does.
//
// It does not ring anybody. It writes down what would be sent and hands the
// number back, and the app shows the rider exactly that before asking whether
// to dial. Two reasons: the phone is the only thing that can place a call,
// and consent to send a position to a business is not something a background
// tap can give.
//
// ponytail: the partner is not notified by this server. There is no SMS
// provider anywhere in this codebase (see notifyContacts in internal/safety
// for the same gap and the same reasoning) and inventing one here would be a
// sixth thing to operate. So the rider reads the number and rings it, with
// the bike and the position on their own screen to read out. The upgrade is
// the same Messenger interface that rung would need: this function already
// has the whole message assembled and written down.
func (s *Service) Call(ctx context.Context, userID, partnerID uuid.UUID, in CallInput) (sqlcdb.PartnerCall, sqlcdb.Partner, error) {
	p, err := s.Get(ctx, partnerID)
	if err != nil {
		return sqlcdb.PartnerCall{}, sqlcdb.Partner{}, err
	}
	if in.Lat != nil && in.Lng != nil {
		if err := (location.Point{Lat: *in.Lat, Lng: *in.Lng}).Validate(); err != nil {
			return sqlcdb.PartnerCall{}, sqlcdb.Partner{}, err
		}
	}

	// The same call twice in ten minutes is one call. A rider with one glove
	// off on a hard shoulder taps the big button more than once.
	recent, err := s.q.CountRecentPartnerCalls(ctx, sqlcdb.CountRecentPartnerCallsParams{
		PartnerID: partnerID,
		UserID:    userID,
		WindowS:   int32(CallWindow / time.Second),
	})
	if err != nil {
		return sqlcdb.PartnerCall{}, sqlcdb.Partner{}, err
	}
	if recent > 0 {
		return sqlcdb.PartnerCall{}, sqlcdb.Partner{}, domain.E(domain.ErrRateLimited, domain.ReasonCallThrottled, "already called")
	}

	// The bike, frozen into a sentence. Not a join kept live: a tow operator
	// arguing three weeks later about which bike they were told to collect
	// needs what was on their screen that night, not today's name for it.
	bikeText := ""
	if in.BikeID != nil {
		bike, err := s.q.GetBike(ctx, *in.BikeID)
		switch {
		case errors.Is(err, pgx.ErrNoRows) || (err == nil && bike.OwnerID != userID):
			// Somebody else's bike, or one that is gone. Not worth refusing
			// the call over: the rider is stuck and the number still works.
			in.BikeID = nil
		case err != nil:
			return sqlcdb.PartnerCall{}, sqlcdb.Partner{}, err
		default:
			bikeText = describeBike(bike)
		}
	}

	row, err := s.q.RecordPartnerCall(ctx, sqlcdb.RecordPartnerCallParams{
		PartnerID: partnerID,
		UserID:    userID,
		BikeID:    in.BikeID,
		BikeText:  bikeText,
		Lat:       in.Lat,
		Lng:       in.Lng,
		Note:      truncateRunes(strings.TrimSpace(in.Note), MaxNote),
	})
	if err != nil {
		return sqlcdb.PartnerCall{}, sqlcdb.Partner{}, err
	}
	return row, p, nil
}

// describeBike is the line a tow operator needs: what it is, not what the
// rider calls it. Make, model and year, from 0011_garage; the nickname
// ("Kırmızı") is left out because it tells a stranger nothing.
func describeBike(b sqlcdb.Bike) string {
	parts := make([]string, 0, 3)
	if b.Make != "" {
		parts = append(parts, b.Make)
	}
	if b.Model != "" {
		parts = append(parts, b.Model)
	}
	if b.Year != nil {
		parts = append(parts, strconv.Itoa(int(*b.Year)))
	}
	if len(parts) == 0 {
		// A bike with no make and no model at all still says something: the
		// operator learns it is a motorcycle and not a car.
		return b.Name
	}
	return truncateRunes(strings.Join(parts, " "), 120)
}

// --- reviews --------------------------------------------------------------

type ReviewInput struct {
	Rating int32
	// What it actually cost. Optional, and useless to demand -- but it is the
	// single most valuable field in the feature.
	PaidTRY *int32
	// Did the bill match the quote? Null means no quote was given, which is
	// itself worth showing.
	QuoteHeld *bool
	Body      string
}

// Review rates a partner, and is refused to anybody who never rang them.
//
// The gate is not about fraud in the abstract; it is about the one attack
// that matters to a small business: a competitor with five accounts and a
// one-star campaign. Calling leaves a row, and a row is a phone number's
// worth of friction.
func (s *Service) Review(ctx context.Context, userID, partnerID uuid.UUID, in ReviewInput) (sqlcdb.PartnerReview, error) {
	if in.Rating < 1 || in.Rating > 5 {
		return sqlcdb.PartnerReview{}, domain.E(domain.ErrInvalid, domain.ReasonPartnerRating, "rating")
	}
	if _, err := s.Get(ctx, partnerID); err != nil {
		return sqlcdb.PartnerReview{}, err
	}
	called, err := s.q.HasCalledPartner(ctx, sqlcdb.HasCalledPartnerParams{
		PartnerID: partnerID,
		UserID:    userID,
	})
	if err != nil {
		return sqlcdb.PartnerReview{}, err
	}
	if !called {
		return sqlcdb.PartnerReview{}, domain.E(domain.ErrForbidden, domain.ReasonPartnerNotCalled, "call first")
	}
	if in.PaidTRY != nil && *in.PaidTRY < 0 {
		return sqlcdb.PartnerReview{}, domain.E(domain.ErrInvalid, domain.ReasonInvalidField, "paid_try")
	}

	var out sqlcdb.PartnerReview
	err = s.inTx(ctx, func(q *sqlcdb.Queries) error {
		// Locked before it is read, so two devices submitting at the same
		// second cannot both see "no previous review" and both add one to the
		// count. The cached total is the thing this protects.
		prev, err := q.GetMyPartnerReviewForUpdate(ctx, sqlcdb.GetMyPartnerReviewForUpdateParams{
			PartnerID: partnerID,
			UserID:    userID,
		})
		first := errors.Is(err, pgx.ErrNoRows)
		if err != nil && !first {
			return err
		}

		out, err = q.UpsertPartnerReview(ctx, sqlcdb.UpsertPartnerReviewParams{
			PartnerID: partnerID,
			UserID:    userID,
			Rating:    in.Rating,
			PaidTry:   in.PaidTRY,
			QuoteHeld: in.QuoteHeld,
			Body:      truncateRunes(strings.TrimSpace(in.Body), 600),
		})
		if err != nil {
			return err
		}

		sumDelta, countDelta := in.Rating, int32(1)
		if !first {
			// A change of mind moves the sum by the difference and leaves the
			// count alone. Recounting the table would be correct too, and
			// would be a full scan on every rating.
			sumDelta, countDelta = in.Rating-prev.Rating, 0
		}
		_, err = q.MovePartnerRating(ctx, sqlcdb.MovePartnerRatingParams{
			ID:         partnerID,
			SumDelta:   sumDelta,
			CountDelta: countDelta,
		})
		return err
	})
	return out, err
}

func (s *Service) Reviews(ctx context.Context, partnerID uuid.UUID, limit int32) ([]sqlcdb.ListPartnerReviewsRow, error) {
	if limit <= 0 || limit > MaxReviews {
		limit = 20
	}
	return s.q.ListPartnerReviews(ctx, sqlcdb.ListPartnerReviewsParams{
		PartnerID: partnerID,
		Limit:     limit,
	})
}

// Deals decodes the agreed-discount lines. A partner row with unreadable
// jsonb is a data-entry mistake, not a reason to fail a read for a rider on
// a hard shoulder: they get the phone number and no discount list.
func Deals(raw []byte) []string {
	if len(raw) == 0 {
		return []string{}
	}
	var out []string
	if err := json.Unmarshal(raw, &out); err != nil {
		return []string{}
	}
	return out
}

// Rating is the community score, or nil when nobody has said anything yet.
// Nil rather than zero: an unrated shop is not a bad shop, and rounding an
// empty average to 0.0 is how a new partner never gets a first customer.
func Rating(sum, count int32) *float64 {
	if count <= 0 {
		return nil
	}
	v := math.Round(float64(sum)/float64(count)*10) / 10
	return &v
}

func (s *Service) inTx(ctx context.Context, fn func(q *sqlcdb.Queries) error) error {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if err := fn(s.q.WithTx(tx)); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

// truncateRunes cuts on a character boundary, so a note ending in a Turkish
// ş, ğ or ı does not end in half a letter.
func truncateRunes(s string, max int) string {
	r := []rune(s)
	if len(r) <= max {
		return s
	}
	return string(r[:max])
}
