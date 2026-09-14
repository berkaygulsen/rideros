package domain

import (
	"encoding/json"
	"errors"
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
)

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

	MaxRideMembers = 20
)

// ride_events.type values.
const (
	EventSOS = "sos"
)
