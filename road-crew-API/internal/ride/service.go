package ride

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/road-crew/api/internal/db"
	"github.com/road-crew/api/internal/db/sqlcdb"
	"github.com/road-crew/api/internal/domain"
	"github.com/road-crew/api/internal/livekitx"
	"github.com/road-crew/api/internal/user"
)

// VoiceRooms is the LiveKit surface the ride lifecycle needs.
type VoiceRooms interface {
	EnsureRoom(ctx context.Context, rideID uuid.UUID) error
	DeleteRoom(ctx context.Context, rideID uuid.UUID) error
	RemoveParticipant(ctx context.Context, rideID, userID uuid.UUID) error
	CreateToken(rideID, userID uuid.UUID, displayName string) (livekitx.Token, error)
}

type Service struct {
	pool    *pgxpool.Pool
	q       *sqlcdb.Queries
	users   *user.Service
	lk      VoiceRooms
	joinURL string
	log     *slog.Logger
}

func New(pool *pgxpool.Pool, users *user.Service, lk VoiceRooms, joinBaseURL string, log *slog.Logger) *Service {
	if log == nil {
		log = slog.Default()
	}
	return &Service{
		pool:    pool,
		q:       sqlcdb.New(pool),
		users:   users,
		lk:      lk,
		joinURL: joinBaseURL,
		log:     log,
	}
}

type CreateInput struct {
	Title      string
	Visibility string
	StartsAt   *time.Time
	EndsAt     *time.Time
}

// UpdateInput uses Optional for nullable columns so an explicit null clears them.
type UpdateInput struct {
	Title      *string
	Visibility *string
	StartsAt   domain.Optional[time.Time]
	EndsAt     domain.Optional[time.Time]
	LeaderID   *uuid.UUID
}

type JoinInput struct {
	Code        string
	InviteToken string
}

type Detail struct {
	Ride    sqlcdb.Ride
	Members []sqlcdb.ListRideMembersRow
}

type Invite struct {
	Code        string
	InviteToken string
	Link        string
}

type Preview struct {
	ID          uuid.UUID
	Code        string
	Title       string
	Visibility  string
	Status      string
	MemberCount int
}

func (s *Service) Create(ctx context.Context, ownerID uuid.UUID, in CreateInput) (Detail, error) {
	if _, err := s.users.Get(ctx, ownerID); err != nil {
		return Detail{}, err
	}

	title := strings.TrimSpace(in.Title)
	if title == "" {
		return Detail{}, errTitleRequired
	}
	vis := in.Visibility
	if vis == "" {
		vis = domain.VisibilityPrivate
	}
	if err := validateVisibility(vis); err != nil {
		return Detail{}, err
	}
	if err := validateWindow(in.StartsAt, in.EndsAt); err != nil {
		return Detail{}, err
	}

	for i := 0; i < 8; i++ {
		code, err := RandomCode()
		if err != nil {
			return Detail{}, err
		}
		token, err := RandomInviteToken()
		if err != nil {
			return Detail{}, err
		}

		var rideID uuid.UUID
		err = s.inTx(ctx, func(q *sqlcdb.Queries) error {
			ride, err := q.CreateRide(ctx, sqlcdb.CreateRideParams{
				ID:          uuid.New(),
				Code:        code,
				OwnerID:     ownerID,
				Title:       title,
				Visibility:  vis,
				StartsAt:    in.StartsAt,
				EndsAt:      in.EndsAt,
				InviteToken: token,
			})
			if err != nil {
				return err
			}
			rideID = ride.ID
			_, err = q.AddRideMember(ctx, sqlcdb.AddRideMemberParams{
				RideID: ride.ID,
				UserID: ownerID,
				Role:   domain.RoleOwner,
			})
			return err
		})
		if db.IsUniqueViolation(err, "") {
			continue // code or invite token collision; roll again
		}
		if err != nil {
			return Detail{}, err
		}
		return s.Get(ctx, ownerID, rideID)
	}
	return Detail{}, domain.E(domain.ErrConflict, domain.ReasonCodeExhausted, "could not allocate ride code")
}

func (s *Service) Get(ctx context.Context, userID, rideID uuid.UUID) (Detail, error) {
	ride, err := s.getRide(ctx, s.q, rideID)
	if err != nil {
		return Detail{}, err
	}
	if err := s.requireJoined(ctx, s.q, rideID, userID); err != nil {
		return Detail{}, err
	}
	members, err := s.q.ListRideMembers(ctx, rideID)
	if err != nil {
		return Detail{}, err
	}
	return Detail{Ride: ride, Members: members}, nil
}

