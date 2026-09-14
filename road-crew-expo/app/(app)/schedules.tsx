import { useCallback, useState } from 'react';
import { Alert, FlatList, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import DateTimePicker from '@react-native-community/datetimepicker';
import * as Localization from 'expo-localization';
import { router, useFocusEffect } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { Button } from '@/components/ui/Button';
import { Screen } from '@/components/ui/Screen';
import { TextField } from '@/components/ui/TextField';
import {
  createSchedule,
  deleteSchedule,
  listSchedules,
  setScheduleActive,
  type RideSchedule,
} from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { isProError, rideErrorKey } from '@/lib/ride-errors';
import { requireToken } from '@/lib/session';
import { useAuthStore } from '@/store/auth';
import { colors, hitTarget, radius, space, type } from '@/theme/tokens';

/** Monday first, which is how a week reads here; 0 is Sunday on the wire. */
const WEEK = [1, 2, 3, 4, 5, 6, 0];

const EPOCH = new Date(0);

export default function SchedulesScreen() {
  const { t, i18n } = useTranslation();
  const isPro = useAuthStore((state) => state.profile?.plan === 'pro');

  const [schedules, setSchedules] = useState<RideSchedule[]>([]);
  const [title, setTitle] = useState('');
  const [weekday, setWeekday] = useState(6); // Saturday
  const [time, setTime] = useState<Date | null>(null);
  const [picking, setPicking] = useState(false);
  const [pickerSeed, setPickerSeed] = useState(EPOCH);
  const [busy, setBusy] = useState(false);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [needsPro, setNeedsPro] = useState(false);

  const load = useCallback(async () => {
    try {
      const { schedules: items } = await listSchedules(await requireToken());
      setSchedules(items);
      setErrorKey(null);
    } catch (error) {
      setErrorKey(rideErrorKey(error));
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  const onCreate = () => {
    if (!time) {
      return;
    }
    setBusy(true);
    setErrorKey(null);
    setNeedsPro(false);
    void (async () => {
      try {
        await createSchedule(await requireToken(), {
          title: title.trim(),
          weekday,
          minute_of_day: time.getHours() * 60 + time.getMinutes(),
          // The rider's own zone: "every Saturday at 08:00" must survive a
          // daylight saving change.
          timezone: Localization.getCalendars()[0]?.timeZone ?? 'UTC',
        });
        setTitle('');
        setTime(null);
        await load();
      } catch (error) {
        setNeedsPro(isProError(error));
        setErrorKey(rideErrorKey(error));
      } finally {
        setBusy(false);
      }
    })();
  };

  const manage = (item: RideSchedule) => {
    Alert.alert(item.title, t(`schedules.weekdayLong.${item.weekday}`), [
      {
        text: item.active ? t('schedules.pause') : t('schedules.resume'),
        onPress: () =>
          void (async () => {
            await setScheduleActive(await requireToken(), item.id, !item.active).catch(() => undefined);
            await load();
          })(),
      },
      {
        text: t('schedules.delete'),
        style: 'destructive',
        onPress: () =>
          void (async () => {
            await deleteSchedule(await requireToken(), item.id).catch(() => undefined);
            await load();
          })(),
      },
      { text: t('common.cancel'), style: 'cancel' },
    ]);
  };

  return (
    <Screen>
      <Button label={t('common.back')} variant="ghost" onPress={() => router.back()} />
      <Text style={styles.title}>{t('schedules.title')}</Text>

      <FlatList
        data={schedules}
        keyExtractor={(item) => item.id}
        contentContainerStyle={styles.list}
        ListEmptyComponent={<Text style={styles.empty}>{t('schedules.empty')}</Text>}
        renderItem={({ item }) => (
          <Pressable
            accessibilityRole="button"
            onPress={() => manage(item)}
            style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
          >
            <View style={styles.rowText}>
              <Text style={styles.rowTitle} numberOfLines={1}>
                {item.title}
              </Text>
              <Text style={styles.rowMeta}>
                {t(`schedules.weekdayLong.${item.weekday}`)} ·{' '}
                {String(Math.floor(item.minute_of_day / 60)).padStart(2, '0')}:
                {String(item.minute_of_day % 60).padStart(2, '0')}
              </Text>
              <Text style={styles.rowMeta}>
                {item.active
                  ? t('schedules.next', {
                      when: formatDateTime(item.next_start_at, i18n.language),
                    })
                  : t('schedules.paused')}
              </Text>
            </View>
          </Pressable>
        )}
        ListFooterComponent={
          <View style={styles.form}>
            <Text style={styles.section}>{t('schedules.newTitle')}</Text>
            <Text style={styles.hint}>{t('schedules.newBody')}</Text>

            <TextField
              label={t('createRide.name')}
              value={title}
              onChangeText={setTitle}
              placeholder={t('createRide.namePlaceholder')}
              autoCapitalize="sentences"
            />

            <View style={styles.days}>
              {WEEK.map((day) => (
                <Pressable
                  key={day}
                  accessibilityRole="button"
                  accessibilityState={{ selected: day === weekday }}
                  onPress={() => setWeekday(day)}
                  style={[styles.day, day === weekday && styles.daySelected]}
                >
                  <Text style={[styles.dayLabel, day === weekday && styles.dayLabelSelected]}>
                    {t(`schedules.weekdayShort.${day}`)}
                  </Text>
                </Pressable>
              ))}
            </View>

            <Pressable
              accessibilityRole="button"
              onPress={() => {
                const seed = new Date();
                seed.setHours(8, 0, 0, 0);
                setPickerSeed(seed);
                setPicking(true);
              }}
              style={styles.pickerRow}
            >
              <Text style={styles.pickerValue}>
                {time
                  ? `${String(time.getHours()).padStart(2, '0')}:${String(time.getMinutes()).padStart(2, '0')}`
                  : t('schedules.pickTime')}
              </Text>
            </Pressable>
            {picking ? (
              <DateTimePicker
                value={time ?? pickerSeed}
                mode="time"
                display={Platform.OS === 'ios' ? 'spinner' : 'default'}
                themeVariant="dark"
                onChange={(event, date) => {
                  if (Platform.OS !== 'ios') {
                    setPicking(false);
                  }
                  if (event.type === 'set' && date) {
                    setTime(date);
                  }
                }}
              />
            ) : null}
            {picking && Platform.OS === 'ios' ? (
              <Button
                label={t('common.done')}
                variant="secondary"
                onPress={() => setPicking(false)}
              />
            ) : null}

            {errorKey ? <Text style={styles.error}>{t(errorKey)}</Text> : null}

            {needsPro || !isPro ? (
              <Button label={t('paywall.open')} onPress={() => router.push('/(app)/paywall')} />
            ) : (
              <Button
                label={t('schedules.create')}
                onPress={onCreate}
                loading={busy}
                disabled={title.trim().length === 0 || !time}
              />
            )}
          </View>
        }
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  title: {
    color: colors.text,
    fontSize: type.title,
    fontWeight: '800',
    marginTop: space.sm,
    marginBottom: space.md,
  },
  list: {
    gap: space.sm,
    paddingBottom: space.xxl,
  },
  empty: {
    color: colors.muted,
    fontSize: type.body,
    textAlign: 'center',
    paddingVertical: space.lg,
  },
  row: {
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    padding: space.md,
  },
  rowPressed: {
    backgroundColor: colors.surfaceRaised,
  },
  rowText: {
    gap: 2,
  },
  rowTitle: {
    color: colors.text,
    fontSize: type.body,
    fontWeight: '700',
  },
  rowMeta: {
    color: colors.muted,
    fontSize: type.caption,
  },
  form: {
    gap: space.md,
    paddingTop: space.lg,
  },
  section: {
    color: colors.text,
    fontSize: type.body,
    fontWeight: '800',
  },
  hint: {
    color: colors.muted,
    fontSize: type.caption,
    lineHeight: 22,
  },
  days: {
    flexDirection: 'row',
    gap: space.xs,
  },
  day: {
    flex: 1,
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  daySelected: {
    borderColor: colors.accent,
    backgroundColor: colors.surfaceRaised,
  },
  dayLabel: {
    color: colors.muted,
    fontSize: type.caption,
    fontWeight: '700',
  },
  dayLabelSelected: {
    color: colors.text,
  },
  pickerRow: {
    minHeight: hitTarget,
    justifyContent: 'center',
    paddingHorizontal: space.md,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  pickerValue: {
    color: colors.text,
    fontSize: type.body,
  },
  error: {
    color: colors.danger,
    fontSize: type.caption,
  },
});
