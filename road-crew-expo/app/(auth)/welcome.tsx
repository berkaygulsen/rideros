import { router } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { Button } from '@/components/ui/Button';
import { Screen } from '@/components/ui/Screen';
import { colors, space, type } from '@/theme/tokens';

export default function WelcomeScreen() {
  const { t } = useTranslation();

  return (
    <Screen>
      <View style={styles.body}>
        <Text style={styles.name}>{t('app.name')}</Text>
        <Text style={styles.tagline}>{t('welcome.tagline')}</Text>
      </View>
      <View style={styles.actions}>
        <Button label={t('welcome.signIn')} onPress={() => router.push('/(auth)/sign-in')} />
        <Button
          label={t('welcome.signUp')}
          variant="secondary"
          onPress={() => router.push('/(auth)/sign-up')}
        />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  body: {
    flex: 1,
    justifyContent: 'center',
    gap: space.md,
  },
  name: {
    color: colors.text,
    fontSize: type.display,
    fontWeight: '800',
  },
  tagline: {
    color: colors.muted,
    fontSize: type.body,
    lineHeight: 26,
  },
  actions: {
    gap: space.sm,
    paddingBottom: space.md,
  },
});
