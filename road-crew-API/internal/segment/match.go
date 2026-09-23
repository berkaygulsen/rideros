// Package segment decides whether a ride went through a named stretch of
// road, and how smoothly.
//
// It exists because of the one feature in the competitor's list that this
// product refuses outright: "Sector Conqueror", a public leaderboard of
// elapsed time on named bends of public road. The engine here is the same
// engine -- a route fingerprint, matched against a trace -- and everything
// built on top of it is different. The axis is smoothness. There is no time
// anywhere: not in the schema, not in this package, not in any response.
//
// Everything in this file is a pure function of its arguments. No database,
// no clock, no context: given a segment's geometry and a rider's trace it
// returns the same answer every time, which is what makes the six cases that
// actually matter -- a clean pass, the other way round, half a pass, the road
// next to it, a noisy fix, and a tunnel -- testable as arithmetic rather than
// as an integration test with a fixture nobody dares change.
//
// The matching logic lives here and only here. The app does not re-implement
// it and is not asked to: every pass in this product is decided by the
// server off a trace the server already has, for the same reason no endpoint
// takes a number of respect points.
package segment

import (
	"math"
	"time"

	"github.com/road-crew/api/internal/domain"
	"github.com/road-crew/api/internal/location"
)

// Point is one node of a segment's geometry. Segments carry no time: a
// stretch of road is a shape, and when anybody rode it belongs to the pass.
type Point struct {
	Lat float64 `json:"lat"`
	Lng float64 `json:"lng"`
}

// Box is a latitude/longitude rectangle, which is what a btree can answer
// without PostGIS. Same shape and same reasoning as hazard.Box.
type Box struct {
	MinLat, MaxLat float64
	MinLng, MaxLng float64
}

// Pass is one rider going through one segment once.
//
// It deliberately has no duration and no exit time. The trace indices are
// here because the caller scores the slice between them; they are not
// written anywhere and they do not leave the process.
type Pass struct {
	// Which way round the rider went through it. The two directions of a
	// mountain road are two roads.
	Reverse bool
	// When they entered, which is the earlier fix either way round.
	EnteredAt time.Time
	// The half-open range of trace fixes that were inside the segment,
	// [From, To), for scoring.
	From, To int
	// True when part of the segment was crossed with no fixes at all.
	HadGap bool
	// The fraction of the segment's nodes that were inside the band, 0..1.
	// Kept for the log line when a near-miss needs explaining.
	Coverage float64
}

// --- geometry -------------------------------------------------------------

// Mean earth radius, the figure WGS84 quotes. Same as hazard's.
const earthRadiusM = 6_371_008.8

// planar projects degrees onto metres about a fixed origin.
//
// ponytail: equirectangular, not a real projection. Over the tens of
// kilometres a segment spans, the error against the true great-circle
// distance is well under a tenth of a percent, and every distance this file
// measures is compared against a twenty-five metre band. Speeds are measured
// with haversine instead, because those are compared against the board's
// speed ceiling and a one percent error there decides whether somebody is on
// a board. The upgrade, if segments ever span a continent, is UTM zones.
type planar struct {
	lat0, lng0       float64
	mPerLat, mPerLng float64
}

func newPlanar(lat0, lng0 float64) planar {
	mPerLat := earthRadiusM * math.Pi / 180
	return planar{
		lat0:    lat0,
		lng0:    lng0,
		mPerLat: mPerLat,
		mPerLng: mPerLat * math.Cos(lat0*math.Pi/180),
	}
}

func (p planar) xy(lat, lng float64) (float64, float64) {
	return (lng - p.lng0) * p.mPerLng, (lat - p.lat0) * p.mPerLat
}

// haversine is the great-circle distance in metres. Used where the figure
// feeds a speed rather than a tolerance; see the note on planar.
func haversine(lat1, lng1, lat2, lng2 float64) float64 {
	const rad = math.Pi / 180
	dLat := (lat2 - lat1) * rad
	dLng := (lng2 - lng1) * rad
	a := math.Sin(dLat/2)*math.Sin(dLat/2) +
		math.Cos(lat1*rad)*math.Cos(lat2*rad)*math.Sin(dLng/2)*math.Sin(dLng/2)
	return 2 * earthRadiusM * math.Asin(math.Min(1, math.Sqrt(a)))
}

