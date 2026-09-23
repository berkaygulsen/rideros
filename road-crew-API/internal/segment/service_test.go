package segment

import (
	"context"
	"encoding/json"
	"testing"
	"time"

	"math/rand"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/road-crew/api/internal/db/sqlcdb"
	"github.com/road-crew/api/internal/domain"
	"github.com/road-crew/api/internal/location"
	"github.com/road-crew/api/internal/respect"
	"github.com/road-crew/api/internal/testdb"
)

// The engine's arithmetic is tested in match_test.go without a database.
// What is here is the part only a database can answer: who is allowed to see
// a segment, what a pass is worth, and the two things that turn a scoreboard
// into something nobody believes -- an award that pays twice, and a board
// that shows somebody who never opted into it.

type env struct {
	svc  *Service
	q    *sqlcdb.Queries
	pool *pgxpool.Pool
	// Where this test's road is. Every test builds the same synthetic road,
	// and the database is never truncated between tests or between runs --
	// so without a fresh offset per test, one test's public segment would be
	// matched by the next test's ride, which is correct behaviour and a
	// useless assertion. Hundreds of kilometres of spread, continuous, so
	// two roads landing inside the tolerance band of each other is not a
	// thing that happens.
	north float64
}

// No Push: a notification that failed would be testing Expo. Respect is real,
// because "a pass is worth nothing unless it was smooth" is the rule of the
// phase and a mock would let it rot.
func setup(t *testing.T) env {
	t.Helper()
	pool := testdb.Pool(t)
	return env{
		svc:   New(Deps{Pool: pool, Respect: respect.New(respect.Deps{Pool: pool})}),
		q:     sqlcdb.New(pool),
		pool:  pool,
		north: rand.Float64() * 500_000,
	}
}

func (e env) ride(t *testing.T, owner uuid.UUID, members ...uuid.UUID) uuid.UUID {
	t.Helper()
	ctx := context.Background()
	id := uuid.New()
	if _, err := e.q.CreateRide(ctx, sqlcdb.CreateRideParams{
		ID:          id,
		Code:        id.String()[:8],
		OwnerID:     owner,
		Title:       "test",
		Visibility:  domain.VisibilityPrivate,
		InviteToken: id.String(),
	}); err != nil {
		t.Fatalf("create ride: %v", err)
	}
	for _, m := range members {
		role := domain.RoleRider
		if m == owner {
			role = domain.RoleOwner
		}
		if _, err := e.q.AddRideMember(ctx, sqlcdb.AddRideMemberParams{
			RideID: id, UserID: m, Role: role,
		}); err != nil {
			t.Fatalf("add member: %v", err)
		}
	}
	if _, err := e.q.StartRide(ctx, id); err != nil {
		t.Fatalf("start: %v", err)
	}
	if _, err := e.q.EndRide(ctx, id); err != nil {
		t.Fatalf("end: %v", err)
	}
	return id
}

// saveRoute writes the permanent trace a segment is cut out of.
func (e env) saveRoute(t *testing.T, rideID uuid.UUID, fixes []location.TrackPoint) {
	t.Helper()
	raw, err := json.Marshal(fixes)
	if err != nil {
		t.Fatalf("marshal route: %v", err)
	}
	if err := e.q.UpsertRideRoute(context.Background(), sqlcdb.UpsertRideRouteParams{
		RideID: rideID, Points: raw, DistanceM: 4000,
	}); err != nil {
		t.Fatalf("save route: %v", err)
	}
}

func (e env) club(t *testing.T, owner uuid.UUID, members ...uuid.UUID) uuid.UUID {
	t.Helper()
	ctx := context.Background()
	id := uuid.New()
	if _, err := e.q.CreateClub(ctx, sqlcdb.CreateClubParams{
		ID:          id,
		Code:        id.String()[:8],
		Name:        "test club",
		Visibility:  domain.VisibilityPrivate,
		InviteToken: id.String(),
		CreatedBy:   owner,
	}); err != nil {
		t.Fatalf("create club: %v", err)
	}
	for _, m := range append([]uuid.UUID{owner}, members...) {
		role := domain.ClubMember
		if m == owner {
			role = domain.ClubOwner
		}
		if _, err := e.q.AddClubMember(ctx, sqlcdb.AddClubMemberParams{
			ClubID: id, UserID: m, Role: role,
		}); err != nil {
			t.Fatalf("add club member: %v", err)
		}
	}
	return id
}

// This test's road, and the trace of somebody riding it steadily.
func (e env) road() []location.TrackPoint { return testTrace(e.north) }

