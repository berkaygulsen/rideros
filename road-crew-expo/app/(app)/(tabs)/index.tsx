import { useCallback, useEffect, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { useTranslation } from 'react-i18next';
import Svg, { Path } from 'react-native-svg';

import { Screen } from '@/components/ui/Screen';
import {
  createRide,
  getRideStats,
  listNotifications,
  listRides,
  startRide,
  type RideStats,
  type RideSummary,
} from '@/lib/api';
import { formatDistance, formatDuration } from '@/lib/format';
import { rideErrorKey } from '@/lib/ride-errors';
import { requireToken } from '@/lib/session';
import { SOLO, openSolo } from '@/lib/solo';
import { useAuthStore } from '@/store/auth';
import { colors, fonts, radius, space, type } from '@/theme/tokens';

/** The live card's clock only has to be right to the minute. */
const CLOCK_TICK_MS = 20_000;

export default function HomeScreen() {
  const { t, i18n } = useTranslation();
  const displayName = useAuthStore(
    (state) => state.profile?.display_name || state.profile?.username,
  );
  const unit = useAuthStore((state) => state.profile?.unit_system ?? 'metric');

  const [rides, setRides] = useState<RideSummary[]>([]);
  const [stats, setStats] = useState<RideStats | null>(null);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [unread, setUnread] = useState(0);
  const [soloBusy, setSoloBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const token = await requireToken();
      const { rides: all } = await listRides(token);
      setRides(all.filter((ride) => ride.status === 'live' || ride.status === 'draft'));
      setErrorKey(null);
      // The history row is a nicety; losing it is not worth an error banner.
      try {
        setStats(await getRideStats(token));
      } catch {
        setStats(null);
      }
      // The badge is a nicety; a failure here is not worth an error banner.
      setUnread((await listNotifications(token, { limit: 1 }).catch(() => null))?.unread ?? 0);
    } catch (error) {
      setErrorKey(rideErrorKey(error));
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), CLOCK_TICK_MS);
    return () => clearInterval(timer);
  }, []);

  const live = rides.find((ride) => ride.status === 'live') ?? null;
  const solo = openSolo(rides);

  // Riding alone needs no lobby and nobody to wait for: one tap creates the
  // ride, starts it and opens the map. A solo ride left open from before is
  // resumed instead, so a killed app does not split one ride into two.
  const onSolo = async () => {
    if (soloBusy) {
      return;
    }
    setSoloBusy(true);
    try {
      if (solo) {
        router.push(`/(app)/ride/${solo.id}`);
        return;
      }
      const token = await requireToken();
      const draft = await createRide(token, { title: t('solo.title'), visibility: SOLO });
      await startRide(token, draft.id);
      router.push(`/(app)/ride/${draft.id}`);
    } catch (error) {
      setErrorKey(rideErrorKey(error));
    } finally {
      setSoloBusy(false);
    }
  };
  const upcoming = rides
    .filter((ride) => ride.status === 'draft')
    .sort((a, b) => (a.starts_at ?? a.created_at).localeCompare(b.starts_at ?? b.created_at));

  return (
    <Screen>
      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.page}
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
      >
        <View style={styles.header}>
          <View style={styles.headerText}>
            <Text style={styles.overline}>
              {t('home.hello', { name: displayName ?? '' }).toLocaleUpperCase(i18n.language)}
            </Text>
            <Text style={styles.title}>{t('home.title')}</Text>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('notifications.title')}
            onPress={() => router.push('/(app)/notifications')}
            style={styles.bell}
          >
            <Svg width={20} height={20} viewBox="0 0 24 24">
              <Path
                d="M12 2a6 6 0 0 0-6 6v3.6l-1.7 3.4A1 1 0 0 0 5.2 17h13.6a1 1 0 0 0 .9-1.4L18 11.6V8a6 6 0 0 0-6-6zm0 19a2.5 2.5 0 0 0 2.4-2h-4.8A2.5 2.5 0 0 0 12 21z"
                fill={colors.text}
              />
            </Svg>
            {unread > 0 ? <View style={styles.badge} /> : null}
          </Pressable>
        </View>

        <View style={styles.actions}>
          <Pressable
            accessibilityRole="button"
            onPress={() => router.push('/(app)/ride/create')}
            style={({ pressed }) => [styles.action, styles.actionPrimary, pressed && styles.pressedPrimary]}
          >
            <Text style={styles.actionPrimaryLabel}>{t('home.createRide')}</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            onPress={() => router.push('/(app)/ride/join')}
            style={({ pressed }) => [styles.action, styles.actionSecondary, pressed && styles.pressed]}
          >
            <Text style={styles.actionSecondaryLabel}>{t('home.joinRide')}</Text>
          </Pressable>
        </View>

        <Pressable
          accessibilityRole="button"
          disabled={soloBusy}
          onPress={() => void onSolo()}
          style={({ pressed }) => [styles.solo, pressed && styles.pressed]}
        >
          <View style={styles.soloText}>
            <Text style={styles.soloLabel}>{solo ? t('solo.resume') : t('solo.start')}</Text>
            <Text style={styles.soloHint}>{t('solo.hint')}</Text>
          </View>
          <Text style={styles.soloChevron}>→</Text>
        </Pressable>

        {errorKey ? <Text style={styles.error}>{t(errorKey)}</Text> : null}

        {live ? (
          <View style={styles.liveCard}>
            <View style={styles.liveTag}>
              <View style={styles.liveDot} />
              <Text style={styles.liveTagLabel}>{t('home.rideRunning')}</Text>
            </View>
            <Text style={styles.liveTitle} numberOfLines={1}>
              {live.title}
            </Text>
            <View style={styles.tiles}>
              <Tile
                label={t('home.elapsed')}
                value={
                  live.started_at
                    ? formatDuration(
                        (now - new Date(live.started_at).getTime()) / 1000,
                        i18n.language,
                      )
                    : '—'
                }
              />
              {live.visibility === SOLO ? null : (
                <Tile label={t('ride.invite.label')} value={live.code} />
              )}
            </View>
            <Pressable
              accessibilityRole="button"
              onPress={() => router.push(`/(app)/ride/${live.id}`)}
              style={({ pressed }) => [styles.liveButton, pressed && styles.pressedPrimary]}
            >
              <Text style={styles.liveButtonLabel}>{t('live.open')}</Text>
            </Pressable>
          </View>
        ) : null}

        <Text style={styles.section}>{t('home.upcoming')}</Text>
        {upcoming.length === 0 ? (
          <View style={styles.empty}>
            <Text style={styles.emptyTitle}>{t('home.emptyTitle')}</Text>
            <Text style={styles.emptyBody}>{t('home.emptyBody')}</Text>
          </View>
        ) : (
          <View style={styles.list}>
            {upcoming.map((ride) => {
              const when = new Date(ride.starts_at ?? ride.created_at);
              return (
                <Pressable
                  key={ride.id}
                  accessibilityRole="button"
                  onPress={() => router.push(`/(app)/ride/${ride.id}`)}
                  style={({ pressed }) => [styles.row, pressed && styles.pressed]}
                >
                  <View style={styles.date}>
                    <Text style={styles.dateDay}>{when.getDate()}</Text>
                    <Text style={styles.dateMonth}>
                      {when
                        .toLocaleDateString(i18n.language === 'tr' ? 'tr-TR' : 'en-GB', {
                          month: 'short',
                        })
                        .toLocaleUpperCase(i18n.language)}
                    </Text>
                  </View>
                  <View style={styles.rowText}>
                    <Text style={styles.rowTitle} numberOfLines={1}>
                      {ride.title}
                    </Text>
                    <Text style={styles.rowMeta} numberOfLines={1}>
                      {when.toLocaleTimeString(i18n.language === 'tr' ? 'tr-TR' : 'en-GB', {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}{' '}
                      · {ride.code}
                    </Text>
                  </View>
                  <Text style={styles.chevron}>→</Text>
                </Pressable>
              );
            })}
          </View>
        )}

        <Pressable
          accessibilityRole="button"
          onPress={() => router.push('/(app)/history')}
          style={({ pressed }) => [styles.row, pressed && styles.pressed]}
        >
          <View style={styles.rowText}>
            <Text style={styles.rowTitle}>{t('home.history')}</Text>
            <Text style={styles.rowMeta}>
              {stats && stats.rides > 0
                ? `${t('home.rideCount', { n: stats.rides })} · ${formatDistance(stats.distance_m, unit)}`
                : t('home.historyHint')}
            </Text>
          </View>
          <Text style={styles.chevron}>→</Text>
        </Pressable>

        <Pressable
          accessibilityRole="button"
          onPress={() => router.push('/(app)/schedules')}
          style={({ pressed }) => [styles.row, pressed && styles.pressed]}
        >
          <View style={styles.rowText}>
            <Text style={styles.rowTitle}>{t('home.schedules')}</Text>
            <Text style={styles.rowMeta}>{t('home.schedulesHint')}</Text>
          </View>
          <Text style={styles.chevron}>→</Text>
        </Pressable>
      </ScrollView>
    </Screen>
  );
}

