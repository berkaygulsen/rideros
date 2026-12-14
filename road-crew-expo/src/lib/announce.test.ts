import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  drain,
  enqueue,
  isTerse,
  lifetimeMs,
  MAX_QUEUED,
  spokenDistanceM,
  volumeFor,
  type Utterance,
} from './announce.ts';

const NOW = 1_000_000;

function line(over: Partial<Utterance> = {}): Utterance {
  return {
    id: 'a',
    channel: 'nav',
    text: 'turn left',
    expiresAt: NOW + 10_000,
    volume: 1,
    ...over,
  };
}

const quiet = { now: NOW, groupSpeaking: false, busy: false };

test('a hazard jumps the queue ahead of navigation and fuel', () => {
  let queue: Utterance[] = [];
  queue = enqueue(queue, line({ id: 'nav', channel: 'nav' }));
  queue = enqueue(queue, line({ id: 'fuel', channel: 'fuel' }));
  queue = enqueue(queue, line({ id: 'radar', channel: 'hazard' }));
  queue = enqueue(queue, line({ id: 'rain', channel: 'weather' }));
  assert.deepEqual(
    queue.map((item) => item.id),
    ['radar', 'rain', 'fuel', 'nav'],
  );
});

test('nothing is said over someone on the group channel', () => {
  const queue = enqueue([], line({ id: 'radar', channel: 'hazard' }));
  const blocked = drain(queue, { ...quiet, groupSpeaking: true });
  assert.equal(blocked.speak, null);
  // And it is still waiting, not thrown away.
  assert.equal(blocked.queue.length, 1);

  const gap = drain(blocked.queue, quiet);
  assert.equal(gap.speak?.id, 'radar');
  assert.equal(gap.queue.length, 0);
});

test('a warning that waited too long is dropped, not spoken late', () => {
  const queue = enqueue([], line({ id: 'gravel', channel: 'hazard', expiresAt: NOW - 1 }));
  const out = drain(queue, quiet);
  assert.equal(out.speak, null);
  assert.deepEqual(
    out.dropped.map((item) => item.id),
    ['gravel'],
  );
  assert.equal(out.queue.length, 0);
});

test('the app does not talk over itself', () => {
  const queue = enqueue([], line({ id: 'radar', channel: 'hazard' }));
  assert.equal(drain(queue, { ...quiet, busy: true }).speak, null);
});

test('re-queueing the same thing replaces it rather than repeating it', () => {
  let queue = enqueue([], line({ id: 'radar', text: '1 km' }));
  queue = enqueue(queue, line({ id: 'radar', text: '500 m' }));
  assert.equal(queue.length, 1);
  assert.equal(queue[0].text, '500 m');
});

test('a backlog is capped, dropping the least urgent', () => {
  let queue: Utterance[] = [];
  for (let i = 0; i < MAX_QUEUED + 2; i += 1) {
    queue = enqueue(queue, line({ id: `nav${i}`, channel: 'nav' }));
  }
  queue = enqueue(queue, line({ id: 'radar', channel: 'hazard' }));
  assert.equal(queue.length, MAX_QUEUED);
  assert.equal(queue[0].id, 'radar');
});

test('how long a warning keeps depends on how fast it is going stale', () => {
  // 36 km/h: 400 m of margin is forty seconds, capped at thirty.
  assert.equal(lifetimeMs(10), 30_000);
  // 144 km/h: ten seconds.
  assert.equal(lifetimeMs(40), 10_000);
  // Stopped at the lights, nothing is going stale.
  assert.equal(lifetimeMs(0), 30_000);
  assert.equal(lifetimeMs(undefined), 30_000);
  // And never so short that nothing could ever be said.
  assert.ok(lifetimeMs(200) >= 4_000);
});

test('above motorway speed the rider gets one word, below it a sentence', () => {
  assert.equal(isTerse(16), false); // ~58 km/h
  assert.equal(isTerse(40), true); // 144 km/h
  assert.equal(isTerse(undefined), false);
});

test('volume rises with wind noise and stays inside 0..1', () => {
  assert.equal(volumeFor(0), 0.65);
  assert.equal(volumeFor(40), 1);
  assert.ok(volumeFor(16) > volumeFor(5));
  for (const speed of [0, 5, 20, 40, 100]) {
    const v = volumeFor(speed);
    assert.ok(v >= 0 && v <= 1, `${speed} -> ${v}`);
  }
});

test('distances are rounded to something a person would say', () => {
  assert.equal(spokenDistanceM(1270), 1500);
  assert.equal(spokenDistanceM(1020), 1000);
  assert.equal(spokenDistanceM(640), 600);
  assert.equal(spokenDistanceM(255), 300);
  // Never "zero metres".
  assert.equal(spokenDistanceM(10), 100);
});
