import { Pressable, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { colors, fonts, radius, space, type } from '@/theme/tokens';

type ScreenHeaderProps = {
  title: string;
  /** A mono, letter-spaced line above the title. */
  overline?: string;
  /** One sentence under it saying what this screen is for. */
  subtitle?: string;
  /** Omitted on tab roots, where there is nothing to go back to. */
  onBack?: (() => void) | null;
};

/**
 * The top of every pushed screen: a 44pt arrow, then the title block. Written
 * once so thirty screens cannot drift apart a pixel at a time.
 */
export function ScreenHeader({
  title,
  overline,
  subtitle,
  onBack = goBack,
}: ScreenHeaderProps) {
  const { t } = useTranslation();
  return (
    <View style={styles.header}>
      {onBack ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('common.back')}
          onPress={onBack}
          style={({ pressed }) => [styles.back, pressed && styles.backPressed]}
        >
          <Text style={styles.backLabel}>←</Text>
        </Pressable>
      ) : null}
      {overline ? (
        <Text style={styles.overline}>{overline.toLocaleUpperCase('tr')}</Text>
      ) : null}
      <Text style={styles.title}>{title}</Text>
      {subtitle ? <Text style={styles.subtitle}>{subtitle}</Text> : null}
    </View>
  );
}

/**
 * A screen opened from a notification or a deep link is the first entry in the
 * stack, and router.back() there does nothing at all — the arrow looks broken.
 * Fall back to the tabs so the arrow always leads somewhere.
 */
export function goBack() {
  if (router.canGoBack()) {
    router.back();
    return;
  }
  router.replace('/(app)/(tabs)');
}

/**
 * A mono section label: KATILIMCILAR, DAVET, AYARLAR. It upper-cases for the
 * caller so no screen has to remember, and does it with the Turkish locale so
 * "i" becomes "İ" rather than "I".
 */
export function Overline({ children }: { children: string }) {
  return <Text style={styles.overline}>{children.toLocaleUpperCase('tr')}</Text>;
}

const styles = StyleSheet.create({
  header: {
    gap: space.sm,
    marginBottom: space.lg,
  },
  back: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.sm,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    marginBottom: space.sm,
  },
  backPressed: {
    borderColor: colors.accent,
  },
  backLabel: {
    color: colors.muted,
    fontFamily: fonts.mono,
    fontSize: 16,
  },
  overline: {
    color: colors.muted,
    fontFamily: fonts.monoMedium,
    fontSize: 11,
    letterSpacing: 1.5,
  },
  title: {
    color: colors.text,
    fontFamily: fonts.sansBold,
    fontSize: type.display,
    letterSpacing: -0.6,
  },
  subtitle: {
    color: colors.muted,
    fontFamily: fonts.sans,
    fontSize: type.caption,
    lineHeight: 20,
  },
});
