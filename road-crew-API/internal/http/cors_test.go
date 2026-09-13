package httpx

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestCORSOnlyForAllowedOrigins(t *testing.T) {
	handler := withCORS([]string{"https://rideros.com.tr", "https://www.rideros.com.tr/"})(
		http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusOK) }))

	cases := []struct {
		origin string
		want   string
	}{
		{"https://rideros.com.tr", "https://rideros.com.tr"},
		{"https://www.rideros.com.tr", "https://www.rideros.com.tr"},
		{"https://evil.example", ""},
		{"", ""},
	}
	for _, c := range cases {
		req := httptest.NewRequest(http.MethodGet, "/v1/join/AB12CD", nil)
		if c.origin != "" {
			req.Header.Set("Origin", c.origin)
		}
		rec := httptest.NewRecorder()
		handler.ServeHTTP(rec, req)
		if got := rec.Header().Get("Access-Control-Allow-Origin"); got != c.want {
			t.Errorf("origin %q: allow-origin = %q, want %q", c.origin, got, c.want)
		}
	}
}

func TestCORSPreflight(t *testing.T) {
	handler := withCORS([]string{"https://rideros.com.tr"})(
		http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { t.Fatal("preflight must not reach the handler") }))
	req := httptest.NewRequest(http.MethodOptions, "/v1/join/AB12CD", nil)
	req.Header.Set("Origin", "https://rideros.com.tr")
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusNoContent {
		t.Fatalf("status = %d", rec.Code)
	}
}
