import { useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import DateTimePicker from '@react-native-community/datetimepicker';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { Button } from '@/components/ui/Button';
import { Screen } from '@/components/ui/Screen';
import { Overline, ScreenHeader } from '@/components/ui/ScreenHeader';
import { TextField } from '@/components/ui/TextField';
import { createRide, type RideVisibility } from '@/lib/api';
import { rideErrorKey } from '@/lib/ride-errors';
import { requireToken } from '@/lib/session';
import { useAuthStore } from '@/store/auth';
import { colors, fonts, hitTarget, radius, space, type } from '@/theme/tokens';

const HOUR_MS = 60 * 60 * 1000;
const EPOCH = new Date(0);

/** What the two plans allow, mirroring the server. */
const SEATS = { free: 6, pro: 20 } as const;

export default function CreateRideScreen() {
  const { t, i18n } = useTranslation();
  const isPro = useAuthStore((state) => state.profile?.plan === 'pro');
  const [title, setTitle] = useState('');
  const [visibility, setVisibility] = useState<RideVisibility>('private');
  const [startsAt, setStartsAt] = useState<Date | null>(null);
  const [picking, setPicking] = useState<'date' | 'time' | null>(null);
  // Seeded when the picker opens so render stays free of Date.now().
  const [pickerSeed, setPickerSeed] = useState(EPOCH);
  const [busy, setBusy] = useState(false);
  const [errorKey, setErrorKey] = useState<string | null>(null);

  const locale = i18n.language === 'tr' ? 'tr-TR' : 'en-GB';

  const openPicker = (mode: 'date' | 'time') => {
    setPickerSeed(new Date(Date.now() + HOUR_MS));
    setPicking(mode);
  };

  const onCreate = () => {
    setErrorKey(null);
    setBusy(true);
    void (async () => {
      try {
        const ride = await createRide(await requireToken(), {
          title: title.trim(),
          visibility,
          starts_at: startsAt ? startsAt.toISOString() : null,
        });
        router.replace(`/(app)/ride/${ride.id}`);
      } catch (error) {
        setErrorKey(rideErrorKey(error));
      } finally {
        setBusy(false);
      }
    })();
  };

  return (
    <Screen scroll>
      <ScreenHeader title={t('createRide.title')} subtitle={t('createRide.subtitle')} />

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
            onPress={() => openPicker('date')}
          />
          <Slot
            label={t('createRide.time')}
            value={
              startsAt
                ? startsAt.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })
                : '—'
            }
            onPress={() => openPicker('time')}
          />
        </View>

        {startsAt ? (
          <Button
            label={t('createRide.clearTime')}
            variant="ghost"
            onPress={() => setStartsAt(null)}
          />
        ) : null}

        {picking ? (
          <DateTimePicker
            value={startsAt ?? pickerSeed}
            mode={picking}
            display={Platform.OS === 'ios' ? 'spinner' : 'default'}
            themeVariant="dark"
            onChange={(event, date) => {
              // Android fires once and dismisses itself; iOS keeps spinning.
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
          <Pressable
            accessibilityRole={isPro ? 'text' : 'button'}
            disabled={isPro}
            onPress={() => router.push('/(app)/paywall')}
            style={styles.seats}
          >
            <Text style={styles.seatsValue}>
              {t('createRide.seats', { n: isPro ? SEATS.pro : SEATS.free })}
            </Text>
            {!isPro ? <Text style={styles.seatsHint}>{t('createRide.seatsUpsell')}</Text> : null}
          </Pressable>
        </View>

        <View style={styles.field}>
          <Overline>{t('createRide.visibility')}</Overline>
          <View style={styles.row}>
            <Choice
              label={t('createRide.private')}
              hint={t('createRide.privateHint')}
              selected={visibility === 'private'}
              onPress={() => setVisibility('private')}
            />
            <Choice
              label={t('createRide.public')}
              hint={t('createRide.publicHint')}
              selected={visibility === 'public'}
              onPress={() => setVisibility('public')}
            />
          </View>
        </View>

        {errorKey ? <Text style={styles.error}>{t(errorKey)}</Text> : null}

        <Button
          label={t('createRide.submit')}
          onPress={onCreate}
          loading={busy}
          disabled={title.trim().length === 0}
        />
      </View>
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

function Choice({
  label,
  hint,
  selected,
  onPress,
}: {
  label: string;
  hint: string;
  selected: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      onPress={onPress}
      style={[styles.choice, selected && styles.choiceSelected]}
    >
      <Text style={[styles.choiceLabel, selected && styles.choiceLabelSelected]}>{label}</Text>
      <Text style={styles.choiceHint}>{hint}</Text>
    </Pressable>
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
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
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
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    gap: 2,
  },
  seatsValue: {
    color: colors.text,
    fontFamily: fonts.monoMedium,
    fontSize: 18,
  },
  seatsHint: {
    color: colors.accent,
    fontFamily: fonts.sans,
    fontSize: type.caption,
  },
  choice: {
    flex: 1,
    minHeight: hitTarget,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    padding: space.md,
    gap: space.xs,
  },
  choiceSelected: {
    borderColor: colors.accent,
    backgroundColor: colors.surfaceRaised,
  },
  choiceLabel: {
    color: colors.muted,
    fontFamily: fonts.sansBold,
    fontSize: 16,
  },
  choiceLabelSelected: {
    color: colors.text,
  },
  choiceHint: {
    color: colors.muted,
    fontFamily: fonts.sans,
    fontSize: type.caption,
  },
  error: {
    color: colors.danger,
    fontFamily: fonts.sans,
    fontSize: type.caption,
  },
});
