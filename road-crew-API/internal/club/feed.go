package club

import (
	"context"
	"encoding/json"
	"errors"
	"net/url"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/road-crew/api/internal/db/sqlcdb"
	"github.com/road-crew/api/internal/domain"
	"github.com/road-crew/api/internal/push"
	"github.com/road-crew/api/internal/ride"
)

const (
	defaultPageSize = 40
	maxPageSize     = 100
)

type Attachment struct {
	URL    string `json:"url"`
	Width  int    `json:"width,omitempty"`
	Height int    `json:"height,omitempty"`
	Mime   string `json:"mime,omitempty"`
}

type Author struct {
	UserID      uuid.UUID `json:"user_id"`
	Username    string    `json:"username"`
	DisplayName string    `json:"display_name"`
	AvatarURL   *string   `json:"avatar_url"`
}

// RideCard is the join card a scheduled ride renders as in the feed.
type RideCard struct {
	ID       uuid.UUID  `json:"id"`
	Title    string     `json:"title"`
	Code     string     `json:"code"`
	Status   string     `json:"status"`
	StartsAt *time.Time `json:"starts_at"`
}

type Post struct {
	ID          uuid.UUID    `json:"id"`
	ChannelID   uuid.UUID    `json:"channel_id"`
	Author      *Author      `json:"author"`
	Body        string       `json:"body"`
	Attachments []Attachment `json:"attachments"`
	Ride        *RideCard    `json:"ride"`
	PinnedAt    *time.Time   `json:"pinned_at"`
	// A removed post keeps its place in the thread so the conversation still
	// makes sense; the body is not sent.
	Deleted   bool       `json:"deleted"`
	CreatedAt time.Time  `json:"created_at"`
	EditedAt  *time.Time `json:"edited_at"`
	// Counted in the feed query itself: a card that had to ask for its own
	// likes would cost one request per post on every page.
	LikeCount    int `json:"like_count"`
	CommentCount int `json:"comment_count"`
	// Whether the caller -- not the author -- has liked this post.
	Liked bool `json:"liked"`
}

type PostInput struct {
	Body        string
	Attachments []Attachment
}

func (s *Service) Channels(ctx context.Context, userID, clubID uuid.UUID) ([]sqlcdb.ClubChannel, error) {
	if _, err := s.membership(ctx, s.q, clubID, userID); err != nil {
		return nil, err
	}
	return s.q.ListClubChannels(ctx, clubID)
}

func (s *Service) CreateChannel(ctx context.Context, userID, clubID uuid.UUID, name, policy string) (sqlcdb.ClubChannel, error) {
	if _, err := s.requireRank(ctx, clubID, userID, domain.ClubOwner); err != nil {
		return sqlcdb.ClubChannel{}, err
	}
	if err := s.requireActive(ctx, clubID); err != nil {
		return sqlcdb.ClubChannel{}, err
	}
	name = strings.TrimSpace(name)
	if name == "" {
		return sqlcdb.ClubChannel{}, domain.E(domain.ErrInvalid, domain.ReasonInvalidField, "name required")
	}
	if policy == "" {
		policy = domain.PostEveryone
	}
	if err := validatePolicy(policy); err != nil {
		return sqlcdb.ClubChannel{}, err
	}
	count, err := s.q.CountClubChannels(ctx, clubID)
	if err != nil {
		return sqlcdb.ClubChannel{}, err
	}
	if int(count) >= domain.MaxClubChannels {
		return sqlcdb.ClubChannel{}, domain.E(domain.ErrConflict, domain.ReasonInvalidField, "too many channels")
	}
	channel, err := s.q.CreateClubChannel(ctx, sqlcdb.CreateClubChannelParams{
		ClubID:     clubID,
		Name:       name,
		PostPolicy: policy,
		Position:   count,
	})
	if err != nil {
		return sqlcdb.ClubChannel{}, err
	}
	s.broadcast(ctx, clubID, "channel", map[string]any{"id": channel.ID, "action": "created"})
	return channel, nil
}

