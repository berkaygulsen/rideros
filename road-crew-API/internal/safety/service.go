// Package safety is what happens when a rider stops moving and nobody knows.
//
// Four things, and they are one story:
//
//   - the ladder. An alert does not go to "everyone", it climbs: the riders
//     on this ride, then the clubs this rider belongs to, then the numbers
//     they wrote down. A minute per rung, and the first answer stops it. The
//     climb is a table and a ticker rather than a goroutine's local state,
//     because the one thing an escalation may not do is stop because the
//     server was restarted between the second rung and the third.
//
//   - the solo case. Today's SOS goes to the members of a ride, which for a
//     rider who set off alone is nobody at all -- the exact situation the
//     feature exists for. The ladder above is the fix: rung zero is empty and
//     sixty seconds later the alert is at the club.
//
//   - the black box. The minute before it went quiet, written down only when
//     something happens. A ride where nothing goes wrong leaves no telemetry
//     on this server at all.
//
//   - the follow link. Selin's mother will not install an app; she will tap a
//     link. So the link has to carry its own safety: unguessable, short-lived,
//     killable, and stored as a hash so a dump of the table hands out nothing.
//
// What is deliberately absent: blood group, allergies, medication. Those are
// health data under KVKK art. 6 and the moment they matter is a stranger
// reading them off the screen of the phone lying next to the rider, which
// needs no server. They stay in the phone's keychain. The only ICE data here
// is the contact list, because the ladder runs on this side and cannot ring
// somebody it has never heard of.
package safety

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"log/slog"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/road-crew/api/internal/db/sqlcdb"
	"github.com/road-crew/api/internal/domain"
	"github.com/road-crew/api/internal/location"
	"github.com/road-crew/api/internal/push"
	"github.com/road-crew/api/internal/respect"
	"github.com/road-crew/api/internal/user"
)

// Deps are the collaborators. Live and Push are optional the way they are
// everywhere else in this codebase: without them an alert is still recorded
// and still climbs, it just reaches nobody -- which is what unit tests want
// and what a degraded server should do rather than refuse the SOS.
type Deps struct {
	Pool  *pgxpool.Pool
	Users *user.Service
	Live  *location.Service
	Push  *push.Service
	// Optional: without it an answered alert still stops the ladder, the
	// rider who answered it simply earns nothing.
	Respect *respect.Service
	// Where the follow page lives, e.g. https://rideros.com.tr. The token is
	// appended to it and the result is what the rider shares.
	FollowBaseURL string
	Log           *slog.Logger
}

type Service struct {
	pool    *pgxpool.Pool
	q       *sqlcdb.Queries
	users   *user.Service
	live    *location.Service
	push    *push.Service
	respect *respect.Service
	baseURL string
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
		live:    d.Live,
		push:    d.Push,
		respect: d.Respect,
		baseURL: strings.TrimRight(d.FollowBaseURL, "/"),
		log:     d.Log,
	}
}

// --- emergency contacts ---------------------------------------------------

type ContactInput struct {
	Name     string
	Phone    string
	Relation string
	// Set when the contact is also a rider here, which turns the last rung
	// from an SMS this server cannot send into a push it can.
	ContactID *uuid.UUID
}

func (s *Service) ListContacts(ctx context.Context, userID uuid.UUID) ([]sqlcdb.EmergencyContact, error) {
	return s.q.ListEmergencyContacts(ctx, userID)
}

func (s *Service) AddContact(ctx context.Context, userID uuid.UUID, in ContactInput) (sqlcdb.EmergencyContact, error) {
	name := strings.TrimSpace(in.Name)
	phone := strings.TrimSpace(in.Phone)
	if name == "" || len([]rune(name)) > domain.MaxContactName {
		return sqlcdb.EmergencyContact{}, domain.E(domain.ErrInvalid, domain.ReasonInvalidField, "name")
	}
	// Deliberately not parsed as E.164. A rider typing their mother's number
	// in gloves at a petrol station gets the spaces and the leading zero
	// wrong in a dozen ways, and refusing "0532 111 22 33" is how a safety
	// feature ends up switched off. The phone dials whatever is stored.
	if len(phone) < 3 || len(phone) > domain.MaxContactPhone {
		return sqlcdb.EmergencyContact{}, domain.E(domain.ErrInvalid, domain.ReasonInvalidField, "phone")
	}
	relation := strings.TrimSpace(in.Relation)
	if len([]rune(relation)) > domain.MaxContactRelation {
		return sqlcdb.EmergencyContact{}, domain.E(domain.ErrInvalid, domain.ReasonInvalidField, "relation")
	}

	n, err := s.q.CountEmergencyContacts(ctx, userID)
	if err != nil {
		return sqlcdb.EmergencyContact{}, err
	}
	if int(n) >= domain.MaxEmergencyContacts {
		return sqlcdb.EmergencyContact{}, domain.E(domain.ErrConflict, domain.ReasonContactLimit, "too many emergency contacts")
	}

	return s.q.CreateEmergencyContact(ctx, sqlcdb.CreateEmergencyContactParams{
		UserID:    userID,
		Name:      name,
		Phone:     phone,
		Relation:  relation,
		ContactID: in.ContactID,
		Position:  n,
	})
}

