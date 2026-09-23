package httpx

import (
	"net/http"
	"time"

	"github.com/google/uuid"
	"github.com/road-crew/api/internal/db/sqlcdb"
	"github.com/road-crew/api/internal/domain"
	"github.com/road-crew/api/internal/partner"
)

type partnerResponse struct {
	ID   string `json:"id"`
	Kind string `json:"kind"`
	Name string `json:"name"`
	City string `json:"city"`
	// The district, because "Kadıköy" is how a rider decides whether a shop
	// is worth the ride and "İstanbul" is not.
	District string   `json:"district"`
	Phone    string   `json:"phone"`
	Lat      *float64 `json:"lat"`
	Lng      *float64 `json:"lng"`
	Hours    string   `json:"hours"`
	Open247  bool     `json:"open_247"`
	// The agreed discounts, one line each. A list the rider reads before they
	// ring, which is the whole difference between this and a coupon code.
	Deals []string `json:"deals"`
	// What the business said in public, before anybody was desperate. Null
	// means they would not say, and the app shows exactly that rather than
	// hiding the row.
	CalloutFeeTRY *int32 `json:"callout_fee_try"`
	Verified      bool   `json:"verified"`
	// Null until somebody has rated them. Not zero: an unrated shop is not a
	// bad shop, and a 0.0 next to a new partner is how they never get a first
	// customer.
	Rating      *float64 `json:"rating"`
	RatingCount int32    `json:"rating_count"`
	// Metres from the search point, or null when the search was by city.
	DistanceM *int `json:"distance_m"`
}

func partnerOf(row sqlcdb.Partner, distanceM int) partnerResponse {
	out := partnerResponse{
		ID:            row.ID.String(),
		Kind:          row.Kind,
		Name:          row.Name,
		City:          row.City,
		District:      row.District,
		Phone:         row.Phone,
		Lat:           row.Lat,
		Lng:           row.Lng,
		Hours:         row.Hours,
		Open247:       row.Open247,
		Deals:         partner.Deals(row.Deals),
		CalloutFeeTRY: row.CalloutFeeTry,
		Verified:      row.Verified,
		Rating:        partner.Rating(row.RatingSum, row.RatingCount),
		RatingCount:   row.RatingCount,
	}
	if distanceM >= 0 {
		out.DistanceM = &distanceM
	}
	return out
}

// handleListPartners answers "who can come and get me?".
//
// Either a position and a radius, or a city. The second exists because a
// mobile tow operator covering a province has no pin, and because a rider
// planning a service on a Tuesday evening is not standing anywhere useful.
//
// An empty list is a normal answer and the app says so in words. There is no
// seeded partner data in this product: a list of plausible invented tow
// companies is how a rider ends up ringing a disconnected number at midnight.
func (s *Server) handleListPartners(w http.ResponseWriter, r *http.Request) {
	in := partner.NearbyInput{
		Kind:     r.URL.Query().Get("kind"),
		City:     r.URL.Query().Get("city"),
		RadiusKM: 25,
	}
	if raw := r.URL.Query().Get("lat"); raw != "" {
		lat, ok := queryFloat(w, r, "lat", true, 0)
		if !ok {
			return
		}
		lng, ok := queryFloat(w, r, "lng", true, 0)
		if !ok {
			return
		}
		in.Lat, in.Lng = &lat, &lng
		radius, ok := queryFloat(w, r, "radius_km", false, in.RadiusKM)
		if !ok {
			return
		}
		in.RadiusKM = radius
	}

	rows, err := s.Partners.Nearby(r.Context(), in)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	out := make([]partnerResponse, 0, len(rows))
	for _, row := range rows {
		out = append(out, partnerOf(row.Partner, row.DistanceM))
	}
	writeJSON(w, http.StatusOK, map[string]any{"partners": out})
}

func (s *Server) handleGetPartner(w http.ResponseWriter, r *http.Request) {
	id, ok := parseUUIDParam(w, r, "partnerId", "partner id")
	if !ok {
		return
	}
	row, err := s.Partners.Get(r.Context(), id)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, partnerOf(row, -1))
}

