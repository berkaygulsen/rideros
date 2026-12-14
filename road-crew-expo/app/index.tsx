import { Redirect } from 'expo-router';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { Button } from '@/components/ui/Button';
import { Screen } from '@/components/ui/Screen';
import { isAuthReady, useAuthStore } from '@/store/auth';
import { colors, space, type } from '@/theme/tokens';

export default function Index() {
  const { t } = useTranslation();
  const hydrated = useAuthStore((state) => state.hydrated);
  const session = useAuthStore((state) => state.session);
  const profileStatus = useAuthStore((state) => state.profileStatus);
  const retryProfile = useAuthStore((state) => state.retryProfile);
  const signOut = useAuthStore((state) => state.signOut);

  if (!isAuthReady(hydrated, session, profileStatus)) {
    return (
      <View style={styles.boot}>
        <ActivityIndicator color={colors.accent} />
      </View>
    );
  }

  if (!session) {
    return <Redirect href="/(auth)/welcome" />;
  }

  if (profileStatus === 'error') {
    return (
      <Screen>
        <View style={styles.body}>
          <Text style={styles.title}>{t('errors.profileLoad')}</Text>
        </View>
        <View style={styles.actions}>
          <Button label={t('errors.retry')} onPress={() => void retryProfile()} />
          <Button label={t('home.signOut')} variant="ghost" onPress={() => void signOut()} />
        </View>
      </Screen>
    );
  }

  if (profileStatus === 'missing') {
    return <Redirect href="/(app)/profile-setup" />;
  }

  return <Redirect href="/(app)/(tabs)" />;
}

const styles = StyleSheet.create({
  boot: {
    flex: 1,
    backgroundColor: colors.bg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  body: {
    flex: 1,
    justifyContent: 'center',
  },
  title: {
    color: colors.text,
    fontSize: type.body,
    lineHeight: 26,
  },
  actions: {
    gap: space.sm,
    paddingBottom: space.md,
  },
});
