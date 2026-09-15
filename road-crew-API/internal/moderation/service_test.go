package moderation

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"strings"
	"testing"

	"github.com/google/uuid"
	"github.com/road-crew/api/internal/club"
	"github.com/road-crew/api/internal/domain"
	"github.com/road-crew/api/internal/testdb"
	"github.com/road-crew/api/internal/user"
)

// env is a club with an owner, two ordinary members and one post in the
// channel everyone may write in -- the smallest world in which "this content
// is gone for one rider and still there for another" is a statement that can
// be checked.
//
// The club service is built without a bus and without rides: broadcasting is
// a no-op when there is no bus, and nothing here schedules a ride.
type env struct {
	svc     *Service
	clubs   *club.Service
	ctx     context.Context
	clubID  uuid.UUID
	channel uuid.UUID
	owner   uuid.UUID
	// author writes the content that gets reported and blocked.
	author uuid.UUID
	// reader has blocked nobody, and is how we check a block is one rider's
	// and not the club's.
	reader  uuid.UUID
	newUser func() uuid.UUID
}

func setup(t *testing.T) env {
	t.Helper()
	pool := testdb.Pool(t)
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	users := user.New(pool)
	clubs := club.New(club.Deps{Pool: pool, Users: users, Log: log})
	svc := New(Deps{Pool: pool, Log: log})
	ctx := context.Background()

	owner := testdb.NewProUser(t, pool)
	created, err := clubs.Create(ctx, owner, club.CreateInput{
		Name:       "moderation club",
		Visibility: domain.VisibilityPublic,
	})
	if err != nil {
		t.Fatal(err)
	}
	// Channels[1] is "genel": the one a plain member may post in.
	channel := created.Channels[1]

	join := func() uuid.UUID {
		id := testdb.NewUser(t, pool)
		if _, err := clubs.Join(ctx, id, created.Club.ID, club.JoinInput{}); err != nil {
			t.Fatal(err)
		}
		return id
	}
	return env{
		svc:     svc,
		clubs:   clubs,
		ctx:     ctx,
		clubID:  created.Club.ID,
		channel: channel.ID,
		owner:   owner,
		author:  join(),
		reader:  join(),
		newUser: join,
	}
}

func (e env) post(t *testing.T, author uuid.UUID, body string) uuid.UUID {
	t.Helper()
	p, err := e.clubs.Post(e.ctx, author, e.channel, club.PostInput{Body: body})
	if err != nil {
		t.Fatal(err)
	}
	return p.ID
}

func (e env) comment(t *testing.T, author, postID uuid.UUID, body string) uuid.UUID {
	t.Helper()
	c, err := e.clubs.Comment(e.ctx, author, postID, body)
	if err != nil {
		t.Fatal(err)
	}
	return c.ID
}

func wantReason(t *testing.T, err error, kind error, reason string) {
	t.Helper()
	if !errors.Is(err, kind) || domain.ReasonOf(err) != reason {
		t.Fatalf("want %v/%s, got %v (reason %q)", kind, reason, err, domain.ReasonOf(err))
	}
}

