package httpx

import (
	"net/http"
	"strconv"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/road-crew/api/internal/club"
	"github.com/road-crew/api/internal/db/sqlcdb"
	"github.com/road-crew/api/internal/domain"
	"github.com/road-crew/api/internal/media"
	"github.com/road-crew/api/internal/ride"
)

type clubResponse struct {
	ID          string    `json:"id"`
	Code        string    `json:"code"`
	Name        string    `json:"name"`
	Description string    `json:"description"`
	AvatarURL   *string   `json:"avatar_url"`
	Visibility  string    `json:"visibility"`
	CreatedAt   time.Time `json:"created_at"`
	// Present on detail and list responses: the caller's own rank.
	Role        string            `json:"role,omitempty"`
	MemberCount int               `json:"member_count,omitempty"`
	Channels    []channelResponse `json:"channels,omitempty"`
	// False when no owner is on Pro: the club reads, but does not run.
	Active bool `json:"active"`
}

type channelResponse struct {
	ID         string `json:"id"`
	Name       string `json:"name"`
	PostPolicy string `json:"post_policy"`
	Position   int    `json:"position"`
}

type clubMemberResponse struct {
	UserID      string     `json:"user_id"`
	Username    string     `json:"username"`
	DisplayName string     `json:"display_name"`
	AvatarURL   *string    `json:"avatar_url"`
	Role        string     `json:"role"`
	JoinedAt    *time.Time `json:"joined_at"`
	// What this rider has earned and what they did to earn it. On the roster
	// because "went to somebody's SOS" is worth knowing about a person before
	// you ever ride with them, which a number of kilometres is not.
	Respect int      `json:"respect"`
	Badges  []string `json:"badges"`
	// So the group screen can say "there is a new rider with you, leave some
	// room". Addressed at the group, never at them.
	Novice bool `json:"novice"`
	// Whether the caller has blocked this member. Blocked members stay on the
	// roster -- the list is who is in the club -- but the app can grey them
	// out and offer to undo it from here.
	Blocked bool `json:"blocked"`
}

func clubSummary(c sqlcdb.Club) clubResponse {
	return clubResponse{
		ID:          c.ID.String(),
		Code:        c.Code,
		Name:        c.Name,
		Description: c.Description,
		AvatarURL:   c.AvatarUrl,
		Visibility:  c.Visibility,
		CreatedAt:   c.CreatedAt,
	}
}

func clubDetail(d club.Detail) clubResponse {
	out := clubSummary(d.Club)
	out.Role = d.Role
	out.MemberCount = d.MemberCount
	out.Channels = channelList(d.Channels)
	out.Active = d.Active
	return out
}

func channelList(channels []sqlcdb.ClubChannel) []channelResponse {
	out := make([]channelResponse, 0, len(channels))
	for _, c := range channels {
		out = append(out, channelResponse{
			ID:         c.ID.String(),
			Name:       c.Name,
			PostPolicy: c.PostPolicy,
			Position:   int(c.Position),
		})
	}
	return out
}

func parseUUIDParam(w http.ResponseWriter, r *http.Request, name, label string) (uuid.UUID, bool) {
	id, err := uuid.Parse(chi.URLParam(r, name))
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid", domain.ReasonInvalidField, "invalid "+label)
		return uuid.Nil, false
	}
	return id, true
}

// --- clubs ---

type createClubRequest struct {
	Name        string `json:"name"`
	Description string `json:"description"`
	Visibility  string `json:"visibility"`
}

func (s *Server) handleCreateClub(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	var body createClubRequest
	if err := decodeJSON(w, r, &body); err != nil {
		writeDomainError(w, err)
		return
	}
	d, err := s.Clubs.Create(r.Context(), userID, club.CreateInput{
		Name:        body.Name,
		Description: body.Description,
		Visibility:  body.Visibility,
	})
	if err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, clubDetail(d))
}

func (s *Server) handleListClubs(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	items, err := s.Clubs.List(r.Context(), userID)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	out := make([]clubResponse, 0, len(items))
	for _, item := range items {
		summary := clubSummary(item.Club)
		summary.Role = item.Role
		out = append(out, summary)
	}
	writeJSON(w, http.StatusOK, map[string]any{"clubs": out})
}

func (s *Server) handleGetClub(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	id, ok := parseUUIDParam(w, r, "id", "club id")
	if !ok {
		return
	}
	d, err := s.Clubs.Get(r.Context(), userID, id)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, clubDetail(d))
}

type updateClubRequest struct {
	Name        *string                 `json:"name"`
	Description *string                 `json:"description"`
	Visibility  *string                 `json:"visibility"`
	AvatarURL   domain.Optional[string] `json:"avatar_url"`
}

