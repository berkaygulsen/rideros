package ride

import (
	"context"
	"errors"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/road-crew/api/internal/domain"
	"github.com/road-crew/api/internal/livekitx"
	"github.com/road-crew/api/internal/testdb"
	"github.com/road-crew/api/internal/user"
)

type fakeRooms struct {
	mu      sync.Mutex
	ensured []uuid.UUID
	deleted []uuid.UUID
	removed []uuid.UUID // user ids
}

func (f *fakeRooms) EnsureRoom(_ context.Context, rideID uuid.UUID) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.ensured = append(f.ensured, rideID)
	return nil
}

func (f *fakeRooms) DeleteRoom(_ context.Context, rideID uuid.UUID) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.deleted = append(f.deleted, rideID)
	return nil
}

func (f *fakeRooms) RemoveParticipant(_ context.Context, _, userID uuid.UUID) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.removed = append(f.removed, userID)
	return nil
}

func (f *fakeRooms) CreateToken(rideID, userID uuid.UUID, name string) (livekitx.Token, error) {
	return livekitx.Token{JWT: "jwt", URL: "ws://lk", Room: livekitx.RoomName(rideID), ExpiresAt: time.Now().Add(time.Minute)}, nil
}

type env struct {
	svc     *Service
	rooms   *fakeRooms
	newUser func() uuid.UUID
	// newPro owns the rides that test the full 20-rider capacity.
	newPro func() uuid.UUID
}

func setup(t *testing.T) env {
	t.Helper()
	pool := testdb.Pool(t)
	rooms := &fakeRooms{}
	return env{
		svc:     New(Deps{Pool: pool, Users: user.New(pool), Rooms: rooms, JoinBaseURL: "https://app.test"}),
		rooms:   rooms,
		newUser: func() uuid.UUID { return testdb.NewUser(t, pool) },
		newPro:  func() uuid.UUID { return testdb.NewProUser(t, pool) },
	}
}

func wantReason(t *testing.T, err error, kind error, reason string) {
	t.Helper()
	if !errors.Is(err, kind) || domain.ReasonOf(err) != reason {
		t.Fatalf("want %v/%s, got %v (reason %q)", kind, reason, err, domain.ReasonOf(err))
	}
}

func joinedCount(d Detail) int {
	n := 0
	for _, m := range d.Members {
		if m.Status == domain.MemberJoined {
			n++
		}
	}
	return n
}

func TestCreateMakesOwnerMember(t *testing.T) {
	e := setup(t)
	owner := e.newUser()
	d, err := e.svc.Create(context.Background(), owner, CreateInput{Title: "  Sunday  "})
	if err != nil {
		t.Fatal(err)
	}
	if d.Ride.Title != "Sunday" || d.Ride.Status != domain.StatusDraft || d.Ride.Visibility != domain.VisibilityPrivate {
		t.Fatalf("ride = %+v", d.Ride)
	}
	if len(d.Members) != 1 || d.Members[0].Role != domain.RoleOwner {
		t.Fatalf("members = %+v", d.Members)
	}
}

func TestPrivateJoinNeedsInvite(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	d, err := e.svc.Create(ctx, e.newUser(), CreateInput{Title: "p"})
	if err != nil {
		t.Fatal(err)
	}
	id := d.Ride.ID

	_, err = e.svc.Join(ctx, e.newUser(), id, JoinInput{})
	wantReason(t, err, domain.ErrForbidden, domain.ReasonInviteRequired)

	_, err = e.svc.Join(ctx, e.newUser(), id, JoinInput{Code: "WRONG1"})
	wantReason(t, err, domain.ErrForbidden, domain.ReasonInviteRequired)

	if _, err := e.svc.Join(ctx, e.newUser(), id, JoinInput{Code: d.Ride.Code}); err != nil {
		t.Fatalf("join by code: %v", err)
	}
	if _, err := e.svc.Join(ctx, e.newUser(), id, JoinInput{InviteToken: d.Ride.InviteToken}); err != nil {
		t.Fatalf("join by token: %v", err)
	}
}

