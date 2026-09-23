package respect

import (
	"context"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/road-crew/api/internal/db/sqlcdb"
	"github.com/road-crew/api/internal/domain"
	"github.com/road-crew/api/internal/testdb"
)

// Everything in this file is about one of two things: an award that must not
// pay twice, or a rider trying to pay themselves. Those are the two failure
// modes that turn a scoreboard into a thing nobody believes, and neither of
// them is visible from a screenshot.

type env struct {
	svc  *Service
	q    *sqlcdb.Queries
	pool *pgxpool.Pool
}

// No Push: a badge notification that failed would be testing Expo.
func setup(t *testing.T) env {
	t.Helper()
	pool := testdb.Pool(t)
	return env{svc: New(Deps{Pool: pool}), q: sqlcdb.New(pool), pool: pool}
}

func (e env) respectOf(t *testing.T, id uuid.UUID) int {
	t.Helper()
	u, err := e.q.GetUser(context.Background(), id)
	if err != nil {
		t.Fatalf("get user: %v", err)
	}
	return int(u.Respect)
}

func (e env) badges(t *testing.T, id uuid.UUID) []string {
	t.Helper()
	rows, err := e.q.ListBadges(context.Background(), id)
	if err != nil {
		t.Fatalf("badges: %v", err)
	}
	out := make([]string, 0, len(rows))
	for _, r := range rows {
		out = append(out, r.Badge)
	}
	return out
}

func has(list []string, want string) bool {
	for _, v := range list {
		if v == want {
			return true
		}
	}
	return false
}

// ride makes an ended ride with per-rider sessions already written, which is
// the state AfterRide is called in.
type rider struct {
	id       uuid.UUID
	distance int32
	score    *int32
	duty     *string
	maxSpeed *float64
}

