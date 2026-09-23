// Package garage is the bikes a rider owns: what they are, how far they have
// gone, what they still owe in service, what they have cost, and where they
// were left.
//
// Kilometres arrive on their own. When a ride ends, each rider's distance is
// written to their own active bike by ApplyRide, so the number a rider would
// otherwise forget to type is the one the reminders are measured against.
package garage

import (
	"context"
	"errors"
	"log/slog"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/road-crew/api/internal/db/sqlcdb"
	"github.com/road-crew/api/internal/domain"
	"github.com/road-crew/api/internal/push"
	"github.com/road-crew/api/internal/respect"
)

type Deps struct {
	Pool *pgxpool.Pool
	// Optional: without it the garage still works, only silently.
	Push *push.Service
	// Optional: without it service still gets recorded, it just earns
	// nothing. Unit tests run without it.
	Respect *respect.Service
	Log     *slog.Logger
}

type Service struct {
	pool    *pgxpool.Pool
	q       *sqlcdb.Queries
	push    *push.Service
	respect *respect.Service
	log     *slog.Logger
}

func New(d Deps) *Service {
	if d.Log == nil {
		d.Log = slog.Default()
	}
	return &Service{pool: d.Pool, q: sqlcdb.New(d.Pool), push: d.Push, respect: d.Respect, log: d.Log}
}

// Detail is one bike with everything a rider reads on its screen, and
// everything the logbook PDF is built from.
type Detail struct {
	Bike       sqlcdb.Bike
	Reminders  []sqlcdb.BikeReminder
	Expenses   []sqlcdb.BikeExpense
	ByYear     []sqlcdb.SumBikeExpensesByYearRow
	TotalMinor int64
}

// --- bikes ----------------------------------------------------------------

type CreateInput struct {
	Name      string
	Make      string
	Model     string
	Year      *int
	Plate     *string
	OdometerM int64
	PhotoURL  *string
}

