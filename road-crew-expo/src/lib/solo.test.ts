import assert from 'node:assert/strict';
import { test } from 'node:test';

import { openSolo } from './solo.ts';

test('resumes the open solo ride', () => {
  const rides = [
    { id: 'group', visibility: 'private', status: 'live' },
    { id: 'mine', visibility: 'solo', status: 'live' },
  ];
  assert.equal(openSolo(rides)?.id, 'mine');
});

test('a draft solo ride is resumed too', () => {
  assert.equal(openSolo([{ id: 'd', visibility: 'solo', status: 'draft' }])?.id, 'd');
});

test('an ended solo ride is not resumed', () => {
  assert.equal(openSolo([{ id: 'x', visibility: 'solo', status: 'ended' }]), undefined);
});

test('nothing open means a new ride', () => {
  assert.equal(openSolo([{ id: 'g', visibility: 'private', status: 'draft' }]), undefined);
});
