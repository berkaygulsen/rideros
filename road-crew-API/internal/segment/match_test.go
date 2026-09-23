package segment

import (
	"math"
	"testing"
	"time"

	"github.com/road-crew/api/internal/domain"
	"github.com/road-crew/api/internal/location"
)

// The geometry here is synthetic on purpose. A fixture taken off a real ride
// reads as authority and is impossible to reason about: nobody can say what a
// test that fails is telling them. These roads are straight lines and one
// bend at a known latitude, with every distance in metres, so a failure is
// arithmetic rather than archaeology.

const testLat = 41.1 // Riva, near enough for the longitude scale factor.

func metresPerDegLng(lat float64) float64 {
	return earthRadiusM * math.Pi / 180 * math.Cos(lat*math.Pi/180)
}

func metresPerDegLat() float64 { return earthRadiusM * math.Pi / 180 }

// eastRoad is a straight road running east, n points at spacing metres,
// offset northMetres from the reference line.
func eastRoad(n int, spacing, northMetres float64) []Point {
	lat := testLat + northMetres/metresPerDegLat()
	out := make([]Point, n)
	for i := range out {
		out[i] = Point{Lat: lat, Lng: 29.0 + float64(i)*spacing/metresPerDegLng(testLat)}
	}
	return out
}

// fixesAlong turns a polyline into a trace ridden at a steady speed.
func fixesAlong(points []Point, speedMs float64, start time.Time) []location.TrackPoint {
	out := make([]location.TrackPoint, 0, len(points))
	at := start
	for i, p := range points {
		if i > 0 {
			d := haversine(points[i-1].Lat, points[i-1].Lng, p.Lat, p.Lng)
			at = at.Add(time.Duration(d / speedMs * float64(time.Second)))
		}
		out = append(out, location.TrackPoint{Lat: p.Lat, Lng: p.Lng, At: at})
	}
	return out
}

func reversed(points []Point) []Point {
	out := make([]Point, len(points))
	for i, p := range points {
		out[len(points)-1-i] = p
	}
	return out
}

// A four-kilometre segment at the phase's node spacing: 81 nodes.
func testSegment() []Point {
	return eastRoad(81, domain.SegmentNodeSpacingM, 0)
}

// A trace over the same road with a kilometre of lead-in and lead-out, at a
// fix every forty metres -- what a phone records at twenty metres a second.
func testTrace(northMetres float64) []location.TrackPoint {
	road := eastRoad(151, 40, northMetres)
	// Shift west by a kilometre so the trace starts before the segment.
	shift := 1000 / metresPerDegLng(testLat)
	for i := range road {
		road[i].Lng -= shift
	}
	return fixesAlong(road, 20, time.Date(2026, 9, 20, 9, 0, 0, 0, time.UTC))
}

func TestAStraightPassIsOnePassTheRightWayRound(t *testing.T) {
	passes := Match(testSegment(), testTrace(0))
	if len(passes) != 1 {
		t.Fatalf("passes = %d, want 1", len(passes))
	}
	p := passes[0]
	if p.Reverse {
		t.Error("a rider going east along an eastbound segment went forwards")
	}
	if p.HadGap {
		t.Error("a trace with no gap in it reported a gap")
	}
	if p.Coverage < 0.99 {
		t.Errorf("coverage = %.2f, want the whole road", p.Coverage)
	}
	// Entered a kilometre in at twenty metres a second: fifty seconds.
	want := time.Date(2026, 9, 20, 9, 0, 50, 0, time.UTC)
	if d := p.EnteredAt.Sub(want); d > 2*time.Second || d < -2*time.Second {
		t.Errorf("entered at %v, want about %v", p.EnteredAt, want)
	}
}

func TestTheSameRoadRiddenBackIsADifferentBoard(t *testing.T) {
	trace := testTrace(0)
	// Ride the same fixes the other way, keeping the clock going forwards.
	back := make([]location.TrackPoint, len(trace))
	for i := range trace {
		back[i] = location.TrackPoint{
			Lat: trace[len(trace)-1-i].Lat,
			Lng: trace[len(trace)-1-i].Lng,
			At:  trace[i].At,
		}
	}
	passes := Match(testSegment(), back)
	if len(passes) != 1 {
		t.Fatalf("passes = %d, want 1", len(passes))
	}
	if !passes[0].Reverse {
		t.Error("a rider going west along an eastbound segment is on the other board")
	}
}

