package segment

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"math"
	"strings"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/road-crew/api/internal/db/sqlcdb"
	"github.com/road-crew/api/internal/domain"
	"github.com/road-crew/api/internal/location"
	"github.com/road-crew/api/internal/push"
	"github.com/road-crew/api/internal/respect"
)

// Deps are the collaborators. Push and Respect are optional the way they are
// everywhere else here: without them a pass is still recorded, the rider just
// is not told and does not get the points.
type Deps struct {
	Pool    *pgxpool.Pool
	Live    *location.Service
	Push    *push.Service
	Respect *respect.Service
	Log     *slog.Logger
}

type Service struct {
	q       *sqlcdb.Queries
	live    *location.Service
	push    *push.Service
	respect *respect.Service
	log     *slog.Logger
}

func New(d Deps) *Service {
	if d.Log == nil {
		d.Log = slog.Default()
	}
	return &Service{
		q:       sqlcdb.New(d.Pool),
		live:    d.Live,
		push:    d.Push,
		respect: d.Respect,
		log:     d.Log,
	}
}

// RespectKey is the source key for a smooth pass. Keyed on the ride as well
// as the segment, so the same Sunday can never pay twice however many times
// the ride-end pass is replayed -- the same property respect_events gets from
// its unique index, spelled the same way.
func RespectKey(segmentID, rideID uuid.UUID) string {
	return "segment:" + segmentID.String() + ":ride:" + rideID.String()
}

// --- making one -----------------------------------------------------------

// CreateInput is a slice of a ride the rider was on, and a name for it.
//
// There is no way to post coordinates. A segment is a road somebody rode,
// which is the only source this product has and the only one it wants: no
// map provider, no imported GPX of a track day, and nothing a client can
// invent.
type CreateInput struct {
	RideID uuid.UUID
	Name   string
	// The half-open slice of the ride's saved route, as the app's own
	// indices into what GET /v1/history/{id} returned it.
	From, To   int
	Visibility string
	// Required exactly when Visibility is "club".
	ClubID *uuid.UUID
}