// Length is the along-the-ground length of a polyline in metres.
func Length(points []Point) float64 {
	total := 0.0
	for i := 1; i < len(points); i++ {
		total += haversine(points[i-1].Lat, points[i-1].Lng, points[i].Lat, points[i].Lng)
	}
	return total
}

// Bounds is the box around a polyline, padded by pad metres so that a
// database pre-filter cannot exclude a trace that runs along the edge.
func Bounds(points []Point, pad float64) Box {
	if len(points) == 0 {
		return Box{}
	}
	b := Box{
		MinLat: points[0].Lat, MaxLat: points[0].Lat,
		MinLng: points[0].Lng, MaxLng: points[0].Lng,
	}
	for _, p := range points[1:] {
		b.MinLat = math.Min(b.MinLat, p.Lat)
		b.MaxLat = math.Max(b.MaxLat, p.Lat)
		b.MinLng = math.Min(b.MinLng, p.Lng)
		b.MaxLng = math.Max(b.MaxLng, p.Lng)
	}
	if pad <= 0 {
		return b
	}
	dLat := pad / earthRadiusM * 180 / math.Pi
	// A degree of longitude shrinks with the cosine of the latitude; at
	// Istanbul's 41 degrees it is three quarters of a degree of latitude.
	// Ignoring that makes every box a quarter too narrow east to west.
	cos := math.Cos(math.Max(math.Abs(b.MinLat), math.Abs(b.MaxLat)) * math.Pi / 180)
	dLng := 180.0
	if cos > 1e-6 {
		dLng = math.Min(180.0, dLat/cos)
	}
	return Box{
		MinLat: b.MinLat - dLat, MaxLat: b.MaxLat + dLat,
		MinLng: b.MinLng - dLng, MaxLng: b.MaxLng + dLng,
	}
}

// TraceBounds is Bounds over a rider's fixes.
func TraceBounds(fixes []location.TrackPoint, pad float64) Box {
	points := make([]Point, len(fixes))
	for i, f := range fixes {
		points[i] = Point{Lat: f.Lat, Lng: f.Lng}
	}
	return Bounds(points, pad)
}

// Overlaps reports whether two boxes touch. The SQL pre-filter asks the same
// question; this is here so the matcher can be run on a list from anywhere.
func (b Box) Overlaps(o Box) bool {
	return b.MinLat <= o.MaxLat && b.MaxLat >= o.MinLat &&
		b.MinLng <= o.MaxLng && b.MaxLng >= o.MinLng
}

// Resample walks a polyline and drops a node every spacing metres.
//
// Even spacing is what makes "ninety percent of the nodes were covered" mean
// ninety percent of the road. A raw trace has a fix every few metres in town
// and every two hundred on a motorway, so counting raw fixes would let a
// rider miss half a mountain pass and still score, as long as the half they
// missed was the empty half.
func Resample(points []Point, spacing float64) []Point {
	if len(points) < 2 || spacing <= 0 {
		return points
	}
	out := []Point{points[0]}
	carry := 0.0
	for i := 1; i < len(points); i++ {
		a, b := points[i-1], points[i]
		leg := haversine(a.Lat, a.Lng, b.Lat, b.Lng)
		if leg <= 0 {
			continue
		}
		for at := spacing - carry; at <= leg; at += spacing {
			f := at / leg
			out = append(out, Point{
				Lat: a.Lat + (b.Lat-a.Lat)*f,
				Lng: a.Lng + (b.Lng-a.Lng)*f,
			})
		}
		carry = math.Mod(carry+leg, spacing)
	}
	// The far end always belongs to the segment: it is where the rider has
	// to still be for the pass to have been a whole one.
	last := points[len(points)-1]
	if end := out[len(out)-1]; haversine(end.Lat, end.Lng, last.Lat, last.Lng) > 1 {
		out = append(out, last)
	}
	return out
}

