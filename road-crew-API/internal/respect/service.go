// Package respect is the scoreboard, and the argument about what a
// motorcycle app is allowed to put on one.
//
// The competitor's version pays for distance and ranks by lap time on named
// stretches of public road. Both are the same mistake wearing different
// clothes: whatever a leaderboard measures is what people will go and do, and
// neither "more kilometres" nor "faster through that bend" is a thing anyone
// should be nudged into on the D020 on a Sunday morning.
//
// So nothing here pays for speed, nothing pays for distance, and the awards
// are the short list from the product plan: going to an SOS, a hazard pin
// somebody else vouched for, service done before it fell due, a ride that
// came back smooth, riding with a new rider, closing the door for a group,
// and bringing somebody who actually rode. Every one of them is either
// helping a person or being safer to ride near.
//
// Four properties hold everything together, and they are the whole of what
// this package is defending:
//
//   - Points are written here and nowhere else. No endpoint takes a number of
//     points; the client can ask what it has, never set it.
//
//   - Every award is idempotent. The unique index on (user, kind, source_key)
//     is the mechanism, which means a replayed ride summary, a retried
//     request and two clients racing all settle on one row.
//
//   - Nothing self-verifies. The hazard vote already refuses a rider's own
//     pin, an SOS pays the person who answered rather than the one who
//     raised it, a mentor pair is two distinct riders, and the invite award
//     goes to somebody other than the new rider.
//
//   - Caps per kind per rolling day, and a ceiling across all kinds. The
//     idempotency key stops the same event paying twice; the caps are for the
//     rider who works out how to manufacture genuinely distinct ones.
//
// Badges are the other half and they behave differently on purpose: they are
// awarded once, announced, and never taken away, even when the events behind
// them are revoked. A score says what somebody has been doing lately. A badge
// says what they did.
package respect

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/road-crew/api/internal/db/sqlcdb"
	"github.com/road-crew/api/internal/domain"
	"github.com/road-crew/api/internal/push"
)

// Deps are the collaborators. Push is optional the way it is everywhere else
// here: without it a badge is still awarded, the rider just does not hear
// about it until they open the profile screen.
type Deps struct {
	Pool *pgxpool.Pool
	Push *push.Service
	Log  *slog.Logger
}

type Service struct {
	pool *pgxpool.Pool
	q    *sqlcdb.Queries
	push *push.Service
	log  *slog.Logger
}

func New(d Deps) *Service {
	if d.Log == nil {
		d.Log = slog.Default()
	}
	return &Service{pool: d.Pool, q: sqlcdb.New(d.Pool), push: d.Push, log: d.Log}
}

// --- source keys ----------------------------------------------------------
//
// One helper per kind rather than callers building strings, because the key
// IS the idempotency: two call sites spelling the same event differently
// would pay for it twice, and that is not the sort of bug that shows up in
// testing.

// SOSKey is the alert somebody answered. One award per alert, ever.
func SOSKey(alertID uuid.UUID) string { return "sos:" + alertID.String() }

// HazardKey is the pin. One award per pin, on its first independent confirm,
// and the same key is what takes the points back if the road disagrees.
func HazardKey(hazardID uuid.UUID) string { return "hazard:" + hazardID.String() }

// ReminderKey is one completion of one reminder. The date is in the key
// because a reminder is completed again every few thousand kilometres, and
// each of those is a real, separate piece of maintenance.
func ReminderKey(reminderID uuid.UUID, at time.Time) string {
	return "reminder:" + reminderID.String() + ":" + at.UTC().Format("2006-01-02")
}

// RideKey is the ride, for the awards there is one of per rider per ride.
func RideKey(rideID uuid.UUID) string { return "ride:" + rideID.String() }

// PairKey is the ride plus the other rider, for mentoring: a mentor is paid
// per novice they rode with, and each novice per mentor who rode with them.
func PairKey(rideID uuid.UUID, other uuid.UUID) string {
	return "ride:" + rideID.String() + ":with:" + other.String()
}