func (e env) makeSegment(t *testing.T, owner uuid.UUID, visibility string, clubID *uuid.UUID) (sqlcdb.Segment, uuid.UUID) {
	t.Helper()
	route := e.road()
	rideID := e.ride(t, owner, owner)
	e.saveRoute(t, rideID, route)
	seg, err := e.svc.Create(context.Background(), owner, CreateInput{
		RideID:     rideID,
		Name:       "Riva kuzey",
		From:       0,
		To:         len(route),
		Visibility: visibility,
		ClubID:     clubID,
	})
	if err != nil {
		t.Fatalf("create segment: %v", err)
	}
	return seg, rideID
}

func TestASegmentIsCutOutOfARideTheRiderWasOn(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	owner := testdb.NewUser(t, e.pool)
	stranger := testdb.NewUser(t, e.pool)

	seg, rideID := e.makeSegment(t, owner, "private", nil)
	if seg.LengthM < 5000 || seg.LengthM > 7000 {
		t.Errorf("length = %d, want about six kilometres", seg.LengthM)
	}
	var nodes []Point
	if err := json.Unmarshal(seg.Points, &nodes); err != nil {
		t.Fatalf("geometry: %v", err)
	}
	if len(nodes) < 100 {
		t.Errorf("nodes = %d, want the road resampled at fifty metres", len(nodes))
	}

	// Somebody who was not on the ride cannot name part of it.
	if _, err := e.svc.Create(ctx, stranger, CreateInput{
		RideID: rideID, Name: "benimmiş gibi", From: 0, To: 50, Visibility: "private",
	}); domain.ReasonOf(err) != domain.ReasonNotMember {
		t.Errorf("reason = %q, want not_member", domain.ReasonOf(err))
	}

	// And a corner is not a road. Two kilometres is the floor precisely so
	// that nothing here can become a leaderboard for one bend.
	if _, err := e.svc.Create(ctx, owner, CreateInput{
		RideID: rideID, Name: "tek viraj", From: 0, To: 5, Visibility: "private",
	}); domain.ReasonOf(err) != domain.ReasonSegmentLength {
		t.Errorf("reason = %q, want segment_length", domain.ReasonOf(err))
	}
}

func TestAPrivateSegmentIsNobodyElsesBusiness(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	owner := testdb.NewUser(t, e.pool)
	stranger := testdb.NewUser(t, e.pool)

	seg, _ := e.makeSegment(t, owner, "private", nil)
	if _, err := e.svc.Get(ctx, stranger, seg.ID); domain.ReasonOf(err) != domain.ReasonSegmentNotFound {
		t.Errorf("reason = %q, want segment_not_found: a private segment does not exist for anyone else",
			domain.ReasonOf(err))
	}
	if _, err := e.svc.Get(ctx, owner, seg.ID); err != nil {
		t.Errorf("the creator cannot see their own segment: %v", err)
	}

	// A club one is visible to the club and to nobody else.
	clubID := e.club(t, owner, stranger)
	other := testdb.NewUser(t, e.pool)
	clubSeg, _ := e.makeSegment(t, owner, "club", &clubID)
	if _, err := e.svc.Get(ctx, stranger, clubSeg.ID); err != nil {
		t.Errorf("a club member cannot see the club's segment: %v", err)
	}
	if _, err := e.svc.Get(ctx, other, clubSeg.ID); domain.ReasonOf(err) != domain.ReasonSegmentNotFound {
		t.Errorf("reason = %q, want segment_not_found for somebody outside the club", domain.ReasonOf(err))
	}
}

func TestASmoothPassIsRecordedPaidForAndNeverPaidTwice(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	rider := testdb.NewUser(t, e.pool)

	e.makeSegment(t, rider, "private", nil)
	rideID := e.ride(t, rider, rider)
	route := e.road()
	tracks := map[uuid.UUID]location.Track{rider: {Points: route, Distance: 6000}}

	e.svc.ApplyTracks(ctx, rideID, tracks)

	passes, err := e.svc.RidePasses(ctx, rider, rideID)
	if err != nil {
		t.Fatalf("ride passes: %v", err)
	}
	if len(passes) != 1 {
		t.Fatalf("passes = %d, want 1", len(passes))
	}
	p := passes[0]
	if p.Pass.Reverse {
		t.Error("the rider went the way the segment was made")
	}
	if p.Pass.Smoothness == nil || *p.Pass.Smoothness != 100 {
		t.Errorf("smoothness = %v, want 100 for a steady pass", p.Pass.Smoothness)
	}
	if p.PreviousBest != nil {
		t.Errorf("previous best = %v, want nil on a first pass", p.PreviousBest)
	}

	before := e.respectOf(t, rider)
	if before != domain.RespectPoints[domain.RespectSmoothSegment] {
		t.Errorf("respect = %d, want %d for one smooth pass",
			before, domain.RespectPoints[domain.RespectSmoothSegment])
	}

	// The replay. A ride-end pass that runs twice -- a retry, a redeploy
	// mid-request -- must change nothing at all.
	e.svc.ApplyTracks(ctx, rideID, tracks)
	passes, err = e.svc.RidePasses(ctx, rider, rideID)
	if err != nil {
		t.Fatalf("ride passes: %v", err)
	}
	if len(passes) != 1 {
		t.Errorf("passes = %d after a replay, want 1", len(passes))
	}
	if after := e.respectOf(t, rider); after != before {
		t.Errorf("respect = %d after a replay, want %d", after, before)
	}
}