// --- the trace index ------------------------------------------------------

// gridCellM is the side of one bucket in the index over a rider's trace.
//
// It is bigger than any tolerance on purpose: every leg is filed into every
// cell its padded bounding box touches, so a node only ever has to look in
// the one cell it falls in. Five hundred metres keeps a typical leg in four
// cells and a two-kilometre motorway leg in about a dozen.
const gridCellM = 500.0

// maxCellsPerLeg is where a leg stops being filed and starts being scanned.
// A leg that spans more than this is a signal gap -- a tunnel, a ferry, a
// phone that slept -- and there are a handful of those on a ride, so a linear
// scan of them costs nothing and saves filing one leg into ten thousand
// cells.
const maxCellsPerLeg = 64

type cell struct{ x, y int32 }

// traceIndex is a rider's fixes, projected once and filed by cell.
//
// ponytail: a flat hash grid rather than an R-tree. Building it is one pass
// over the trace and a lookup is one map read, which turns matching a hundred
// segments against a twenty-thousand-fix ride from four hundred million
// distance calculations into a few hundred thousand. The ceiling is a trace
// dense enough that one cell holds thousands of legs -- a rider who spent an
// hour in a car park -- where the scan inside a cell starts to dominate. The
// upgrade is an R-tree, and nothing outside this file would notice.
type traceIndex struct {
	fixes    []location.TrackPoint
	p        planar
	x, y     []float64
	buckets  map[cell][]int32
	oversize []int32
}

func newTraceIndex(fixes []location.TrackPoint) *traceIndex {
	t := &traceIndex{fixes: fixes, buckets: map[cell][]int32{}}
	if len(fixes) == 0 {
		return t
	}
	box := TraceBounds(fixes, 0)
	t.p = newPlanar((box.MinLat+box.MaxLat)/2, (box.MinLng+box.MaxLng)/2)
	t.x = make([]float64, len(fixes))
	t.y = make([]float64, len(fixes))
	for i, f := range fixes {
		t.x[i], t.y[i] = t.p.xy(f.Lat, f.Lng)
	}

	// Legs are padded by the widest band any node will ask about, so a
	// lookup never has to read a neighbouring cell.
	pad := domain.SegmentGapToleranceM
	for i := 0; i+1 < len(fixes); i++ {
		minX := math.Min(t.x[i], t.x[i+1]) - pad
		maxX := math.Max(t.x[i], t.x[i+1]) + pad
		minY := math.Min(t.y[i], t.y[i+1]) - pad
		maxY := math.Max(t.y[i], t.y[i+1]) + pad
		x0, x1 := cellOf(minX), cellOf(maxX)
		y0, y1 := cellOf(minY), cellOf(maxY)
		if int64(x1-x0+1)*int64(y1-y0+1) > maxCellsPerLeg {
			t.oversize = append(t.oversize, int32(i))
			continue
		}
		for x := x0; x <= x1; x++ {
			for y := y0; y <= y1; y++ {
				t.buckets[cell{x, y}] = append(t.buckets[cell{x, y}], int32(i))
			}
		}
	}
	return t
}

func cellOf(v float64) int32 {
	return int32(math.Floor(v / gridCellM))
}

// gapLeg reports whether nothing at all was heard from the phone across this
// leg. Mirrors MAX_GAP_MS in score.ts: past it the two fixes are unrelated
// numbers rather than a movement.
func (t *traceIndex) gapLeg(i int32) bool {
	return t.fixes[i+1].At.Sub(t.fixes[i].At).Seconds() > domain.MaxFixGapS
}

