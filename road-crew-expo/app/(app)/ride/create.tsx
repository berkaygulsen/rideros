import { useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import DateTimePicker from '@react-native-community/datetimepicker';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { Button } from '@/components/ui/Button';
import { Screen } from '@/components/ui/Screen';
import { TextField } from '@/components/ui/TextField';
import { createRide, type RideVisibility } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { rideErrorKey } from '@/lib/ride-errors';
import { requireToken } from '@/lib/session';
import { colors, hitTarget, radius, space, type } from '@/theme/tokens';

const HOUR_MS = 60 * 60 * 1000;
const EPOCH = new Date(0);

export default function CreateRideScreen() {
  const { t, i18n } = useTranslation();
  const [title, setTitle] = useState('');
  const [visibility, setVisibility] = useState<RideVisibility>('private');
  const [startsAt, setStartsAt] = useState<Date | null>(null);
  const [picking, setPicking] = useState(false);
  // Seeded when the picker opens so render stays free of Date.now().
  const [pickerSeed, setPickerSeed] = useState(EPOCH);
  const [busy, setBusy] = useState(false);
  const [errorKey, setErrorKey] = useState<string | null>(null);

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
      <Button label={t('common.back')} variant="ghost" onPress={() => router.back()} />
      <Text style={styles.title}>{t('createRide.title')}</Text>

      <View style={styles.form}>
        <TextField
          label={t('createRide.name')}
          value={title}
          onChangeText={setTitle}
          placeholder={t('createRide.namePlaceholder')}
          autoCapitalize="sentences"
        />

        <View style={styles.field}>
          <Text style={styles.label}>{t('createRide.visibility')}</Text>
          <View style={styles.choices}>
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

        <View style={styles.field}>
          <Text style={styles.label}>{t('createRide.startsAt')}</Text>
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              setPickerSeed(new Date(Date.now() + HOUR_MS));
              setPicking(true);
            }}
            style={styles.pickerRow}
          >
            <Text style={styles.pickerValue}>
              {startsAt ? formatDateTime(startsAt.toISOString(), i18n.language) : t('createRide.noTime')}
            </Text>
          </Pressable>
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
              mode="datetime"
              display={Platform.OS === 'ios' ? 'spinner' : 'default'}
              themeVariant="dark"
              onChange={(event, date) => {
                // Android fires once and dismisses itself; iOS keeps spinning.
                if (Platform.OS !== 'ios') {
                  setPicking(false);
                }
                if (event.type === 'set' && date) {
                  setStartsAt(date);
                }
              }}
            />
          ) : null}
          {picking && Platform.OS === 'ios' ? (
            <Button label={t('common.done')} variant="secondary" onPress={() => setPicking(false)} />
          ) : null}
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
  title: {
    color: colors.text,
    fontSize: type.title,
    fontWeight: '800',
    marginTop: space.sm,
    marginBottom: space.lg,
  },
  form: {
    gap: space.lg,
  },
  field: {
    gap: space.sm,
  },
  label: {
    color: colors.text,
    fontSize: type.body,
    fontWeight: '600',
  },
  choices: {
    flexDirection: 'row',
    gap: space.sm,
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
    fontSize: type.body,
    fontWeight: '700',
  },
  choiceLabelSelected: {
    color: colors.text,
  },
  choiceHint: {
    color: colors.muted,
    fontSize: type.caption,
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