type ContactPatch struct {
	Name     *string
	Phone    *string
	Relation *string
	Position *int32
}

func (s *Service) UpdateContact(ctx context.Context, userID, contactID uuid.UUID, p ContactPatch) (sqlcdb.EmergencyContact, error) {
	if p.Name != nil {
		trimmed := strings.TrimSpace(*p.Name)
		if trimmed == "" || len([]rune(trimmed)) > domain.MaxContactName {
			return sqlcdb.EmergencyContact{}, domain.E(domain.ErrInvalid, domain.ReasonInvalidField, "name")
		}
		p.Name = &trimmed
	}
	if p.Phone != nil {
		trimmed := strings.TrimSpace(*p.Phone)
		if len(trimmed) < 3 || len(trimmed) > domain.MaxContactPhone {
			return sqlcdb.EmergencyContact{}, domain.E(domain.ErrInvalid, domain.ReasonInvalidField, "phone")
		}
		p.Phone = &trimmed
	}
	if p.Relation != nil && len([]rune(*p.Relation)) > domain.MaxContactRelation {
		return sqlcdb.EmergencyContact{}, domain.E(domain.ErrInvalid, domain.ReasonInvalidField, "relation")
	}

	row, err := s.q.UpdateEmergencyContact(ctx, sqlcdb.UpdateEmergencyContactParams{
		ID:       contactID,
		UserID:   userID,
		Name:     p.Name,
		Phone:    p.Phone,
		Relation: p.Relation,
		Position: p.Position,
	})
	// Somebody else's contact and a contact that never existed are the same
	// answer on purpose: a 404 tells a prober nothing about whose it is.
	if errors.Is(err, pgx.ErrNoRows) {
		return sqlcdb.EmergencyContact{}, domain.E(domain.ErrNotFound, domain.ReasonContactNotFound, "contact")
	}
	return row, err
}

func (s *Service) DeleteContact(ctx context.Context, userID, contactID uuid.UUID) error {
	n, err := s.q.DeleteEmergencyContact(ctx, sqlcdb.DeleteEmergencyContactParams{
		ID:     contactID,
		UserID: userID,
	})
	if err != nil {
		return err
	}
	if n == 0 {
		return domain.E(domain.ErrNotFound, domain.ReasonContactNotFound, "contact")
	}
	return nil
}

// --- the ladder -----------------------------------------------------------

type RaiseInput struct {
	// Absent for a rider who is not on a ride at all -- which is not an edge
	// case, it is the commute.
	RideID *uuid.UUID
	Source string
	Lat    *float64
	Lng    *float64
	Note   string
	// The minute before it went quiet, sent with the alert rather than after
	// it: a phone that is about to be underneath a motorcycle gets one
	// request, not two.
	BlackBox json.RawMessage
}

