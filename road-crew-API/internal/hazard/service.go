// Package hazard is what is on the road ahead: speed traps, spilled diesel,
// gravel on a bend, a crash, an animal.
//
// The hard part is not collecting pins, it is throwing them away. A map of
// two-week-old warnings is worse than no map, because a rider who has been
// told about three radars that were not there stops braking for the fourth
// one that is. So everything here bends towards forgetting:
//
//   - every reported hazard carries an expiry the moment it is dropped, set
//     by what the thing itself tends to last (domain.HazardLives);
//   - the riders who pass it are asked whether it is still there; a yes buys
//     it another full lifetime, two noes take it off the map;
//   - a second report on top of a first is a confirmation, not a second pin;
//   - a hazard reported heading north is not shown to a rider heading south.
//
// The permanent layer -- fixed camera gantries, chronic black spots -- shares
// the table and every read path. It has no clock; only the votes can move it.
package hazard

import (
	"context"
	"errors"
	"log/slog"
	"math"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/road-crew/api/internal/db/sqlcdb"
	"github.com/road-crew/api/internal/domain"
	"github.com/road-crew/api/internal/respect"
)

type Deps struct {
	Pool *pgxpool.Pool
	// Optional: without it pins still live and die on votes, they just earn
	// nobody anything. Unit tests run without it.
	Respect *respect.Service
	Log     *slog.Logger
}

type Service struct {
	pool    *pgxpool.Pool
	q       *sqlcdb.Queries
	respect *respect.Service
	log     *slog.Logger
}

func New(d Deps) *Service {
	if d.Log == nil {
		d.Log = slog.Default()
	}
	return &Service{pool: d.Pool, q: sqlcdb.New(d.Pool), respect: d.Respect, log: d.Log}
}

type ReportInput struct {
	Kind string
	Lat  float64
	Lng  float64
	// The direction the rider was travelling when they dropped the pin.
	// Absent means the warning applies in both directions, which is the safe
	// reading of "we do not know".
	Heading *float64
}

// Report drops a pin, or -- when one of the same kind is already sitting on
// the same stretch of road pointing the same way -- confirms that one.
//
// The dedupe is not a nicety. Six riders in a group hit the same gravel
// within four seconds of each other; without this the bend ends up with six
// pins, the map looks like a disaster zone, and the next rider learns to
// ignore gravel. Folding them into one pin with six confirmations says
// exactly the same thing, only truthfully.
func (s *Service) Report(ctx context.Context, userID uuid.UUID, in ReportInput) (sqlcdb.Hazard, error) {
	if !domain.ValidHazardKind(in.Kind) {
		return sqlcdb.Hazard{}, domain.E(domain.ErrInvalid, domain.ReasonHazardKind, "kind")
	}
	if err := validCoords(in.Lat, in.Lng); err != nil {
		return sqlcdb.Hazard{}, err
	}
	heading := validHeading(in.Heading)

	box := BoxAround(in.Lat, in.Lng, domain.HazardDedupeM)
	existing, err := s.q.FindNearbyHazard(ctx, sqlcdb.FindNearbyHazardParams{
		Kind:   in.Kind,
		MinLat: box.MinLat,
		MaxLat: box.MaxLat,
		MinLng: box.MinLng,
		MaxLng: box.MaxLng,
	})
	switch {
	case err == nil &&
		MetresBetween(in.Lat, in.Lng, existing.Lat, existing.Lng) <= domain.HazardDedupeM &&
		SameDirection(heading, existing.Heading):
		// Their own pin, reported again: nothing to confirm, and letting a
		// rider vote for themselves would make a single phone enough to keep
		// a hazard alive forever.
		if existing.ReporterID != nil && *existing.ReporterID == userID {
			return existing, nil
		}
		return s.vote(ctx, userID, existing, true)
	case err != nil && !errors.Is(err, pgx.ErrNoRows):
		return sqlcdb.Hazard{}, err
	}

	return s.q.CreateHazard(ctx, sqlcdb.CreateHazardParams{
		ReporterID: &userID,
		Kind:       in.Kind,
		Lat:        in.Lat,
		Lng:        in.Lng,
		Heading:    heading,
		LifeS:      int32(lifeOf(in.Kind) / time.Second),
	})
}

