import { type ComponentType } from 'react';
import { StyleSheet, Text } from 'react-native';
import { useTranslation } from 'react-i18next';

import { isLiveKitNativeAvailable } from '@/lib/livekit';
import { colors, space, type } from '@/theme/tokens';

type VoiceDockProps = {
  rideId: string;
  live: boolean;
  onRideClosed?: () => void;
};

/**
 * Everything LiveKit is behind this: importing it crashes where the native
 * module is missing (Expo Go, web), and the rest of the ride screen — map,
 * members, SOS — has no reason to go down with it.
 */
export function LazyVoiceDock(props: VoiceDockProps) {
  const { t } = useTranslation();

  if (!isLiveKitNativeAvailable()) {
    return <Text style={styles.note}>{t('voice.needsDevBuildHint')}</Text>;
  }
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { VoiceDock } = require('./VoiceDock') as { VoiceDock: ComponentType<VoiceDockProps> };
  return <VoiceDock {...props} />;
}

const styles = StyleSheet.create({
  note: {
    color: colors.muted,
    fontSize: type.caption,
    textAlign: 'center',
    paddingVertical: space.sm,
  },
});
