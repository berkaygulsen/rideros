package ride

import (
	"context"
	"testing"

	"github.com/road-crew/api/internal/domain"
)

// A solo ride is an ordinary ride with the group parts taken away: it starts
// without opening a voice room, nobody can join it, and its code is not an
// invite. The track, history and SOS keep working, which is the whole point.
func TestSoloRideHasNoRoomAndNoGuests(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	owner := e.newUser()

	d, err := e.svc.Create(ctx, owner, CreateInput{Title: "alone", Visibility: domain.VisibilitySolo})
	if err != nil {
		t.Fatal(err)
	}
	id := d.Ride.ID

	if _, err := e.svc.Start(ctx, owner, id); err != nil {
		t.Fatalf("start: %v", err)
	}
	if len(e.rooms.ensured) != 0 {
		t.Fatalf("solo ride opened a voice room: %v", e.rooms.ensured)
	}

	_, err = e.svc.Join(ctx, e.newUser(), id, JoinInput{Code: d.Ride.Code})
	wantReason(t, err, domain.ErrForbidden, domain.ReasonInviteRequired)

	_, err = e.svc.VoiceToken(ctx, owner, id)
	wantReason(t, err, domain.ErrConflict, domain.ReasonRideNotLive)

	_, err = e.svc.PreviewByCode(ctx, d.Ride.Code)
	wantReason(t, err, domain.ErrNotFound, domain.ReasonRideNotFound)
}