type NearbyInput struct {
	Lat      float64
	Lng      float64
	RadiusKM float64
	// When set, hazards facing the other way are left out. The app sends the
	// rider's own heading while moving and omits it while they are stopped
	// and looking at the map, where everything is interesting.
	Heading *float64
}

// Nearby is everything still worth believing around a point.
//
// The database narrows by bounding box; the true distance and the direction
// filter are applied here, on the few hundred rows that survive. Doing both
// in SQL would mean trigonometry in the WHERE clause and no index.
func (s *Service) Nearby(ctx context.Context, in NearbyInput) ([]sqlcdb.Hazard, error) {
	if err := validCoords(in.Lat, in.Lng); err != nil {
		return nil, err
	}
	if in.RadiusKM <= 0 || in.RadiusKM > domain.HazardMaxRadiusKM || math.IsNaN(in.RadiusKM) {
		return nil, domain.E(domain.ErrInvalid, domain.ReasonInvalidField, "radius_km")
	}
	heading := validHeading(in.Heading)

	radiusM := in.RadiusKM * 1000
	box := BoxAround(in.Lat, in.Lng, radiusM)
	rows, err := s.q.ListHazardsInBox(ctx, sqlcdb.ListHazardsInBoxParams{
		Limit:              domain.HazardMaxResults,
		MinLat:             box.MinLat,
		MaxLat:             box.MaxLat,
		MinLng:             box.MinLng,
		MaxLng:             box.MaxLng,
		DenyLimit:          domain.HazardDenyLimit,
		PermanentDenyLimit: domain.HazardPermanentDenyLimit,
	})
	if err != nil {
		return nil, err
	}

	out := make([]sqlcdb.Hazard, 0, len(rows))
	for _, row := range rows {
		if MetresBetween(in.Lat, in.Lng, row.Lat, row.Lng) > radiusM {
			continue
		}
		if !SameDirection(heading, row.Heading) {
			continue
		}
		out = append(out, row)
	}
	return out, nil
}

// Vote answers "is it still there?".
//
// A first yes from a rider renews the hazard's whole lifetime; a first no
// counts against it, and enough of them take it off every map. Second and
// later votes from the same rider change nothing at all -- the row is already
// there and the counters do not move -- which is the only thing standing
// between this map and one angry rider with a thumb.
func (s *Service) Vote(ctx context.Context, userID, hazardID uuid.UUID, stillThere bool) (sqlcdb.Hazard, error) {
	row, err := s.q.GetHazard(ctx, hazardID)
	if errors.Is(err, pgx.ErrNoRows) {
		return sqlcdb.Hazard{}, domain.E(domain.ErrNotFound, domain.ReasonHazardNotFound, "hazard")
	}
	if err != nil {
		return sqlcdb.Hazard{}, err
	}
	// A rider cannot vouch for their own pin: one phone would then be enough
	// to keep a hazard on the map indefinitely.
	if row.ReporterID != nil && *row.ReporterID == userID {
		return sqlcdb.Hazard{}, domain.E(domain.ErrConflict, domain.ReasonHazardOwnPin, "own pin")
	}
	return s.vote(ctx, userID, row, stillThere)
}

