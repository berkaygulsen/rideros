import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  approaching,
  bearing,
  headingDelta,
  isAhead,
  isExpired,
  needsRefresh,
  reached,
  sameDirection,
  WARN_M,
  type Fix,
  type Hazard,
} from './hazards.ts';

/** Somewhere on the Istanbul side of the bridge, heading east up the E80. */
const ME: Fix = { lat: 41.08, lng: 29.0, heading: 90, speed: 30 };

function pin(over: Partial<Hazard> = {}): Hazard {
  return {
    id: 'h1',
    kind: 'speed_camera',
    lat: 41.08,
    lng: 29.0,
    heading: 90,
    permanent: false,
    expires_at: null,
    confirms: 0,
    denials: 0,
    mine: false,
    ...over,
  };
}

/** Roughly a kilometre east at this latitude. */
const KM_EAST = 0.0119;

test('a heading either side of north is a small angle, not a huge one', () => {
  assert.equal(headingDelta(350, 10), 20);
  assert.equal(headingDelta(10, 350), 20);
  assert.equal(headingDelta(0, 180), 180);
});

test('bearing points the way you would expect', () => {
  assert.ok(Math.abs(bearing({ lat: 41, lng: 29 }, { lat: 42, lng: 29 }) - 0) < 1);
  assert.ok(Math.abs(bearing({ lat: 41, lng: 29 }, { lat: 41, lng: 30 }) - 90) < 1);
  assert.ok(Math.abs(bearing({ lat: 41, lng: 29 }, { lat: 40, lng: 29 }) - 180) < 1);
});

test('the opposite carriageway is not warned about', () => {
  assert.equal(sameDirection(90, 270), false);
  assert.equal(sameDirection(90, 100), true);
  // Not knowing resolves towards telling the rider.
  assert.equal(sameDirection(90, null), true);
  assert.equal(sameDirection(undefined, 270), true);
});

test('a hazard behind the rider is not ahead of them', () => {
  const infront = pin({ lng: 29.0 + KM_EAST });
  const behind = pin({ lng: 29.0 - KM_EAST });
  assert.equal(isAhead(ME, infront), true);
  assert.equal(isAhead(ME, behind), false);
  // A rider whose phone reports no heading is warned about everything.
  assert.equal(isAhead({ ...ME, heading: undefined }, behind), true);
});

test('only what is ahead, close and on this side of the road is announced', () => {
  const hazards = [
    pin({ id: 'ahead', lng: 29.0 + KM_EAST }),
    pin({ id: 'behind', lng: 29.0 - KM_EAST }),
    pin({ id: 'oncoming', lng: 29.0 + KM_EAST, heading: 270 }),
    // Four kilometres out: real, but not this bend's problem.
    pin({ id: 'far', lng: 29.0 + KM_EAST * 4 }),
  ];
  const found = approaching(hazards, ME, new Set());
  assert.deepEqual(
    found.map((a) => a.hazard.id),
    ['ahead'],
  );
  assert.ok(found[0].distanceM < WARN_M);
});

test('a hazard is announced once, however many fixes arrive', () => {
  const hazards = [pin({ id: 'gravel', lng: 29.0 + KM_EAST })];
  assert.equal(approaching(hazards, ME, new Set()).length, 1);
  assert.equal(approaching(hazards, ME, new Set(['gravel'])).length, 0);
});

test('the nearest warning is spoken first', () => {
  const hazards = [
    pin({ id: 'further', lng: 29.0 + KM_EAST * 1.2 }),
    pin({ id: 'nearer', lng: 29.0 + KM_EAST * 0.6 }),
  ];
  assert.deepEqual(
    approaching(hazards, ME, new Set()).map((a) => a.hazard.id),
    ['nearer', 'further'],
  );
});

test('a rider is only asked about a pin they have actually reached', () => {
  const far = pin({ id: 'far', lng: 29.0 + KM_EAST });
  const here = pin({ id: 'here', lat: 41.0801, lng: 29.0001 });
  assert.equal(reached([far], ME, new Set())?.id, undefined);
  assert.equal(reached([far, here], ME, new Set())?.id, 'here');
  assert.equal(reached([here], ME, new Set(['here']))?.id, undefined);
});

test('nobody is asked to vouch for their own pin', () => {
  const mine = pin({ id: 'mine', lat: 41.0801, lng: 29.0001, mine: true });
  assert.equal(reached([mine], ME, new Set()), undefined);
});

test('the cached box is refetched before the rider rides out of it', () => {
  const cache = { centre: { lat: 41.08, lng: 29.0 }, radiusKm: 25, at: 1000 };
  assert.equal(needsRefresh(null, ME, 1000, 600_000), true);
  assert.equal(needsRefresh(cache, ME, 2000, 600_000), false);
  // Old enough that pins may have expired under it.
  assert.equal(needsRefresh(cache, ME, 1000 + 600_000, 600_000), true);
  // Two thirds of the way to the edge: refetch with room to spare.
  const faraway = { ...ME, lng: 29.0 + KM_EAST * 20 };
  assert.equal(needsRefresh(cache, faraway, 2000, 600_000), true);
});

test('an expired pin held in the cache is dropped, a permanent one is not', () => {
  const now = Date.parse('2026-09-23T12:00:00Z');
  assert.equal(isExpired(pin({ expires_at: '2026-09-23T11:00:00Z' }), now), true);
  assert.equal(isExpired(pin({ expires_at: '2026-09-23T13:00:00Z' }), now), false);
  assert.equal(isExpired(pin({ permanent: true, expires_at: null }), now), false);
  // Junk from a future server build must not delete the pin.
  assert.equal(isExpired(pin({ expires_at: 'soon' }), now), false);
});
