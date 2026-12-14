import type { UnitSystem } from './api';

const METRES_PER_MILE = 1609.344;

/**
 * The number and its unit apart, for the stat tiles that set the unit smaller
 * and muted next to a large figure.
 */
export function distanceParts(metres: number, unit: UnitSystem): { value: string; unit: string } {
  if (unit === 'imperial') {
    const miles = metres / METRES_PER_MILE;
    return miles < 0.1
      ? { value: String(Math.round(metres * 3.28084)), unit: 'ft' }
      : { value: miles.toFixed(1), unit: 'mi' };
  }
  return metres < 1000
    ? { value: String(Math.round(metres)), unit: 'm' }
    : { value: (metres / 1000).toFixed(1), unit: 'km' };
}

export function formatDistance(metres: number, unit: UnitSystem): string {
  const parts = distanceParts(metres, unit);
  return `${parts.value} ${parts.unit}`;
}

export function speedParts(
  metresPerSecond: number | undefined,
  unit: UnitSystem,
): { value: string; unit: string } {
  const label = unit === 'imperial' ? 'mph' : 'km/s';
  if (metresPerSecond == null) {
    return { value: '—', unit: label };
  }
  const factor = unit === 'imperial' ? 2.23694 : 3.6;
  return { value: String(Math.round(metresPerSecond * factor)), unit: label };
}

/** Speed comes off the GPS in metres per second. */
export function formatSpeed(metresPerSecond: number | undefined, unit: UnitSystem): string {
  if (metresPerSecond == null) {
    return '—';
  }
  return unit === 'imperial'
    ? `${Math.round(metresPerSecond * 2.23694)} mph`
    : `${Math.round(metresPerSecond * 3.6)} km/h`;
}

export function formatDuration(seconds: number, locale = 'en'): string {
  const total = Math.max(0, Math.round(seconds));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const [h, m] = locale === 'tr' ? ['s', 'dk'] : ['h', 'm'];
  // A ride scheduled for next weekend counts down in days, not in the "111s
  // 04dk" a plain hour figure would give.
  if (hours >= 24) {
    const d = locale === 'tr' ? 'g' : 'd';
    return `${Math.floor(hours / 24)}${d} ${hours % 24}${h}`;
  }
  if (hours > 0) {
    return `${hours}${h} ${String(minutes).padStart(2, '0')}${m}`;
  }
  return `${minutes}${m}`;
}

export function formatDateTime(iso: string | null, locale: string): string {
  if (!iso) {
    return '—';
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return '—';
  }
  return date.toLocaleString(locale === 'tr' ? 'tr-TR' : 'en-GB', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}
