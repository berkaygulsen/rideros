import { useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { Screen } from '@/components/ui/Screen';
import { Overline, ScreenHeader } from '@/components/ui/ScreenHeader';
import { useAuthStore } from '@/store/auth';
import { colors, fonts, radius, space, type } from '@/theme/tokens';

/** What the rider has to type. Deliberately not a word they can tap past. */
const CONFIRM_TR = 'SİL';
const CONFIRM_EN = 'DELETE';

/**
 * Deleting an account, in the app, without a support ticket — which is what
 * Apple requires and what anyone leaving deserves. The typed confirmation is
 * the whole safety net: there is no undo behind it.
 */
export default function DeleteAccountScreen() {
  const { t, i18n } = useTranslation();
  const deleteAccount = useAuthStore((state) => state.deleteAccount);
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);

  const word = i18n.language === 'tr' ? CONFIRM_TR : CONFIRM_EN;
  const armed = typed.trim().toLocaleUpperCase(i18n.language) === word;

  const onDelete = () => {
    if (!armed) {
      return;
    }
    setBusy(true);
    void (async () => {
      try {
        await deleteAccount();
        // The root layout sends a signed-out user back to the welcome screen.
      } catch {
        Alert.alert(t('account.deleteFailedTitle'), t('account.deleteFailedBody'));
      } finally {
        setBusy(false);
      }
    })();
  };

  return (
    <Screen scroll>
      <ScreenHeader title={t('account.deleteTitle')} subtitle={t('account.deleteBody')} />

      <View style={styles.notes}>
        <Note tone={colors.danger} text={t('account.deleteNoteData')} />
        <Note tone={colors.accent} text={t('account.deleteNoteClubs')} />
        <Note tone={colors.muted} text={t('account.deleteNoteBilling')} />
      </View>

      <Overline>{t('account.deleteConfirmLabel', { word })}</Overline>
      <TextInput
        value={typed}
        onChangeText={setTyped}
        placeholder={word}
        placeholderTextColor={colors.disabled}
        autoCapitalize="characters"
        autoCorrect={false}
        style={[styles.input, armed && styles.inputArmed]}
      />

      <Pressable
        accessibilityRole="button"
        accessibilityState={{ disabled: !armed || busy }}
        disabled={!armed || busy}
        onPress={onDelete}
        style={({ pressed }) => [
          styles.button,
          armed && styles.buttonArmed,
          pressed && armed && styles.buttonPressed,
        ]}
      >
        <Text style={[styles.buttonLabel, armed && styles.buttonLabelArmed]}>
          {t('account.deleteFinal')}
        </Text>
      </Pressable>
    </Screen>
  );
}

function Note({ tone, text }: { tone: string; text: string }) {
  return (
    <View style={styles.note}>
      <View style={[styles.mark, { backgroundColor: tone }]} />
      <Text style={styles.noteText}>{text}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  notes: {
    gap: space.sm,
    marginBottom: space.lg,
  },
  note: {
    flexDirection: 'row',
    gap: space.md,
    padding: space.md,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  mark: {
    width: 8,
    height: 8,
    borderRadius: 2,
    marginTop: 5,
  },
  noteText: {
    flex: 1,
    color: colors.muted,
    fontFamily: fonts.sans,
    fontSize: 13,
    lineHeight: 20,
  },
  input: {
    minHeight: 56,
    marginTop: space.sm,
    marginBottom: space.lg,
    paddingHorizontal: space.md,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    color: colors.text,
    fontFamily: fonts.monoMedium,
    fontSize: 18,
    letterSpacing: 2,
  },
  inputArmed: {
    borderColor: colors.danger,
  },
  button: {
    minHeight: 56,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.md,
    backgroundColor: colors.disabled,
  },
  buttonArmed: {
    backgroundColor: colors.danger,
  },
  buttonPressed: {
    opacity: 0.85,
  },
  buttonLabel: {
    color: colors.muted,
    fontFamily: fonts.sansBold,
    fontSize: type.body,
  },
  buttonLabelArmed: {
    color: colors.bg,
  },
});