// Raise opens an alert and sends the first rung.
//
// There is no throttle here, unlike the ride SOS this sits next to. That is
// deliberate: the ride SOS is a button a rider can lean on, and a second
// press within thirty seconds is a glove, not a second emergency. An alert
// from this path has already survived a sixty-second countdown on the phone
// with a cancel button the size of a fist, and refusing the second one would
// mean refusing the real one after a cancelled false alarm.
func (s *Service) Raise(ctx context.Context, userID uuid.UUID, in RaiseInput) (sqlcdb.SosAlert, error) {
	if in.Source == "" {
		in.Source = domain.SOSSourceManual
	}
	if !domain.ValidSOSSource(in.Source) {
		return sqlcdb.SosAlert{}, domain.E(domain.ErrInvalid, domain.ReasonInvalidField, "source")
	}
	lat, lng := in.Lat, in.Lng
	if lat != nil && lng != nil {
		if err := (location.Point{Lat: *lat, Lng: *lng}).Validate(); err != nil {
			return sqlcdb.SosAlert{}, err
		}
	}
	// No fix from a phone that has just hit the ground: fall back to wherever
	// the group last saw them, which is better than a map with no pin.
	if (lat == nil || lng == nil) && in.RideID != nil && s.live != nil {
		if state, found, err := s.live.Get(ctx, *in.RideID, userID); err == nil && found {
			lat, lng = &state.Lat, &state.Lng
		}
	}

	alert, err := s.q.CreateSOSAlert(ctx, sqlcdb.CreateSOSAlertParams{
		UserID: userID,
		RideID: in.RideID,
		Source: in.Source,
		Lat:    lat,
		Lng:    lng,
		Note:   truncateRunes(strings.TrimSpace(in.Note), 500),
		StageS: int32(domain.SOSStageInterval / time.Second),
	})
	if err != nil {
		return sqlcdb.SosAlert{}, err
	}

	if len(in.BlackBox) > 0 {
		// A failed recording must never fail the alert: the rider is on the
		// floor and the insurance paperwork can wait.
		if _, err := s.StoreBlackBox(ctx, userID, &alert.ID, in.RideID, in.BlackBox); err != nil {
			s.log.WarnContext(ctx, "black box", "alert_id", alert.ID, "err", err)
		}
	}

	s.sendStage(ctx, alert, domain.SOSStageGroup)
	return alert, nil
}

// Ack is somebody on one of the rungs saying they are coming. The climb
// stops: twenty more phones buzzing helps nobody once help is on its way.
func (s *Service) Ack(ctx context.Context, userID, alertID uuid.UUID) (sqlcdb.SosAlert, error) {
	row, err := s.q.AckSOSAlert(ctx, sqlcdb.AckSOSAlertParams{ID: alertID, AckedBy: &userID})
	if errors.Is(err, pgx.ErrNoRows) {
		return s.closedOrMissing(ctx, alertID)
	}
	if err != nil {
		return sqlcdb.SosAlert{}, err
	}
	s.broadcast(ctx, row, "sos_ack", map[string]any{"acked_by": userID})
	// The rider is the one person who needs to know somebody answered, and
	// the one person the alert never went to.
	s.notifyUser(ctx, row.UserID, push.Notification{
		Kind:     push.KindSOSAck,
		Subject:  s.nameOf(ctx, userID),
		Priority: "high",
		Data:     map[string]any{"type": "sos_ack", "alert_id": row.ID.String()},
	})
	// The largest single award in the product, and the one rule it needs:
	// not your own alert. Without that check a rider could raise an SOS on a
	// forecourt and answer it from the same phone. The query above already
	// refuses a second ack, so the alert can only ever pay one person, and
	// the source key means that person is paid once.
	if s.respect != nil && userID != row.UserID {
		s.respect.Award(ctx, userID, domain.RespectSOSHelp, respect.SOSKey(row.ID))
	}
	return row, nil
}

// Resolve is the rider themselves: "I am fine." Only they can say it, which
// is why the query filters on user_id rather than trusting a check up here.
func (s *Service) Resolve(ctx context.Context, userID, alertID uuid.UUID) (sqlcdb.SosAlert, error) {
	row, err := s.q.ResolveSOSAlert(ctx, sqlcdb.ResolveSOSAlertParams{ID: alertID, UserID: userID})
	if errors.Is(err, pgx.ErrNoRows) {
		return s.closedOrMissing(ctx, alertID)
	}
	if err != nil {
		return sqlcdb.SosAlert{}, err
	}
	// Everyone who was told has to be told it is over, or the next real one
	// is met with "he did this last week too".
	s.broadcast(ctx, row, "sos_clear", nil)
	s.fanOut(ctx, row, push.Notification{
		Kind:    push.KindSOSClear,
		Subject: s.nameOf(ctx, row.UserID),
		Data:    map[string]any{"type": "sos_clear", "alert_id": row.ID.String()},
	})
	return row, nil
}

// closedOrMissing tells apart "there is no such alert" from "somebody already
// dealt with it". The second is good news and the screen says so rather than
// showing an error.
func (s *Service) closedOrMissing(ctx context.Context, alertID uuid.UUID) (sqlcdb.SosAlert, error) {
	row, err := s.q.GetSOSAlert(ctx, alertID)
	if errors.Is(err, pgx.ErrNoRows) {
		return sqlcdb.SosAlert{}, domain.E(domain.ErrNotFound, domain.ReasonAlertNotFound, "alert")
	}
	if err != nil {
		return sqlcdb.SosAlert{}, err
	}
	return row, domain.E(domain.ErrConflict, domain.ReasonAlertClosed, "alert already answered")
}