// A post and a comment are both reportable, the reasons are a fixed list, and
// the same rider reporting the same thing twice is refused rather than filed
// again: a count on this table has to mean "N different riders".
func TestReportingContent(t *testing.T) {
	e := setup(t)
	postID := e.post(t, e.author, "rapor edilecek")
	commentID := e.comment(t, e.author, postID, "bu da")

	steps := []struct {
		name       string
		reporter   func() uuid.UUID
		in         ReportInput
		wantKind   error
		wantReason string
	}{
		{
			name:     "a post",
			reporter: func() uuid.UUID { return e.reader },
			in:       ReportInput{TargetKind: domain.ReportTargetPost, TargetID: postID, Reason: domain.ReportSpam},
		},
		{
			name:     "a comment on it",
			reporter: func() uuid.UUID { return e.reader },
			in: ReportInput{
				TargetKind: domain.ReportTargetComment,
				TargetID:   commentID,
				Reason:     domain.ReportHarassment,
				Note:       "  sürekli aynı şey  ",
			},
		},
		{
			name:       "the same post again, by the same rider",
			reporter:   func() uuid.UUID { return e.reader },
			in:         ReportInput{TargetKind: domain.ReportTargetPost, TargetID: postID, Reason: domain.ReportOther},
			wantKind:   domain.ErrConflict,
			wantReason: domain.ReasonAlreadyReported,
		},
		{
			name:       "the same comment again, by the same rider",
			reporter:   func() uuid.UUID { return e.reader },
			in:         ReportInput{TargetKind: domain.ReportTargetComment, TargetID: commentID, Reason: domain.ReportSpam},
			wantKind:   domain.ErrConflict,
			wantReason: domain.ReasonAlreadyReported,
		},
		{
			// "Once each" is per reporter, not per target: two riders
			// reporting the same post is the signal, not a duplicate.
			name:     "the same post, by someone else",
			reporter: func() uuid.UUID { return e.owner },
			in:       ReportInput{TargetKind: domain.ReportTargetPost, TargetID: postID, Reason: domain.ReportHate},
		},
	}

	for _, step := range steps {
		t.Run(step.name, func(t *testing.T) {
			report, err := e.svc.ReportContent(e.ctx, step.reporter(), step.in)
			if step.wantKind != nil {
				wantReason(t, err, step.wantKind, step.wantReason)
				return
			}
			if err != nil {
				t.Fatal(err)
			}
			if report.ID == uuid.Nil {
				t.Fatal("report has no id")
			}
			if report.TargetKind != step.in.TargetKind || report.TargetID != step.in.TargetID {
				t.Fatalf("target = %s/%s, want %s/%s",
					report.TargetKind, report.TargetID, step.in.TargetKind, step.in.TargetID)
			}
			if report.Reason != step.in.Reason {
				t.Fatalf("reason = %q, want %q", report.Reason, step.in.Reason)
			}
			if want := strings.TrimSpace(step.in.Note); report.Note != want {
				t.Fatalf("note = %q, want %q", report.Note, want)
			}
		})
	}
}

