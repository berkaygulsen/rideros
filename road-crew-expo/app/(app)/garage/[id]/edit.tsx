import { useCallback, useState } from 'react';
import { Alert, StyleSheet, Text, View } from 'react-native';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { PhotoField } from '@/components/garage/PhotoField';
import { Button } from '@/components/ui/Button';
import { Screen } from '@/components/ui/Screen';
import { ScreenHeader } from '@/components/ui/ScreenHeader';
import { TextField } from '@/components/ui/TextField';
import { deleteBike, getBike, updateBike, type BikeDetail } from '@/lib/api';
import { formatKm, parseKm } from '@/lib/garage';
import { rideErrorKey } from '@/lib/ride-errors';
import { requireToken } from '@/lib/session';
import { colors, fonts, space, type } from '@/theme/tokens';

export default function EditBikeScreen() {
  const { t } = useTranslation();
  const { id } = useLocalSearchParams<{ id: string }>();

  const [bike, setBike] = useState<BikeDetail | null>(null);
  const [name, setName] = useState('');
  const [make, setMake] = useState('');
  const [model, setModel] = useState('');
  const [year, setYear] = useState('');
  const [plate, setPlate] = useState('');
  const [odometer, setOdometer] = useState('');
  const [idle, setIdle] = useState('');
  const [photo, setPhoto] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [errorKey, setErrorKey] = useState<string | null>(null);

  useFocusEffect(
    useCallback(() => {
      let fresh = true;
      void (async () => {
        try {
          const loaded = await getBike(await requireToken(), id);
          // Only on the first load: coming back from the photo picker must
          // not wipe what the rider has half-typed.
          if (!fresh) {
            return;
          }
          setBike(loaded);
          setName(loaded.name);
          setMake(loaded.make);
          setModel(loaded.model);
          setYear(loaded.year ? String(loaded.year) : '');
          setPlate(loaded.plate ?? '');
          setOdometer(formatKm(loaded.odometer_km));
          setIdle(String(loaded.idle_days));
          setPhoto(loaded.photo_url);
        } catch (error) {
          setErrorKey(rideErrorKey(error));
        }
      })();
      return () => {
        fresh = false;
      };
    }, [id]),
  );

  const onSave = () => {
    setBusy(true);
    setErrorKey(null);
    void (async () => {
      try {
        await updateBike(await requireToken(), id, {
          name: name.trim(),
          make: make.trim(),
          model: model.trim(),
          year: /^\d{4}$/.test(year.trim()) ? Number(year.trim()) : null,
          plate: plate.trim() || null,
          photo_url: photo,
          odometer_km: parseKm(odometer) ?? bike?.odometer_km ?? 0,
          idle_days: Number(idle) || 20,
        });
        router.back();
      } catch (error) {
        setErrorKey(rideErrorKey(error));
      } finally {
        setBusy(false);
      }
    })();
  };

  const onDelete = () => {
    Alert.alert(t('garage.delete'), t('garage.confirmDelete'), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('garage.delete'),
        style: 'destructive',
        onPress: () => {
          void (async () => {
            try {
              await deleteBike(await requireToken(), id);
              router.replace('/(app)/garage');
            } catch (error) {
              setErrorKey(rideErrorKey(error));
            }
          })();
        },
      },
    ]);
  };

  return (
    <Screen scroll>
      <ScreenHeader title={t('garage.editTitle')} />

      <View style={styles.form}>
        <TextField
          label={t('garage.name')}
          value={name}
          onChangeText={setName}
          autoCapitalize="sentences"
        />
        <TextField
          label={t('garage.make')}
          value={make}
          onChangeText={setMake}
          autoCapitalize="words"
        />
        <TextField
          label={t('garage.model')}
          value={model}
          onChangeText={setModel}
          autoCapitalize="characters"
        />
        <TextField
          label={t('garage.year')}
          value={year}
          onChangeText={setYear}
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
          keyboardType="number-pad"
          style={styles.figure}
        />
        <Text style={styles.hint}>{t('garage.odometerHint')}</Text>

        <TextField
          label={t('garage.idleDays')}
          value={idle}
          onChangeText={setIdle}
          keyboardType="number-pad"
          style={styles.figure}
        />
        <Text style={styles.hint}>{t('garage.idleDaysHint')}</Text>

        <PhotoField label={t('garage.photo')} bikeId={id} value={photo} onChange={setPhoto} />

        {errorKey ? <Text style={styles.error}>{t(errorKey)}</Text> : null}

        <Button
          label={t('common.save')}
          onPress={onSave}
          loading={busy}
          disabled={name.trim().length === 0}
        />
        <Button label={t('garage.delete')} variant="ghost" onPress={onDelete} />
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