func (s *Service) Recent(ctx context.Context, userID uuid.UUID, limit int32) ([]sqlcdb.SosAlert, error) {
	if limit <= 0 || limit > 50 {
		limit = 20
	}
	return s.q.ListRecentSOSAlerts(ctx, sqlcdb.ListRecentSOSAlertsParams{UserID: userID, Limit: limit})
}

// Run climbs the ladder for alerts whose rung has come due.
//
// A ticker over a table rather than a timer per alert: timers die with the
// process, and an escalation that stops because a deploy happened is worse
// than no escalation, because the rider believed it was running.
func (s *Service) Run(ctx context.Context) {
	t := time.NewTicker(domain.SOSSweep)
	defer t.Stop()
	// Everything in this product that dies by the calendar rather than by
	// something happening dies on this one ticker. Nothing about a second one
	// would be better, and a second one is a second thing to forget.
	purge := time.NewTicker(24 * time.Hour)
	defer purge.Stop()
	// Once at boot, so a service that is restarted daily still sweeps.
	s.purge(ctx)
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
			if err := s.sweep(ctx); err != nil {
				s.log.WarnContext(ctx, "sos sweep", "err", err)
			}
		case <-purge.C:
			s.purge(ctx)
		}
	}
}

// purge deletes what has run out of time.
//
// Four unrelated tables on one clock. They are unrelated by subject -- a dead
// follow link, a two-year-old crash recording, a form somebody filled in on
// the website, a ticket a phone asked for and never used -- and identical in
// shape: one DELETE with a date in it, none of it urgent to the hour, none of
// it able to fail in a way the next pass does not fix. A failure is logged and
// the pass carries on, because a purge that stops at the first warning is a
// purge that quietly stops.
func (s *Service) purge(ctx context.Context) {
	if _, err := s.q.DeleteExpiredFollowLinks(ctx, domain.FollowPurgeGraceDays); err != nil {
		s.log.WarnContext(ctx, "purge follow links", "err", err)
	}
	if _, err := s.q.DeleteOldBlackBoxes(ctx, days(domain.BlackBoxRetention)); err != nil {
		s.log.WarnContext(ctx, "purge black boxes", "err", err)
	}
	// The website's inbox, swept here rather than in a loop of its own: see
	// the comment above. Nothing in this package reads it and nothing ever
	// will -- it is here because this is the housekeeping tick.
	if _, err := s.q.DeleteOldApplications(ctx, days(domain.ApplicationRetention)); err != nil {
		s.log.WarnContext(ctx, "purge applications", "err", err)
	}
	if _, err := s.q.DeleteExpiredWSTickets(ctx); err != nil {
		s.log.WarnContext(ctx, "purge ws tickets", "err", err)
	}
}

// days rounds a retention down to whole days, which is the unit the DELETEs
// take: nothing here is decided to the hour.
func days(d time.Duration) int32 { return int32(d / (24 * time.Hour)) }

func (s *Service) sweep(ctx context.Context) error {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	q := s.q.WithTx(tx)

	// SKIP LOCKED: two API instances sweeping in the same second take
	// different rows rather than both sending the club tier.
	due, err := q.ListDueSOSAlerts(ctx, domain.SOSSweepBatch)
	if err != nil {
		return err
	}

	advanced := make([]sqlcdb.SosAlert, 0, len(due))
	for _, alert := range due {
		stage := alert.Stage + 1
		var next *time.Time
		if int(stage) < domain.SOSStageDone {
			at := time.Now().Add(domain.SOSStageInterval)
			next = &at
		}
		row, err := q.AdvanceSOSAlert(ctx, sqlcdb.AdvanceSOSAlertParams{
			ID:     alert.ID,
			Stage:  stage,
			NextAt: next,
		})
		if errors.Is(err, pgx.ErrNoRows) {
			// Answered between the select and the update. Nothing to send.
			continue
		}
		if err != nil {
			return err
		}
		advanced = append(advanced, row)
	}
	if err := tx.Commit(ctx); err != nil {
		return err
	}

	// Sending happens after the commit, so a push that hangs cannot hold a
	// row lock, and a crashed process re-sends at worst one rung rather than
	// losing it.
	for _, row := range advanced {
		s.sendStage(ctx, row, int(row.Stage))
	}
	return nil
}