func (s *Service) Create(ctx context.Context, userID uuid.UUID, in CreateInput) (sqlcdb.Segment, error) {
	name := strings.TrimSpace(in.Name)
	if name == "" || len([]rune(name)) > 60 {
		return sqlcdb.Segment{}, domain.E(domain.ErrInvalid, domain.ReasonInvalidField, "name")
	}
	switch in.Visibility {
	case "private", "public":
		if in.ClubID != nil {
			return sqlcdb.Segment{}, domain.E(domain.ErrInvalid, domain.ReasonSegmentVisibility,
				"only a club segment belongs to a club")
		}
	case "club":
		if in.ClubID == nil {
			return sqlcdb.Segment{}, domain.E(domain.ErrInvalid, domain.ReasonSegmentVisibility,
				"a club segment needs a club")
		}
		if _, err := s.q.GetClubMember(ctx, sqlcdb.GetClubMemberParams{
			ClubID: *in.ClubID,
			UserID: userID,
		}); errors.Is(err, pgx.ErrNoRows) {
			return sqlcdb.Segment{}, domain.E(domain.ErrForbidden, domain.ReasonNotClubMember,
				"not a club member")
		} else if err != nil {
			return sqlcdb.Segment{}, err
		}
	default:
		return sqlcdb.Segment{}, domain.E(domain.ErrInvalid, domain.ReasonSegmentVisibility, "visibility")
	}

	// One account cannot fill a city's box index on its own.
	used, err := s.q.CountSegmentsForCreator(ctx, &userID)
	if err != nil {
		return sqlcdb.Segment{}, err
	}
	if int(used) >= domain.SegmentsPerRider {
		return sqlcdb.Segment{}, domain.E(domain.ErrConflict, domain.ReasonSegmentLimit,
			"too many segments")
	}

	// The ride has to be one this rider was on. Reusing the membership check
	// rather than inventing one: a rider who can see the route in their
	// history is a rider who can name part of it.
	m, err := s.q.GetRideMember(ctx, sqlcdb.GetRideMemberParams{RideID: in.RideID, UserID: userID})
	if errors.Is(err, pgx.ErrNoRows) ||
		(err == nil && m.Status != domain.MemberJoined && m.Status != domain.MemberLeft) {
		return sqlcdb.Segment{}, domain.E(domain.ErrForbidden, domain.ReasonNotMember, "not a ride member")
	}
	if err != nil {
		return sqlcdb.Segment{}, err
	}

	route, err := s.q.GetRideRoute(ctx, in.RideID)
	if errors.Is(err, pgx.ErrNoRows) || (err == nil && len(route.Points) == 0) {
		return sqlcdb.Segment{}, domain.E(domain.ErrNotFound, domain.ReasonSegmentNoRoute,
			"this ride has no recorded route")
	}
	if err != nil {
		return sqlcdb.Segment{}, err
	}
	var fixes []location.TrackPoint
	if err := json.Unmarshal(route.Points, &fixes); err != nil {
		return sqlcdb.Segment{}, domain.E(domain.ErrNotFound, domain.ReasonSegmentNoRoute,
			"this ride has no recorded route")
	}
	if in.From < 0 || in.To > len(fixes) || in.To-in.From < 2 {
		return sqlcdb.Segment{}, domain.E(domain.ErrInvalid, domain.ReasonSegmentRange, "range")
	}

	raw := make([]Point, 0, in.To-in.From)
	for _, f := range fixes[in.From:in.To] {
		raw = append(raw, Point{Lat: f.Lat, Lng: f.Lng})
	}
	length := Length(raw)
	if length < domain.SegmentMinM || length > domain.SegmentMaxM {
		return sqlcdb.Segment{}, domain.E(domain.ErrInvalid, domain.ReasonSegmentLength, "length")
	}

	nodes := Resample(raw, domain.SegmentNodeSpacingM)
	encoded, err := json.Marshal(nodes)
	if err != nil {
		return sqlcdb.Segment{}, err
	}
	// The box is padded here, once, so that every read of it is a plain
	// comparison and no caller has to remember the tolerance.
	box := Bounds(nodes, domain.SegmentGapToleranceM)
	return s.q.CreateSegment(ctx, sqlcdb.CreateSegmentParams{
		CreatorID:  &userID,
		ClubID:     in.ClubID,
		Name:       name,
		Visibility: in.Visibility,
		Points:     encoded,
		LengthM:    int32(math.Round(length)),
		MinLat:     box.MinLat,
		MaxLat:     box.MaxLat,
		MinLng:     box.MinLng,
		MaxLng:     box.MaxLng,
	})
}

func (s *Service) Delete(ctx context.Context, userID, segmentID uuid.UUID) error {
	n, err := s.q.DeleteSegment(ctx, sqlcdb.DeleteSegmentParams{ID: segmentID, CreatorID: &userID})
	if err != nil {
		return err
	}
	if n == 0 {
		// Not "forbidden": whether somebody else's segment exists is not this
		// rider's business, and the same answer covers both.
		return domain.E(domain.ErrNotFound, domain.ReasonSegmentNotFound, "segment")
	}
	return nil
}

// --- reading --------------------------------------------------------------

type Listing struct {
	Segment  sqlcdb.Segment
	Passes   int
	MyPasses int
}

func (s *Service) List(ctx context.Context, userID uuid.UUID) ([]Listing, error) {
	rows, err := s.q.ListSegmentsForUser(ctx, sqlcdb.ListSegmentsForUserParams{
		UserID: userID,
		Lim:    domain.SegmentBoardPage,
	})
	if err != nil {
		return nil, err
	}
	out := make([]Listing, 0, len(rows))
	for _, r := range rows {
		out = append(out, Listing{Segment: r.Segment, Passes: int(r.Passes), MyPasses: int(r.MyPasses)})
	}
	return out, nil
}

