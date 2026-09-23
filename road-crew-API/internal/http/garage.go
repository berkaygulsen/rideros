package httpx

import (
	"net/http"
	"time"

	"github.com/road-crew/api/internal/db/sqlcdb"
	"github.com/road-crew/api/internal/domain"
	"github.com/road-crew/api/internal/garage"
	"github.com/road-crew/api/internal/media"
)

// Distances cross the wire in kilometres, not metres.
//
// The database counts metres because that is what a ride reports, but a rider
// types "18400" and reads "18.400 km"; sending metres would put a factor of a
// thousand in every screen and in every test that touches one. The conversion
// happens once, here, at the edge.
const metresPerKM = 1000

type bikeResponse struct {
	ID         string     `json:"id"`
	Name       string     `json:"name"`
	Make       string     `json:"make"`
	Model      string     `json:"model"`
	Year       *int32     `json:"year"`
	Plate      *string    `json:"plate"`
	OdometerKM int64      `json:"odometer_km"`
	PhotoURL   *string    `json:"photo_url"`
	Active     bool       `json:"active"`
	ParkedLat  *float64   `json:"parked_lat"`
	ParkedLng  *float64   `json:"parked_lng"`
	ParkedAt   *time.Time `json:"parked_at"`
	LastRidden *time.Time `json:"last_ridden_at"`
	IdleDays   int        `json:"idle_days"`
	// The three figures a range estimate is built from. Any of them may be
	// null; the app simply shows no range until they are all filled in.
	TankL        *float64  `json:"tank_l"`
	ConsumptionL *float64  `json:"consumption_l_100km"`
	FilledAtKM   *int64    `json:"filled_at_km"`
	CreatedAt    time.Time `json:"created_at"`
}

type reminderResponse struct {
	ID string `json:"id"`
	// One of domain.ReminderKinds. The app writes the label for the known
	// kinds in its own language and falls back to `label` for 'custom'.
	Kind         string     `json:"kind"`
	Label        string     `json:"label"`
	IntervalKM   *int64     `json:"interval_km"`
	LastDoneKM   *int64     `json:"last_done_km"`
	DueAt        *time.Time `json:"due_at"`
	IntervalDays *int32     `json:"interval_days"`
	LastDoneAt   *time.Time `json:"last_done_at"`
}

type expenseResponse struct {
	ID          string    `json:"id"`
	ReminderID  *string   `json:"reminder_id"`
	Title       string    `json:"title"`
	AmountMinor int64     `json:"amount_minor"`
	Currency    string    `json:"currency"`
	OdometerKM  *int64    `json:"odometer_km"`
	PhotoURL    *string   `json:"photo_url"`
	Note        string    `json:"note"`
	OccurredAt  time.Time `json:"occurred_at"`
}

type yearTotalResponse struct {
	Year       int32 `json:"year"`
	TotalMinor int64 `json:"total_minor"`
	Entries    int32 `json:"entries"`
}

type bikeDetailResponse struct {
	bikeResponse
	Reminders  []reminderResponse  `json:"reminders"`
	Expenses   []expenseResponse   `json:"expenses"`
	ByYear     []yearTotalResponse `json:"by_year"`
	TotalMinor int64               `json:"total_minor"`
}

func bikeSummary(b sqlcdb.Bike) bikeResponse {
	return bikeResponse{
		ID:         b.ID.String(),
		Name:       b.Name,
		Make:       b.Make,
		Model:      b.Model,
		Year:       b.Year,
		Plate:      b.Plate,
		OdometerKM: b.OdometerM / metresPerKM,
		PhotoURL:   b.PhotoUrl,
		Active:     b.Active,
		ParkedLat:  b.ParkedLat,
		ParkedLng:  b.ParkedLng,
		ParkedAt:   b.ParkedAt,
		LastRidden: b.LastRiddenAt,
		IdleDays:   int(b.IdleDays),

		TankL:        b.TankL,
		ConsumptionL: b.ConsumptionL100km,
		FilledAtKM:   kmOf(b.FilledAtM),
		CreatedAt:    b.CreatedAt,
	}
}

