package club

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/road-crew/api/internal/bus"
	"github.com/road-crew/api/internal/db/sqlcdb"
	"github.com/road-crew/api/internal/domain"
	"github.com/road-crew/api/internal/livekitx"
	"github.com/road-crew/api/internal/ride"
	"github.com/road-crew/api/internal/testdb"
	"github.com/road-crew/api/internal/user"
)

type noRooms struct{}

func (noRooms) EnsureRoom(context.Context, uuid.UUID) error                   { return nil }
func (noRooms) DeleteRoom(context.Context, uuid.UUID) error                   { return nil }
func (noRooms) RemoveParticipant(context.Context, uuid.UUID, uuid.UUID) error { return nil }
func (noRooms) CreateToken(uuid.UUID, uuid.UUID, string) (livekitx.Token, error) {
	return livekitx.Token{}, nil
}

type env struct {
	svc   *Service
	rides *ride.Service
	// Straight to the database, for the assertions a service method has no
	// business exposing: the till's balance and its ledger.
	pool    *pgxpool.Pool
	q       *sqlcdb.Queries
	newUser func() uuid.UUID
	// newPro is a rider who may keep a club; newUser is everyone else.
	newPro func() uuid.UUID
}

func setup(t *testing.T) env {
	t.Helper()
	pool := testdb.Pool(t)
	users := user.New(pool)
	rides := ride.New(ride.Deps{
		Pool: pool, Users: users, Rooms: noRooms{}, JoinBaseURL: "https://app.test",
	})
	svc := New(Deps{
		Pool:        pool,
		Users:       users,
		Rides:       rides,
		Bus:         bus.New(testdb.Redis(t)),
		JoinBaseURL: "https://app.test",
	})
	return env{
		svc:     svc,
		rides:   rides,
		pool:    pool,
		q:       sqlcdb.New(pool),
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

func TestCreateSeedsOwnerAndChannels(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	owner := e.newPro()

	detail, err := e.svc.Create(ctx, owner, CreateInput{Name: "Bosphorus Riders"})
	if err != nil {
		t.Fatal(err)
	}
	if detail.Role != domain.ClubOwner || detail.MemberCount != 1 {
		t.Fatalf("creator is %s with %d members, want owner/1", detail.Role, detail.MemberCount)
	}
	if detail.Club.Visibility != domain.VisibilityPrivate {
		t.Fatalf("visibility = %s, want private by default", detail.Club.Visibility)
	}
	// Every group ends up wanting one channel it can shout in and one it can
	// chat in, so both exist from the start.
	if len(detail.Channels) != 2 {
		t.Fatalf("got %d channels, want 2", len(detail.Channels))
	}
	if detail.Channels[0].PostPolicy != domain.PostModerators {
		t.Fatalf("first channel is %s, want the announcements one", detail.Channels[0].PostPolicy)
	}
}

// Keeping a club is the Pro line. Everything else about it -- joining,
// posting, riding -- stays free, so the owner who paid has a club to run.
func TestOnlyProKeepsAClub(t *testing.T) {
	e := setup(t)
	ctx := context.Background()

	_, err := e.svc.Create(ctx, e.newUser(), CreateInput{Name: "free club"})
	wantReason(t, err, domain.ErrForbidden, domain.ReasonProRequired)

	owner := e.newPro()
	created, err := e.svc.Create(ctx, owner, CreateInput{Name: "paid club", Visibility: domain.VisibilityPublic})
	if err != nil {
		t.Fatal(err)
	}

	// A free rider joins, posts and reads like anyone else.
	rider := e.newUser()
	if _, err := e.svc.Join(ctx, rider, created.Club.ID, JoinInput{}); err != nil {
		t.Fatal(err)
	}
	if _, err := e.svc.Post(ctx, rider, created.Channels[1].ID, PostInput{Body: "geliyorum"}); err != nil {
		t.Fatal(err)
	}
}

// A trial that ends is not a subscription that never was: the expiry has to be
// read, not just the column, or a missed webhook keeps Pro open for ever.
func TestALapsedTrialStopsOpeningClubs(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	pool := testdb.Pool(t)

	owner := e.newPro()
	if _, err := e.svc.Create(ctx, owner, CreateInput{Name: "during the trial"}); err != nil {
		t.Fatal(err)
	}

	testdb.Lapse(t, pool, owner)
	_, err := e.svc.Create(ctx, owner, CreateInput{Name: "after the trial"})
	wantReason(t, err, domain.ErrForbidden, domain.ReasonProRequired)
}

func TestJoinNeedsInviteAndRespectsBans(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	owner, rider := e.newPro(), e.newUser()

	created, err := e.svc.Create(ctx, owner, CreateInput{Name: "private"})
	if err != nil {
		t.Fatal(err)
	}
	clubID := created.Club.ID

	_, err = e.svc.Join(ctx, rider, clubID, JoinInput{})
	wantReason(t, err, domain.ErrForbidden, domain.ReasonInviteRequired)

	if _, err := e.svc.Join(ctx, rider, clubID, JoinInput{Code: created.Club.Code}); err != nil {
		t.Fatal(err)
	}
	// Joining twice is the same as joining once.
	if _, err := e.svc.Join(ctx, rider, clubID, JoinInput{}); err != nil {
		t.Fatal(err)
	}

	if _, err := e.svc.Ban(ctx, owner, clubID, rider); err != nil {
		t.Fatal(err)
	}
	_, err = e.svc.Join(ctx, rider, clubID, JoinInput{Code: created.Club.Code})
	wantReason(t, err, domain.ErrForbidden, domain.ReasonBanned)
}

func TestPostPolicyAndModeration(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	owner, rider := e.newPro(), e.newUser()

	created, err := e.svc.Create(ctx, owner, CreateInput{Name: "feed", Visibility: domain.VisibilityPublic})
	if err != nil {
		t.Fatal(err)
	}
	clubID := created.Club.ID
	announcements, general := created.Channels[0].ID, created.Channels[1].ID
	if _, err := e.svc.Join(ctx, rider, clubID, JoinInput{}); err != nil {
		t.Fatal(err)
	}

	// Anyone may chat; only the people running the club may announce.
	post, err := e.svc.Post(ctx, rider, general, PostInput{Body: "  yarın 8'de buluşuyoruz  "})
	if err != nil {
		t.Fatal(err)
	}
	if post.Body != "yarın 8'de buluşuyoruz" {
		t.Fatalf("body = %q, want it trimmed", post.Body)
	}
	_, err = e.svc.Post(ctx, rider, announcements, PostInput{Body: "duyuru"})
	wantReason(t, err, domain.ErrForbidden, domain.ReasonClubRoleRequired)

	// A post with neither words nor a photo is not a post.
	_, err = e.svc.Post(ctx, rider, general, PostInput{Body: "   "})
	wantReason(t, err, domain.ErrInvalid, domain.ReasonPostEmpty)

	// Attachments must point at our own storage over https.
	_, err = e.svc.Post(ctx, rider, general, PostInput{
		Attachments: []Attachment{{URL: "javascript:alert(1)"}},
	})
	wantReason(t, err, domain.ErrInvalid, domain.ReasonInvalidField)

	// Pinning is moderation, not participation.
	_, err = e.svc.SetPinned(ctx, rider, post.ID, true)
	wantReason(t, err, domain.ErrForbidden, domain.ReasonClubRoleRequired)
	if _, err := e.svc.SetPinned(ctx, owner, post.ID, true); err != nil {
		t.Fatal(err)
	}
	pinned, err := e.svc.Pinned(ctx, rider, clubID)
	if err != nil {
		t.Fatal(err)
	}
	if len(pinned) != 1 || pinned[0].ID != post.ID {
		t.Fatalf("pinned = %+v, want the one post", pinned)
	}

	// Promotion changes what the same rider may do.
	if _, err := e.svc.SetRole(ctx, owner, clubID, rider, domain.ClubModerator); err != nil {
		t.Fatal(err)
	}
	if _, err := e.svc.Post(ctx, rider, announcements, PostInput{Body: "duyuru"}); err != nil {
		t.Fatal(err)
	}

	// A removed post keeps its place but loses its body, and stops being pinned.
	if err := e.svc.DeletePost(ctx, owner, post.ID); err != nil {
		t.Fatal(err)
	}
	posts, err := e.svc.Posts(ctx, rider, general, nil, 0)
	if err != nil {
		t.Fatal(err)
	}
	if len(posts) != 1 || !posts[0].Deleted || posts[0].Body != "" {
		t.Fatalf("posts = %+v, want one deleted post with no body", posts)
	}
	pinned, err = e.svc.Pinned(ctx, rider, clubID)
	if err != nil {
		t.Fatal(err)
	}
	if len(pinned) != 0 {
		t.Fatalf("deleted post is still pinned: %+v", pinned)
	}
}

func TestLastOwnerCannotWalkAway(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	owner, rider := e.newPro(), e.newUser()

	created, err := e.svc.Create(ctx, owner, CreateInput{Name: "solo", Visibility: domain.VisibilityPublic})
	if err != nil {
		t.Fatal(err)
	}
	clubID := created.Club.ID
	if _, err := e.svc.Join(ctx, rider, clubID, JoinInput{}); err != nil {
		t.Fatal(err)
	}

	wantReason(t, e.svc.Leave(ctx, owner, clubID), domain.ErrConflict, domain.ReasonLastOwner)
	_, err = e.svc.SetRole(ctx, owner, clubID, owner, domain.ClubMember)
	wantReason(t, err, domain.ErrConflict, domain.ReasonLastOwner)

	// With a second owner in place, the first may go.
	if _, err := e.svc.SetRole(ctx, owner, clubID, rider, domain.ClubOwner); err != nil {
		t.Fatal(err)
	}
	if err := e.svc.Leave(ctx, owner, clubID); err != nil {
		t.Fatal(err)
	}
	if _, err := e.svc.Get(ctx, owner, clubID); !errors.Is(err, domain.ErrForbidden) {
		t.Fatalf("left owner can still read the club: %v", err)
	}
}

func TestModeratorCannotOutrankTheOwner(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	owner, mod, rider := e.newPro(), e.newUser(), e.newUser()

	created, err := e.svc.Create(ctx, owner, CreateInput{Name: "ranks", Visibility: domain.VisibilityPublic})
	if err != nil {
		t.Fatal(err)
	}
	clubID := created.Club.ID
	for _, u := range []uuid.UUID{mod, rider} {
		if _, err := e.svc.Join(ctx, u, clubID, JoinInput{}); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := e.svc.SetRole(ctx, owner, clubID, mod, domain.ClubModerator); err != nil {
		t.Fatal(err)
	}

	// A moderator may remove riders, never owners, and never other moderators.
	_, err = e.svc.Ban(ctx, mod, clubID, owner)
	wantReason(t, err, domain.ErrForbidden, domain.ReasonClubRoleRequired)
	if _, err := e.svc.Ban(ctx, mod, clubID, rider); err != nil {
		t.Fatal(err)
	}
	// Handing out rank is the owner's alone.
	_, err = e.svc.SetRole(ctx, mod, clubID, mod, domain.ClubOwner)
	wantReason(t, err, domain.ErrForbidden, domain.ReasonClubRoleRequired)
}

func TestScheduledRideLandsInTheFeedAndSkipsTheCode(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	owner, rider, stranger := e.newPro(), e.newUser(), e.newUser()

	created, err := e.svc.Create(ctx, owner, CreateInput{Name: "rides", Visibility: domain.VisibilityPublic})
	if err != nil {
		t.Fatal(err)
	}
	clubID := created.Club.ID
	general := created.Channels[1].ID
	if _, err := e.svc.Join(ctx, rider, clubID, JoinInput{}); err != nil {
		t.Fatal(err)
	}

	starts := time.Now().Add(24 * time.Hour).UTC()
	post, err := e.svc.ScheduleRide(ctx, owner, clubID, general, ride.CreateInput{
		Title:      "Şile sabah turu",
		Visibility: domain.VisibilityPrivate,
		StartsAt:   &starts,
	})
	if err != nil {
		t.Fatal(err)
	}
	if post.Ride == nil || post.Ride.Title != "Şile sabah turu" {
		t.Fatalf("post = %+v, want a ride card", post)
	}

	// The card shows up in the feed with the ride attached.
	posts, err := e.svc.Posts(ctx, rider, general, nil, 0)
	if err != nil {
		t.Fatal(err)
	}
	if len(posts) != 1 || posts[0].Ride == nil || posts[0].Ride.ID != post.Ride.ID {
		t.Fatalf("feed = %+v, want the ride card", posts)
	}

	// Being in the club is the invite: no code needed for a private ride.
	if _, err := e.rides.Join(ctx, rider, post.Ride.ID, ride.JoinInput{}); err != nil {
		t.Fatalf("club member could not join the club ride: %v", err)
	}
	// Everyone else still needs one.
	_, err = e.rides.Join(ctx, stranger, post.Ride.ID, ride.JoinInput{})
	wantReason(t, err, domain.ErrForbidden, domain.ReasonInviteRequired)

	// Only the people running the club may schedule.
	_, err = e.svc.ScheduleRide(ctx, rider, clubID, general, ride.CreateInput{Title: "nope"})
	wantReason(t, err, domain.ErrForbidden, domain.ReasonClubRoleRequired)

	rides, err := e.svc.Rides(ctx, rider, clubID, 0)
	if err != nil {
		t.Fatal(err)
	}
	if len(rides) != 1 {
		t.Fatalf("club has %d rides, want 1", len(rides))
	}
}

func TestFeedPagesFromTheOldestPostOnScreen(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	owner := e.newPro()

	created, err := e.svc.Create(ctx, owner, CreateInput{Name: "paging", Visibility: domain.VisibilityPublic})
	if err != nil {
		t.Fatal(err)
	}
	general := created.Channels[1].ID
	for i := 0; i < 5; i++ {
		if _, err := e.svc.Post(ctx, owner, general, PostInput{Body: string(rune('a' + i))}); err != nil {
			t.Fatal(err)
		}
	}

	first, err := e.svc.Posts(ctx, owner, general, nil, 2)
	if err != nil {
		t.Fatal(err)
	}
	if len(first) != 2 || first[0].Body != "e" {
		t.Fatalf("first page = %+v, want the two newest", first)
	}
	next, err := e.svc.Posts(ctx, owner, general, &first[len(first)-1].CreatedAt, 2)
	if err != nil {
		t.Fatal(err)
	}
	if len(next) != 2 || next[0].Body != "c" {
		t.Fatalf("second page = %+v, want the next two", next)
	}
}

func TestChannelsNeedAnOwnerAndTheLastOneStays(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	owner, rider := e.newPro(), e.newUser()

	created, err := e.svc.Create(ctx, owner, CreateInput{Name: "channels", Visibility: domain.VisibilityPublic})
	if err != nil {
		t.Fatal(err)
	}
	clubID := created.Club.ID
	if _, err := e.svc.Join(ctx, rider, clubID, JoinInput{}); err != nil {
		t.Fatal(err)
	}

	_, err = e.svc.CreateChannel(ctx, rider, clubID, "gezi", domain.PostEveryone)
	wantReason(t, err, domain.ErrForbidden, domain.ReasonClubRoleRequired)

	extra, err := e.svc.CreateChannel(ctx, owner, clubID, "gezi", domain.PostEveryone)
	if err != nil {
		t.Fatal(err)
	}
	if err := e.svc.DeleteChannel(ctx, owner, extra.ID); err != nil {
		t.Fatal(err)
	}
	// Down to the last two, then the last one: a club always keeps a feed.
	for _, id := range []uuid.UUID{created.Channels[0].ID} {
		if err := e.svc.DeleteChannel(ctx, owner, id); err != nil {
			t.Fatal(err)
		}
	}
	wantReason(t, e.svc.DeleteChannel(ctx, owner, created.Channels[1].ID),
		domain.ErrConflict, domain.ReasonLastChannel)
}

// A club outlives the subscription that opened it, but it stops running:
// everything can still be read and administered, nothing can be used. That
// last part is what lets a group hand the club to a member who has Pro.
func TestAPausedClubReadsButDoesNotRun(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	pool := testdb.Pool(t)

	owner, rider, outsider := e.newPro(), e.newUser(), e.newUser()
	created, err := e.svc.Create(ctx, owner, CreateInput{Name: "trial", Visibility: domain.VisibilityPublic})
	if err != nil {
		t.Fatal(err)
	}
	clubID := created.Club.ID
	general := created.Channels[1].ID
	if _, err := e.svc.Join(ctx, rider, clubID, JoinInput{}); err != nil {
		t.Fatal(err)
	}
	post, err := e.svc.Post(ctx, rider, general, PostInput{Body: "sürüş var mı"})
	if err != nil {
		t.Fatal(err)
	}
	if !created.Active {
		t.Fatal("a club opened by a Pro owner is not active")
	}

	testdb.Lapse(t, pool, owner)

	// Reading is untouched: nobody loses what they wrote.
	detail, err := e.svc.Get(ctx, rider, clubID)
	if err != nil {
		t.Fatal(err)
	}
	if detail.Active {
		t.Fatal("club still reports active with no entitled owner")
	}
	posts, err := e.svc.Posts(ctx, rider, general, nil, 0)
	if err != nil || len(posts) != 1 {
		t.Fatalf("posts = %d (%v), want the one that was written", len(posts), err)
	}

	// Using it stops.
	_, err = e.svc.Post(ctx, rider, general, PostInput{Body: "kimse yok mu"})
	wantReason(t, err, domain.ErrForbidden, domain.ReasonClubPaused)
	_, err = e.svc.Join(ctx, outsider, clubID, JoinInput{})
	wantReason(t, err, domain.ErrForbidden, domain.ReasonClubPaused)
	_, err = e.svc.SetPinned(ctx, owner, post.ID, true)
	wantReason(t, err, domain.ErrForbidden, domain.ReasonClubPaused)
	_, err = e.svc.CreateChannel(ctx, owner, clubID, "gezi", domain.PostEveryone)
	wantReason(t, err, domain.ErrForbidden, domain.ReasonClubPaused)
	_, err = e.svc.ScheduleRide(ctx, owner, clubID, general, ride.CreateInput{Title: "nope"})
	wantReason(t, err, domain.ErrForbidden, domain.ReasonClubPaused)

	// Administration stays open, and removing a post always works: it only
	// ever takes something away.
	if err := e.svc.DeletePost(ctx, owner, post.ID); err != nil {
		t.Fatalf("delete post in a paused club: %v", err)
	}

	// The way out does not depend on the founder resubscribing.
	testdb.SetPlan(t, pool, rider, domain.PlanPro)
	if _, err := e.svc.SetRole(ctx, owner, clubID, rider, domain.ClubOwner); err != nil {
		t.Fatalf("promote a Pro member in a paused club: %v", err)
	}
	back, err := e.svc.Get(ctx, rider, clubID)
	if err != nil {
		t.Fatal(err)
	}
	if !back.Active {
		t.Fatal("club is still paused after a Pro member became an owner")
	}
	if _, err := e.svc.Post(ctx, rider, general, PostInput{Body: "döndük"}); err != nil {
		t.Fatalf("post after the club came back: %v", err)
	}
}
