/**
 * The garage's arithmetic, kept away from the screens that draw it.
 *
 * Two axes fall due here: kilometres, which the server adds on its own every
 * time a ride ends, and dates, which are the ones that actually cost money in
 * Turkey — muayene, trafik sigortası, kasko, MTV. A reminder may carry both
 * (engine oil is five thousand kilometres *or* a year) and whichever arrives
 * first is the one the rider is shown.
 *
 * No imports: this file is read by `node --test` as well as by the app.
 */

/** Mirrors the server's bike_reminders.kind CHECK; adding one is a migration. */
export type ReminderKind =
  | 'chain'
  | 'oil'
  | 'tyres'
  | 'brake_pads'
  | 'air_filter'
  | 'inspection'
  | 'insurance'
  | 'kasko'
  | 'mtv'
  | 'brake_fluid'
  | 'tyre_age'
  | 'custom';

/** The kinds a rider measures in kilometres, offered first on the form. */
export const SERVICE_KINDS: ReminderKind[] = [
  'chain',
  'oil',
  'tyres',
  'brake_pads',
  'air_filter',
];

/** The kinds a rider measures in days. A fine, not an inconvenience. */
export const DOCUMENT_KINDS: ReminderKind[] = [
  'inspection',
  'insurance',
  'kasko',
  'mtv',
  'brake_fluid',
  'tyre_age',
];

/**
 * How close the app starts warning, matching the server's own push leads so
 * the screen and the notification never disagree.
 */
export const SOON_KM = 500;
export const SOON_DAYS = 14;

/** Suggested intervals, in the unit of the axis, for the add form. */
export const SUGGESTED: Partial<Record<ReminderKind, { km?: number; days?: number }>> = {
  chain: { km: 500 },
  oil: { km: 5000 },
  tyres: { km: 15000 },
  brake_pads: { km: 20000 },
  air_filter: { km: 12000 },
  inspection: { days: 730 },
  insurance: { days: 365 },
  kasko: { days: 365 },
  mtv: { days: 182 },
  brake_fluid: { days: 730 },
  tyre_age: { days: 1825 },
};

type ReminderLike = {
  kind: string;
  interval_km: number | null;
  last_done_km: number | null;
  due_at: string | null;
};

export type DueStatus = 'ok' | 'soon' | 'due';

export type DueState = {
  /** Kilometres left; null when this reminder has no distance axis. */
  remainingKm: number | null;
  /** Whole days left, negative when overdue; null with no date axis. */
  remainingDays: number | null;
  status: DueStatus;
};

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * How far one reminder still has to run. Both axes are reported so a screen
 * can show "1.200 km · 40 gün", but the status is the worse of the two: a
 * bike whose inspection ran out last week is not "ok" because its chain is.
 */
export function dueState(
  reminder: ReminderLike,
  odometerKm: number,
  now: Date = new Date(),
): DueState {
  let remainingKm: number | null = null;
  if (reminder.interval_km != null) {
    remainingKm = (reminder.last_done_km ?? 0) + reminder.interval_km - odometerKm;
  }

  let remainingDays: number | null = null;
  if (reminder.due_at) {
    const due = new Date(reminder.due_at).getTime();
    // An unparseable date is no date rather than NaN days.
    if (!Number.isNaN(due)) {
      remainingDays = Math.floor((due - now.getTime()) / DAY_MS);
    }
  }

  return { remainingKm, remainingDays, status: statusOf(remainingKm, remainingDays) };
}

function statusOf(remainingKm: number | null, remainingDays: number | null): DueStatus {
  const overdue =
    (remainingKm != null && remainingKm <= 0) || (remainingDays != null && remainingDays < 0);
  if (overdue) {
    return 'due';
  }
  const soon =
    (remainingKm != null && remainingKm <= SOON_KM) ||
    (remainingDays != null && remainingDays <= SOON_DAYS);
  return soon ? 'soon' : 'ok';
}

