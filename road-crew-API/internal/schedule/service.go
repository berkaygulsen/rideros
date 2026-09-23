// Package schedule turns "every Saturday at 08:00" into real rides, and
// reminds people before one starts.
//
// The ride is created ahead of the occurrence rather than at it, so the group
// can see and join it the night before.
package schedule

import (
	"context"
	"errors"
	"log/slog"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/road-crew/api/internal/db/sqlcdb"
	"github.com/road-crew/api/internal/domain"
	"github.com/road-crew/api/internal/push"
	"github.com/road-crew/api/internal/ride"
	"github.com/road-crew/api/internal/user"
)

const (
	// How far ahead of the start an occurrence becomes a real ride.
	materialiseLead = 24 * time.Hour
	// How far ahead of the start riders are reminded.
	reminderLead = 30 * time.Minute
	// How often the loop looks for work. A minute is far finer than either
	// lead needs, and costs two indexed queries.
	tick = time.Minute
	// Per tick, so one stuck row cannot stall everything else.
	batch = 50
)

// Rides and Clubs are the two things a schedule drives.
type Rides interface {
	Create(ctx context.Context, ownerID uuid.UUID, in ride.CreateInput) (ride.Detail, error)
}

type Clubs interface {
	AnnounceRide(ctx context.Context, userID, clubID, channelID, rideID uuid.UUID) error
}

type Deps struct {
	Pool  *pgxpool.Pool
	Users *user.Service
	Rides Rides
	Clubs Clubs
	Push  *push.Service
	Log   *slog.Logger
}

type Service struct {
	pool  *pgxpool.Pool
	q     *sqlcdb.Queries
	users *user.Service
	rides Rides
	clubs Clubs
	push  *push.Service
	log   *slog.Logger
}

func New(d Deps) *Service {
	if d.Log == nil {
		d.Log = slog.Default()
	}
	return &Service{
		pool:  d.Pool,
		q:     sqlcdb.New(d.Pool),
		users: d.Users,
		rides: d.Rides,
		clubs: d.Clubs,
		push:  d.Push,
		log:   d.Log,
	}
}

type CreateInput struct {
	Title      string
	Visibility string
	// 0 = Sunday .. 6 = Saturday.
	Weekday int
	// Minutes past midnight in the rider's own timezone.
	MinuteOfDay int
	Timezone    string
	ClubID      *uuid.UUID
	ChannelID   *uuid.UUID
}

// Create sets up a recurring ride. Keeping one is a Pro feature: it removes
// the work the organiser was redoing every week.
func (s *Service) Create(ctx context.Context, userID uuid.UUID, in CreateInput) (sqlcdb.RideSchedule, error) {
	owner, err := s.users.Get(ctx, userID)
	if err != nil {
		return sqlcdb.RideSchedule{}, err
	}
	if !domain.IsPro(owner.Plan, owner.PlanExpiresAt, owner.ProGrantUntil) {
		return sqlcdb.RideSchedule{}, domain.E(domain.ErrForbidden, domain.ReasonProRequired,
			"recurring rides are a Pro feature")
	}

	title := strings.TrimSpace(in.Title)
	if title == "" {
		return sqlcdb.RideSchedule{}, domain.E(domain.ErrInvalid, domain.ReasonInvalidField, "title required")
	}
	if in.Weekday < 0 || in.Weekday > 6 {
		return sqlcdb.RideSchedule{}, domain.E(domain.ErrInvalid, domain.ReasonInvalidField, "weekday")
	}
	if in.MinuteOfDay < 0 || in.MinuteOfDay > 1439 {
		return sqlcdb.RideSchedule{}, domain.E(domain.ErrInvalid, domain.ReasonInvalidField, "time of day")
	}
	visibility := in.Visibility
	if visibility == "" {
		visibility = domain.VisibilityPrivate
	}
	if visibility != domain.VisibilityPublic && visibility != domain.VisibilityPrivate {
		return sqlcdb.RideSchedule{}, domain.E(domain.ErrInvalid, domain.ReasonInvalidField, "visibility")
	}
	loc, err := time.LoadLocation(in.Timezone)
	if err != nil {
		return sqlcdb.RideSchedule{}, domain.E(domain.ErrInvalid, domain.ReasonInvalidField, "timezone")
	}
	// A club schedule needs a channel to announce in, and vice versa.
	if (in.ClubID == nil) != (in.ChannelID == nil) {
		return sqlcdb.RideSchedule{}, domain.E(domain.ErrInvalid, domain.ReasonInvalidField,
			"club_id and channel_id go together")
	}

	return s.q.CreateRideSchedule(ctx, sqlcdb.CreateRideScheduleParams{
		OwnerID:     userID,
		ClubID:      in.ClubID,
		ChannelID:   in.ChannelID,
		Title:       title,
		Visibility:  visibility,
		Weekday:     int32(in.Weekday),
		MinuteOfDay: int32(in.MinuteOfDay),
		Timezone:    in.Timezone,
		NextStartAt: NextOccurrence(time.Now(), in.Weekday, in.MinuteOfDay, loc),
	})
}