// sendStage is one rung.
func (s *Service) sendStage(ctx context.Context, alert sqlcdb.SosAlert, stage int) {
	name := s.nameOf(ctx, alert.UserID)
	n := push.Notification{
		Kind:     push.KindSOS,
		Subject:  name,
		Priority: "high",
		Data: map[string]any{
			"type":     "sos",
			"alert_id": alert.ID.String(),
			"user_id":  alert.UserID.String(),
			"stage":    stage,
			// Where they are, for the recipient's map. Only ever sent to
			// people this rung has decided to tell.
			"lat": alert.Lat,
			"lng": alert.Lng,
		},
	}
	if alert.RideID != nil {
		n.RideID = alert.RideID
	}

	switch stage {
	case domain.SOSStageGroup:
		// The live map first: a rider with the screen open sees it before any
		// push service has finished thinking about it.
		s.broadcast(ctx, alert, "sos", map[string]any{
			"user_id": alert.UserID,
			"name":    name,
			"lat":     alert.Lat,
			"lng":     alert.Lng,
			"note":    alert.Note,
			"source":  alert.Source,
		})
		if alert.RideID != nil && s.push != nil {
			s.background(ctx, func(bg context.Context) {
				s.push.NotifyRide(bg, *alert.RideID, alert.UserID, n)
			})
		}
	case domain.SOSStageClub:
		s.notifyClubs(ctx, alert, n)
	case domain.SOSStageContacts:
		s.notifyContacts(ctx, alert, n)
	default:
		// The volunteer rungs, 5 km then 15 km. They do not take `n`: the
		// notification above carries the casualty's coordinates, and a
		// stranger is the one recipient who must not have them. See angels.go.
		if radiusKM, ok := domain.AngelRadiusKM(stage); ok {
			s.notifyAngels(ctx, alert, radiusKM)
		}
	}
}

// notifyClubs wakes every club the rider belongs to.
//
// Still the second rung and still before the volunteer pool that now sits
// above it: club mates already know this rider, already ride these roads and
// do not need to be told who is on the floor. Strangers are rung 4, once this
// one and the emergency contacts have had their minute -- see angels.go.
func (s *Service) notifyClubs(ctx context.Context, alert sqlcdb.SosAlert, n push.Notification) {
	if s.push == nil {
		return
	}
	clubs, err := s.q.ListUserClubIDs(ctx, alert.UserID)
	if err != nil {
		s.log.WarnContext(ctx, "sos clubs", "alert_id", alert.ID, "err", err)
		return
	}
	s.background(ctx, func(bg context.Context) {
		for _, clubID := range clubs {
			s.push.NotifyClub(bg, clubID, alert.UserID, n)
		}
	})
}

// notifyContacts is the last rung.
//
// ponytail: an emergency contact who has a Rider OS account gets a push; one
// who does not gets nothing from this server, because there is no SMS
// provider configured anywhere in this codebase and inventing one here would
// be a sixth thing to operate.
//
// This is a real gap and worth naming precisely rather than papering over.
// The phone does not close it either: it could open an SMS composer, but a
// composer needs a thumb on "send", and the rider this rung exists for does
// not have one -- and putting it on screen would cover the one button that
// must never be covered. So what a contact without an account gets today is
// a phone call from whoever on the earlier rungs answered, using the number
// on the rider's own card.
//
// The upgrade is a provider (Netgsm, Twilio) behind a Messenger interface
// with one method. Every caller here is already shaped for it: the contact
// rows carry the number, and this function already knows which of them it
// could not reach.
func (s *Service) notifyContacts(ctx context.Context, alert sqlcdb.SosAlert, n push.Notification) {
	contacts, err := s.q.ListEmergencyContacts(ctx, alert.UserID)
	if err != nil {
		s.log.WarnContext(ctx, "sos contacts", "alert_id", alert.ID, "err", err)
		return
	}
	reachable := 0
	for _, c := range contacts {
		if c.ContactID == nil || s.push == nil {
			continue
		}
		reachable++
		contactID := *c.ContactID
		s.background(ctx, func(bg context.Context) {
			s.push.NotifyUser(bg, contactID, n)
		})
	}
	// Worth a log line: it is the difference between "the ladder ran" and
	// "the ladder ran and reached nobody", and only the second is a bug
	// report worth having.
	s.log.InfoContext(ctx, "sos contacts tier",
		"alert_id", alert.ID,
		"contacts", len(contacts),
		"reachable", reachable,
	)
}

