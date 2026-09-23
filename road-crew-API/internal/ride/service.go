package ride

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/road-crew/api/internal/db"
	"github.com/road-crew/api/internal/db/sqlcdb"
	"github.com/road-crew/api/internal/domain"
	"github.com/road-crew/api/internal/garage"
	"github.com/road-crew/api/internal/history"
	"github.com/road-crew/api/internal/livekitx"
	"github.com/road-crew/api/internal/location"
	"github.com/road-crew/api/internal/push"
	"github.com/road-crew/api/internal/respect"
	"github.com/road-crew/api/internal/segment"
	"github.com/road-crew/api/internal/user"
)

// SOSWindow is the minimum gap between one rider's SOS alerts.
const SOSWindow = 30 * time.Second

// VoiceRooms is the LiveKit surface the ride lifecycle needs.
type VoiceRooms interface {
	EnsureRoom(ctx context.Context, rideID uuid.UUID) error
	DeleteRoom(ctx context.Context, rideID uuid.UUID) error
	RemoveParticipant(ctx context.Context, rideID, userID uuid.UUID) error
	CreateToken(rideID, userID uuid.UUID, displayName string) (livekitx.Token, error)
}

// Deps are the collaborators a ride needs. Live, History and Push are
// optional: unit tests leave them nil and the ride lifecycle still works,
// only without live map state, ride history or notifications.
type Deps struct {
	Pool    *pgxpool.Pool
	Users   *user.Service
	Rooms   VoiceRooms
	Live    *location.Service
	History *history.Service
	Push    *push.Service
	// Optional, like the rest: without it a ride still ends, the odometers
	// just do not move.
	Garage *garage.Service
	// Optional, like the rest: without it a ride still ends, it just earns
	// nobody anything.
	Respect     *respect.Service
	Segments    *segment.Service
	JoinBaseURL string
	Log         *slog.Logger
}

type Service struct {
	pool     *pgxpool.Pool
	q        *sqlcdb.Queries
	users    *user.Service
	lk       VoiceRooms
	live     *location.Service
	hist     *history.Service
	push     *push.Service
	garage   *garage.Service
	respect  *respect.Service
	segments *segment.Service
	joinURL  string
	log      *slog.Logger
}

func New(d Deps) *Service {
	if d.Log == nil {
		d.Log = slog.Default()
	}
	return &Service{
		pool:     d.Pool,
		q:        sqlcdb.New(d.Pool),
		users:    d.Users,
		lk:       d.Rooms,
		live:     d.Live,
		hist:     d.History,
		push:     d.Push,
		garage:   d.Garage,
		respect:  d.Respect,
		segments: d.Segments,
		joinURL:  d.JoinBaseURL,
		log:      d.Log,
	}
}

