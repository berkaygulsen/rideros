import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  describeBike,
  dueState,
  formatAmount,
  formatKm,
  idleDays,
  isIdle,
  mostUrgent,
  parseAmount,
  parseKm,
  worstStatus,
} from './garage.ts';

const NOW = new Date('2026-09-23T12:00:00Z');

function km(interval: number, lastDone: number) {
  return { kind: 'chain', interval_km: interval, last_done_km: lastDone, due_at: null };
}

function on(iso: string) {
  return { kind: 'inspection', interval_km: null, last_done_km: null, due_at: iso };
}

test('kilometres left count from the last service, not from zero', () => {
  // Chain done at 40.000, every 500, bike now on 40.200: 300 left.
  assert.equal(dueState(km(500, 40_000), 40_200, NOW).remainingKm, 300);
});

test('a service still far off is ok, one within 500 km is soon', () => {
  assert.equal(dueState(km(5000, 10_000), 10_100, NOW).status, 'ok');
  assert.equal(dueState(km(5000, 10_000), 14_800, NOW).status, 'soon');
});

test('reaching the interval exactly is already due', () => {
  assert.equal(dueState(km(500, 40_000), 40_500, NOW).status, 'due');
  assert.equal(dueState(km(500, 40_000), 41_000, NOW).remainingKm, -500);
});

test('a date reminder counts days and goes negative once it has expired', () => {
  assert.equal(dueState(on('2026-10-03T12:00:00Z'), 0, NOW).remainingDays, 10);
  assert.equal(dueState(on('2026-10-03T12:00:00Z'), 0, NOW).status, 'soon');
  assert.equal(dueState(on('2026-09-20T12:00:00Z'), 0, NOW).status, 'due');
  assert.equal(dueState(on('2026-09-20T12:00:00Z'), 0, NOW).remainingDays, -3);
});

test('a reminder on both axes takes the worse of the two', () => {
  // Plenty of kilometres left, but the paperwork ran out yesterday.
  const both = { kind: 'oil', interval_km: 5000, last_done_km: 0, due_at: '2026-09-22T12:00:00Z' };
  assert.equal(dueState(both, 100, NOW).status, 'due');
  assert.equal(dueState(both, 100, NOW).remainingKm, 4900);
});

test('an unparseable date is no date rather than NaN', () => {
  const state = dueState(on('not a date'), 0, NOW);
  assert.equal(state.remainingDays, null);
  assert.equal(state.status, 'ok');
});

test('a bike is only ok when every one of its reminders is', () => {
  const reminders = [km(5000, 0), on('2026-12-01T12:00:00Z')];
  assert.equal(worstStatus(reminders, 100, NOW), 'ok');
  assert.equal(worstStatus([...reminders, km(500, 0)], 600, NOW), 'due');
  assert.equal(worstStatus([...reminders, km(500, 0)], 100, NOW), 'soon');
  assert.equal(worstStatus([], 0, NOW), 'ok');
});

test('the most urgent reminder is the one the garage row shows', () => {
  const chain = { ...km(500, 0), kind: 'chain' };
  const tyres = { ...km(15000, 0), kind: 'tyres' };
  assert.equal(mostUrgent([tyres, chain], 100, NOW)?.kind, 'chain');
  assert.equal(mostUrgent([], 0, NOW), undefined);
});

test('an expired document outranks a chain that still has kilometres', () => {
  const chain = { ...km(500, 0), kind: 'chain' };
  const mtv = { kind: 'mtv', interval_km: null, last_done_km: null, due_at: '2026-09-01T12:00:00Z' };
  assert.equal(mostUrgent([chain, mtv], 100, NOW)?.kind, 'mtv');
});

test('a bike never ridden counts idle days from the day it was added', () => {
  const bike = { last_ridden_at: null, created_at: '2026-09-01T12:00:00Z', idle_days: 20 };
  assert.equal(idleDays(bike, NOW), 22);
  assert.equal(isIdle(bike, NOW), true);
});

test('a bike ridden yesterday is not idle', () => {
  const bike = { last_ridden_at: '2026-09-22T12:00:00Z', created_at: '2020-01-01T00:00:00Z', idle_days: 20 };
  assert.equal(idleDays(bike, NOW), 1);
  assert.equal(isIdle(bike, NOW), false);
});

test('the idle window is the rider s own, not a fixed twenty days', () => {
  const bike = { last_ridden_at: '2026-09-18T12:00:00Z', created_at: '2020-01-01T00:00:00Z', idle_days: 5 };
  assert.equal(isIdle(bike, NOW), true);
});

test('money is written the same way everywhere', () => {
  assert.equal(formatAmount(25_000), '250,00 ₺');
  assert.equal(formatAmount(125_050), '1.250,50 ₺');
  assert.equal(formatAmount(0), '0,00 ₺');
  assert.equal(formatAmount(1999, 'EUR'), '19,99 €');
  // An unknown currency prints its code rather than nothing.
  assert.equal(formatAmount(100, 'SEK'), '1,00 SEK');
});

test('both decimal separators are accepted, and a whole number is lira', () => {
  assert.equal(parseAmount('250'), 25_000);
  assert.equal(parseAmount('250,50'), 25_050);
  assert.equal(parseAmount('250.50'), 25_050);
  assert.equal(parseAmount('1.250,50'), 125_050);
  assert.equal(parseAmount(''), null);
  assert.equal(parseAmount('abc'), null);
  assert.equal(parseAmount('-5'), null);
});

test('kilometres read like an odometer and come back as a number', () => {
  assert.equal(formatKm(18_400), '18.400');
  assert.equal(formatKm(0), '0');
  assert.equal(parseKm('18.400'), 18_400);
  assert.equal(parseKm('18400'), 18_400);
  assert.equal(parseKm('18,4'), null);
  assert.equal(parseKm(''), null);
});

test('a half-filled bike does not read as empty separators', () => {
  assert.equal(describeBike({ make: 'Honda', model: 'NC750X', year: 2021 }), 'Honda NC750X 2021');
  assert.equal(describeBike({ make: '', model: 'MT-07', year: null }), 'MT-07');
  assert.equal(describeBike({ make: '', model: '', year: null }), '');
});