func (s *Service) UpdateChannel(ctx context.Context, userID, channelID uuid.UUID, name, policy *string, position *int32) (sqlcdb.ClubChannel, error) {
	channel, err := s.getChannel(ctx, channelID)
	if err != nil {
		return sqlcdb.ClubChannel{}, err
	}
	if _, err := s.requireRank(ctx, channel.ClubID, userID, domain.ClubOwner); err != nil {
		return sqlcdb.ClubChannel{}, err
	}
	params := sqlcdb.UpdateClubChannelParams{ID: channelID, Position: position}
	if name != nil {
		trimmed := strings.TrimSpace(*name)
		if trimmed == "" {
			return sqlcdb.ClubChannel{}, domain.E(domain.ErrInvalid, domain.ReasonInvalidField, "name required")
		}
		params.Name = &trimmed
	}
	if policy != nil {
		if err := validatePolicy(*policy); err != nil {
			return sqlcdb.ClubChannel{}, err
		}
		params.PostPolicy = policy
	}
	updated, err := s.q.UpdateClubChannel(ctx, params)
	if errors.Is(err, pgx.ErrNoRows) {
		return sqlcdb.ClubChannel{}, errChannelNotFound
	}
	if err != nil {
		return sqlcdb.ClubChannel{}, err
	}
	s.broadcast(ctx, channel.ClubID, "channel", map[string]any{"id": channelID, "action": "updated"})
	return updated, nil
}

// DeleteChannel refuses the last one: a club with no channel has no feed, and
// no way to get one back from the app.
func (s *Service) DeleteChannel(ctx context.Context, userID, channelID uuid.UUID) error {
	channel, err := s.getChannel(ctx, channelID)
	if err != nil {
		return err
	}
	if _, err := s.requireRank(ctx, channel.ClubID, userID, domain.ClubOwner); err != nil {
		return err
	}
	count, err := s.q.CountClubChannels(ctx, channel.ClubID)
	if err != nil {
		return err
	}
	if count <= 1 {
		return domain.E(domain.ErrConflict, domain.ReasonLastChannel, "a club needs at least one channel")
	}
	if err := s.q.DeleteClubChannel(ctx, channelID); err != nil {
		return err
	}
	s.broadcast(ctx, channel.ClubID, "channel", map[string]any{"id": channelID, "action": "deleted"})
	return nil
}

// Posts returns one page, newest first. `before` is the created_at of the
// oldest post already on screen, so new posts arriving above never shift it.
func (s *Service) Posts(ctx context.Context, userID, channelID uuid.UUID, before *time.Time, limit int) ([]Post, error) {
	channel, err := s.getChannel(ctx, channelID)
	if err != nil {
		return nil, err
	}
	if _, err := s.membership(ctx, s.q, channel.ClubID, userID); err != nil {
		return nil, err
	}
	if limit <= 0 || limit > maxPageSize {
		limit = defaultPageSize
	}
	rows, err := s.q.ListClubPosts(ctx, sqlcdb.ListClubPostsParams{
		ChannelID: channelID,
		Viewer:    userID,
		Limit:     int32(limit),
		Before:    before,
	})
	if err != nil {
		return nil, err
	}
	out := make([]Post, 0, len(rows))
	for _, row := range rows {
		out = append(out, postFromRow(row))
	}
	return out, nil
}

func (s *Service) Pinned(ctx context.Context, userID, clubID uuid.UUID) ([]Post, error) {
	if _, err := s.membership(ctx, s.q, clubID, userID); err != nil {
		return nil, err
	}
	rows, err := s.q.ListPinnedClubPosts(ctx, sqlcdb.ListPinnedClubPostsParams{
		ClubID: clubID,
		Viewer: userID,
	})
	if err != nil {
		return nil, err
	}
	out := make([]Post, 0, len(rows))
	for _, row := range rows {
		out = append(out, postFromRow(sqlcdb.ListClubPostsRow(row)))
	}
	return out, nil
}