func (e env) endedRide(t *testing.T, owner uuid.UUID, riders ...rider) uuid.UUID {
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
	for _, r := range riders {
		role := domain.RoleRider
		if r.id == owner {
			role = domain.RoleOwner
		}
		if _, err := e.q.AddRideMember(ctx, sqlcdb.AddRideMemberParams{
			RideID: id, UserID: r.id, Role: role,
		}); err != nil {
			t.Fatalf("add member: %v", err)
		}
		if r.duty != nil {
			if _, err := e.q.SetMemberDuty(ctx, sqlcdb.SetMemberDutyParams{
				RideID: id, UserID: r.id, Duty: r.duty,
			}); err != nil {
				t.Fatalf("set duty: %v", err)
			}
		}
		now := time.Now()
		if err := e.q.UpsertRideSession(ctx, sqlcdb.UpsertRideSessionParams{
			RideID:    id,
			UserID:    r.id,
			StartedAt: now.Add(-time.Hour),
			EndedAt:   &now,
			DistanceM: r.distance,
			DurationS: 3600,
		}); err != nil {
			t.Fatalf("session: %v", err)
		}
		if r.score != nil || r.maxSpeed != nil {
			if err := e.q.SetRideTelemetry(ctx, sqlcdb.SetRideTelemetryParams{
				RideID: id, UserID: r.id, SafetyScore: r.score,
			}); err != nil {
				t.Fatalf("telemetry: %v", err)
			}
		}
		if r.maxSpeed != nil {
			if err := e.q.SetRideMaxSpeed(ctx, sqlcdb.SetRideMaxSpeedParams{
				RideID: id, UserID: r.id, MaxSpeedMs: r.maxSpeed,
			}); err != nil {
				t.Fatalf("max speed: %v", err)
			}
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

func (e env) markNovice(t *testing.T, id uuid.UUID) {
	t.Helper()
	yes := true
	if _, err := e.q.SetUserBoardPrefs(context.Background(), sqlcdb.SetUserBoardPrefsParams{
		ID: id, Novice: &yes,
	}); err != nil {
		t.Fatalf("novice: %v", err)
	}
}

// The single most important property here: the same thing, reported twice,
// pays once. Everything upstream retries -- a client on a flaky connection, a
// ride summary replayed after a failed Persist -- and none of it may double.
func TestAwardIsIdempotent(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	user := testdb.NewUser(t, e.pool)
	alert := uuid.New()

	e.svc.Award(ctx, user, domain.RespectSOSHelp, SOSKey(alert))
	first := e.respectOf(t, user)
	if first != domain.RespectPoints[domain.RespectSOSHelp] {
		t.Fatalf("first award: got %d, want %d", first, domain.RespectPoints[domain.RespectSOSHelp])
	}

	for i := 0; i < 5; i++ {
		e.svc.Award(ctx, user, domain.RespectSOSHelp, SOSKey(alert))
	}
	if got := e.respectOf(t, user); got != first {
		t.Fatalf("replay paid again: got %d, want %d", got, first)
	}

	events, err := e.svc.Events(ctx, user, 50)
	if err != nil {
		t.Fatalf("events: %v", err)
	}
	if len(events) != 1 {
		t.Fatalf("want one event, got %d", len(events))
	}
}

// The cap is the defence against a rider who finds a way to manufacture
// genuinely distinct events rather than replaying one.
func TestDailyCapPerKind(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	user := testdb.NewUser(t, e.pool)

	limit := domain.RespectDailyCap[domain.RespectHazard]
	for i := 0; i < limit+4; i++ {
		e.svc.Award(ctx, user, domain.RespectHazard, HazardKey(uuid.New()))
	}
	want := limit * domain.RespectPoints[domain.RespectHazard]
	if got := e.respectOf(t, user); got != want {
		t.Fatalf("cap not enforced: got %d, want %d", got, want)
	}
}

// And the ceiling across every kind, for the rider who spreads the farming
// across several of them.
func TestDailyTotalCap(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	user := testdb.NewUser(t, e.pool)

	// Every kind, to its own cap. The per-kind caps deliberately add up to
	// more than the total, so the total is what has to bite.
	for kind := range domain.RespectPoints {
		for i := 0; i < domain.RespectDailyCap[kind]; i++ {
			e.svc.Award(ctx, user, kind, "t:"+uuid.NewString())
		}
	}
	if got := e.respectOf(t, user); got > domain.RespectDailyTotal {
		t.Fatalf("daily total breached: got %d, ceiling %d", got, domain.RespectDailyTotal)
	}
}

// Points come off when the thing turns out not to have happened; the badge
// does not. That asymmetry is the product decision, so it gets a test.
func TestRevokeTakesPointsNotBadges(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	user := testdb.NewUser(t, e.pool)
	alert := uuid.New()

	e.svc.Award(ctx, user, domain.RespectSOSHelp, SOSKey(alert))
	if !has(e.badges(t, user), domain.BadgeRoadAngel) {
		t.Fatal("road angel not awarded on the first answered alert")
	}

	e.svc.Revoke(ctx, user, domain.RespectSOSHelp, SOSKey(alert))
	if got := e.respectOf(t, user); got != 0 {
		t.Fatalf("points not taken back: got %d", got)
	}
	// Twice must not go negative, and must not take more than it gave.
	e.svc.Revoke(ctx, user, domain.RespectSOSHelp, SOSKey(alert))
	if got := e.respectOf(t, user); got != 0 {
		t.Fatalf("second revoke moved the total: got %d", got)
	}
	if !has(e.badges(t, user), domain.BadgeRoadAngel) {
		t.Fatal("badge was taken away; badges are permanent")
	}
}

// Badges wait for their threshold and then arrive exactly once.
func TestBadgeThreshold(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	user := testdb.NewUser(t, e.pool)

	// Explorer wants ten confirmed pins; the daily cap is five, so the first
	// pass must not award it. That is the two mechanisms agreeing.
	for i := 0; i < domain.RespectDailyCap[domain.RespectHazard]; i++ {
		e.svc.Award(ctx, user, domain.RespectHazard, HazardKey(uuid.New()))
	}
	if has(e.badges(t, user), domain.BadgeExplorer) {
		t.Fatal("explorer awarded under its threshold")
	}
}

// A ride pays for being smooth and for closing the door, and pays nothing at
// all for distance. Both halves are checked: what is paid, and what is not.
func TestAfterRidePaysBehaviourNotDistance(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	owner := testdb.NewUser(t, e.pool)
	a, b := testdb.NewUser(t, e.pool), testdb.NewUser(t, e.pool)

	smooth := int32(95)
	rough := int32(30)
	sweep := domain.DutySweep
	rideID := e.endedRide(t, owner,
		rider{id: owner, distance: 40_000, score: &smooth, duty: &sweep},
		// A long ride, ridden badly: distance alone buys nothing.
		rider{id: a, distance: 400_000, score: &rough},
		// Smooth, but under the two kilometres worth judging.
		rider{id: b, distance: 1_500, score: &smooth},
	)

	e.svc.AfterRide(ctx, rideID, owner)

	// Clean ride, sweep on a group of three, and -- because this was the
	// first ended ride for both of the others -- two invite awards. The
	// invites are the point: they are paid for bringing a person, not for
	// the 400 km that person rode.
	wantOwner := domain.RespectPoints[domain.RespectCleanRide] +
		domain.RespectPoints[domain.RespectSweep] +
		2*domain.RespectPoints[domain.RespectInvite]
	if got := e.respectOf(t, owner); got != wantOwner {
		t.Fatalf("owner: got %d, want %d (clean ride + sweep + two invites)", got, wantOwner)
	}
	if got := e.respectOf(t, a); got != 0 {
		t.Fatalf("four hundred rough kilometres paid %d, want 0", got)
	}
	if got := e.respectOf(t, b); got != 0 {
		t.Fatalf("ride under the scoring floor paid %d, want 0", got)
	}

	// And running it again -- a retry, a replayed summary -- pays nothing.
	e.svc.AfterRide(ctx, rideID, owner)
	if got := e.respectOf(t, owner); got != wantOwner {
		t.Fatalf("replayed ride paid again: got %d, want %d", got, wantOwner)
	}
}

// The one rule that keeps a kilometre board from quietly becoming a speed
// board: a ride past the national ceiling earns nothing, however smooth the
// phone thought it was.
func TestOverLimitRideEarnsNothing(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	owner := testdb.NewUser(t, e.pool)

	smooth := int32(99)
	fast := domain.BoardSpeedCeilingMs + 5
	rideID := e.endedRide(t, owner, rider{
		id: owner, distance: 200_000, score: &smooth, maxSpeed: &fast,
	})
	e.svc.AfterRide(ctx, rideID, owner)

	if got := e.respectOf(t, owner); got != 0 {
		t.Fatalf("a ride past the ceiling paid %d, want 0", got)
	}
}

// Both halves of mentoring are paid. A scheme where only the mentor gains is
// one the novice quietly opts out of -- and the flag is self-declared, so
// opting out would cost them nothing.
func TestMentoringPaysBothSides(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	mentor := testdb.NewUser(t, e.pool)
	novice := testdb.NewUser(t, e.pool)
	e.markNovice(t, novice)

	rideID := e.endedRide(t, mentor,
		rider{id: mentor, distance: 60_000},
		rider{id: novice, distance: 60_000},
	)
	e.svc.AfterRide(ctx, rideID, mentor)

	// The mentor also owns the ride, and the novice's first ended ride is
	// this one, so the invite award lands on them too. Both are deliberate.
	wantMentor := domain.RespectPoints[domain.RespectMentor] + domain.RespectPoints[domain.RespectInvite]
	if got := e.respectOf(t, mentor); got != wantMentor {
		t.Fatalf("mentor: got %d, want %d", got, wantMentor)
	}
	if got := e.respectOf(t, novice); got != domain.RespectPoints[domain.RespectLearner] {
		t.Fatalf("novice: got %d, want %d", got, domain.RespectPoints[domain.RespectLearner])
	}
	if !has(e.badges(t, mentor), domain.BadgeMentor) {
		t.Fatal("mentor badge not awarded")
	}
}

// Two riders who are both experienced, or both new, are not a mentoring
// pair. The second half matters: a group of novices must not pay each other.
func TestMentoringNeedsBothKinds(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	a, b := testdb.NewUser(t, e.pool), testdb.NewUser(t, e.pool)
	e.markNovice(t, a)
	e.markNovice(t, b)

	rideID := e.endedRide(t, a,
		rider{id: a, distance: 60_000},
		rider{id: b, distance: 60_000},
	)
	e.svc.AfterRide(ctx, rideID, a)

	// a owns the ride and b's first ride was this one, so a earns the invite
	// award and nothing else. Neither earns anything for mentoring.
	if got := e.respectOf(t, a); got != domain.RespectPoints[domain.RespectInvite] {
		t.Fatalf("novice paid for mentoring: got %d", got)
	}
	if got := e.respectOf(t, b); got != 0 {
		t.Fatalf("novice paid for mentoring: got %d", got)
	}
}

// The friend you brought pays once, ever -- not once per ride. This is the
// property that makes it un-farmable rather than merely capped.
func TestInvitePaysOncePerRider(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	owner := testdb.NewUser(t, e.pool)
	friend := testdb.NewUser(t, e.pool)

	first := e.endedRide(t, owner,
		rider{id: owner, distance: 30_000},
		rider{id: friend, distance: 30_000},
	)
	e.svc.AfterRide(ctx, first, owner)
	after := e.respectOf(t, owner)
	if after != domain.RespectPoints[domain.RespectInvite] {
		t.Fatalf("invite not paid: got %d", after)
	}

	second := e.endedRide(t, owner,
		rider{id: owner, distance: 30_000},
		rider{id: friend, distance: 30_000},
	)
	e.svc.AfterRide(ctx, second, owner)
	if got := e.respectOf(t, owner); got != after {
		t.Fatalf("same friend paid twice: got %d, want %d", got, after)
	}
}

// Closing the door is only work when there is a group behind you.
func TestSweepNeedsAGroup(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	owner := testdb.NewUser(t, e.pool)
	other := testdb.NewUser(t, e.pool)

	sweep := domain.DutySweep
	rideID := e.endedRide(t, owner,
		rider{id: owner, distance: 30_000},
		rider{id: other, distance: 30_000, duty: &sweep},
	)
	e.svc.AfterRide(ctx, rideID, owner)

	// other is not the owner and this was their first ride, so the owner
	// takes the invite award; the sweep itself pays nothing on a ride of two.
	if got := e.respectOf(t, other); got != 0 {
		t.Fatalf("sweep on a ride of two paid %d, want 0", got)
	}
}

// A board month is a calendar month in UTC and nothing else, because two
// clients in two timezones asking for "September" must get the same table.
func TestParseMonth(t *testing.T) {
	m, err := ParseMonth("2026-09")
	if err != nil {
		t.Fatalf("parse: %v", err)
	}
	since, until := m.bounds()
	if since.Day() != 1 || since.Location() != time.UTC {
		t.Fatalf("since is not the first, UTC: %v", since)
	}
	if until.Sub(since) != 30*24*time.Hour {
		t.Fatalf("September is not 30 days long here: %v", until.Sub(since))
	}
	if m.String() != "2026-09" {
		t.Fatalf("round trip: %q", m.String())
	}
	if _, err := ParseMonth("nope"); domain.ReasonOf(err) != domain.ReasonBoardMonth {
		t.Fatalf("want board_month, got %v", err)
	}
}

// No scored metres has to read as "no score", never as nought: a zero on a
// smoothness table is the worst month anybody ever had.
func TestSmoothnessIsNullWithoutScoredRides(t *testing.T) {
	if got := smoothness(0, 0); got != nil {
		t.Fatalf("want nil, got %v", *got)
	}
	got := smoothness(90*1000+70*1000, 2000)
	if got == nil || *got != 80 {
		t.Fatalf("want the distance-weighted 80, got %v", got)
	}
}
