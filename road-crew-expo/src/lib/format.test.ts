import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  distanceParts,
  formatDistance,
  formatDuration,
  formatSpeed,
  speedParts,
} from './format.ts';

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

test('distanceParts keeps the unit apart from the figure', () => {
  assert.deepEqual(distanceParts(38_400, 'metric'), { value: '38.4', unit: 'km' });
  assert.deepEqual(distanceParts(840, 'metric'), { value: '840', unit: 'm' });
  assert.deepEqual(distanceParts(84_210, 'imperial'), { value: '52.3', unit: 'mi' });
});

test('speedParts reads the rider unit and survives a missing fix', () => {
  assert.deepEqual(speedParts(16.1, 'metric'), { value: '58', unit: 'km/s' });
  assert.deepEqual(speedParts(16.1, 'imperial'), { value: '36', unit: 'mph' });
  assert.deepEqual(speedParts(undefined, 'metric'), { value: '—', unit: 'km/s' });
});

test('duration speaks the rider language', () => {
  assert.equal(formatDuration(3840, 'tr'), '1s 04dk');
  assert.equal(formatDuration(3840, 'en'), '1h 04m');
  assert.equal(formatDuration(600, 'tr'), '10dk');
  assert.equal(formatDuration(399840, 'tr'), '4g 15s');
  assert.equal(formatDuration(399840, 'en'), '4d 15h');
});
