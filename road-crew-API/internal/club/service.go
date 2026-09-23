// Package club is the persistent group a ride never was: the same people week
// after week, with a feed to organise in between rides.
//
// Authorisation is one rule everywhere: you must be a joined member, and
// anything that changes the club needs a rank at or above moderator.
package club

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/road-crew/api/internal/bus"
	"github.com/road-crew/api/internal/db"
	"github.com/road-crew/api/internal/db/sqlcdb"
	"github.com/road-crew/api/internal/domain"
	"github.com/road-crew/api/internal/push"
	"github.com/road-crew/api/internal/ride"
	"github.com/road-crew/api/internal/user"
)

// Rides is the ride lifecycle a club needs to schedule one.
type Rides interface {
	Create(ctx context.Context, ownerID uuid.UUID, in ride.CreateInput) (ride.Detail, error)
}

type Deps struct {
	Pool        *pgxpool.Pool
	Users       *user.Service
	Rides       Rides
	Bus         *bus.Bus
	Push        *push.Service
	JoinBaseURL string
	Log         *slog.Logger
}

type Service struct {
	pool    *pgxpool.Pool
	q       *sqlcdb.Queries
	users   *user.Service
	rides   Rides
	bus     *bus.Bus
	push    *push.Service
	joinURL string
	log     *slog.Logger
}

func New(d Deps) *Service {
	if d.Log == nil {
		d.Log = slog.Default()
	}
	return &Service{
		pool:    d.Pool,
		q:       sqlcdb.New(d.Pool),
		users:   d.Users,
		rides:   d.Rides,
		bus:     d.Bus,
		push:    d.Push,
		joinURL: d.JoinBaseURL,
		log:     d.Log,
	}
}

type CreateInput struct {
	Name        string
	Description string
	Visibility  string
}

type UpdateInput struct {
	Name        *string
	Description *string
	Visibility  *string
	AvatarURL   domain.Optional[string]
}

type JoinInput struct {
	Code        string
	InviteToken string
}

type Detail struct {
	Club        sqlcdb.Club
	Role        string
	MemberCount int
	Channels    []sqlcdb.ClubChannel
	// False when no owner is on Pro. The club is then read-only: it can still
	// be read and administered, but not used.
	Active bool
}

type Summary struct {
	Club sqlcdb.Club
	Role string
}

type Preview struct {
	ID          uuid.UUID
	Code        string
	Name        string
	Description string
	Visibility  string
	MemberCount int
}

type Invite struct {
	Code        string
	InviteToken string
	Link        string
}

// Create opens a club with the two channels every group turns out to need:
// one anyone can post in, one only the people running it can.
//
// Creating is the only thing a plan gates. Joining, posting and riding stay
// free: a club nobody may join is worth nothing to the owner who paid for it,
// and a paywall that reaches into a running group would be felt by the people
// who did not buy it.
func (s *Service) Create(ctx context.Context, userID uuid.UUID, in CreateInput) (Detail, error) {
	creator, err := s.users.Get(ctx, userID)
	if err != nil {
		return Detail{}, err
	}
	if !domain.IsPro(creator.Plan, creator.PlanExpiresAt, creator.ProGrantUntil) {
		return Detail{}, domain.E(domain.ErrForbidden, domain.ReasonProRequired,
			"keeping a club is a Pro feature")
	}
	name := strings.TrimSpace(in.Name)
	if name == "" {
		return Detail{}, domain.E(domain.ErrInvalid, domain.ReasonInvalidField, "name required")
	}
	visibility := in.Visibility
	if visibility == "" {
		visibility = domain.VisibilityPrivate
	}
	if err := validateVisibility(visibility); err != nil {
		return Detail{}, err
	}

	for i := 0; i < 8; i++ {
		code, err := ride.RandomCode()
		if err != nil {
			return Detail{}, err
		}
		token, err := ride.RandomInviteToken()
		if err != nil {
			return Detail{}, err
		}

		var clubID uuid.UUID
		err = s.inTx(ctx, func(q *sqlcdb.Queries) error {
			created, err := q.CreateClub(ctx, sqlcdb.CreateClubParams{
				ID:          uuid.New(),
				Code:        code,
				Name:        name,
				Description: strings.TrimSpace(in.Description),
				Visibility:  visibility,
				InviteToken: token,
				CreatedBy:   userID,
			})
			if err != nil {
				return err
			}
			clubID = created.ID
			if _, err := q.AddClubMember(ctx, sqlcdb.AddClubMemberParams{
				ClubID: created.ID,
				UserID: userID,
				Role:   domain.ClubOwner,
			}); err != nil {
				return err
			}
			for position, channel := range defaultChannels {
				if _, err := q.CreateClubChannel(ctx, sqlcdb.CreateClubChannelParams{
					ClubID:     created.ID,
					Name:       channel.name,
					PostPolicy: channel.policy,
					Position:   int32(position),
				}); err != nil {
					return err
				}
			}
			return nil
		})
		if db.IsUniqueViolation(err, "") {
			continue // code or invite token collision; roll again
		}
		if err != nil {
			return Detail{}, err
		}
		return s.Get(ctx, userID, clubID)
	}
	return Detail{}, domain.E(domain.ErrConflict, domain.ReasonCodeExhausted, "could not allocate club code")
}

