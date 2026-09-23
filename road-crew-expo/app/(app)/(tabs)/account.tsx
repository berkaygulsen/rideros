import { useCallback, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { Screen } from '@/components/ui/Screen';
import { ScreenHeader } from '@/components/ui/ScreenHeader';
import { StatGrid } from '@/components/ui/StatGrid';
import { getRideStats, type RideStats } from '@/lib/api';
import { distanceParts, speedParts } from '@/lib/format';
import { requireToken } from '@/lib/session';
import { useAuthStore } from '@/store/auth';
import { colors, fonts, radius, space, type } from '@/theme/tokens';

export default function ProfileScreen() {
  const { t } = useTranslation();
  const profile = useAuthStore((state) => state.profile);
  const unit = profile?.unit_system ?? 'metric';
  const isPro = profile?.pro === true;
  const [stats, setStats] = useState<RideStats | null>(null);

  useFocusEffect(
    useCallback(() => {
      void (async () => {
        // Statistics are Pro; a refusal here is the expected answer.
        setStats(await getRideStats(await requireToken()).catch(() => null));
      })();
    }, []),
  );

  const name = profile?.display_name || profile?.username || '';
  const total = stats ? distanceParts(stats.distance_m, unit) : null;
  const longest = stats ? distanceParts(stats.longest_m, unit) : null;
  const average = stats
    ? speedParts(stats.duration_s > 0 ? stats.distance_m / stats.duration_s : undefined, unit)
    : null;

  return (
    <Screen scroll>
      <ScreenHeader title={t('account.title')} onBack={null} />

      <View style={styles.head}>
        <View style={styles.avatar}>
          <Text style={styles.avatarLabel}>{(name || '?').slice(0, 2).toLocaleUpperCase('tr')}</Text>
        </View>
        <View style={styles.headText}>
          <Text style={styles.name} numberOfLines={1}>
            {name}
          </Text>
          <Text style={styles.handle} numberOfLines={1}>
            @{profile?.username ?? ''}
          </Text>
          <Text style={styles.plan}>
            {(isPro ? t('account.planPro') : t('account.planFree')).toLocaleUpperCase('tr')}
            {' · '}
            {t('respect.short', { n: profile?.respect ?? 0 }).toLocaleUpperCase('tr')}
          </Text>
        </View>
      </View>

      {stats && total && longest && average ? (
        <StatGrid
          items={[
            { label: t('history.distance'), value: total.value, unit: total.unit },
            { label: t('history.rides'), value: String(stats.rides) },
            { label: t('history.average'), value: average.value, unit: average.unit },
            { label: t('history.longestShort'), value: longest.value, unit: longest.unit },
          ]}
        />
      ) : null}

      {!isPro ? (
        <Pressable
          accessibilityRole="button"
          onPress={() => router.push('/(app)/paywall')}
          style={({ pressed }) => [styles.proCard, pressed && styles.proCardPressed]}
        >
          <Text style={styles.proLabel}>{t('account.proOverline')}</Text>
          <Text style={styles.proBody}>{t('account.proBody')}</Text>
        </Pressable>
      ) : null}

      <View style={styles.rows}>
        {/* Above the garage, because the day a rider needs this is not a day
            they want to hunt for it. */}
        <NavRow label={t('help.title')} onPress={() => router.push('/(app)/help')} />
        <NavRow label={t('respect.title')} onPress={() => router.push('/(app)/respect')} />
        <NavRow label={t('garage.title')} onPress={() => router.push('/(app)/garage')} />
        <NavRow label={t('account.myHistory')} onPress={() => router.push('/(app)/history')} />
        <NavRow label={t('segments.title')} onPress={() => router.push('/(app)/segments')} />
        <NavRow
          label={t('home.schedules')}
          onPress={() => router.push('/(app)/schedules')}
        />
        <NavRow label={t('account.settings')} onPress={() => router.push('/(app)/settings')} />
      </View>
    </Screen>
  );
}

function NavRow({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
    >
      <Text style={styles.rowLabel}>{label}</Text>
      <Text style={styles.chevron}>→</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    marginBottom: space.lg,
  },
  avatar: {
    width: 72,
    height: 72,
    borderRadius: 36,
    backgroundColor: colors.surfaceRaised,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarLabel: {
    color: colors.text,
    fontFamily: fonts.sansBold,
    fontSize: type.title,
  },
  headText: {
    flex: 1,
    minWidth: 0,
    gap: 6,
    alignItems: 'flex-start',
  },
  name: {
    color: colors.text,
    fontFamily: fonts.sansBold,
    fontSize: type.title,
    letterSpacing: -0.3,
  },
  handle: {
    color: colors.muted,
    fontFamily: fonts.sans,
    fontSize: 14,
  },
  plan: {
    paddingVertical: 4,
    paddingHorizontal: space.sm,
    borderRadius: 4,
    backgroundColor: colors.surfaceRaised,
    color: colors.text,
    fontFamily: fonts.mono,
    fontSize: 10,
    letterSpacing: 0.8,
    overflow: 'hidden',
  },
  proCard: {
    marginTop: space.lg,
    padding: space.md,
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    gap: space.sm,
  },
  proCardPressed: {
    borderColor: colors.accent,
  },
  proLabel: {
    color: colors.accent,
    fontFamily: fonts.monoMedium,
    fontSize: 11,
    letterSpacing: 1.5,
  },
  proBody: {
    color: colors.muted,
    fontFamily: fonts.sans,
    fontSize: 14,
    lineHeight: 20,
  },
  rows: {
    marginTop: space.lg,
    gap: space.sm,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    minHeight: 56,
    paddingHorizontal: space.md,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  rowPressed: {
    borderColor: colors.muted,
  },
  rowLabel: {
    flex: 1,
    color: colors.text,
    fontFamily: fonts.sans,
    fontSize: 16,
  },
  chevron: {
    color: colors.muted,
    fontFamily: fonts.mono,
    fontSize: 16,
  },
});