func TestOutAndBackIsTwoPasses(t *testing.T) {
	// The Sunday: out through the bends, a glass of tea, back through the
	// same bends. Between them the rider leaves the segment's box entirely.
	out := testTrace(0)
	away := eastRoad(30, 200, 0)
	shift := 7000 / metresPerDegLng(testLat)
	for i := range away {
		away[i].Lng += shift
	}
	start := out[len(out)-1].At.Add(time.Minute)
	middle := fixesAlong(away, 20, start)
	trace := append(append([]location.TrackPoint{}, out...), middle...)

	start = trace[len(trace)-1].At.Add(30 * time.Minute)
	backRoad := reversed(eastRoad(151, 40, 0))
	for i := range backRoad {
		backRoad[i].Lng -= 1000 / metresPerDegLng(testLat)
	}
	trace = append(trace, fixesAlong(backRoad, 20, start)...)

	passes := Match(testSegment(), trace)
	if len(passes) != 2 {
		t.Fatalf("passes = %d, want one each way", len(passes))
	}
	if passes[0].Reverse || !passes[1].Reverse {
		t.Errorf("directions = %v/%v, want forward then reverse",
			passes[0].Reverse, passes[1].Reverse)
	}
	if !passes[1].EnteredAt.After(passes[0].EnteredAt) {
		t.Error("the way back happened after the way out")
	}
}

func TestHalfAPassIsNoPass(t *testing.T) {
	// The rider joined the road at the halfway point: a real thing that
	// happens at every junction, and not a pass.
	trace := testTrace(0)
	passes := Match(testSegment(), trace[len(trace)/2:])
	if len(passes) != 0 {
		t.Fatalf("passes = %d, want none: half a segment is not a segment", len(passes))
	}

	// And the other half: turned off before the end.
	passes = Match(testSegment(), trace[:len(trace)*2/3])
	if len(passes) != 0 {
		t.Fatalf("passes = %d, want none: turning off early is not a pass", len(passes))
	}
}

func TestTheRoadNextDoorIsNotThisRoad(t *testing.T) {
	// Sixty metres north: a service road, or the other half of a divided
	// carriageway with a wide median. Outside the band, so not this segment.
	if passes := Match(testSegment(), testTrace(60)); len(passes) != 0 {
		t.Fatalf("passes = %d, want none for a road sixty metres away", len(passes))
	}
	// And the same road with a fifteen-metre offset -- the same carriageway,
	// a phone leaning on one side of it -- still is.
	if passes := Match(testSegment(), testTrace(15)); len(passes) != 1 {
		t.Fatalf("passes = %d, want one: fifteen metres is the same road", len(passes))
	}
}

func TestACrossingIsNotAPass(t *testing.T) {
	// A road at right angles, cutting the segment in the middle. It touches
	// the band for one or two nodes and nothing else.
	north := make([]Point, 60)
	midLng := 29.0 + 2000/metresPerDegLng(testLat)
	for i := range north {
		north[i] = Point{
			Lat: testLat - 1000/metresPerDegLat() + float64(i)*40/metresPerDegLat(),
			Lng: midLng,
		}
	}
	if passes := Match(testSegment(), fixesAlong(north, 20, time.Now())); len(passes) != 0 {
		t.Fatalf("passes = %d, want none for a road that crosses this one", len(passes))
	}
}

func TestGPSNoiseDoesNotLoseAPass(t *testing.T) {
	// A phone in a tank bag in a valley: every fix off by up to fifteen
	// metres, in a different direction each time. Deterministic, so a failure
	// is reproducible.
	trace := testTrace(0)
	for i := range trace {
		jitter := math.Sin(float64(i)*2.3) * 15
		along := math.Cos(float64(i)*1.7) * 15
		trace[i].Lat += jitter / metresPerDegLat()
		trace[i].Lng += along / metresPerDegLng(testLat)
	}
	passes := Match(testSegment(), trace)
	if len(passes) != 1 {
		t.Fatalf("passes = %d, want 1: fifteen metres of drift is an ordinary fix", len(passes))
	}
	if passes[0].Reverse {
		t.Error("noise must not flip the direction")
	}
}

func TestATunnelIsStillAPass(t *testing.T) {
	// A kilometre with no fixes at all and a minute missing off the clock:
	// the Bolu tunnel, or any valley in Anatolia. The straight line between
	// the last fix and the first one after is the only evidence there is, and
	// on a road that runs straight through it, it is enough.
	trace := testTrace(0)
	var kept []location.TrackPoint
	for i, f := range trace {
		// Fixes 50..75 are the tunnel: a kilometre at forty metres a fix.
		if i >= 50 && i < 75 {
			continue
		}
		kept = append(kept, f)
	}
	passes := Match(testSegment(), kept)
	if len(passes) != 1 {
		t.Fatalf("passes = %d, want 1: a tunnel is not a missing pass", len(passes))
	}
	if !passes[0].HadGap {
		t.Error("the pass must say part of it was ridden blind")
	}
}

func TestAGapTooBigToExplainIsNotAPass(t *testing.T) {
	// Half the segment with nothing at all. Whatever happened in there, this
	// engine cannot say the rider rode it, and it must not guess.
	trace := testTrace(0)
	var kept []location.TrackPoint
	for i, f := range trace {
		if i >= 35 && i < 85 {
			continue
		}
		kept = append(kept, f)
	}
	if passes := Match(testSegment(), kept); len(passes) != 0 {
		t.Fatalf("passes = %d, want none: half a segment unseen is not a pass", len(passes))
	}
}