// Everything a report can be wrong about, and what the app is told in each
// case. Reporting something that is not there must not succeed: the reports
// table has no foreign key on the target, so this check is the only one.
func TestReportingWhatCannotBeReported(t *testing.T) {
	e := setup(t)
	postID := e.post(t, e.author, "duruyor")
	commentID := e.comment(t, e.author, postID, "duruyor")
	deletedPost := e.post(t, e.author, "silinecek")
	if err := e.clubs.DeletePost(e.ctx, e.owner, deletedPost); err != nil {
		t.Fatal(err)
	}
	stranger := testdb.NewUser(t, testdb.Pool(t))

	cases := []struct {
		name       string
		reporter   func() uuid.UUID
		in         ReportInput
		wantKind   error
		wantReason string
	}{
		{
			name:       "a post id nobody wrote",
			in:         ReportInput{TargetKind: domain.ReportTargetPost, TargetID: uuid.New(), Reason: domain.ReportSpam},
			wantKind:   domain.ErrNotFound,
			wantReason: domain.ReasonPostNotFound,
		},
		{
			name:       "a comment id nobody wrote",
			in:         ReportInput{TargetKind: domain.ReportTargetComment, TargetID: uuid.New(), Reason: domain.ReportSpam},
			wantKind:   domain.ErrNotFound,
			wantReason: domain.ReasonCommentNotFound,
		},
		{
			name:       "a comment id that is really a post id",
			in:         ReportInput{TargetKind: domain.ReportTargetComment, TargetID: postID, Reason: domain.ReportSpam},
			wantKind:   domain.ErrNotFound,
			wantReason: domain.ReasonCommentNotFound,
		},
		{
			name:       "a post already removed",
			in:         ReportInput{TargetKind: domain.ReportTargetPost, TargetID: deletedPost, Reason: domain.ReportSpam},
			wantKind:   domain.ErrNotFound,
			wantReason: domain.ReasonPostNotFound,
		},
		{
			name:       "a kind of thing that does not exist",
			in:         ReportInput{TargetKind: "rider", TargetID: postID, Reason: domain.ReportSpam},
			wantKind:   domain.ErrInvalid,
			wantReason: domain.ReasonReportTarget,
		},
		{
			name:       "a reason off the list",
			in:         ReportInput{TargetKind: domain.ReportTargetPost, TargetID: postID, Reason: "boring"},
			wantKind:   domain.ErrInvalid,
			wantReason: domain.ReasonReportReason,
		},
		{
			name:       "no reason at all",
			in:         ReportInput{TargetKind: domain.ReportTargetPost, TargetID: postID},
			wantKind:   domain.ErrInvalid,
			wantReason: domain.ReasonReportReason,
		},
		{
			name: "a note longer than the cap",
			in: ReportInput{
				TargetKind: domain.ReportTargetPost,
				TargetID:   postID,
				Reason:     domain.ReportOther,
				Note:       strings.Repeat("a", domain.MaxReportNote+1),
			},
			wantKind:   domain.ErrInvalid,
			wantReason: domain.ReasonInvalidField,
		},
		{
			// Being able to report something is being able to see it, so a
			// guessed id from outside the club gets the membership answer
			// rather than confirmation that the id is real.
			name:       "a post in a club the reporter is not in",
			reporter:   func() uuid.UUID { return stranger },
			in:         ReportInput{TargetKind: domain.ReportTargetPost, TargetID: postID, Reason: domain.ReportSpam},
			wantKind:   domain.ErrForbidden,
			wantReason: domain.ReasonNotClubMember,
		},
		{
			name:       "a comment in a club the reporter is not in",
			reporter:   func() uuid.UUID { return stranger },
			in:         ReportInput{TargetKind: domain.ReportTargetComment, TargetID: commentID, Reason: domain.ReportSpam},
			wantKind:   domain.ErrForbidden,
			wantReason: domain.ReasonNotClubMember,
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			reporter := e.reader
			if tc.reporter != nil {
				reporter = tc.reporter()
			}
			_, err := e.svc.ReportContent(e.ctx, reporter, tc.in)
			wantReason(t, err, tc.wantKind, tc.wantReason)
		})
	}
}

// A block is a state, not a statement: the button can be tapped twice, or
// fired again by a retry, and the answer does not change. Taking it back
// works whether or not the block was ever there.
func TestBlockIsIdempotentAndReversible(t *testing.T) {
	e := setup(t)
	other := e.newUser()

	steps := []struct {
		name      string
		block     bool
		target    func() uuid.UUID
		wantCount int
	}{
		{"first block", true, func() uuid.UUID { return e.author }, 1},
		{"blocking again changes nothing", true, func() uuid.UUID { return e.author }, 1},
		{"a second rider adds one", true, func() uuid.UUID { return other }, 2},
		{"unblocking removes only that one", false, func() uuid.UUID { return e.author }, 1},
		{"unblocking again is not an error", false, func() uuid.UUID { return e.author }, 1},
		{"the last block goes too", false, func() uuid.UUID { return other }, 0},
	}

	for _, step := range steps {
		t.Run(step.name, func(t *testing.T) {
			var err error
			if step.block {
				err = e.svc.Block(e.ctx, e.reader, step.target())
			} else {
				err = e.svc.Unblock(e.ctx, e.reader, step.target())
			}
			if err != nil {
				t.Fatal(err)
			}
			blocks, err := e.svc.Blocks(e.ctx, e.reader)
			if err != nil {
				t.Fatal(err)
			}
			if len(blocks) != step.wantCount {
				t.Fatalf("block list has %d, want %d", len(blocks), step.wantCount)
			}
		})
	}
}

