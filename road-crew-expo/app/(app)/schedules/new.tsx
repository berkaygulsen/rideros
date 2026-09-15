import { useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import DateTimePicker from '@react-native-community/datetimepicker';
import * as Localization from 'expo-localization';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { Button } from '@/components/ui/Button';
import { Screen } from '@/components/ui/Screen';
import { Overline, ScreenHeader } from '@/components/ui/ScreenHeader';
import { TextField } from '@/components/ui/TextField';
import { createSchedule } from '@/lib/api';
import { isProError, rideErrorKey } from '@/lib/ride-errors';
import { requireToken } from '@/lib/session';
import { colors, fonts, hitTarget, radius, space, type } from '@/theme/tokens';

/** Monday first, which is how a week reads here; 0 is Sunday on the wire. */
const WEEK = [1, 2, 3, 4, 5, 6, 0];

const EPOCH = new Date(0);

export default function NewScheduleScreen() {
  const { t } = useTranslation();
  const [title, setTitle] = useState('');
  const [weekday, setWeekday] = useState(6); // Saturday
  const [time, setTime] = useState<Date | null>(null);
  const [picking, setPicking] = useState(false);
  const [pickerSeed, setPickerSeed] = useState(EPOCH);
  const [busy, setBusy] = useState(false);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [needsPro, setNeedsPro] = useState(false);

  const clock = time
    ? `${String(time.getHours()).padStart(2, '0')}:${String(time.getMinutes()).padStart(2, '0')}`
    : null;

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
        router.back();
      } catch (error) {
        setNeedsPro(isProError(error));
        setErrorKey(rideErrorKey(error));
      } finally {
        setBusy(false);
      }
    })();
  };

  return (
    <Screen scroll>
      <ScreenHeader title={t('schedules.newTitle')} />

      <View style={styles.form}>
        <TextField
          label={t('createRide.name')}
          value={title}
          onChangeText={setTitle}
          placeholder={t('createRide.namePlaceholder')}
          autoCapitalize="sentences"
        />

        <View style={styles.field}>
          <Overline>{t('schedules.day')}</Overline>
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
        </View>

        <View style={styles.field}>
          <Overline>{t('createRide.time')}</Overline>
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              const seed = new Date();
              seed.setHours(8, 0, 0, 0);
              setPickerSeed(seed);
              setPicking(true);
            }}
            style={styles.slot}
          >
            <Text style={styles.slotValue}>{clock ?? '—'}</Text>
          </Pressable>
        </View>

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
          <Button label={t('common.done')} variant="secondary" onPress={() => setPicking(false)} />
        ) : null}

        <View style={styles.note}>
          <View style={styles.noteMark} />
          <Text style={styles.noteText}>
            {clock
              ? t('schedules.summary', {
                  day: t(`schedules.weekdayLong.${weekday}`),
                  time: clock,
                })
              : t('schedules.newBody')}
          </Text>
        </View>

        {errorKey ? <Text style={styles.error}>{t(errorKey)}</Text> : null}

        {needsPro ? (
          <Button label={t('paywall.open')} onPress={() => router.push('/(app)/paywall')} />
        ) : (
          <Button
            label={t('common.save')}
            onPress={onCreate}
            loading={busy}
            disabled={title.trim().length === 0 || !time}
          />
        )}
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  form: {
    gap: space.md,
  },
  field: {
    gap: space.sm,
  },
  days: {
    flexDirection: 'row',
    gap: 4,
  },
  day: {
    flex: 1,
    minWidth: 0,
    minHeight: hitTarget,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.sm,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  daySelected: {
    borderColor: colors.accent,
    backgroundColor: colors.surfaceRaised,
  },
  dayLabel: {
    color: colors.muted,
    fontFamily: fonts.monoMedium,
    fontSize: 13,
  },
  dayLabelSelected: {
    color: colors.text,
  },
  slot: {
    minHeight: hitTarget,
    justifyContent: 'center',
    paddingHorizontal: space.md,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  slotValue: {
    color: colors.text,
    fontFamily: fonts.monoMedium,
    fontSize: 16,
  },
  note: {
    flexDirection: 'row',
    gap: space.md,
    padding: space.md,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceRaised,
    borderWidth: 1,
    borderColor: colors.border,
  },
  noteMark: {
    width: 8,
    height: 8,
    borderRadius: 2,
    backgroundColor: colors.accent,
    marginTop: 5,
  },
  noteText: {
    flex: 1,
    color: colors.muted,
    fontFamily: fonts.sans,
    fontSize: 13,
    lineHeight: 19,
  },
  error: {
    color: colors.danger,
    fontFamily: fonts.sans,
    fontSize: type.caption,
  },
});