func (s *Service) List(ctx context.Context, userID uuid.UUID) ([]sqlcdb.RideSchedule, error) {
	return s.q.ListRideSchedulesForUser(ctx, userID)
}

func (s *Service) SetActive(ctx context.Context, userID, id uuid.UUID, active bool) (sqlcdb.RideSchedule, error) {
	if _, err := s.owned(ctx, userID, id); err != nil {
		return sqlcdb.RideSchedule{}, err
	}
	return s.q.SetRideScheduleActive(ctx, sqlcdb.SetRideScheduleActiveParams{ID: id, Active: active})
}

func (s *Service) Delete(ctx context.Context, userID, id uuid.UUID) error {
	if _, err := s.owned(ctx, userID, id); err != nil {
		return err
	}
	return s.q.DeleteRideSchedule(ctx, id)
}

func (s *Service) owned(ctx context.Context, userID, id uuid.UUID) (sqlcdb.RideSchedule, error) {
	row, err := s.q.GetRideSchedule(ctx, id)
	if errors.Is(err, pgx.ErrNoRows) {
		return sqlcdb.RideSchedule{}, errNotFound
	}
	if err != nil {
		return sqlcdb.RideSchedule{}, err
	}
	if row.OwnerID != userID {
		return sqlcdb.RideSchedule{}, domain.E(domain.ErrForbidden, domain.ReasonOwnerOnly, "owner only")
	}
	return row, nil
}

// Run drives the schedules until ctx is cancelled.
//
// ponytail: one loop in the API process, which is correct while there is one
// process. The claims already use FOR UPDATE SKIP LOCKED, so a second instance
// would divide the work rather than duplicate it.
func (s *Service) Run(ctx context.Context) {
	ticker := time.NewTicker(tick)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			s.materialise(ctx)
			s.remind(ctx)
		}
	}
}

func (s *Service) materialise(ctx context.Context) {
	claimed, err := s.q.ClaimDueRideSchedules(ctx, sqlcdb.ClaimDueRideSchedulesParams{
		Limit: batch,
		Lead:  interval(materialiseLead),
	})
	if err != nil {
		s.log.ErrorContext(ctx, "claim due schedules", "err", err)
		return
	}
	for _, row := range claimed {
		// The claim already moved next_start_at on by a week, so the
		// occurrence it handed us is the previous value.
		startsAt := row.NextStartAt.AddDate(0, 0, -7)
		if time.Since(startsAt) > materialiseLead {
			// Downtime left this row behind. Recompute rather than stepping a
			// week per tick, and skip the occurrence nobody can ride any more.
			s.catchUp(ctx, row)
			continue
		}
		s.createOccurrence(ctx, row, startsAt)
	}
}