// Get returns a segment the rider is allowed to see.
func (s *Service) Get(ctx context.Context, userID, segmentID uuid.UUID) (sqlcdb.Segment, error) {
	seg, err := s.q.GetSegment(ctx, segmentID)
	if errors.Is(err, pgx.ErrNoRows) {
		return sqlcdb.Segment{}, domain.E(domain.ErrNotFound, domain.ReasonSegmentNotFound, "segment")
	}
	if err != nil {
		return sqlcdb.Segment{}, err
	}
	ok, err := s.visible(ctx, userID, seg)
	if err != nil {
		return sqlcdb.Segment{}, err
	}
	if !ok {
		return sqlcdb.Segment{}, domain.E(domain.ErrNotFound, domain.ReasonSegmentNotFound, "segment")
	}
	return seg, nil
}

func (s *Service) visible(ctx context.Context, userID uuid.UUID, seg sqlcdb.Segment) (bool, error) {
	if seg.Visibility == "public" || (seg.CreatorID != nil && *seg.CreatorID == userID) {
		return true, nil
	}
	if seg.Visibility != "club" || seg.ClubID == nil {
		return false, nil
	}
	_, err := s.q.GetClubMember(ctx, sqlcdb.GetClubMemberParams{ClubID: *seg.ClubID, UserID: userID})
	if errors.Is(err, pgx.ErrNoRows) {
		return false, nil
	}
	return err == nil, err
}

// Entry is one rider on one segment board.
type Entry struct {
	UserID      uuid.UUID
	Username    string
	DisplayName string
	AvatarURL   *string
	Novice      bool
	// 0..100, or nil when nothing they did here carried a score.
	Best   *int
	Passes int
	// Passes left out for going past the speed ceiling. Shown rather than
	// hidden, the same as the monthly board: a table that quietly disagrees
	// with a rider's own history is a bug as far as that rider is concerned.
	ExcludedPasses int
}

// Board is one segment, one direction, one scope.
type Board struct {
	Segment sqlcdb.Segment
	Scope   string
	Reverse bool
	// Filled for the "me" scope: the rider's own passes, newest first.
	Mine []sqlcdb.SegmentPass
	// Filled for the club and public scopes.
	Entries []Entry
}

// Boards reads one segment board.
//
// "me" is the default everywhere it is offered, and it is first here too: the
// comparison that is always fair and never puts anybody on a road they would
// not otherwise be on is the one with themselves last month.
func (s *Service) Boards(
	ctx context.Context, userID, segmentID uuid.UUID, scope string, reverse bool,
) (Board, error) {
	seg, err := s.Get(ctx, userID, segmentID)
	if err != nil {
		return Board{}, err
	}
	board := Board{Segment: seg, Scope: scope, Reverse: reverse}

	switch scope {
	case "", "me":
		board.Scope = "me"
		board.Mine, err = s.q.ListMySegmentPasses(ctx, sqlcdb.ListMySegmentPassesParams{
			SegmentID: segmentID,
			UserID:    userID,
			Reverse:   reverse,
			Lim:       domain.SegmentBoardPage,
		})
		return board, err

	case "club":
		// The club board belongs to the club that owns the segment. A
		// private or public segment has no club board, and saying so is
		// better than quietly showing an empty one.
		if seg.ClubID == nil {
			return Board{}, domain.E(domain.ErrInvalid, domain.ReasonSegmentScope,
				"this segment has no club board")
		}
		rows, err := s.q.SegmentClubBoard(ctx, sqlcdb.SegmentClubBoardParams{
			SegmentID:    segmentID,
			ClubID:       *seg.ClubID,
			Reverse:      reverse,
			SpeedCeiling: domain.BoardSpeedCeilingMs,
			Lim:          domain.SegmentBoardPage,
		})
		if err != nil {
			return Board{}, err
		}
		for _, r := range rows {
			board.Entries = append(board.Entries, Entry{
				UserID:         r.ID,
				Username:       r.Username,
				DisplayName:    r.DisplayName,
				AvatarURL:      r.AvatarUrl,
				Novice:         r.Novice,
				Best:           score(r.Best),
				Passes:         int(r.Passes),
				ExcludedPasses: int(r.ExcludedPasses),
			})
		}
		return board, nil

	case "public":
		rows, err := s.q.SegmentPublicBoard(ctx, sqlcdb.SegmentPublicBoardParams{
			SegmentID:    segmentID,
			Reverse:      reverse,
			SpeedCeiling: domain.BoardSpeedCeilingMs,
			Lim:          domain.SegmentBoardPage,
		})
		if err != nil {
			return Board{}, err
		}
		for _, r := range rows {
			board.Entries = append(board.Entries, Entry{
				UserID:      r.ID,
				Username:    r.Username,
				DisplayName: r.DisplayName,
				AvatarURL:   r.AvatarUrl,
				Novice:      r.Novice,
				Best:        score(r.Best),
				Passes:      int(r.Passes),
			})
		}
		return board, nil
	}
	return Board{}, domain.E(domain.ErrInvalid, domain.ReasonSegmentScope, "scope")
}