// InviteKey is the rider who was brought. Not the ride: somebody's first ride
// happens once, so this pays once and can never pay again for that rider,
// whoever claims them.
func InviteKey(newRider uuid.UUID) string { return "invited:" + newRider.String() }

// --- awarding -------------------------------------------------------------

// Award gives a rider points for one thing that happened, once.
//
// It returns without error in three ordinary cases that are not failures and
// that callers must not treat as any: the kind is not worth anything, the
// event was already paid for, or the rider is at a cap. None of those should
// ever fail the action that triggered them -- answering an SOS must not 500
// because somebody already earned their points for the day.
//
// Everything happens in one transaction: the event, the derived total, and
// the badge check. A crash between them would otherwise leave a rider whose
// total disagrees with their ledger, which is the one bug nobody can debug
// from a support message.
func (s *Service) Award(ctx context.Context, userID uuid.UUID, kind, sourceKey string) {
	points, ok := domain.RespectPoints[kind]
	if !ok {
		// A typo in a kind must not be a crash on a hot path. It is a bug,
		// and the log is where it shows up.
		s.log.ErrorContext(ctx, "respect: unknown kind", "kind", kind)
		return
	}

	var earned []string
	err := s.inTx(ctx, func(q *sqlcdb.Queries) error {
		// The caps are read inside the transaction so that two awards landing
		// in the same second cannot both see room for the last one.
		used, err := q.CountRespectToday(ctx, sqlcdb.CountRespectTodayParams{
			UserID: userID,
			Kind:   kind,
		})
		if err != nil {
			return err
		}
		if cap, ok := domain.RespectDailyCap[kind]; ok && int(used.KindCount) >= cap {
			return nil
		}
		if int(used.TotalPoints)+points > domain.RespectDailyTotal {
			return nil
		}

		if _, err := q.AwardRespect(ctx, sqlcdb.AwardRespectParams{
			UserID:    userID,
			Kind:      kind,
			Points:    int32(points),
			SourceKey: sourceKey,
		}); errors.Is(err, pgx.ErrNoRows) {
			// Already paid. The whole point of the unique index.
			return nil
		} else if err != nil {
			return err
		}
		if err := q.AddUserRespect(ctx, sqlcdb.AddUserRespectParams{
			ID:    userID,
			Delta: int32(points),
		}); err != nil {
			return err
		}
		earned, err = s.checkBadges(ctx, q, userID)
		return err
	})
	if err != nil {
		// Respect is never the reason an action fails. A rider who went to an
		// SOS went to it whether or not this row was written.
		s.log.ErrorContext(ctx, "respect: award", "user_id", userID, "kind", kind, "err", err)
		return
	}
	for _, badge := range earned {
		s.announce(ctx, userID, badge)
	}
}

// Revoke takes the points back for something that turned out not to have
// happened -- today, a hazard pin the road disagreed with.
//
// The event row stays and keeps its revoked_at, because a rider who loses
// five points is owed the reason. Badges are not touched: see the package
// comment, and the comment on the badges table.
func (s *Service) Revoke(ctx context.Context, userID uuid.UUID, kind, sourceKey string) {
	err := s.inTx(ctx, func(q *sqlcdb.Queries) error {
		row, err := q.RevokeRespect(ctx, sqlcdb.RevokeRespectParams{
			UserID:    userID,
			Kind:      kind,
			SourceKey: sourceKey,
		})
		if errors.Is(err, pgx.ErrNoRows) {
			// Never awarded, or already revoked. Both are "nothing to do".
			return nil
		}
		if err != nil {
			return err
		}
		return q.AddUserRespect(ctx, sqlcdb.AddUserRespectParams{
			ID:    userID,
			Delta: -row.Points,
		})
	})
	if err != nil {
		s.log.ErrorContext(ctx, "respect: revoke", "user_id", userID, "kind", kind, "err", err)
	}
}