func (s *Service) List(ctx context.Context, userID uuid.UUID, status *string) ([]sqlcdb.Ride, error) {
	var st *string
	if status != nil && *status != "" {
		if err := validateStatus(*status); err != nil {
			return nil, err
		}
		st = status
	}
	return s.q.ListRidesForUser(ctx, sqlcdb.ListRidesForUserParams{
		UserID: userID,
		Status: st,
	})
}

func (s *Service) Update(ctx context.Context, userID, rideID uuid.UUID, in UpdateInput) (Detail, error) {
	params := sqlcdb.UpdateRideParams{ID: rideID}
	if in.Title != nil {
		t := strings.TrimSpace(*in.Title)
		if t == "" {
			return Detail{}, errTitleRequired
		}
		params.Title = &t
	}
	if in.Visibility != nil {
		if err := validateVisibility(*in.Visibility); err != nil {
			return Detail{}, err
		}
		params.Visibility = in.Visibility
	}
	params.SetStartsAt = in.StartsAt.Set
	params.StartsAt = in.StartsAt.Value
	params.SetEndsAt = in.EndsAt.Set
	params.EndsAt = in.EndsAt.Value

	err := s.inTx(ctx, func(q *sqlcdb.Queries) error {
		ride, err := q.GetRideForUpdate(ctx, rideID)
		if errors.Is(err, pgx.ErrNoRows) {
			return errRideNotFound
		}
		if err != nil {
			return err
		}
		if ride.OwnerID != userID {
			return errOwnerOnly
		}
		if ride.Status == domain.StatusEnded || ride.Status == domain.StatusCancelled {
			return domain.E(domain.ErrConflict, domain.ReasonRideNotEditable, "ride is not editable")
		}

		startsAt, endsAt := ride.StartsAt, ride.EndsAt
		if in.StartsAt.Set {
			startsAt = in.StartsAt.Value
		}
		if in.EndsAt.Set {
			endsAt = in.EndsAt.Value
		}
		if err := validateWindow(startsAt, endsAt); err != nil {
			return err
		}

		// Validate the leader before writing anything so a bad leader_id
		// does not leave a half-applied update behind.
		var leader *sqlcdb.RideMember
		if in.LeaderID != nil {
			m, err := q.GetRideMember(ctx, sqlcdb.GetRideMemberParams{RideID: rideID, UserID: *in.LeaderID})
			if errors.Is(err, pgx.ErrNoRows) || (err == nil && m.Status != domain.MemberJoined) {
				return domain.E(domain.ErrInvalid, domain.ReasonInvalidField, "leader must be a joined member")
			}
			if err != nil {
				return err
			}
			leader = &m
		}

		if _, err := q.UpdateRide(ctx, params); err != nil {
			return err
		}
		if leader == nil {
			return nil
		}
		if err := q.ClearLeaderRole(ctx, rideID); err != nil {
			return err
		}
		if leader.Role == domain.RoleOwner {
			return nil // the owner leads; their role stays owner
		}
		_, err = q.SetMemberRole(ctx, sqlcdb.SetMemberRoleParams{
			RideID: rideID,
			UserID: leader.UserID,
			Role:   domain.RoleLeader,
		})
		return err
	})
	if err != nil {
		return Detail{}, err
	}
	return s.Get(ctx, userID, rideID)
}

// Join adds or re-admits a rider. The ride row is locked for the duration so
// concurrent joins cannot push the ride past MaxRideMembers.
func (s *Service) Join(ctx context.Context, userID, rideID uuid.UUID, in JoinInput) (Detail, error) {
	if _, err := s.users.Get(ctx, userID); err != nil {
		return Detail{}, err
	}

	err := s.inTx(ctx, func(q *sqlcdb.Queries) error {
		ride, err := q.GetRideForUpdate(ctx, rideID)
		if errors.Is(err, pgx.ErrNoRows) {
			return errRideNotFound
		}
		if err != nil {
			return err
		}
		if ride.Status == domain.StatusEnded || ride.Status == domain.StatusCancelled {
			return domain.E(domain.ErrConflict, domain.ReasonRideClosed, "ride is closed")
		}

		existing, err := q.GetRideMember(ctx, sqlcdb.GetRideMemberParams{RideID: rideID, UserID: userID})
		found := err == nil
		if err != nil && !errors.Is(err, pgx.ErrNoRows) {
			return err
		}
		if found && existing.Status == domain.MemberJoined {
			return nil // idempotent
		}
		if found && existing.Status == domain.MemberKicked {
			return domain.E(domain.ErrForbidden, domain.ReasonKicked, "kicked from ride")
		}

		if ride.Visibility == domain.VisibilityPrivate {
			codeOK := in.Code != "" && strings.EqualFold(in.Code, ride.Code)
			tokenOK := in.InviteToken != "" && in.InviteToken == ride.InviteToken
			if !codeOK && !tokenOK {
				return domain.E(domain.ErrForbidden, domain.ReasonInviteRequired, "invite required")
			}
		}

		// Capacity applies to rejoining riders too: a seat freed by leaving
		// may have been taken in the meantime.
		count, err := q.CountJoinedMembers(ctx, rideID)
		if err != nil {
			return err
		}
		if int(count) >= domain.MaxRideMembers {
			return domain.E(domain.ErrConflict, domain.ReasonRideFull, "ride is full")
		}

		if found {
			_, err = q.RejoinRideMember(ctx, sqlcdb.RejoinRideMemberParams{
				RideID: rideID,
				UserID: userID,
				Role:   domain.RoleRider,
			})
			return err
		}
		_, err = q.AddRideMember(ctx, sqlcdb.AddRideMemberParams{
			RideID: rideID,
			UserID: userID,
			Role:   domain.RoleRider,
		})
		return err
	})
	if err != nil {
		return Detail{}, err
	}
	return s.Get(ctx, userID, rideID)
}

