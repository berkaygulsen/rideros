package ride

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/road-crew/api/internal/db/sqlcdb"
	"github.com/road-crew/api/internal/domain"
	"github.com/road-crew/api/internal/livekitx"
	"github.com/road-crew/api/internal/user"
)

type Service struct {
	pool   *pgxpool.Pool
	q      *sqlcdb.Queries
	users  *user.Service
	lk     *livekitx.Client
	joinURL string
}

func New(pool *pgxpool.Pool, users *user.Service, lk *livekitx.Client, joinBaseURL string) *Service {
	return &Service{
		pool:    pool,
		q:       sqlcdb.New(pool),
		users:   users,
		lk:      lk,
		joinURL: joinBaseURL,
	}
}

type CreateInput struct {
	Title      string
	Visibility string
	StartsAt   *time.Time
	EndsAt     *time.Time
}

type UpdateInput struct {
	Title      *string
	Visibility *string
	StartsAt   *time.Time
	EndsAt     *time.Time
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
		return Detail{}, fmt.Errorf("%w: title required", domain.ErrInvalid)
	}
	vis := in.Visibility
	if vis == "" {
		vis = domain.VisibilityPrivate
	}
	if vis != domain.VisibilityPublic && vis != domain.VisibilityPrivate {
		return Detail{}, fmt.Errorf("%w: visibility", domain.ErrInvalid)
	}

	var ride sqlcdb.Ride
	var err error
	for i := 0; i < 8; i++ {
		code, cerr := RandomCode()
		if cerr != nil {
			return Detail{}, cerr
		}
		token, terr := RandomInviteToken()
		if terr != nil {
			return Detail{}, terr
		}

		tx, txErr := s.pool.Begin(ctx)
		if txErr != nil {
			return Detail{}, txErr
		}
		q := s.q.WithTx(tx)

		ride, err = q.CreateRide(ctx, sqlcdb.CreateRideParams{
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
			_ = tx.Rollback(ctx)
			if isUniqueViolation(err) {
				continue
			}
			return Detail{}, err
		}

		_, err = q.AddRideMember(ctx, sqlcdb.AddRideMemberParams{
			RideID: ride.ID,
			UserID: ownerID,
			Role:   domain.RoleOwner,
		})
		if err != nil {
			_ = tx.Rollback(ctx)
			return Detail{}, err
		}
		if err = tx.Commit(ctx); err != nil {
			return Detail{}, err
		}
		return s.Get(ctx, ownerID, ride.ID)
	}
	return Detail{}, fmt.Errorf("%w: could not allocate ride code", domain.ErrConflict)
}

func (s *Service) Get(ctx context.Context, userID, rideID uuid.UUID) (Detail, error) {
	ride, err := s.getRide(ctx, rideID)
	if err != nil {
		return Detail{}, err
	}
	if err := s.requireJoined(ctx, rideID, userID); err != nil {
		return Detail{}, err
	}
	members, err := s.q.ListRideMembers(ctx, rideID)
	if err != nil {
		return Detail{}, err
	}
	return Detail{Ride: ride, Members: members}, nil
}

func (s *Service) List(ctx context.Context, userID uuid.UUID, status *string) ([]sqlcdb.Ride, error) {
	if status != nil && *status != "" {
		if err := validateStatus(*status); err != nil {
			return nil, err
		}
	}
	var st *string
	if status != nil && *status != "" {
		st = status
	}
	return s.q.ListRidesForUser(ctx, sqlcdb.ListRidesForUserParams{
		UserID: userID,
		Status: st,
	})
}

