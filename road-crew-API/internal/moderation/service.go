// Package moderation is the half of a feed that only matters once people are
// actually using it: a way to say "this crosses a line" and a way to stop
// hearing from someone.
//
// The two are deliberately different mechanisms. A report is a message to us
// -- it is written down, it does nothing on its own, and someone has to read
// it. A block is a message to the app -- it takes effect the moment it is
// made, needs nobody's agreement, and the blocked rider is never told.
//
// A block is one-directional and viewer-side: A blocking B removes B's posts
// and comments from A's feed, and changes nothing about what B sees. Making
// it mutual would let anyone silence themselves in someone else's club, which
// is a moderation decision the club's owner should be making, not a stranger.
package moderation

import (
	"context"
	"errors"
	"log/slog"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/road-crew/api/internal/db"
	"github.com/road-crew/api/internal/db/sqlcdb"
	"github.com/road-crew/api/internal/domain"
)

type Deps struct {
	Pool *pgxpool.Pool
	Log  *slog.Logger
}

type Service struct {
	q   *sqlcdb.Queries
	log *slog.Logger
}

func New(d Deps) *Service {
	if d.Log == nil {
		d.Log = slog.Default()
	}
	return &Service{q: sqlcdb.New(d.Pool), log: d.Log}
}

// ReportInput is what the reporter picked and, optionally, typed.
type ReportInput struct {
	TargetKind string
	TargetID   uuid.UUID
	Reason     string
	Note       string
}

// Report is the filed row, echoed back so the app can show a confirmation
// that names what was reported rather than a bare 201.
type Report struct {
	ID         uuid.UUID `json:"id"`
	TargetKind string    `json:"target_kind"`
	TargetID   uuid.UUID `json:"target_id"`
	Reason     string    `json:"reason"`
	Note       string    `json:"note"`
	CreatedAt  time.Time `json:"created_at"`
}

// Block is one entry in the caller's own block list: enough to render a row
// in settings and undo it.
type Block struct {
	UserID      uuid.UUID `json:"user_id"`
	Username    string    `json:"username"`
	DisplayName string    `json:"display_name"`
	AvatarURL   *string   `json:"avatar_url"`
	CreatedAt   time.Time `json:"created_at"`
}

// ReportContent files one report. The reporter must be a joined member of the
// club the content lives in -- which is the same thing as being able to see
// it -- so a guessed UUID from outside gets the membership error, not a
// confirmation that the id exists.
//
// Reporting the same thing twice is refused with ErrConflict/already_reported
// rather than quietly writing a second row: a count on this table has to mean
// "N different riders". The app can present that outcome as the same
// confirmation as the first report; nothing was lost.
func (s *Service) ReportContent(ctx context.Context, reporterID uuid.UUID, in ReportInput) (Report, error) {
	if !domain.ValidReportTarget(in.TargetKind) {
		return Report{}, domain.E(domain.ErrInvalid, domain.ReasonReportTarget, "target_kind")
	}
	if !domain.ValidReportReason(in.Reason) {
		return Report{}, domain.E(domain.ErrInvalid, domain.ReasonReportReason, "reason")
	}
	note := strings.TrimSpace(in.Note)
	if len(note) > domain.MaxReportNote {
		return Report{}, domain.E(domain.ErrInvalid, domain.ReasonInvalidField, "note is too long")
	}

	clubID, authorID, err := s.target(ctx, in.TargetKind, in.TargetID)
	if err != nil {
		return Report{}, err
	}
	if err := s.requireMember(ctx, clubID, reporterID); err != nil {
		return Report{}, err
	}

	row, err := s.q.CreateReport(ctx, sqlcdb.CreateReportParams{
		ReporterID: reporterID,
		TargetKind: in.TargetKind,
		TargetID:   in.TargetID,
		Reason:     in.Reason,
		Note:       note,
	})
	if err != nil {
		if db.IsUniqueViolation(err, "reports_once_per_target") {
			return Report{}, domain.E(domain.ErrConflict, domain.ReasonAlreadyReported,
				"you have already reported this")
		}
		return Report{}, err
	}

	// The row is the durable record; this is what makes it arrive somewhere a
	// human is already looking. There is no moderator queue in the app yet,
	// so log-based alerting is the only path from "a rider reported this" to
	// "someone read it" -- see the note in the handover.
	s.log.WarnContext(ctx, "content reported",
		"report_id", row.ID,
		"reporter_id", reporterID,
		"target_kind", row.TargetKind,
		"target_id", row.TargetID,
		"author_id", authorID,
		"club_id", clubID,
		"reason", row.Reason,
	)

	return Report{
		ID:         row.ID,
		TargetKind: row.TargetKind,
		TargetID:   row.TargetID,
		Reason:     row.Reason,
		Note:       row.Note,
		CreatedAt:  row.CreatedAt,
	}, nil
}

