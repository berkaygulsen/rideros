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
	// Garage. A reminder with neither a kilometre interval nor a date is not
	// a reminder at all, which the client can only tell the rider if it can
	// tell that refusal apart from a bad field.
	ReasonBikeNotFound     = "bike_not_found"
	ReasonBikeLimit        = "bike_limit"
	ReasonReminderNotFound = "reminder_not_found"
	ReasonReminderKind     = "reminder_kind"
	ReasonReminderAxis     = "reminder_axis"
	ReasonExpenseNotFound  = "expense_not_found"
	// Hazards. hazard_kind is its own reason because the client's list of
	// kinds is a mirror of the server's, and a build that has drifted needs
	// to say so rather than blaming the rider's tap.
	ReasonHazardNotFound = "hazard_not_found"
	ReasonHazardKind     = "hazard_kind"
	ReasonHazardOwnPin   = "hazard_own_pin"
	// Safety. alert_closed is its own reason rather than a not-found because
	// the app has to tell two very different things apart: an alert that was
	// never there, and one somebody already answered -- the second is good
	// news and the screen says so.
	ReasonContactNotFound = "contact_not_found"
	ReasonContactLimit    = "contact_limit"
	ReasonAlertNotFound   = "alert_not_found"
	ReasonAlertClosed     = "alert_closed"
	ReasonFollowNotFound  = "follow_not_found"
	ReasonBlackBoxTooBig  = "black_box_too_big"
	// Group integrity. leader_only rather than owner_only because a duty is
	// handed out while riding, and the rider doing the handing out is the one
	// at the front -- who is often not the person who created the ride.
	ReasonLeaderOnly   = "leader_only"
	ReasonDutyInvalid  = "duty_invalid"
	ReasonSignalKind   = "signal_kind"
	ReasonMarkNotFound = "mark_not_found"
	ReasonMarkClosed   = "mark_closed"
	// The rider holding a junction cannot be one of the riders who went past
	// it, and a mark that counted its own marker would release immediately.
	ReasonMarkOwnPass = "mark_own_pass"
	// Community. respect_capped is not an error the rider did anything to
	// deserve, and the app says so gently: the thing they did still counted,
	// it just does not pay twice in one day. It is only ever returned from
	// reads that explain a ledger, never from the action itself.
	ReasonRespectCapped = "respect_capped"
	ReasonBoardMonth    = "board_month"
	// Segments. A stretch of road is made out of a ride the rider actually
	// rode, so most of what can go wrong is about that ride: it has no saved
	// trace, or the slice they picked is too short or too long to be a road.
	ReasonSegmentNotFound   = "segment_not_found"
	ReasonSegmentRange      = "segment_range"
	ReasonSegmentLength     = "segment_length"
	ReasonSegmentNoRoute    = "segment_no_route"
	ReasonSegmentLimit      = "segment_limit"
	ReasonSegmentVisibility = "segment_visibility"
	ReasonSegmentScope      = "segment_scope"
	// The volunteer pool. angel_off is what a rider gets for a position
	// update when they have not opted in: not an error they made, and the app
	// answers it by offering the switch rather than by apologising.
	ReasonAngelOff = "angel_off"
	// Reaching strangers is throttled where raising an alert is not. See the
	// comment on domain.AngelThrottle.
	ReasonAngelThrottled = "angel_throttled"
	// The partner network. partner_not_called is the review gate: a rating
	// from somebody who never rang the shop is a rating about something else.
	ReasonPartnerNotFound  = "partner_not_found"
	ReasonPartnerKind      = "partner_kind"
	ReasonPartnerNotCalled = "partner_not_called"
	ReasonPartnerRating    = "partner_rating"
	ReasonCallThrottled    = "call_throttled"
	// The club till. no_credit is a balance answer, not a failure of the
	// request, so the screen shows what it would cost rather than an error.
	ReasonNoCredit      = "no_credit"
	ReasonCreditGrantee = "credit_grantee"
	// The website's two forms. apply_throttled is per IP rather than per
	// rider, because nobody applying has an account yet.
	ReasonApplicationKind     = "application_kind"
	ReasonApplicationCategory = "application_category"
	ReasonApplyThrottled      = "apply_throttled"
	// The socket ticket. Spent, expired and never-existed are one answer, the
	// same as a follow token: a prober learns nothing about which. A ticket
	// minted for another room is its own reason, because that one is a client
	// bug rather than a race, and it has to be findable in a log.
	ReasonTicketInvalid = "ticket_invalid"
	ReasonTicketScope   = "ticket_scope"
)