func fillRide(t *testing.T, e env, rideID uuid.UUID, n int) []uuid.UUID {
	t.Helper()
	ids := make([]uuid.UUID, 0, n)
	for i := 0; i < n; i++ {
		u := e.newUser()
		if _, err := e.svc.Join(context.Background(), u, rideID, JoinInput{}); err != nil {
			t.Fatalf("join %d: %v", i, err)
		}
		ids = append(ids, u)
	}
	return ids
}

func TestRejoinRespectsCapacity(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	owner := e.newPro()
	d, err := e.svc.Create(ctx, owner, CreateInput{Title: "cap", Visibility: domain.VisibilityPublic})
	if err != nil {
		t.Fatal(err)
	}
	riders := fillRide(t, e, d.Ride.ID, domain.MaxRideMembers-1) // owner + 19 = full

	leaver := riders[0]
	if err := e.svc.Leave(ctx, leaver, d.Ride.ID); err != nil {
		t.Fatal(err)
	}
	fillRide(t, e, d.Ride.ID, 1) // seat taken again

	_, err = e.svc.Join(ctx, leaver, d.Ride.ID, JoinInput{})
	wantReason(t, err, domain.ErrConflict, domain.ReasonRideFull)
}

func TestConcurrentJoinsNeverExceedCapacity(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	owner := e.newPro()
	d, err := e.svc.Create(ctx, owner, CreateInput{Title: "race", Visibility: domain.VisibilityPublic})
	if err != nil {
		t.Fatal(err)
	}

	const contenders = 40
	users := make([]uuid.UUID, contenders)
	for i := range users {
		users[i] = e.newUser()
	}
	var wg sync.WaitGroup
	for _, u := range users {
		wg.Add(1)
		go func(u uuid.UUID) {
			defer wg.Done()
			_, _ = e.svc.Join(ctx, u, d.Ride.ID, JoinInput{})
		}(u)
	}
	wg.Wait()

	got, err := e.svc.Get(ctx, owner, d.Ride.ID)
	if err != nil {
		t.Fatal(err)
	}
	if n := joinedCount(got); n != domain.MaxRideMembers {
		t.Fatalf("joined = %d, want %d", n, domain.MaxRideMembers)
	}
}

func TestLifecycleAndVoiceToken(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	owner, rider, outsider := e.newUser(), e.newUser(), e.newUser()
	d, err := e.svc.Create(ctx, owner, CreateInput{Title: "life", Visibility: domain.VisibilityPublic})
	if err != nil {
		t.Fatal(err)
	}
	id := d.Ride.ID
	if _, err := e.svc.Join(ctx, rider, id, JoinInput{}); err != nil {
		t.Fatal(err)
	}

	_, err = e.svc.VoiceToken(ctx, rider, id)
	wantReason(t, err, domain.ErrConflict, domain.ReasonRideNotLive)

	_, err = e.svc.Start(ctx, rider, id)
	wantReason(t, err, domain.ErrForbidden, domain.ReasonOwnerOnly)

	if _, err := e.svc.Start(ctx, owner, id); err != nil {
		t.Fatal(err)
	}
	_, err = e.svc.Start(ctx, owner, id)
	wantReason(t, err, domain.ErrConflict, domain.ReasonRideCannotStart)
	if n := len(e.rooms.ensured); n != 1 {
		t.Fatalf("second start must not touch LiveKit, ensured %d rooms", n)
	}

	tok, err := e.svc.VoiceToken(ctx, rider, id)
	if err != nil {
		t.Fatal(err)
	}
	if tok.Room != livekitx.RoomName(id) {
		t.Fatalf("room = %s", tok.Room)
	}
	_, err = e.svc.VoiceToken(ctx, outsider, id)
	wantReason(t, err, domain.ErrForbidden, domain.ReasonNotMember)

	_, err = e.svc.Cancel(ctx, owner, id)
	wantReason(t, err, domain.ErrConflict, domain.ReasonRideCannotCancel)

	if err := e.svc.Leave(ctx, rider, id); err != nil {
		t.Fatal(err)
	}
	if len(e.rooms.removed) != 1 || e.rooms.removed[0] != rider {
		t.Fatalf("leave must remove the LiveKit participant, removed = %v", e.rooms.removed)
	}
	_, err = e.svc.VoiceToken(ctx, rider, id)
	wantReason(t, err, domain.ErrForbidden, domain.ReasonNotMember)

	err = e.svc.Leave(ctx, owner, id)
	wantReason(t, err, domain.ErrConflict, domain.ReasonOwnerCannotLeave)

	ended, err := e.svc.End(ctx, owner, id)
	if err != nil {
		t.Fatal(err)
	}
	if ended.Ride.Status != domain.StatusEnded || len(e.rooms.deleted) != 1 {
		t.Fatalf("status = %s, deleted = %d", ended.Ride.Status, len(e.rooms.deleted))
	}
	_, err = e.svc.Join(ctx, e.newUser(), id, JoinInput{})
	wantReason(t, err, domain.ErrConflict, domain.ReasonRideClosed)
}

