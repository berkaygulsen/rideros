import { useCallback, useState } from 'react';
import { FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { Button } from '@/components/ui/Button';
import { Screen } from '@/components/ui/Screen';
import { listRides, type RideSummary } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { rideErrorKey } from '@/lib/ride-errors';
import { requireToken } from '@/lib/session';
import { useAuthStore } from '@/store/auth';
import { colors, radius, space, type } from '@/theme/tokens';

/** Live first, then rides waiting to start, then the rest. */
const ORDER: Record<RideSummary['status'], number> = {
  live: 0,
  draft: 1,
  ended: 2,
  cancelled: 3,
};

export default function HomeScreen() {
  const { t, i18n } = useTranslation();
  const displayName = useAuthStore((state) => state.profile?.display_name || state.profile?.username);
  const [rides, setRides] = useState<RideSummary[]>([]);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    try {
      const { rides: all } = await listRides(await requireToken());
      setRides(
        all
          .filter((ride) => ride.status === 'live' || ride.status === 'draft')
          .sort((a, b) => ORDER[a.status] - ORDER[b.status] || b.created_at.localeCompare(a.created_at)),
      );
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

  const onRefresh = () => {
    setRefreshing(true);
    void load().finally(() => setRefreshing(false));
  };

  return (
    <Screen>
      <View style={styles.header}>
        <View>
          <Text style={styles.hello}>{t('home.hello', { name: displayName ?? '' })}</Text>
          <Text style={styles.title}>{t('home.title')}</Text>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('home.account')}
          onPress={() => router.push('/(app)/account')}
          style={styles.avatar}
        >
          <Text style={styles.avatarLabel}>{(displayName ?? '?').slice(0, 2).toUpperCase()}</Text>
        </Pressable>
      </View>

      {errorKey ? <Text style={styles.error}>{t(errorKey)}</Text> : null}

      <FlatList
        data={rides}
        keyExtractor={(ride) => ride.id}
        contentContainerStyle={styles.list}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.accent} />
        }
        ListEmptyComponent={
          <View style={styles.empty}>
            <Text style={styles.emptyTitle}>{t('home.emptyTitle')}</Text>
            <Text style={styles.emptyBody}>{t('home.emptyBody')}</Text>
          </View>
        }
        renderItem={({ item }) => (
          <Pressable
            accessibilityRole="button"
            onPress={() => router.push(`/(app)/ride/${item.id}`)}
            style={({ pressed }) => [styles.card, pressed && styles.cardPressed]}
          >
            <View style={styles.cardTop}>
              <Text style={styles.cardTitle} numberOfLines={1}>
                {item.title}
              </Text>
              <View style={[styles.badge, item.status === 'live' && styles.badgeLive]}>
                <Text style={styles.badgeLabel}>{t(`ride.status.${item.status}`)}</Text>
              </View>
            </View>
            <Text style={styles.cardMeta}>
              {item.code} · {formatDateTime(item.starts_at ?? item.created_at, i18n.language)}
            </Text>
          </Pressable>
        )}
      />

      <View style={styles.actions}>
        <Button label={t('home.createRide')} onPress={() => router.push('/(app)/ride/create')} />
        <Button
          label={t('home.joinRide')}
          variant="secondary"
          onPress={() => router.push('/(app)/ride/join')}
        />
        <Button
          label={t('home.clubs')}
          variant="secondary"
          onPress={() => router.push('/(app)/clubs')}
        />
        <Button
          label={t('home.schedules')}
          variant="ghost"
          onPress={() => router.push('/(app)/schedules')}
        />
        <Button
          label={t('home.history')}
          variant="ghost"
          onPress={() => router.push('/(app)/history')}
        />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: space.md,
  },
  hello: {
    color: colors.muted,
    fontSize: type.caption,
  },
  title: {
    color: colors.text,
    fontSize: type.title,
    fontWeight: '800',
  },
  avatar: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: colors.surfaceRaised,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarLabel: {
    color: colors.text,
    fontSize: type.caption,
    fontWeight: '800',
  },
  list: {
    flexGrow: 1,
    gap: space.sm,
    paddingBottom: space.md,
  },
  empty: {
    flex: 1,
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: space.lg,
    justifyContent: 'center',
    gap: space.sm,
  },
  emptyTitle: {
    color: colors.text,
    fontSize: type.body,
    fontWeight: '700',
  },
  emptyBody: {
    color: colors.muted,
    fontSize: type.body,
    lineHeight: 26,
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
  cardTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.sm,
  },
  cardTitle: {
    flex: 1,
    color: colors.text,
    fontSize: type.body,
    fontWeight: '700',
  },
  badge: {
    paddingHorizontal: space.sm,
    paddingVertical: 2,
    borderRadius: radius.pill,
    backgroundColor: colors.surfaceRaised,
  },
  badgeLive: {
    backgroundColor: colors.accent,
  },
  badgeLabel: {
    color: colors.text,
    fontSize: type.caption,
    fontWeight: '700',
  },
  cardMeta: {
    color: colors.muted,
    fontSize: type.caption,
  },
  error: {
    color: colors.danger,
    fontSize: type.caption,
    marginBottom: space.sm,
  },
  actions: {
    gap: space.sm,
    paddingTop: space.md,
  },
});