// checkBadges awards any badge the rider has just qualified for and returns
// the ones that were new. Runs inside the award transaction, which is what
// makes "earned the tenth pin and the badge" a single fact.
func (s *Service) checkBadges(ctx context.Context, q *sqlcdb.Queries, userID uuid.UUID) ([]string, error) {
	rows, err := q.CountRespectByKind(ctx, userID)
	if err != nil {
		return nil, err
	}
	counts := make(map[string]int, len(rows))
	for _, r := range rows {
		counts[r.Kind] = int(r.Count)
	}

	var earned []string
	for _, rule := range domain.BadgeRules {
		if counts[rule.Kind] < rule.Count {
			continue
		}
		if _, err := q.AwardBadge(ctx, sqlcdb.AwardBadgeParams{
			UserID: userID,
			Badge:  rule.Badge,
		}); errors.Is(err, pgx.ErrNoRows) {
			continue // already held
		} else if err != nil {
			return nil, err
		}
		earned = append(earned, rule.Badge)
	}
	return earned, nil
}

// announce tells the rider. A badge nobody is told about is a row in a table,
// and this is the only notification in the product that is purely good news.
func (s *Service) announce(ctx context.Context, userID uuid.UUID, badge string) {
	if s.push == nil {
		return
	}
	// The badge's key rather than its name: the client already has both
	// languages, and the notification row stores the subject verbatim, so a
	// rider who switches language would otherwise scroll a Turkish history.
	s.push.NotifyUser(ctx, userID, push.Notification{
		Kind:    push.KindBadge,
		Subject: badge,
		Data:    map[string]any{"type": "badge", "badge": badge},
	})
}

// --- what a finished ride earned ------------------------------------------

// AfterRide is the one call ride.End makes, and it is where four of the eight
// kinds are decided.
//
// Safe to run twice, like everything else here: every award it makes is keyed
// on the ride, so a replay pays nothing. That matters because it runs after
// history.Persist on a best-effort path, and a retry is the obvious fix if
// one is ever added.
func (s *Service) AfterRide(ctx context.Context, rideID, ownerID uuid.UUID) {
	rows, err := s.q.ListRideRespectRows(ctx, rideID)
	if err != nil {
		s.log.ErrorContext(ctx, "respect: ride rows", "ride_id", rideID, "err", err)
		return
	}

	// Riders who covered no distance were on the member list, not on the
	// road. Nothing below pays them, and nothing pays for them.
	rode := make([]sqlcdb.ListRideRespectRowsRow, 0, len(rows))
	for _, r := range rows {
		if r.DistanceM > 0 {
			rode = append(rode, r)
		}
	}

	for _, r := range rode {
		// A smooth ride. Long enough to have said anything, inside the
		// ceiling, and at the top of score.ts's bands.
		if r.SafetyScore != nil &&
			int(*r.SafetyScore) >= domain.CleanRideScore &&
			int(r.DistanceM) >= domain.MinScoredRideM &&
			!overLimit(r.MaxSpeedMs) {
			s.Award(ctx, r.UserID, domain.RespectCleanRide, RideKey(rideID))
		}
		// Closing the door, on a group big enough for it to have been work.
		if r.Duty != nil && *r.Duty == domain.DutySweep && len(rode) >= domain.SweepGroupMin {
			s.Award(ctx, r.UserID, domain.RespectSweep, RideKey(rideID))
		}
	}

	s.mentoring(ctx, rideID, rode)
	s.invites(ctx, rideID, ownerID, rode)
}