func TestAPassPastTheCeilingIsOnNoBoardAndEarnsNothing(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	rider := testdb.NewUser(t, e.pool)

	seg, _ := e.makeSegment(t, rider, "private", nil)
	rideID := e.ride(t, rider, rider)

	// The same road at forty metres a second: about 145 km/h, past the
	// national ceiling, so it is off every board however smooth it was.
	road := eastRoad(151, 40, e.north)
	shift := 1000 / metresPerDegLng(testLat)
	for i := range road {
		road[i].Lng -= shift
	}
	fast := fixesAlong(road, 40, time.Date(2026, 9, 20, 9, 0, 0, 0, time.UTC))

	e.svc.ApplyTracks(ctx, rideID, map[uuid.UUID]location.Track{rider: {Points: fast}})

	passes, err := e.svc.RidePasses(ctx, rider, rideID)
	if err != nil {
		t.Fatalf("ride passes: %v", err)
	}
	if len(passes) != 1 {
		t.Fatalf("passes = %d, want the pass recorded so the rider can be told why it does not count", len(passes))
	}
	if passes[0].Pass.MaxSpeedMs == nil || *passes[0].Pass.MaxSpeedMs <= domain.BoardSpeedCeilingMs {
		t.Fatalf("max speed = %v, want past the ceiling", passes[0].Pass.MaxSpeedMs)
	}
	if got := e.respectOf(t, rider); got != 0 {
		t.Errorf("respect = %d, want none: going through quickly is the one thing this pays nothing for", got)
	}

	board, err := e.svc.Boards(ctx, rider, seg.ID, "me", false)
	if err != nil {
		t.Fatalf("board: %v", err)
	}
	if len(board.Mine) != 1 {
		t.Fatalf("mine = %d, want the rider's own pass on their own screen", len(board.Mine))
	}
	// And on the club board it is counted as excluded rather than hidden.
	clubID := e.club(t, rider)
	clubSeg, _ := e.makeSegment(t, rider, "club", &clubID)
	clubRide := e.ride(t, rider, rider)
	e.svc.ApplyTracks(ctx, clubRide, map[uuid.UUID]location.Track{rider: {Points: fast}})
	clubBoard, err := e.svc.Boards(ctx, rider, clubSeg.ID, "club", false)
	if err != nil {
		t.Fatalf("club board: %v", err)
	}
	if len(clubBoard.Entries) != 1 || clubBoard.Entries[0].ExcludedPasses != 1 {
		t.Fatalf("entries = %+v, want one rider with one excluded pass", clubBoard.Entries)
	}
	if clubBoard.Entries[0].Best != nil {
		t.Error("a rider whose only pass was over the ceiling has no score on the board")
	}
}

func TestTheOtherDirectionIsADifferentBoard(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	rider := testdb.NewUser(t, e.pool)

	seg, _ := e.makeSegment(t, rider, "private", nil)
	rideID := e.ride(t, rider, rider)

	forward := e.road()
	back := make([]location.TrackPoint, len(forward))
	for i := range forward {
		back[i] = location.TrackPoint{
			Lat: forward[len(forward)-1-i].Lat,
			Lng: forward[len(forward)-1-i].Lng,
			At:  forward[i].At,
		}
	}
	e.svc.ApplyTracks(ctx, rideID, map[uuid.UUID]location.Track{rider: {Points: back}})

	forwardBoard, err := e.svc.Boards(ctx, rider, seg.ID, "me", false)
	if err != nil {
		t.Fatalf("board: %v", err)
	}
	if len(forwardBoard.Mine) != 0 {
		t.Error("a descent does not appear on the climb's board")
	}
	reverseBoard, err := e.svc.Boards(ctx, rider, seg.ID, "me", true)
	if err != nil {
		t.Fatalf("board: %v", err)
	}
	if len(reverseBoard.Mine) != 1 {
		t.Fatalf("reverse passes = %d, want 1", len(reverseBoard.Mine))
	}
}

