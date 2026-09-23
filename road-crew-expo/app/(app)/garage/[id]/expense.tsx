import { useCallback, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { PhotoField } from '@/components/garage/PhotoField';
import { Button } from '@/components/ui/Button';
import { Screen } from '@/components/ui/Screen';
import { ScreenHeader } from '@/components/ui/ScreenHeader';
import { TextField } from '@/components/ui/TextField';
import { addBikeExpense, completeBikeReminder, getBike } from '@/lib/api';
import { parseAmount } from '@/lib/garage';
import { reminderLabel } from '@/lib/garage-ui';
import { rideErrorKey } from '@/lib/ride-errors';
import { requireToken } from '@/lib/session';
import { colors, fonts, space, type } from '@/theme/tokens';

/**
 * Two things that are really one: writing down what a service cost, and
 * saying it is done.
 *
 * Arriving with `reminderId` is the "done" tap from the bike screen — the
 * counter resets and the money, if there is any, lands in the expense book in
 * the same request. Arriving without one is a plain expense: a tow, a set of
 * gloves, a tyre bought outside any schedule.
 */
export default function ExpenseScreen() {
  const { t } = useTranslation();
  const { id, reminderId } = useLocalSearchParams<{ id: string; reminderId?: string }>();

  const [title, setTitle] = useState('');
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [photo, setPhoto] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [errorKey, setErrorKey] = useState<string | null>(null);

  useFocusEffect(
    useCallback(() => {
      if (!reminderId) {
        return;
      }
      // The reminder names the entry, so the rider does not retype "chain".
      void (async () => {
        try {
          const bike = await getBike(await requireToken(), id);
          const found = bike.reminders.find((r) => r.id === reminderId);
          if (found) {
            setTitle((current) => current || reminderLabel(t, found));
          }
        } catch (error) {
          setErrorKey(rideErrorKey(error));
        }
      })();
    }, [id, reminderId, t]),
  );

  const minor = amount.trim() === '' ? 0 : parseAmount(amount);
  const amountInvalid = minor == null;

  const onSave = () => {
    if (minor == null) {
      return;
    }
    setBusy(true);
    setErrorKey(null);
    void (async () => {
      try {
        const token = await requireToken();
        if (reminderId) {
          await completeBikeReminder(token, reminderId, {
            amount_minor: minor,
            photo_url: photo,
            note: note.trim(),
          });
        } else {
          await addBikeExpense(token, id, {
            title: title.trim(),
            amount_minor: minor,
            photo_url: photo,
            note: note.trim(),
          });
        }
        router.back();
      } catch (error) {
        setErrorKey(rideErrorKey(error));
      } finally {
        setBusy(false);
      }
    })();
  };

  const done = Boolean(reminderId);

  return (
    <Screen scroll>
      <ScreenHeader
        title={t(done ? 'garage.doneTitle' : 'garage.expenseTitle')}
        subtitle={done ? t('garage.doneBody') : undefined}
      />

      <View style={styles.form}>
        <TextField
          label={t('garage.expenseName')}
          value={title}
          onChangeText={setTitle}
          placeholder={t('garage.expenseNamePlaceholder')}
          autoCapitalize="sentences"
          // The "done" flow already knows what it is; the field is there so
          // the rider can say "yağ + filtre" instead.
          editable={!busy}
        />
        <TextField
          label={t('garage.amount')}
          value={amount}
          onChangeText={setAmount}
          placeholder={t('garage.amountPlaceholder')}
          keyboardType="decimal-pad"
          style={styles.figure}
        />
        {amountInvalid ? <Text style={styles.error}>{t('garage.amountInvalid')}</Text> : null}

        <TextField
          label={t('garage.note')}
          value={note}
          onChangeText={setNote}
          placeholder={t('garage.notePlaceholder')}
          autoCapitalize="sentences"
        />

        <PhotoField label={t('garage.invoice')} bikeId={id} value={photo} onChange={setPhoto} />

        {errorKey ? <Text style={styles.error}>{t(errorKey)}</Text> : null}

        <Button
          label={t(done ? 'garage.done' : 'common.save')}
          onPress={onSave}
          loading={busy}
          // A "done" with nothing spent is still a done; a plain expense needs
          // something to call it.
          disabled={amountInvalid || (!done && title.trim().length === 0)}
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
    fontSize: 20,
    letterSpacing: 1,
  },
  error: {
    color: colors.danger,
    fontFamily: fonts.sans,
    fontSize: type.caption,
  },
});