func (s *Service) Update(ctx context.Context, userID, rideID uuid.UUID, in UpdateInput) (Detail, error) {
	ride, err := s.requireOwner(ctx, rideID, userID)
	if err != nil {
		return Detail{}, err
	}
	if ride.Status == domain.StatusEnded || ride.Status == domain.StatusCancelled {
		return Detail{}, fmt.Errorf("%w: ride is not editable", domain.ErrConflict)
	}

	params := sqlcdb.UpdateRideParams{ID: rideID}
	if in.Title != nil {
		t := strings.TrimSpace(*in.Title)
		if t == "" {
			return Detail{}, fmt.Errorf("%w: title required", domain.ErrInvalid)
		}
		params.Title = &t
	}
	if in.Visibility != nil {
		if *in.Visibility != domain.VisibilityPublic && *in.Visibility != domain.VisibilityPrivate {
			return Detail{}, fmt.Errorf("%w: visibility", domain.ErrInvalid)
		}
		params.Visibility = in.Visibility
	}
	params.StartsAt = in.StartsAt
	params.EndsAt = in.EndsAt

	if _, err := s.q.UpdateRide(ctx, params); err != nil {
		return Detail{}, err
	}

	if in.LeaderID != nil {
		if err := s.setLeader(ctx, rideID, *in.LeaderID); err != nil {
			return Detail{}, err
		}
	}

	return s.Get(ctx, userID, rideID)
}

func (s *Service) Join(ctx context.Context, userID, rideID uuid.UUID, in JoinInput) (Detail, error) {
	if _, err := s.users.Get(ctx, userID); err != nil {
		return Detail{}, err
	}
	ride, err := s.getRide(ctx, rideID)
	if err != nil {
		return Detail{}, err
	}
	if ride.Status == domain.StatusEnded || ride.Status == domain.StatusCancelled {
		return Detail{}, fmt.Errorf("%w: ride is closed", domain.ErrConflict)
	}

	existing, err := s.q.GetRideMember(ctx, sqlcdb.GetRideMemberParams{RideID: rideID, UserID: userID})
	switch {
	case err == nil && existing.Status == domain.MemberJoined:
		return s.Get(ctx, userID, rideID)
	case err == nil && existing.Status == domain.MemberKicked:
		return Detail{}, fmt.Errorf("%w: kicked from ride", domain.ErrForbidden)
	case err != nil && !errors.Is(err, pgx.ErrNoRows):
		return Detail{}, err
	}

	if ride.Visibility == domain.VisibilityPrivate {
		codeOK := in.Code != "" && strings.EqualFold(in.Code, ride.Code)
		tokenOK := in.InviteToken != "" && in.InviteToken == ride.InviteToken
		if !codeOK && !tokenOK {
			return Detail{}, fmt.Errorf("%w: invite required", domain.ErrForbidden)
		}
	}

	rejoining := err == nil && existing.Status == domain.MemberLeft
	if !rejoining {
		count, cerr := s.q.CountJoinedMembers(ctx, rideID)
		if cerr != nil {
			return Detail{}, cerr
		}
		if int(count) >= domain.MaxRideMembers {
			return Detail{}, fmt.Errorf("%w: ride is full", domain.ErrConflict)
		}
		_, err = s.q.AddRideMember(ctx, sqlcdb.AddRideMemberParams{
			RideID: rideID,
			UserID: userID,
			Role:   domain.RoleRider,
		})
		if err != nil {
			if isUniqueViolation(err) {
				return s.Get(ctx, userID, rideID)
			}
			return Detail{}, err
		}
		return s.Get(ctx, userID, rideID)
	}

	_, err = s.q.RejoinRideMember(ctx, sqlcdb.RejoinRideMemberParams{
		RideID: rideID,
		UserID: userID,
		Role:   domain.RoleRider,
	})
	if err != nil {
		return Detail{}, err
	}
	return s.Get(ctx, userID, rideID)
}

func (s *Service) Leave(ctx context.Context, userID, rideID uuid.UUID) error {
	ride, err := s.getRide(ctx, rideID)
	if err != nil {
		return err
	}
	if ride.OwnerID == userID {
		return fmt.Errorf("%w: owner cannot leave", domain.ErrConflict)
	}
	_, err = s.q.LeaveRideMember(ctx, sqlcdb.LeaveRideMemberParams{RideID: rideID, UserID: userID})
	if errors.Is(err, pgx.ErrNoRows) {
		return fmt.Errorf("%w: membership", domain.ErrNotFound)
	}
	return err
}