func (s *Service) Leave(ctx context.Context, userID, rideID uuid.UUID) error {
	ride, err := s.getRide(ctx, s.q, rideID)
	if err != nil {
		return err
	}
	if ride.OwnerID == userID {
		return domain.E(domain.ErrConflict, domain.ReasonOwnerCannotLeave, "owner cannot leave")
	}
	_, err = s.q.LeaveRideMember(ctx, sqlcdb.LeaveRideMemberParams{RideID: rideID, UserID: userID})
	if errors.Is(err, pgx.ErrNoRows) {
		return domain.E(domain.ErrNotFound, domain.ReasonMembershipNotFound, "membership")
	}
	if err != nil {
		return err
	}
	if ride.Status == domain.StatusLive {
		// Best-effort: membership is already gone, which blocks new tokens.
		if err := s.lk.RemoveParticipant(ctx, rideID, userID); err != nil {
			s.log.WarnContext(ctx, "livekit remove participant", "ride_id", rideID, "user_id", userID, "err", err)
		}
	}
	return nil
}

func (s *Service) Start(ctx context.Context, userID, rideID uuid.UUID) (Detail, error) {
	ride, err := s.requireOwner(ctx, rideID, userID)
	if err != nil {
		return Detail{}, err
	}
	if ride.Status != domain.StatusDraft {
		return Detail{}, errCannotStart
	}
	if err := s.lk.EnsureRoom(ctx, rideID); err != nil {
		return Detail{}, err
	}
	_, err = s.q.StartRide(ctx, rideID)
	if errors.Is(err, pgx.ErrNoRows) {
		// Lost a race with another start/cancel. The room closes on its own empty timeout.
		return Detail{}, errCannotStart
	}
	if err != nil {
		return Detail{}, err
	}
	return s.Get(ctx, userID, rideID)
}

func (s *Service) End(ctx context.Context, userID, rideID uuid.UUID) (Detail, error) {
	if _, err := s.requireOwner(ctx, rideID, userID); err != nil {
		return Detail{}, err
	}
	_, err := s.q.EndRide(ctx, rideID)
	if errors.Is(err, pgx.ErrNoRows) {
		return Detail{}, domain.E(domain.ErrConflict, domain.ReasonRideCannotEnd, "ride cannot be ended")
	}
	if err != nil {
		return Detail{}, err
	}
	s.closeRoom(ctx, rideID)
	return s.Get(ctx, userID, rideID)
}

// Cancel abandons a ride that never went live.
func (s *Service) Cancel(ctx context.Context, userID, rideID uuid.UUID) (Detail, error) {
	if _, err := s.requireOwner(ctx, rideID, userID); err != nil {
		return Detail{}, err
	}
	_, err := s.q.CancelRide(ctx, rideID)
	if errors.Is(err, pgx.ErrNoRows) {
		return Detail{}, domain.E(domain.ErrConflict, domain.ReasonRideCannotCancel, "ride cannot be cancelled")
	}
	if err != nil {
		return Detail{}, err
	}
	s.closeRoom(ctx, rideID)
	return s.Get(ctx, userID, rideID)
}

func (s *Service) Invite(ctx context.Context, userID, rideID uuid.UUID) (Invite, error) {
	ride, err := s.getRide(ctx, s.q, rideID)
	if err != nil {
		return Invite{}, err
	}
	if err := s.requireJoined(ctx, s.q, rideID, userID); err != nil {
		return Invite{}, err
	}
	return Invite{
		Code:        ride.Code,
		InviteToken: ride.InviteToken,
		Link:        s.joinURL + "/join/" + ride.Code,
	}, nil
}