func (s *Server) handleUpdateClub(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	id, ok := parseUUIDParam(w, r, "id", "club id")
	if !ok {
		return
	}
	var body updateClubRequest
	if err := decodeJSON(w, r, &body); err != nil {
		writeDomainError(w, err)
		return
	}
	d, err := s.Clubs.Update(r.Context(), userID, id, club.UpdateInput{
		Name:        body.Name,
		Description: body.Description,
		Visibility:  body.Visibility,
		AvatarURL:   body.AvatarURL,
	})
	if err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, clubDetail(d))
}

func (s *Server) handleDeleteClub(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	id, ok := parseUUIDParam(w, r, "id", "club id")
	if !ok {
		return
	}
	if err := s.Clubs.Delete(r.Context(), userID, id); err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "deleted"})
}

func (s *Server) handleClubInvite(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	id, ok := parseUUIDParam(w, r, "id", "club id")
	if !ok {
		return
	}
	inv, err := s.Clubs.Invite(r.Context(), userID, id)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	writeInvite(w, inv)
}

func (s *Server) handleRotateClubInvite(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	id, ok := parseUUIDParam(w, r, "id", "club id")
	if !ok {
		return
	}
	inv, err := s.Clubs.RotateInvite(r.Context(), userID, id)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	writeInvite(w, inv)
}

func writeInvite(w http.ResponseWriter, inv club.Invite) {
	writeJSON(w, http.StatusOK, map[string]string{
		"code":         inv.Code,
		"invite_token": inv.InviteToken,
		"link":         inv.Link,
	})
}

func (s *Server) handleClubPreview(w http.ResponseWriter, r *http.Request) {
	p, err := s.Clubs.PreviewByCode(r.Context(), chi.URLParam(r, "code"))
	if err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"id":           p.ID.String(),
		"code":         p.Code,
		"name":         p.Name,
		"description":  p.Description,
		"visibility":   p.Visibility,
		"member_count": p.MemberCount,
	})
}

// --- membership ---

func (s *Server) handleJoinClub(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	id, ok := parseUUIDParam(w, r, "id", "club id")
	if !ok {
		return
	}
	var body joinRideRequest // same shape: code or invite_token
	if r.ContentLength != 0 {
		if err := decodeJSON(w, r, &body); err != nil {
			writeDomainError(w, err)
			return
		}
	}
	d, err := s.Clubs.Join(r.Context(), userID, id, club.JoinInput{
		Code:        body.Code,
		InviteToken: body.InviteToken,
	})
	if err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, clubDetail(d))
}

func (s *Server) handleLeaveClub(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	id, ok := parseUUIDParam(w, r, "id", "club id")
	if !ok {
		return
	}
	if err := s.Clubs.Leave(r.Context(), userID, id); err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "left"})
}

func (s *Server) handleListClubMembers(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	id, ok := parseUUIDParam(w, r, "id", "club id")
	if !ok {
		return
	}
	rows, err := s.Clubs.Members(r.Context(), userID, id)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	out := make([]clubMemberResponse, 0, len(rows))
	for _, m := range rows {
		out = append(out, clubMemberResponse{
			UserID:      m.UserID.String(),
			Username:    m.Username,
			DisplayName: m.DisplayName,
			AvatarURL:   m.AvatarUrl,
			Role:        m.Role,
			JoinedAt:    m.JoinedAt,
			Respect:     int(m.Respect),
			Badges:      m.Badges,
			Novice:      m.Novice,
			Blocked:     m.Blocked,
		})
	}
	writeJSON(w, http.StatusOK, map[string]any{"members": out})
}

type setRoleRequest struct {
	Role string `json:"role"`
}

func (s *Server) handleSetClubRole(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	id, ok := parseUUIDParam(w, r, "id", "club id")
	if !ok {
		return
	}
	target, ok := parseUUIDParam(w, r, "userId", "user id")
	if !ok {
		return
	}
	var body setRoleRequest
	if err := decodeJSON(w, r, &body); err != nil {
		writeDomainError(w, err)
		return
	}
	d, err := s.Clubs.SetRole(r.Context(), userID, id, target, body.Role)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, clubDetail(d))
}

func (s *Server) handleBanClubMember(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	id, ok := parseUUIDParam(w, r, "id", "club id")
	if !ok {
		return
	}
	target, ok := parseUUIDParam(w, r, "userId", "user id")
	if !ok {
		return
	}
	d, err := s.Clubs.Ban(r.Context(), userID, id, target)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, clubDetail(d))
}