var defaultChannels = []struct{ name, policy string }{
	{"duyurular", domain.PostModerators},
	{"genel", domain.PostEveryone},
}

func (s *Service) Get(ctx context.Context, userID, clubID uuid.UUID) (Detail, error) {
	club, err := s.getClub(ctx, s.q, clubID)
	if err != nil {
		return Detail{}, err
	}
	member, err := s.membership(ctx, s.q, clubID, userID)
	if err != nil {
		return Detail{}, err
	}
	count, err := s.q.CountClubMembers(ctx, clubID)
	if err != nil {
		return Detail{}, err
	}
	channels, err := s.q.ListClubChannels(ctx, clubID)
	if err != nil {
		return Detail{}, err
	}
	active, err := s.q.ClubHasEntitledOwner(ctx, clubID)
	if err != nil {
		return Detail{}, err
	}
	return Detail{
		Club:        club,
		Role:        member.Role,
		MemberCount: int(count),
		Channels:    channels,
		Active:      active,
	}, nil
}

// requireActive gates everything that *uses* a club. Administration -- roles,
// removals, deleting a post, leaving, deleting the club -- stays open however
// the plan stands, because promoting a member who has Pro is how a group gets
// itself out of this.
func (s *Service) requireActive(ctx context.Context, clubID uuid.UUID) error {
	active, err := s.q.ClubHasEntitledOwner(ctx, clubID)
	if err != nil {
		return err
	}
	if !active {
		return domain.E(domain.ErrForbidden, domain.ReasonClubPaused,
			"this club is paused until one of its owners is on Pro")
	}
	return nil
}

func (s *Service) List(ctx context.Context, userID uuid.UUID) ([]Summary, error) {
	rows, err := s.q.ListClubsForUser(ctx, userID)
	if err != nil {
		return nil, err
	}
	out := make([]Summary, 0, len(rows))
	for _, row := range rows {
		out = append(out, Summary{Club: row.Club, Role: row.Role})
	}
	return out, nil
}

