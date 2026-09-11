package httpx

import (
	"context"
	"net/http"
	"time"
)

func (s *Server) handleHealthz(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

func (s *Server) handleReadyz(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
	defer cancel()

	if err := s.Pool.Ping(ctx); err != nil {
		s.Log.Error("ready db", "err", err)
		writeError(w, http.StatusServiceUnavailable, "not_ready", "database_unavailable", "database unavailable")
		return
	}
	if err := s.Redis.Ping(ctx).Err(); err != nil {
		s.Log.Error("ready redis", "err", err)
		writeError(w, http.StatusServiceUnavailable, "not_ready", "redis_unavailable", "redis unavailable")
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "ready"})
}
