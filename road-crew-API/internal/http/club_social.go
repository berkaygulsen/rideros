package httpx

import (
	"net/http"
	"strconv"
	"time"

	"github.com/road-crew/api/internal/domain"
)

// --- likes ---

func (s *Server) handleLikePost(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	id, ok := parseUUIDParam(w, r, "postId", "post id")
	if !ok {
		return
	}
	social, err := s.Clubs.Like(r.Context(), userID, id)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, social)
}

func (s *Server) handleUnlikePost(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	id, ok := parseUUIDParam(w, r, "postId", "post id")
	if !ok {
		return
	}
	social, err := s.Clubs.Unlike(r.Context(), userID, id)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, social)
}

// --- comments ---

type commentRequest struct {
	Body string `json:"body"`
}

func (s *Server) handleListComments(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	id, ok := parseUUIDParam(w, r, "postId", "post id")
	if !ok {
		return
	}
	var after *time.Time
	if raw := r.URL.Query().Get("after"); raw != "" {
		parsed, err := time.Parse(time.RFC3339Nano, raw)
		if err != nil {
			writeError(w, http.StatusBadRequest, "invalid", domain.ReasonInvalidField, "invalid after")
			return
		}
		after = &parsed
	}
	limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
	comments, err := s.Clubs.Comments(r.Context(), userID, id, after, limit)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"comments": comments})
}

func (s *Server) handleCreateComment(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	id, ok := parseUUIDParam(w, r, "postId", "post id")
	if !ok {
		return
	}
	var body commentRequest
	if err := decodeJSON(w, r, &body); err != nil {
		writeDomainError(w, err)
		return
	}
	comment, err := s.Clubs.Comment(r.Context(), userID, id, body.Body)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, comment)
}

func (s *Server) handleDeleteComment(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	id, ok := parseUUIDParam(w, r, "commentId", "comment id")
	if !ok {
		return
	}
	if err := s.Clubs.DeleteComment(r.Context(), userID, id); err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "deleted"})
}
