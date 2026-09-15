import { useCallback, useState } from 'react';
import { FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { Screen } from '@/components/ui/Screen';
import { ScreenHeader } from '@/components/ui/ScreenHeader';
import { listClubs, type ClubSummary } from '@/lib/api';
import { rideErrorKey } from '@/lib/ride-errors';
import { requireToken } from '@/lib/session';
import { useAuthStore } from '@/store/auth';
import { colors, fonts, radius, space, type } from '@/theme/tokens';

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
      <ScreenHeader title={t('club.list.title')} onBack={null} />

      {errorKey ? <Text style={styles.error}>{t(errorKey)}</Text> : null}

      <FlatList
        data={clubs}
        keyExtractor={(item) => item.id}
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
            <View style={styles.logo}>
              <Text style={styles.logoLabel}>
                {item.name.slice(0, 2).toLocaleUpperCase('tr')}
              </Text>
            </View>
            <View style={styles.cardText}>
              <Text style={styles.cardTitle} numberOfLines={1}>
                {item.name}
              </Text>
              <Text style={styles.cardMeta} numberOfLines={1}>
                {item.code}
              </Text>
            </View>
            <Text style={styles.role}>
              {t(`club.role.${item.role ?? 'member'}`).toLocaleUpperCase('tr')}
            </Text>
          </Pressable>
        )}
      />

      <View style={styles.actions}>
        <Pressable
          accessibilityRole="button"
          onPress={() => router.push(isPro ? '/(app)/clubs/create' : '/(app)/paywall')}
          style={({ pressed }) => [styles.action, styles.primary, pressed && styles.primaryPressed]}
        >
          <Text style={styles.primaryLabel} numberOfLines={2}>
            {isPro ? t('club.list.create') : t('club.list.createPro')}
          </Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          onPress={() => router.push('/(app)/clubs/join')}
          style={({ pressed }) => [styles.action, styles.secondary, pressed && styles.secondaryPressed]}
        >
          <Text style={styles.secondaryLabel}>{t('club.list.join')}</Text>
        </Pressable>
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  list: {
    flexGrow: 1,
    gap: space.sm,
  },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    minHeight: 56,
    paddingVertical: 12,
    paddingHorizontal: space.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
  },
  cardPressed: {
    borderColor: colors.muted,
  },
  logo: {
    width: 44,
    height: 44,
    borderRadius: radius.sm,
    backgroundColor: colors.surfaceRaised,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  logoLabel: {
    color: colors.text,
    fontFamily: fonts.sansBold,
    fontSize: type.caption,
  },
  cardText: {
    flex: 1,
    minWidth: 0,
    gap: space.xs,
  },
  cardTitle: {
    color: colors.text,
    fontFamily: fonts.sansBold,
    fontSize: 16,
  },
  cardMeta: {
    color: colors.muted,
    fontFamily: fonts.mono,
    fontSize: 13,
  },
  role: {
    paddingVertical: 4,
    paddingHorizontal: space.sm,
    borderRadius: 4,
    backgroundColor: colors.surfaceRaised,
    color: colors.muted,
    fontFamily: fonts.mono,
    fontSize: 10,
    letterSpacing: 0.8,
    overflow: 'hidden',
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
    fontFamily: fonts.sansBold,
    fontSize: type.body,
  },
  emptyBody: {
    color: colors.muted,
    fontFamily: fonts.sans,
    fontSize: type.body,
    lineHeight: 26,
  },
  actions: {
    flexDirection: 'row',
    gap: space.sm,
    paddingTop: space.md,
  },
  action: {
    flex: 1,
    minHeight: 64,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: space.sm,
    borderRadius: radius.md,
  },
  primary: {
    backgroundColor: colors.accent,
  },
  primaryPressed: {
    backgroundColor: colors.accentPressed,
  },
  primaryLabel: {
    color: colors.bg,
    fontFamily: fonts.sansBold,
    fontSize: 16,
    textAlign: 'center',
  },
  secondary: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  secondaryPressed: {
    borderColor: colors.accent,
  },
  secondaryLabel: {
    color: colors.text,
    fontFamily: fonts.sansBold,
    fontSize: 16,
    textAlign: 'center',
  },
  error: {
    color: colors.danger,
    fontFamily: fonts.sans,
    fontSize: type.caption,
    marginBottom: space.sm,
  },
});