func bikeDetail(d garage.Detail) bikeDetailResponse {
	reminders := make([]reminderResponse, 0, len(d.Reminders))
	for _, r := range d.Reminders {
		reminders = append(reminders, reminderResponse{
			ID:           r.ID.String(),
			Kind:         r.Kind,
			Label:        r.Label,
			IntervalKM:   kmOf(r.IntervalM),
			LastDoneKM:   kmOf(r.LastDoneM),
			DueAt:        r.DueAt,
			IntervalDays: r.IntervalDays,
			LastDoneAt:   r.LastDoneAt,
		})
	}
	expenses := make([]expenseResponse, 0, len(d.Expenses))
	for _, e := range d.Expenses {
		item := expenseResponse{
			ID:          e.ID.String(),
			Title:       e.Title,
			AmountMinor: e.AmountMinor,
			Currency:    e.Currency,
			OdometerKM:  kmOf(e.OdometerM),
			PhotoURL:    e.PhotoUrl,
			Note:        e.Note,
			OccurredAt:  e.OccurredAt,
		}
		if e.ReminderID != nil {
			id := e.ReminderID.String()
			item.ReminderID = &id
		}
		expenses = append(expenses, item)
	}
	years := make([]yearTotalResponse, 0, len(d.ByYear))
	for _, y := range d.ByYear {
		years = append(years, yearTotalResponse{Year: y.Year, TotalMinor: y.TotalMinor, Entries: y.Entries})
	}
	return bikeDetailResponse{
		bikeResponse: bikeSummary(d.Bike),
		Reminders:    reminders,
		Expenses:     expenses,
		ByYear:       years,
		TotalMinor:   d.TotalMinor,
	}
}

func kmOf(metres *int64) *int64 {
	if metres == nil {
		return nil
	}
	km := *metres / metresPerKM
	return &km
}

func metresOf(km *int64) *int64 {
	if km == nil {
		return nil
	}
	m := *km * metresPerKM
	return &m
}

// --- bikes ----------------------------------------------------------------

func (s *Server) handleListBikes(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	items, err := s.Garage.List(r.Context(), userID)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	out := make([]bikeDetailResponse, 0, len(items))
	for _, item := range items {
		out = append(out, bikeDetail(item))
	}
	writeJSON(w, http.StatusOK, map[string]any{"bikes": out})
}

func (s *Server) handleCreateBike(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	var body struct {
		Name       string  `json:"name"`
		Make       string  `json:"make"`
		Model      string  `json:"model"`
		Year       *int    `json:"year"`
		Plate      *string `json:"plate"`
		OdometerKM int64   `json:"odometer_km"`
		PhotoURL   *string `json:"photo_url"`
	}
	if err := decodeJSON(w, r, &body); err != nil {
		writeDomainError(w, err)
		return
	}
	detail, err := s.Garage.Create(r.Context(), userID, garage.CreateInput{
		Name:      body.Name,
		Make:      body.Make,
		Model:     body.Model,
		Year:      body.Year,
		Plate:     body.Plate,
		OdometerM: body.OdometerKM * metresPerKM,
		PhotoURL:  body.PhotoURL,
	})
	if err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, bikeDetail(detail))
}

func (s *Server) handleGetBike(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	id, ok := parseUUIDParam(w, r, "bikeId", "bike id")
	if !ok {
		return
	}
	detail, err := s.Garage.Get(r.Context(), userID, id)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, bikeDetail(detail))
}