/** The worst status in a list, which is what a bike's row in the garage shows. */
export function worstStatus(
  reminders: ReminderLike[],
  odometerKm: number,
  now: Date = new Date(),
): DueStatus {
  let worst: DueStatus = 'ok';
  for (const reminder of reminders) {
    const { status } = dueState(reminder, odometerKm, now);
    if (status === 'due') {
      return 'due';
    }
    if (status === 'soon') {
      worst = 'soon';
    }
  }
  return worst;
}

/**
 * The most urgent reminder, for the one line a garage row has room for.
 * Sorted by how close it is on whichever axis is nearer; a reminder that has
 * neither (which the server rejects) sorts last rather than throwing.
 */
export function mostUrgent<T extends ReminderLike>(
  reminders: T[],
  odometerKm: number,
  now: Date = new Date(),
): T | undefined {
  let best: T | undefined;
  let bestScore = Infinity;
  for (const reminder of reminders) {
    const { remainingKm, remainingDays } = dueState(reminder, odometerKm, now);
    // Compared on a common scale: a day of riding is roughly fifty kilometres
    // for a commuter, which is close enough to order a list by.
    // ponytail: fixed 50 km/day. Use the rider's own recent average if the
    // ordering ever feels wrong.
    const scores = [
      remainingKm != null ? remainingKm : Infinity,
      remainingDays != null ? remainingDays * 50 : Infinity,
    ];
    const score = Math.min(...scores);
    if (score < bestScore) {
      best = reminder;
      bestScore = score;
    }
  }
  return best;
}

/**
 * Days since the bike last moved. A bike that has never been ridden counts
 * from the day it was added, which is what the server does too.
 */
export function idleDays(
  bike: { last_ridden_at: string | null; created_at: string },
  now: Date = new Date(),
): number {
  const since = new Date(bike.last_ridden_at ?? bike.created_at).getTime();
  if (Number.isNaN(since)) {
    return 0;
  }
  return Math.max(0, Math.floor((now.getTime() - since) / DAY_MS));
}

/** True when the battery-and-tyres warning belongs on the bike's screen. */
export function isIdle(
  bike: { last_ridden_at: string | null; created_at: string; idle_days: number },
  now: Date = new Date(),
): boolean {
  return idleDays(bike, now) >= bike.idle_days;
}

const SYMBOLS: Record<string, string> = { TRY: '₺', EUR: '€', USD: '$', GBP: '£' };

/**
 * Money, written out by hand rather than through Intl: this has to produce
 * the same string under `node --test` and under Hermes, and a receipt that
 * reads differently on two devices is a support ticket.
 */
export function formatAmount(minor: number, currency = 'TRY'): string {
  const sign = minor < 0 ? '-' : '';
  const abs = Math.abs(Math.round(minor));
  const whole = String(Math.floor(abs / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  const cents = String(abs % 100).padStart(2, '0');
  return `${sign}${whole},${cents} ${SYMBOLS[currency] ?? currency}`;
}

/**
 * What the rider typed, in kuruş. Both separators are accepted because both
 * keyboards produce both, and a plain "250" is two hundred and fifty lira,
 * not two and a half.
 */
export function parseAmount(input: string): number | null {
  const cleaned = input.replace(/\s/g, '').replace(/\.(?=\d{3}\b)/g, '').replace(',', '.');
  if (cleaned === '' || !/^\d+(\.\d{0,2})?$/.test(cleaned)) {
    return null;
  }
  return Math.round(Number(cleaned) * 100);
}

/** Thousands-separated kilometres: 18.400, the way an odometer reads. */
export function formatKm(km: number): string {
  return String(Math.max(0, Math.round(km))).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

/** A whole number of kilometres from a text field, or null if it is not one. */
export function parseKm(input: string): number | null {
  const cleaned = input.replace(/[\s.]/g, '');
  if (cleaned === '' || !/^\d+$/.test(cleaned)) {
    return null;
  }
  return Number(cleaned);
}

/**
 * The line under a bike's name: make, model and year, skipping whatever the
 * rider did not fill in, so a half-filled bike does not read "  · ".
 */
export function describeBike(bike: {
  make: string;
  model: string;
  year: number | null;
}): string {
  return [bike.make, bike.model, bike.year ? String(bike.year) : '']
    .map((part) => part.trim())
    .filter(Boolean)
    .join(' ');
}