// fanOut repeats a notification to everyone an alert has already reached, so
// the all-clear lands wherever the alarm did.
func (s *Service) fanOut(ctx context.Context, alert sqlcdb.SosAlert, n push.Notification) {
	if s.push == nil {
		return
	}
	if alert.RideID != nil {
		rideID := *alert.RideID
		s.background(ctx, func(bg context.Context) { s.push.NotifyRide(bg, rideID, alert.UserID, n) })
	}
	if alert.Stage >= domain.SOSStageClub {
		s.notifyClubs(ctx, alert, n)
	}
	if alert.Stage >= domain.SOSStageContacts {
		s.notifyContacts(ctx, alert, n)
	}
	if alert.Stage >= domain.SOSStageAngels {
		s.notifyPingedAngels(ctx, alert, n)
	}
}

// notifyPingedAngels repeats a notification to the volunteers this alert
// woke. Only the all-clear uses it, and it is the reason the ping table is
// worth keeping: a volunteer who turned their bike round for somebody who
// turned out to be fine and was never told rides eight kilometres to an empty
// hard shoulder and never taps "I am coming" again.
func (s *Service) notifyPingedAngels(ctx context.Context, alert sqlcdb.SosAlert, n push.Notification) {
	if s.push == nil {
		return
	}
	ids, err := s.q.ListVolunteerPings(ctx, alert.ID)
	if err != nil {
		s.log.WarnContext(ctx, "sos angel clear", "alert_id", alert.ID, "err", err)
		return
	}
	// The all-clear carries no coordinates either; it is built from
	// KindSOSClear, whose Data is the alert id and nothing else.
	s.background(ctx, func(bg context.Context) {
		for _, id := range ids {
			s.push.NotifyUser(bg, id, n)
		}
	})
}

func (s *Service) broadcast(ctx context.Context, alert sqlcdb.SosAlert, kind string, extra map[string]any) {
	if s.live == nil || alert.RideID == nil {
		return
	}
	payload := map[string]any{"id": alert.ID, "created_at": alert.CreatedAt}
	for k, v := range extra {
		payload[k] = v
	}
	if err := s.live.PublishEvent(ctx, *alert.RideID, kind, payload); err != nil {
		s.log.WarnContext(ctx, "sos broadcast", "alert_id", alert.ID, "err", err)
	}
}

// background runs a fan-out after the handler has returned. The request
// context dies with the response; an SOS push must not.
func (s *Service) background(ctx context.Context, fn func(context.Context)) {
	bg, cancel := context.WithTimeout(context.WithoutCancel(ctx), 30*time.Second)
	go func() {
		defer cancel()
		fn(bg)
	}()
}

func (s *Service) notifyUser(ctx context.Context, userID uuid.UUID, n push.Notification) {
	if s.push == nil {
		return
	}
	s.background(ctx, func(bg context.Context) { s.push.NotifyUser(bg, userID, n) })
}

func (s *Service) nameOf(ctx context.Context, userID uuid.UUID) string {
	if s.users == nil {
		return ""
	}
	u, err := s.users.Get(ctx, userID)
	if err != nil {
		return ""
	}
	if u.DisplayName != "" {
		return u.DisplayName
	}
	return u.Username
}

// --- black box ------------------------------------------------------------

// Sample is one instant of the minute before a crash. Kept as a struct only
// to validate what arrives; it is stored as the jsonb it came in as.
type Sample struct {
	// Milliseconds before the alert, so a recording reads the same whatever
	// clock the phone had.
	T     int64    `json:"t"`
	Lat   *float64 `json:"lat,omitempty"`
	Lng   *float64 `json:"lng,omitempty"`
	Speed *float64 `json:"speed,omitempty"`
}