// The list is the only way back: a blocked rider is gone from the feed, so
// the block cannot be undone from the content that prompted it.
func TestBlockListNamesWhoWasBlocked(t *testing.T) {
	e := setup(t)
	if err := e.svc.Block(e.ctx, e.reader, e.author); err != nil {
		t.Fatal(err)
	}
	blocks, err := e.svc.Blocks(e.ctx, e.reader)
	if err != nil {
		t.Fatal(err)
	}
	if len(blocks) != 1 {
		t.Fatalf("got %d blocks, want 1", len(blocks))
	}
	if blocks[0].UserID != e.author {
		t.Fatalf("blocked %s, want %s", blocks[0].UserID, e.author)
	}
	if blocks[0].Username == "" {
		t.Fatal("block row has no username: a settings screen has nothing to render")
	}
	if blocks[0].CreatedAt.IsZero() {
		t.Fatal("block row has no timestamp")
	}
	// One rider's blocks are that rider's alone.
	others, err := e.svc.Blocks(e.ctx, e.owner)
	if err != nil {
		t.Fatal(err)
	}
	if len(others) != 0 {
		t.Fatalf("someone else has %d blocks, want 0", len(others))
	}
}

// The two blocks that are refused rather than recorded.
func TestBlockRefusals(t *testing.T) {
	e := setup(t)

	cases := []struct {
		name       string
		call       func() error
		wantKind   error
		wantReason string
	}{
		{
			// Blocking yourself would empty your own feed.
			name:       "blocking yourself",
			call:       func() error { return e.svc.Block(e.ctx, e.reader, e.reader) },
			wantKind:   domain.ErrInvalid,
			wantReason: domain.ReasonBlockSelf,
		},
		{
			name:       "unblocking yourself",
			call:       func() error { return e.svc.Unblock(e.ctx, e.reader, e.reader) },
			wantKind:   domain.ErrInvalid,
			wantReason: domain.ReasonBlockSelf,
		},
		{
			name:       "blocking an account that does not exist",
			call:       func() error { return e.svc.Block(e.ctx, e.reader, uuid.New()) },
			wantKind:   domain.ErrNotFound,
			wantReason: domain.ReasonUserNotFound,
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			wantReason(t, tc.call(), tc.wantKind, tc.wantReason)
		})
	}
}

// The test this whole feature is for. A reviewer blocks an account and checks
// the posts are gone; everyone else must still see them.
func TestBlockedAuthorLeavesTheFeedForTheBlockerAlone(t *testing.T) {
	e := setup(t)
	hidden := e.post(t, e.author, "blocked author's post")
	kept := e.post(t, e.owner, "someone else's post")
	// Pinning does not exempt a post from a block: the pinned strip is read
	// by the same rider as the feed under it.
	if _, err := e.clubs.SetPinned(e.ctx, e.owner, hidden, true); err != nil {
		t.Fatal(err)
	}
	if _, err := e.clubs.SetPinned(e.ctx, e.owner, kept, true); err != nil {
		t.Fatal(err)
	}

	if err := e.svc.Block(e.ctx, e.reader, e.author); err != nil {
		t.Fatal(err)
	}

	readers := []struct {
		name string
		who  func() uuid.UUID
		// Whether the blocked author's post is in this rider's feed.
		wantHidden bool
	}{
		{"the rider who blocked", func() uuid.UUID { return e.reader }, false},
		{"a rider who did not", func() uuid.UUID { return e.owner }, true},
		{"the blocked author themselves", func() uuid.UUID { return e.author }, true},
	}

	for _, reader := range readers {
		t.Run(reader.name, func(t *testing.T) {
			check := func(label string, posts []club.Post) {
				t.Helper()
				var sawHidden, sawKept bool
				for _, p := range posts {
					switch p.ID {
					case hidden:
						sawHidden = true
					case kept:
						sawKept = true
					}
				}
				if sawHidden != reader.wantHidden {
					t.Fatalf("%s: blocked author's post present = %v, want %v",
						label, sawHidden, reader.wantHidden)
				}
				if !sawKept {
					t.Fatalf("%s: a block took someone else's post with it", label)
				}
			}

			posts, err := e.clubs.Posts(e.ctx, reader.who(), e.channel, nil, 0)
			if err != nil {
				t.Fatal(err)
			}
			check("feed", posts)

			pinned, err := e.clubs.Pinned(e.ctx, reader.who(), e.clubID)
			if err != nil {
				t.Fatal(err)
			}
			check("pinned", pinned)
		})
	}
}

