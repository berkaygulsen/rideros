import { router } from 'expo-router';
import { type ComponentType } from 'react';
import { StyleSheet, Text } from 'react-native';
import { useTranslation } from 'react-i18next';

import { Button } from '@/components/ui/Button';
import { Screen } from '@/components/ui/Screen';
import { isLiveKitNativeAvailable } from '@/lib/livekit';
import { colors, space, type } from '@/theme/tokens';

export default function VoicePocScreen() {
  const { t } = useTranslation();

  if (!isLiveKitNativeAvailable()) {
    return (
      <Screen>
        <Button label={t('voice.back')} variant="ghost" onPress={() => router.back()} />
        <Text style={styles.title}>{t('voice.title')}</Text>
        <Text style={styles.body}>{t('voice.needsDevBuild')}</Text>
      </Screen>
    );
  }

  // Lazy: importing LiveKit crashes where the native module is missing.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { VoicePocNative } = require('../../src/screens/VoicePocNative') as {
    VoicePocNative: ComponentType;
  };
  return <VoicePocNative />;
}

const styles = StyleSheet.create({
  title: {
    color: colors.text,
    fontSize: type.title,
    fontWeight: '800',
    marginTop: space.sm,
    marginBottom: space.md,
  },
  body: {
    color: colors.muted,
    fontSize: type.body,
    lineHeight: 26,
  },
});