function Tile({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.tile}>
      <Text style={styles.tileLabel}>{label.toLocaleUpperCase('tr')}</Text>
      <Text style={styles.tileValue} numberOfLines={1}>
        {value}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  page: {
    paddingBottom: space.xl,
    gap: space.lg,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.md,
    marginTop: space.sm,
  },
  headerText: {
    flex: 1,
    minWidth: 0,
    gap: space.xs,
  },
  bell: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: colors.surfaceRaised,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badge: {
    position: 'absolute',
    top: 8,
    right: 8,
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: colors.accent,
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
  actions: {
    flexDirection: 'row',
    gap: space.sm,
  },
  action: {
    flex: 1,
    minHeight: 64,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.md,
    paddingHorizontal: space.sm,
  },
  actionPrimary: {
    backgroundColor: colors.accent,
  },
  actionPrimaryLabel: {
    color: colors.bg,
    fontFamily: fonts.sansBold,
    fontSize: 16,
    textAlign: 'center',
  },
  actionSecondary: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  actionSecondaryLabel: {
    color: colors.text,
    fontFamily: fonts.sansBold,
    fontSize: 16,
    textAlign: 'center',
  },
  pressed: {
    backgroundColor: colors.surfaceRaised,
  },
  pressedPrimary: {
    backgroundColor: colors.accentPressed,
  },
  solo: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    borderWidth: 1,
    borderColor: colors.accent,
    borderRadius: radius.lg,
    paddingVertical: space.md,
    paddingHorizontal: space.md,
  },
  soloText: {
    flex: 1,
    gap: 2,
  },
  soloLabel: {
    color: colors.text,
    fontFamily: fonts.sansBold,
    fontSize: 16,
  },
  soloHint: {
    color: colors.muted,
    fontFamily: fonts.sans,
    fontSize: 13,
  },
  soloChevron: {
    color: colors.accent,
    fontFamily: fonts.sansBold,
    fontSize: 18,
  },
  liveCard: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.lg,
    padding: space.md,
    gap: space.md,
  },
  liveTag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
  },
  liveDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: colors.success,
  },
  liveTagLabel: {
    color: colors.success,
    fontFamily: fonts.monoMedium,
    fontSize: 11,
    letterSpacing: 1.5,
  },
  liveTitle: {
    color: colors.text,
    fontFamily: fonts.sansBold,
    fontSize: type.title,
    letterSpacing: -0.3,
  },
  tiles: {
    flexDirection: 'row',
    gap: space.sm,
  },
  tile: {
    flex: 1,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: radius.sm,
    backgroundColor: colors.surfaceRaised,
    gap: space.xs,
  },
  tileLabel: {
    color: colors.muted,
    fontFamily: fonts.monoMedium,
    fontSize: 10,
    letterSpacing: 1,
  },
  tileValue: {
    color: colors.text,
    fontFamily: fonts.monoMedium,
    fontSize: 16,
  },
  liveButton: {
    minHeight: 56,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.md,
    backgroundColor: colors.accent,
  },
  liveButtonLabel: {
    color: colors.bg,
    fontFamily: fonts.sansBold,
    fontSize: type.body,
  },
  section: {
    color: colors.muted,
    fontFamily: fonts.monoMedium,
    fontSize: 11,
    letterSpacing: 1.5,
    marginBottom: -space.sm,
  },
  list: {
    gap: space.sm,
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
  date: {
    width: 56,
    height: 56,
    borderRadius: radius.sm,
    backgroundColor: colors.surfaceRaised,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
  },
  dateDay: {
    color: colors.text,
    fontFamily: fonts.monoMedium,
    fontSize: 18,
  },
  dateMonth: {
    color: colors.muted,
    fontFamily: fonts.mono,
    fontSize: 10,
  },
  rowText: {
    flex: 1,
    gap: space.xs,
  },
  rowTitle: {
    color: colors.text,
    fontFamily: fonts.sansBold,
    fontSize: type.body,
  },
  rowMeta: {
    color: colors.muted,
    fontFamily: fonts.sans,
    fontSize: type.caption,
  },
  chevron: {
    color: colors.muted,
    fontFamily: fonts.mono,
    fontSize: 18,
  },
  empty: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: space.lg,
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
  error: {
    color: colors.danger,
    fontFamily: fonts.sans,
    fontSize: type.caption,
  },
});
