package club

import (
	"context"
	"errors"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/road-crew/api/internal/db/sqlcdb"
	"github.com/road-crew/api/internal/domain"
)

// Comment is one plain-text reply on a post. There are no attachments and no
// nesting: a club feed is a noticeboard, not a forum.
type Comment struct {
	ID        uuid.UUID `json:"id"`
	PostID    uuid.UUID `json:"post_id"`
	Author    *Author   `json:"author"`
	Body      string    `json:"body"`
	CreatedAt time.Time `json:"created_at"`
}

// Social is the counter block a post card renders, returned on its own by the
// like endpoints so tapping a heart does not have to refetch the post.
type Social struct {
	PostID       uuid.UUID `json:"post_id"`
	LikeCount    int       `json:"like_count"`
	CommentCount int       `json:"comment_count"`
	// Whether the caller has liked the post, not the author.
	Liked bool `json:"liked"`
}

// Like is idempotent by design: the client fires on every tap and the second
// one changes nothing, so a double tap and a flaky retry look the same.
func (s *Service) Like(ctx context.Context, userID, postID uuid.UUID) (Social, error) {
	post, err := s.likeablePost(ctx, userID, postID)
	if err != nil {
		return Social{}, err
	}
	if err := s.q.LikeClubPost(ctx, sqlcdb.LikeClubPostParams{PostID: postID, UserID: userID}); err != nil {
		return Social{}, err
	}
	return s.publishLike(ctx, post.ClubID, userID, postID, true)
}

// Unlike is idempotent too: removing a like that was never there is a no-op,
// not a 404.
func (s *Service) Unlike(ctx context.Context, userID, postID uuid.UUID) (Social, error) {
	post, err := s.likeablePost(ctx, userID, postID)
	if err != nil {
		return Social{}, err
	}
	if err := s.q.UnlikeClubPost(ctx, sqlcdb.UnlikeClubPostParams{PostID: postID, UserID: userID}); err != nil {
		return Social{}, err
	}
	return s.publishLike(ctx, post.ClubID, userID, postID, false)
}

func (s *Service) publishLike(ctx context.Context, clubID, userID, postID uuid.UUID, liked bool) (Social, error) {
	social, err := s.social(ctx, userID, postID)
	if err != nil {
		return Social{}, err
	}
	s.broadcast(ctx, clubID, "post_liked", map[string]any{
		"id":         postID,
		"user_id":    userID,
		"liked":      liked,
		"like_count": social.LikeCount,
	})
	return social, nil
}

// Comments returns one page of a thread, oldest first. `after` is the
// created_at of the newest comment already on screen, so paging forward never
// repeats one.
func (s *Service) Comments(ctx context.Context, userID, postID uuid.UUID, after *time.Time, limit int) ([]Comment, error) {
	post, err := s.getPost(ctx, postID)
	if err != nil {
		return nil, err
	}
	if _, err := s.membership(ctx, s.q, post.ClubID, userID); err != nil {
		return nil, err
	}
	if limit <= 0 || limit > domain.MaxCommentPage {
		limit = defaultPageSize
	}
	rows, err := s.q.ListClubPostComments(ctx, sqlcdb.ListClubPostCommentsParams{
		PostID: postID,
		// Whose blocks apply. A reply from an author this rider blocked is
		// not in the thread they read, and only in theirs.
		Viewer: userID,
		Limit:  int32(limit),
		After:  after,
	})
	if err != nil {
		return nil, err
	}
	out := make([]Comment, 0, len(rows))
	for _, row := range rows {
		out = append(out, commentFromRow(row))
	}
	return out, nil
}

// Comment writes a reply. Any joined member may, whatever the channel's
// post_policy says: an announcements channel is about who may announce, and
// silencing the replies to an announcement is a separate decision nobody has
// asked for.
func (s *Service) Comment(ctx context.Context, userID, postID uuid.UUID, body string) (Comment, error) {
	post, err := s.likeablePost(ctx, userID, postID)
	if err != nil {
		return Comment{}, err
	}
	body = strings.TrimSpace(body)
	if body == "" {
		return Comment{}, domain.E(domain.ErrInvalid, domain.ReasonCommentEmpty, "write something")
	}
	if len(body) > domain.MaxCommentBody {
		return Comment{}, domain.E(domain.ErrInvalid, domain.ReasonInvalidField, "comment is too long")
	}

	author, err := s.users.Get(ctx, userID)
	if err != nil {
		return Comment{}, err
	}
	created, err := s.q.CreateClubPostComment(ctx, sqlcdb.CreateClubPostCommentParams{
		PostID: postID,
		UserID: userID,
		Body:   body,
	})
	if err != nil {
		return Comment{}, err
	}

	comment := Comment{
		ID:        created.ID,
		PostID:    postID,
		Author:    authorOf(author),
		Body:      created.Body,
		CreatedAt: created.CreatedAt,
	}
	payload := map[string]any{"post_id": postID, "comment": comment}
	if social, err := s.social(ctx, userID, postID); err == nil {
		payload["comment_count"] = social.CommentCount
	}
	s.broadcast(ctx, post.ClubID, "comment", payload)
	return comment, nil
}

