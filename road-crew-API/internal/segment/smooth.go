package segment

import (
	"math"

	"github.com/road-crew/api/internal/domain"
	"github.com/road-crew/api/internal/location"
)

// Smoothness is score.ts, run on the server over part of a ride.
//
// The phone already scores whole rides and that stays where it is. This
// exists because the phone does not know where the segments are -- it is
// never told, deliberately, since a client that knew would be a client that
// could be made to claim a pass -- so the only place a per-segment score can
// be worked out is here, from the trace the server already has.
//
// It is the same arithmetic and the same constants, mirrored in domain, and
// it has to stay the same: a rider whose ride summary says 88 and whose
// segment says 61 for the same smooth stretch has found a bug as far as they
// are concerned, and they are right.
//
// Speed is derived from consecutive fixes rather than taken from the phone,
// because the stored trace carries no speed -- and because a speed the client
// sent would be a speed the client chose.
//
// Returns nil for the score when there was not enough of a trace to say
// anything. Nil is not nought: a pass with no score reads as "no score" the
// way a ride does, because a nought nobody earned is as bad as a hundred
// nobody earned.
func Smoothness(fixes []location.TrackPoint, lengthM float64) (score *int, harsh int, maxSpeedMs *float64) {
	if len(fixes) < 3 || lengthM < domain.SegmentMinM {
		return nil, 0, nil
	}

	// Leg speeds first: one per pair of fixes, skipping any pair with a gap
	// wide enough that the two readings are unrelated numbers. That is the
	// tunnel rule from score.ts, and it is why coming out of the Eurasia
	// tunnel does not read as the hardest acceleration ever recorded.
	type leg struct {
		v, dt float64
		ok    bool
	}
	legs := make([]leg, len(fixes)-1)
	top := 0.0
	for i := 0; i+1 < len(fixes); i++ {
		dt := fixes[i+1].At.Sub(fixes[i].At).Seconds()
		if !(dt > 0) || dt > domain.MaxFixGapS {
			continue
		}
		v := haversine(fixes[i].Lat, fixes[i].Lng, fixes[i+1].Lat, fixes[i+1].Lng) / dt
		if !isFinite(v) {
			continue
		}
		legs[i] = leg{v: v, dt: dt, ok: true}
		// Clamped to what a motorcycle can do: a phone that briefly reports
		// three hundred metres a second has lost its fix, and one bad sample
		// must not be what takes somebody's pass off the board.
		if c := math.Min(v, domain.MaxPlausibleMs); c > top {
			top = c
		}
	}

	for i := 0; i+1 < len(legs); i++ {
		a, b := legs[i], legs[i+1]
		if !a.ok || !b.ok {
			continue
		}
		rate := (b.v - a.v) / ((a.dt + b.dt) / 2)
		switch {
		// A brake that takes the bike from three metres a second to nothing
		// is a normal stop; the rate looks alarming because the speed is
		// small.
		case rate <= -domain.HarshBrakeMs2 && a.v > domain.MovingMs*2:
			harsh++
		case rate >= domain.HarshAccelMs2 && b.v > domain.MovingMs*2:
			harsh++
		}
	}

	if top <= 0 {
		// Every pair was a gap: the rider went through here with the phone
		// asleep. Nothing can be said about how, and the null max speed keeps
		// the pass on the board rather than treating silence as speed.
		return nil, 0, nil
	}

	rate := float64(harsh) / lengthM * 100_000
	v := int(math.Round(math.Max(0, math.Min(100, 100-(rate/domain.ScoreFloorRate)*100))))
	return &v, harsh, &top
}

func isFinite(v float64) bool {
	return !math.IsNaN(v) && !math.IsInf(v, 0)
}