func (s *Service) Update(ctx context.Context, userID, clubID uuid.UUID, in UpdateInput) (Detail, error) {
	if _, err := s.requireRank(ctx, clubID, userID, domain.ClubOwner); err != nil {
		return Detail{}, err
	}
	params := sqlcdb.UpdateClubParams{ID: clubID}
	if in.Name != nil {
		name := strings.TrimSpace(*in.Name)
		if name == "" {
			return Detail{}, domain.E(domain.ErrInvalid, domain.ReasonInvalidField, "name required")
		}
		params.Name = &name
	}
	if in.Description != nil {
		description := strings.TrimSpace(*in.Description)
		params.Description = &description
	}
	if in.Visibility != nil {
		if err := validateVisibility(*in.Visibility); err != nil {
			return Detail{}, err
		}
		params.Visibility = in.Visibility
	}
	params.SetAvatar = in.AvatarURL.Set
	params.AvatarUrl = in.AvatarURL.Value

	if _, err := s.q.UpdateClub(ctx, params); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return Detail{}, errClubNotFound
		}
		return Detail{}, err
	}
	s.broadcast(ctx, clubID, "club", map[string]any{"id": clubID})
	return s.Get(ctx, userID, clubID)
}

// Delete removes the club and everything hanging off it. Rides survive with
// club_id cleared: a ride that happened, happened.
func (s *Service) Delete(ctx context.Context, userID, clubID uuid.UUID) error {
	if _, err := s.requireRank(ctx, clubID, userID, domain.ClubOwner); err != nil {
		return err
	}
	if err := s.q.DeleteClub(ctx, clubID); err != nil {
		return err
	}
	s.broadcast(ctx, clubID, "club_deleted", map[string]any{"id": clubID})
	return nil
}

func (s *Service) PreviewByCode(ctx context.Context, code string) (Preview, error) {
	club, err := s.q.GetClubByCode(ctx, strings.ToUpper(strings.TrimSpace(code)))
	if errors.Is(err, pgx.ErrNoRows) {
		return Preview{}, errClubNotFound
	}
	if err != nil {
		return Preview{}, err
	}
	count, err := s.q.CountClubMembers(ctx, club.ID)
	if err != nil {
		return Preview{}, err
	}
	return Preview{
		ID:          club.ID,
		Code:        club.Code,
		Name:        club.Name,
		Description: club.Description,
		Visibility:  club.Visibility,
		MemberCount: int(count),
	}, nil
}

func (s *Service) Invite(ctx context.Context, userID, clubID uuid.UUID) (Invite, error) {
	club, err := s.getClub(ctx, s.q, clubID)
	if err != nil {
		return Invite{}, err
	}
	if _, err := s.membership(ctx, s.q, clubID, userID); err != nil {
		return Invite{}, err
	}
	return s.invite(club), nil
}

func (s *Service) RotateInvite(ctx context.Context, userID, clubID uuid.UUID) (Invite, error) {
	if _, err := s.requireRank(ctx, clubID, userID, domain.ClubModerator); err != nil {
		return Invite{}, err
	}
	for i := 0; i < 8; i++ {
		code, err := ride.RandomCode()
		if err != nil {
			return Invite{}, err
		}
		token, err := ride.RandomInviteToken()
		if err != nil {
			return Invite{}, err
		}
		updated, err := s.q.RotateClubInvite(ctx, sqlcdb.RotateClubInviteParams{
			ID:          clubID,
			Code:        code,
			InviteToken: token,
		})
		if db.IsUniqueViolation(err, "") {
			continue
		}
		if err != nil {
			return Invite{}, err
		}
		return s.invite(updated), nil
	}
	return Invite{}, domain.E(domain.ErrConflict, domain.ReasonCodeExhausted, "could not allocate club code")
}

func (s *Service) invite(club sqlcdb.Club) Invite {
	return Invite{
		Code:        club.Code,
		InviteToken: club.InviteToken,
		Link:        s.joinURL + "/club/" + club.Code,
	}
}

