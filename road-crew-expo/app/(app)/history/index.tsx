import { useCallback, useState } from 'react';
import { FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { Button } from '@/components/ui/Button';
import { Screen } from '@/components/ui/Screen';
import { listHistory, type HistoryItem } from '@/lib/api';
import { formatDateTime, formatDistance, formatDuration } from '@/lib/format';
import { rideErrorKey } from '@/lib/ride-errors';
import { requireToken } from '@/lib/session';
import { useAuthStore } from '@/store/auth';
import { colors, radius, space, type } from '@/theme/tokens';

export default function HistoryScreen() {
  const { t, i18n } = useTranslation();
  const unit = useAuthStore((state) => state.profile?.unit_system ?? 'metric');
  const [rides, setRides] = useState<HistoryItem[]>([]);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    try {
      const { rides: items } = await listHistory(await requireToken());
      setRides(items);
      setErrorKey(null);
    } catch (error) {
      setErrorKey(rideErrorKey(error));
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  return (
    <Screen>
      <Button label={t('common.back')} variant="ghost" onPress={() => router.back()} />
      <Text style={styles.title}>{t('history.title')}</Text>

      {errorKey ? <Text style={styles.error}>{t(errorKey)}</Text> : null}

      <FlatList
        data={rides}
        keyExtractor={(ride) => ride.id}
        contentContainerStyle={styles.list}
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
        ListEmptyComponent={<Text style={styles.empty}>{t('history.empty')}</Text>}
        renderItem={({ item }) => (
          <Pressable
            accessibilityRole="button"
            onPress={() => router.push(`/(app)/history/${item.id}`)}
            style={({ pressed }) => [styles.card, pressed && styles.cardPressed]}
          >
            <Text style={styles.cardTitle} numberOfLines={1}>
              {item.title}
            </Text>
            <Text style={styles.cardMeta}>{formatDateTime(item.ended_at, i18n.language)}</Text>
            <View style={styles.stats}>
              <Stat label={t('history.distance')} value={formatDistance(item.distance_m, unit)} />
              <Stat label={t('history.duration')} value={formatDuration(item.duration_s)} />
            </View>
          </Pressable>
        )}
      />
    </Screen>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.stat}>
      <Text style={styles.statLabel}>{label}</Text>
      <Text style={styles.statValue}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  title: {
    color: colors.text,
    fontSize: type.title,
    fontWeight: '800',
    marginTop: space.sm,
    marginBottom: space.md,
  },
  list: {
    flexGrow: 1,
    gap: space.sm,
    paddingBottom: space.lg,
  },
  empty: {
    color: colors.muted,
    fontSize: type.body,
    textAlign: 'center',
    paddingTop: space.xxl,
  },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: space.md,
    gap: space.xs,
  },
  cardPressed: {
    backgroundColor: colors.surfaceRaised,
  },
  cardTitle: {
    color: colors.text,
    fontSize: type.body,
    fontWeight: '700',
  },
  cardMeta: {
    color: colors.muted,
    fontSize: type.caption,
  },
  stats: {
    flexDirection: 'row',
    gap: space.lg,
    paddingTop: space.sm,
  },
  stat: {
    gap: 2,
  },
  statLabel: {
    color: colors.muted,
    fontSize: type.caption,
  },
  statValue: {
    color: colors.text,
    fontSize: type.body,
    fontWeight: '700',
  },
  error: {
    color: colors.danger,
    fontSize: type.caption,
    marginBottom: space.sm,
  },
});
