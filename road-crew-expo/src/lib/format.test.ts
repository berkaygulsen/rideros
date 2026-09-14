import assert from 'node:assert/strict';
import { test } from 'node:test';

import { formatDistance, formatDuration, formatSpeed } from './format.ts';

test('distance switches unit at a readable threshold', () => {
  assert.equal(formatDistance(840, 'metric'), '840 m');
  assert.equal(formatDistance(84210, 'metric'), '84.2 km');
  assert.equal(formatDistance(84210, 'imperial'), '52.3 mi');
  assert.equal(formatDistance(30, 'imperial'), '98 ft');
});

test('duration drops the hour when there is none', () => {
  assert.equal(formatDuration(7380), '2h 03m');
  assert.equal(formatDuration(540), '9m');
  assert.equal(formatDuration(-5), '0m');
});

test('speed converts from metres per second, and says so when unknown', () => {
  assert.equal(formatSpeed(25, 'metric'), '90 km/h');
  assert.equal(formatSpeed(25, 'imperial'), '56 mph');
  assert.equal(formatSpeed(undefined, 'metric'), '—');
});
