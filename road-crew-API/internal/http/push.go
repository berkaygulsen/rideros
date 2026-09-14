package httpx

import "net/http"

type pushTokenRequest struct {
	Token    string `json:"token"`
	Platform string `json:"platform"`
}

func (s *Server) handleRegisterPushToken(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	var body pushTokenRequest
	if err := decodeJSON(w, r, &body); err != nil {
		writeDomainError(w, err)
		return
	}
	if err := s.Push.Register(r.Context(), userID, body.Token, body.Platform); err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "registered"})
}

func (s *Server) handleDeletePushToken(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	var body pushTokenRequest
	if err := decodeJSON(w, r, &body); err != nil {
		writeDomainError(w, err)
		return
	}
	if err := s.Push.Unregister(r.Context(), userID, body.Token); err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "deleted"})
}
