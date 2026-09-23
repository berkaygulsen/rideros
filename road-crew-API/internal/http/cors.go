package httpx

import (
	"net/http"
	"strings"
)

// withCORS allows the marketing site to read the public previews and to post
// the two application forms.
//
// Those are the only endpoints reachable from a browser: everything else needs
// a bearer token and is called from the app, so it stays same-origin-only. The
// previews are plain GETs with no custom headers and are sent without a
// preflight; the form posts JSON, so Content-Type has to be allowed and the
// OPTIONS below is a real preflight answer rather than a formality.
func withCORS(allowed []string) func(http.Handler) http.Handler {
	allow := make(map[string]bool, len(allowed))
	for _, origin := range allowed {
		if origin = strings.TrimSpace(origin); origin != "" {
			allow[strings.TrimSuffix(origin, "/")] = true
		}
	}

	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			origin := r.Header.Get("Origin")
			if origin != "" && allow[origin] {
				w.Header().Set("Access-Control-Allow-Origin", origin)
				w.Header().Set("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
				w.Header().Set("Access-Control-Allow-Headers", "Content-Type")
				w.Header().Set("Access-Control-Max-Age", "600")
				w.Header().Add("Vary", "Origin")
			}
			if r.Method == http.MethodOptions {
				w.WriteHeader(http.StatusNoContent)
				return
			}
			next.ServeHTTP(w, r)
		})
	}
}
