import assert from 'node:assert/strict';
import { test } from 'node:test';

import { metresBetween } from './group.ts';
import { conditionsOf, pointAhead, rainAhead, type HourlySeries } from './weather.ts';

const NOW = Date.parse('2026-09-23T12:00:00Z');

function hours(entries: [string, number, number][]): HourlySeries {
  return {
    time: entries.map(([t]) => t),
    precipitation: entries.map(([, mm]) => mm),
    precipitation_probability: entries.map(([, , p]) => p),
  };
}

test('the point ahead is the right distance up the road', () => {
  const from = { lat: 41.0082, lng: 28.9784 };
  const ahead = pointAhead(from, 90, 25);
  assert.ok(Math.abs(metresBetween(from, ahead) - 25_000) < 50);
  // Due east: same latitude, greater longitude.
  assert.ok(Math.abs(ahead.lat - from.lat) < 0.001);
  assert.ok(ahead.lng > from.lng);

  const north = pointAhead(from, 0, 25);
  assert.ok(north.lat > from.lat);
  assert.ok(Math.abs(north.lng - from.lng) < 0.001);
});

test('longitude wraps rather than running off the end of the map', () => {
  const ahead = pointAhead({ lat: 0, lng: 179.9 }, 90, 50);
  assert.ok(ahead.lng >= -180 && ahead.lng <= 180, `lng = ${ahead.lng}`);
});

test('rain is reported from the first wet hour inside the horizon', () => {
  const series = hours([
    ['2026-09-23T12:00:00Z', 0, 5],
    ['2026-09-23T13:00:00Z', 0, 10],
    ['2026-09-23T14:00:00Z', 1.4, 80],
    ['2026-09-23T15:00:00Z', 3, 90],
  ]);
  const rain = rainAhead(series, NOW);
  assert.equal(rain?.inMinutes, 120);
  assert.equal(rain?.mm, 1.4);
});

test('high confidence counts even when the amount is small', () => {
  const series = hours([['2026-09-23T13:00:00Z', 0.1, 75]]);
  assert.equal(rainAhead(series, NOW)?.inMinutes, 60);
});

test('a dry forecast is silence, not a guess', () => {
  const series = hours([
    ['2026-09-23T13:00:00Z', 0, 10],
    ['2026-09-23T14:00:00Z', 0.05, 20],
  ]);
  assert.equal(rainAhead(series, NOW), null);
  assert.equal(rainAhead(undefined, NOW), null);
  assert.equal(rainAhead({ time: [] }, NOW), null);
});

test('rain beyond the horizon is somebody else s problem', () => {
  const series = hours([['2026-09-23T20:00:00Z', 5, 95]]);
  assert.equal(rainAhead(series, NOW), null);
  assert.equal(rainAhead(series, NOW, 12)?.inMinutes, 480);
});

test('an hour already under way reads as now rather than as a countdown', () => {
  const series = hours([['2026-09-23T11:30:00Z', 2, 90]]);
  assert.equal(rainAhead(series, NOW)?.inMinutes, 0);
});

test('gusts strong enough to move a bike are flagged', () => {
  const dry = { time: ['2026-09-23T13:00:00Z'], precipitation: [0] };
  const windy = conditionsOf(
    [{ current: { temperature_2m: 12, wind_speed_10m: 30, wind_gusts_10m: 62 }, hourly: dry }],
    NOW,
  );
  assert.equal(windy.windy, true);
  assert.equal(windy.temperatureC, 12);

  const calm = conditionsOf(
    [{ current: { temperature_2m: 22, wind_speed_10m: 8, wind_gusts_10m: 14 }, hourly: dry }],
    NOW,
  );
  assert.equal(calm.windy, false);
});

test('the second point is what is up the road; one point serves for both', () => {
  const here = hours([['2026-09-23T13:00:00Z', 0, 5]]);
  const there = hours([['2026-09-23T13:00:00Z', 4, 90]]);
  const two = conditionsOf([{ hourly: here }, { hourly: there }], NOW);
  assert.equal(two.here, null);
  assert.equal(two.ahead?.mm, 4);

  const one = conditionsOf([{ hourly: there }], NOW);
  assert.equal(one.ahead?.mm, 4);
});
