import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { Button } from '@/components/ui/Button';
import { Screen } from '@/components/ui/Screen';
import { ScreenHeader } from '@/components/ui/ScreenHeader';
import { TextField } from '@/components/ui/TextField';
import { createBike } from '@/lib/api';
import { parseKm } from '@/lib/garage';
import { rideErrorKey } from '@/lib/ride-errors';
import { requireToken } from '@/lib/session';
import { colors, fonts, radius, space, type } from '@/theme/tokens';

export default function NewBikeScreen() {
  const { t } = useTranslation();
  const [name, setName] = useState('');
  const [make, setMake] = useState('');
  const [model, setModel] = useState('');
  const [year, setYear] = useState('');
  const [plate, setPlate] = useState('');
  const [odometer, setOdometer] = useState('');
  const [busy, setBusy] = useState(false);
  const [errorKey, setErrorKey] = useState<string | null>(null);

  const onSave = () => {
    setBusy(true);
    setErrorKey(null);
    void (async () => {
      try {
        const bike = await createBike(await requireToken(), {
          name: name.trim(),
          make: make.trim(),
          model: model.trim(),
          // A year nobody remembers and a plate that has not arrived are both
          // ordinary; neither of them may block adding the bike.
          year: /^\d{4}$/.test(year.trim()) ? Number(year.trim()) : null,
          plate: plate.trim() || null,
          odometer_km: parseKm(odometer) ?? 0,
        });
        router.replace(`/(app)/garage/${bike.id}`);
      } catch (error) {
        setErrorKey(rideErrorKey(error));
      } finally {
        setBusy(false);
      }
    })();
  };

  return (
    <Screen scroll>
      <ScreenHeader title={t('garage.newTitle')} />

      <View style={styles.form}>
        <TextField
          label={t('garage.name')}
          value={name}
          onChangeText={setName}
          placeholder={t('garage.namePlaceholder')}
          autoCapitalize="sentences"
        />
        <TextField
          label={t('garage.make')}
          value={make}
          onChangeText={setMake}
          placeholder={t('garage.makePlaceholder')}
          autoCapitalize="words"
        />
        <TextField
          label={t('garage.model')}
          value={model}
          onChangeText={setModel}
          placeholder={t('garage.modelPlaceholder')}
          autoCapitalize="characters"
        />
        <TextField
          label={t('garage.year')}
          value={year}
          onChangeText={setYear}
          placeholder={t('garage.yearPlaceholder')}
          keyboardType="number-pad"
          style={styles.figure}
        />
        <TextField
          label={t('garage.plate')}
          value={plate}
          onChangeText={setPlate}
          placeholder={t('garage.platePlaceholder')}
          autoCapitalize="characters"
          style={styles.figure}
        />
        <TextField
          label={`${t('garage.odometer')} (${t('garage.km')})`}
          value={odometer}
          onChangeText={setOdometer}
          placeholder="18400"
          keyboardType="number-pad"
          style={styles.figure}
        />

        <View style={styles.note}>
          <View style={styles.noteMark} />
          <Text style={styles.noteText}>{t('garage.newBody')}</Text>
        </View>

        {errorKey ? <Text style={styles.error}>{t(errorKey)}</Text> : null}

        <Button
          label={t('common.save')}
          onPress={onSave}
          loading={busy}
          disabled={name.trim().length === 0}
        />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  form: {
    gap: space.md,
  },
  figure: {
    fontFamily: fonts.monoMedium,
    letterSpacing: 1,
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
