import { useCallback, useState } from 'react';
import { FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { Screen } from '@/components/ui/Screen';
import { Overline, ScreenHeader } from '@/components/ui/ScreenHeader';
import { StatGrid } from '@/components/ui/StatGrid';
import { getRideStats, listHistory, type HistoryItem, type RideStats } from '@/lib/api';
import { distanceParts, formatDateTime, formatDistance, formatDuration } from '@/lib/format';
import { rideErrorKey } from '@/lib/ride-errors';
import { requireToken } from '@/lib/session';
import { useAuthStore } from '@/store/auth';
import { colors, fonts, radius, space, type } from '@/theme/tokens';

export default function HistoryScreen() {
  const { t, i18n } = useTranslation();
  const unit = useAuthStore((state) => state.profile?.unit_system ?? 'metric');
  const isPro = useAuthStore((state) => state.profile?.plan === 'pro');
  const [rides, setRides] = useState<HistoryItem[]>([]);
  const [stats, setStats] = useState<RideStats | null>(null);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    try {
      const token = await requireToken();
      const { rides: items } = await listHistory(token);
      setRides(items);
      setErrorKey(null);
      // Statistics are Pro; a refusal here is the expected answer, not a fault.
      setStats(await getRideStats(token).catch(() => null));
    } catch (error) {
      setErrorKey(rideErrorKey(error));
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  const total = stats ? distanceParts(stats.distance_m, unit) : null;
  const longest = stats ? distanceParts(stats.longest_m, unit) : null;

  return (
    <Screen>
      <ScreenHeader title={t('history.title')} />

      {errorKey ? <Text style={styles.error}>{t(errorKey)}</Text> : null}

      <FlatList
        data={rides}
        keyExtractor={(ride) => ride.id}
        contentContainerStyle={styles.list}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            tintColor={colors.accent}
            onRefresh={() => {
              setRefreshing(true);
              void load().finally(() => setRefreshing(false));
            }}
          />
        }
        ListHeaderComponent={
          <View style={styles.head}>
            {stats && total && longest ? (
              <StatGrid
                items={[
                  { label: t('history.distance'), value: total.value, unit: total.unit },
                  { label: t('history.rides'), value: String(stats.rides) },
                  { label: t('history.duration'), value: formatDuration(stats.duration_s, i18n.language) },
                  { label: t('history.longestShort'), value: longest.value, unit: longest.unit },
                ]}
              />
            ) : (
              <Pressable
                accessibilityRole="button"
                onPress={() => router.push('/(app)/paywall')}
                style={styles.locked}
              >
                <Text style={styles.lockedTitle}>{t('history.lockedTitle')}</Text>
                <Text style={styles.lockedBody}>{t('history.lockedBody')}</Text>
              </Pressable>
            )}
            <Overline>{t('history.all')}</Overline>
          </View>
        }
        ListFooterComponent={
          isPro ? null : <Text style={styles.windowNote}>{t('history.windowNote')}</Text>
        }
        ListEmptyComponent={<Text style={styles.empty}>{t('history.empty')}</Text>}
        renderItem={({ item }) => (
          <Pressable
            accessibilityRole="button"
            onPress={() => router.push(`/(app)/history/${item.id}`)}
            style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
          >
            <View style={styles.rowText}>
              <Text style={styles.rowTitle} numberOfLines={1}>
                {item.title}
              </Text>
              <Text style={styles.rowMeta} numberOfLines={1}>
                {formatDateTime(item.ended_at, i18n.language)} ·{' '}
                {formatDuration(item.duration_s, i18n.language)}
              </Text>
            </View>
            <Text style={styles.rowValue}>{formatDistance(item.distance_m, unit)}</Text>
          </Pressable>
        )}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  head: {
    gap: space.lg,
    marginBottom: space.md,
  },
  list: {
    flexGrow: 1,
    gap: space.sm,
    paddingBottom: space.xl,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    minHeight: 56,
    padding: space.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
  },
  rowPressed: {
    borderColor: colors.muted,
  },
  rowText: {
    flex: 1,
    minWidth: 0,
    gap: space.xs,
  },
  rowTitle: {
    color: colors.text,
    fontFamily: fonts.sansBold,
    fontSize: 16,
  },
  rowMeta: {
    color: colors.muted,
    fontFamily: fonts.sans,
    fontSize: 13,
  },
  rowValue: {
    color: colors.muted,
    fontFamily: fonts.mono,
    fontSize: 13,
  },
  locked: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.accent,
    padding: space.lg,
    gap: space.sm,
  },
  lockedTitle: {
    color: colors.text,
    fontFamily: fonts.sansBold,
    fontSize: type.body,
  },
  lockedBody: {
    color: colors.muted,
    fontFamily: fonts.sans,
    fontSize: type.caption,
    lineHeight: 20,
  },
  windowNote: {
    color: colors.muted,
    fontFamily: fonts.sans,
    fontSize: type.caption,
    lineHeight: 20,
    paddingTop: space.md,
  },
  empty: {
    color: colors.muted,
    fontFamily: fonts.sans,
    fontSize: type.body,
    paddingVertical: space.lg,
  },
  error: {
    color: colors.danger,
    fontFamily: fonts.sans,
    fontSize: type.caption,
    marginBottom: space.sm,
  },
});