// --- channels ---

type channelRequest struct {
	Name       *string `json:"name"`
	PostPolicy *string `json:"post_policy"`
	Position   *int32  `json:"position"`
}

func (s *Server) handleListChannels(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	id, ok := parseUUIDParam(w, r, "id", "club id")
	if !ok {
		return
	}
	channels, err := s.Clubs.Channels(r.Context(), userID, id)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"channels": channelList(channels)})
}

func (s *Server) handleCreateChannel(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	id, ok := parseUUIDParam(w, r, "id", "club id")
	if !ok {
		return
	}
	var body channelRequest
	if err := decodeJSON(w, r, &body); err != nil {
		writeDomainError(w, err)
		return
	}
	name, policy := "", ""
	if body.Name != nil {
		name = *body.Name
	}
	if body.PostPolicy != nil {
		policy = *body.PostPolicy
	}
	channel, err := s.Clubs.CreateChannel(r.Context(), userID, id, name, policy)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, channelList([]sqlcdb.ClubChannel{channel})[0])
}

func (s *Server) handleUpdateChannel(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	id, ok := parseUUIDParam(w, r, "channelId", "channel id")
	if !ok {
		return
	}
	var body channelRequest
	if err := decodeJSON(w, r, &body); err != nil {
		writeDomainError(w, err)
		return
	}
	channel, err := s.Clubs.UpdateChannel(r.Context(), userID, id, body.Name, body.PostPolicy, body.Position)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, channelList([]sqlcdb.ClubChannel{channel})[0])
}

func (s *Server) handleDeleteChannel(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	id, ok := parseUUIDParam(w, r, "channelId", "channel id")
	if !ok {
		return
	}
	if err := s.Clubs.DeleteChannel(r.Context(), userID, id); err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "deleted"})
}

// --- posts ---

type postRequest struct {
	Body        string            `json:"body"`
	Attachments []club.Attachment `json:"attachments"`
}

func (s *Server) handleListPosts(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	id, ok := parseUUIDParam(w, r, "channelId", "channel id")
	if !ok {
		return
	}
	var before *time.Time
	if raw := r.URL.Query().Get("before"); raw != "" {
		parsed, err := time.Parse(time.RFC3339Nano, raw)
		if err != nil {
			writeError(w, http.StatusBadRequest, "invalid", domain.ReasonInvalidField, "invalid before")
			return
		}
		before = &parsed
	}
	limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
	posts, err := s.Clubs.Posts(r.Context(), userID, id, before, limit)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"posts": posts})
}

func (s *Server) handleCreatePost(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	id, ok := parseUUIDParam(w, r, "channelId", "channel id")
	if !ok {
		return
	}
	var body postRequest
	if err := decodeJSON(w, r, &body); err != nil {
		writeDomainError(w, err)
		return
	}
	post, err := s.Clubs.Post(r.Context(), userID, id, club.PostInput{
		Body:        body.Body,
		Attachments: body.Attachments,
	})
	if err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, post)
}

func (s *Server) handleGetPost(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	id, ok := parseUUIDParam(w, r, "postId", "post id")
	if !ok {
		return
	}
	post, err := s.Clubs.GetPost(r.Context(), userID, id)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, post)
}

func (s *Server) handleEditPost(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	id, ok := parseUUIDParam(w, r, "postId", "post id")
	if !ok {
		return
	}
	var body postRequest
	if err := decodeJSON(w, r, &body); err != nil {
		writeDomainError(w, err)
		return
	}
	post, err := s.Clubs.EditPost(r.Context(), userID, id, body.Body)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, post)
}

func (s *Server) handleDeletePost(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	id, ok := parseUUIDParam(w, r, "postId", "post id")
	if !ok {
		return
	}
	if err := s.Clubs.DeletePost(r.Context(), userID, id); err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "deleted"})
}

type pinRequest struct {
	Pinned bool `json:"pinned"`
}

func (s *Server) handlePinPost(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	id, ok := parseUUIDParam(w, r, "postId", "post id")
	if !ok {
		return
	}
	var body pinRequest
	if err := decodeJSON(w, r, &body); err != nil {
		writeDomainError(w, err)
		return
	}
	post, err := s.Clubs.SetPinned(r.Context(), userID, id, body.Pinned)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, post)
}

func (s *Server) handleListPinned(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	id, ok := parseUUIDParam(w, r, "id", "club id")
	if !ok {
		return
	}
	posts, err := s.Clubs.Pinned(r.Context(), userID, id)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"posts": posts})
}

// --- club rides ---