// handleCallPartner is the one-tap button.
//
// It records what would be sent and hands back the number. It does NOT dial:
// the phone is the only thing that can, and consent to send a position and a
// bike to a business is not something a tap on a wet screen has given. The
// app shows the summary below with the number under it and asks.
func (s *Server) handleCallPartner(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	id, ok := parseUUIDParam(w, r, "partnerId", "partner id")
	if !ok {
		return
	}
	var body struct {
		Lat    *float64 `json:"lat"`
		Lng    *float64 `json:"lng"`
		BikeID *string  `json:"bike_id"`
		Note   string   `json:"note"`
	}
	if r.ContentLength != 0 {
		if err := decodeJSON(w, r, &body); err != nil {
			writeDomainError(w, err)
			return
		}
	}
	in := partner.CallInput{Lat: body.Lat, Lng: body.Lng, Note: body.Note}
	if body.BikeID != nil {
		bikeID, err := uuid.Parse(*body.BikeID)
		if err != nil {
			writeError(w, http.StatusBadRequest, "invalid", domain.ReasonInvalidField, "bike_id")
			return
		}
		in.BikeID = &bikeID
	}

	call, p, err := s.Partners.Call(r.Context(), userID, id, in)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{
		"id":      call.ID.String(),
		"partner": partnerOf(p, -1),
		// Exactly what the rider is about to read out, so the screen and the
		// record cannot disagree.
		"sent": map[string]any{
			"bike": call.BikeText,
			"lat":  call.Lat,
			"lng":  call.Lng,
			"note": call.Note,
		},
		// The app must ask before dialling. Said on the wire as well as in
		// the client so that a future client cannot quietly stop asking.
		"confirm_before_dial": true,
		"created_at":          call.CreatedAt,
	})
}

type reviewResponse struct {
	ID     string `json:"id"`
	Rating int32  `json:"rating"`
	// The number. The single most valuable field in this feature: five riders
	// reporting what a night tow cost is a price list no operator can argue
	// with, and it is the answer to "gece yarısı 3 kat fiyat".
	PaidTRY   *int32 `json:"paid_try"`
	QuoteHeld *bool  `json:"quote_held"`
	Body      string `json:"body"`
	// With a name attached: an anonymous price report is a rumour.
	Username    string    `json:"username"`
	DisplayName string    `json:"display_name"`
	AvatarURL   *string   `json:"avatar_url"`
	CreatedAt   time.Time `json:"created_at"`
}

func (s *Server) handleListPartnerReviews(w http.ResponseWriter, r *http.Request) {
	id, ok := parseUUIDParam(w, r, "partnerId", "partner id")
	if !ok {
		return
	}
	rows, err := s.Partners.Reviews(r.Context(), id, int32(queryInt(r, "limit", 20)))
	if err != nil {
		writeDomainError(w, err)
		return
	}
	out := make([]reviewResponse, 0, len(rows))
	for _, row := range rows {
		out = append(out, reviewResponse{
			ID:          row.ID.String(),
			Rating:      row.Rating,
			PaidTRY:     row.PaidTry,
			QuoteHeld:   row.QuoteHeld,
			Body:        row.Body,
			Username:    row.Username,
			DisplayName: row.DisplayName,
			AvatarURL:   row.AvatarUrl,
			CreatedAt:   row.CreatedAt,
		})
	}
	writeJSON(w, http.StatusOK, map[string]any{"reviews": out})
}

// handleReviewPartner rates a partner, and is refused to anybody who never
// rang them. The gate is not fraud in the abstract; it is the one attack that
// matters to a small business -- a competitor with five accounts and a
// one-star campaign.
func (s *Server) handleReviewPartner(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	id, ok := parseUUIDParam(w, r, "partnerId", "partner id")
	if !ok {
		return
	}
	var body struct {
		Rating    int32  `json:"rating"`
		PaidTRY   *int32 `json:"paid_try"`
		QuoteHeld *bool  `json:"quote_held"`
		Body      string `json:"body"`
	}
	if err := decodeJSON(w, r, &body); err != nil {
		writeDomainError(w, err)
		return
	}
	row, err := s.Partners.Review(r.Context(), userID, id, partner.ReviewInput{
		Rating:    body.Rating,
		PaidTRY:   body.PaidTRY,
		QuoteHeld: body.QuoteHeld,
		Body:      body.Body,
	})
	if err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"id":         row.ID.String(),
		"rating":     row.Rating,
		"paid_try":   row.PaidTry,
		"quote_held": row.QuoteHeld,
		"body":       row.Body,
		"created_at": row.CreatedAt,
	})
}
