package httpx

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"testing"

	"github.com/google/uuid"
	"github.com/road-crew/api/internal/testdb"
)

// post submits one form from its own address.
//
// Its own address matters: the throttle key is the client IP and every test
// here would otherwise be the second submission of the previous one.
func (c client) postApplication(ip, body string) (int, map[string]any) {
	c.t.Helper()
	req, err := http.NewRequest(http.MethodPost, c.srv.URL+"/v1/applications", bytes.NewBufferString(body))
	if err != nil {
		c.t.Fatal(err)
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-Forwarded-For", ip)
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		c.t.Fatal(err)
	}
	defer func() { _ = res.Body.Close() }()
	out := map[string]any{}
	_ = json.NewDecoder(res.Body).Decode(&out)
	return res.StatusCode, out
}

func TestApplicationFormAcceptsThrottlesAndTraps(t *testing.T) {
	c := newLiveClient(t)
	// Same database the server is using; testdb.Pool hands out a second
	// connection to it rather than a second database.
	pool := testdb.Pool(t)

	tag := uuid.NewString()[:8]
	form := func(email, extra string) string {
		return fmt.Sprintf(
			`{"kind":"partner","category":"tow","name":"Ahmet Yılmaz","company":"Yılmaz Çekici",`+
				`"city":"Bolu","phone":"0555 000 00 00","email":%q,"note":"7/24 çekici"%s}`,
			email, extra)
	}
	count := func(email string) int {
		t.Helper()
		var n int
		if err := pool.QueryRow(context.Background(),
			`SELECT count(*) FROM applications WHERE email = $1`, email).Scan(&n); err != nil {
			t.Fatalf("count: %v", err)
		}
		return n
	}

	// A real submission is stored.
	good := "ahmet+" + tag + "@example.com"
	if status, body := c.postApplication("198.51.100.1", form(good, "")); status != http.StatusCreated {
		t.Fatalf("first: %d %v", status, body)
	}
	if n := count(good); n != 1 {
		t.Fatalf("stored %d rows, want 1", n)
	}

	// The same address again inside the window is a script or a double tap.
	second := "ahmet2+" + tag + "@example.com"
	status, body := c.postApplication("198.51.100.1", form(second, ""))
	if status != http.StatusTooManyRequests || errReason(body) != "apply_throttled" {
		t.Fatalf("second from same ip: %d %v", status, body)
	}
	if n := count(second); n != 0 {
		t.Fatalf("throttled submission stored %d rows", n)
	}

	// The honeypot: a bot filling every field is told the same thing a person
	// is, and nothing is written.
	trapped := "bot+" + tag + "@example.com"
	if status, body := c.postApplication("198.51.100.2",
		form(trapped, `,"website":"http://spam.example"`)); status != http.StatusCreated {
		t.Fatalf("honeypot: %d %v", status, body)
	}
	if n := count(trapped); n != 0 {
		t.Fatalf("honeypot stored %d rows", n)
	}

	// A category belonging to the other form is not a partner category.
	status, body = c.postApplication("198.51.100.3",
		`{"kind":"partner","category":"creator","name":"Ali Veli","email":"ali@example.com"}`)
	if status != http.StatusBadRequest || errReason(body) != "application_category" {
		t.Fatalf("wrong category: %d %v", status, body)
	}

	// ...and the club programme takes the ones the partner form refuses.
	club := "kulup+" + tag + "@example.com"
	if status, body := c.postApplication("198.51.100.4",
		fmt.Sprintf(`{"kind":"affiliate","category":"club","name":"Hakan D.","email":%q}`, club)); status != http.StatusCreated {
		t.Fatalf("affiliate: %d %v", status, body)
	}
	if n := count(club); n != 1 {
		t.Fatalf("affiliate stored %d rows, want 1", n)
	}
}