func TestATurnaroundInsideTheSegmentIsNotAPass(t *testing.T) {
	// Rode two thirds up it, thought better of it, came back. Neither
	// direction was completed and neither is a pass.
	trace := testTrace(0)
	up := trace[:len(trace)*2/3]
	out := append([]location.TrackPoint{}, up...)
	last := up[len(up)-1].At
	for i := len(up) - 1; i >= 0; i-- {
		last = last.Add(2 * time.Second)
		out = append(out, location.TrackPoint{Lat: up[i].Lat, Lng: up[i].Lng, At: last})
	}
	if passes := Match(testSegment(), out); len(passes) != 0 {
		t.Fatalf("passes = %d, want none for a turnaround", len(passes))
	}
}

func TestResampleEvensOutAGappyTrace(t *testing.T) {
	// A raw trace: a fix every few metres in town, then a two-kilometre leg
	// on the motorway. Resampling is what makes "ninety percent of the nodes"
	// mean ninety percent of the road rather than of the town.
	raw := []Point{
		{Lat: testLat, Lng: 29.0},
		{Lat: testLat, Lng: 29.0 + 10/metresPerDegLng(testLat)},
		{Lat: testLat, Lng: 29.0 + 2010/metresPerDegLng(testLat)},
	}
	out := Resample(raw, domain.SegmentNodeSpacingM)
	if len(out) < 39 || len(out) > 43 {
		t.Fatalf("nodes = %d, want about forty for two kilometres at fifty metres", len(out))
	}
	for i := 1; i < len(out)-1; i++ {
		d := haversine(out[i-1].Lat, out[i-1].Lng, out[i].Lat, out[i].Lng)
		if d < 45 || d > 55 {
			t.Fatalf("node %d is %.1f m from the last, want about fifty", i, d)
		}
	}
	end := out[len(out)-1]
	if haversine(end.Lat, end.Lng, raw[2].Lat, raw[2].Lng) > 1 {
		t.Error("the far end of the road is always a node: it is where the pass has to reach")
	}
}

func TestLengthAndBoundsAgreeWithTheRoad(t *testing.T) {
	road := eastRoad(81, 50, 0)
	if got := Length(road); math.Abs(got-4000) > 5 {
		t.Errorf("length = %.1f, want 4000", got)
	}
	box := Bounds(road, domain.SegmentToleranceM)
	if !box.Overlaps(TraceBounds(testTrace(0), 0)) {
		t.Error("the trace that rode this road has to overlap its box")
	}
	// The padding is real: a rider hugging the far edge is still inside.
	if (box.MaxLat-road[0].Lat)*metresPerDegLat() < domain.SegmentToleranceM-1 {
		t.Error("the box is not padded by the tolerance")
	}
}

func TestSmoothnessIsScoreTsOnTheServer(t *testing.T) {
	// A steady four kilometres: nothing abrupt, so the top of the scale.
	steady := testTrace(0)
	score, harsh, top := Smoothness(steady, 4000)
	if score == nil || *score != 100 {
		t.Fatalf("score = %v, want 100 for a steady pass", score)
	}
	if harsh != 0 {
		t.Errorf("harsh = %d, want none", harsh)
	}
	if top == nil || math.Abs(*top-20) > 1 {
		t.Errorf("top speed = %v, want about 20 m/s", top)
	}

	// The same road with two stamps on the brakes and a snatch of throttle.
	rough := testTrace(0)
	for _, i := range []int{40, 41, 60, 61, 80, 81} {
		// Halve the gap to the next fix, which halves the distance covered
		// and so the speed: an abrupt change either way.
		rough[i].Lng = (rough[i-1].Lng + rough[i].Lng) / 2
	}
	score, harsh, _ = Smoothness(rough, 4000)
	if harsh == 0 {
		t.Fatal("abrupt changes of speed have to be counted")
	}
	if score == nil || *score >= 100 {
		t.Errorf("score = %v, want less than a steady pass", score)
	}
}

func TestSmoothnessSaysNothingWhenItCannot(t *testing.T) {
	if score, _, _ := Smoothness(testTrace(0)[:2], 4000); score != nil {
		t.Error("two fixes cannot say how a road was ridden")
	}
	// A segment under the floor is not scored at all: under two kilometres
	// one hard brake reads as a catastrophe, which is the whole reason
	// SegmentMinM exists.
	if score, _, _ := Smoothness(testTrace(0), domain.SegmentMinM-1); score != nil {
		t.Error("a stretch under the floor has no score")
	}
}

func TestSmoothnessIgnoresTheTunnelWhenCountingRoughness(t *testing.T) {
	// Coming out of a tunnel is not the hardest acceleration ever recorded.
	// The pair either side of a gap is skipped, exactly as score.ts does.
	trace := testTrace(0)
	var kept []location.TrackPoint
	for i, f := range trace {
		if i >= 50 && i < 75 {
			continue
		}
		kept = append(kept, f)
	}
	score, harsh, _ := Smoothness(kept, 4000)
	if harsh != 0 {
		t.Errorf("harsh = %d, want none: the gap is not an acceleration", harsh)
	}
	if score == nil || *score != 100 {
		t.Errorf("score = %v, want 100", score)
	}
}