// mentoring pays both halves of riding with somebody new.
//
// Both, because a scheme where only the mentor gains is a scheme the novice
// quietly opts out of -- and the novice flag is self-declared, so opting out
// costs them nothing but the thing the flag exists to give them.
//
// ponytail: "experienced" here means only "has not marked themselves new".
// The obvious stricter rule -- a minimum respect, or a number of finished
// rides -- cannot be used on day one, because on day one nobody has either
// and the feature would simply never fire. The upgrade is a threshold in
// domain once there is a population to set it from; nothing above this
// function changes.
func (s *Service) mentoring(ctx context.Context, rideID uuid.UUID, rode []sqlcdb.ListRideRespectRowsRow) {
	var novices, mentors []uuid.UUID
	for _, r := range rode {
		if r.Novice {
			novices = append(novices, r.UserID)
		} else {
			mentors = append(mentors, r.UserID)
		}
	}
	if len(novices) == 0 || len(mentors) == 0 {
		return
	}
	for _, mentor := range mentors {
		for _, novice := range novices {
			s.Award(ctx, mentor, domain.RespectMentor, PairKey(rideID, novice))
			s.Award(ctx, novice, domain.RespectLearner, PairKey(rideID, mentor))
		}
	}
}

// invites pays the rider who brought somebody, once that somebody has
// actually ridden.
//
// Paid on the first finished ride rather than on the sign-up, because an
// install is not a rider and an invite code that pays on redemption is a
// code that gets posted in a group chat. The key is the new rider, not the
// ride, so it can pay exactly once per person who ever joins -- which is what
// makes it un-farmable rather than merely capped.
//
// ponytail: the ride's owner is treated as who brought them, because no
// invite in this product carries a person -- a ride's code belongs to the
// ride and a club's to the club. It is right nearly always (somebody's first
// ride is somebody else's ride) and cheap to correct later by putting an
// inviter on ride_members.
func (s *Service) invites(ctx context.Context, rideID, ownerID uuid.UUID, rode []sqlcdb.ListRideRespectRowsRow) {
	for _, r := range rode {
		if r.UserID == ownerID {
			continue
		}
		n, err := s.q.CountEndedRidesFor(ctx, r.UserID)
		if err != nil {
			s.log.ErrorContext(ctx, "respect: ended rides", "user_id", r.UserID, "err", err)
			continue
		}
		if n != 1 {
			continue
		}
		s.Award(ctx, ownerID, domain.RespectInvite, InviteKey(r.UserID))
	}
}

func overLimit(maxSpeed *float64) bool {
	return maxSpeed != nil && *maxSpeed > domain.BoardSpeedCeilingMs
}

// --- reading --------------------------------------------------------------

// Profile is what a rider has: the total, the badges, and the breakdown that
// answers "where did this come from".
type Profile struct {
	Respect int
	Novice  bool
	BoardIn bool
	Badges  []sqlcdb.Badge
	// Live events per kind. The transparency: a score nobody can account for
	// is a score people assume is rigged.
	Counts map[string]int
}

func (s *Service) Profile(ctx context.Context, userID uuid.UUID) (Profile, error) {
	u, err := s.q.GetUser(ctx, userID)
	if errors.Is(err, pgx.ErrNoRows) {
		return Profile{}, domain.E(domain.ErrNotFound, domain.ReasonUserNotFound, "user")
	}
	if err != nil {
		return Profile{}, err
	}
	badges, err := s.q.ListBadges(ctx, userID)
	if err != nil {
		return Profile{}, err
	}
	rows, err := s.q.CountRespectByKind(ctx, userID)
	if err != nil {
		return Profile{}, err
	}
	counts := make(map[string]int, len(rows))
	for _, r := range rows {
		counts[r.Kind] = int(r.Count)
	}
	return Profile{
		Respect: int(u.Respect),
		Novice:  u.Novice,
		BoardIn: u.BoardOptIn,
		Badges:  badges,
		Counts:  counts,
	}, nil
}

// Events is the rider's own ledger, revoked rows included: "why did I lose
// five points" is exactly the question it answers.
func (s *Service) Events(ctx context.Context, userID uuid.UUID, limit int) ([]sqlcdb.RespectEvent, error) {
	if limit <= 0 || limit > domain.RespectPage {
		limit = domain.RespectPage
	}
	return s.q.ListRespectEvents(ctx, sqlcdb.ListRespectEventsParams{
		UserID: userID,
		Limit:  int32(limit),
	})
}