// score turns the query's "minus one means there was nothing" back into the
// absence it stands for. Nought is a bad day; nil is no day at all.
func score(v int32) *int {
	if v < 0 {
		return nil
	}
	n := int(v)
	return &n
}

// RidePasses is what one rider went through on one ride, for the summary
// screen, with their standing on each.
type RidePass struct {
	Pass sqlcdb.SegmentPass
	Name string
	// The best they had done on this segment in this direction BEFORE this
	// pass, or nil when this was the first. What makes the summary able to
	// say "kendi rekorun" without the app guessing.
	PreviousBest *int
	LengthM      int
}

func (s *Service) RidePasses(ctx context.Context, userID, rideID uuid.UUID) ([]RidePass, error) {
	rows, err := s.q.ListRideSegmentPasses(ctx, sqlcdb.ListRideSegmentPassesParams{
		RideID: rideID,
		UserID: userID,
	})
	if err != nil {
		return nil, err
	}
	out := make([]RidePass, 0, len(rows))
	for _, r := range rows {
		best, err := s.previousBest(ctx, r.SegmentPass)
		if err != nil {
			return nil, err
		}
		out = append(out, RidePass{
			Pass:         r.SegmentPass,
			Name:         r.Name,
			LengthM:      int(r.LengthM),
			PreviousBest: best,
		})
	}
	return out, nil
}

func (s *Service) previousBest(ctx context.Context, p sqlcdb.SegmentPass) (*int, error) {
	v, err := s.q.SegmentPersonalBest(ctx, sqlcdb.SegmentPersonalBestParams{
		SegmentID:    p.SegmentID,
		UserID:       p.UserID,
		Reverse:      p.Reverse,
		ExceptID:     p.ID,
		SpeedCeiling: domain.BoardSpeedCeilingMs,
	})
	if err != nil {
		return nil, err
	}
	return score(v), nil
}

// --- what a finished ride went through ------------------------------------

// AfterRide matches every rider's trace against the segments near it.
//
// It runs BEFORE history.Persist clears the live state, because the per-rider
// traces only exist in Redis: the permanent route is one track chosen to
// represent the group, and crediting twenty riders with the leader's riding
// would be worse than recording nothing.
//
// Best effort and idempotent, like every other ride-end pass: a pass row is
// keyed on (segment, rider, ride, direction) and a replay writes nothing.
// Nothing about a finished ride fails because of this.
func (s *Service) AfterRide(ctx context.Context, rideID uuid.UUID) {
	if s.live == nil {
		return
	}
	tracks, err := s.live.Tracks(ctx, rideID)
	if err != nil {
		s.log.ErrorContext(ctx, "segment: tracks", "ride_id", rideID, "err", err)
		return
	}
	s.ApplyTracks(ctx, rideID, tracks)
}