// The same for replies, plus the count on the card: a thread that says "3
// comments" and shows two is a bug the reviewer will see before the rider.
func TestBlockedAuthorLeavesTheThreadForTheBlockerAlone(t *testing.T) {
	e := setup(t)
	postID := e.post(t, e.owner, "konu")
	hidden := e.comment(t, e.author, postID, "blocked author's reply")
	kept := e.comment(t, e.owner, postID, "someone else's reply")

	if err := e.svc.Block(e.ctx, e.reader, e.author); err != nil {
		t.Fatal(err)
	}

	readers := []struct {
		name       string
		who        func() uuid.UUID
		wantHidden bool
		wantCount  int
	}{
		{"the rider who blocked", func() uuid.UUID { return e.reader }, false, 1},
		{"a rider who did not", func() uuid.UUID { return e.owner }, true, 2},
		{"the blocked author themselves", func() uuid.UUID { return e.author }, true, 2},
	}

	for _, reader := range readers {
		t.Run(reader.name, func(t *testing.T) {
			comments, err := e.clubs.Comments(e.ctx, reader.who(), postID, nil, 0)
			if err != nil {
				t.Fatal(err)
			}
			var sawHidden, sawKept bool
			for _, c := range comments {
				switch c.ID {
				case hidden:
					sawHidden = true
				case kept:
					sawKept = true
				}
			}
			if sawHidden != reader.wantHidden {
				t.Fatalf("blocked author's comment present = %v, want %v", sawHidden, reader.wantHidden)
			}
			if !sawKept {
				t.Fatal("a block took someone else's comment with it")
			}

			// The badge on the card has to agree with the thread behind it.
			posts, err := e.clubs.Posts(e.ctx, reader.who(), e.channel, nil, 0)
			if err != nil {
				t.Fatal(err)
			}
			for _, p := range posts {
				if p.ID == postID && p.CommentCount != reader.wantCount {
					t.Fatalf("comment_count = %d, want %d", p.CommentCount, reader.wantCount)
				}
			}
		})
	}
}

// A blocked rider stays on the roster and is flagged. Hiding them would make
// the member list disagree with the member count, and would take away the
// only place the club offers to undo it.
func TestBlockedMemberStaysOnTheRosterFlagged(t *testing.T) {
	e := setup(t)
	if err := e.svc.Block(e.ctx, e.reader, e.author); err != nil {
		t.Fatal(err)
	}

	readers := []struct {
		name        string
		who         func() uuid.UUID
		wantBlocked bool
	}{
		{"the rider who blocked", func() uuid.UUID { return e.reader }, true},
		{"a rider who did not", func() uuid.UUID { return e.owner }, false},
	}

	for _, reader := range readers {
		t.Run(reader.name, func(t *testing.T) {
			members, err := e.clubs.Members(e.ctx, reader.who(), e.clubID)
			if err != nil {
				t.Fatal(err)
			}
			var found bool
			for _, m := range members {
				if m.UserID != e.author {
					continue
				}
				found = true
				if m.Blocked != reader.wantBlocked {
					t.Fatalf("blocked = %v, want %v", m.Blocked, reader.wantBlocked)
				}
			}
			if !found {
				t.Fatal("a blocked member fell off the roster")
			}
		})
	}
}