// nearest finds the closest point of the trace to one segment node.
//
// It returns the distance in metres, the position along the trace as a
// fractional fix index, and whether the leg it landed on was a signal gap --
// which the caller judges against a much wider band, because a straight line
// through a mountain is the only evidence a tunnel leaves.
func (t *traceIndex) nearest(lat, lng float64) (d float64, at float64, viaGap bool, ok bool) {
	if len(t.fixes) < 2 {
		return 0, 0, false, false
	}
	px, py := t.p.xy(lat, lng)
	bestNormal, bestGap := math.Inf(1), math.Inf(1)
	var atNormal, atGap float64

	consider := func(i int32) {
		dist, frac := pointToLeg(px, py, t.x[i], t.y[i], t.x[i+1], t.y[i+1])
		if t.gapLeg(i) {
			if dist < bestGap {
				bestGap, atGap = dist, float64(i)+frac
			}
			return
		}
		if dist < bestNormal {
			bestNormal, atNormal = dist, float64(i)+frac
		}
	}
	for _, i := range t.buckets[cell{cellOf(px), cellOf(py)}] {
		consider(i)
	}
	for _, i := range t.oversize {
		consider(i)
	}

	// A fix on the road always beats a straight line through a hill, even
	// when the straight line happens to pass closer.
	if bestNormal <= domain.SegmentToleranceM {
		return bestNormal, atNormal, false, true
	}
	if bestGap <= domain.SegmentGapToleranceM {
		return bestGap, atGap, true, true
	}
	if math.IsInf(bestNormal, 1) && math.IsInf(bestGap, 1) {
		return 0, 0, false, false
	}
	return math.Min(bestNormal, bestGap), atNormal, false, false
}

// pointToLeg is the distance from a point to a line segment, with where
// along it the foot fell, 0..1.
func pointToLeg(px, py, ax, ay, bx, by float64) (float64, float64) {
	dx, dy := bx-ax, by-ay
	den := dx*dx + dy*dy
	if den == 0 {
		return math.Hypot(px-ax, py-ay), 0
	}
	f := ((px-ax)*dx + (py-ay)*dy) / den
	f = math.Max(0, math.Min(1, f))
	return math.Hypot(px-(ax+f*dx), py-(ay+f*dy)), f
}

// --- the match ------------------------------------------------------------

// Match finds every whole pass one trace made through one segment.
//
// Up to two, because that is how many a road has: one each way. A rider who
// goes out to Ağva and comes back through the same bends has ridden the
// segment twice, and a matcher that only ever found the first of them would
// tell half this product's users their Sunday did not happen.
//
// The three things it is really deciding, in the order they matter:
//
//   - Was the rider on this road at all? Every node of the segment has to
//     have a fix within the tolerance band, or a straight line across a
//     signal gap within the wider one. Fewer than SegmentMinCoverage of them
//     and the answer is no -- which is what turns down a rider who joined the
//     pass half way along, and the road running parallel fifty metres away.
//
//   - Which way round? The positions along the trace have to move one way as
//     the segment's nodes are walked. A rider who crossed the road, or turned
//     around in the middle of it, produces neither and is not a pass.
//
//   - Did they actually ride it, or is this an artefact? A third of a segment
//     crossed with no fixes is a segment nobody can say anything about.
//
// Nothing here explains a near miss. Nobody in the product asks why a segment
// did not match, and a reason would be the first thing somebody tuned their
// riding to.
func Match(nodes []Point, fixes []location.TrackPoint) []Pass {
	if len(nodes) < 2 || len(fixes) < 2 {
		return nil
	}
	// One pass over the trace first, keeping only the stretches that were
	// anywhere near this segment. It is what makes an out-and-back two
	// separate problems instead of one unanswerable one, and it is also the
	// cheap part of the cost story: a segment in Riva indexes the forty fixes
	// that were in Riva, not the four thousand from the whole day.
	box := Bounds(nodes, domain.SegmentGapToleranceM)
	best := map[bool]Pass{}
	for _, run := range runsInBox(fixes, box) {
		slice := fixes[run[0]:run[1]]
		if len(slice) < 2 {
			continue
		}
		pass, ok := matchWith(newTraceIndex(slice), nodes)
		if !ok {
			continue
		}
		pass.From += run[0]
		pass.To += run[0]
		if held, seen := best[pass.Reverse]; !seen || pass.Coverage > held.Coverage {
			best[pass.Reverse] = pass
		}
	}
	out := make([]Pass, 0, 2)
	for _, reverse := range []bool{false, true} {
		if pass, ok := best[reverse]; ok {
			out = append(out, pass)
		}
	}
	return out
}

