import { useCallback, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import * as Print from 'expo-print';
import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import * as Sharing from 'expo-sharing';
import { useTranslation } from 'react-i18next';

import { Button } from '@/components/ui/Button';
import { Screen } from '@/components/ui/Screen';
import { Overline, ScreenHeader } from '@/components/ui/ScreenHeader';
import { StatGrid } from '@/components/ui/StatGrid';
import { getBike, type BikeDetail } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { describeBike, dueState, formatAmount, formatKm } from '@/lib/garage';
import { dueLabel, reminderLabel } from '@/lib/garage-ui';
import { rideErrorKey } from '@/lib/ride-errors';
import { requireToken } from '@/lib/session';
import { colors, fonts, radius, space, type } from '@/theme/tokens';

/**
 * The bike logbook: service history, kilometres and what it all cost, in one
 * PDF a rider hands to a buyer.
 *
 * Built here rather than on the server because everything it needs is already
 * on this screen, and expo-print renders HTML straight to a PDF — no template
 * engine, no font shipping, no endpoint that has to be kept in step with the
 * detail payload.
 */
export default function LogbookScreen() {
  const { t, i18n } = useTranslation();
  const { id } = useLocalSearchParams<{ id: string }>();
  const [bike, setBike] = useState<BikeDetail | null>(null);
  const [busy, setBusy] = useState(false);
  const [errorKey, setErrorKey] = useState<string | null>(null);

  useFocusEffect(
    useCallback(() => {
      void (async () => {
        try {
          setBike(await getBike(await requireToken(), id));
        } catch (error) {
          setErrorKey(rideErrorKey(error));
        }
      })();
    }, [id]),
  );

  const share = () => {
    if (!bike) {
      return;
    }
    setBusy(true);
    setErrorKey(null);
    void (async () => {
      try {
        if (!(await Sharing.isAvailableAsync())) {
          setErrorKey('garage.errors.sharingOff');
          return;
        }
        const { uri } = await Print.printToFileAsync({ html: logbookHTML(bike, t, i18n.language) });
        await Sharing.shareAsync(uri, {
          mimeType: 'application/pdf',
          UTI: 'com.adobe.pdf',
          dialogTitle: bike.name,
        });
      } catch (error) {
        setErrorKey(rideErrorKey(error));
      } finally {
        setBusy(false);
      }
    })();
  };

  if (!bike) {
    return (
      <Screen>
        <ScreenHeader title={t('garage.logbook')} />
        <Text style={styles.wait}>{errorKey ? t(errorKey) : t('common.loading')}</Text>
      </Screen>
    );
  }

  return (
    <Screen scroll>
      <ScreenHeader
        overline={bike.name}
        title={t('garage.logbook')}
        subtitle={t('garage.logbookBody')}
      />

      <StatGrid
        items={[
          { label: t('garage.odometer'), value: formatKm(bike.odometer_km), unit: t('garage.km') },
          { label: t('garage.total'), value: formatAmount(bike.total_minor) },
          { label: t('garage.expenses'), value: String(bike.expenses.length) },
          { label: t('garage.reminders'), value: String(bike.reminders.length) },
        ]}
      />

      <View style={styles.block}>
        <Overline>{t('garage.logbookServices')}</Overline>
        {bike.by_year.length === 0 ? (
          <Text style={styles.empty}>{t('garage.logbookNoServices')}</Text>
        ) : (
          bike.by_year.map((row) => (
            <View key={row.year} style={styles.yearRow}>
              <Text style={styles.year}>{row.year}</Text>
              <Text style={styles.entries}>{t('garage.entries', { count: row.entries })}</Text>
              <Text style={styles.yearTotal}>{formatAmount(row.total_minor)}</Text>
            </View>
          ))
        )}
      </View>

      {errorKey ? <Text style={styles.error}>{t(errorKey)}</Text> : null}

      <View style={styles.block}>
        <Button
          label={busy ? t('garage.logbookPreparing') : t('garage.logbookShare')}
          onPress={share}
          loading={busy}
        />
      </View>
    </Screen>
  );
}

/** Minimal HTML so it prints the same on both platforms' PDF engines. */
function logbookHTML(
  bike: BikeDetail,
  t: (key: string, options?: Record<string, unknown>) => string,
  locale: string,
): string {
  const today = formatDateTime(new Date().toISOString(), locale);
  const expenses = bike.expenses
    .map(
      (expense) => `<tr>
        <td>${escapeHTML(formatDateTime(expense.occurred_at, locale))}</td>
        <td>${escapeHTML(expense.title)}</td>
        <td class="num">${expense.odometer_km != null ? escapeHTML(formatKm(expense.odometer_km)) : '—'}</td>
        <td class="num">${escapeHTML(formatAmount(expense.amount_minor, expense.currency))}</td>
      </tr>`,
    )
    .join('');
  const upcoming = bike.reminders
    .map((reminder) => {
      const state = dueState(reminder, bike.odometer_km);
      return `<tr>
        <td>${escapeHTML(reminderLabel(t, reminder))}</td>
        <td>${escapeHTML(dueLabel(t, state))}</td>
      </tr>`;
    })
    .join('');
  const years = bike.by_year
    .map(
      (row) =>
        `<tr><td>${row.year}</td><td class="num">${escapeHTML(formatAmount(row.total_minor))}</td></tr>`,
    )
    .join('');

  return `<!doctype html>
<html lang="${escapeHTML(locale)}">
<head><meta charset="utf-8" />
<style>
  body { font-family: -apple-system, Roboto, sans-serif; color: #14181F; margin: 32px; }
  h1 { font-size: 22px; margin: 0 0 4px; }
  h2 { font-size: 14px; margin: 28px 0 8px; text-transform: uppercase; letter-spacing: 1px; color: #6B7280; }
  .sub { color: #6B7280; font-size: 13px; margin: 0; }
  table { width: 100%; border-collapse: collapse; font-size: 12px; }
  th, td { text-align: left; padding: 6px 4px; border-bottom: 1px solid #E5E7EB; }
  .num { text-align: right; font-variant-numeric: tabular-nums; }
  .total { font-size: 16px; font-weight: 700; margin-top: 8px; }
</style></head>
<body>
  <h1>${escapeHTML(bike.name)}</h1>
  <p class="sub">${escapeHTML(describeBike(bike))}${bike.plate ? ` · ${escapeHTML(bike.plate)}` : ''}</p>
  <p class="sub">${escapeHTML(t('garage.odometer'))}: ${escapeHTML(formatKm(bike.odometer_km))} ${escapeHTML(t('garage.km'))}</p>
  <p class="total">${escapeHTML(t('garage.total'))}: ${escapeHTML(formatAmount(bike.total_minor))}</p>

  <h2>${escapeHTML(t('garage.logbookServices'))}</h2>
  ${
    expenses
      ? `<table><tr><th>${escapeHTML(t('garage.occurredAt'))}</th><th>${escapeHTML(t('garage.expenseName'))}</th><th class="num">${escapeHTML(t('garage.km'))}</th><th class="num">${escapeHTML(t('garage.amount'))}</th></tr>${expenses}</table>`
      : `<p class="sub">${escapeHTML(t('garage.logbookNoServices'))}</p>`
  }

  ${years ? `<h2>${escapeHTML(t('garage.expenses'))}</h2><table>${years}</table>` : ''}

  ${upcoming ? `<h2>${escapeHTML(t('garage.logbookUpcoming'))}</h2><table>${upcoming}</table>` : ''}

  <h2>&nbsp;</h2>
  <p class="sub">${escapeHTML(t('garage.logbookGenerated', { date: today }))}</p>
</body></html>`;
}

/**
 * A bike named "Kırmızı <3" must not be able to close a tag. Everything that
 * reaches the template is rider-entered, so everything goes through here.
 */
function escapeHTML(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const styles = StyleSheet.create({
  block: {
    marginTop: space.lg,
    gap: space.sm,
  },
  yearRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    minHeight: 48,
    paddingHorizontal: space.md,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  year: {
    color: colors.text,
    fontFamily: fonts.monoMedium,
    fontSize: 15,
  },
  entries: {
    flex: 1,
    color: colors.muted,
    fontFamily: fonts.sans,
    fontSize: 13,
  },
  yearTotal: {
    color: colors.text,
    fontFamily: fonts.monoMedium,
    fontSize: 14,
  },
  empty: {
    color: colors.muted,
    fontFamily: fonts.sans,
    fontSize: type.caption,
    lineHeight: 20,
  },
  wait: {
    color: colors.muted,
    fontFamily: fonts.sans,
    fontSize: type.body,
  },
  error: {
    color: colors.danger,
    fontFamily: fonts.sans,
    fontSize: type.caption,
    marginTop: space.md,
  },
});