func (s *Server) handleUpdateBike(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	id, ok := parseUUIDParam(w, r, "bikeId", "bike id")
	if !ok {
		return
	}
	var body struct {
		Name       *string                 `json:"name"`
		Make       *string                 `json:"make"`
		Model      *string                 `json:"model"`
		Year       domain.Optional[int]    `json:"year"`
		Plate      domain.Optional[string] `json:"plate"`
		PhotoURL   domain.Optional[string] `json:"photo_url"`
		OdometerKM *int64                  `json:"odometer_km"`
		IdleDays   *int                    `json:"idle_days"`
	}
	if err := decodeJSON(w, r, &body); err != nil {
		writeDomainError(w, err)
		return
	}
	detail, err := s.Garage.Update(r.Context(), userID, id, garage.UpdateInput{
		Name:      body.Name,
		Make:      body.Make,
		Model:     body.Model,
		Year:      body.Year,
		Plate:     body.Plate,
		PhotoURL:  body.PhotoURL,
		OdometerM: metresOf(body.OdometerKM),
		IdleDays:  body.IdleDays,
	})
	if err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, bikeDetail(detail))
}

func (s *Server) handleDeleteBike(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	id, ok := parseUUIDParam(w, r, "bikeId", "bike id")
	if !ok {
		return
	}
	if err := s.Garage.Delete(r.Context(), userID, id); err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "deleted"})
}

func (s *Server) handleSetActiveBike(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	id, ok := parseUUIDParam(w, r, "bikeId", "bike id")
	if !ok {
		return
	}
	detail, err := s.Garage.SetActive(r.Context(), userID, id)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, bikeDetail(detail))
}

func (s *Server) handleSetBikeParking(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	id, ok := parseUUIDParam(w, r, "bikeId", "bike id")
	if !ok {
		return
	}
	var body struct {
		Lat float64 `json:"lat"`
		Lng float64 `json:"lng"`
	}
	if err := decodeJSON(w, r, &body); err != nil {
		writeDomainError(w, err)
		return
	}
	detail, err := s.Garage.SetParking(r.Context(), userID, id, body.Lat, body.Lng)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, bikeDetail(detail))
}

// handleSetBikeFuel records the tank, the consumption and the fill.
//
// Separate from PATCH because "I have just filled up" is an event, not a
// field: it means "take today's odometer as the mark", and a rider at a pump
// in gloves gets one button rather than a number pad.
func (s *Server) handleSetBikeFuel(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	id, ok := parseUUIDParam(w, r, "bikeId", "bike id")
	if !ok {
		return
	}
	var body struct {
		TankL        domain.Optional[float64] `json:"tank_l"`
		ConsumptionL domain.Optional[float64] `json:"consumption_l_100km"`
		Filled       bool                     `json:"filled"`
	}
	if err := decodeJSON(w, r, &body); err != nil {
		writeDomainError(w, err)
		return
	}
	detail, err := s.Garage.SetFuel(r.Context(), userID, id, garage.FuelInput{
		TankL:        body.TankL,
		ConsumptionL: body.ConsumptionL,
		Filled:       body.Filled,
	})
	if err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, bikeDetail(detail))
}

// handleBikeMedia takes the bike's own photo and the invoice photos the
// expense book keeps. Same route for both: the bytes are the same bytes, and
// ownership of the bike is the only check either of them needs.
func (s *Server) handleBikeMedia(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	id, ok := parseUUIDParam(w, r, "bikeId", "bike id")
	if !ok {
		return
	}
	if _, err := s.Garage.Get(r.Context(), userID, id); err != nil {
		writeDomainError(w, err)
		return
	}
	if s.Media == nil {
		writeError(w, http.StatusConflict, "conflict", domain.ReasonMediaUnavailable, "photo uploads are not configured")
		return
	}

	r.Body = http.MaxBytesReader(w, r.Body, media.MaxBytes+1024)
	file, header, err := r.FormFile("file")
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid", domain.ReasonInvalidField, "expected a file field")
		return
	}
	defer func() { _ = file.Close() }()

	upload, err := s.Media.Put(
		r.Context(),
		"bikes/"+id.String(),
		header.Header.Get("Content-Type"),
		file,
		header.Size,
	)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, upload)
}

// --- reminders ------------------------------------------------------------