// runStrayFixes is how many fixes may fall outside a segment's box before the
// rider is taken to have left it.
//
// Four. A fix that wanders off a bend, or one bad reading under a bridge,
// must not split one pass into two half-passes that each fail on coverage;
// four fixes at the trace's own spacing is a couple of hundred metres, which
// is nowhere near a turnaround.
const runStrayFixes = 4

// runsInBox splits a trace into the stretches spent near a segment, as
// half-open index ranges.
func runsInBox(fixes []location.TrackPoint, box Box) [][2]int {
	var runs [][2]int
	start, stray := -1, 0
	for i, f := range fixes {
		inside := f.Lat >= box.MinLat && f.Lat <= box.MaxLat &&
			f.Lng >= box.MinLng && f.Lng <= box.MaxLng
		switch {
		case inside && start < 0:
			start, stray = i, 0
		case inside:
			stray = 0
		case start >= 0:
			stray++
			if stray > runStrayFixes {
				// One fix either side, so a pass that starts between two
				// fixes still has the leg that carries it.
				runs = append(runs, [2]int{max(0, start-1), i + 1})
				start, stray = -1, 0
			}
		}
	}
	if start >= 0 {
		runs = append(runs, [2]int{max(0, start-1), len(fixes)})
	}
	return runs
}

// matchWith is one pass of the matcher over one stretch of trace.
func matchWith(idx *traceIndex, nodes []Point) (Pass, bool) {
	if len(nodes) < 2 || len(idx.fixes) < 2 {
		return Pass{}, false
	}

	type hit struct {
		at  float64
		gap bool
	}
	hits := make([]hit, 0, len(nodes))
	gapNodes := 0
	for _, n := range nodes {
		_, at, viaGap, ok := idx.nearest(n.Lat, n.Lng)
		if !ok {
			continue
		}
		if viaGap {
			gapNodes++
		}
		hits = append(hits, hit{at: at, gap: viaGap})
	}

	coverage := float64(len(hits)) / float64(len(nodes))
	if coverage < domain.SegmentMinCoverage {
		return Pass{}, false
	}
	if float64(gapNodes)/float64(len(nodes)) > domain.SegmentMaxGapFraction {
		return Pass{}, false
	}

	// Direction. Walking the segment's nodes in order, the matched positions
	// along the trace have to go one way: up for a pass, down for the same
	// road ridden back. A rider who merely crossed it gets neither.
	up, down := 0, 0
	for i := 1; i < len(hits); i++ {
		switch {
		case hits[i].at > hits[i-1].at:
			up++
		case hits[i].at < hits[i-1].at:
			down++
		}
	}
	moves := up + down
	if moves == 0 {
		return Pass{}, false
	}
	if float64(max(up, down))/float64(moves) < domain.SegmentMinMonotonic {
		return Pass{}, false
	}

	lo, hi := hits[0].at, hits[0].at
	for _, h := range hits[1:] {
		lo = math.Min(lo, h.at)
		hi = math.Max(hi, h.at)
	}
	to := int(math.Ceil(hi)) + 1
	if to > len(idx.fixes) {
		to = len(idx.fixes)
	}

	return Pass{
		Reverse:   down > up,
		EnteredAt: idx.timeAt(lo),
		From:      int(math.Floor(lo)),
		To:        to,
		HadGap:    gapNodes > 0,
		Coverage:  coverage,
	}, true
}

// timeAt interpolates the clock at a fractional fix index. The rider entered
// the segment somewhere between two fixes, and rounding to the nearer one
// would put a pass in the wrong minute at the top of an hour.
func (t *traceIndex) timeAt(at float64) time.Time {
	i := int(math.Floor(at))
	if i < 0 {
		i = 0
	}
	if i >= len(t.fixes)-1 {
		return t.fixes[len(t.fixes)-1].At
	}
	frac := at - float64(i)
	span := t.fixes[i+1].At.Sub(t.fixes[i].At)
	return t.fixes[i].At.Add(time.Duration(float64(span) * frac))
}
