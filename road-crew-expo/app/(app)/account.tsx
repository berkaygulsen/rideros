import { router } from 'expo-router';
import { useState } from 'react';
import { Alert, StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { Button } from '@/components/ui/Button';
import { Screen } from '@/components/ui/Screen';
import { useAuthStore } from '@/store/auth';
import { colors, radius, space, type } from '@/theme/tokens';

export default function AccountScreen() {
  const { t } = useTranslation();
  const profile = useAuthStore((state) => state.profile);
  const email = useAuthStore((state) => state.user?.email);
  const signOut = useAuthStore((state) => state.signOut);
  const deleteAccount = useAuthStore((state) => state.deleteAccount);
  const [busy, setBusy] = useState(false);

  const runDelete = async () => {
    setBusy(true);
    try {
      await deleteAccount();
      // The root layout sends a signed-out user back to the welcome screen.
    } catch {
      Alert.alert(t('account.deleteFailedTitle'), t('account.deleteFailedBody'));
    } finally {
      setBusy(false);
    }
  };

  // Two steps on purpose: deletion is permanent and takes the rider's rides
  // with it, but it still has to be reachable without hunting for it.
  const confirmDelete = () => {
    Alert.alert(t('account.deleteTitle'), t('account.deleteBody'), [
      { text: t('account.cancel'), style: 'cancel' },
      {
        text: t('account.deleteConfirm'),
        style: 'destructive',
        onPress: () =>
          Alert.alert(t('account.deleteLastTitle'), t('account.deleteLastBody'), [
            { text: t('account.cancel'), style: 'cancel' },
            { text: t('account.deleteFinal'), style: 'destructive', onPress: () => void runDelete() },
          ]),
      },
    ]);
  };

  return (
    <Screen scroll>
      <Button label={t('account.back')} variant="ghost" onPress={() => router.back()} />
      <Text style={styles.title}>{t('account.title')}</Text>

      <View style={styles.card}>
        <Row label={t('account.username')} value={profile?.username ?? '—'} />
        <Row label={t('account.displayName')} value={profile?.display_name || '—'} />
        <Row label={t('account.email')} value={email ?? '—'} />
        <Row
          label={t('account.units')}
          value={profile?.unit_system === 'imperial' ? t('profile.imperial') : t('profile.metric')}
        />
      </View>

      <View style={styles.actions}>
        <Button label={t('home.signOut')} variant="secondary" onPress={() => void signOut()} />
        <Text style={styles.dangerNote}>{t('account.deleteNote')}</Text>
        <Button
          label={t('account.deleteTitle')}
          variant="ghost"
          onPress={confirmDelete}
          loading={busy}
        />
      </View>
    </Screen>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.row}>
      <Text style={styles.rowLabel}>{label}</Text>
      <Text style={styles.rowValue}>{value}</Text>
    </View>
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
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: space.lg,
    gap: space.md,
  },
  row: {
    gap: space.xs,
  },
  rowLabel: {
    color: colors.muted,
    fontSize: type.caption,
    fontWeight: '600',
  },
  rowValue: {
    color: colors.text,
    fontSize: type.body,
    fontWeight: '700',
  },
  actions: {
    gap: space.sm,
    paddingTop: space.xl,
  },
  dangerNote: {
    color: colors.muted,
    fontSize: type.caption,
    textAlign: 'center',
    marginTop: space.lg,
  },
});