// SetPrefs is the two switches a rider owns: whether they are new, and
// whether they are on the public board.
func (s *Service) SetPrefs(ctx context.Context, userID uuid.UUID, novice, boardIn *bool) (sqlcdb.User, error) {
	return s.q.SetUserBoardPrefs(ctx, sqlcdb.SetUserBoardPrefsParams{
		ID:         userID,
		Novice:     novice,
		BoardOptIn: boardIn,
	})
}

// --- the boards -----------------------------------------------------------

// Entry is one rider on one board, on the two axes there are.
type Entry struct {
	UserID      uuid.UUID
	Username    string
	DisplayName string
	AvatarURL   *string
	Respect     int
	Novice      bool
	DistanceM   int64
	DurationS   int64
	Rides       int
	// Rides left out because they went past the ceiling. Shown, not hidden:
	// a rider whose own history disagrees with the board deserves to know why.
	ExcludedRides int
	// 0..100, or nil when nothing this month carried a score. Nil rather than
	// nought, which would read as the worst month anybody ever had.
	Smoothness *float64
	Badges     []string
}

// Month is a calendar month in UTC, which is what the board's boundaries are.
type Month struct {
	Year  int
	Month time.Month
}

// ParseMonth reads "2026-09". Empty means the month that is running.
func ParseMonth(s string) (Month, error) {
	if s == "" {
		now := time.Now().UTC()
		return Month{now.Year(), now.Month()}, nil
	}
	t, err := time.Parse("2006-01", s)
	if err != nil {
		return Month{}, domain.E(domain.ErrInvalid, domain.ReasonBoardMonth, "month")
	}
	return Month{t.Year(), t.Month()}, nil
}

func (m Month) bounds() (time.Time, time.Time) {
	start := time.Date(m.Year, m.Month, 1, 0, 0, 0, 0, time.UTC)
	return start, start.AddDate(0, 1, 0)
}

func (m Month) String() string { return fmt.Sprintf("%04d-%02d", m.Year, int(m.Month)) }

// ClubBoard is a month of one club on two axes, and there is no third.
//
// Ordered by distance because the query has to be ordered by something; the
// app sorts by whichever axis the rider picked, which is a pure function on
// its side and a tested one. A club has at most domain.MaxClubMembers rows,
// so sending the month whole and letting the phone flip axes costs one
// request rather than two.
func (s *Service) ClubBoard(ctx context.Context, userID, clubID uuid.UUID, m Month) ([]Entry, error) {
	// Membership is the authorisation: a club board is for the club.
	if _, err := s.q.GetClubMember(ctx, sqlcdb.GetClubMemberParams{
		ClubID: clubID,
		UserID: userID,
	}); errors.Is(err, pgx.ErrNoRows) {
		return nil, domain.E(domain.ErrForbidden, domain.ReasonNotClubMember, "not a club member")
	} else if err != nil {
		return nil, err
	}

	since, until := m.bounds()
	rows, err := s.q.ClubBoard(ctx, sqlcdb.ClubBoardParams{
		ClubID:       clubID,
		Since:        since,
		Until:        until,
		SpeedCeiling: domain.BoardSpeedCeilingMs,
	})
	if err != nil {
		return nil, err
	}

	out := make([]Entry, 0, len(rows))
	ids := make([]uuid.UUID, 0, len(rows))
	for _, r := range rows {
		out = append(out, Entry{
			UserID:        r.ID,
			Username:      r.Username,
			DisplayName:   r.DisplayName,
			AvatarURL:     r.AvatarUrl,
			Respect:       int(r.Respect),
			Novice:        r.Novice,
			DistanceM:     r.DistanceM,
			DurationS:     r.DurationS,
			Rides:         int(r.Rides),
			ExcludedRides: int(r.ExcludedRides),
			Smoothness:    smoothness(r.ScoreWeight, r.ScoredM),
		})
		ids = append(ids, r.ID)
	}
	return s.withBadges(ctx, out, ids)
}