func (s *Service) catchUp(ctx context.Context, row sqlcdb.RideSchedule) {
	loc, err := time.LoadLocation(row.Timezone)
	if err != nil {
		loc = time.UTC
	}
	next := NextOccurrence(time.Now(), int(row.Weekday), int(row.MinuteOfDay), loc)
	if err := s.q.SetRideScheduleNextStart(ctx, sqlcdb.SetRideScheduleNextStartParams{
		ID:          row.ID,
		NextStartAt: next,
	}); err != nil {
		s.log.ErrorContext(ctx, "catch up schedule", "schedule_id", row.ID, "err", err)
	}
}

func (s *Service) createOccurrence(ctx context.Context, row sqlcdb.RideSchedule, startsAt time.Time) {
	// Recurring rides are a Pro feature for as long as they recur, not just on
	// the day they were set up.
	owner, err := s.users.Get(ctx, row.OwnerID)
	if err != nil {
		s.log.WarnContext(ctx, "schedule owner", "schedule_id", row.ID, "err", err)
		return
	}
	if !domain.IsPro(owner.Plan, owner.PlanExpiresAt, owner.ProGrantUntil) {
		s.log.InfoContext(ctx, "schedule skipped: owner is not on Pro",
			"schedule_id", row.ID, "user_id", row.OwnerID)
		return
	}

	created, err := s.rides.Create(ctx, row.OwnerID, ride.CreateInput{
		Title:      row.Title,
		Visibility: row.Visibility,
		StartsAt:   &startsAt,
	})
	if err != nil {
		// The owner may have lost their plan, or deleted their account. Leave
		// the schedule alone: next week may work again.
		s.log.WarnContext(ctx, "schedule ride", "schedule_id", row.ID, "err", err)
		return
	}
	if err := s.q.SetRideScheduleLastRide(ctx, sqlcdb.SetRideScheduleLastRideParams{
		ID:         row.ID,
		LastRideID: &created.Ride.ID,
	}); err != nil {
		s.log.WarnContext(ctx, "schedule last ride", "schedule_id", row.ID, "err", err)
	}

	if row.ClubID == nil || row.ChannelID == nil || s.clubs == nil {
		return
	}
	if err := s.clubs.AnnounceRide(ctx, row.OwnerID, *row.ClubID, *row.ChannelID, created.Ride.ID); err != nil {
		// Announcing is best effort: the ride exists either way, and the
		// owner may simply not be a moderator any more.
		s.log.WarnContext(ctx, "announce scheduled ride", "schedule_id", row.ID, "err", err)
	}
}

func (s *Service) remind(ctx context.Context) {
	if s.push == nil {
		return
	}
	due, err := s.q.ClaimRidesNeedingReminder(ctx, sqlcdb.ClaimRidesNeedingReminderParams{
		Limit: batch,
		Lead:  interval(reminderLead),
	})
	if err != nil {
		s.log.ErrorContext(ctx, "claim ride reminders", "err", err)
		return
	}
	for _, r := range due {
		// uuid.Nil excludes nobody: the owner wants this reminder too.
		s.push.NotifyRide(ctx, r.ID, uuid.Nil, push.Notification{
			Kind:    push.KindRideSoon,
			Subject: r.Title,
			Data:    map[string]any{"type": "ride_soon", "ride_id": r.ID.String()},
		})
	}
}

// NextOccurrence is the first weekday-and-time strictly after now, in loc.
func NextOccurrence(now time.Time, weekday, minuteOfDay int, loc *time.Location) time.Time {
	local := now.In(loc)
	midnight := time.Date(local.Year(), local.Month(), local.Day(), 0, 0, 0, 0, loc)
	days := (weekday - int(local.Weekday()) + 7) % 7
	candidate := midnight.AddDate(0, 0, days).Add(time.Duration(minuteOfDay) * time.Minute)
	if !candidate.After(now) {
		candidate = candidate.AddDate(0, 0, 7)
	}
	return candidate
}

func interval(d time.Duration) pgtype.Interval {
	return pgtype.Interval{Microseconds: d.Microseconds(), Valid: true}
}

var errNotFound = domain.E(domain.ErrNotFound, domain.ReasonScheduleNotFound, "schedule")
