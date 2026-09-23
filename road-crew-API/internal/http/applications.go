package httpx

import (
	"net/http"
	"strings"
	"time"

	"github.com/road-crew/api/internal/db/sqlcdb"
	"github.com/road-crew/api/internal/domain"
	"github.com/road-crew/api/internal/partner"
)

// The partner and club-programme forms on the website, and the only write
// path in this API that nobody has signed in for.
//
// Everything unusual about this file follows from that. There is no token, so
// there is nothing to throttle per rider and nothing to blame a bad row on;
// what arrives is a stranger's typing, and it is stored because somebody is
// going to ring the number tomorrow morning.
//
// Three defences, in the order they cost nothing:
//
//   - a honeypot field the form hides and a person never fills in. A bot that
//     fills every input gets 201 and nothing is written. It is the only one of
//     the three that costs the applicant literally nothing, which is why it is
//     first and why there is no CAPTCHA here: a shop owner on a phone at the
//     side of a road should not have to identify traffic lights to tell us
//     they own a tow truck.
//   - one submission per IP per applyWindow, on location.Allow -- the same
//     one-shot limiter the SOS button and the partner call button use.
//   - hard length limits, mirrored by the CHECK constraints in
//     0018_applications, so an oversized field is a 400 rather than a
//     truncated row.
const (
	// A second submission from the same address inside this window is a
	// double-tap or a script. A person who mistyped their email and wants to
	// send again waits a minute, which is the right side of the trade.
	//
	// ponytail: one-shot per minute, which still leaves an unattended bot
	// 1440 rows a day from one address. The ceiling is somebody bothering to
	// rotate addresses; the upgrade is a counter with a daily cap, or the
	// CAPTCHA this deliberately does not have.
	applyWindow = time.Minute

	maxApplyName    = 120
	maxApplyCompany = 120
	maxApplyCity    = 80
	maxApplyPhone   = 32
	maxApplyEmail   = 160
	maxApplyNote    = 1000
)

type applicationRequest struct {
	// "partner" or "affiliate".
	Kind string `json:"kind"`
	// For a partner: tow, service, gear or tyre -- the same four strings as
	// partners.kind. For the club programme: club or creator.
	Category string `json:"category"`
	Name     string `json:"name"`
	Company  string `json:"company"`
	City     string `json:"city"`
	Phone    string `json:"phone"`
	Email    string `json:"email"`
	Note     string `json:"note"`
	// The honeypot. The form has it, hidden and never focusable; a person
	// leaves it empty and a form-filling bot does not.
	Website string `json:"website"`
}