func TestTheClubBoardRanksOnSmoothnessAndTheRiderKnowsTheirOwnBest(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	steady := testdb.NewUser(t, e.pool)
	rough := testdb.NewUser(t, e.pool)
	clubID := e.club(t, steady, rough)
	seg, _ := e.makeSegment(t, steady, "club", &clubID)

	route := e.road()
	// The rough rider takes the same road with the throttle and brakes on
	// and off. Same road, same direction, worse pass.
	choppy := make([]location.TrackPoint, len(route))
	copy(choppy, route)
	for i := 10; i < len(choppy)-2; i += 3 {
		choppy[i].Lng = (choppy[i-1].Lng + choppy[i].Lng) / 2
	}

	rideID := e.ride(t, steady, steady, rough)
	e.svc.ApplyTracks(ctx, rideID, map[uuid.UUID]location.Track{
		steady: {Points: route},
		rough:  {Points: choppy},
	})

	board, err := e.svc.Boards(ctx, steady, seg.ID, "club", false)
	if err != nil {
		t.Fatalf("club board: %v", err)
	}
	if len(board.Entries) != 2 {
		t.Fatalf("entries = %d, want both riders", len(board.Entries))
	}
	if board.Entries[0].UserID != steady {
		t.Errorf("top = %v, want the smooth rider: this board is not ranked on anything else",
			board.Entries[0].UserID)
	}
	if board.Entries[0].Best == nil || board.Entries[1].Best == nil ||
		*board.Entries[0].Best <= *board.Entries[1].Best {
		t.Errorf("scores = %v / %v, want the steady pass higher",
			board.Entries[0].Best, board.Entries[1].Best)
	}

	// A second, better pass on another day is the rider's own record, which
	// is the comparison the default screen is built on.
	secondRide := e.ride(t, rough, rough)
	e.svc.ApplyTracks(ctx, secondRide, map[uuid.UUID]location.Track{rough: {Points: route}})
	passes, err := e.svc.RidePasses(ctx, rough, secondRide)
	if err != nil {
		t.Fatalf("ride passes: %v", err)
	}
	if len(passes) != 1 || passes[0].PreviousBest == nil {
		t.Fatalf("passes = %+v, want a pass that knows what came before it", passes)
	}
	if passes[0].Pass.Smoothness == nil || int(*passes[0].Pass.Smoothness) <= *passes[0].PreviousBest {
		t.Errorf("new = %v, previous = %v, want a personal record",
			passes[0].Pass.Smoothness, *passes[0].PreviousBest)
	}
}

func TestThePublicBoardIsOptIn(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	quiet := testdb.NewUser(t, e.pool)
	loud := testdb.NewUser(t, e.pool)

	seg, _ := e.makeSegment(t, quiet, "public", nil)
	route := e.road()
	rideID := e.ride(t, quiet, quiet, loud)
	e.svc.ApplyTracks(ctx, rideID, map[uuid.UUID]location.Track{
		quiet: {Points: route},
		loud:  {Points: route},
	})

	board, err := e.svc.Boards(ctx, quiet, seg.ID, "public", false)
	if err != nil {
		t.Fatalf("public board: %v", err)
	}
	if len(board.Entries) != 0 {
		t.Fatalf("entries = %d, want none: nobody has opted in", len(board.Entries))
	}

	on := true
	if _, err := e.q.SetUserBoardPrefs(ctx, sqlcdb.SetUserBoardPrefsParams{
		ID: loud, BoardOptIn: &on,
	}); err != nil {
		t.Fatalf("opt in: %v", err)
	}
	board, err = e.svc.Boards(ctx, quiet, seg.ID, "public", false)
	if err != nil {
		t.Fatalf("public board: %v", err)
	}
	if len(board.Entries) != 1 || board.Entries[0].UserID != loud {
		t.Fatalf("entries = %+v, want only the rider who asked to be there", board.Entries)
	}
}

func TestARidersPrivateSegmentIsNotMatchedAgainstEverybodyElse(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	owner := testdb.NewUser(t, e.pool)
	pillionOfTheirOwn := testdb.NewUser(t, e.pool)

	e.makeSegment(t, owner, "private", nil)
	route := e.road()
	rideID := e.ride(t, owner, owner, pillionOfTheirOwn)
	e.svc.ApplyTracks(ctx, rideID, map[uuid.UUID]location.Track{
		owner:             {Points: route},
		pillionOfTheirOwn: {Points: route},
	})

	if passes, err := e.svc.RidePasses(ctx, owner, rideID); err != nil || len(passes) != 1 {
		t.Fatalf("owner passes = %v (%v), want 1", passes, err)
	}
	passes, err := e.svc.RidePasses(ctx, pillionOfTheirOwn, rideID)
	if err != nil {
		t.Fatalf("ride passes: %v", err)
	}
	if len(passes) != 0 {
		t.Errorf("passes = %d, want none: somebody else's private road is not on this rider's summary", len(passes))
	}
}

func (e env) respectOf(t *testing.T, id uuid.UUID) int {
	t.Helper()
	u, err := e.q.GetUser(context.Background(), id)
	if err != nil {
		t.Fatalf("get user: %v", err)
	}
	return int(u.Respect)
}