// ApplyTracks is AfterRide with the traces already in hand.
//
// Separate so that everything below can be exercised against a real database
// without a Redis holding a trace that Put would have restamped: the live
// service rewrites a fix whose clock is too far from the server's, which is
// right for a phone and impossible for a test that needs a ride from last
// Sunday.
func (s *Service) ApplyTracks(
	ctx context.Context, rideID uuid.UUID, tracks map[uuid.UUID]location.Track,
) {
	riders := make([]uuid.UUID, 0, len(tracks))
	var box Box
	first := true
	for id, t := range tracks {
		if len(t.Points) < 2 {
			continue
		}
		riders = append(riders, id)
		b := TraceBounds(t.Points, domain.SegmentToleranceM)
		if first {
			box, first = b, false
			continue
		}
		box = Box{
			MinLat: math.Min(box.MinLat, b.MinLat), MaxLat: math.Max(box.MaxLat, b.MaxLat),
			MinLng: math.Min(box.MinLng, b.MinLng), MaxLng: math.Max(box.MaxLng, b.MaxLng),
		}
	}
	if len(riders) == 0 {
		return
	}

	clubRows, err := s.q.ListClubIDsForUsers(ctx, riders)
	if err != nil {
		s.log.ErrorContext(ctx, "segment: rider clubs", "ride_id", rideID, "err", err)
		return
	}
	clubsOf := make(map[uuid.UUID]map[uuid.UUID]bool, len(riders))
	clubIDs := make([]uuid.UUID, 0, len(clubRows))
	for _, r := range clubRows {
		if clubsOf[r.UserID] == nil {
			clubsOf[r.UserID] = map[uuid.UUID]bool{}
		}
		clubsOf[r.UserID][r.ClubID] = true
		clubIDs = append(clubIDs, r.ClubID)
	}

	// The pre-filter. Scanning every segment in the country for every
	// finished ride does not scale and never would; this is one indexed box
	// read, capped, and the ceiling is written up in 0016_segments.
	candidates, err := s.q.ListSegmentsInBox(ctx, sqlcdb.ListSegmentsInBoxParams{
		MinLat:   box.MinLat,
		MaxLat:   box.MaxLat,
		MinLng:   box.MinLng,
		MaxLng:   box.MaxLng,
		RiderIds: riders,
		ClubIds:  clubIDs,
		Lim:      domain.SegmentCandidates,
	})
	if err != nil {
		s.log.ErrorContext(ctx, "segment: candidates", "ride_id", rideID, "err", err)
		return
	}
	if len(candidates) == 0 {
		return
	}

	for _, seg := range candidates {
		var nodes []Point
		if err := json.Unmarshal(seg.Points, &nodes); err != nil {
			s.log.WarnContext(ctx, "segment: geometry", "segment_id", seg.ID, "err", err)
			continue
		}
		segBox := Box{MinLat: seg.MinLat, MaxLat: seg.MaxLat, MinLng: seg.MinLng, MaxLng: seg.MaxLng}
		for _, rider := range riders {
			// The visibility cut the SQL could not make per row: a private
			// segment belongs to one rider on this ride, not to all of them.
			if !allowed(seg, rider, clubsOf[rider]) {
				continue
			}
			fixes := tracks[rider].Points
			if !segBox.Overlaps(TraceBounds(fixes, domain.SegmentToleranceM)) {
				continue
			}
			for _, pass := range Match(nodes, fixes) {
				s.record(ctx, seg, rider, rideID, pass, fixes)
			}
		}
	}
}

func allowed(seg sqlcdb.Segment, rider uuid.UUID, clubs map[uuid.UUID]bool) bool {
	switch seg.Visibility {
	case "public":
		return true
	case "club":
		return seg.ClubID != nil && clubs[*seg.ClubID]
	default:
		return seg.CreatorID != nil && *seg.CreatorID == rider
	}
}