// handleCreateApplication takes one submitted form.
//
// It answers 201 and a status, never the stored row: the response is read by
// a browser on a public page, and there is no reason for that page to be able
// to read back what was typed into it.
func (s *Server) handleCreateApplication(w http.ResponseWriter, r *http.Request) {
	var body applicationRequest
	if err := decodeJSON(w, r, &body); err != nil {
		writeDomainError(w, err)
		return
	}

	kind := strings.TrimSpace(body.Kind)
	category := strings.TrimSpace(body.Category)
	if !validApplicationKind(kind) {
		writeError(w, http.StatusBadRequest, "invalid", domain.ReasonApplicationKind, "unknown application kind")
		return
	}
	if !validApplicationCategory(kind, category) {
		writeError(w, http.StatusBadRequest, "invalid", domain.ReasonApplicationCategory, "unknown category for this kind")
		return
	}

	name := strings.TrimSpace(body.Name)
	email := strings.TrimSpace(body.Email)
	if len([]rune(name)) < 2 || len([]rune(name)) > maxApplyName {
		writeError(w, http.StatusBadRequest, "invalid", domain.ReasonInvalidField, "name")
		return
	}
	// Deliberately not a regular expression. The only thing worth checking is
	// that a reply could conceivably be sent; anything stricter rejects real
	// addresses, and the address is verified by somebody replying to it.
	if !plausibleEmail(email) {
		writeError(w, http.StatusBadRequest, "invalid", domain.ReasonInvalidField, "email")
		return
	}
	company, ok := trimTo(w, "company", body.Company, maxApplyCompany)
	if !ok {
		return
	}
	city, ok := trimTo(w, "city", body.City, maxApplyCity)
	if !ok {
		return
	}
	phone, ok := trimTo(w, "phone", body.Phone, maxApplyPhone)
	if !ok {
		return
	}
	note, ok := trimTo(w, "note", body.Note, maxApplyNote)
	if !ok {
		return
	}

	// The honeypot, checked after validation rather than before: a bot that
	// gets 201 for a well-formed submission learns nothing, and one that gets
	// 201 for a malformed one learns that the field is a trap.
	if strings.TrimSpace(body.Website) != "" {
		writeJSON(w, http.StatusCreated, map[string]string{"status": "received"})
		return
	}

	// middleware.RealIP has already put the address nginx forwarded into
	// RemoteAddr. Behind that nginx it is the client's; in front of nothing
	// it is spoofable, which is why this limiter is one defence of three.
	ok, err := s.Live.Allow(r.Context(), "apply:"+clientIP(r), applyWindow)
	if err != nil {
		s.Log.ErrorContext(r.Context(), "application throttle", "err", err)
		writeDomainError(w, err)
		return
	}
	if !ok {
		writeError(w, http.StatusTooManyRequests, "rate_limited", domain.ReasonApplyThrottled,
			"one application per minute")
		return
	}

	if _, err := sqlcdb.New(s.Pool).CreateApplication(r.Context(), sqlcdb.CreateApplicationParams{
		Kind:     kind,
		Category: category,
		Name:     name,
		Company:  company,
		City:     city,
		Phone:    phone,
		Email:    email,
		Note:     note,
	}); err != nil {
		s.Log.ErrorContext(r.Context(), "create application", "kind", kind, "err", err)
		writeError(w, http.StatusInternalServerError, "internal", "", "internal error")
		return
	}
	writeJSON(w, http.StatusCreated, map[string]string{"status": "received"})
}

func validApplicationKind(v string) bool {
	return v == domain.ApplicationPartner || v == domain.ApplicationAffiliate
}

// validApplicationCategory keeps the partner categories identical to
// partners.kind, so accepting an application is a copy rather than a mapping.
func validApplicationCategory(kind, category string) bool {
	switch kind {
	case domain.ApplicationPartner:
		return partner.ValidKind(category)
	case domain.ApplicationAffiliate:
		return category == domain.AffiliateClub || category == domain.AffiliateCreator
	}
	return false
}

// trimTo trims an optional field and rejects it when it is longer than the
// column will hold, rather than storing a sentence that stops mid-word.
func trimTo(w http.ResponseWriter, field, value string, max int) (string, bool) {
	v := strings.TrimSpace(value)
	if len([]rune(v)) > max {
		writeError(w, http.StatusBadRequest, "invalid", domain.ReasonInvalidField, field)
		return "", false
	}
	return v, true
}

func plausibleEmail(v string) bool {
	if len(v) < 5 || len(v) > maxApplyEmail || strings.ContainsAny(v, " \t\r\n") {
		return false
	}
	at := strings.LastIndex(v, "@")
	if at < 1 || at == len(v)-1 {
		return false
	}
	host := v[at+1:]
	dot := strings.LastIndex(host, ".")
	return dot > 0 && dot < len(host)-1
}

// clientIP is RemoteAddr without its port, which is the key the limiter wants.
func clientIP(r *http.Request) string {
	addr := r.RemoteAddr
	// IPv6 arrives as [::1]:1234; a bare address with no port arrives from
	// middleware.RealIP, which strips it.
	if i := strings.LastIndex(addr, ":"); i > strings.LastIndex(addr, "]") {
		addr = addr[:i]
	}
	return strings.Trim(addr, "[]")
}