// DeleteComment is a soft delete, like deleting a post: moderation leaves a
// trace rather than a hole. Your own comment is always yours to remove;
// anyone else's needs moderator or above.
func (s *Service) DeleteComment(ctx context.Context, userID, commentID uuid.UUID) error {
	existing, err := s.getComment(ctx, commentID)
	if err != nil {
		return err
	}
	post, err := s.getPost(ctx, existing.PostID)
	if err != nil {
		return err
	}
	member, err := s.membership(ctx, s.q, post.ClubID, userID)
	if err != nil {
		return err
	}
	if existing.UserID != userID &&
		domain.ClubRank(member.Role) < domain.ClubRank(domain.ClubModerator) {
		return errModeratorRequired
	}
	if _, err := s.q.SoftDeleteClubPostComment(ctx, commentID); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return errCommentNotFound
		}
		return err
	}
	payload := map[string]any{"id": commentID, "post_id": existing.PostID}
	if social, err := s.social(ctx, userID, existing.PostID); err == nil {
		payload["comment_count"] = social.CommentCount
	}
	s.broadcast(ctx, post.ClubID, "comment_deleted", payload)
	return nil
}

// likeablePost is the gate liking and commenting share: the post exists, is
// not deleted, the caller is a joined member and the club is not paused.
func (s *Service) likeablePost(ctx context.Context, userID, postID uuid.UUID) (sqlcdb.ClubPost, error) {
	post, err := s.getPost(ctx, postID)
	if err != nil {
		return sqlcdb.ClubPost{}, err
	}
	// A removed post keeps its place in the thread, but it is not something
	// to keep reacting to.
	if post.DeletedAt != nil {
		return sqlcdb.ClubPost{}, errPostNotFound
	}
	if _, err := s.membership(ctx, s.q, post.ClubID, userID); err != nil {
		return sqlcdb.ClubPost{}, err
	}
	if err := s.requireActive(ctx, post.ClubID); err != nil {
		return sqlcdb.ClubPost{}, err
	}
	return post, nil
}

func (s *Service) getComment(ctx context.Context, commentID uuid.UUID) (sqlcdb.ClubPostComment, error) {
	comment, err := s.q.GetClubPostComment(ctx, commentID)
	if errors.Is(err, pgx.ErrNoRows) {
		return sqlcdb.ClubPostComment{}, errCommentNotFound
	}
	if err != nil {
		return sqlcdb.ClubPostComment{}, err
	}
	if comment.DeletedAt != nil {
		return sqlcdb.ClubPostComment{}, errCommentNotFound
	}
	return comment, nil
}

// social reads the counter block for one post, from the caller's point of view.
func (s *Service) social(ctx context.Context, viewer, postID uuid.UUID) (Social, error) {
	row, err := s.q.GetClubPostSocial(ctx, sqlcdb.GetClubPostSocialParams{
		PostID: postID,
		Viewer: viewer,
	})
	if errors.Is(err, pgx.ErrNoRows) {
		return Social{}, errPostNotFound
	}
	if err != nil {
		return Social{}, err
	}
	return Social{
		PostID:       postID,
		LikeCount:    int(row.LikeCount),
		CommentCount: int(row.CommentCount),
		Liked:        row.Liked,
	}, nil
}

func commentFromRow(row sqlcdb.ListClubPostCommentsRow) Comment {
	comment := Comment{
		ID:        row.ID,
		PostID:    row.PostID,
		Body:      row.Body,
		CreatedAt: row.CreatedAt,
	}
	if row.Username != nil {
		comment.Author = &Author{
			UserID:      row.UserID,
			Username:    *row.Username,
			DisplayName: derefString(row.DisplayName),
			AvatarURL:   row.AvatarUrl,
		}
	}
	return comment
}

var errCommentNotFound = domain.E(domain.ErrNotFound, domain.ReasonCommentNotFound, "comment")