func (s *Service) Post(ctx context.Context, userID, channelID uuid.UUID, in PostInput) (Post, error) {
	channel, err := s.getChannel(ctx, channelID)
	if err != nil {
		return Post{}, err
	}
	member, err := s.membership(ctx, s.q, channel.ClubID, userID)
	if err != nil {
		return Post{}, err
	}
	if channel.PostPolicy == domain.PostModerators &&
		domain.ClubRank(member.Role) < domain.ClubRank(domain.ClubModerator) {
		return Post{}, errModeratorRequired
	}
	if err := s.requireActive(ctx, channel.ClubID); err != nil {
		return Post{}, err
	}

	body := strings.TrimSpace(in.Body)
	if len(body) > domain.MaxPostBody {
		return Post{}, domain.E(domain.ErrInvalid, domain.ReasonInvalidField, "post is too long")
	}
	attachments, err := validateAttachments(in.Attachments)
	if err != nil {
		return Post{}, err
	}
	if body == "" && len(attachments) == 0 {
		return Post{}, domain.E(domain.ErrInvalid, domain.ReasonPostEmpty, "write something or attach a photo")
	}

	author, err := s.users.Get(ctx, userID)
	if err != nil {
		return Post{}, err
	}
	encoded, err := json.Marshal(attachments)
	if err != nil {
		return Post{}, err
	}
	created, err := s.q.CreateClubPost(ctx, sqlcdb.CreateClubPostParams{
		ChannelID:   channelID,
		ClubID:      channel.ClubID,
		UserID:      &userID,
		Body:        body,
		Attachments: encoded,
	})
	if err != nil {
		return Post{}, err
	}

	post := Post{
		ID:          created.ID,
		ChannelID:   channelID,
		Author:      authorOf(author),
		Body:        body,
		Attachments: attachments,
		CreatedAt:   created.CreatedAt,
	}
	s.broadcast(ctx, channel.ClubID, "post", map[string]any{"post": post})
	// Only announcements push. A notification per chat message would train
	// everyone to mute the club, and then the announcements stop landing too.
	if channel.PostPolicy == domain.PostModerators {
		s.notify(ctx, channel.ClubID, userID, push.Notification{
			Kind:    push.KindClubPost,
			Subject: firstLine(body, author.DisplayName),
			Data:    map[string]any{"type": "club_post", "club_id": channel.ClubID.String()},
		})
	}
	return post, nil
}

func (s *Service) EditPost(ctx context.Context, userID, postID uuid.UUID, body string) (Post, error) {
	existing, err := s.getPost(ctx, postID)
	if err != nil {
		return Post{}, err
	}
	// Editing is the author's alone: a moderator rewriting someone's words is
	// worse than deleting them, which they can already do.
	if existing.UserID == nil || *existing.UserID != userID {
		return Post{}, domain.E(domain.ErrForbidden, domain.ReasonClubRoleRequired, "not your post")
	}
	if _, err := s.membership(ctx, s.q, existing.ClubID, userID); err != nil {
		return Post{}, err
	}
	if err := s.requireActive(ctx, existing.ClubID); err != nil {
		return Post{}, err
	}
	body = strings.TrimSpace(body)
	if len(body) > domain.MaxPostBody {
		return Post{}, domain.E(domain.ErrInvalid, domain.ReasonInvalidField, "post is too long")
	}
	if body == "" && len(decodeAttachments(existing.Attachments)) == 0 {
		return Post{}, domain.E(domain.ErrInvalid, domain.ReasonPostEmpty, "write something or attach a photo")
	}
	updated, err := s.q.EditClubPost(ctx, sqlcdb.EditClubPostParams{ID: postID, Body: body})
	if errors.Is(err, pgx.ErrNoRows) {
		return Post{}, errPostNotFound
	}
	if err != nil {
		return Post{}, err
	}
	s.broadcast(ctx, existing.ClubID, "post_updated", map[string]any{"id": postID, "body": body})
	return s.hydrate(ctx, userID, updated)
}

