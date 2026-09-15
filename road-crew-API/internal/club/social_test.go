package club

import (
	"context"
	"strings"
	"testing"

	"github.com/google/uuid"
	"github.com/road-crew/api/internal/domain"
)

// socialEnv is a club with an owner, one ordinary member, and one post in the
// channel everyone may write in -- the smallest world likes and comments need.
type socialEnv struct {
	env
	ctx       context.Context
	clubID    uuid.UUID
	channelID uuid.UUID
	owner     uuid.UUID
	member    uuid.UUID
	postID    uuid.UUID
}

func setupSocial(t *testing.T) socialEnv {
	t.Helper()
	e := setup(t)
	ctx := context.Background()

	owner := e.newPro()
	created, err := e.svc.Create(ctx, owner, CreateInput{
		Name:       "social club",
		Visibility: domain.VisibilityPublic,
	})
	if err != nil {
		t.Fatal(err)
	}
	// Channels[1] is "genel": the one a plain member may post in.
	channel := created.Channels[1]

	member := e.newUser()
	if _, err := e.svc.Join(ctx, member, created.Club.ID, JoinInput{}); err != nil {
		t.Fatal(err)
	}
	post, err := e.svc.Post(ctx, owner, channel.ID, PostInput{Body: "rota hazır"})
	if err != nil {
		t.Fatal(err)
	}
	return socialEnv{
		env:       e,
		ctx:       ctx,
		clubID:    created.Club.ID,
		channelID: channel.ID,
		owner:     owner,
		member:    member,
		postID:    post.ID,
	}
}

// A heart is tapped, double-tapped and retried over a flaky connection. None
// of that may turn into two likes or an error, and taking it back has to work
// whether or not the like was ever there.
func TestLikeIsIdempotentAndReversible(t *testing.T) {
	e := setupSocial(t)

	steps := []struct {
		name      string
		actor     func() uuid.UUID
		like      bool
		wantCount int
		wantLiked bool
	}{
		{"first like", func() uuid.UUID { return e.member }, true, 1, true},
		{"liking again changes nothing", func() uuid.UUID { return e.member }, true, 1, true},
		{"a second member adds one", func() uuid.UUID { return e.owner }, true, 2, true},
		{"unlike removes only mine", func() uuid.UUID { return e.member }, false, 1, false},
		{"unliking again is not an error", func() uuid.UUID { return e.member }, false, 1, false},
		{"the last like goes too", func() uuid.UUID { return e.owner }, false, 0, false},
	}

	for _, step := range steps {
		t.Run(step.name, func(t *testing.T) {
			actor := step.actor()
			var (
				social Social
				err    error
			)
			if step.like {
				social, err = e.svc.Like(e.ctx, actor, e.postID)
			} else {
				social, err = e.svc.Unlike(e.ctx, actor, e.postID)
			}
			if err != nil {
				t.Fatal(err)
			}
			if social.LikeCount != step.wantCount {
				t.Fatalf("like_count = %d, want %d", social.LikeCount, step.wantCount)
			}
			if social.Liked != step.wantLiked {
				t.Fatalf("liked = %v, want %v", social.Liked, step.wantLiked)
			}
		})
	}
}

// Membership is the gate. A stranger, someone who walked out and someone who
// was thrown out all get the same answer.
func TestSocialNeedsMembership(t *testing.T) {
	e := setupSocial(t)
	stranger := e.newUser()

	left := e.newUser()
	if _, err := e.svc.Join(e.ctx, left, e.clubID, JoinInput{}); err != nil {
		t.Fatal(err)
	}
	if err := e.svc.Leave(e.ctx, left, e.clubID); err != nil {
		t.Fatal(err)
	}

	banned := e.newUser()
	if _, err := e.svc.Join(e.ctx, banned, e.clubID, JoinInput{}); err != nil {
		t.Fatal(err)
	}
	if _, err := e.svc.Ban(e.ctx, e.owner, e.clubID, banned); err != nil {
		t.Fatal(err)
	}

	outsiders := []struct {
		name       string
		userID     uuid.UUID
		wantReason string
	}{
		{"never joined", stranger, domain.ReasonNotClubMember},
		{"left the club", left, domain.ReasonNotClubMember},
		{"banned from the club", banned, domain.ReasonBanned},
	}

	for _, who := range outsiders {
		t.Run(who.name, func(t *testing.T) {
			_, err := e.svc.Like(e.ctx, who.userID, e.postID)
			wantReason(t, err, domain.ErrForbidden, who.wantReason)

			_, err = e.svc.Unlike(e.ctx, who.userID, e.postID)
			wantReason(t, err, domain.ErrForbidden, who.wantReason)

			_, err = e.svc.Comment(e.ctx, who.userID, e.postID, "merhaba")
			wantReason(t, err, domain.ErrForbidden, who.wantReason)

			_, err = e.svc.Comments(e.ctx, who.userID, e.postID, nil, 0)
			wantReason(t, err, domain.ErrForbidden, who.wantReason)
		})
	}
}