func (s *Service) PreviewByCode(ctx context.Context, code string) (Preview, error) {
	code = strings.ToUpper(strings.TrimSpace(code))
	ride, err := s.q.GetRideByCode(ctx, code)
	if errors.Is(err, pgx.ErrNoRows) {
		return Preview{}, errRideNotFound
	}
	if err != nil {
		return Preview{}, err
	}
	count, err := s.q.CountJoinedMembers(ctx, ride.ID)
	if err != nil {
		return Preview{}, err
	}
	return Preview{
		ID:          ride.ID,
		Code:        ride.Code,
		Title:       ride.Title,
		Visibility:  ride.Visibility,
		Status:      ride.Status,
		MemberCount: int(count),
	}, nil
}

func (s *Service) VoiceToken(ctx context.Context, userID, rideID uuid.UUID) (livekitx.Token, error) {
	ride, err := s.getRide(ctx, s.q, rideID)
	if err != nil {
		return livekitx.Token{}, err
	}
	if ride.Status != domain.StatusLive {
		return livekitx.Token{}, domain.E(domain.ErrConflict, domain.ReasonRideNotLive, "ride is not live")
	}
	if err := s.requireJoined(ctx, s.q, rideID, userID); err != nil {
		return livekitx.Token{}, err
	}
	u, err := s.users.Get(ctx, userID)
	if err != nil {
		return livekitx.Token{}, err
	}
	// LiveKit runs without auto_create, and an idle room may have timed out;
	// make sure the room exists before handing out a token for it.
	if err := s.lk.EnsureRoom(ctx, rideID); err != nil {
		return livekitx.Token{}, err
	}
	name := u.DisplayName
	if name == "" {
		name = u.Username
	}
	return s.lk.CreateToken(rideID, userID, name)
}

func (s *Service) closeRoom(ctx context.Context, rideID uuid.UUID) {
	// The ride is already closed in the database, so a failed teardown must
	// not fail the request. Without auto_create nobody can reopen the room.
	if err := s.lk.DeleteRoom(ctx, rideID); err != nil {
		s.log.WarnContext(ctx, "livekit delete room", "ride_id", rideID, "err", err)
	}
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

func (s *Service) getRide(ctx context.Context, q *sqlcdb.Queries, id uuid.UUID) (sqlcdb.Ride, error) {
	ride, err := q.GetRideByID(ctx, id)
	if errors.Is(err, pgx.ErrNoRows) {
		return sqlcdb.Ride{}, errRideNotFound
	}
	return ride, err
}

func (s *Service) requireOwner(ctx context.Context, rideID, userID uuid.UUID) (sqlcdb.Ride, error) {
	ride, err := s.getRide(ctx, s.q, rideID)
	if err != nil {
		return sqlcdb.Ride{}, err
	}
	if ride.OwnerID != userID {
		return sqlcdb.Ride{}, errOwnerOnly
	}
	return ride, nil
}

func (s *Service) requireJoined(ctx context.Context, q *sqlcdb.Queries, rideID, userID uuid.UUID) error {
	m, err := q.GetRideMember(ctx, sqlcdb.GetRideMemberParams{RideID: rideID, UserID: userID})
	if errors.Is(err, pgx.ErrNoRows) || (err == nil && m.Status != domain.MemberJoined) {
		return domain.E(domain.ErrForbidden, domain.ReasonNotMember, "not a ride member")
	}
	return err
}

var (
	errRideNotFound  = domain.E(domain.ErrNotFound, domain.ReasonRideNotFound, "ride")
	errOwnerOnly     = domain.E(domain.ErrForbidden, domain.ReasonOwnerOnly, "owner only")
	errCannotStart   = domain.E(domain.ErrConflict, domain.ReasonRideCannotStart, "ride cannot be started")
	errTitleRequired = domain.E(domain.ErrInvalid, domain.ReasonInvalidField, "title required")
)

func validateVisibility(v string) error {
	if v != domain.VisibilityPublic && v != domain.VisibilityPrivate {
		return domain.E(domain.ErrInvalid, domain.ReasonInvalidField, "visibility")
	}
	return nil
}

func validateWindow(startsAt, endsAt *time.Time) error {
	if startsAt != nil && endsAt != nil && endsAt.Before(*startsAt) {
		return domain.E(domain.ErrInvalid, domain.ReasonInvalidField, "ends_at must not be before starts_at")
	}
	return nil
}

func validateStatus(v string) error {
	switch v {
	case domain.StatusDraft, domain.StatusLive, domain.StatusEnded, domain.StatusCancelled:
		return nil
	default:
		return domain.E(domain.ErrInvalid, domain.ReasonInvalidField, fmt.Sprintf("status %q", v))
	}
}