// Join admits a rider. The club row is locked for the duration so concurrent
// joins cannot push it past MaxClubMembers.
func (s *Service) Join(ctx context.Context, userID, clubID uuid.UUID, in JoinInput) (Detail, error) {
	if _, err := s.users.Get(ctx, userID); err != nil {
		return Detail{}, err
	}
	err := s.inTx(ctx, func(q *sqlcdb.Queries) error {
		club, err := q.GetClubForUpdate(ctx, clubID)
		if errors.Is(err, pgx.ErrNoRows) {
			return errClubNotFound
		}
		if err != nil {
			return err
		}

		existing, err := q.GetClubMember(ctx, sqlcdb.GetClubMemberParams{ClubID: clubID, UserID: userID})
		found := err == nil
		if err != nil && !errors.Is(err, pgx.ErrNoRows) {
			return err
		}
		if found && existing.Status == domain.ClubMemberJoined {
			return nil // idempotent
		}
		if found && existing.Status == domain.ClubMemberBanned {
			return domain.E(domain.ErrForbidden, domain.ReasonBanned, "banned from club")
		}

		active, err := q.ClubHasEntitledOwner(ctx, clubID)
		if err != nil {
			return err
		}
		if !active {
			return domain.E(domain.ErrForbidden, domain.ReasonClubPaused,
				"this club is paused until one of its owners is on Pro")
		}

		if club.Visibility == domain.VisibilityPrivate {
			codeOK := in.Code != "" && strings.EqualFold(in.Code, club.Code)
			tokenOK := in.InviteToken != "" && in.InviteToken == club.InviteToken
			if !codeOK && !tokenOK {
				return domain.E(domain.ErrForbidden, domain.ReasonInviteRequired, "invite required")
			}
		}

		count, err := q.CountClubMembers(ctx, clubID)
		if err != nil {
			return err
		}
		if int(count) >= domain.MaxClubMembers {
			return domain.E(domain.ErrConflict, domain.ReasonClubFull, "club is full")
		}

		if found {
			_, err = q.RejoinClubMember(ctx, sqlcdb.RejoinClubMemberParams{ClubID: clubID, UserID: userID})
			if err != nil {
				return err
			}
			// A rejoin still calls this, and this still pays nothing: the
			// ledger key is the rider, so the club was already paid the first
			// time. Calling it anyway rather than branching means there is
			// one place the rule lives, and it is the unique index.
			s.creditJoin(ctx, q, clubID, userID)
			return nil
		}
		if _, err := q.AddClubMember(ctx, sqlcdb.AddClubMemberParams{
			ClubID: clubID,
			UserID: userID,
			Role:   domain.ClubMember,
		}); err != nil {
			return err
		}
		// The affiliate credit, inside the join's own transaction: a join
		// that rolls back takes its credit with it. It never fails the join
		// -- see the package comment on credits.go.
		s.creditJoin(ctx, q, clubID, userID)
		return nil
	})
	if err != nil {
		return Detail{}, err
	}
	s.broadcast(ctx, clubID, "member", map[string]any{"user_id": userID, "action": "joined"})
	return s.Get(ctx, userID, clubID)
}

// Leave is refused to the last owner: a club with nobody able to run it is a
// club nobody can fix.
func (s *Service) Leave(ctx context.Context, userID, clubID uuid.UUID) error {
	err := s.inTx(ctx, func(q *sqlcdb.Queries) error {
		if _, err := q.GetClubForUpdate(ctx, clubID); err != nil {
			if errors.Is(err, pgx.ErrNoRows) {
				return errClubNotFound
			}
			return err
		}
		member, err := s.membership(ctx, q, clubID, userID)
		if err != nil {
			return err
		}
		if err := s.guardLastOwner(ctx, q, clubID, member); err != nil {
			return err
		}
		_, err = q.LeaveClubMember(ctx, sqlcdb.LeaveClubMemberParams{ClubID: clubID, UserID: userID})
		return err
	})
	if err != nil {
		return err
	}
	s.broadcast(ctx, clubID, "member", map[string]any{"user_id": userID, "action": "left"})
	return nil
}