// A comment is trimmed and bounded the same way a post body is: over the cap
// is refused rather than silently cut, so nobody loses the end of what they
// wrote without being told.
func TestCommentBodyIsTrimmedAndBounded(t *testing.T) {
	e := setupSocial(t)

	cases := []struct {
		name       string
		body       string
		wantBody   string
		wantKind   error
		wantReason string
	}{
		{name: "plain", body: "yarın görüşürüz", wantBody: "yarın görüşürüz"},
		{name: "surrounding whitespace is trimmed", body: "  boşluk  \n", wantBody: "boşluk"},
		{
			name:       "empty is refused",
			body:       "",
			wantKind:   domain.ErrInvalid,
			wantReason: domain.ReasonCommentEmpty,
		},
		{
			name:       "whitespace only is refused",
			body:       "   \n\t ",
			wantKind:   domain.ErrInvalid,
			wantReason: domain.ReasonCommentEmpty,
		},
		{
			name:     "exactly at the cap is kept",
			body:     strings.Repeat("a", domain.MaxCommentBody),
			wantBody: strings.Repeat("a", domain.MaxCommentBody),
		},
		{
			name:       "over the cap is refused",
			body:       strings.Repeat("a", domain.MaxCommentBody+1),
			wantKind:   domain.ErrInvalid,
			wantReason: domain.ReasonInvalidField,
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			comment, err := e.svc.Comment(e.ctx, e.member, e.postID, tc.body)
			if tc.wantKind != nil {
				wantReason(t, err, tc.wantKind, tc.wantReason)
				return
			}
			if err != nil {
				t.Fatal(err)
			}
			if comment.Body != tc.wantBody {
				t.Fatalf("body = %q, want %q", comment.Body, tc.wantBody)
			}
			if comment.Author == nil || comment.Author.UserID != e.member {
				t.Fatalf("author = %+v, want the writer", comment.Author)
			}
		})
	}
}

// Your own words are always yours to take back. Anyone else's needs the rank
// that already lets you delete their post.
func TestCommentDeletionFollowsRank(t *testing.T) {
	e := setupSocial(t)

	// A third rider, so the "someone else's comment" case is not the owner's.
	writer := e.newUser()
	if _, err := e.svc.Join(e.ctx, writer, e.clubID, JoinInput{}); err != nil {
		t.Fatal(err)
	}

	cases := []struct {
		name string
		// promote runs before the attempt, so the actor's rank is set up here.
		promote    string
		author     func(e socialEnv) uuid.UUID
		actor      func(e socialEnv) uuid.UUID
		wantKind   error
		wantReason string
	}{
		{
			name:   "a member deletes their own",
			author: func(e socialEnv) uuid.UUID { return e.member },
			actor:  func(e socialEnv) uuid.UUID { return e.member },
		},
		{
			name:       "a member cannot delete another's",
			author:     func(e socialEnv) uuid.UUID { return writer },
			actor:      func(e socialEnv) uuid.UUID { return e.member },
			wantKind:   domain.ErrForbidden,
			wantReason: domain.ReasonClubRoleRequired,
		},
		{
			name:    "a moderator can",
			promote: domain.ClubModerator,
			author:  func(e socialEnv) uuid.UUID { return writer },
			actor:   func(e socialEnv) uuid.UUID { return e.member },
		},
		{
			name:   "an owner can",
			author: func(e socialEnv) uuid.UUID { return writer },
			actor:  func(e socialEnv) uuid.UUID { return e.owner },
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if tc.promote != "" {
				if _, err := e.svc.SetRole(e.ctx, e.owner, e.clubID, e.member, tc.promote); err != nil {
					t.Fatal(err)
				}
			}
			comment, err := e.svc.Comment(e.ctx, tc.author(e), e.postID, "silinecek")
			if err != nil {
				t.Fatal(err)
			}
			err = e.svc.DeleteComment(e.ctx, tc.actor(e), comment.ID)
			if tc.wantKind != nil {
				wantReason(t, err, tc.wantKind, tc.wantReason)
				return
			}
			if err != nil {
				t.Fatal(err)
			}
			// Gone from the thread, and gone from the count.
			comments, err := e.svc.Comments(e.ctx, e.owner, e.postID, nil, 0)
			if err != nil {
				t.Fatal(err)
			}
			for _, c := range comments {
				if c.ID == comment.ID {
					t.Fatal("deleted comment is still in the thread")
				}
			}
			// Deleting it twice is a 404, not a second delete.
			wantReason(t, e.svc.DeleteComment(e.ctx, e.owner, comment.ID),
				domain.ErrNotFound, domain.ReasonCommentNotFound)
		})
	}
}

