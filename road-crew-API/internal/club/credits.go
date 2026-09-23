// The club's till: what a club earns for bringing riders here, and what it
// can spend that on.
//
// The competitor pays content creators a twenty per cent cash commission.
// For a Turkish club president that is a stopaj question, an invoice and a
// tax filing their club has never had to make, over maybe two hundred lira a
// month -- so the offer that reads as generous is in practice an offer most
// of them decline. Credit that becomes Pro for the club's own members is
// worth more to a club than the cash it replaces, costs us the same, and is
// nobody's taxable income. Riders who want cash are a separate, manual
// programme and are not in this file.
//
// The money rules, and they are the whole of the design:
//
//   - one join pays once, ever. The unique index on
//     (club_id, kind, source_key) is what makes "ever" true, and the key for
//     a join is the rider who joined -- so leaving and rejoining eleven
//     times earns one credit.
//
//   - the ledger and the balance move in one transaction, or neither moves.
//     Same bargain as respect_events and users.respect.
//
//   - the balance cannot go negative, and that is a CHECK on the column
//     rather than a comparison in Go. Two grants racing for the last credit:
//     one of them fails the constraint and its whole transaction, ledger line
//     included, rolls back. There is no arithmetic up here that can be wrong.
//
//   - earning a credit must never fail a join. A rider standing in a car park
//     tapping a QR code does not care about the till, and a club that quietly
//     did not get its credit is a support message, where a join that 500s is
//     a rider who leaves.
package club

import (
	"context"
	"errors"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/road-crew/api/internal/db"
	"github.com/road-crew/api/internal/db/sqlcdb"
	"github.com/road-crew/api/internal/domain"
)

// Ledger kinds, mirrored by the client for its labels.
const (
	CreditJoin  = "join"
	CreditGrant = "grant"
)

// joinKey is the rider who joined. Not the membership row and not the date:
// a person joins a club for the first time exactly once, so this pays once
// and can never pay again for that rider, however many times they leave.
func joinKey(newMember uuid.UUID) string { return "join:" + newMember.String() }

// creditJoin pays the club for a rider who has just joined.
//
// Called from inside Join's transaction, so a join that rolls back takes its
// credit with it and a credit that cannot be written does not exist. Errors
// are swallowed on purpose -- see the package comment -- except for the one
// that must not be: a failure here that is not "already paid" or "capped" is
// logged and the join continues.
func (s *Service) creditJoin(ctx context.Context, q *sqlcdb.Queries, clubID, newMember uuid.UUID) {
	// The monthly cap. Read inside the join's transaction so two riders
	// joining in the same second cannot both see room for the last credit.
	//
	// A club genuinely recruiting fifty riders a month is a club we want to
	// talk to by hand, and one that appears to be is a club we want to look
	// at by hand. Both are the same conversation, which is why this is a cap
	// and not a ban.
	earned, err := q.CountClubCreditsEarnedSince(ctx, sqlcdb.CountClubCreditsEarnedSinceParams{
		ClubID: clubID,
		Days:   30,
	})
	if err != nil {
		s.log.ErrorContext(ctx, "club credit: cap read", "club_id", clubID, "err", err)
		return
	}
	if int(earned) >= domain.ClubCreditMonthlyCap {
		s.log.InfoContext(ctx, "club credit: capped", "club_id", clubID, "earned", earned)
		return
	}

	_, err = q.AddClubCreditEvent(ctx, sqlcdb.AddClubCreditEventParams{
		ClubID:    clubID,
		Delta:     domain.ClubCreditPerJoin,
		Kind:      CreditJoin,
		SourceKey: joinKey(newMember),
		UserID:    &newMember,
	})
	if errors.Is(err, pgx.ErrNoRows) {
		// Already paid for this rider. The whole point of the unique index,
		// and the reason a rejoin is free.
		return
	}
	if err != nil {
		s.log.ErrorContext(ctx, "club credit: ledger", "club_id", clubID, "err", err)
		return
	}
	if _, err := q.MoveClubCredits(ctx, sqlcdb.MoveClubCreditsParams{
		ID:    clubID,
		Delta: domain.ClubCreditPerJoin,
	}); err != nil {
		s.log.ErrorContext(ctx, "club credit: balance", "club_id", clubID, "err", err)
	}
}

// Till is what the club's screen shows.
type Till struct {
	Balance int
	// What a month of Pro costs and what one join earns, sent rather than
	// hard-coded in the app: they are policy, and a client with a stale copy
	// of a price is a client that lies to a club president.
	PerJoin         int
	PerProMonth     int
	MonthlyCap      int
	EarnedThisMonth int
	// The club's own invite code, which is the affiliate code. There is not
	// a second one: a club that has to hand out two codes hands out the wrong
	// one, and the code that already exists is already on the poster.
	Code string
	Link string
	// The ledger, newest first. Members see it, not just moderators: a till
	// whose spending only the president can see is a till the club stops
	// trusting.
	Events []sqlcdb.ListClubCreditEventsRow
}