// SetRole promotes or demotes. Only an owner may hand out or take back rank,
// because a moderator who could promote themselves is an owner.
func (s *Service) SetRole(ctx context.Context, actorID, clubID, targetID uuid.UUID, role string) (Detail, error) {
	if role != domain.ClubOwner && role != domain.ClubModerator && role != domain.ClubMember {
		return Detail{}, domain.E(domain.ErrInvalid, domain.ReasonInvalidField, "role")
	}
	err := s.inTx(ctx, func(q *sqlcdb.Queries) error {
		if _, err := q.GetClubForUpdate(ctx, clubID); err != nil {
			if errors.Is(err, pgx.ErrNoRows) {
				return errClubNotFound
			}
			return err
		}
		actor, err := s.membership(ctx, q, clubID, actorID)
		if err != nil {
			return err
		}
		if domain.ClubRank(actor.Role) < domain.ClubRank(domain.ClubOwner) {
			return errOwnerRequired
		}
		target, err := s.membership(ctx, q, clubID, targetID)
		if err != nil {
			return err
		}
		if target.Role == role {
			return nil
		}
		// Demoting yourself as the only owner leaves the club unrunnable.
		if target.Role == domain.ClubOwner {
			if err := s.guardLastOwner(ctx, q, clubID, target); err != nil {
				return err
			}
		}
		_, err = q.SetClubMemberRole(ctx, sqlcdb.SetClubMemberRoleParams{
			ClubID: clubID,
			UserID: targetID,
			Role:   role,
		})
		return err
	})
	if err != nil {
		return Detail{}, err
	}
	s.broadcast(ctx, clubID, "member", map[string]any{"user_id": targetID, "action": "role", "role": role})
	return s.Get(ctx, actorID, clubID)
}

// Ban removes a member for good; unlike leaving, they cannot rejoin.
func (s *Service) Ban(ctx context.Context, actorID, clubID, targetID uuid.UUID) (Detail, error) {
	if actorID == targetID {
		return Detail{}, domain.E(domain.ErrConflict, domain.ReasonInvalidField, "cannot ban yourself")
	}
	err := s.inTx(ctx, func(q *sqlcdb.Queries) error {
		if _, err := q.GetClubForUpdate(ctx, clubID); err != nil {
			if errors.Is(err, pgx.ErrNoRows) {
				return errClubNotFound
			}
			return err
		}
		actor, err := s.membership(ctx, q, clubID, actorID)
		if err != nil {
			return err
		}
		if domain.ClubRank(actor.Role) < domain.ClubRank(domain.ClubModerator) {
			return errModeratorRequired
		}
		target, err := s.membership(ctx, q, clubID, targetID)
		if err != nil {
			return err
		}
		// Moderators cannot touch their equals or their owners.
		if domain.ClubRank(target.Role) >= domain.ClubRank(actor.Role) {
			return domain.E(domain.ErrForbidden, domain.ReasonClubRoleRequired, "cannot remove this member")
		}
		_, err = q.BanClubMember(ctx, sqlcdb.BanClubMemberParams{ClubID: clubID, UserID: targetID})
		return err
	})
	if err != nil {
		return Detail{}, err
	}
	s.broadcast(ctx, clubID, "member", map[string]any{"user_id": targetID, "action": "banned"})
	return s.Get(ctx, actorID, clubID)
}

func (s *Service) Members(ctx context.Context, userID, clubID uuid.UUID) ([]sqlcdb.ListClubMembersRow, error) {
	if _, err := s.membership(ctx, s.q, clubID, userID); err != nil {
		return nil, err
	}
	// The caller is the viewer: a member they have blocked is flagged rather
	// than dropped, so the roster still matches the member count.
	return s.q.ListClubMembers(ctx, sqlcdb.ListClubMembersParams{ClubID: clubID, Viewer: userID})
}

func (s *Service) guardLastOwner(ctx context.Context, q *sqlcdb.Queries, clubID uuid.UUID, member sqlcdb.ClubMember) error {
	if member.Role != domain.ClubOwner {
		return nil
	}
	owners, err := q.CountClubOwners(ctx, clubID)
	if err != nil {
		return err
	}
	if owners <= 1 {
		return domain.E(domain.ErrConflict, domain.ReasonLastOwner,
			"promote another owner first, or delete the club")
	}
	return nil
}