// DeletePost is a soft delete, so moderation leaves a trace rather than a hole.
func (s *Service) DeletePost(ctx context.Context, userID, postID uuid.UUID) error {
	existing, err := s.getPost(ctx, postID)
	if err != nil {
		return err
	}
	member, err := s.membership(ctx, s.q, existing.ClubID, userID)
	if err != nil {
		return err
	}
	own := existing.UserID != nil && *existing.UserID == userID
	if !own && domain.ClubRank(member.Role) < domain.ClubRank(domain.ClubModerator) {
		return errModeratorRequired
	}
	if _, err := s.q.SoftDeleteClubPost(ctx, postID); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return errPostNotFound
		}
		return err
	}
	s.broadcast(ctx, existing.ClubID, "post_deleted", map[string]any{"id": postID})
	return nil
}

// GetPost reads one post on its own, for the screen that opens a single
// announcement from a notification or a pinned strip. Membership is what
// authorises it: anyone who can read the feed can read a post in it.
func (s *Service) GetPost(ctx context.Context, userID, postID uuid.UUID) (Post, error) {
	row, err := s.getPost(ctx, postID)
	if err != nil {
		return Post{}, err
	}
	if _, err := s.membership(ctx, s.q, row.ClubID, userID); err != nil {
		return Post{}, err
	}
	if row.DeletedAt != nil {
		return Post{}, errPostNotFound
	}
	return s.hydrate(ctx, userID, row)
}

func (s *Service) SetPinned(ctx context.Context, userID, postID uuid.UUID, pinned bool) (Post, error) {
	existing, err := s.getPost(ctx, postID)
	if err != nil {
		return Post{}, err
	}
	if _, err := s.requireRank(ctx, existing.ClubID, userID, domain.ClubModerator); err != nil {
		return Post{}, err
	}
	if err := s.requireActive(ctx, existing.ClubID); err != nil {
		return Post{}, err
	}
	updated, err := s.q.SetClubPostPinned(ctx, sqlcdb.SetClubPostPinnedParams{ID: postID, Pinned: pinned})
	if errors.Is(err, pgx.ErrNoRows) {
		return Post{}, errPostNotFound
	}
	if err != nil {
		return Post{}, err
	}
	s.broadcast(ctx, existing.ClubID, "post_pinned", map[string]any{"id": postID, "pinned": pinned})
	return s.hydrate(ctx, userID, updated)
}

// ScheduleRide creates a ride owned by the caller, ties it to the club, and
// announces it in the feed as a card members can join straight from.
func (s *Service) ScheduleRide(ctx context.Context, userID, clubID, channelID uuid.UUID, in ride.CreateInput) (Post, error) {
	if _, err := s.requireRank(ctx, clubID, userID, domain.ClubModerator); err != nil {
		return Post{}, err
	}
	if err := s.requireActive(ctx, clubID); err != nil {
		return Post{}, err
	}
	channel, err := s.getChannel(ctx, channelID)
	if err != nil {
		return Post{}, err
	}
	if channel.ClubID != clubID {
		return Post{}, errChannelNotFound
	}
	if s.rides == nil {
		return Post{}, errRidesUnavailable
	}

	created, err := s.rides.Create(ctx, userID, in)
	if err != nil {
		return Post{}, err
	}
	return s.announce(ctx, userID, clubID, channelID, created.Ride)
}

// AnnounceRide posts a ride that already exists into the club feed. The rank
// check runs here too: a schedule set up by someone since demoted stops
// announcing, rather than outliving their permission.
func (s *Service) AnnounceRide(ctx context.Context, userID, clubID, channelID, rideID uuid.UUID) (Post, error) {
	if _, err := s.requireRank(ctx, clubID, userID, domain.ClubModerator); err != nil {
		return Post{}, err
	}
	if err := s.requireActive(ctx, clubID); err != nil {
		return Post{}, err
	}
	channel, err := s.getChannel(ctx, channelID)
	if err != nil {
		return Post{}, err
	}
	if channel.ClubID != clubID {
		return Post{}, errChannelNotFound
	}
	r, err := s.q.GetRideByID(ctx, rideID)
	if errors.Is(err, pgx.ErrNoRows) {
		return Post{}, domain.E(domain.ErrNotFound, domain.ReasonRideNotFound, "ride")
	}
	if err != nil {
		return Post{}, err
	}
	return s.announce(ctx, userID, clubID, channelID, r)
}