// record writes one pass, pays for it if it earned anything, and tells the
// people the product promised to tell.
func (s *Service) record(
	ctx context.Context,
	seg sqlcdb.Segment,
	rider, rideID uuid.UUID,
	pass Pass,
	fixes []location.TrackPoint,
) {
	smooth, harsh, top := Smoothness(fixes[pass.From:pass.To], float64(seg.LengthM))
	var stored *int32
	if smooth != nil {
		v := int32(*smooth)
		stored = &v
	}

	row, err := s.q.RecordSegmentPass(ctx, sqlcdb.RecordSegmentPassParams{
		SegmentID:   seg.ID,
		UserID:      rider,
		RideID:      rideID,
		Reverse:     pass.Reverse,
		EnteredAt:   pass.EnteredAt,
		Smoothness:  stored,
		HarshEvents: int32(harsh),
		MaxSpeedMs:  top,
		HadGap:      pass.HadGap,
	})
	if errors.Is(err, pgx.ErrNoRows) {
		return // already recorded; the whole point of the unique index
	}
	if err != nil {
		s.log.ErrorContext(ctx, "segment: record pass",
			"segment_id", seg.ID, "user_id", rider, "err", err)
		return
	}

	// Past the ceiling is off every board, and it earns nothing. Going
	// through a segment quickly is the one thing this feature will not pay
	// for, and the rider is told why on the summary screen rather than left
	// to wonder where their pass went.
	if smooth == nil || (top != nil && *top > domain.BoardSpeedCeilingMs) {
		return
	}

	// Points, but only for a smooth one and only at the top of score.ts's
	// bands. Going through a segment is worth nothing on its own: that is
	// the whole difference between this and a sector leaderboard.
	if s.respect != nil && *smooth >= domain.CleanRideScore {
		s.respect.Award(ctx, rider, domain.RespectSmoothSegment, RespectKey(seg.ID, rideID))
	}

	previous, err := s.previousBest(ctx, row)
	if err != nil {
		s.log.ErrorContext(ctx, "segment: personal best", "segment_id", seg.ID, "err", err)
		return
	}
	if previous != nil && *smooth > *previous {
		s.notify(ctx, rider, seg, push.KindSegmentRecord)
	}
	s.checkClubBoard(ctx, seg, rider, *smooth, pass.Reverse)
}

// checkClubBoard tells whoever was top of a club's segment board that they
// no longer are.
//
// Only the one rider, and only on a club segment: a club is people who ride
// together, and being nudged past by somebody you know is the whole of the
// friendly competition this phase is allowed to have. On the public board
// nobody is told anything, because being told a stranger beat you is the
// message that gets somebody killed on the way to beating them back.
func (s *Service) checkClubBoard(
	ctx context.Context, seg sqlcdb.Segment, rider uuid.UUID, smooth int, reverse bool,
) {
	if seg.ClubID == nil {
		return
	}
	leader, err := s.q.SegmentClubLeader(ctx, sqlcdb.SegmentClubLeaderParams{
		ClubID:       *seg.ClubID,
		SegmentID:    seg.ID,
		Reverse:      reverse,
		ExceptUser:   rider,
		SpeedCeiling: domain.BoardSpeedCeilingMs,
	})
	if errors.Is(err, pgx.ErrNoRows) {
		return // nobody else has ridden it; there is no board to fall off
	}
	if err != nil {
		s.log.ErrorContext(ctx, "segment: club leader", "segment_id", seg.ID, "err", err)
		return
	}
	if int(leader.Best) < smooth {
		s.notify(ctx, leader.UserID, seg, push.KindSegmentBoard)
	}
}

func (s *Service) notify(ctx context.Context, userID uuid.UUID, seg sqlcdb.Segment, kind push.Kind) {
	if s.push == nil {
		return
	}
	s.push.NotifyUser(ctx, userID, push.Notification{
		Kind:      kind,
		Subject:   seg.Name,
		SegmentID: &seg.ID,
		Data: map[string]any{
			"type":       string(kind),
			"segment_id": seg.ID.String(),
		},
	})
}