// The two forms on the website, and what each one may say it is.
//
// The partner categories are deliberately the same four strings as
// partners.kind (partner.ValidKind), so an accepted application is copied
// across rather than translated.
const (
	ApplicationPartner   = "partner"
	ApplicationAffiliate = "affiliate"

	// A club president after the credit code, or an individual creator. The
	// distinction matters because only the first has a club to pay into: see
	// club_credit_events in 0017_network.
	AffiliateClub    = "club"
	AffiliateCreator = "creator"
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
	// VisibilitySolo is a ride of one: no invite, no room, no seats to fill.
	VisibilitySolo = "solo"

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

// IsPro reports whether a rider is currently entitled, by either route.
//
// Two routes, three columns, and they must never be read separately. The
// store owns plan and expiresAt: billing.Sync overwrites both from whatever
// RevenueCat says, so anything written there by us is gone at the next
// webhook. A club that spent its till on one of its members owns grantUntil,
// which the store never touches. Either being live is entitlement.
//
// An expiry in the past on the store side means a renewal webhook never
// arrived: degrade rather than stay unlocked.
func IsPro(plan string, expiresAt, grantUntil *time.Time) bool {
	if grantUntil != nil && grantUntil.After(time.Now()) {
		return true
	}
	if plan != PlanPro {
		return false
	}
	return expiresAt == nil || expiresAt.After(time.Now())
}

// The club affiliate till: what a join is worth and what Pro costs.
//
// Credit, never cash. A percentage paid to a club president is stopaj, an
// invoice and a tax filing that club has never had to make, for a couple of
// hundred lira a month; credit that becomes Pro for the club's own members is
// worth more to them, costs us the same, and is nobody's taxable income.
const (
	// One join, one credit, once per rider per club ever -- the unique index
	// on club_credit_events is what makes "ever" true.
	//
	// ponytail: paid on the join rather than on that rider's first finished
	// ride, which is the rule respect.invites uses and the better one ("an
	// install is not a rider"). The ceiling is a club president with a stack
	// of throwaway accounts, and what holds it down today is the monthly cap
	// below plus the fact that a credit is worth about a lira. The upgrade is
	// to move the award to the same hook respect.invites already fires from,
	// where the new rider has actually ridden somewhere.
	ClubCreditPerJoin = 1
	// What a month of Pro costs the till. Ten members brought, one member
	// carried -- a club of fifty that grows steadily keeps its president on
	// Pro and never sees a bank transfer.
	ClubCreditPerProMonth = 10
	// The most one club may earn in a rolling month. A club that is genuinely
	// recruiting fifty riders a month is a club we want to talk to by hand,
	// and one that appears to be is a club we want to look at by hand. Both
	// are the same conversation, which is why it is a cap and not a ban.
	ClubCreditMonthlyCap = 50
	// The most Pro one grant may buy at once. Longer than this should be a
	// decision somebody makes twice.
	ClubCreditMaxMonths = 12
	// One page of the till's ledger.
	ClubCreditPage = 50
)

// RideCapacity is how many riders one ride may hold, by its owner's plan.
func RideCapacity(plan string, expiresAt, grantUntil *time.Time) int {
	if IsPro(plan, expiresAt, grantUntil) {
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

// What a rider is doing for the group, beside whatever role they hold.
//
// Role says who may administer the ride; duty says where they sit in the
// formation. They are orthogonal on purpose: the owner of a ride is very
// often its sweep, and the leader is very often the one holding the junction.
//
// These strings are the CHECK constraint in 0014_formation and the client
// mirrors them, so adding one is a migration.
const (
	// The rider at the front, whose line the group follows.
	DutyLead = "lead"
	// The rider who closes the door. Behind the sweep there is nobody, which
	// is the single fact every other part of this phase is built on: a
	// junction is clear when the sweep is past it, and not before.
	DutySweep = "sweep"
	// The rider currently holding junctions. Rotates through a group in
	// practice, so it is reassigned rather than permanent.
	DutyMarker = "marker"
)

// Duties in the order the app should offer them.
var Duties = []string{DutyLead, DutySweep, DutyMarker}

// ValidDuty reports whether v is one of Duties.
func ValidDuty(v string) bool {
	for _, d := range Duties {
		if v == d {
			return true
		}
	}
	return false
}

// A one-tap message to the rest of the group.
//
// Nothing about these is stored: a signal is a shout across a forecourt, and
// a shout does not need a row. It goes out on the ride's live channel, every
// phone says it out loud, and it is over. What the group does about it is a
// conversation on the voice channel, which is the part we already have.
const (
	// "I need to stop." Fuel, a toilet, a glove that has come apart.
	SignalRest = "rest"
	// "Wait for me." The one a rider presses before they become a problem.
	SignalWait = "wait"
	// "I'm moving again." Clears the other two.
	SignalRolling = "rolling"
)

// ValidGroupSignal reports whether v is one the client may send.
func ValidGroupSignal(v string) bool {
	return v == SignalRest || v == SignalWait || v == SignalRolling
}

// Why a held junction was let go. Not equally trustworthy, and the app says
// which it was: a mark the sweep rode past is a group that is definitely
// whole, and one the marker gave up on is not.
const (
	// The sweep came past. The only one that proves nobody was left behind.
	ReleaseBySweep = "sweep"
	// Every rider the ride knows about came past. Used when no sweep has been
	// named, which is most small groups.
	ReleaseByAll = "all"
	// The marker decided they had waited long enough.
	ReleaseByManual = "manual"
)

// What a bike reminder can be about. The kilometre ones are what every app
// has; the date ones are what actually costs a rider money in Turkey -- an
// expired muayene or an unpaid MTV is a fine, not an inconvenience.
//
// These strings are also the CHECK constraint in 0011_garage and the client
// mirrors them, so adding one is a migration. Anything not on the list is
// ReminderCustom, which carries its own label.
const (
	ReminderChain      = "chain"
	ReminderOil        = "oil"
	ReminderTyres      = "tyres"
	ReminderBrakePads  = "brake_pads"
	ReminderAirFilter  = "air_filter"
	ReminderInspection = "inspection"
	ReminderInsurance  = "insurance"
	ReminderKasko      = "kasko"
	ReminderMTV        = "mtv"
	ReminderBrakeFluid = "brake_fluid"
	ReminderTyreAge    = "tyre_age"
	ReminderCustom     = "custom"
)

// ReminderKinds is the list in the order the app should offer it.
var ReminderKinds = []string{
	ReminderChain,
	ReminderOil,
	ReminderTyres,
	ReminderBrakePads,
	ReminderAirFilter,
	ReminderInspection,
	ReminderInsurance,
	ReminderKasko,
	ReminderMTV,
	ReminderBrakeFluid,
	ReminderTyreAge,
	ReminderCustom,
}

// ValidReminderKind reports whether v is one of ReminderKinds.
func ValidReminderKind(v string) bool {
	for _, k := range ReminderKinds {
		if v == k {
			return true
		}
	}
	return false
}

// Garage bounds. A garage is the bikes someone owns, not a dealership, and
// every one of these is a trust boundary an app cannot be relied on to keep.
const (
	MaxBikes = 12
	// One text field's worth. Longer than any make and model together.
	MaxBikeField = 80
	MaxBikeNote  = 500
	// A 1900 bike is a museum piece, and a year in the future is a typo.
	MinBikeYear = 1900
	// Ten million kilometres in metres: past any odometer, short of the
	// overflow a fat-fingered paste would otherwise write.
	MaxOdometerM = 10_000_000_000
	// A hundred thousand kilometres between services is nobody's interval.
	MaxReminderIntervalM = 100_000_000
	// Ten years. Longer than that is a date, not an interval.
	MaxReminderIntervalDays = 3650
	// Ten million lira in kuruş. A bike costs less than the ceiling.
	MaxExpenseMinor = 1_000_000_000
)

// DefaultReminders are the three every bike gets when it is added, in metres:
// chain oil every 500 km, engine oil every 5,000, tyres every 15,000. They
// are a starting point, not a rule -- a rider changes any of them, and the
// date-based ones (muayene, sigorta, MTV) are added by hand because only the
// rider knows when theirs falls due.
var DefaultReminders = []struct {
	Kind      string
	IntervalM int64
}{
	{ReminderChain, 500_000},
	{ReminderOil, 5_000_000},
	{ReminderTyres, 15_000_000},
}

// What a rider can drop a pin on.
//
// These strings are the CHECK constraint in 0012_hazards and the client
// mirrors them, so adding one is a migration. The list is short on purpose:
// a grid a rider picks from with a glove on, at a glance, while moving.
const (
	HazardSpeedCamera = "speed_camera"
	HazardPolice      = "police"
	HazardAccident    = "accident"
	HazardOil         = "oil"
	HazardGravel      = "gravel"
	HazardRoadworks   = "roadworks"
	HazardPothole     = "pothole"
	HazardAnimal      = "animal"
)

// HazardKinds is the list in the order the app should offer it: the two a
// rider reaches for most, then the surface hazards, then the rest.
var HazardKinds = []string{
	HazardSpeedCamera,
	HazardPolice,
	HazardAccident,
	HazardOil,
	HazardGravel,
	HazardRoadworks,
	HazardPothole,
	HazardAnimal,
}

// HazardLives is how long each kind is believed without anyone vouching for
// it, which is the single number that decides whether this map is worth
// opening. Too long and the map fills with ghosts; too short and a real
// hazard is gone before the next rider reaches it.
//
// Each figure is how long the thing itself tends to last, not how long the
// data is convenient:
//
//   - a mobile speed trap is set up for a shift, but the van moves; four
//     hours is one shift's worth. Fixed cameras are the permanent layer.
//   - police at the roadside are usually gone within the hour, but the queue
//     they leave behind is not.
//   - a crash is cleared inside two hours on anything but a motorway.
//   - diesel stays slippery until it rains or the road is washed: a day.
//   - gravel washed onto a bend sits there until a council truck comes.
//   - roadworks are booked in weeks; a week between confirmations is already
//     generous, and one confirmation renews it.
//   - a pothole outlives the app. It still expires, because the one thing
//     worse than an unmarked pothole is a pin on a road that was resurfaced
//     last spring.
//   - an animal is a moment. This one is nearly always stale, and is kept
//     short so it does not train riders to ignore the rest.
var HazardLives = map[string]time.Duration{
	HazardSpeedCamera: 4 * time.Hour,
	HazardPolice:      1 * time.Hour,
	HazardAccident:    2 * time.Hour,
	HazardOil:         24 * time.Hour,
	HazardGravel:      24 * time.Hour,
	HazardRoadworks:   7 * 24 * time.Hour,
	HazardPothole:     30 * 24 * time.Hour,
	HazardAnimal:      30 * time.Minute,
}

// ValidHazardKind reports whether v is one of HazardKinds.
func ValidHazardKind(v string) bool {
	_, ok := HazardLives[v]
	return ok
}

// Hazard bounds and thresholds.
const (
	// Two riders saying it is gone drops a reported pin. Two, not one,
	// because a rider who passes on the far carriageway, or misses a van
	// parked behind a bridge, would otherwise delete a real warning for
	// everyone behind them.
	HazardDenyLimit = 2
	// A permanent pin -- a fixed EDS gantry, a chronic black spot -- takes
	// rather more convincing. Gantries do come down, but not because three
	// people in a bad mood said so.
	HazardPermanentDenyLimit = 6
	// A new report this close to an existing one of the same kind, pointing
	// the same way, is the same hazard: it confirms rather than duplicates.
	// About the length of a motorway slip road, and comfortably inside the
	// error of a phone GPS at speed.
	HazardDedupeM = 150
	// How far apart two headings may be and still count as the same
	// direction of travel. Wide enough for a sweeping bend, narrow enough to
	// keep the opposite carriageway out.
	HazardHeadingToleranceDeg = 60
	// The largest box a client may ask for in one go. A rider needs what is
	// on the road ahead, not a county.
	HazardMaxRadiusKM = 50
	HazardMaxResults  = 500
	// Rows past their expiry are invisible to every read; this is only about
	// not keeping them forever.
	HazardPurgeGraceDays = 7
)

// Fuel bounds. A tank larger than these is a jerry can in a van, and a bike
// that drinks more than fifty litres per hundred kilometres is a typo.
const (
	MaxTankL             = 100.0
	MaxConsumptionL100km = 50.0
)

// The SOS ladder: how far out an unanswered alert has reached.
//
// Rung by rung rather than everyone at once, because "everyone at once" is
// how twenty phones learn to ignore the word SOS. The group is on the same
// road and can be there in minutes; the club is the same evening; the
// emergency contact is the person who will ring a hospital. Each rung is
// only used because the one before it went unanswered.
const (
	// The riders on this ride. Empty for a solo rider, which is exactly why
	// the ladder exists.
	SOSStageGroup = 0
	// Everyone in every club the rider belongs to.
	SOSStageClub = 1
	// The numbers the rider wrote down themselves.
	SOSStageContacts = 2
	// Volunteers who opted in, inside five kilometres. Last on purpose:
	// these are strangers, and waking a stranger is worth doing only once
	// everybody who already knows this rider has failed to answer. By the
	// time this rung fires, three minutes have gone by and nobody has come.
	SOSStageAngels = 3
	// The same pool, widened to fifteen kilometres. One widening, not five:
	// a volunteer forty kilometres away is an hour away, and an hour is not
	// help, it is a notification.
	SOSStageAngelsWide = 4
	// Out of rungs. Nothing further is sent and next_at is null.
	SOSStageDone = 5
)

// AngelRadiusKM is how far out a volunteer rung reaches, and false for a
// stage that is not a volunteer rung at all.
//
// The radius lives in the stage number rather than in a column, which is what
// keeps the sweep unchanged: widening the ring and climbing a rung are the
// same operation, so an alert that was mid-climb when the server restarted
// carries on from the right ring without anything having to remember it.
func AngelRadiusKM(stage int) (float64, bool) {
	switch stage {
	case SOSStageAngels:
		return 5, true
	case SOSStageAngelsWide:
		return 15, true
	default:
		return 0, false
	}
}

// The volunteer pool.
const (
	// How stale a volunteer's last known position may be and still count.
	//
	// A week, because the position is only ever written when the app already
	// had a fix for its own reasons -- there is no background poll to make it
	// fresher, by design. A rider who has not opened the app in a week is
	// probably not on that road today, and pushing them is noise.
	AngelStaleAfter = 7 * 24 * time.Hour
	// How many volunteers one rung wakes. A cap rather than everybody in the
	// ring: twenty phones is already more than enough to produce one answer,
	// and the ring widening exists for when it is not.
	AngelMaxPerStage = 20
	// The rows one box query may return before the true-distance filter. Ten
	// times the cap, so a dense city still has plenty to sort.
	AngelBoxLimit = 200
	// How often one rider may reach the volunteer pool.
	//
	// Raising an alert is deliberately not throttled (see safety.Raise): a
	// second real emergency after a cancelled false alarm must go through.
	// Reaching strangers is different. A rider who raises six alerts in an
	// hour has their group and their club woken six times -- those are people
	// who know them and can judge -- but the pool is rung once. That is the
	// whole anti-abuse story for the volunteer rung, and it costs one Redis
	// key.
	AngelThrottle = 30 * time.Minute
	// Two decimal places, about 1.1 km of latitude. What a stored volunteer
	// position is rounded to before it is written, server-side, so a client
	// that sends a precise fix still only leaves a square behind.
	AngelGridDecimals = 2
)

// SOSStageInterval is how long a rung is given to produce an answer.
//
// A minute is long enough that a rider fumbling a glove off can cancel before
// their club is woken up, and short enough that a rider who is actually
// unconscious reaches their emergency contact inside three minutes. It is not
// a knob: a rider who set it to ten minutes would be quietly disabling the
// feature, and one who set it to ten seconds would be spamming their club.
const SOSStageInterval = 60 * time.Second

// SOSSweep is how often the ladder is checked for rungs that have come due.
// Well under the interval, so the lag it adds is noise rather than a delay.
const SOSSweep = 5 * time.Second

// SOSSweepBatch caps one pass. Every alert past this waits five seconds,
// which is the right trade when the alternative is one slow pass holding
// locks on a thousand rows.
const SOSSweepBatch = 100

// What started an alert. A held button means the rider was conscious a
// second ago; the accelerometer means nobody has confirmed anything.
const (
	SOSSourceManual = "manual"
	SOSSourceCrash  = "crash"
)

// ValidSOSSource reports whether v is one the client may send.
func ValidSOSSource(v string) bool {
	return v == SOSSourceManual || v == SOSSourceCrash
}

// Emergency contacts and the black box.
const (
	// Three numbers. A rider who lists eight has not thought about which one
	// picks up at two in the morning, and the ladder rings all of them at
	// once anyway.
	MaxEmergencyContacts = 3
	MaxContactName       = 80
	MaxContactPhone      = 32
	MaxContactRelation   = 40
	// Sixty seconds at ten hertz, with room to spare. Anything larger is not
	// a black box, it is a ride recording, and it does not belong on a table
	// that exists to hold the moments around a crash.
	MaxBlackBoxSamples = 1200
	// How long a crash recording is kept before it deletes itself.
	//
	// Two years, and the reason is what the recording is for. After a road
	// accident the paperwork that could want it -- the insurer's file, the
	// expert's report, the case somebody opens -- is almost always started
	// inside the first year; by the second there is nobody left asking. So
	// the first year is the real need and the second is the buffer for the
	// file that moves slowly, and past that the row is no longer evidence,
	// only a minute of somebody's position and speed sitting on a disk.
	//
	// It is a duration rather than "until the account is deleted" because an
	// account that is never deleted would otherwise keep it forever.
	BlackBoxRetention = 2 * 365 * 24 * time.Hour
)

// Follow links: the "watch me get there" URL a rider sends their family.
const (
	// The default life of a link. Longer than any day ride, short enough that
	// a rider who forgets to revoke one is not being followed next weekend.
	FollowDefaultTTL = 12 * time.Hour
	// The ceiling a client may ask for. A link that lives for days is a
	// tracking device, whoever set it up.
	FollowMaxTTL = 24 * time.Hour
	// 32 bytes of crypto/rand, base64url: unguessable by anything that has to
	// go through the network to guess.
	FollowTokenBytes = 32
	// Dead links are swept rather than kept: a revoked token is still a token.
	FollowPurgeGraceDays = 7
)

// The WebSocket handshake ticket. See 0019_ws_tickets.
const (
	// A minute, and it is meant to be uncomfortable. The ticket is fetched
	// immediately before the socket opens and is spent by the handshake, so
	// the only thing a longer life would buy is a longer window for a
	// credential sitting in somebody's access log.
	WSTicketTTL = 60 * time.Second
	// 32 bytes of crypto/rand, base64url -- the same as a follow token, and
	// unguessable by anything that has to go through the network to guess.
	WSTicketBytes = 32
)

// Which room a ticket opens. Stored in ws_tickets.scope, which CHECKs both.
const (
	WSScopeRide = "ride"
	WSScopeClub = "club"
)

// ApplicationRetention is how long a website application form is kept.
//
// Six months. The row holds a name, a phone number and an e-mail belonging to
// somebody who has no account -- the one place in the product that does -- and
// it exists so a person can ring them back. No decision on a tow operator or a
// club takes half a year, so by then the row has outlived its purpose, and an
// inbox nobody empties is emptied by the clock instead.
const ApplicationRetention = 180 * 24 * time.Hour

// --- respect, badges and boards -------------------------------------------

// What a rider can earn points for.
//
// The list is the argument. There is no entry for distance, none for speed,
// and none for opening the app: every one of these is something a rider did
// for somebody else, or something that made them a safer rider to be near.
//
// These strings are stored in respect_events.kind and mirrored by the client
// for its labels, so adding one is a migration in spirit if not in DDL.
const (
	// Somebody pressed SOS and you said you were coming. The largest single
	// award here, because it is the only one that involves turning a bike
	// around.
	RespectSOSHelp = "sos_help"
	// A pin you dropped was confirmed by a rider who was not you.
	RespectHazard = "hazard_verified"
	// A service or a document seen to before it fell due.
	RespectService = "service_done"
	// A ride that came back smooth. Not fast: smooth.
	RespectCleanRide = "clean_ride"
	// You rode with somebody who has marked themselves new.
	RespectMentor = "mentor"
	// You are that new rider, and somebody rode with you. Both sides are
	// paid, because a mentoring scheme where only the mentor gains is a
	// scheme the novice quietly opts out of.
	RespectLearner = "novice_ride"
	// You closed the door on a group ride: last man, nobody behind you.
	RespectSweep = "sweep"
	// Somebody you brought here finished their first ride. Paid on the ride,
	// not on the sign-up, because an install is not a rider.
	RespectInvite = "invite_rode"
	// You went through a named stretch of road smoothly. Not for going
	// through it -- passing a segment on its own is worth nothing at all,
	// which is the difference between this and the competitor's sector
	// board. Only a pass at the top of score.ts's bands, inside the speed
	// ceiling, pays anything, and it pays less than a whole clean ride.
	RespectSmoothSegment = "smooth_segment"
)

// RespectPoints is what each kind is worth. A kind absent from this map
// awards nothing at all, which is the safe failure for a typo on a hot path.
//
// The spread is the message: answering an SOS is worth five confirmed hazard
// pins, and no amount of anything is worth as much as turning up.
var RespectPoints = map[string]int{
	RespectSOSHelp:   25,
	RespectInvite:    20,
	RespectMentor:    15,
	RespectCleanRide: 10,
	RespectSweep:     10,
	RespectHazard:    5,
	RespectService:   5,
	RespectLearner:   5,
	// Deliberately the smallest award there is. A segment is a road somebody
	// enjoys, not a job, and a rider who notices that a smooth pass pays
	// three points has understood the ranking correctly.
	RespectSmoothSegment: 3,
}

// RespectDailyCap is how many of one kind may be earned in a rolling day.
//
// Caps, not rate limits: the idempotency key already stops the same event
// paying twice, so these are aimed at the rider who finds a way to generate
// genuinely distinct events -- twelve short "rides" in an afternoon, a pin on
// every lamp post with a friend confirming each one.
var RespectDailyCap = map[string]int{
	RespectSOSHelp:   3,
	RespectInvite:    5,
	RespectMentor:    2,
	RespectCleanRide: 2,
	RespectSweep:     2,
	RespectHazard:    5,
	RespectService:   3,
	RespectLearner:   2,
	// Three a day. A rider who rides the same pass six times on a Sunday
	// afternoon is doing something this app should not be paying for, and the
	// idempotency key only stops the same ride paying twice.
	RespectSmoothSegment: 3,
}

// RespectDailyTotal is the ceiling across every kind. A day that earns more
// than this was not a day of riding.
const RespectDailyTotal = 100

// RespectPage is one page of a rider's own ledger.
const RespectPage = 50

// ValidRespectKind reports whether v is a kind that awards anything.
func ValidRespectKind(v string) bool {
	_, ok := RespectPoints[v]
	return ok
}

// The permanent ones. Concrete, earned once, and never taken away -- not even
// when the event behind them is revoked. A score says what you have been
// doing lately; a badge says what you did.
const (
	// "Yol Meleği": you went to an SOS.
	BadgeRoadAngel = "road_angel"
	// "Mentor": you rode with a new rider.
	BadgeMentor = "mentor"
	// "Bakımcı": a year's worth of service seen to on time.
	BadgeCaretaker = "caretaker"
	// "Kâşif": pins other riders vouched for.
	BadgeExplorer = "explorer"
	// "Kapatıcı": you closed the door, repeatedly.
	BadgeCloser = "closer"
	// "Pürüzsüz": ten rides that came back smooth.
	BadgeSmooth = "smooth_rider"
)

// BadgeRule is how many live events of one kind a badge costs.
type BadgeRule struct {
	Badge string
	Kind  string
	Count int
}

// BadgeRules in the order the app should show them: the two that mean
// somebody helped a person first, then the long-service ones.
//
// ponytail: the caretaker badge counts twelve on-time services rather than
// twelve consecutive months without a lapse, which is what the product plan
// says. Counting a streak needs the due date of every completion kept, and
// bike_reminders overwrites it on completion. The upgrade is a completions
// table; until then twelve on-time services is the same badge for anyone who
// is not gaming it, and the caps above are what stops the gaming.
var BadgeRules = []BadgeRule{
	{BadgeRoadAngel, RespectSOSHelp, 1},
	{BadgeMentor, RespectMentor, 1},
	{BadgeExplorer, RespectHazard, 10},
	{BadgeCloser, RespectSweep, 10},
	{BadgeSmooth, RespectCleanRide, 10},
	{BadgeCaretaker, RespectService, 12},
}

// CleanRideScore is the safety score at which a ride counts as clean. It is
// the bottom of score.ts's "smooth" band, so the word on the summary screen
// and the points in the ledger always agree.
const CleanRideScore = 85

// MinScoredRideM is the shortest ride worth judging, in metres. Mirrors
// MIN_SCORED_M in score.ts: under two kilometres one hard brake leaving a car
// park reads as a catastrophe.
const MinScoredRideM = 2000

// SweepGroupMin is how many riders a group needs before closing the door is
// worth anything. Two friends do not need a sweep, and paying for one would
// make "sweep" the duty everybody assigns themselves on a ride of two.
const SweepGroupMin = 3

// BoardSpeedCeilingMs is the speed past which a ride is off every board.
//
// 36 m/s is about 130 km/h. That is above every Turkish limit a motorcycle
// can legally see -- the otoyol limit for motorcycles is 100 -- so it is not
// a speed limit and the app never presents it as one. It is the line past
// which the app declines to put a ride in a ranking at all, because a table
// that includes it is a table that rewards it.
//
// ponytail: one national number rather than per-road limits, because there is
// no speed-limit dataset in this product and a map provider's limits would be
// a per-request cost on every board read. The upgrade, when the segment
// engine of Faz 6 lands, is the limit of the segment the sample fell on.
const BoardSpeedCeilingMs = 36.0

// BoardMonths is how far back the personal board goes: a year, so a rider
// comparing this March with last March has both.
const BoardMonths = 12

// --- segments -------------------------------------------------------------
//
// The numbers the matching engine in internal/segment runs on, and the ones
// the client needs to describe a segment before it exists. They live here
// rather than in that package because the HTTP layer validates against them
// and the app is told them.

// SegmentMinM is the shortest thing that may be called a segment.
//
// Two kilometres, which is the same floor as MinScoredRideM and is there for
// the same reason twice over: under it, one hard brake reads as a
// catastrophe, and -- more importantly -- a "segment" of four hundred metres
// is not a road, it is a corner. Ranking one corner is precisely the thing
// this product exists not to do, whatever the axis is called.
const SegmentMinM = 2000

// SegmentMaxM is the longest. Past fifty kilometres a rider is not riding a
// stretch of road, they are riding a day, and a day already has a board.
const SegmentMaxM = 50_000

// SegmentNodeSpacingM is how far apart a stored segment's points are after
// resampling.
//
// Even spacing is what lets coverage be counted in nodes and still mean
// metres of road; fifty metres keeps a hairpin's shape and caps a fifty
// kilometre segment at a thousand points.
const SegmentNodeSpacingM = 50

// SegmentToleranceM is the half-width of the band around a segment a rider
// has to stay inside to have ridden it.
//
// Twenty-five metres. A phone's fix drifts ten to twenty in a valley or
// between tall buildings, so anything tighter throws away real passes; much
// wider and the service road beside the motorway starts matching. It is not
// wide enough to separate the two carriageways of a dual carriageway, and it
// does not have to be: those are opposite directions and the matcher already
// tells those apart.
const SegmentToleranceM = 25.0

// SegmentGapToleranceM is the band used across a stretch where the phone
// reported nothing at all -- a tunnel, or a valley with no signal.
//
// Two hundred metres, against the straight line between the last fix before
// the gap and the first one after it. A tunnel is roughly straight and a
// rider who comes out of the Bolu tunnel where the road does went through it;
// insisting on twenty-five metres there would fail every pass on every road
// with a tunnel on it.
const SegmentGapToleranceM = 200.0

// SegmentMinCoverage is the fraction of a segment's nodes that must be
// within the band for the pass to count. Below it the rider joined the road
// half way along or turned off early, and a partial pass is not a pass.
const SegmentMinCoverage = 0.9

// SegmentMaxGapFraction is how much of a segment may be crossed blind. A
// third: enough for a tunnel, not enough for "I have no idea where they went
// for the middle of this road".
const SegmentMaxGapFraction = 0.35

// SegmentMinMonotonic is how consistently the trace has to move along the
// segment in one direction.
//
// Below it the rider crossed the road, drove around a car park beside it, or
// went up and back; none of those is a pass, and all of them would otherwise
// score whatever the arithmetic happened to produce.
const SegmentMinMonotonic = 0.8

// SegmentCandidates caps how many segments one finished ride is matched
// against. See the index comment in 0016_segments for the ceiling.
const SegmentCandidates = 100

// SegmentsPerRider caps how many a rider may create, which is the only thing
// stopping one account filling the box index for a whole city.
const SegmentsPerRider = 200

// SegmentBoardPage is one page of a segment board.
const SegmentBoardPage = 50

// --- how a stretch of road was ridden -------------------------------------
//
// These mirror score.ts exactly and must keep doing so: the same ride has to
// produce the same number whether the phone worked it out for the whole ride
// or the server worked it out for the part of it inside a segment. A rider
// whose summary says 88 and whose segment says 61 for the same smooth pass
// has found what they will report as a bug.
//
// The phone is still the only thing that scores a whole ride; the server
// scores segment passes, because the phone does not know where the segments
// are and must never be trusted with what it earned.
const (
	// Deceleration past which a brake was hard rather than firm, in m/s².
	HarshBrakeMs2 = 3.5
	// Acceleration past which the throttle was snatched, in m/s².
	HarshAccelMs2 = 3.0
	// Below this a reading is GPS noise rather than riding, in m/s.
	MovingMs = 2.0
	// The longest gap between two fixes that can still be compared, in
	// seconds. Past it the rider was in a tunnel and the two speeds are
	// unrelated numbers rather than an acceleration.
	MaxFixGapS = 6.0
	// Faster than this is a lost fix, not a motorcycle: 90 m/s is 324 km/h.
	MaxPlausibleMs = 90.0
	// The rate of abrupt events per hundred kilometres at which the score
	// reaches zero. Straight line, same as score.ts, same upgrade path: real
	// distributions from real rides.
	ScoreFloorRate = 40.0
)
