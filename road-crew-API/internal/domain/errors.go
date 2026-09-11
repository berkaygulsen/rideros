package domain

import "errors"

var (
	ErrNotFound     = errors.New("not found")
	ErrUnauthorized = errors.New("unauthorized")
	ErrForbidden    = errors.New("forbidden")
	ErrConflict     = errors.New("conflict")
	ErrInvalid      = errors.New("invalid")
)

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
