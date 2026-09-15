package httpx

import (
	"net/http"

	"github.com/google/uuid"
	"github.com/road-crew/api/internal/domain"
	"github.com/road-crew/api/internal/moderation"
)

// --- reports ---

type reportRequest struct {
	// "post" or "comment"; see domain.ReportTarget*.
	TargetKind string `json:"target_kind"`
	TargetID   string `json:"target_id"`
	// One of domain.ReportReasons.
	Reason string `json:"reason"`
	Note   string `json:"note"`
}

func (s *Server) handleCreateReport(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	var body reportRequest
	if err := decodeJSON(w, r, &body); err != nil {
		writeDomainError(w, err)
		return
	}
	targetID, err := uuid.Parse(body.TargetID)
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid", domain.ReasonInvalidField, "invalid target id")
		return
	}
	report, err := s.Moderation.ReportContent(r.Context(), userID, moderation.ReportInput{
		TargetKind: body.TargetKind,
		TargetID:   targetID,
		Reason:     body.Reason,
		Note:       body.Note,
	})
	if err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, report)
}

// --- blocks ---

func (s *Server) handleBlockUser(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	target, ok := parseUUIDParam(w, r, "userId", "user id")
	if !ok {
		return
	}
	if err := s.Moderation.Block(r.Context(), userID, target); err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "blocked"})
}

func (s *Server) handleUnblockUser(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	target, ok := parseUUIDParam(w, r, "userId", "user id")
	if !ok {
		return
	}
	if err := s.Moderation.Unblock(r.Context(), userID, target); err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "unblocked"})
}

func (s *Server) handleListBlocks(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	blocks, err := s.Moderation.Blocks(r.Context(), userID)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"blocks": blocks})
}