func (s *Service) inTx(ctx context.Context, fn func(q *sqlcdb.Queries) error) error {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if err := fn(s.q.WithTx(tx)); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

func (s *Service) getClub(ctx context.Context, q *sqlcdb.Queries, id uuid.UUID) (sqlcdb.Club, error) {
	club, err := q.GetClubByID(ctx, id)
	if errors.Is(err, pgx.ErrNoRows) {
		return sqlcdb.Club{}, errClubNotFound
	}
	return club, err
}

// membership is the single gate: every read and write needs a joined member.
func (s *Service) membership(ctx context.Context, q *sqlcdb.Queries, clubID, userID uuid.UUID) (sqlcdb.ClubMember, error) {
	m, err := q.GetClubMember(ctx, sqlcdb.GetClubMemberParams{ClubID: clubID, UserID: userID})
	if errors.Is(err, pgx.ErrNoRows) {
		return sqlcdb.ClubMember{}, errNotMember
	}
	if err != nil {
		return sqlcdb.ClubMember{}, err
	}
	if m.Status == domain.ClubMemberBanned {
		return sqlcdb.ClubMember{}, domain.E(domain.ErrForbidden, domain.ReasonBanned, "banned from club")
	}
	if m.Status != domain.ClubMemberJoined {
		return sqlcdb.ClubMember{}, errNotMember
	}
	return m, nil
}

func (s *Service) requireRank(ctx context.Context, clubID, userID uuid.UUID, min string) (sqlcdb.ClubMember, error) {
	m, err := s.membership(ctx, s.q, clubID, userID)
	if err != nil {
		return sqlcdb.ClubMember{}, err
	}
	if domain.ClubRank(m.Role) < domain.ClubRank(min) {
		if min == domain.ClubOwner {
			return sqlcdb.ClubMember{}, errOwnerRequired
		}
		return sqlcdb.ClubMember{}, errModeratorRequired
	}
	return m, nil
}

// broadcast pushes a club event to everyone with the club open. Best effort:
// whatever it describes is already committed, and clients resync on reconnect.
func (s *Service) broadcast(ctx context.Context, clubID uuid.UUID, kind string, payload map[string]any) {
	if s.bus == nil {
		return
	}
	if err := s.bus.Publish(ctx, bus.ClubChannel(clubID), kind, payload); err != nil {
		s.log.WarnContext(ctx, "club broadcast", "club_id", clubID, "type", kind, "err", err)
	}
}

// notify sends a push without making the caller wait on Expo.
func (s *Service) notify(ctx context.Context, clubID, actorID uuid.UUID, n push.Notification) {
	if s.push == nil {
		return
	}
	bg, cancel := context.WithTimeout(context.WithoutCancel(ctx), 20*time.Second)
	go func() {
		defer cancel()
		s.push.NotifyClub(bg, clubID, actorID, n)
	}()
}

func validateVisibility(v string) error {
	if v != domain.VisibilityPublic && v != domain.VisibilityPrivate {
		return domain.E(domain.ErrInvalid, domain.ReasonInvalidField, "visibility")
	}
	return nil
}

func decodeAttachments(raw []byte) []Attachment {
	if len(raw) == 0 {
		return nil
	}
	var out []Attachment
	if err := json.Unmarshal(raw, &out); err != nil {
		return nil
	}
	return out
}

var (
	errClubNotFound      = domain.E(domain.ErrNotFound, domain.ReasonClubNotFound, "club")
	errNotMember         = domain.E(domain.ErrForbidden, domain.ReasonNotClubMember, "not a club member")
	errOwnerRequired     = domain.E(domain.ErrForbidden, domain.ReasonClubRoleRequired, fmt.Sprintf("%s role required", domain.ClubOwner))
	errModeratorRequired = domain.E(domain.ErrForbidden, domain.ReasonClubRoleRequired, fmt.Sprintf("%s role required", domain.ClubModerator))
)