// announce ties the ride to the club, drops a card in the feed and tells
// everyone. Shared by the one-off and the recurring paths.
func (s *Service) announce(ctx context.Context, userID, clubID, channelID uuid.UUID, r sqlcdb.Ride) (Post, error) {
	if _, err := s.q.SetRideClub(ctx, sqlcdb.SetRideClubParams{ID: r.ID, ClubID: &clubID}); err != nil {
		return Post{}, err
	}
	author, err := s.users.Get(ctx, userID)
	if err != nil {
		return Post{}, err
	}
	post, err := s.q.CreateClubPost(ctx, sqlcdb.CreateClubPostParams{
		ChannelID:   channelID,
		ClubID:      clubID,
		UserID:      &userID,
		Body:        strings.TrimSpace(r.Title),
		Attachments: []byte("[]"),
		RideID:      &r.ID,
	})
	if err != nil {
		return Post{}, err
	}

	out := Post{
		ID:        post.ID,
		ChannelID: channelID,
		Author:    authorOf(author),
		Body:      post.Body,
		Ride: &RideCard{
			ID:       r.ID,
			Title:    r.Title,
			Code:     r.Code,
			Status:   r.Status,
			StartsAt: r.StartsAt,
		},
		CreatedAt: post.CreatedAt,
	}
	s.broadcast(ctx, clubID, "post", map[string]any{"post": out})
	s.notify(ctx, clubID, userID, push.Notification{
		Kind:    push.KindClubRide,
		Subject: r.Title,
		Data: map[string]any{
			"type":    "club_ride",
			"club_id": clubID.String(),
			"ride_id": r.ID.String(),
		},
	})
	return out, nil
}

func (s *Service) Rides(ctx context.Context, userID, clubID uuid.UUID, limit int) ([]sqlcdb.Ride, error) {
	if _, err := s.membership(ctx, s.q, clubID, userID); err != nil {
		return nil, err
	}
	if limit <= 0 || limit > maxPageSize {
		limit = defaultPageSize
	}
	return s.q.ListClubRides(ctx, sqlcdb.ListClubRidesParams{ClubID: &clubID, Limit: int32(limit)})
}

func (s *Service) getChannel(ctx context.Context, channelID uuid.UUID) (sqlcdb.ClubChannel, error) {
	channel, err := s.q.GetClubChannel(ctx, channelID)
	if errors.Is(err, pgx.ErrNoRows) {
		return sqlcdb.ClubChannel{}, errChannelNotFound
	}
	return channel, err
}

func (s *Service) getPost(ctx context.Context, postID uuid.UUID) (sqlcdb.ClubPost, error) {
	post, err := s.q.GetClubPost(ctx, postID)
	if errors.Is(err, pgx.ErrNoRows) {
		return sqlcdb.ClubPost{}, errPostNotFound
	}
	return post, err
}