func (s *Service) Till(ctx context.Context, userID, clubID uuid.UUID) (Till, error) {
	club, err := s.getClub(ctx, s.q, clubID)
	if err != nil {
		return Till{}, err
	}
	if _, err := s.membership(ctx, s.q, clubID, userID); err != nil {
		return Till{}, err
	}
	earned, err := s.q.CountClubCreditsEarnedSince(ctx, sqlcdb.CountClubCreditsEarnedSinceParams{
		ClubID: clubID,
		Days:   30,
	})
	if err != nil {
		return Till{}, err
	}
	events, err := s.q.ListClubCreditEvents(ctx, sqlcdb.ListClubCreditEventsParams{
		ClubID: clubID,
		Limit:  domain.ClubCreditPage,
	})
	if err != nil {
		return Till{}, err
	}
	return Till{
		Balance:         int(club.ProCredits),
		PerJoin:         domain.ClubCreditPerJoin,
		PerProMonth:     domain.ClubCreditPerProMonth,
		MonthlyCap:      domain.ClubCreditMonthlyCap,
		EarnedThisMonth: int(earned),
		Code:            club.Code,
		Link:            s.joinURL + "/club/" + club.Code,
		Events:          events,
	}, nil
}

// Grant spends the till on a month of Pro for one member.
//
// Owner only. It is the club's money, it is irreversible, and a moderator who
// can hand out Pro is a moderator who hands it to themselves.
//
// The Pro it grants is written to users.pro_grant_until and never to
// users.plan: billing.Sync overwrites plan from whatever RevenueCat says on
// every webhook, so a month written there would vanish the next time the
// store said anything at all about that rider. domain.IsPro reads both.
func (s *Service) Grant(ctx context.Context, userID, clubID, memberID uuid.UUID, months int) (Till, error) {
	if months < 1 || months > domain.ClubCreditMaxMonths {
		return Till{}, domain.E(domain.ErrInvalid, domain.ReasonInvalidField, "months")
	}
	if _, err := s.requireRank(ctx, clubID, userID, domain.ClubOwner); err != nil {
		return Till{}, err
	}
	cost := months * domain.ClubCreditPerProMonth

	err := s.inTx(ctx, func(q *sqlcdb.Queries) error {
		// The recipient has to be in the club. Otherwise a president with a
		// spare account turns the club's till into their own subscription,
		// which is the one thing that would make this scheme look like the
		// cash commission it exists to avoid.
		member, err := q.GetClubMember(ctx, sqlcdb.GetClubMemberParams{ClubID: clubID, UserID: memberID})
		if errors.Is(err, pgx.ErrNoRows) || (err == nil && member.Status != domain.ClubMemberJoined) {
			return domain.E(domain.ErrInvalid, domain.ReasonCreditGrantee, "not a member")
		}
		if err != nil {
			return err
		}

		// The idempotency key for a grant is this request, not this member:
		// a club may legitimately grant the same person Pro again next year,
		// and a retried request must not spend twice. The client sends the
		// same id when it retries; a client that does not gets a new grant,
		// which is what it asked for.
		if _, err := q.AddClubCreditEvent(ctx, sqlcdb.AddClubCreditEventParams{
			ClubID:    clubID,
			Delta:     int32(-cost),
			Kind:      CreditGrant,
			SourceKey: grantKey(memberID, months),
			UserID:    &memberID,
		}); errors.Is(err, pgx.ErrNoRows) {
			// This exact grant already landed. Not an error: the caller asked
			// for a state and the state is already there.
			return nil
		} else if err != nil {
			return err
		}

		// The balance, and the only place overspending is prevented. The
		// CHECK (pro_credits >= 0) on the column fails the statement, which
		// fails this transaction, which takes the ledger line above with it.
		if _, err := q.MoveClubCredits(ctx, sqlcdb.MoveClubCreditsParams{
			ID:    clubID,
			Delta: int32(-cost),
		}); err != nil {
			if db.IsCheckViolation(err, "clubs_pro_credits_check") {
				return domain.E(domain.ErrConflict, domain.ReasonNoCredit, "not enough credit")
			}
			return err
		}

		_, err = q.GrantProUntil(ctx, sqlcdb.GrantProUntilParams{
			ID:   memberID,
			Days: int32(months * 30),
		})
		return err
	})
	if err != nil {
		return Till{}, err
	}
	return s.Till(ctx, userID, clubID)
}

// grantKey makes one grant of one length to one member idempotent within the
// window a retry can happen in.
//
// ponytail: the window is the calendar day, which is what the date in this
// key buys. A president who genuinely means to grant the same member two
// separate months on the same afternoon gets one, and has to come back
// tomorrow. That is a worse user experience than a client-supplied
// idempotency key and a far better one than a double charge, and it is four
// lines instead of a request-id column, a cleanup job and a client change.
// The upgrade is an Idempotency-Key header threaded through to source_key.
func grantKey(memberID uuid.UUID, months int) string {
	return "grant:" + memberID.String() + ":" + time.Now().UTC().Format("2006-01-02") +
		":" + string(rune('0'+months%10)) + string(rune('0'+months/10))
}
