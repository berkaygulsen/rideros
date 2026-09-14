import { useCallback, useState } from 'react';
import { FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { Button } from '@/components/ui/Button';
import { Screen } from '@/components/ui/Screen';
import { listClubs, type ClubSummary } from '@/lib/api';
import { rideErrorKey } from '@/lib/ride-errors';
import { requireToken } from '@/lib/session';
import { useAuthStore } from '@/store/auth';
import { colors, radius, space, type } from '@/theme/tokens';

export default function ClubsScreen() {
  const { t } = useTranslation();
  const isPro = useAuthStore((state) => state.profile?.plan === 'pro');
  const [clubs, setClubs] = useState<ClubSummary[]>([]);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    try {
      const { clubs: items } = await listClubs(await requireToken());
      setClubs(items);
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
      <Text style={styles.title}>{t('club.list.title')}</Text>

      {errorKey ? <Text style={styles.error}>{t(errorKey)}</Text> : null}

      <FlatList
        data={clubs}
        keyExtractor={(item) => item.id}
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
        ListEmptyComponent={
          <View style={styles.empty}>
            <Text style={styles.emptyTitle}>{t('club.list.emptyTitle')}</Text>
            <Text style={styles.emptyBody}>{t('club.list.emptyBody')}</Text>
          </View>
        }
        renderItem={({ item }) => (
          <Pressable
            accessibilityRole="button"
            onPress={() => router.push(`/(app)/clubs/${item.id}`)}
            style={({ pressed }) => [styles.card, pressed && styles.cardPressed]}
          >
            <View style={styles.avatar}>
              <Text style={styles.avatarLabel}>{item.name.slice(0, 2).toUpperCase()}</Text>
            </View>
            <View style={styles.cardText}>
              <Text style={styles.cardTitle} numberOfLines={1}>
                {item.name}
              </Text>
              <Text style={styles.cardMeta} numberOfLines={1}>
                {t(`club.role.${item.role ?? 'member'}`)} · {item.code}
              </Text>
            </View>
          </Pressable>
        )}
      />

      <View style={styles.actions}>
        <Button
          label={isPro ? t('club.list.create') : t('club.list.createPro')}
          onPress={() => router.push(isPro ? '/(app)/clubs/create' : '/(app)/paywall')}
        />
        <Button
          label={t('club.list.join')}
          variant="secondary"
          onPress={() => router.push('/(app)/clubs/join')}
        />
      </View>
    </Screen>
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
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: space.md,
  },
  cardPressed: {
    backgroundColor: colors.surfaceRaised,
  },
  avatar: {
    width: 44,
    height: 44,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceRaised,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarLabel: {
    color: colors.text,
    fontSize: type.caption,
    fontWeight: '800',
  },
  cardText: {
    flex: 1,
    gap: 2,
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
  actions: {
    gap: space.sm,
    paddingTop: space.md,
  },
  error: {
    color: colors.danger,
    fontSize: type.caption,
    marginBottom: space.sm,
  },
});
