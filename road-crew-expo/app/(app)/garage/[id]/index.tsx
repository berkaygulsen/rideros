import { useCallback, useState } from 'react';
import { Alert, Image, Linking, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { Button } from '@/components/ui/Button';
import { Screen } from '@/components/ui/Screen';
import { Overline, ScreenHeader } from '@/components/ui/ScreenHeader';
import { StatGrid } from '@/components/ui/StatGrid';
import {
  getBike,
  setActiveBike,
  setBikeParking,
  type BikeDetail,
  type BikeReminder,
} from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import {
  describeBike,
  dueState,
  formatAmount,
  formatKm,
  idleDays,
  isIdle,
} from '@/lib/garage';
import { dueLabel, reminderLabel, STATUS_COLOR } from '@/lib/garage-ui';
import { rideErrorKey } from '@/lib/ride-errors';
import { getCurrentFix } from '@/lib/ride-tracking';
import { requireToken } from '@/lib/session';
import { colors, fonts, hitTarget, radius, space, type } from '@/theme/tokens';

export default function BikeScreen() {
  const { t, i18n } = useTranslation();
  const { id } = useLocalSearchParams<{ id: string }>();
  const [bike, setBike] = useState<BikeDetail | null>(null);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setBike(await getBike(await requireToken(), id));
      setErrorKey(null);
    } catch (error) {
      setErrorKey(rideErrorKey(error));
    }
  }, [id]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  const run = (fn: () => Promise<void>) => {
    setBusy(true);
    setErrorKey(null);
    void (async () => {
      try {
        await fn();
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
        <ScreenHeader title={t('garage.title')} />
        <Text style={styles.wait}>{errorKey ? t(errorKey) : t('common.loading')}</Text>
      </Screen>
    );
  }

  const thisYear = bike.by_year.find((row) => row.year === new Date().getFullYear());
  const standing = isIdle(bike);

  return (
    <Screen scroll>
      <ScreenHeader
        overline={describeBike(bike) || undefined}
        title={bike.name}
        subtitle={bike.plate ?? t('garage.noPlate')}
      />

      {bike.photo_url ? <Image source={{ uri: bike.photo_url }} style={styles.photo} /> : null}

      <StatGrid
        items={[
          { label: t('garage.odometer'), value: formatKm(bike.odometer_km), unit: t('garage.km') },
          { label: t('garage.total'), value: formatAmount(bike.total_minor) },
          {
            label: t('garage.thisYear'),
            value: formatAmount(thisYear?.total_minor ?? 0),
          },
          {
            label: t('garage.reminders'),
            value: String(bike.reminders.length),
          },
        ]}
      />

      {standing ? (
        <View style={styles.warning}>
          <View style={styles.warningMark} />
          <Text style={styles.warningText}>
            {t('garage.idleWarning', { days: idleDays(bike) })}
          </Text>
        </View>
      ) : null}

      {!bike.active ? (
        <View style={styles.block}>
          <Button
            label={t('garage.makeActive')}
            variant="secondary"
            loading={busy}
            onPress={() => run(async () => setBike(await setActiveBike(await requireToken(), id)))}
          />
        </View>
      ) : null}

      <View style={styles.block}>
        <Overline>{t('garage.reminders')}</Overline>
        {bike.reminders.map((reminder) => (
          <ReminderRow key={reminder.id} bike={bike} reminder={reminder} />
        ))}
        <Button
          label={t('garage.addReminder')}
          variant="secondary"
          onPress={() => router.push(`/(app)/garage/${id}/reminder`)}
        />
        {/* The garage integration, and it is one line rather than a feature:
            a reminder that is due wants a service, and the partner list can
            already be opened filtered to authorised service. Shown only when
            something is actually due -- an offer to book a service on a bike
            that needs nothing is an advert. */}
        {bike.reminders.some((r) => dueState(r, bike.odometer_km).status !== 'ok') ? (
          <Button
            label={t('garage.findService')}
            variant="ghost"
            onPress={() =>
              router.push({ pathname: '/(app)/help', params: { kind: 'service' } })
            }
          />
        ) : null}
      </View>

      <View style={styles.block}>
        <Overline>{t('garage.expenses')}</Overline>
        {bike.expenses.length === 0 ? (
          <Text style={styles.empty}>{t('garage.noExpenses')}</Text>
        ) : (
          bike.expenses.slice(0, 8).map((expense) => (
            <View key={expense.id} style={styles.expense}>
              <View style={styles.expenseText}>
                <Text style={styles.expenseTitle} numberOfLines={1}>
                  {expense.title}
                </Text>
                <Text style={styles.expenseMeta} numberOfLines={1}>
                  {[
                    formatDateTime(expense.occurred_at, i18n.language),
                    expense.odometer_km != null
                      ? `${formatKm(expense.odometer_km)} ${t('garage.km')}`
                      : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </Text>
              </View>
              <Text style={styles.amount}>
                {formatAmount(expense.amount_minor, expense.currency)}
              </Text>
            </View>
          ))
        )}
        <Button
          label={t('garage.addExpense')}
          variant="secondary"
          onPress={() => router.push(`/(app)/garage/${id}/expense`)}
        />
      </View>

      <View style={styles.block}>
        <Overline>{t('garage.parking')}</Overline>
        {bike.parked_lat != null && bike.parked_lng != null ? (
          <>
            <Text style={styles.empty}>
              {t('garage.parkedAt', { when: formatDateTime(bike.parked_at, i18n.language) })}
            </Text>
            <Button
              label={t('garage.directions')}
              variant="secondary"
              onPress={() => void openDirections(bike.parked_lat!, bike.parked_lng!)}
            />
          </>
        ) : (
          <Text style={styles.empty}>{t('garage.noParking')}</Text>
        )}
        <Button
          label={t('garage.parkHere')}
          variant="secondary"
          loading={busy}
          onPress={() =>
            run(async () => {
              const fix = await getCurrentFix();
              if (!fix) {
                setErrorKey('errors.generic');
                return;
              }
              setBike(
                await setBikeParking(await requireToken(), id, {
                  lat: fix.coords.latitude,
                  lng: fix.coords.longitude,
                }),
              );
            })
          }
        />
      </View>

      {errorKey ? <Text style={styles.error}>{t(errorKey)}</Text> : null}

      <View style={styles.block}>
        <Button
          label={t('garage.logbook')}
          onPress={() => router.push(`/(app)/garage/${id}/logbook`)}
        />
        <Button
          label={t('fuel.title')}
          variant="secondary"
          onPress={() => router.push(`/(app)/garage/${id}/fuel`)}
        />
        <Button
          label={t('garage.editTitle')}
          variant="ghost"
          onPress={() => router.push(`/(app)/garage/${id}/edit`)}
        />
      </View>
    </Screen>
  );
}

function ReminderRow({ bike, reminder }: { bike: BikeDetail; reminder: BikeReminder }) {
  const { t } = useTranslation();
  const state = dueState(reminder, bike.odometer_km);
  const tone = STATUS_COLOR[state.status];

  return (
    <View style={[styles.reminder, { borderColor: state.status === 'ok' ? colors.border : tone }]}>
      <Pressable
        accessibilityRole="button"
        onPress={() => router.push(`/(app)/garage/${bike.id}/reminder?reminderId=${reminder.id}`)}
        style={styles.reminderText}
      >
        <Text style={styles.reminderTitle} numberOfLines={1}>
          {reminderLabel(t, reminder)}
        </Text>
        <Text style={[styles.reminderMeta, { color: tone }]} numberOfLines={1}>
          {dueLabel(t, state)}
        </Text>
      </Pressable>
      {/* A whole-width target: "done" is tapped in a service queue, with a
          glove on, and a missed tap here means an unreset counter. */}
      <Pressable
        accessibilityRole="button"
        onPress={() =>
          router.push(`/(app)/garage/${bike.id}/expense?reminderId=${reminder.id}`)
        }
        style={({ pressed }) => [styles.doneButton, pressed && styles.donePressed]}
      >
        <Text style={styles.doneLabel}>{t('garage.done')}</Text>
      </Pressable>
    </View>
  );
}

/**
 * Hands the parking spot to whichever maps app the phone has. Apple Maps on
 * iOS and the geo: intent on Android are both already installed, which is the
 * point: a rider looking for their bike does not want an install prompt.
 */
async function openDirections(lat: number, lng: number) {
  const url =
    Platform.OS === 'ios'
      ? `http://maps.apple.com/?daddr=${lat},${lng}`
      : `geo:${lat},${lng}?q=${lat},${lng}`;
  if (await Linking.canOpenURL(url)) {
    await Linking.openURL(url);
    return;
  }
  Alert.alert(`${lat}, ${lng}`);
}

const styles = StyleSheet.create({
  photo: {
    width: '100%',
    height: 180,
    borderRadius: radius.lg,
    backgroundColor: colors.surfaceRaised,
    marginBottom: space.md,
  },
  block: {
    marginTop: space.lg,
    gap: space.sm,
  },
  warning: {
    flexDirection: 'row',
    gap: space.md,
    marginTop: space.md,
    padding: space.md,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceRaised,
    borderWidth: 1,
    borderColor: colors.accent,
  },
  warningMark: {
    width: 8,
    height: 8,
    borderRadius: 2,
    backgroundColor: colors.accent,
    marginTop: 5,
  },
  warningText: {
    flex: 1,
    color: colors.text,
    fontFamily: fonts.sans,
    fontSize: 14,
    lineHeight: 20,
  },
  reminder: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    minHeight: hitTarget,
    paddingLeft: space.md,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
  },
  reminderText: {
    flex: 1,
    minWidth: 0,
    gap: space.xs,
    paddingVertical: space.sm,
  },
  reminderTitle: {
    color: colors.text,
    fontFamily: fonts.sansBold,
    fontSize: 15,
  },
  reminderMeta: {
    fontFamily: fonts.mono,
    fontSize: 12,
  },
  doneButton: {
    minWidth: 92,
    minHeight: hitTarget,
    alignItems: 'center',
    justifyContent: 'center',
    borderTopRightRadius: radius.md,
    borderBottomRightRadius: radius.md,
    backgroundColor: colors.surfaceRaised,
  },
  donePressed: {
    backgroundColor: colors.accent,
  },
  doneLabel: {
    color: colors.text,
    fontFamily: fonts.sansBold,
    fontSize: 14,
  },
  expense: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    minHeight: 52,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  expenseText: {
    flex: 1,
    minWidth: 0,
    gap: space.xs,
  },
  expenseTitle: {
    color: colors.text,
    fontFamily: fonts.sans,
    fontSize: 15,
  },
  expenseMeta: {
    color: colors.muted,
    fontFamily: fonts.mono,
    fontSize: 11,
  },
  amount: {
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
