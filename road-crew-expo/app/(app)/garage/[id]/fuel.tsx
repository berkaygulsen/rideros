import { useCallback, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { Button } from '@/components/ui/Button';
import { Screen } from '@/components/ui/Screen';
import { ScreenHeader } from '@/components/ui/ScreenHeader';
import { TextField } from '@/components/ui/TextField';
import { getBike, setBikeFuel, type BikeDetail } from '@/lib/api';
import { fullRangeKm, rangeKm } from '@/lib/fuel';
import { formatKm } from '@/lib/garage';
import { rideErrorKey } from '@/lib/ride-errors';
import { requireToken } from '@/lib/session';
import { colors, fonts, space, type } from '@/theme/tokens';

/**
 * The three figures a range estimate is built from, and the one button that
 * matters at a petrol station.
 *
 * No motorcycle tells a phone how much petrol is in it, so the tank size and
 * the consumption are typed once — off the handbook, or off the trip meter
 * after a couple of fills — and "I filled up" takes today's odometer as the
 * mark to count the next tank from. That button is deliberately the biggest
 * thing on the screen: it is the only part a rider touches again, and they
 * touch it in gloves, at a pump, in the rain.
 */
export default function FuelScreen() {
  const { t } = useTranslation();
  const { id } = useLocalSearchParams<{ id: string }>();

  const [bike, setBike] = useState<BikeDetail | null>(null);
  const [tank, setTank] = useState('');
  const [consumption, setConsumption] = useState('');
  const [busy, setBusy] = useState(false);
  const [errorKey, setErrorKey] = useState<string | null>(null);

  useFocusEffect(
    useCallback(() => {
      void (async () => {
        try {
          const detail = await getBike(await requireToken(), id);
          setBike(detail);
          setTank(detail.tank_l == null ? '' : String(detail.tank_l));
          setConsumption(
            detail.consumption_l_100km == null ? '' : String(detail.consumption_l_100km),
          );
        } catch (error) {
          setErrorKey(rideErrorKey(error));
        }
      })();
    }, [id]),
  );

  const run = (body: Parameters<typeof setBikeFuel>[2]) => {
    setBusy(true);
    setErrorKey(null);
    void (async () => {
      try {
        const updated = await setBikeFuel(await requireToken(), id, body);
        setBike(updated);
      } catch (error) {
        setErrorKey(rideErrorKey(error));
      } finally {
        setBusy(false);
      }
    })();
  };

  const tankL = parseDecimal(tank);
  const consumptionL = parseDecimal(consumption);
  // An empty field is "I do not know", which is a valid answer here and
  // clears the stored figure. A field with rubbish in it is not.
  const tankInvalid = tank.trim() !== '' && (tankL == null || tankL <= 0 || tankL > 100);
  const consumptionInvalid =
    consumption.trim() !== '' && (consumptionL == null || consumptionL <= 0 || consumptionL > 50);

  const left = bike
    ? rangeKm({
        tank_l: bike.tank_l,
        consumption_l_100km: bike.consumption_l_100km,
        filled_at_km: bike.filled_at_km,
        odometer_km: bike.odometer_km,
      })
    : null;
  const full = bike
    ? fullRangeKm({
        tank_l: bike.tank_l,
        consumption_l_100km: bike.consumption_l_100km,
        filled_at_km: bike.filled_at_km,
        odometer_km: bike.odometer_km,
      })
    : null;

  return (
    <Screen scroll>
      <ScreenHeader title={t('fuel.title')} subtitle={t('fuel.body')} />

      <View style={styles.form}>
        {left != null ? (
          <View style={styles.readout}>
            <Text style={styles.figure}>{formatKm(left)} km</Text>
            <Text style={styles.caption}>
              {t('fuel.ofFull', { km: formatKm(full ?? 0) })}
              {bike?.filled_at_km != null
                ? ` · ${t('fuel.filledAt', { km: formatKm(bike.filled_at_km) })}`
                : ''}
            </Text>
          </View>
        ) : (
          <Text style={styles.caption}>{t('fuel.noEstimate')}</Text>
        )}

        <Button
          label={t('fuel.filledUp')}
          onPress={() => run({ filled: true })}
          loading={busy}
          disabled={bike?.tank_l == null || bike?.consumption_l_100km == null}
        />

        <TextField
          label={t('fuel.tank')}
          value={tank}
          onChangeText={setTank}
          placeholder="14"
          keyboardType="decimal-pad"
          style={styles.input}
        />
        <TextField
          label={t('fuel.consumption')}
          value={consumption}
          onChangeText={setConsumption}
          placeholder="4.2"
          keyboardType="decimal-pad"
          style={styles.input}
        />
        {tankInvalid || consumptionInvalid ? (
          <Text style={styles.error}>{t('fuel.invalid')}</Text>
        ) : null}
        {errorKey ? <Text style={styles.error}>{t(errorKey)}</Text> : null}

        <Button
          label={t('common.save')}
          variant="secondary"
          loading={busy}
          disabled={tankInvalid || consumptionInvalid}
          onPress={() =>
            run({
              tank_l: tank.trim() === '' ? null : tankL,
              consumption_l_100km: consumption.trim() === '' ? null : consumptionL,
            })
          }
        />
        <Button label={t('common.back')} variant="ghost" onPress={() => router.back()} />

        <Text style={styles.caption}>{t('fuel.reserveNote')}</Text>
      </View>
    </Screen>
  );
}

/**
 * Both separators, because both keyboards produce both and a rider typing
 * "4,2" means four point two litres, not forty-two.
 */
function parseDecimal(input: string): number | null {
  const cleaned = input.replace(/\s/g, '').replace(',', '.');
  if (cleaned === '' || !/^\d+(\.\d{1,2})?$/.test(cleaned)) {
    return null;
  }
  return Number(cleaned);
}

const styles = StyleSheet.create({
  form: {
    gap: space.md,
  },
  readout: {
    gap: space.xs,
    alignItems: 'center',
    paddingVertical: space.md,
  },
  figure: {
    color: colors.text,
    fontFamily: fonts.monoMedium,
    fontSize: 40,
    letterSpacing: 1,
  },
  input: {
    fontFamily: fonts.monoMedium,
    fontSize: 20,
    letterSpacing: 1,
  },
  caption: {
    color: colors.muted,
    fontFamily: fonts.sans,
    fontSize: type.caption,
    lineHeight: 20,
    textAlign: 'center',
  },
  error: {
    color: colors.danger,
    fontFamily: fonts.sans,
    fontSize: type.caption,
  },
});
