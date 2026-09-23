// The fourth rung: riders who volunteered.
//
// This is the competitor's "15 km radius motorcyclist call", and the reason
// it is the fourth rung rather than the whole feature is that a pool of
// strangers only works where there are strangers. The group, the club and
// the emergency contact exist from day one and in every province; the pool is
// what makes an alert on the D750 at midnight reach anybody at all, and only
// once nobody who knows the rider has answered in three minutes.
//
// Two problems had to be solved and both were solved by giving something up.
//
// The location problem. "Everybody broadcasts their position so we can find
// the nearest one" is a battery budget nobody would accept, a KVKK exposure
// nobody should accept, and a feature riders switch off. So a volunteer's
// position here is coarse (rounded to about a kilometre), stale (written only
// when the app already had a fix for its own reasons -- a ride ending, the
// hazard map being read -- never on a poll of its own), and unreadable by any
// human: no endpoint returns road_angels, and the only code that reads it
// turns it into a push and forgets the coordinates. The live query the
// product plan asks for is the push: the candidate's own phone knows where it
// is, and tapping "I am coming" is what sends a real fix.
//
// The direction problem. A volunteer who is woken gets the casualty's rough
// direction and distance and NOT their coordinates. Acking is what opens the
// position, and only the first acker's does -- the query is
// GetSOSAlertForViewer and the rule is a WHERE clause, not a check in Go.
// Eighteen riders who were woken and did not answer never learn where
// anybody is. That is the whole KVKK argument: the casualty's location is
// disclosed to exactly one person, the one who said they were coming, at the
// moment they said it, for the purpose they said it for.
package safety

import (
	"context"
	"errors"
	"math"
	"sort"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/road-crew/api/internal/db/sqlcdb"
	"github.com/road-crew/api/internal/domain"
	"github.com/road-crew/api/internal/hazard"
	"github.com/road-crew/api/internal/location"
	"github.com/road-crew/api/internal/push"
)

// AngelStatus is the switch, as the settings screen sees it.
type AngelStatus struct {
	Enabled bool
	// When the coarse square was last refreshed. Null means the app has not
	// had a fix to spare yet, which reads as "on, but not yet findable".
	SeenAt *time.Time
	// Whether that square is fresh enough to be a candidate. Derived rather
	// than stored so the screen and the ladder cannot disagree.
	Findable bool
}

func (s *Service) AngelStatus(ctx context.Context, userID uuid.UUID) (AngelStatus, error) {
	row, err := s.q.GetRoadAngel(ctx, userID)
	if errors.Is(err, pgx.ErrNoRows) {
		return AngelStatus{}, nil
	}
	if err != nil {
		return AngelStatus{}, err
	}
	return statusOf(row), nil
}

// EnableAngel switches the volunteer pool on. Idempotent, and deliberately
// does not carry a position: a rider who turns this on in a car park has
// nothing useful to record, and the first fix the app has to spare fills it.
func (s *Service) EnableAngel(ctx context.Context, userID uuid.UUID) (AngelStatus, error) {
	row, err := s.q.EnableRoadAngel(ctx, userID)
	if err != nil {
		return AngelStatus{}, err
	}
	return statusOf(row), nil
}

// DisableAngel switches it off, which deletes the row and the position with
// it. A flag would leave the last square sitting in the table, and a rider
// who opted out is entitled to assume it did not.
func (s *Service) DisableAngel(ctx context.Context, userID uuid.UUID) error {
	_, err := s.q.DisableRoadAngel(ctx, userID)
	return err
}

// RefreshAngel records a volunteer's coarse square.
//
// Called opportunistically by the app when it already has a fix -- never on a
// schedule of its own, which is the entire battery argument. The rounding
// happens here rather than on the phone because a client is not something to
// trust with somebody else's privacy guarantee.
func (s *Service) RefreshAngel(ctx context.Context, userID uuid.UUID, lat, lng float64) (AngelStatus, error) {
	if err := (location.Point{Lat: lat, Lng: lng}).Validate(); err != nil {
		return AngelStatus{}, err
	}
	coarseLat, coarseLng := coarsen(lat), coarsen(lng)
	row, err := s.q.SetRoadAngelPosition(ctx, sqlcdb.SetRoadAngelPositionParams{
		UserID: userID,
		Lat:    &coarseLat,
		Lng:    &coarseLng,
	})
	if errors.Is(err, pgx.ErrNoRows) {
		// Not a volunteer. Not the rider's mistake either -- they switched it
		// off on another device -- so the app is told which switch to offer
		// rather than shown an error.
		return AngelStatus{}, domain.E(domain.ErrForbidden, domain.ReasonAngelOff, "not a road angel")
	}
	if err != nil {
		return AngelStatus{}, err
	}
	return statusOf(row), nil
}