func TestCancelDraft(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	owner := e.newUser()
	d, err := e.svc.Create(ctx, owner, CreateInput{Title: "c"})
	if err != nil {
		t.Fatal(err)
	}
	got, err := e.svc.Cancel(ctx, owner, d.Ride.ID)
	if err != nil {
		t.Fatal(err)
	}
	if got.Ride.Status != domain.StatusCancelled {
		t.Fatalf("status = %s", got.Ride.Status)
	}
	_, err = e.svc.Start(ctx, owner, d.Ride.ID)
	wantReason(t, err, domain.ErrConflict, domain.ReasonRideCannotStart)
}

func TestUpdateClearsTimesAndValidatesLeaderFirst(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	owner, rider := e.newUser(), e.newUser()
	start := time.Now().Add(time.Hour).UTC().Truncate(time.Second)
	d, err := e.svc.Create(ctx, owner, CreateInput{Title: "orig", Visibility: domain.VisibilityPublic, StartsAt: &start})
	if err != nil {
		t.Fatal(err)
	}
	id := d.Ride.ID

	newTitle := "changed"
	stranger := e.newUser()
	_, err = e.svc.Update(ctx, owner, id, UpdateInput{Title: &newTitle, LeaderID: &stranger})
	wantReason(t, err, domain.ErrInvalid, domain.ReasonInvalidField)
	got, _ := e.svc.Get(ctx, owner, id)
	if got.Ride.Title != "orig" {
		t.Fatalf("failed update must not apply title, got %q", got.Ride.Title)
	}

	// Absent starts_at keeps it; explicit null clears it.
	got, err = e.svc.Update(ctx, owner, id, UpdateInput{Title: &newTitle})
	if err != nil || got.Ride.StartsAt == nil {
		t.Fatalf("absent starts_at must be kept: %v %v", err, got.Ride.StartsAt)
	}
	got, err = e.svc.Update(ctx, owner, id, UpdateInput{StartsAt: domain.Optional[time.Time]{Set: true}})
	if err != nil || got.Ride.StartsAt != nil {
		t.Fatalf("null starts_at must clear: %v %v", err, got.Ride.StartsAt)
	}

	before := start.Add(-2 * time.Hour)
	_, err = e.svc.Update(ctx, owner, id, UpdateInput{
		StartsAt: domain.Optional[time.Time]{Set: true, Value: &start},
		EndsAt:   domain.Optional[time.Time]{Set: true, Value: &before},
	})
	wantReason(t, err, domain.ErrInvalid, domain.ReasonInvalidField)

	if _, err := e.svc.Join(ctx, rider, id, JoinInput{}); err != nil {
		t.Fatal(err)
	}
	got, err = e.svc.Update(ctx, owner, id, UpdateInput{LeaderID: &rider})
	if err != nil {
		t.Fatal(err)
	}
	for _, m := range got.Members {
		if m.UserID == rider && m.Role != domain.RoleLeader {
			t.Fatalf("rider role = %s", m.Role)
		}
	}
}