type scheduleRideRequest struct {
	ChannelID  string     `json:"channel_id"`
	Title      string     `json:"title"`
	Visibility string     `json:"visibility"`
	StartsAt   *time.Time `json:"starts_at"`
	EndsAt     *time.Time `json:"ends_at"`
}

func (s *Server) handleScheduleClubRide(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	id, ok := parseUUIDParam(w, r, "id", "club id")
	if !ok {
		return
	}
	var body scheduleRideRequest
	if err := decodeJSON(w, r, &body); err != nil {
		writeDomainError(w, err)
		return
	}
	channelID, err := uuid.Parse(body.ChannelID)
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid", domain.ReasonInvalidField, "invalid channel_id")
		return
	}
	post, err := s.Clubs.ScheduleRide(r.Context(), userID, id, channelID, ride.CreateInput{
		Title:      body.Title,
		Visibility: body.Visibility,
		StartsAt:   body.StartsAt,
		EndsAt:     body.EndsAt,
	})
	if err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, post)
}

func (s *Server) handleListClubRides(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	id, ok := parseUUIDParam(w, r, "id", "club id")
	if !ok {
		return
	}
	limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
	rides, err := s.Clubs.Rides(r.Context(), userID, id, limit)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	out := make([]rideResponse, 0, len(rides))
	for _, item := range rides {
		out = append(out, rideSummary(item))
	}
	writeJSON(w, http.StatusOK, map[string]any{"rides": out})
}

// --- media ---

func (s *Server) handleClubMedia(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	id, ok := parseUUIDParam(w, r, "id", "club id")
	if !ok {
		return
	}
	// Membership first: an upload is as much a club write as the post is.
	if _, err := s.Clubs.Get(r.Context(), userID, id); err != nil {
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
		"clubs/"+id.String(),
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

// --- the club's till ------------------------------------------------------

type creditEventResponse struct {
	ID string `json:"id"`
	// Positive earned, negative spent.
	Delta int32 `json:"delta"`
	// "join" or "grant".
	Kind string `json:"kind"`
	// Who joined, or who received the Pro. Null when that account is gone.
	Username  string    `json:"username"`
	CreatedAt time.Time `json:"created_at"`
}

// handleClubTill is the affiliate screen.
//
// There is no separate affiliate code: the club's own invite code IS the
// code, because a club that has to hand out two codes hands out the wrong
// one, and the one that already exists is already on the poster and in the
// WhatsApp group.
//
// Members see it, not only moderators. A till whose spending only the
// president can see is a till the club stops trusting.
func (s *Server) handleClubTill(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	clubID, ok := parseUUIDParam(w, r, "id", "club id")
	if !ok {
		return
	}
	till, err := s.Clubs.Till(r.Context(), userID, clubID)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, tillOf(till))
}

// handleGrantPro spends the till on Pro for one member. Owner only: it is the
// club's money, it is irreversible, and a moderator who can hand out Pro is a
// moderator who hands it to themselves.
func (s *Server) handleGrantPro(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	clubID, ok := parseUUIDParam(w, r, "id", "club id")
	if !ok {
		return
	}
	var body struct {
		UserID string `json:"user_id"`
		Months int    `json:"months"`
	}
	if err := decodeJSON(w, r, &body); err != nil {
		writeDomainError(w, err)
		return
	}
	memberID, err := uuid.Parse(body.UserID)
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid", domain.ReasonInvalidField, "user_id")
		return
	}
	if body.Months == 0 {
		body.Months = 1
	}
	till, err := s.Clubs.Grant(r.Context(), userID, clubID, memberID, body.Months)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, tillOf(till))
}

func tillOf(till club.Till) map[string]any {
	events := make([]creditEventResponse, 0, len(till.Events))
	for _, e := range till.Events {
		row := creditEventResponse{
			ID:        e.ID.String(),
			Delta:     e.Delta,
			Kind:      e.Kind,
			CreatedAt: e.CreatedAt,
		}
		if e.Username != nil {
			row.Username = *e.Username
		}
		if e.DisplayName != nil && *e.DisplayName != "" {
			row.Username = *e.DisplayName
		}
		events = append(events, row)
	}
	return map[string]any{
		"balance": till.Balance,
		// The prices come from the server rather than the app: they are
		// policy, and a client with a stale copy of one lies to a president.
		"per_join":          till.PerJoin,
		"per_pro_month":     till.PerProMonth,
		"monthly_cap":       till.MonthlyCap,
		"earned_this_month": till.EarnedThisMonth,
		"code":              till.Code,
		"link":              till.Link,
		"events":            events,
	}
}
