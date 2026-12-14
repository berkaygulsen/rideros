import { useCallback, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import DateTimePicker from '@react-native-community/datetimepicker';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { Button } from '@/components/ui/Button';
import { Screen } from '@/components/ui/Screen';
import { Overline, ScreenHeader } from '@/components/ui/ScreenHeader';
import { TextField } from '@/components/ui/TextField';
import { cancelRide, getRide, updateRide, type RideDetail } from '@/lib/api';
import { rideErrorKey } from '@/lib/ride-errors';
import { requireToken } from '@/lib/session';
import { colors, fonts, hitTarget, radius, space, type } from '@/theme/tokens';

export default function EditRideScreen() {
  const { t, i18n } = useTranslation();
  const { id } = useLocalSearchParams<{ id: string }>();
  const [ride, setRide] = useState<RideDetail | null>(null);
  const [title, setTitle] = useState('');
  const [startsAt, setStartsAt] = useState<Date | null>(null);
  const [picking, setPicking] = useState<'date' | 'time' | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorKey, setErrorKey] = useState<string | null>(null);

  const locale = i18n.language === 'tr' ? 'tr-TR' : 'en-GB';

  const load = useCallback(async () => {
    try {
      const detail = await getRide(await requireToken(), id);
      setRide(detail);
      setTitle(detail.title);
      setStartsAt(detail.starts_at ? new Date(detail.starts_at) : null);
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

  const joined = ride?.members.filter((m) => m.status === 'joined').length ?? 0;

  const onSave = () => {
    setBusy(true);
    setErrorKey(null);
    void (async () => {
      try {
        await updateRide(await requireToken(), id, {
          title: title.trim(),
          starts_at: startsAt ? startsAt.toISOString() : null,
        });
        router.back();
      } catch (error) {
        setErrorKey(rideErrorKey(error));
      } finally {
        setBusy(false);
      }
    })();
  };

  const onCancelRide = () => {
    setBusy(true);
    void (async () => {
      try {
        await cancelRide(await requireToken(), id);
        router.replace('/(app)/(tabs)');
      } catch (error) {
        setErrorKey(rideErrorKey(error));
      } finally {
        setBusy(false);
        setConfirming(false);
      }
    })();
  };

  return (
    <Screen scroll>
      <ScreenHeader overline={t('editRide.ownerOnly')} title={t('editRide.title')} />

      <View style={styles.form}>
        <TextField
          label={t('createRide.name')}
          value={title}
          onChangeText={setTitle}
          placeholder={t('createRide.namePlaceholder')}
          autoCapitalize="sentences"
        />

        <View style={styles.row}>
          <Slot
            label={t('createRide.date')}
            value={
              startsAt
                ? startsAt.toLocaleDateString(locale, { day: '2-digit', month: 'short' })
                : '—'
            }
            onPress={() => setPicking('date')}
          />
          <Slot
            label={t('createRide.time')}
            value={
              startsAt
                ? startsAt.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })
                : '—'
            }
            onPress={() => setPicking('time')}
          />
        </View>

        {picking ? (
          <DateTimePicker
            value={startsAt ?? new Date()}
            mode={picking}
            display={Platform.OS === 'ios' ? 'spinner' : 'default'}
            themeVariant="dark"
            onChange={(event, date) => {
              if (Platform.OS !== 'ios') {
                setPicking(null);
              }
              if (event.type === 'set' && date) {
                setStartsAt(date);
              }
            }}
          />
        ) : null}
        {picking && Platform.OS === 'ios' ? (
          <Button label={t('common.done')} variant="secondary" onPress={() => setPicking(null)} />
        ) : null}

        <View style={styles.field}>
          <Overline>{t('createRide.capacity')}</Overline>
          <View style={styles.seats}>
            <Text style={styles.seatsValue}>
              {t('ride.seats', { n: joined, capacity: ride?.capacity ?? 0 })}
            </Text>
          </View>
          <Text style={styles.hint}>{t('editRide.capacityNote')}</Text>
        </View>

        {errorKey ? <Text style={styles.error}>{t(errorKey)}</Text> : null}

        <Button
          label={t('club.settings.save')}
          onPress={onSave}
          loading={busy}
          disabled={title.trim().length === 0}
        />

        <View style={styles.dangerGap} />
        <Pressable
          accessibilityRole="button"
          onPress={() => setConfirming(true)}
          style={({ pressed }) => [styles.danger, pressed && styles.dangerPressed]}
        >
          <Text style={styles.dangerLabel}>{t('ride.cancel')}</Text>
        </Pressable>
      </View>

      {confirming ? (
        <View style={styles.scrim}>
          <View style={styles.dialog}>
            <Text style={styles.dialogTitle}>{t('editRide.cancelTitle')}</Text>
            <Text style={styles.dialogBody}>{t('editRide.cancelBody', { n: joined })}</Text>
            <Button label={t('editRide.cancelConfirm')} onPress={onCancelRide} loading={busy} />
            <Button
              label={t('common.cancel')}
              variant="secondary"
              onPress={() => setConfirming(false)}
            />
          </View>
        </View>
      ) : null}
    </Screen>
  );
}

function Slot({ label, value, onPress }: { label: string; value: string; onPress: () => void }) {
  return (
    <View style={styles.slotWrap}>
      <Overline>{label}</Overline>
      <Pressable accessibilityRole="button" onPress={onPress} style={styles.slot}>
        <Text style={styles.slotValue}>{value}</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  form: {
    gap: space.md,
  },
  field: {
    gap: space.sm,
  },
  row: {
    flexDirection: 'row',
    gap: space.sm,
  },
  slotWrap: {
    flex: 1,
    gap: space.sm,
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
  seats: {
    minHeight: hitTarget,
    justifyContent: 'center',
    paddingHorizontal: space.md,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  seatsValue: {
    color: colors.text,
    fontFamily: fonts.monoMedium,
    fontSize: 18,
  },
  hint: {
    color: colors.muted,
    fontFamily: fonts.sans,
    fontSize: 12,
    lineHeight: 18,
  },
  dangerGap: {
    height: space.md,
  },
  danger: {
    minHeight: 56,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.danger,
  },
  dangerPressed: {
    backgroundColor: 'rgba(255,59,48,0.12)',
  },
  dangerLabel: {
    color: colors.danger,
    fontFamily: fonts.sansBold,
    fontSize: 16,
  },
  scrim: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(11,13,16,0.8)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: space.lg,
  },
  dialog: {
    width: '100%',
    padding: space.lg,
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.danger,
    gap: space.md,
  },
  dialogTitle: {
    color: colors.text,
    fontFamily: fonts.sansBold,
    fontSize: type.title,
  },
  dialogBody: {
    color: colors.muted,
    fontFamily: fonts.sans,
    fontSize: type.caption,
    lineHeight: 20,
  },
  error: {
    color: colors.danger,
    fontFamily: fonts.sans,
    fontSize: type.caption,
  },
});