// Block hides a rider's posts and comments from the caller, from the next
// read onwards. Idempotent: blocking someone already blocked is not an error,
// so the button can be fired on every tap.
func (s *Service) Block(ctx context.Context, blockerID, blockedID uuid.UUID) error {
	if blockerID == blockedID {
		return domain.E(domain.ErrInvalid, domain.ReasonBlockSelf, "you cannot block yourself")
	}
	if _, err := s.q.GetUser(ctx, blockedID); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return domain.E(domain.ErrNotFound, domain.ReasonUserNotFound, "user")
		}
		return err
	}
	return s.q.BlockUser(ctx, sqlcdb.BlockUserParams{BlockerID: blockerID, BlockedID: blockedID})
}

// Unblock is idempotent too: lifting a block that was never there is a no-op
// rather than a 404, so a settings screen can fire without first re-reading.
func (s *Service) Unblock(ctx context.Context, blockerID, blockedID uuid.UUID) error {
	if blockerID == blockedID {
		return domain.E(domain.ErrInvalid, domain.ReasonBlockSelf, "you cannot block yourself")
	}
	return s.q.UnblockUser(ctx, sqlcdb.UnblockUserParams{BlockerID: blockerID, BlockedID: blockedID})
}

// Blocks is the caller's own list, newest first. It is the only way back: a
// blocked rider is hidden from the feed, so the block cannot be undone from
// the content that prompted it.
func (s *Service) Blocks(ctx context.Context, blockerID uuid.UUID) ([]Block, error) {
	rows, err := s.q.ListUserBlocks(ctx, blockerID)
	if err != nil {
		return nil, err
	}
	out := make([]Block, 0, len(rows))
	for _, row := range rows {
		out = append(out, Block{
			UserID:      row.BlockedID,
			Username:    row.Username,
			DisplayName: row.DisplayName,
			AvatarURL:   row.AvatarUrl,
			CreatedAt:   row.CreatedAt,
		})
	}
	return out, nil
}

// target resolves what is being reported to the club that owns it and the
// rider who wrote it. The reports table cannot have a foreign key on a
// polymorphic id, so this is where "that does not exist" is decided.
//
// Content already removed reads as not found, the same as it does everywhere
// else in the club service: a post nobody can see is not a post a rider is
// looking at when they reach for the report button.
func (s *Service) target(ctx context.Context, kind string, id uuid.UUID) (clubID uuid.UUID, authorID *uuid.UUID, err error) {
	switch kind {
	case domain.ReportTargetPost:
		post, err := s.q.GetClubPost(ctx, id)
		if errors.Is(err, pgx.ErrNoRows) {
			return uuid.Nil, nil, errPostNotFound
		}
		if err != nil {
			return uuid.Nil, nil, err
		}
		if post.DeletedAt != nil {
			return uuid.Nil, nil, errPostNotFound
		}
		return post.ClubID, post.UserID, nil

	case domain.ReportTargetComment:
		comment, err := s.q.GetClubPostComment(ctx, id)
		if errors.Is(err, pgx.ErrNoRows) {
			return uuid.Nil, nil, errCommentNotFound
		}
		if err != nil {
			return uuid.Nil, nil, err
		}
		if comment.DeletedAt != nil {
			return uuid.Nil, nil, errCommentNotFound
		}
		// A comment carries no club of its own; the post it hangs off does.
		post, err := s.q.GetClubPost(ctx, comment.PostID)
		if errors.Is(err, pgx.ErrNoRows) {
			return uuid.Nil, nil, errCommentNotFound
		}
		if err != nil {
			return uuid.Nil, nil, err
		}
		author := comment.UserID
		return post.ClubID, &author, nil
	}
	return uuid.Nil, nil, domain.E(domain.ErrInvalid, domain.ReasonReportTarget, "target_kind")
}

// requireMember is the same gate the club service applies to reading a feed,
// repeated here rather than imported: moderation must not depend on the
// package whose content it polices.
func (s *Service) requireMember(ctx context.Context, clubID, userID uuid.UUID) error {
	m, err := s.q.GetClubMember(ctx, sqlcdb.GetClubMemberParams{ClubID: clubID, UserID: userID})
	if errors.Is(err, pgx.ErrNoRows) {
		return errNotMember
	}
	if err != nil {
		return err
	}
	if m.Status == domain.ClubMemberBanned {
		return domain.E(domain.ErrForbidden, domain.ReasonBanned, "banned from club")
	}
	if m.Status != domain.ClubMemberJoined {
		return errNotMember
	}
	return nil
}

var (
	errPostNotFound    = domain.E(domain.ErrNotFound, domain.ReasonPostNotFound, "post")
	errCommentNotFound = domain.E(domain.ErrNotFound, domain.ReasonCommentNotFound, "comment")
	errNotMember       = domain.E(domain.ErrForbidden, domain.ReasonNotClubMember, "not a club member")
)
