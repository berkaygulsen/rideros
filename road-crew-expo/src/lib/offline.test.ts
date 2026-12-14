import assert from 'node:assert/strict';
import test from 'node:test';

import {
  MAX_AGE_MS,
  MAX_QUEUE,
  MAX_TRACE,
  appendTrace,
  drainFixes,
  enqueueFix,
  shouldQueue,
  type QueuedFix,
} from './offline.ts';

const RIDE = 'ride-1';

function fix(ts: number, rideId = RIDE): QueuedFix {
  return { rideId, lat: 41 + ts / 1e6, lng: 29, ts };
}

test('the queue is bounded, and it is the oldest that goes', () => {
  let queue: QueuedFix[] = [];
  for (let i = 0; i < MAX_QUEUE + 25; i++) {
    queue = enqueueFix(queue, fix(i));
  }
  assert.equal(queue.length, MAX_QUEUE);
  // Coming out of a valley, the useful fixes are the recent ones. A queue
  // that dropped the newest would replay a ten-minute-old position and stop.
  assert.equal(queue[queue.length - 1].ts, MAX_QUEUE + 24);
  assert.equal(queue[0].ts, 25);
});

test('a stale fix is thrown away rather than sent', () => {
  const now = 10_000_000;
  const queue = [fix(now - MAX_AGE_MS - 1), fix(now - 60_000), fix(now - 1000)];
  const { send, dropped } = drainFixes(queue, RIDE, now);

  assert.equal(send.length, 2);
  assert.equal(dropped.length, 1);
  // Posting a fix from before the tunnel after the tunnel would draw the
  // rider going backwards on everybody else's map.
  assert.equal(dropped[0].ts, now - MAX_AGE_MS - 1);
});

test('a queue that survived one ride does not post into the next', () => {
  const now = 1_000_000;
  const queue = [fix(now - 1000, 'yesterday'), fix(now - 500, RIDE)];
  const { send, dropped } = drainFixes(queue, RIDE, now);

  assert.deepEqual(
    send.map((f) => f.rideId),
    [RIDE],
  );
  assert.equal(dropped[0].rideId, 'yesterday');
});

test('what is sent goes oldest first', () => {
  const now = 1_000_000;
  const queue = [fix(now - 100), fix(now - 9000), fix(now - 4000)];
  const { send } = drainFixes(queue, RIDE, now);
  assert.deepEqual(
    send.map((f) => f.ts),
    [now - 9000, now - 4000, now - 100],
  );
});

test('draining leaves nothing behind twice', () => {
  const now = 1_000_000;
  const queue = [fix(now - 1000)];
  const first = drainFixes(queue, RIDE, now);
  assert.equal(first.send.length, 1);
  // Callers empty the queue themselves; draining the emptied one is a no-op
  // rather than a second copy of the same fix.
  const second = drainFixes([], RIDE, now);
  assert.equal(second.send.length, 0);
});

test('only a request that got no reply at all is worth queueing', () => {
  assert.equal(shouldQueue(null), true);
  // Every HTTP answer means the request arrived. A 403 is a ride this rider
  // has left; a 500 will be answered the same way by the next fix, seconds
  // from now. Neither is a lost position.
  for (const status of [400, 403, 404, 409, 429, 500, 502, 503]) {
    assert.equal(shouldQueue(status), false, `status ${status}`);
  }
});

test('the cached trace thins, so a motorway does not fill the phone', () => {
  let trace: { lat: number; lng: number }[] = [];
  // A rider stopped at a petrol station: forty fixes within a few metres.
  for (let i = 0; i < 40; i++) {
    trace = appendTrace(trace, { lat: 41.0, lng: 29.0 + i * 0.000001 });
  }
  assert.equal(trace.length, 1);

  // And moving: every fix twenty metres on is worth a point.
  const before = trace.length;
  for (let i = 1; i <= 10; i++) {
    trace = appendTrace(trace, { lat: 41.0 + i * 0.0005, lng: 29.0 });
  }
  assert.equal(trace.length, before + 10);
});

test('the cached trace is bounded too', () => {
  let trace: { lat: number; lng: number }[] = [];
  for (let i = 0; i < MAX_TRACE + 50; i++) {
    trace = appendTrace(trace, { lat: 41.0 + i * 0.001, lng: 29.0 });
  }
  assert.equal(trace.length, MAX_TRACE);
});
