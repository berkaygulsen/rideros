import assert from 'node:assert/strict';
import { test } from 'node:test';

import { fullRangeKm, lowestRange, rangeKm, tankFraction, type FuelBike } from './fuel.ts';

/** An NC750X: 14.1 litres, about 4 l/100 km, filled at 10,000 km. */
function bike(over: Partial<FuelBike> = {}): FuelBike {
  return {
    tank_l: 14,
    consumption_l_100km: 4,
    filled_at_km: 10_000,
    odometer_km: 10_000,
    ...over,
  };
}

test('a full tank is the usable litres over the consumption', () => {
  // 14 litres less a tenth held back = 12.6, at 4 l/100 km = 315 km.
  assert.equal(fullRangeKm(bike()), 315);
  assert.equal(rangeKm(bike()), 315);
});

test('everything ridden since the fill is fuel burnt', () => {
  assert.equal(rangeKm(bike({ odometer_km: 10_200 })), 115);
  assert.equal(rangeKm(bike({ odometer_km: 10_315 })), 0);
  // Past the usable tank it is zero, never negative: "minus 40 km" is not a
  // number anyone can act on.
  assert.equal(rangeKm(bike({ odometer_km: 11_000 })), 0);
});

test('a bike the rider has told the app nothing about has no range', () => {
  assert.equal(rangeKm(bike({ tank_l: null })), null);
  assert.equal(rangeKm(bike({ consumption_l_100km: null })), null);
  // Figures entered but never filled up: there is no mark to count from.
  assert.equal(rangeKm(bike({ filled_at_km: null })), null);
  assert.equal(rangeKm(bike({ tank_l: 0 })), null);
});

test('an odometer corrected downwards reads as a fresh tank, not as extra range', () => {
  assert.equal(rangeKm(bike({ filled_at_km: 12_000, odometer_km: 10_000 })), 315);
});

test('the gauge stays inside 0..1', () => {
  assert.equal(tankFraction(bike()), 1);
  assert.equal(tankFraction(bike({ odometer_km: 10_315 })), 0);
  assert.equal(tankFraction(bike({ tank_l: null })), null);
  const half = tankFraction(bike({ odometer_km: 10_157 }));
  assert.ok(half != null && half > 0.49 && half < 0.51);
});

test('the group stops when its thirstiest bike says so', () => {
  const riders = [
    { user_id: 'a', range_km: 210 },
    { user_id: 'b', range_km: 40 },
    { user_id: 'c' },
  ];
  assert.equal(lowestRange(riders)?.user_id, 'b');
});

test('riders who have told the app nothing are simply not in the calculation', () => {
  assert.equal(lowestRange([{ user_id: 'a' }, { user_id: 'b' }]), undefined);
  assert.equal(lowestRange([]), undefined);
  // A single rider with figures is the minimum, which is the solo case.
  assert.equal(lowestRange([{ user_id: 'a' }, { user_id: 'b', range_km: 90 }])?.user_id, 'b');
});
