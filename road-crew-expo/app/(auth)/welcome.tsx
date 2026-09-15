import { StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { Button } from '@/components/ui/Button';
import { Screen } from '@/components/ui/Screen';
import { colors, fonts, space, type } from '@/theme/tokens';

export default function WelcomeScreen() {
  const { t } = useTranslation();

  return (
    <Screen>
      <View style={styles.body}>
        <Text style={styles.overline}>{t('app.name').toLocaleUpperCase('tr')}</Text>
        <Text style={styles.headline}>{t('welcome.headline')}</Text>
        <Text style={styles.tagline}>{t('welcome.tagline')}</Text>
      </View>
      <View style={styles.actions}>
        <Button label={t('welcome.signUp')} onPress={() => router.push('/(auth)/sign-up')} />
        <Button
          label={t('welcome.signIn')}
          variant="secondary"
          onPress={() => router.push('/(auth)/sign-in')}
        />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  body: {
    flex: 1,
    justifyContent: 'center',
    gap: 12,
  },
  overline: {
    color: colors.accent,
    fontFamily: fonts.monoMedium,
    fontSize: 11,
    letterSpacing: 1.8,
  },
  headline: {
    color: colors.text,
    fontFamily: fonts.sansBold,
    fontSize: type.display,
    lineHeight: 35,
    letterSpacing: -0.6,
  },
  tagline: {
    color: colors.muted,
    fontFamily: fonts.sans,
    fontSize: 16,
    lineHeight: 23,
  },
  actions: {
    gap: space.sm,
    paddingBottom: space.md,
  },
});
