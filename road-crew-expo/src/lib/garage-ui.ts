/**
 * The parts of the garage that need the theme, kept out of `garage.ts` so
 * that file stays importable by `node --test` with no aliases to resolve.
 */
import { listBikes, setBikeParking } from './api';
import type { DueStatus } from './garage';
import { getCurrentFix } from './ride-tracking';
import { requireToken } from './session';
import { colors } from '@/theme/tokens';

/**
 * The dot on a garage row, and the border on a reminder. Three states, read
 * at a glance with a glove on: fine, coming up, late.
 */
export const STATUS_COLOR: Record<DueStatus, string> = {
  ok: colors.success,
  soon: colors.accent,
  due: colors.danger,
};

/**
 * What to call a reminder. A known kind reads in the rider's own language;
 * 'custom' reads as they wrote it, falling back to the generic word when
 * they left the label empty.
 */
export function reminderLabel(
  t: (key: string) => string,
  reminder: { kind: string; label: string },
): string {
  if (reminder.kind === 'custom') {
    return reminder.label || t('garage.kind.custom');
  }
  return t(`garage.kind.${reminder.kind}`);
}

/**
 * The one line under a reminder: how far or how long is left, on whichever
 * axis is the nearer one, in the words a rider would use.
 */
export function dueLabel(
  t: (key: string, options?: Record<string, unknown>) => string,
  state: { remainingKm: number | null; remainingDays: number | null },
): string {
  const parts: string[] = [];
  if (state.remainingKm != null) {
    parts.push(
      state.remainingKm >= 0
        ? t('garage.remainingKm', { km: state.remainingKm })
        : t('garage.overdueKm', { km: -state.remainingKm }),
    );
  }
  if (state.remainingDays != null) {
    parts.push(
      state.remainingDays >= 0
        ? t('garage.remainingDays', { days: state.remainingDays })
        : t('garage.overdueDays', { days: -state.remainingDays }),
    );
  }
  return parts.join(' · ');
}

/**
 * Remembers where the bike was left, at the moment a ride ends.
 *
 * The fix comes from the phone rather than from the ride's track, because the
 * server clears that track while it is writing the ride summary and there is
 * nothing left to read by the time the odometer is updated. One extra fix at
 * the end of a ride costs nothing the ride was not already paying for.
 *
 * Silent on every failure: no active bike, no location permission, no signal.
 * A rider who has just finished a ride is not owed an error about parking.
 */
export async function rememberParking(): Promise<void> {
  try {
    const token = await requireToken();
    const { bikes } = await listBikes(token);
    const active = bikes.find((bike) => bike.active);
    if (!active) {
      return;
    }
    const fix = await getCurrentFix();
    if (!fix) {
      return;
    }
    await setBikeParking(token, active.id, {
      lat: fix.coords.latitude,
      lng: fix.coords.longitude,
    });
  } catch {
    // Parking is a convenience; it never fails ending a ride.
  }
}