func (s *Service) vote(ctx context.Context, userID uuid.UUID, row sqlcdb.Hazard, stillThere bool) (sqlcdb.Hazard, error) {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return sqlcdb.Hazard{}, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	q := s.q.WithTx(tx)

	first, err := q.RecordHazardVote(ctx, sqlcdb.RecordHazardVoteParams{
		HazardID:   row.ID,
		UserID:     userID,
		StillThere: stillThere,
	})
	if err != nil {
		return sqlcdb.Hazard{}, err
	}
	if first == 0 {
		// Already voted. Their opinion is recorded; saying it twice is not
		// worth twice as much.
		return row, nil
	}

	out := row
	if stillThere {
		out, err = q.ConfirmHazard(ctx, sqlcdb.ConfirmHazardParams{
			ID:    row.ID,
			LifeS: int32(lifeOf(row.Kind) / time.Second),
		})
	} else {
		out, err = q.DenyHazard(ctx, row.ID)
	}
	if err != nil {
		return sqlcdb.Hazard{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return sqlcdb.Hazard{}, err
	}
	s.settle(ctx, out)
	return out, nil
}

// settle pays -- or unpays -- the rider who dropped the pin.
//
// A pin is worth something once somebody who is not its author has vouched
// for it, and it stops being worth anything the moment enough riders say the
// road disagrees. Both directions run off the same source key, so the award
// and its revocation are the same fact seen twice.
//
// Kept outside the transaction on purpose: the vote is the thing that had to
// be durable, and respect is never the reason a vote fails. A permanent pin
// pays nobody -- reporter_id is null on the seeded layer anyway.
func (s *Service) settle(ctx context.Context, row sqlcdb.Hazard) {
	if s.respect == nil || row.ReporterID == nil {
		return
	}
	key := respect.HazardKey(row.ID)
	if int(row.Denials) >= denyLimit(row.Permanent) {
		s.respect.Revoke(ctx, *row.ReporterID, domain.RespectHazard, key)
		return
	}
	if row.Confirms > 0 {
		s.respect.Award(ctx, *row.ReporterID, domain.RespectHazard, key)
	}
}

// denyLimit is how many riders saying "gone" takes a pin off the map. The
// same arithmetic ListHazardsInBox does, in one place rather than two.
func denyLimit(permanent bool) int {
	if permanent {
		return domain.HazardPermanentDenyLimit
	}
	return domain.HazardDenyLimit
}

// Delete removes a rider's own pin. The mis-tap is the case that matters:
// a glove on a grid of large buttons hits the wrong one often enough that
// taking it back has to be possible, and a pin nobody else has voted on has
// no business waiting four hours to expire.
func (s *Service) Delete(ctx context.Context, userID, hazardID uuid.UUID) error {
	row, err := s.q.GetHazard(ctx, hazardID)
	if errors.Is(err, pgx.ErrNoRows) {
		return domain.E(domain.ErrNotFound, domain.ReasonHazardNotFound, "hazard")
	}
	if err != nil {
		return err
	}
	// Someone else's pin, or a permanent one, is a pin this rider cannot see
	// the delete button for.
	if row.ReporterID == nil || *row.ReporterID != userID {
		return domain.E(domain.ErrNotFound, domain.ReasonHazardNotFound, "hazard")
	}
	return s.q.DeleteHazard(ctx, hazardID)
}

// --- fuel -----------------------------------------------------------------

// The range estimate does not live here; it lives on the phone, which is the
// only place that knows what the odometer reads right now. What the server
// owns is the three figures it is built from.

// Run purges hazards that expired long enough ago that nobody will ever ask
// about them again. Every read already filters on the clock, so this is
// housekeeping rather than correctness -- hence daily, and hence a warning
// rather than a crash when it fails.
func (s *Service) Run(ctx context.Context) {
	t := time.NewTicker(24 * time.Hour)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
			n, err := s.q.DeleteExpiredHazards(ctx, domain.HazardPurgeGraceDays)
			if err != nil {
				s.log.WarnContext(ctx, "purge hazards", "err", err)
				continue
			}
			if n > 0 {
				s.log.InfoContext(ctx, "purged expired hazards", "rows", n)
			}
		}
	}
}

// --- geometry -------------------------------------------------------------

// Mean earth radius, the figure WGS84 quotes.
const earthRadiusM = 6_371_008.8

// Box is a latitude/longitude rectangle: what a btree can answer without
// PostGIS. See the index comment in 0012_hazards.
type Box struct {
	MinLat, MaxLat float64
	MinLng, MaxLng float64
}

