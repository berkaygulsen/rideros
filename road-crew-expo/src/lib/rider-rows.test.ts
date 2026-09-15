import assert from 'node:assert/strict';
import { test } from 'node:test';

import { group, LAGGING_M } from './rider-rows.ts';

const at = new Date('2026-09-20T08:00:00Z').toISOString();

const rider = (user_id: string, lat: number, extra: Record<string, unknown> = {}) => ({
  user_id,
  lat,
  lng: 29.0,
  heading: 0,
  online: true,
  ts: at,
  ...extra,
});

const member = (user_id: string, display_name: string) => ({ user_id, display_name });

test('rows come back front first and carry the gap to the leader', () => {
  const { rows, spreadM } = group(
    [rider('a', 41.0), rider('b', 41.01), rider('c', 41.005)],
    [member('a', 'Emre K.'), member('b', 'Selin A.'), member('c', 'Barış T.')],
    'a',
  );
  assert.deepEqual(rows.map((r) => r.id), ['b', 'c', 'a']);
  assert.equal(rows[0].isFront, true);
  assert.equal(rows[0].behindM, 0);
  assert.ok(Math.abs(spreadM - 1112) < 20, `spread ${spreadM}`);
});

test('initials take the first letter of two words, upper-cased for Turkish', () => {
  const { rows } = group([rider('a', 41.0)], [member('a', 'ilker Şen')], 'a');
  assert.equal(rows[0].initials, 'İŞ');
  assert.equal(rows[0].first, 'ilker');
});

test('a rider past the lagging threshold is counted, one just inside it is not', () => {
  // 0.02 degrees of latitude is a little over 2.2 km.
  const far = group(
    [rider('lead', 41.02), rider('back', 41.0)],
    [member('lead', 'Emre K.'), member('back', 'Mert Ö.')],
    'lead',
  );
  assert.ok((far.rows[1].behindM ?? 0) > LAGGING_M);
  assert.equal(far.rows[1].lagging, true);
  assert.equal(far.laggingCount, 1);

  const near = group(
    [rider('lead', 41.005), rider('back', 41.0)],
    [member('lead', 'Emre K.'), member('back', 'Mert Ö.')],
    'lead',
  );
  assert.equal(near.rows[1].lagging, false);
  assert.equal(near.laggingCount, 0);
});

test('a rider who stopped reporting is lost rather than lagging', () => {
  const { rows, lostCount, laggingCount } = group(
    [rider('lead', 41.02), rider('gone', 41.0, { online: false })],
    [member('lead', 'Emre K.'), member('gone', 'Mert Ö.')],
    'lead',
  );
  const gone = rows.find((r) => r.id === 'gone');
  assert.ok(gone);
  assert.equal(gone.lagging, false);
  assert.equal(lostCount, 1);
  assert.equal(laggingCount, 0);
  // Stale riders sort to the end, whatever their last known position was.
  assert.equal(rows[rows.length - 1].id, 'gone');
});

test('a rider with no member record is dropped rather than drawn nameless', () => {
  const { rows } = group([rider('a', 41.0), rider('ghost', 41.01)], [member('a', 'Emre K.')], 'a');
  assert.deepEqual(rows.map((r) => r.id), ['a']);
});
