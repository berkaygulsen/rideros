package garage

import (
	"context"
	"time"

	"github.com/jackc/pgx/v5/pgtype"
	"github.com/road-crew/api/internal/db/sqlcdb"
	"github.com/road-crew/api/internal/domain"
	"github.com/road-crew/api/internal/push"
)

const (
	// How far ahead of a service a rider is warned. Five hundred kilometres
	// is about a fortnight of commuting: enough notice to book a slot, close
	// enough that it is still the same chain.
	leadM = 500_000
	// Paperwork is booked in weeks, not in kilometres. Two of them.
	leadDays = 14 * 24 * time.Hour
	// Hourly: none of this is urgent to the minute, and a tick that costs two
	// indexed queries has no business running every minute.
	tick = time.Hour
	// Per tick, so one stuck row cannot stall everything else.
	batch = 100
)

// Run warns riders about what is falling due, until ctx is cancelled.
//
// The threshold lives here rather than in the app because the app is not
// running: a rider whose muayene expires on Tuesday needs to hear about it
// whether or not they opened the garage screen that week. Each warning is
// claimed as it is sent, so one due date produces one push.
func (s *Service) Run(ctx context.Context) {
	t := time.NewTicker(tick)
	defer t.Stop()
	// Once at boot, so a restart is not a lost hour.
	s.sweep(ctx)
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
			s.sweep(ctx)
		}
	}
}

func (s *Service) sweep(ctx context.Context) {
	if s.push == nil {
		return
	}
	s.notifyDue(ctx)
	s.notifyIdle(ctx)
}

func (s *Service) notifyDue(ctx context.Context) {
	rows, err := s.q.ClaimDueBikeReminders(ctx, sqlcdb.ClaimDueBikeRemindersParams{
		Limit: batch,
		LeadM: leadM,
		Lead:  interval(leadDays),
	})
	if err != nil {
		s.log.WarnContext(ctx, "claim due reminders", "err", err)
		return
	}
	for _, row := range rows {
		// Paperwork and servicing read differently: one is a fine, the other
		// is a chain. The subject is the bike, because a rider with two bikes
		// needs to know which one.
		kind := push.KindServiceDue
		if isDocument(row.Kind) {
			kind = push.KindDocumentDue
		}
		s.push.NotifyUser(ctx, row.OwnerID, push.Notification{
			Kind:    kind,
			Subject: row.BikeName,
			Data: map[string]any{
				"type":    string(kind),
				"bike_id": row.BikeID.String(),
				// The app labels the item in the rider's own language, so the
				// wire carries the tag rather than a sentence.
				"reminder_kind": row.Kind,
			},
		})
	}
}

func (s *Service) notifyIdle(ctx context.Context) {
	bikes, err := s.q.ClaimIdleBikes(ctx, batch)
	if err != nil {
		s.log.WarnContext(ctx, "claim idle bikes", "err", err)
		return
	}
	for _, bike := range bikes {
		s.push.NotifyUser(ctx, bike.OwnerID, push.Notification{
			Kind:    push.KindBikeIdle,
			Subject: bike.Name,
			Data: map[string]any{
				"type":    string(push.KindBikeIdle),
				"bike_id": bike.ID.String(),
				"days":    bike.IdleDays,
			},
		})
	}
}

// isDocument separates the items that cost a fine from the ones that cost a
// part. Both are reminders; only one of them is a traffic stop.
func isDocument(kind string) bool {
	switch kind {
	case domain.ReminderInspection, domain.ReminderInsurance, domain.ReminderKasko, domain.ReminderMTV:
		return true
	}
	return false
}

func interval(d time.Duration) pgtype.Interval {
	return pgtype.Interval{Microseconds: d.Microseconds(), Valid: true}
}