// coarsen rounds to domain.AngelGridDecimals places: about 1.1 km of
// latitude, and less than that of longitude at Turkish latitudes. Enough to
// answer "roughly within five kilometres", useless for following anybody.
func coarsen(v float64) float64 {
	p := math.Pow(10, domain.AngelGridDecimals)
	return math.Round(v*p) / p
}

func statusOf(row sqlcdb.RoadAngel) AngelStatus {
	st := AngelStatus{Enabled: true, SeenAt: row.SeenAt}
	st.Findable = row.Lat != nil && row.Lng != nil &&
		row.SeenAt != nil && time.Since(*row.SeenAt) < domain.AngelStaleAfter
	return st
}

// AlertView is one alert as somebody who is not the rider may see it.
//
// Returned only by ViewAlert, which is the only path that ever discloses a
// casualty's position to another rider.
type AlertView struct {
	Alert sqlcdb.SosAlert
	Name  string
}

// ViewAlert is the volunteer who answered, opening the map.
//
// The authorisation is entirely in the query: the rider themselves, or
// whoever holds acked_by. A volunteer who was woken and has not acked gets
// not-found, and so does one who was never woken at all -- deliberately the
// same answer, because telling the second one apart from the first would
// confirm that an alert with that id exists.
func (s *Service) ViewAlert(ctx context.Context, userID, alertID uuid.UUID) (AlertView, error) {
	row, err := s.q.GetSOSAlertForViewer(ctx, sqlcdb.GetSOSAlertForViewerParams{
		ID:     alertID,
		Viewer: userID,
	})
	if errors.Is(err, pgx.ErrNoRows) {
		return AlertView{}, domain.E(domain.ErrNotFound, domain.ReasonAlertNotFound, "alert")
	}
	if err != nil {
		return AlertView{}, err
	}
	name := row.DisplayName
	if name == "" {
		name = row.Username
	}
	return AlertView{
		Alert: sqlcdb.SosAlert{
			ID:         row.ID,
			UserID:     row.UserID,
			RideID:     row.RideID,
			Source:     row.Source,
			Lat:        row.Lat,
			Lng:        row.Lng,
			Note:       row.Note,
			Stage:      row.Stage,
			NextAt:     row.NextAt,
			AckedAt:    row.AckedAt,
			AckedBy:    row.AckedBy,
			ResolvedAt: row.ResolvedAt,
			CreatedAt:  row.CreatedAt,
		},
		Name: name,
	}, nil
}