func (s *Service) Start(ctx context.Context, userID, rideID uuid.UUID) (Detail, error) {
	if _, err := s.requireOwner(ctx, rideID, userID); err != nil {
		return Detail{}, err
	}
	if err := s.lk.EnsureRoom(ctx, rideID); err != nil {
		return Detail{}, err
	}
	_, err := s.q.StartRide(ctx, rideID)
	if errors.Is(err, pgx.ErrNoRows) {
		return Detail{}, fmt.Errorf("%w: ride cannot be started", domain.ErrConflict)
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
		return Detail{}, fmt.Errorf("%w: ride cannot be ended", domain.ErrConflict)
	}
	if err != nil {
		return Detail{}, err
	}
	if err := s.lk.DeleteRoom(ctx, rideID); err != nil {
		// Ride is already ended; room teardown is best-effort.
		_ = err
	}
	return s.Get(ctx, userID, rideID)
}

func (s *Service) Invite(ctx context.Context, userID, rideID uuid.UUID) (Invite, error) {
	ride, err := s.getRide(ctx, rideID)
	if err != nil {
		return Invite{}, err
	}
	if err := s.requireJoined(ctx, rideID, userID); err != nil {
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
		return Preview{}, fmt.Errorf("%w: ride", domain.ErrNotFound)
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
	ride, err := s.getRide(ctx, rideID)
	if err != nil {
		return livekitx.Token{}, err
	}
	if ride.Status != domain.StatusLive {
		return livekitx.Token{}, fmt.Errorf("%w: ride is not live", domain.ErrConflict)
	}
	if err := s.requireJoined(ctx, rideID, userID); err != nil {
		return livekitx.Token{}, err
	}
	u, err := s.users.Get(ctx, userID)
	if err != nil {
		return livekitx.Token{}, err
	}
	name := u.DisplayName
	if name == "" {
		name = u.Username
	}
	return s.lk.CreateToken(rideID, userID, name)
}

func (s *Service) setLeader(ctx context.Context, rideID, leaderID uuid.UUID) error {
	m, err := s.q.GetRideMember(ctx, sqlcdb.GetRideMemberParams{RideID: rideID, UserID: leaderID})
	if errors.Is(err, pgx.ErrNoRows) || (err == nil && m.Status != domain.MemberJoined) {
		return fmt.Errorf("%w: leader must be a joined member", domain.ErrInvalid)
	}
	if err != nil {
		return err
	}
	if err := s.q.ClearLeaderRole(ctx, rideID); err != nil {
		return err
	}
	if m.Role == domain.RoleOwner {
		return nil
	}
	_, err = s.q.SetMemberRole(ctx, sqlcdb.SetMemberRoleParams{
		RideID: rideID,
		UserID: leaderID,
		Role:   domain.RoleLeader,
	})
	return err
}

func (s *Service) getRide(ctx context.Context, id uuid.UUID) (sqlcdb.Ride, error) {
	ride, err := s.q.GetRideByID(ctx, id)
	if errors.Is(err, pgx.ErrNoRows) {
		return sqlcdb.Ride{}, fmt.Errorf("%w: ride", domain.ErrNotFound)
	}
	return ride, err
}

func (s *Service) requireOwner(ctx context.Context, rideID, userID uuid.UUID) (sqlcdb.Ride, error) {
	ride, err := s.getRide(ctx, rideID)
	if err != nil {
		return sqlcdb.Ride{}, err
	}
	if ride.OwnerID != userID {
		return sqlcdb.Ride{}, fmt.Errorf("%w: owner only", domain.ErrForbidden)
	}
	return ride, nil
}

func (s *Service) requireJoined(ctx context.Context, rideID, userID uuid.UUID) error {
	m, err := s.q.GetRideMember(ctx, sqlcdb.GetRideMemberParams{RideID: rideID, UserID: userID})
	if errors.Is(err, pgx.ErrNoRows) || (err == nil && m.Status != domain.MemberJoined) {
		return fmt.Errorf("%w: not a ride member", domain.ErrForbidden)
	}
	return err
}

func validateStatus(v string) error {
	switch v {
	case domain.StatusDraft, domain.StatusLive, domain.StatusEnded, domain.StatusCancelled:
		return nil
	default:
		return fmt.Errorf("%w: status", domain.ErrInvalid)
	}
}

func isUniqueViolation(err error) bool {
	return err != nil && strings.Contains(err.Error(), "23505")
}
