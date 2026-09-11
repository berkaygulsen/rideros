import { router } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { Button } from '@/components/ui/Button';
import { Screen } from '@/components/ui/Screen';
import { isLiveKitNativeAvailable } from '@/lib/livekit';
import { useAuthStore } from '@/store/auth';
import { colors, radius, space, type } from '@/theme/tokens';

export default function HomeScreen() {
  const { t } = useTranslation();
  const signOut = useAuthStore((state) => state.signOut);

  return (
    <Screen>
      <Text style={styles.title}>{t('home.title')}</Text>
      <View style={styles.empty}>
        <Text style={styles.emptyTitle}>{t('home.emptyTitle')}</Text>
        <Text style={styles.emptyBody}>{t('home.emptyBody')}</Text>
      </View>
      <View style={styles.actions}>
        <Button label={t('voice.openPoc')} onPress={() => router.push('/(app)/voice-poc')} />
        {!isLiveKitNativeAvailable() ? (
          <Text style={styles.soon}>{t('voice.needsDevBuildHint')}</Text>
        ) : null}
        <Button label={t('home.createRide')} disabled onPress={() => undefined} />
        <Text style={styles.soon}>{t('home.comingSoon')}</Text>
        <Button label={t('home.signOut')} variant="ghost" onPress={() => void signOut()} />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  title: {
    color: colors.text,
    fontSize: type.title,
    fontWeight: '800',
    marginBottom: space.lg,
  },
  empty: {
    flex: 1,
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: space.lg,
    justifyContent: 'center',
    gap: space.sm,
  },
  emptyTitle: {
    color: colors.text,
    fontSize: type.body,
    fontWeight: '700',
  },
  emptyBody: {
    color: colors.muted,
    fontSize: type.body,
    lineHeight: 26,
  },
  actions: {
    gap: space.sm,
    paddingTop: space.lg,
    paddingBottom: space.md,
  },
  soon: {
    color: colors.muted,
    fontSize: type.caption,
    textAlign: 'center',
  },
});