// notifyAngels is one volunteer rung.
//
// Everything that can go wrong here is a reason to send nobody, never a
// reason to fail: the ladder has already woken the group, the club and the
// emergency contacts, and an error reaching strangers must not stop it
// finishing its climb.
func (s *Service) notifyAngels(ctx context.Context, alert sqlcdb.SosAlert, radiusKM float64) {
	if s.push == nil {
		return
	}
	// No fix means no ring. A rider whose phone never got a position cannot
	// be found by distance, and waking every volunteer in the country to say
	// "somebody, somewhere" is worse than waking nobody -- the group, the
	// club and the contacts all still got the alert.
	if alert.Lat == nil || alert.Lng == nil {
		s.log.InfoContext(ctx, "sos angels: no position", "alert_id", alert.ID)
		return
	}

	// The throttle, and the whole anti-abuse story for this rung.
	//
	// Raising an alert is deliberately not throttled (see Raise): a second
	// real emergency after a cancelled false alarm has to go through. Waking
	// strangers is different. A rider who raises six alerts in an hour wakes
	// their group and their club six times -- people who know them and can
	// judge -- and the volunteer pool once. Checked at the narrow ring only,
	// so that widening from 5 km to 15 km on the same alert is not stopped by
	// the key the same alert just set.
	if s.live != nil && int(alert.Stage) == domain.SOSStageAngels {
		ok, err := s.live.Allow(ctx, "angels:"+alert.UserID.String(), domain.AngelThrottle)
		if err != nil {
			// Fail open, the same call ride.SOS makes: a broken Redis must
			// not be what stops a real alert reaching anybody.
			s.log.WarnContext(ctx, "angel throttle", "alert_id", alert.ID, "err", err)
		} else if !ok {
			s.log.InfoContext(ctx, "sos angels: throttled", "alert_id", alert.ID, "user_id", alert.UserID)
			return
		}
	}

	radiusM := radiusKM * 1000
	box := hazard.BoxAround(*alert.Lat, *alert.Lng, radiusM)
	rows, err := s.q.ListRoadAngelsInBox(ctx, sqlcdb.ListRoadAngelsInBoxParams{
		MinLat:     box.MinLat,
		MaxLat:     box.MaxLat,
		MinLng:     box.MinLng,
		MaxLng:     box.MaxLng,
		StaleS:     int32(domain.AngelStaleAfter / time.Second),
		ExceptUser: alert.UserID,
		AlertID:    alert.ID,
		Lim:        domain.AngelBoxLimit,
	})
	if err != nil {
		s.log.WarnContext(ctx, "sos angels", "alert_id", alert.ID, "err", err)
		return
	}

	type candidate struct {
		userID  uuid.UUID
		metres  float64
		heading float64
	}
	near := make([]candidate, 0, len(rows))
	for _, row := range rows {
		if row.Lat == nil || row.Lng == nil {
			continue
		}
		// The box is a rectangle; the ring is a circle. Same split as the
		// hazard map: the index narrows, the trigonometry runs on what is
		// left.
		d := hazard.MetresBetween(*alert.Lat, *alert.Lng, *row.Lat, *row.Lng)
		if d > radiusM {
			continue
		}
		near = append(near, candidate{
			userID:  row.UserID,
			metres:  d,
			heading: bearing(*row.Lat, *row.Lng, *alert.Lat, *alert.Lng),
		})
	}
	sort.Slice(near, func(i, j int) bool { return near[i].metres < near[j].metres })
	if len(near) > domain.AngelMaxPerStage {
		near = near[:domain.AngelMaxPerStage]
	}

	name := s.nameOf(ctx, alert.UserID)
	sent := 0
	for _, c := range near {
		n, err := s.q.RecordVolunteerPing(ctx, sqlcdb.RecordVolunteerPingParams{
			AlertID:  alert.ID,
			UserID:   c.userID,
			RadiusKm: int32(math.Round(radiusKM)),
		})
		if err != nil {
			s.log.WarnContext(ctx, "angel ping", "alert_id", alert.ID, "err", err)
			continue
		}
		if n == 0 {
			// Already woken by the narrower ring, or by a racing sweep.
			continue
		}
		sent++
		userID := c.userID
		// The payload is the argument. A distance, a direction, and an id --
		// no coordinates, no ride, no note, and not even the casualty's
		// position rounded. A volunteer decides whether to go on "3 km, to
		// the north-east", and learns where only by saying they are going.
		notification := push.Notification{
			Kind:     push.KindAngelCall,
			Subject:  name,
			Priority: "high",
			Data: map[string]any{
				"type":       "angel_call",
				"alert_id":   alert.ID.String(),
				"distance_m": int(math.Round(c.metres)),
				"bearing":    int(math.Round(c.heading)),
			},
		}
		s.background(ctx, func(bg context.Context) { s.push.NotifyUser(bg, userID, notification) })
	}
	// The line worth having: "the rung ran" and "the rung ran and found
	// nobody" are different bug reports, and in a province with four users
	// the second one is not a bug at all.
	s.log.InfoContext(ctx, "sos angel tier",
		"alert_id", alert.ID,
		"radius_km", radiusKM,
		"candidates", len(near),
		"woken", sent,
	)
}

// bearing is the initial great-circle course from one fix to another, in
// degrees clockwise from north. Used for one thing: telling a volunteer which
// way to look without telling them where to look.
func bearing(fromLat, fromLng, toLat, toLng float64) float64 {
	φ1, φ2 := fromLat*math.Pi/180, toLat*math.Pi/180
	Δλ := (toLng - fromLng) * math.Pi / 180
	y := math.Sin(Δλ) * math.Cos(φ2)
	x := math.Cos(φ1)*math.Sin(φ2) - math.Sin(φ1)*math.Cos(φ2)*math.Cos(Δλ)
	deg := math.Atan2(y, x) * 180 / math.Pi
	if deg < 0 {
		deg += 360
	}
	return deg
}