// StoreBlackBox writes down the ring buffer the phone was keeping.
func (s *Service) StoreBlackBox(ctx context.Context, userID uuid.UUID, alertID, rideID *uuid.UUID, raw json.RawMessage) (sqlcdb.BlackBox, error) {
	var samples []Sample
	if err := json.Unmarshal(raw, &samples); err != nil {
		return sqlcdb.BlackBox{}, domain.E(domain.ErrInvalid, domain.ReasonInvalidField, "samples")
	}
	if len(samples) == 0 {
		return sqlcdb.BlackBox{}, domain.E(domain.ErrInvalid, domain.ReasonInvalidField, "samples")
	}
	if len(samples) > domain.MaxBlackBoxSamples {
		return sqlcdb.BlackBox{}, domain.E(domain.ErrInvalid, domain.ReasonBlackBoxTooBig, "samples")
	}
	for _, sample := range samples {
		if sample.Lat == nil || sample.Lng == nil {
			continue
		}
		if err := (location.Point{Lat: *sample.Lat, Lng: *sample.Lng}).Validate(); err != nil {
			return sqlcdb.BlackBox{}, err
		}
	}
	// Re-marshalled rather than stored as it arrived: the struct is the
	// schema, and a client sending forty extra fields does not get to decide
	// what this table holds.
	clean, err := json.Marshal(samples)
	if err != nil {
		return sqlcdb.BlackBox{}, err
	}
	return s.q.InsertBlackBox(ctx, sqlcdb.InsertBlackBoxParams{
		AlertID: alertID,
		UserID:  userID,
		RideID:  rideID,
		Samples: clean,
	})
}

// ListBlackBoxes is a rider reading their own recordings, and nobody else's.
func (s *Service) ListBlackBoxes(ctx context.Context, userID uuid.UUID, rideID *uuid.UUID, limit int32) ([]sqlcdb.BlackBox, error) {
	if limit <= 0 || limit > 50 {
		limit = 20
	}
	return s.q.ListBlackBoxes(ctx, sqlcdb.ListBlackBoxesParams{
		UserID: userID,
		RideID: rideID,
		Limit:  limit,
	})
}

// --- follow links ---------------------------------------------------------

// Follow is a newly minted link. The token is returned exactly once, here:
// the database only ever holds its hash, so nothing can show it again.
type Follow struct {
	ID        uuid.UUID
	URL       string
	Token     string
	ExpiresAt time.Time
}

func (s *Service) CreateFollow(ctx context.Context, userID, rideID uuid.UUID, ttl time.Duration) (Follow, error) {
	if ttl <= 0 {
		ttl = domain.FollowDefaultTTL
	}
	if ttl > domain.FollowMaxTTL {
		return Follow{}, domain.E(domain.ErrInvalid, domain.ReasonInvalidField, "ttl_s")
	}

	raw := make([]byte, domain.FollowTokenBytes)
	if _, err := rand.Read(raw); err != nil {
		return Follow{}, err
	}
	token := base64.RawURLEncoding.EncodeToString(raw)
	sum := sha256.Sum256([]byte(token))

	row, err := s.q.CreateFollowLink(ctx, sqlcdb.CreateFollowLinkParams{
		UserID:    userID,
		RideID:    rideID,
		TokenHash: sum[:],
		TtlS:      int32(ttl / time.Second),
	})
	if err != nil {
		return Follow{}, err
	}
	return Follow{
		ID:        row.ID,
		URL:       s.baseURL + "/takip/" + token,
		Token:     token,
		ExpiresAt: row.ExpiresAt,
	}, nil
}

func (s *Service) ListFollows(ctx context.Context, userID uuid.UUID) ([]sqlcdb.FollowLink, error) {
	return s.q.ListFollowLinks(ctx, userID)
}

// RevokeFollow kills every link this rider has out on one ride.
//
// One button rather than a list with a cross beside each row: a rider in
// gloves who wants to stop being followed wants it to stop, not to work out
// which of three links their brother is holding. The ride's own status is the
// backstop -- an ended ride reports nothing whatever its links say -- but a
// rider who changes their mind halfway needs this to be immediate.
func (s *Service) RevokeFollow(ctx context.Context, userID, rideID uuid.UUID) error {
	n, err := s.q.RevokeRideFollowLinks(ctx, sqlcdb.RevokeRideFollowLinksParams{
		RideID: rideID,
		UserID: userID,
	})
	if err != nil {
		return err
	}
	if n == 0 {
		return domain.E(domain.ErrNotFound, domain.ReasonFollowNotFound, "follow link")
	}
	return nil
}

// FollowView is everything an anonymous browser is allowed to know.
//
// A display name, a title, one position and whether the journey is still
// running. No username to search for, no avatar, no history, no other rides,
// and nothing at all once the ride has ended -- which is the whole design:
// the link answers "did she get there?", not "where has she been?".
type FollowView struct {
	Name      string
	Title     string
	Status    string
	Lat       *float64
	Lng       *float64
	Speed     *float64
	At        *time.Time
	ExpiresAt time.Time
	// The ride is over. The page says so and stops polling.
	Finished bool
}