// Exported, like MetresBetween below, because the volunteer pool
// (internal/safety) and the partner network (internal/partner) ask the same
// question of the same kind of btree index. A third copy of the haversine
// would be a third place to get the cosine of the latitude wrong.
//
// BoxAround is the smallest rectangle containing every point within radiusM
// of a centre -- or the nearest thing to it that stays finite near the poles.
//
// A degree of latitude is the same everywhere; a degree of longitude shrinks
// with the cosine of the latitude, which at Istanbul's 41 degrees means a
// longitude degree is three quarters of a latitude one. Ignoring that would
// make every search box a quarter too narrow east to west.
func BoxAround(lat, lng, radiusM float64) Box {
	dLat := degrees(radiusM / earthRadiusM)
	// Near the poles the cosine goes to zero and the longitude span to
	// infinity; clamping to the whole range is both correct and harmless,
	// since the caller filters by true distance anyway.
	cos := math.Cos(radians(lat))
	dLng := 180.0
	if cos > 1e-6 {
		dLng = math.Min(180, degrees(radiusM/(earthRadiusM*cos)))
	}
	return Box{
		MinLat: math.Max(-90, lat-dLat),
		MaxLat: math.Min(90, lat+dLat),
		MinLng: math.Max(-180, lng-dLng),
		MaxLng: math.Min(180, lng+dLng),
	}
}

// MetresBetween is the great-circle distance between two fixes.
func MetresBetween(lat1, lng1, lat2, lng2 float64) float64 {
	dLat := radians(lat2 - lat1)
	dLng := radians(lng2 - lng1)
	h := math.Sin(dLat/2)*math.Sin(dLat/2) +
		math.Cos(radians(lat1))*math.Cos(radians(lat2))*math.Sin(dLng/2)*math.Sin(dLng/2)
	return 2 * earthRadiusM * math.Asin(math.Min(1, math.Sqrt(h)))
}

// SameDirection reports whether a rider heading `rider` should be warned
// about a hazard reported heading `hazard`.
//
// An unknown heading on either side means yes. That asymmetry is deliberate:
// warning about something on the far carriageway is annoying, but staying
// quiet about spilled diesel because the fix arrived without a heading is
// dangerous. Not knowing resolves towards telling the rider.
func SameDirection(rider, hazard *float64) bool {
	if rider == nil || hazard == nil {
		return true
	}
	return headingDelta(*rider, *hazard) <= domain.HazardHeadingToleranceDeg
}

// headingDelta is the smaller of the two angles between two bearings, so
// 350 and 10 degrees are twenty degrees apart rather than three hundred.
func headingDelta(a, b float64) float64 {
	d := math.Mod(math.Abs(a-b), 360)
	if d > 180 {
		d = 360 - d
	}
	return d
}

func radians(deg float64) float64 { return deg * math.Pi / 180 }
func degrees(rad float64) float64 { return rad * 180 / math.Pi }

// lifeOf is how long a kind is believed without anyone vouching for it.
// An unknown kind cannot reach here (Report rejects it), but a row written by
// hand could, so it falls back to the shortest life rather than to forever.
func lifeOf(kind string) time.Duration {
	if life, ok := domain.HazardLives[kind]; ok {
		return life
	}
	return time.Hour
}

func validCoords(lat, lng float64) error {
	if math.IsNaN(lat) || lat < -90 || lat > 90 {
		return domain.E(domain.ErrInvalid, domain.ReasonInvalidField, "lat")
	}
	if math.IsNaN(lng) || lng < -180 || lng > 180 {
		return domain.E(domain.ErrInvalid, domain.ReasonInvalidField, "lng")
	}
	return nil
}

// validHeading normalises to [0, 360) rather than refusing 360, which is the
// one value a client computing `heading % 360` on a float will eventually
// produce. A heading that is not a number is "unknown", not an error: a bad
// compass reading must never stop a rider reporting spilled diesel.
func validHeading(h *float64) *float64 {
	if h == nil || math.IsNaN(*h) || math.IsInf(*h, 0) {
		return nil
	}
	v := math.Mod(*h, 360)
	if v < 0 {
		v += 360
	}
	return &v
}
