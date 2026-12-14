import { useCallback, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import DateTimePicker from '@react-native-community/datetimepicker';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { Button } from '@/components/ui/Button';
import { Screen } from '@/components/ui/Screen';
import { Overline, ScreenHeader } from '@/components/ui/ScreenHeader';
import { TextField } from '@/components/ui/TextField';
import {
  addBikeReminder,
  deleteBikeReminder,
  getBike,
  updateBikeReminder,
} from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import {
  DOCUMENT_KINDS,
  parseKm,
  SERVICE_KINDS,
  SUGGESTED,
  type ReminderKind,
} from '@/lib/garage';
import { rideErrorKey } from '@/lib/ride-errors';
import { requireToken } from '@/lib/session';
import { colors, fonts, hitTarget, radius, space, type } from '@/theme/tokens';

const ALL_KINDS: ReminderKind[] = [...SERVICE_KINDS, ...DOCUMENT_KINDS, 'custom'];

/**
 * One screen for adding a reminder and for changing one, because they are the
 * same form: what it is, every how far, and by when. Both axes are offered on
 * every kind — a rider who wants their oil on a date as well as a distance
 * should not have to fight the app about it.
 */
export default function ReminderScreen() {
  const { t, i18n } = useTranslation();
  const { id, reminderId } = useLocalSearchParams<{ id: string; reminderId?: string }>();
  const editing = Boolean(reminderId);

  const [kind, setKind] = useState<ReminderKind>('chain');
  const [label, setLabel] = useState('');
  const [intervalKm, setIntervalKm] = useState('');
  const [intervalDays, setIntervalDays] = useState('');
  const [due, setDue] = useState<Date | null>(null);
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorKey, setErrorKey] = useState<string | null>(null);

  useFocusEffect(
    useCallback(() => {
      if (!reminderId) {
        return;
      }
      void (async () => {
        try {
          const bike = await getBike(await requireToken(), id);
          const found = bike.reminders.find((r) => r.id === reminderId);
          if (!found) {
            setErrorKey('garage.errors.reminderNotFound');
            return;
          }
          setKind(found.kind as ReminderKind);
          setLabel(found.label);
          setIntervalKm(found.interval_km != null ? String(found.interval_km) : '');
          setIntervalDays(found.interval_days != null ? String(found.interval_days) : '');
          setDue(found.due_at ? new Date(found.due_at) : null);
        } catch (error) {
          setErrorKey(rideErrorKey(error));
        }
      })();
    }, [id, reminderId]),
  );

  /** Picking a kind fills in what most riders use, still editable. */
  const chooseKind = (next: ReminderKind) => {
    setKind(next);
    if (editing) {
      return;
    }
    const suggested = SUGGESTED[next];
    setIntervalKm(suggested?.km ? String(suggested.km) : '');
    setIntervalDays(suggested?.days ? String(suggested.days) : '');
  };

  const km = parseKm(intervalKm);
  const days = /^\d+$/.test(intervalDays.trim()) ? Number(intervalDays.trim()) : null;
  // The server refuses a reminder with neither axis; so does the button.
  const valid = km != null || due != null;

  const onSave = () => {
    setBusy(true);
    setErrorKey(null);
    void (async () => {
      try {
        const token = await requireToken();
        const body = {
          label: label.trim(),
          interval_km: km,
          due_at: due ? due.toISOString() : null,
          interval_days: days,
        };
        if (reminderId) {
          await updateBikeReminder(token, reminderId, body);
        } else {
          await addBikeReminder(token, id, { kind, ...body });
        }
        router.back();
      } catch (error) {
        setErrorKey(rideErrorKey(error));
      } finally {
        setBusy(false);
      }
    })();
  };

  const onDelete = () => {
    if (!reminderId) {
      return;
    }
    void (async () => {
      try {
        await deleteBikeReminder(await requireToken(), reminderId);
        router.back();
      } catch (error) {
        setErrorKey(rideErrorKey(error));
      }
    })();
  };

  return (
    <Screen scroll>
      <ScreenHeader title={t('garage.reminderTitle')} subtitle={t('garage.reminderBody')} />

      <View style={styles.form}>
        {!editing ? (
          <View style={styles.field}>
            <Overline>{t('garage.reminderTitle')}</Overline>
            <View style={styles.kinds}>
              {ALL_KINDS.map((option) => (
                <Pressable
                  key={option}
                  accessibilityRole="button"
                  accessibilityState={{ selected: option === kind }}
                  onPress={() => chooseKind(option)}
                  style={[styles.kind, option === kind && styles.kindSelected]}
                >
                  <Text style={[styles.kindLabel, option === kind && styles.kindLabelSelected]}>
                    {t(`garage.kind.${option}`)}
                  </Text>
                </Pressable>
              ))}
            </View>
          </View>
        ) : null}

        {kind === 'custom' ? (
          <TextField
            label={t('garage.label')}
            value={label}
            onChangeText={setLabel}
            placeholder={t('garage.labelPlaceholder')}
            autoCapitalize="sentences"
          />
        ) : null}

        <TextField
          label={`${t('garage.intervalKm')} (${t('garage.km')})`}
          value={intervalKm}
          onChangeText={setIntervalKm}
          placeholder="5000"
          keyboardType="number-pad"
          style={styles.figure}
        />

        <View style={styles.field}>
          <Overline>{t('garage.dueDate')}</Overline>
          <Pressable
            accessibilityRole="button"
            onPress={() => setPicking(true)}
            style={styles.slot}
          >
            <Text style={styles.slotValue}>
              {due ? formatDateTime(due.toISOString(), i18n.language) : t('garage.pickDate')}
            </Text>
          </Pressable>
        </View>

        {picking ? (
          <DateTimePicker
            value={due ?? new Date()}
            mode="date"
            display={Platform.OS === 'ios' ? 'spinner' : 'default'}
            themeVariant="dark"
            onChange={(event, date) => {
              if (Platform.OS !== 'ios') {
                setPicking(false);
              }
              if (event.type === 'set' && date) {
                setDue(date);
              }
            }}
          />
        ) : null}
        {picking && Platform.OS === 'ios' ? (
          <Button label={t('common.done')} variant="secondary" onPress={() => setPicking(false)} />
        ) : null}

        <TextField
          label={t('garage.intervalDays')}
          value={intervalDays}
          onChangeText={setIntervalDays}
          placeholder="365"
          keyboardType="number-pad"
          style={styles.figure}
        />
        <Text style={styles.hint}>{t('garage.intervalDaysHint')}</Text>

        {errorKey ? <Text style={styles.error}>{t(errorKey)}</Text> : null}
        {!valid ? <Text style={styles.hint}>{t('garage.errors.reminderAxis')}</Text> : null}

        <Button label={t('common.save')} onPress={onSave} loading={busy} disabled={!valid} />
        {editing ? (
          <Button label={t('garage.deleteReminder')} variant="ghost" onPress={onDelete} />
        ) : null}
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
  kinds: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: space.sm,
  },
  kind: {
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: space.md,
    borderRadius: radius.sm,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  kindSelected: {
    borderColor: colors.accent,
    backgroundColor: colors.surfaceRaised,
  },
  kindLabel: {
    color: colors.muted,
    fontFamily: fonts.sans,
    fontSize: 14,
  },
  kindLabelSelected: {
    color: colors.text,
  },
  figure: {
    fontFamily: fonts.monoMedium,
    letterSpacing: 1,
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
  hint: {
    color: colors.muted,
    fontFamily: fonts.sans,
    fontSize: 13,
    lineHeight: 19,
    marginTop: -space.sm,
  },
  error: {
    color: colors.danger,
    fontFamily: fonts.sans,
    fontSize: type.caption,
  },
});