func (s *Server) handleAddReminder(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	id, ok := parseUUIDParam(w, r, "bikeId", "bike id")
	if !ok {
		return
	}
	var body struct {
		Kind         string     `json:"kind"`
		Label        string     `json:"label"`
		IntervalKM   *int64     `json:"interval_km"`
		DueAt        *time.Time `json:"due_at"`
		IntervalDays *int       `json:"interval_days"`
	}
	if err := decodeJSON(w, r, &body); err != nil {
		writeDomainError(w, err)
		return
	}
	detail, err := s.Garage.AddReminder(r.Context(), userID, id, garage.ReminderInput{
		Kind:         body.Kind,
		Label:        body.Label,
		IntervalM:    metresOf(body.IntervalKM),
		DueAt:        body.DueAt,
		IntervalDays: body.IntervalDays,
	})
	if err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, bikeDetail(detail))
}

func (s *Server) handleUpdateReminder(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	id, ok := parseUUIDParam(w, r, "reminderId", "reminder id")
	if !ok {
		return
	}
	var body struct {
		Label        *string                    `json:"label"`
		IntervalKM   domain.Optional[int64]     `json:"interval_km"`
		DueAt        domain.Optional[time.Time] `json:"due_at"`
		IntervalDays domain.Optional[int]       `json:"interval_days"`
	}
	if err := decodeJSON(w, r, &body); err != nil {
		writeDomainError(w, err)
		return
	}
	patch := garage.ReminderPatch{
		Label:        body.Label,
		DueAt:        body.DueAt,
		IntervalDays: body.IntervalDays,
	}
	if body.IntervalKM.Set {
		patch.IntervalM = domain.Optional[int64]{Set: true, Value: metresOf(body.IntervalKM.Value)}
	}
	detail, err := s.Garage.UpdateReminder(r.Context(), userID, id, patch)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, bikeDetail(detail))
}

func (s *Server) handleCompleteReminder(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	id, ok := parseUUIDParam(w, r, "reminderId", "reminder id")
	if !ok {
		return
	}
	var body struct {
		AmountMinor int64   `json:"amount_minor"`
		Currency    string  `json:"currency"`
		PhotoURL    *string `json:"photo_url"`
		Note        string  `json:"note"`
	}
	if err := decodeJSON(w, r, &body); err != nil {
		writeDomainError(w, err)
		return
	}
	detail, err := s.Garage.CompleteReminder(r.Context(), userID, id, garage.CompleteInput{
		AmountMinor: body.AmountMinor,
		Currency:    body.Currency,
		PhotoURL:    body.PhotoURL,
		Note:        body.Note,
	})
	if err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, bikeDetail(detail))
}

func (s *Server) handleDeleteReminder(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	id, ok := parseUUIDParam(w, r, "reminderId", "reminder id")
	if !ok {
		return
	}
	if err := s.Garage.DeleteReminder(r.Context(), userID, id); err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "deleted"})
}

// --- expenses -------------------------------------------------------------

func (s *Server) handleAddExpense(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	id, ok := parseUUIDParam(w, r, "bikeId", "bike id")
	if !ok {
		return
	}
	var body struct {
		Title       string     `json:"title"`
		AmountMinor int64      `json:"amount_minor"`
		Currency    string     `json:"currency"`
		PhotoURL    *string    `json:"photo_url"`
		Note        string     `json:"note"`
		OccurredAt  *time.Time `json:"occurred_at"`
	}
	if err := decodeJSON(w, r, &body); err != nil {
		writeDomainError(w, err)
		return
	}
	detail, err := s.Garage.AddExpense(r.Context(), userID, id, garage.ExpenseInput{
		Title:       body.Title,
		AmountMinor: body.AmountMinor,
		Currency:    body.Currency,
		PhotoURL:    body.PhotoURL,
		Note:        body.Note,
		OccurredAt:  body.OccurredAt,
	})
	if err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, bikeDetail(detail))
}

func (s *Server) handleDeleteExpense(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	id, ok := parseUUIDParam(w, r, "expenseId", "expense id")
	if !ok {
		return
	}
	if err := s.Garage.DeleteExpense(r.Context(), userID, id); err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "deleted"})
}