func (s *Service) Follow(ctx context.Context, token string) (FollowView, error) {
	// Hashing before the lookup means an invalid token costs the same as a
	// valid one and never reaches a log, an error message or a query plan.
	sum := sha256.Sum256([]byte(strings.TrimSpace(token)))
	row, err := s.q.GetFollowTarget(ctx, sum[:])
	if errors.Is(err, pgx.ErrNoRows) {
		// Expired, revoked and never-existed are one answer. A prober learns
		// nothing about which.
		return FollowView{}, domain.E(domain.ErrNotFound, domain.ReasonFollowNotFound, "follow link")
	}
	if err != nil {
		return FollowView{}, err
	}

	name := row.DisplayName
	if name == "" {
		name = row.Username
	}
	view := FollowView{
		Name:      name,
		Title:     row.Title,
		Status:    row.Status,
		ExpiresAt: row.ExpiresAt,
		Finished:  row.Status != domain.StatusLive,
	}
	// A finished ride keeps its last position off the page entirely. Where
	// somebody stopped is their home address about half the time.
	if view.Finished || s.live == nil {
		return view, nil
	}
	state, found, err := s.live.Get(ctx, row.RideID, row.UserID)
	if err != nil || !found {
		return view, nil
	}
	at := state.At
	view.Lat, view.Lng, view.At, view.Speed = &state.Lat, &state.Lng, &at, state.Speed
	return view, nil
}

// --- ride telemetry -------------------------------------------------------

type Telemetry struct {
	Score       int32
	HarshBrakes int32
	HarshAccels int32
	// The fastest the phone saw, in m/s. Optional, and never displayed
	// anywhere: it exists so that a ride which went past the national
	// ceiling can be kept off the monthly boards. Absent -- an older build,
	// or a ride with no speed samples -- leaves the column null, which the
	// boards read as "unjudged" rather than as "fast".
	MaxSpeedMs *float64
}

// SetTelemetry stores how a ride was ridden.
//
// The counts the score comes from never leave the phone; these four numbers
// are the whole of what the server learns about a rider's style, and they are
// only ever read back by the rider they belong to.
func (s *Service) SetTelemetry(ctx context.Context, userID, rideID uuid.UUID, in Telemetry) error {
	if in.Score < 0 || in.Score > 100 {
		return domain.E(domain.ErrInvalid, domain.ReasonInvalidField, "score")
	}
	if in.HarshBrakes < 0 || in.HarshAccels < 0 {
		return domain.E(domain.ErrInvalid, domain.ReasonInvalidField, "counts")
	}
	if err := s.q.SetRideTelemetry(ctx, sqlcdb.SetRideTelemetryParams{
		RideID:      rideID,
		UserID:      userID,
		SafetyScore: &in.Score,
		HarshBrakes: &in.HarshBrakes,
		HarshAccels: &in.HarshAccels,
	}); err != nil {
		return err
	}
	if in.MaxSpeedMs == nil {
		return nil
	}
	// Clamped rather than refused. A phone that reports 300 m/s has a broken
	// GPS, not a rider doing 1,080 km/h, and refusing the whole telemetry
	// payload over it would throw away a perfectly good score.
	v := *in.MaxSpeedMs
	if v < 0 {
		v = 0
	}
	if v > maxPlausibleSpeedMs {
		v = maxPlausibleSpeedMs
	}
	return s.q.SetRideMaxSpeed(ctx, sqlcdb.SetRideMaxSpeedParams{
		RideID:     rideID,
		UserID:     userID,
		MaxSpeedMs: &v,
	})
}

// maxPlausibleSpeedMs is the CHECK on the column: 200 m/s is 720 km/h, which
// no motorcycle and no phone on a motorcycle has ever done.
const maxPlausibleSpeedMs = 200.0

func (s *Service) Telemetry(ctx context.Context, userID, rideID uuid.UUID) (sqlcdb.GetRideTelemetryRow, error) {
	row, err := s.q.GetRideTelemetry(ctx, sqlcdb.GetRideTelemetryParams{RideID: rideID, UserID: userID})
	if errors.Is(err, pgx.ErrNoRows) {
		// No row is not an error: it is a ride from before this feature, or
		// one too short to score. Both read as "no score".
		return sqlcdb.GetRideTelemetryRow{}, nil
	}
	return row, err
}

// truncateRunes cuts on a character boundary, so a note ending in a Turkish
// ş, ğ or ı does not end in half a letter.
func truncateRunes(s string, max int) string {
	r := []rune(s)
	if len(r) <= max {
		return s
	}
	return string(r[:max])
}