// hydrate turns a written row back into the shape the feed renders, so a write
// response and a page read never disagree. viewer is whose "liked" it reports.
func (s *Service) hydrate(ctx context.Context, viewer uuid.UUID, row sqlcdb.ClubPost) (Post, error) {
	post := Post{
		ID:          row.ID,
		ChannelID:   row.ChannelID,
		Body:        row.Body,
		Attachments: decodeAttachments(row.Attachments),
		PinnedAt:    row.PinnedAt,
		Deleted:     row.DeletedAt != nil,
		CreatedAt:   row.CreatedAt,
		EditedAt:    row.EditedAt,
	}
	if row.UserID != nil {
		author, err := s.users.Get(ctx, *row.UserID)
		if err == nil {
			post.Author = authorOf(author)
		}
	}
	if row.RideID != nil {
		r, err := s.q.GetRideByID(ctx, *row.RideID)
		if err == nil {
			post.Ride = &RideCard{
				ID: r.ID, Title: r.Title, Code: r.Code, Status: r.Status, StartsAt: r.StartsAt,
			}
		}
	}
	if social, err := s.social(ctx, viewer, row.ID); err == nil {
		post.LikeCount = social.LikeCount
		post.CommentCount = social.CommentCount
		post.Liked = social.Liked
	}
	return post, nil
}

// The feed and pinned queries select the same columns, so one mapper serves
// both: the pinned rows convert to this shape.
func postFromRow(row sqlcdb.ListClubPostsRow) Post {
	post := Post{
		ID:           row.ID,
		ChannelID:    row.ChannelID,
		PinnedAt:     row.PinnedAt,
		Deleted:      row.DeletedAt != nil,
		CreatedAt:    row.CreatedAt,
		EditedAt:     row.EditedAt,
		LikeCount:    int(row.LikeCount),
		CommentCount: int(row.CommentCount),
		Liked:        row.Liked,
	}
	if !post.Deleted {
		post.Body = row.Body
		post.Attachments = decodeAttachments(row.Attachments)
	}
	if row.UserID != nil && row.Username != nil {
		post.Author = &Author{
			UserID:      *row.UserID,
			Username:    *row.Username,
			DisplayName: derefString(row.DisplayName),
			AvatarURL:   row.AvatarUrl,
		}
	}
	if row.RideID != nil && row.RideTitle != nil {
		post.Ride = &RideCard{
			ID:       *row.RideID,
			Title:    *row.RideTitle,
			Code:     derefString(row.RideCode),
			Status:   derefString(row.RideStatus),
			StartsAt: row.RideStartsAt,
		}
	}
	return post
}

func authorOf(u sqlcdb.User) *Author {
	return &Author{
		UserID:      u.ID,
		Username:    u.Username,
		DisplayName: u.DisplayName,
		AvatarURL:   u.AvatarUrl,
	}
}

// validateAttachments keeps anything but our own media out of the feed: a URL
// pointing elsewhere would make the app fetch, and cache, a stranger's server.
func validateAttachments(in []Attachment) ([]Attachment, error) {
	if len(in) > domain.MaxAttachments {
		return nil, domain.E(domain.ErrInvalid, domain.ReasonInvalidField, "too many attachments")
	}
	out := make([]Attachment, 0, len(in))
	for _, a := range in {
		parsed, err := url.Parse(a.URL)
		if err != nil || parsed.Scheme != "https" || parsed.Host == "" {
			return nil, domain.E(domain.ErrInvalid, domain.ReasonInvalidField, "attachment url")
		}
		out = append(out, a)
	}
	return out, nil
}

func validatePolicy(v string) error {
	if v != domain.PostEveryone && v != domain.PostModerators {
		return domain.E(domain.ErrInvalid, domain.ReasonInvalidField, "post_policy")
	}
	return nil
}

// firstLine is what a push shows: the opening line, or the author if the post
// is only a photo.
func firstLine(body, fallback string) string {
	line := body
	if idx := strings.IndexByte(line, '\n'); idx >= 0 {
		line = line[:idx]
	}
	line = strings.TrimSpace(line)
	if line == "" {
		return fallback
	}
	if len(line) > 120 {
		return line[:120] + "…"
	}
	return line
}

func derefString(v *string) string {
	if v == nil {
		return ""
	}
	return *v
}

var (
	errChannelNotFound  = domain.E(domain.ErrNotFound, domain.ReasonChannelNotFound, "channel")
	errPostNotFound     = domain.E(domain.ErrNotFound, domain.ReasonPostNotFound, "post")
	errRidesUnavailable = errors.New("ride service is not configured")
)