// Create adds a bike. The first one a rider adds becomes the active one,
// because a garage of one with nothing active would silently drop every
// kilometre they ride.
func (s *Service) Create(ctx context.Context, userID uuid.UUID, in CreateInput) (Detail, error) {
	name, err := field("name", in.Name, true)
	if err != nil {
		return Detail{}, err
	}
	mk, err := field("make", in.Make, false)
	if err != nil {
		return Detail{}, err
	}
	model, err := field("model", in.Model, false)
	if err != nil {
		return Detail{}, err
	}
	year, err := year(in.Year)
	if err != nil {
		return Detail{}, err
	}
	plate, err := plate(in.Plate)
	if err != nil {
		return Detail{}, err
	}
	if in.OdometerM < 0 || in.OdometerM > domain.MaxOdometerM {
		return Detail{}, domain.E(domain.ErrInvalid, domain.ReasonInvalidField, "odometer_km")
	}

	existing, err := s.q.ListBikes(ctx, userID)
	if err != nil {
		return Detail{}, err
	}
	if len(existing) >= domain.MaxBikes {
		return Detail{}, domain.E(domain.ErrConflict, domain.ReasonBikeLimit, "garage is full")
	}

	var bike sqlcdb.Bike
	err = s.inTx(ctx, func(q *sqlcdb.Queries) error {
		var err error
		bike, err = q.CreateBike(ctx, sqlcdb.CreateBikeParams{
			OwnerID:   userID,
			Name:      name,
			Make:      mk,
			Model:     model,
			Year:      year,
			Plate:     plate,
			OdometerM: in.OdometerM,
			PhotoUrl:  in.PhotoURL,
			Active:    len(existing) == 0,
		})
		if err != nil {
			return err
		}
		// Seeded from today's odometer, not from zero: a bike added with
		// 40,000 km on it does not owe a chain service immediately.
		for _, d := range domain.DefaultReminders {
			interval := d.IntervalM
			odo := bike.OdometerM
			if _, err := q.CreateBikeReminder(ctx, sqlcdb.CreateBikeReminderParams{
				BikeID:    bike.ID,
				Kind:      d.Kind,
				IntervalM: &interval,
				LastDoneM: &odo,
			}); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		return Detail{}, err
	}
	return s.detail(ctx, bike)
}

func (s *Service) List(ctx context.Context, userID uuid.UUID) ([]Detail, error) {
	bikes, err := s.q.ListBikes(ctx, userID)
	if err != nil {
		return nil, err
	}
	// The list screen shows each bike's next service, so it needs the
	// reminders too. A garage holds at most MaxBikes, so this is a handful of
	// indexed reads, not a fan-out worth a join.
	out := make([]Detail, 0, len(bikes))
	for _, bike := range bikes {
		reminders, err := s.q.ListBikeReminders(ctx, bike.ID)
		if err != nil {
			return nil, err
		}
		out = append(out, Detail{Bike: bike, Reminders: reminders, Expenses: []sqlcdb.BikeExpense{}})
	}
	return out, nil
}

func (s *Service) Get(ctx context.Context, userID, bikeID uuid.UUID) (Detail, error) {
	bike, err := s.owned(ctx, userID, bikeID)
	if err != nil {
		return Detail{}, err
	}
	return s.detail(ctx, bike)
}

type UpdateInput struct {
	Name      *string
	Make      *string
	Model     *string
	Year      domain.Optional[int]
	Plate     domain.Optional[string]
	PhotoURL  domain.Optional[string]
	OdometerM *int64
	IdleDays  *int
}

// Update is the rider's own correction: a name, a plate that finally arrived,
// and the odometer, because the automatic figure only counts rides the app
// recorded. Riding to the shops with the phone in a pocket still happened.
func (s *Service) Update(ctx context.Context, userID, bikeID uuid.UUID, in UpdateInput) (Detail, error) {
	if _, err := s.owned(ctx, userID, bikeID); err != nil {
		return Detail{}, err
	}
	arg := sqlcdb.UpdateBikeParams{ID: bikeID}

	if in.Name != nil {
		v, err := field("name", *in.Name, true)
		if err != nil {
			return Detail{}, err
		}
		arg.Name = &v
	}
	if in.Make != nil {
		v, err := field("make", *in.Make, false)
		if err != nil {
			return Detail{}, err
		}
		arg.Make = &v
	}
	if in.Model != nil {
		v, err := field("model", *in.Model, false)
		if err != nil {
			return Detail{}, err
		}
		arg.Model = &v
	}
	if in.Year.Set {
		if in.Year.Value == nil {
			arg.ClearYear = true
		} else {
			v, err := year(in.Year.Value)
			if err != nil {
				return Detail{}, err
			}
			arg.Year = v
		}
	}
	if in.Plate.Set {
		if in.Plate.Value == nil {
			arg.ClearPlate = true
		} else {
			v, err := plate(in.Plate.Value)
			if err != nil {
				return Detail{}, err
			}
			arg.Plate = v
		}
	}
	if in.PhotoURL.Set {
		if in.PhotoURL.Value == nil {
			arg.ClearPhoto = true
		} else {
			arg.PhotoUrl = in.PhotoURL.Value
		}
	}
	if in.OdometerM != nil {
		if *in.OdometerM < 0 || *in.OdometerM > domain.MaxOdometerM {
			return Detail{}, domain.E(domain.ErrInvalid, domain.ReasonInvalidField, "odometer_km")
		}
		arg.OdometerM = in.OdometerM
	}
	if in.IdleDays != nil {
		if *in.IdleDays < 3 || *in.IdleDays > 365 {
			return Detail{}, domain.E(domain.ErrInvalid, domain.ReasonInvalidField, "idle_days")
		}
		v := int32(*in.IdleDays)
		arg.IdleDays = &v
	}

	bike, err := s.q.UpdateBike(ctx, arg)
	if err != nil {
		return Detail{}, err
	}
	return s.detail(ctx, bike)
}

// SetActive moves the kilometres to a different bike. Two statements in one
// transaction, because the partial unique index would reject the second one
// on its own.
func (s *Service) SetActive(ctx context.Context, userID, bikeID uuid.UUID) (Detail, error) {
	if _, err := s.owned(ctx, userID, bikeID); err != nil {
		return Detail{}, err
	}
	var bike sqlcdb.Bike
	err := s.inTx(ctx, func(q *sqlcdb.Queries) error {
		if err := q.ClearActiveBike(ctx, userID); err != nil {
			return err
		}
		var err error
		bike, err = q.SetActiveBike(ctx, bikeID)
		return err
	})
	if err != nil {
		return Detail{}, err
	}
	return s.detail(ctx, bike)
}

// Delete removes a bike and, by cascade, its reminders and its expense book.
// If it was the active one the garage is left with none, so the next ride
// banks nowhere until the rider picks one; that is better than guessing.
func (s *Service) Delete(ctx context.Context, userID, bikeID uuid.UUID) error {
	if _, err := s.owned(ctx, userID, bikeID); err != nil {
		return err
	}
	return s.q.DeleteBike(ctx, bikeID)
}

// SetParking remembers where the bike was left. The app sends it when a ride
// ends, and again whenever the rider taps "parked here".
//
// ponytail: the client sends the fix rather than the server taking it from
// the live track, because End clears that track before anything else could
// read it. Moving it server-side means reading the track before Persist.
func (s *Service) SetParking(ctx context.Context, userID, bikeID uuid.UUID, lat, lng float64) (Detail, error) {
	if _, err := s.owned(ctx, userID, bikeID); err != nil {
		return Detail{}, err
	}
	if lat < -90 || lat > 90 || lng < -180 || lng > 180 {
		return Detail{}, domain.E(domain.ErrInvalid, domain.ReasonInvalidField, "lat/lng")
	}
	bike, err := s.q.SetBikeParking(ctx, sqlcdb.SetBikeParkingParams{
		ID:        bikeID,
		ParkedLat: &lat,
		ParkedLng: &lng,
	})
	if err != nil {
		return Detail{}, err
	}
	return s.detail(ctx, bike)
}

// FuelInput is the three figures a range estimate is built from. Everything
// is optional: a rider who fills none of it in gets no range readout, which
// is better than a confident wrong number a hundred kilometres from a pump.
type FuelInput struct {
	TankL        domain.Optional[float64]
	ConsumptionL domain.Optional[float64]
	// "I have just filled up": the odometer now becomes the mark the next
	// tank is measured from. It is a separate flag rather than a number
	// because the only figure a rider can be trusted with at a petrol pump,
	// in gloves, is none.
	Filled bool
}

// SetFuel records the tank, what the bike drinks, and the fill.
//
// No motorcycle tells a phone how much petrol is left, so the estimate is
// arithmetic on things the rider does know. It lives in the garage rather
// than in its own package because it is three columns on a bike, and a bike
// is what the garage is.
func (s *Service) SetFuel(ctx context.Context, userID, bikeID uuid.UUID, in FuelInput) (Detail, error) {
	if _, err := s.owned(ctx, userID, bikeID); err != nil {
		return Detail{}, err
	}
	arg := sqlcdb.SetBikeFuelParams{ID: bikeID, Fill: in.Filled}
	if in.TankL.Set {
		if in.TankL.Value == nil {
			arg.ClearTank = true
		} else {
			if *in.TankL.Value <= 0 || *in.TankL.Value > domain.MaxTankL {
				return Detail{}, domain.E(domain.ErrInvalid, domain.ReasonInvalidField, "tank_l")
			}
			arg.TankL = in.TankL.Value
		}
	}
	if in.ConsumptionL.Set {
		if in.ConsumptionL.Value == nil {
			arg.ClearConsumption = true
		} else {
			if *in.ConsumptionL.Value <= 0 || *in.ConsumptionL.Value > domain.MaxConsumptionL100km {
				return Detail{}, domain.E(domain.ErrInvalid, domain.ReasonInvalidField, "consumption_l_100km")
			}
			arg.ConsumptionL100km = in.ConsumptionL.Value
		}
	}
	bike, err := s.q.SetBikeFuel(ctx, arg)
	if err != nil {
		return Detail{}, err
	}
	return s.detail(ctx, bike)
}

// ApplyRide banks a finished ride's distance onto each rider's active bike.
//
// Called after the ride history is written, because that is where the
// per-rider distances come from. Exactly once per session: the query claims
// the rows it applies, so a replayed End cannot count a ride twice.
func (s *Service) ApplyRide(ctx context.Context, rideID uuid.UUID) error {
	return s.q.ApplyRideToOdometers(ctx, rideID)
}

// --- reminders ------------------------------------------------------------

type ReminderInput struct {
	Kind         string
	Label        string
	IntervalM    *int64
	DueAt        *time.Time
	IntervalDays *int
}

func (s *Service) AddReminder(ctx context.Context, userID, bikeID uuid.UUID, in ReminderInput) (Detail, error) {
	bike, err := s.owned(ctx, userID, bikeID)
	if err != nil {
		return Detail{}, err
	}
	if err := validReminder(in); err != nil {
		return Detail{}, err
	}
	label, err := field("label", in.Label, in.Kind == domain.ReminderCustom)
	if err != nil {
		return Detail{}, err
	}
	arg := sqlcdb.CreateBikeReminderParams{
		BikeID:    bikeID,
		Kind:      in.Kind,
		Label:     label,
		IntervalM: in.IntervalM,
		DueAt:     in.DueAt,
	}
	if in.IntervalM != nil {
		// Counting starts today, not from zero.
		odo := bike.OdometerM
		arg.LastDoneM = &odo
	}
	if in.IntervalDays != nil {
		v := int32(*in.IntervalDays)
		arg.IntervalDays = &v
	}
	if _, err := s.q.CreateBikeReminder(ctx, arg); err != nil {
		return Detail{}, err
	}
	return s.detail(ctx, bike)
}

type ReminderPatch struct {
	Label        *string
	IntervalM    domain.Optional[int64]
	DueAt        domain.Optional[time.Time]
	IntervalDays domain.Optional[int]
}

// UpdateReminder is what makes the defaults a suggestion: a rider who changes
// their oil every 3,000 km sets 3,000, and a chain that gets waxed rather
// than oiled goes to 1,000.
func (s *Service) UpdateReminder(ctx context.Context, userID, reminderID uuid.UUID, in ReminderPatch) (Detail, error) {
	row, err := s.ownedReminder(ctx, userID, reminderID)
	if err != nil {
		return Detail{}, err
	}
	arg := sqlcdb.UpdateBikeReminderParams{ID: reminderID}
	if in.Label != nil {
		v, err := field("label", *in.Label, false)
		if err != nil {
			return Detail{}, err
		}
		arg.Label = &v
	}
	// The axes after the patch, so a reminder cannot be left with neither.
	afterKm, afterDate := row.BikeReminder.IntervalM, row.BikeReminder.DueAt
	if in.IntervalM.Set {
		if in.IntervalM.Value == nil {
			arg.ClearIntervalM, afterKm = true, nil
		} else {
			if *in.IntervalM.Value <= 0 || *in.IntervalM.Value > domain.MaxReminderIntervalM {
				return Detail{}, domain.E(domain.ErrInvalid, domain.ReasonInvalidField, "interval_km")
			}
			arg.IntervalM, afterKm = in.IntervalM.Value, in.IntervalM.Value
			// A date-only reminder that gains a distance starts counting from
			// today rather than from zero, which would be due on arrival.
			if row.BikeReminder.LastDoneM == nil {
				odo := row.OdometerM
				arg.LastDoneM = &odo
			}
		}
	}
	if in.DueAt.Set {
		if in.DueAt.Value == nil {
			arg.ClearDueAt, afterDate = true, nil
		} else {
			arg.DueAt, afterDate = in.DueAt.Value, in.DueAt.Value
		}
	}
	if in.IntervalDays.Set {
		if in.IntervalDays.Value == nil {
			arg.ClearIntervalDays = true
		} else {
			if *in.IntervalDays.Value <= 0 || *in.IntervalDays.Value > domain.MaxReminderIntervalDays {
				return Detail{}, domain.E(domain.ErrInvalid, domain.ReasonInvalidField, "interval_days")
			}
			v := int32(*in.IntervalDays.Value)
			arg.IntervalDays = &v
		}
	}
	if afterKm == nil && afterDate == nil {
		return Detail{}, domain.E(domain.ErrInvalid, domain.ReasonReminderAxis, "a reminder needs a distance or a date")
	}
	if _, err := s.q.UpdateBikeReminder(ctx, arg); err != nil {
		return Detail{}, err
	}
	bike, err := s.q.GetBike(ctx, row.BikeReminder.BikeID)
	if err != nil {
		return Detail{}, err
	}
	return s.detail(ctx, bike)
}

// CompleteReminder is "done": the kilometre counter restarts from today's
// odometer and a recurring date rolls forward. The optional money and photo
// go straight into the expense book, because a service a rider just recorded
// is the one moment they still have the receipt in their hand.
type CompleteInput struct {
	AmountMinor int64
	Currency    string
	PhotoURL    *string
	Note        string
}

func (s *Service) CompleteReminder(ctx context.Context, userID, reminderID uuid.UUID, in CompleteInput) (Detail, error) {
	row, err := s.ownedReminder(ctx, userID, reminderID)
	if err != nil {
		return Detail{}, err
	}
	if in.AmountMinor < 0 || in.AmountMinor > domain.MaxExpenseMinor {
		return Detail{}, domain.E(domain.ErrInvalid, domain.ReasonInvalidField, "amount")
	}
	note, err := note(in.Note)
	if err != nil {
		return Detail{}, err
	}

	err = s.inTx(ctx, func(q *sqlcdb.Queries) error {
		if _, err := q.CompleteBikeReminder(ctx, sqlcdb.CompleteBikeReminderParams{
			ID:        reminderID,
			OdometerM: row.OdometerM,
		}); err != nil {
			return err
		}
		// Nothing spent and nothing to show: a chain oiled in the garage is
		// still done, it just does not belong in the expense book.
		if in.AmountMinor == 0 && in.PhotoURL == nil && note == "" {
			return nil
		}
		odo := row.OdometerM
		title := row.BikeReminder.Label
		if title == "" {
			title = row.BikeReminder.Kind
		}
		_, err := q.CreateBikeExpense(ctx, sqlcdb.CreateBikeExpenseParams{
			BikeID:      row.BikeReminder.BikeID,
			ReminderID:  &reminderID,
			Title:       title,
			AmountMinor: in.AmountMinor,
			Currency:    currency(in.Currency),
			OdometerM:   &odo,
			PhotoUrl:    in.PhotoURL,
			Note:        note,
		})
		return err
	})
	if err != nil {
		return Detail{}, err
	}
	// Done before it fell due, which is the only version worth points: an
	// app that paid for overdue maintenance would be paying riders to let
	// things lapse and then fix them. The date is in the key, so the next
	// chain at 500 km is a separate, real piece of maintenance.
	if s.respect != nil && onTime(row) {
		s.respect.Award(ctx, userID, domain.RespectService,
			respect.ReminderKey(reminderID, time.Now()))
	}

	bike, err := s.q.GetBike(ctx, row.BikeReminder.BikeID)
	if err != nil {
		return Detail{}, err
	}
	return s.detail(ctx, bike)
}

// onTime reports whether a reminder was seen to before it came due, on
// whichever axis it carries. A reminder with both has to be early on both:
// a muayene done on the right date but 3,000 km late is not on time.
func onTime(row sqlcdb.GetBikeReminderRow) bool {
	r := row.BikeReminder
	if r.DueAt != nil && !time.Now().Before(*r.DueAt) {
		return false
	}
	if r.IntervalM != nil {
		last := int64(0)
		if r.LastDoneM != nil {
			last = *r.LastDoneM
		}
		if row.OdometerM >= last+*r.IntervalM {
			return false
		}
	}
	return true
}

func (s *Service) DeleteReminder(ctx context.Context, userID, reminderID uuid.UUID) error {
	if _, err := s.ownedReminder(ctx, userID, reminderID); err != nil {
		return err
	}
	return s.q.DeleteBikeReminder(ctx, reminderID)
}

// --- expenses -------------------------------------------------------------

type ExpenseInput struct {
	Title       string
	AmountMinor int64
	Currency    string
	PhotoURL    *string
	Note        string
	OccurredAt  *time.Time
}

func (s *Service) AddExpense(ctx context.Context, userID, bikeID uuid.UUID, in ExpenseInput) (Detail, error) {
	bike, err := s.owned(ctx, userID, bikeID)
	if err != nil {
		return Detail{}, err
	}
	title, err := field("title", in.Title, true)
	if err != nil {
		return Detail{}, err
	}
	if in.AmountMinor < 0 || in.AmountMinor > domain.MaxExpenseMinor {
		return Detail{}, domain.E(domain.ErrInvalid, domain.ReasonInvalidField, "amount")
	}
	note, err := note(in.Note)
	if err != nil {
		return Detail{}, err
	}
	odo := bike.OdometerM
	if _, err := s.q.CreateBikeExpense(ctx, sqlcdb.CreateBikeExpenseParams{
		BikeID:      bikeID,
		Title:       title,
		AmountMinor: in.AmountMinor,
		Currency:    currency(in.Currency),
		OdometerM:   &odo,
		PhotoUrl:    in.PhotoURL,
		Note:        note,
		OccurredAt:  in.OccurredAt,
	}); err != nil {
		return Detail{}, err
	}
	return s.detail(ctx, bike)
}

func (s *Service) DeleteExpense(ctx context.Context, userID, expenseID uuid.UUID) error {
	row, err := s.q.GetBikeExpense(ctx, expenseID)
	if errors.Is(err, pgx.ErrNoRows) {
		return domain.E(domain.ErrNotFound, domain.ReasonExpenseNotFound, "expense")
	}
	if err != nil {
		return err
	}
	if row.OwnerID != userID {
		return domain.E(domain.ErrNotFound, domain.ReasonExpenseNotFound, "expense")
	}
	return s.q.DeleteBikeExpense(ctx, expenseID)
}

// --- shared ---------------------------------------------------------------

// owned is the only authorisation there is here: a bike belongs to one rider,
// and someone else's bike is a bike that does not exist.
func (s *Service) owned(ctx context.Context, userID, bikeID uuid.UUID) (sqlcdb.Bike, error) {
	bike, err := s.q.GetBike(ctx, bikeID)
	if errors.Is(err, pgx.ErrNoRows) {
		return sqlcdb.Bike{}, domain.E(domain.ErrNotFound, domain.ReasonBikeNotFound, "bike")
	}
	if err != nil {
		return sqlcdb.Bike{}, err
	}
	if bike.OwnerID != userID {
		return sqlcdb.Bike{}, domain.E(domain.ErrNotFound, domain.ReasonBikeNotFound, "bike")
	}
	return bike, nil
}

func (s *Service) ownedReminder(ctx context.Context, userID, reminderID uuid.UUID) (sqlcdb.GetBikeReminderRow, error) {
	row, err := s.q.GetBikeReminder(ctx, reminderID)
	if errors.Is(err, pgx.ErrNoRows) {
		return row, domain.E(domain.ErrNotFound, domain.ReasonReminderNotFound, "reminder")
	}
	if err != nil {
		return row, err
	}
	if row.OwnerID != userID {
		return row, domain.E(domain.ErrNotFound, domain.ReasonReminderNotFound, "reminder")
	}
	return row, nil
}

func (s *Service) detail(ctx context.Context, bike sqlcdb.Bike) (Detail, error) {
	reminders, err := s.q.ListBikeReminders(ctx, bike.ID)
	if err != nil {
		return Detail{}, err
	}
	expenses, err := s.q.ListBikeExpenses(ctx, bike.ID)
	if err != nil {
		return Detail{}, err
	}
	byYear, err := s.q.SumBikeExpensesByYear(ctx, bike.ID)
	if err != nil {
		return Detail{}, err
	}
	var total int64
	for _, y := range byYear {
		total += y.TotalMinor
	}
	return Detail{
		Bike:       bike,
		Reminders:  reminders,
		Expenses:   expenses,
		ByYear:     byYear,
		TotalMinor: total,
	}, nil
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

func currency(v string) string {
	v = strings.ToUpper(strings.TrimSpace(v))
	if len(v) != 3 {
		return "TRY"
	}
	return v
}

func field(name, v string, required bool) (string, error) {
	v = strings.TrimSpace(v)
	if required && v == "" {
		return "", domain.E(domain.ErrInvalid, domain.ReasonInvalidField, name)
	}
	if utf8.RuneCountInString(v) > domain.MaxBikeField {
		return "", domain.E(domain.ErrInvalid, domain.ReasonInvalidField, name)
	}
	return v, nil
}

func note(v string) (string, error) {
	v = strings.TrimSpace(v)
	if utf8.RuneCountInString(v) > domain.MaxBikeNote {
		return "", domain.E(domain.ErrInvalid, domain.ReasonInvalidField, "note")
	}
	return v, nil
}

func year(v *int) (*int32, error) {
	if v == nil {
		return nil, nil
	}
	if *v < domain.MinBikeYear || *v > time.Now().Year()+1 {
		return nil, domain.E(domain.ErrInvalid, domain.ReasonInvalidField, "year")
	}
	out := int32(*v)
	return &out, nil
}

// plate keeps it as the rider typed it, minus the spacing nobody agrees on:
// "34 ABC 123" and "34ABC123" are the same plate. An empty plate is no plate,
// which is the ordinary case for a bike still in transfer.
func plate(v *string) (*string, error) {
	if v == nil {
		return nil, nil
	}
	out := strings.ToUpper(strings.Join(strings.Fields(*v), " "))
	if out == "" {
		return nil, nil
	}
	if utf8.RuneCountInString(out) > 16 {
		return nil, domain.E(domain.ErrInvalid, domain.ReasonInvalidField, "plate")
	}
	return &out, nil
}

func validReminder(in ReminderInput) error {
	if !domain.ValidReminderKind(in.Kind) {
		return domain.E(domain.ErrInvalid, domain.ReasonReminderKind, "kind")
	}
	if in.IntervalM == nil && in.DueAt == nil {
		return domain.E(domain.ErrInvalid, domain.ReasonReminderAxis, "a reminder needs a distance or a date")
	}
	if in.IntervalM != nil && (*in.IntervalM <= 0 || *in.IntervalM > domain.MaxReminderIntervalM) {
		return domain.E(domain.ErrInvalid, domain.ReasonInvalidField, "interval_km")
	}
	if in.IntervalDays != nil && (*in.IntervalDays <= 0 || *in.IntervalDays > domain.MaxReminderIntervalDays) {
		return domain.E(domain.ErrInvalid, domain.ReasonInvalidField, "interval_days")
	}
	return nil
}
