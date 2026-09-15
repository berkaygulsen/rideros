package domain

import (
	"encoding/json"
	"errors"
	"time"
)

var (
	ErrNotFound     = errors.New("not found")
	ErrUnauthorized = errors.New("unauthorized")
	ErrForbidden    = errors.New("forbidden")
	ErrConflict     = errors.New("conflict")
	ErrInvalid      = errors.New("invalid")
	ErrRateLimited  = errors.New("rate limited")
)

// Error is a domain error with a stable, machine-readable Reason.
// Kind is one of the Err* sentinels above and decides the HTTP status.
// Clients branch on Reason; Message is for humans and logs.
type Error struct {
	Kind    error
	Reason  string
	Message string
}

func (e *Error) Error() string { return e.Kind.Error() + ": " + e.Message }

func (e *Error) Unwrap() error { return e.Kind }

// E builds a domain error. Message keeps the historical text (e.g. "ride is full").
func E(kind error, reason, message string) error {
	return &Error{Kind: kind, Reason: reason, Message: message}
}

// ReasonOf returns the Reason of the first domain Error in err's chain.
func ReasonOf(err error) string {
	var de *Error
	if errors.As(err, &de) {
		return de.Reason
	}
	return ""
}

// Reasons returned to clients in error.reason.
const (
	ReasonInvalidJSON        = "invalid_json"
	ReasonInvalidToken       = "invalid_token"
	ReasonInvalidField       = "invalid_field"
	ReasonUserNotFound       = "user_not_found"
	ReasonUsernameTaken      = "username_taken"
	ReasonRideNotFound       = "ride_not_found"
	ReasonMembershipNotFound = "membership_not_found"
	ReasonNotMember          = "not_member"
	ReasonOwnerOnly          = "owner_only"
	ReasonKicked             = "kicked"
	ReasonInviteRequired     = "invite_required"
	ReasonRideFull           = "ride_full"
	ReasonRideClosed         = "ride_closed"
	ReasonRideNotLive        = "ride_not_live"
	ReasonRideNotEditable    = "ride_not_editable"
	ReasonRideCannotStart    = "ride_cannot_start"
	ReasonRideCannotEnd      = "ride_cannot_end"
	ReasonRideCannotCancel   = "ride_cannot_cancel"
	ReasonOwnerCannotLeave   = "owner_cannot_leave"
	ReasonCodeExhausted      = "code_exhausted"
	ReasonSOSThrottled       = "sos_throttled"
	ReasonRideNotStarted     = "ride_not_started"
	ReasonClubNotFound       = "club_not_found"
	ReasonNotClubMember      = "not_club_member"
	ReasonClubRoleRequired   = "club_role_required"
	ReasonBanned             = "banned"
	ReasonClubFull           = "club_full"
	ReasonLastOwner          = "last_owner"
	ReasonChannelNotFound    = "channel_not_found"
	ReasonPostNotFound       = "post_not_found"
	ReasonLastChannel        = "last_channel"
	ReasonPostEmpty          = "post_empty"
	ReasonCommentNotFound    = "comment_not_found"
	ReasonCommentEmpty       = "comment_empty"
	ReasonAttachmentTooLarge = "attachment_too_large"
	ReasonAttachmentType     = "attachment_type"
	ReasonMediaUnavailable   = "media_unavailable"
	ReasonProRequired        = "pro_required"
	ReasonClubPaused         = "club_paused"
	ReasonScheduleNotFound   = "schedule_not_found"
	ReasonHistoryTooOld      = "history_too_old"
	// Distinct from ride_full so the app can offer the upgrade that lifts it
	// instead of just saying no.
	ReasonRideFullFree = "ride_full_free"
	// Moderation. already_reported is a conflict the app may show as the same
	// confirmation as a first report: the reporter's intent was honoured, the
	// second row simply was not written.
	ReasonAlreadyReported = "already_reported"
	ReasonBlockSelf       = "block_self"
	ReasonReportReason    = "report_reason"
	ReasonReportTarget    = "report_target"
)

// What a rider can be reporting. The id in a report means a row in
// club_posts or club_post_comments depending on which of these it carries.
const (
	ReportTargetPost    = "post"
	ReportTargetComment = "comment"
)