// PublicBoard is the opt-in one. Riders who never tapped the switch are
// absent from the query, not filtered out of its result.
//
// ponytail: one board for everybody rather than one per city, because there
// is no city on a user and asking for one is a KVKK conversation for a
// feature nobody has asked for yet. When cities arrive, this takes a city and
// the query takes one more WHERE.
func (s *Service) PublicBoard(ctx context.Context, m Month, limit int) ([]Entry, error) {
	if limit <= 0 || limit > 100 {
		limit = 50
	}
	since, until := m.bounds()
	rows, err := s.q.PublicBoard(ctx, sqlcdb.PublicBoardParams{
		Since:        since,
		Until:        until,
		SpeedCeiling: domain.BoardSpeedCeilingMs,
		Lim:          int32(limit),
	})
	if err != nil {
		return nil, err
	}
	out := make([]Entry, 0, len(rows))
	ids := make([]uuid.UUID, 0, len(rows))
	for _, r := range rows {
		out = append(out, Entry{
			UserID:      r.ID,
			Username:    r.Username,
			DisplayName: r.DisplayName,
			AvatarURL:   r.AvatarUrl,
			Respect:     int(r.Respect),
			Novice:      r.Novice,
			DistanceM:   r.DistanceM,
			DurationS:   r.DurationS,
			Rides:       int(r.Rides),
			Smoothness:  smoothness(r.ScoreWeight, r.ScoredM),
		})
		ids = append(ids, r.ID)
	}
	return s.withBadges(ctx, out, ids)
}

// MonthRow is one of the rider's own months. The default view, because the
// table somebody should be compared against first is the one they were on
// last March.
type MonthRow struct {
	Month         string
	DistanceM     int64
	DurationS     int64
	Rides         int
	ExcludedRides int
	Smoothness    *float64
}

func (s *Service) MyMonths(ctx context.Context, userID uuid.UUID) ([]MonthRow, error) {
	since := time.Now().UTC().AddDate(0, -domain.BoardMonths, 0)
	rows, err := s.q.MyBoardMonths(ctx, sqlcdb.MyBoardMonthsParams{
		UserID:       userID,
		Since:        time.Date(since.Year(), since.Month(), 1, 0, 0, 0, 0, time.UTC),
		SpeedCeiling: domain.BoardSpeedCeilingMs,
	})
	if err != nil {
		return nil, err
	}
	out := make([]MonthRow, 0, len(rows))
	for _, r := range rows {
		out = append(out, MonthRow{
			Month:         r.Month.UTC().Format("2006-01"),
			DistanceM:     r.DistanceM,
			DurationS:     r.DurationS,
			Rides:         int(r.Rides),
			ExcludedRides: int(r.ExcludedRides),
			Smoothness:    smoothness(r.ScoreWeight, r.ScoredM),
		})
	}
	return out, nil
}

// smoothness finishes the distance-weighted average the query left in halves.
// No scored metres means no score, which is not the same as nought.
func smoothness(weight float64, scoredM int64) *float64 {
	if scoredM <= 0 {
		return nil
	}
	v := weight / float64(scoredM)
	return &v
}

// withBadges fills in everyone's badges in one read rather than one per row.
// A badge is worth more on a board than in a profile: it is the only thing
// there that says what somebody did rather than how much.
func (s *Service) withBadges(ctx context.Context, entries []Entry, ids []uuid.UUID) ([]Entry, error) {
	if len(ids) == 0 {
		return entries, nil
	}
	rows, err := s.q.ListBadgesForUsers(ctx, ids)
	if err != nil {
		return nil, err
	}
	byUser := make(map[uuid.UUID][]string, len(ids))
	for _, r := range rows {
		byUser[r.UserID] = append(byUser[r.UserID], r.Badge)
	}
	for i := range entries {
		entries[i].Badges = byUser[entries[i].UserID]
	}
	return entries, nil
}

func (s *Service) inTx(ctx context.Context, fn func(q *sqlcdb.Queries) error) error {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if err := fn(sqlcdb.New(tx)); err != nil {
		return err
	}
	return tx.Commit(ctx)
}