// broadcast pushes a ride event to everyone on the ride's live channel.
// Best effort by design: the state change it describes is already committed.
func (s *Service) broadcast(ctx context.Context, rideID uuid.UUID, kind string, payload map[string]any) {
	if s.live == nil {
		return
	}
	if err := s.live.PublishEvent(ctx, rideID, kind, payload); err != nil {
		s.log.WarnContext(ctx, "broadcast", "ride_id", rideID, "type", kind, "err", err)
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
	// How many riders this ride may hold, set by the owner's plan.
	Capacity int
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
	// Enough for someone who followed a link from a group chat to recognise
	// the ride before signing in: who is running it, when, and how many seats.
	OwnerName string
	StartsAt  *time.Time
	Capacity  int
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
	capacity, err := s.capacity(ctx, s.q, ride.OwnerID)
	if err != nil {
		return Detail{}, err
	}
	return Detail{Ride: ride, Members: members, Capacity: capacity}, nil
}

// capacity is the ride's size limit: the organiser's plan sets it, so a rider
// never pays for a seat and the limit is felt before the engine starts.
func (s *Service) capacity(ctx context.Context, q *sqlcdb.Queries, ownerID uuid.UUID) (int, error) {
	owner, err := q.GetUser(ctx, ownerID)
	if err != nil {
		return 0, err
	}
	return domain.RideCapacity(owner.Plan, owner.PlanExpiresAt, owner.ProGrantUntil), nil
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

		if ride.Visibility == domain.VisibilitySolo {
			return domain.E(domain.ErrForbidden, domain.ReasonInviteRequired, "solo ride")
		}
		if ride.Visibility == domain.VisibilityPrivate {
			codeOK := in.Code != "" && strings.EqualFold(in.Code, ride.Code)
			tokenOK := in.InviteToken != "" && in.InviteToken == ride.InviteToken
			// A ride scheduled in a club is already invite-only by being in
			// the club: making members type a code again buys nothing.
			clubOK, err := inClub(ctx, q, ride.ClubID, userID)
			if err != nil {
				return err
			}
			if !codeOK && !tokenOK && !clubOK {
				return domain.E(domain.ErrForbidden, domain.ReasonInviteRequired, "invite required")
			}
		}

		// Capacity applies to rejoining riders too: a seat freed by leaving
		// may have been taken in the meantime.
		count, err := q.CountJoinedMembers(ctx, rideID)
		if err != nil {
			return err
		}
		capacity, err := s.capacity(ctx, q, ride.OwnerID)
		if err != nil {
			return err
		}
		if int(count) >= capacity {
			if capacity < domain.MaxRideMembers {
				return domain.E(domain.ErrConflict, domain.ReasonRideFullFree,
					"this ride is full; Pro raises the limit")
			}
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
	s.broadcast(ctx, rideID, "member", map[string]any{"user_id": userID, "action": domain.MemberJoined})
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
	s.broadcast(ctx, rideID, "member", map[string]any{"user_id": userID, "action": domain.MemberLeft})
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
	if ride.Visibility != domain.VisibilitySolo {
		if err := s.lk.EnsureRoom(ctx, rideID); err != nil {
			return Detail{}, err
		}
	}
	_, err = s.q.StartRide(ctx, rideID)
	if errors.Is(err, pgx.ErrNoRows) {
		// Lost a race with another start/cancel. The room closes on its own empty timeout.
		return Detail{}, errCannotStart
	}
	if err != nil {
		return Detail{}, err
	}
	s.broadcast(ctx, rideID, "ride", map[string]any{"status": domain.StatusLive})
	s.notify(ctx, rideID, userID, push.Notification{
		Kind:    push.KindRideStarted,
		Subject: ride.Title,
		Data:    map[string]any{"type": "ride_started", "ride_id": rideID.String()},
	})
	return s.Get(ctx, userID, rideID)
}

func (s *Service) End(ctx context.Context, userID, rideID uuid.UUID) (Detail, error) {
	ride, err := s.requireOwner(ctx, rideID, userID)
	if err != nil {
		return Detail{}, err
	}
	_, err = s.q.EndRide(ctx, rideID)
	if errors.Is(err, pgx.ErrNoRows) {
		return Detail{}, domain.E(domain.ErrConflict, domain.ReasonRideCannotEnd, "ride cannot be ended")
	}
	if err != nil {
		return Detail{}, err
	}
	s.closeRoom(ctx, rideID)
	s.broadcast(ctx, rideID, "ride", map[string]any{"status": domain.StatusEnded})
	s.notify(ctx, rideID, userID, push.Notification{
		Kind:    push.KindRideEnded,
		Subject: ride.Title,
		Data:    map[string]any{"type": "ride_ended", "ride_id": rideID.String()},
	})
	// What the ride went through, before Persist clears the live state: the
	// per-rider traces only exist in Redis, and the permanent route is one
	// track chosen to represent the group. Crediting twenty riders with the
	// leader's riding would be worse than recording nothing.
	//
	// Best effort and idempotent, like the three below it.
	if s.segments != nil {
		s.segments.AfterRide(ctx, rideID)
	}
	// The ride is already ended in the database; a failed summary must not
	// fail the request. Nothing retries this, so the error log is where a lost
	// summary shows up — the live track stays in Redis until its TTL.
	if s.hist != nil {
		if err := s.hist.Persist(ctx, rideID); err != nil {
			s.log.ErrorContext(ctx, "persist ride history", "ride_id", rideID, "err", err)
		}
	}
	// Every rider's kilometres onto their own active bike. After Persist,
	// because that is what writes the per-rider distances this reads, and for
	// every member rather than only the owner ending it: a group ride is
	// twenty odometers, not one. Best effort, like the summary above.
	if s.garage != nil {
		if err := s.garage.ApplyRide(ctx, rideID); err != nil {
			s.log.ErrorContext(ctx, "apply ride to odometers", "ride_id", rideID, "err", err)
		}
	}
	// What the ride earned: a smooth one, closing the door, riding with
	// somebody new, and the friend whose first ride this was. After Persist,
	// because every one of those reads the per-rider sessions it writes.
	// Nothing here is paid for distance, and nothing is paid for speed.
	//
	// Best effort and idempotent, like the two above: every award is keyed on
	// this ride, so a replay pays nothing twice, and it logs its own errors.
	if s.respect != nil {
		s.respect.AfterRide(ctx, rideID, ride.OwnerID)
	}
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
	s.broadcast(ctx, rideID, "ride", map[string]any{"status": domain.StatusCancelled})
	// A cancelled ride never went live, so there is nothing worth keeping.
	if s.live != nil {
		if err := s.live.Clear(ctx, rideID); err != nil {
			s.log.WarnContext(ctx, "clear live state", "ride_id", rideID, "err", err)
		}
	}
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
	if ride.Visibility == domain.VisibilitySolo {
		return Preview{}, errRideNotFound
	}
	count, err := s.q.CountJoinedMembers(ctx, ride.ID)
	if err != nil {
		return Preview{}, err
	}
	owner, err := s.q.GetUser(ctx, ride.OwnerID)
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
		OwnerName:   owner.DisplayName,
		StartsAt:    ride.StartsAt,
		Capacity:    domain.RideCapacity(owner.Plan, owner.PlanExpiresAt, owner.ProGrantUntil),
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
	if ride.Visibility == domain.VisibilitySolo {
		return livekitx.Token{}, domain.E(domain.ErrConflict, domain.ReasonRideNotLive, "solo ride has no voice room")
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

// Kick removes a rider for good: kicked members cannot rejoin, which is the
// difference between this and the rider leaving on their own.
func (s *Service) Kick(ctx context.Context, ownerID, rideID, targetID uuid.UUID) (Detail, error) {
	ride, err := s.requireOwner(ctx, rideID, ownerID)
	if err != nil {
		return Detail{}, err
	}
	if targetID == ownerID {
		return Detail{}, domain.E(domain.ErrConflict, domain.ReasonOwnerCannotLeave, "owner cannot be kicked")
	}
	if _, err := s.q.KickRideMember(ctx, sqlcdb.KickRideMemberParams{RideID: rideID, UserID: targetID}); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return Detail{}, domain.E(domain.ErrNotFound, domain.ReasonMembershipNotFound, "membership")
		}
		return Detail{}, err
	}
	if ride.Status == domain.StatusLive {
		// Best effort: membership is already gone, which blocks new tokens.
		if err := s.lk.RemoveParticipant(ctx, rideID, targetID); err != nil {
			s.log.WarnContext(ctx, "livekit remove participant", "ride_id", rideID, "user_id", targetID, "err", err)
		}
	}
	s.broadcast(ctx, rideID, "member", map[string]any{"user_id": targetID, "action": domain.MemberKicked})
	return s.Get(ctx, ownerID, rideID)
}

// TransferOwner hands the ride to another joined member. The old owner stays
// on the ride as a rider so a handover never drops anyone from the group.
func (s *Service) TransferOwner(ctx context.Context, ownerID, rideID, targetID uuid.UUID) (Detail, error) {
	if targetID == ownerID {
		return Detail{}, domain.E(domain.ErrInvalid, domain.ReasonInvalidField, "already the owner")
	}
	err := s.inTx(ctx, func(q *sqlcdb.Queries) error {
		ride, err := q.GetRideForUpdate(ctx, rideID)
		if errors.Is(err, pgx.ErrNoRows) {
			return errRideNotFound
		}
		if err != nil {
			return err
		}
		if ride.OwnerID != ownerID {
			return errOwnerOnly
		}
		target, err := q.GetRideMember(ctx, sqlcdb.GetRideMemberParams{RideID: rideID, UserID: targetID})
		if errors.Is(err, pgx.ErrNoRows) || (err == nil && target.Status != domain.MemberJoined) {
			return domain.E(domain.ErrInvalid, domain.ReasonInvalidField, "new owner must be a joined member")
		}
		if err != nil {
			return err
		}
		if _, err := q.TransferRideOwner(ctx, sqlcdb.TransferRideOwnerParams{ID: rideID, OwnerID: targetID}); err != nil {
			return err
		}
		if _, err := q.SetMemberRole(ctx, sqlcdb.SetMemberRoleParams{RideID: rideID, UserID: targetID, Role: domain.RoleOwner}); err != nil {
			return err
		}
		_, err = q.SetMemberRole(ctx, sqlcdb.SetMemberRoleParams{RideID: rideID, UserID: ownerID, Role: domain.RoleRider})
		return err
	})
	if err != nil {
		return Detail{}, err
	}
	s.broadcast(ctx, rideID, "owner", map[string]any{"user_id": targetID})
	return s.Get(ctx, ownerID, rideID)
}

// RotateInvite invalidates the current code and token. A QR left on screen or
// a link forwarded out of the group stops working straight away.
func (s *Service) RotateInvite(ctx context.Context, ownerID, rideID uuid.UUID) (Invite, error) {
	ride, err := s.requireOwner(ctx, rideID, ownerID)
	if err != nil {
		return Invite{}, err
	}
	if ride.Status == domain.StatusEnded || ride.Status == domain.StatusCancelled {
		return Invite{}, domain.E(domain.ErrConflict, domain.ReasonRideClosed, "ride is closed")
	}
	for i := 0; i < 8; i++ {
		code, err := RandomCode()
		if err != nil {
			return Invite{}, err
		}
		token, err := RandomInviteToken()
		if err != nil {
			return Invite{}, err
		}
		updated, err := s.q.RotateRideInvite(ctx, sqlcdb.RotateRideInviteParams{
			ID:          rideID,
			Code:        code,
			InviteToken: token,
		})
		if db.IsUniqueViolation(err, "") {
			continue // code or invite token collision; roll again
		}
		if err != nil {
			return Invite{}, err
		}
		return Invite{
			Code:        updated.Code,
			InviteToken: updated.InviteToken,
			Link:        s.joinURL + "/join/" + updated.Code,
		}, nil
	}
	return Invite{}, domain.E(domain.ErrConflict, domain.ReasonCodeExhausted, "could not allocate ride code")
}

// AssertLiveMember authorizes live ride state: the caller must be a joined
// member of a ride that is actually running.
func (s *Service) AssertLiveMember(ctx context.Context, userID, rideID uuid.UUID) error {
	ride, err := s.getRide(ctx, s.q, rideID)
	if err != nil {
		return err
	}
	if ride.Status != domain.StatusLive {
		return domain.E(domain.ErrConflict, domain.ReasonRideNotLive, "ride is not live")
	}
	return s.requireJoined(ctx, s.q, rideID, userID)
}

// PutLocation stores a rider's fix. It reports false when the rider is sending
// faster than the server accepts, which is throttling rather than an error.
func (s *Service) PutLocation(ctx context.Context, userID, rideID uuid.UUID, p location.Point) (bool, error) {
	if s.live == nil {
		return false, errNoLiveState
	}
	if err := s.AssertLiveMember(ctx, userID, rideID); err != nil {
		return false, err
	}
	return s.live.Put(ctx, rideID, userID, p)
}

// Locations is the poll fallback for clients that cannot hold a WebSocket.
func (s *Service) Locations(ctx context.Context, userID, rideID uuid.UUID) ([]location.RiderState, error) {
	if s.live == nil {
		return nil, errNoLiveState
	}
	if err := s.AssertLiveMember(ctx, userID, rideID); err != nil {
		return nil, err
	}
	return s.live.Snapshot(ctx, rideID)
}

type SOSInput struct {
	Lat  *float64
	Lng  *float64
	Note string
}

type SOS struct {
	ID        uuid.UUID
	UserID    uuid.UUID
	Lat       *float64
	Lng       *float64
	Note      string
	CreatedAt time.Time
}

// SOS records an alert, fans it out to the ride and pushes to every other
// rider. Location falls back to the rider's last known fix, because a rider
// who has crashed may not be able to wait for a fresh one.
// truncateRunes cuts on a character boundary. Slicing bytes would split a
// two-byte letter in half — every Turkish ş, ğ and ı is two bytes — and leave
// the note ending in a replacement character.
func truncateRunes(s string, max int) string {
	if len(s) <= max {
		return s
	}
	cut := max
	for cut > 0 && !utf8.RuneStart(s[cut]) {
		cut--
	}
	return s[:cut]
}

func (s *Service) SOS(ctx context.Context, userID, rideID uuid.UUID, in SOSInput) (SOS, error) {
	if err := s.AssertLiveMember(ctx, userID, rideID); err != nil {
		return SOS{}, err
	}
	u, err := s.users.Get(ctx, userID)
	if err != nil {
		return SOS{}, err
	}

	lat, lng := in.Lat, in.Lng
	if lat != nil && lng != nil {
		if err := (location.Point{Lat: *lat, Lng: *lng}).Validate(); err != nil {
			return SOS{}, err
		}
	}
	note := truncateRunes(strings.TrimSpace(in.Note), maxSOSNote)

	if s.live != nil {
		// Fail open: if the throttle itself is broken, an SOS still goes out.
		ok, err := s.live.Allow(ctx, "sos:"+rideID.String()+":"+userID.String(), SOSWindow)
		if err != nil {
			s.log.WarnContext(ctx, "sos throttle", "ride_id", rideID, "err", err)
		} else if !ok {
			return SOS{}, domain.E(domain.ErrRateLimited, domain.ReasonSOSThrottled, "sos sent too recently")
		}
		if lat == nil || lng == nil {
			if state, found, err := s.live.Get(ctx, rideID, userID); err == nil && found {
				lat, lng = &state.Lat, &state.Lng
			}
		}
	}

	payload := []byte(`{}`)
	if note != "" {
		payload, err = json.Marshal(map[string]string{"note": note})
		if err != nil {
			return SOS{}, err
		}
	}
	event, err := s.q.InsertRideEvent(ctx, sqlcdb.InsertRideEventParams{
		RideID:  rideID,
		UserID:  &userID,
		Type:    domain.EventSOS,
		Payload: payload,
		Lat:     lat,
		Lng:     lng,
	})
	if err != nil {
		return SOS{}, err
	}

	name := u.DisplayName
	if name == "" {
		name = u.Username
	}
	s.broadcast(ctx, rideID, "sos", map[string]any{
		"id":         event.ID,
		"user_id":    userID,
		"name":       name,
		"lat":        lat,
		"lng":        lng,
		"note":       note,
		"created_at": event.CreatedAt,
	})
	s.notify(ctx, rideID, userID, push.Notification{
		Kind:     push.KindSOS,
		Subject:  name,
		Priority: "high",
		Data:     map[string]any{"type": "sos", "ride_id": rideID.String(), "user_id": userID.String()},
	})

	return SOS{
		ID:        event.ID,
		UserID:    userID,
		Lat:       lat,
		Lng:       lng,
		Note:      note,
		CreatedAt: event.CreatedAt,
	}, nil
}

// notify sends a push without making the caller wait on Expo.
func (s *Service) notify(ctx context.Context, rideID, actorID uuid.UUID, n push.Notification) {
	if s.push == nil {
		return
	}
	// The request context dies when the handler returns; the push must not.
	bg, cancel := context.WithTimeout(context.WithoutCancel(ctx), 20*time.Second)
	go func() {
		defer cancel()
		s.push.NotifyRide(bg, rideID, actorID, n)
	}()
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
	// Only reachable in tests, which construct the service without Redis.
	errNoLiveState = errors.New("live ride state is not configured")
)

// maxSOSNote caps the free-text note a rider can attach to an alert.
const maxSOSNote = 200

// inClub reports whether the rider is a joined member of the ride's club.
func inClub(ctx context.Context, q *sqlcdb.Queries, clubID *uuid.UUID, userID uuid.UUID) (bool, error) {
	if clubID == nil {
		return false, nil
	}
	m, err := q.GetClubMember(ctx, sqlcdb.GetClubMemberParams{ClubID: *clubID, UserID: userID})
	if errors.Is(err, pgx.ErrNoRows) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	return m.Status == domain.ClubMemberJoined, nil
}

func validateVisibility(v string) error {
	if v != domain.VisibilityPublic && v != domain.VisibilityPrivate && v != domain.VisibilitySolo {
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
