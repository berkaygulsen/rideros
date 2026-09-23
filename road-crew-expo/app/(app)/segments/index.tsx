import { useCallback, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { Screen } from '@/components/ui/Screen';
import { Overline, ScreenHeader } from '@/components/ui/ScreenHeader';
import { listSegments, type Segment } from '@/lib/api';
import { formatDistance } from '@/lib/format';
import { rideErrorKey } from '@/lib/ride-errors';
import { requireToken } from '@/lib/session';
import { useAuthStore } from '@/store/auth';
import { colors, fonts, radius, space, type } from '@/theme/tokens';

/**
 * The roads worth riding twice.
 *
 * There is no "browse segments near me" and no discovery feed: a segment
 * appears here because this rider made it, because their club made it, or
 * because somebody published one. That is deliberate — a national directory
 * of ranked bends is the thing this product is not building.
 */
export default function SegmentsScreen() {
  const { t } = useTranslation();
  const unit = useAuthStore((state) => state.profile?.unit_system ?? 'metric');
  const [segments, setSegments] = useState<Segment[]>([]);
  const [errorKey, setErrorKey] = useState<string | null>(null);

  useFocusEffect(
    useCallback(() => {
      void (async () => {
        try {
          const loaded = await listSegments(await requireToken());
          setSegments(loaded.segments);
          setErrorKey(null);
        } catch (error) {
          setErrorKey(rideErrorKey(error));
        }
      })();
    }, []),
  );

  return (
    <Screen scroll>
      <ScreenHeader
        title={t('segments.title')}
        subtitle={t('segments.subtitle')}
      />

      <Text style={styles.hint}>{t('segments.howTo')}</Text>

      <View style={styles.section}>
        <Overline>{t('segments.listOverline', { n: segments.length })}</Overline>
        {segments.length === 0 ? (
          <Text style={styles.hint}>{t('segments.empty')}</Text>
        ) : (
          segments.map((segment) => (
            <Pressable
              key={segment.id}
              accessibilityRole="button"
              onPress={() => router.push(`/(app)/segments/${segment.id}`)}
              style={styles.row}
            >
              <View style={styles.rowText}>
                <Text style={styles.name} numberOfLines={1}>
                  {segment.name}
                </Text>
                <Text style={styles.meta} numberOfLines={1}>
                  {formatDistance(segment.length_m, unit)}
                  {' · '}
                  {t(`segments.visibility.${segment.visibility}`)}
                  {' · '}
                  {t('segments.passCount', { n: segment.passes })}
                </Text>
              </View>
              <Text style={styles.mine}>
                {segment.my_passes > 0 ? t('segments.myPasses', { n: segment.my_passes }) : '—'}
              </Text>
            </Pressable>
          ))
        )}
      </View>

      {errorKey ? <Text style={styles.error}>{t(errorKey)}</Text> : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  section: {
    marginTop: space.lg,
    gap: space.sm,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    minHeight: 56,
    paddingVertical: space.sm,
    paddingHorizontal: space.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
  },
  rowText: {
    flex: 1,
    minWidth: 0,
    gap: 3,
  },
  name: {
    color: colors.text,
    fontFamily: fonts.sansBold,
    fontSize: 15,
  },
  meta: {
    color: colors.muted,
    fontFamily: fonts.sans,
    fontSize: 12,
  },
  mine: {
    color: colors.accent,
    fontFamily: fonts.monoMedium,
    fontSize: 13,
  },
  hint: {
    color: colors.muted,
    fontFamily: fonts.sans,
    fontSize: type.caption,
    lineHeight: 19,
    marginTop: space.sm,
  },
  error: {
    color: colors.danger,
    fontFamily: fonts.sans,
    fontSize: type.caption,
    marginTop: space.md,
  },
});