// Why they are reporting it. Deliberately short: a list a rider reads in one
// glance at a petrol station gets used, and a list of twenty gets "other".
// These strings are also the CHECK constraint in 0009_moderation, and the
// client mirrors them, so adding one is a migration.
const (
	ReportSpam       = "spam"
	ReportHarassment = "harassment"
	ReportHate       = "hate"
	ReportSexual     = "sexual"
	ReportViolence   = "violence"
	ReportOther      = "other"
)

// MaxReportNote bounds the optional free text. A report is a pointer at
// something, not an essay about it.
const MaxReportNote = 1000

// ReportReasons is the list in the order the app should offer it: the two
// people actually pick first, then the rest, then the escape hatch.
var ReportReasons = []string{
	ReportSpam,
	ReportHarassment,
	ReportHate,
	ReportSexual,
	ReportViolence,
	ReportOther,
}

// ValidReportReason reports whether v is one of ReportReasons.
func ValidReportReason(v string) bool {
	for _, r := range ReportReasons {
		if v == r {
			return true
		}
	}
	return false
}

// ValidReportTarget reports whether v is a kind of thing that can be reported.
func ValidReportTarget(v string) bool {
	return v == ReportTargetPost || v == ReportTargetComment
}

// Optional distinguishes an absent JSON field (Set=false) from an explicit
// null (Set=true, Value=nil) so PATCH endpoints can clear nullable columns.
type Optional[T any] struct {
	Set   bool
	Value *T
}

func (o *Optional[T]) UnmarshalJSON(b []byte) error {
	o.Set = true
	if string(b) == "null" {
		o.Value = nil
		return nil
	}
	var v T
	if err := json.Unmarshal(b, &v); err != nil {
		return err
	}
	o.Value = &v
	return nil
}

const (
	VisibilityPublic  = "public"
	VisibilityPrivate = "private"

	StatusDraft     = "draft"
	StatusLive      = "live"
	StatusEnded     = "ended"
	StatusCancelled = "cancelled"

	RoleOwner  = "owner"
	RoleLeader = "leader"
	RoleRider  = "rider"

	MemberJoined = "joined"
	MemberLeft   = "left"
	MemberKicked = "kicked"

	// Ride capacity is the plan line the organiser feels, before the engine
	// starts: a small crew rides free, a real group ride needs someone on Pro.
	// MaxRideMembers stays the ceiling LiveKit rooms are sized for.
	MaxRideMembers     = 20
	MaxRideMembersFree = 6

	ClubOwner     = "owner"
	ClubModerator = "moderator"
	ClubMember    = "member"

	ClubMemberJoined = "joined"
	ClubMemberLeft   = "left"
	ClubMemberBanned = "banned"

	PostEveryone   = "everyone"
	PostModerators = "moderators"

	PlanFree = "free"
	PlanPro  = "pro"

	// A club is a riding group, not a social network: big enough for the
	// largest clubs we have seen, small enough that the feed stays readable.
	MaxClubMembers = 500
	// Enough channels to separate announcements, rides and chatter.
	MaxClubChannels = 10
	MaxPostBody     = 4000
	MaxAttachments  = 4
	// A comment is a reply, not a post: short enough that a thread stays
	// readable on a phone held at a petrol station.
	MaxCommentBody = 1000
	// One page of a comment thread. Threads are read oldest-first and
	// paged forward, so this is a ceiling, not a limit on the thread.
	MaxCommentPage = 100
)

// IsPro reports whether a plan is currently entitled. An expiry in the past
// means a renewal webhook never arrived: degrade rather than stay unlocked.
func IsPro(plan string, expiresAt *time.Time) bool {
	if plan != PlanPro {
		return false
	}
	return expiresAt == nil || expiresAt.After(time.Now())
}

// RideCapacity is how many riders one ride may hold, by its owner's plan.
func RideCapacity(plan string, expiresAt *time.Time) int {
	if IsPro(plan, expiresAt) {
		return MaxRideMembers
	}
	return MaxRideMembersFree
}

// FreeHistoryWindow is how far back a free rider can read their own rides.
const FreeHistoryWindow = 30 * 24 * time.Hour

// ClubRank orders roles so permission checks read as a comparison.
func ClubRank(role string) int {
	switch role {
	case ClubOwner:
		return 2
	case ClubModerator:
		return 1
	default:
		return 0
	}
}

// ride_events.type values.
const (
	EventSOS = "sos"
)