// The counts have to arrive with the feed itself. A card that asked for its
// own likes would cost one request per post on every page.
func TestFeedCarriesCountsForTheCaller(t *testing.T) {
	e := setupSocial(t)

	if _, err := e.svc.Like(e.ctx, e.member, e.postID); err != nil {
		t.Fatal(err)
	}
	if _, err := e.svc.Like(e.ctx, e.owner, e.postID); err != nil {
		t.Fatal(err)
	}
	if _, err := e.svc.Comment(e.ctx, e.member, e.postID, "ben de varım"); err != nil {
		t.Fatal(err)
	}
	// A pinned post is read through a second query, which must agree.
	if _, err := e.svc.SetPinned(e.ctx, e.owner, e.postID, true); err != nil {
		t.Fatal(err)
	}

	// The third rider has liked nothing: "liked" is the caller's, not a
	// property of the post.
	quiet := e.newUser()
	if _, err := e.svc.Join(e.ctx, quiet, e.clubID, JoinInput{}); err != nil {
		t.Fatal(err)
	}

	readers := []struct {
		name      string
		userID    uuid.UUID
		wantLiked bool
	}{
		{"a rider who liked it", e.member, true},
		{"a rider who did not", quiet, false},
	}

	for _, reader := range readers {
		t.Run(reader.name, func(t *testing.T) {
			check := func(label string, posts []Post) {
				t.Helper()
				var found *Post
				for i := range posts {
					if posts[i].ID == e.postID {
						found = &posts[i]
					}
				}
				if found == nil {
					t.Fatalf("%s: post missing", label)
				}
				if found.LikeCount != 2 {
					t.Fatalf("%s: like_count = %d, want 2", label, found.LikeCount)
				}
				if found.CommentCount != 1 {
					t.Fatalf("%s: comment_count = %d, want 1", label, found.CommentCount)
				}
				if found.Liked != reader.wantLiked {
					t.Fatalf("%s: liked = %v, want %v", label, found.Liked, reader.wantLiked)
				}
			}

			posts, err := e.svc.Posts(e.ctx, reader.userID, e.channelID, nil, 0)
			if err != nil {
				t.Fatal(err)
			}
			check("feed", posts)

			pinned, err := e.svc.Pinned(e.ctx, reader.userID, e.clubID)
			if err != nil {
				t.Fatal(err)
			}
			check("pinned", pinned)
		})
	}
}

// A removed post keeps its place in the thread, but it is not something to
// keep reacting to.
func TestDeletedPostTakesNoMoreSocial(t *testing.T) {
	e := setupSocial(t)

	if err := e.svc.DeletePost(e.ctx, e.owner, e.postID); err != nil {
		t.Fatal(err)
	}

	attempts := []struct {
		name string
		call func() error
	}{
		{"like", func() error { _, err := e.svc.Like(e.ctx, e.member, e.postID); return err }},
		{"unlike", func() error { _, err := e.svc.Unlike(e.ctx, e.member, e.postID); return err }},
		{"comment", func() error { _, err := e.svc.Comment(e.ctx, e.member, e.postID, "hâlâ"); return err }},
	}
	for _, attempt := range attempts {
		t.Run(attempt.name, func(t *testing.T) {
			wantReason(t, attempt.call(), domain.ErrNotFound, domain.ReasonPostNotFound)
		})
	}
}
