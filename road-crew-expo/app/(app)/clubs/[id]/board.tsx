import { useCallback, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { Screen } from '@/components/ui/Screen';
import { Overline, ScreenHeader } from '@/components/ui/ScreenHeader';
import { getClubBoard, getPublicBoard } from '@/lib/api';
import { distanceParts } from '@/lib/format';
import {
  excludedCount,
  MIN_SMOOTHNESS_M,
  placeOf,
  rankValue,
  sortBoard,
  type BoardAxis,
  type BoardEntry,
} from '@/lib/respect';
import { rideErrorKey } from '@/lib/ride-errors';
import { requireToken } from '@/lib/session';
import { useAuthStore } from '@/store/auth';
import { colors, fonts, radius, space, type } from '@/theme/tokens';

/**
 * The club table, on the only two axes there are.
 *
 * There is no "fastest" tab, no lap time and no segment record, and that is
 * the feature rather than an omission: a public-road leaderboard ranked on
 * time ends with somebody dead and the app off the store. The same competitive
 * feeling comes from kilometres and from smoothness, and neither of them
 * rewards anybody for going quicker through a bend than they did last week.
 *
 * Rides that went past the national ceiling are not in the figures, and the
 * screen says how many rather than hiding it — a board that quietly disagrees
 * with a rider's own history is a bug as far as that rider is concerned.
 */
type Scope = 'club' | 'public';

export default function ClubBoardScreen() {
  const { t } = useTranslation();
  const { id } = useLocalSearchParams<{ id: string }>();
  const unit = useAuthStore((state) => state.profile?.unit_system ?? 'metric');
  const selfId = useAuthStore((state) => state.profile?.id ?? '');

  const [scope, setScope] = useState<Scope>('club');
  const [axis, setAxis] = useState<BoardAxis>('distance');
  const [entries, setEntries] = useState<BoardEntry[]>([]);
  const [month, setMonth] = useState('');
  const [errorKey, setErrorKey] = useState<string | null>(null);

  useFocusEffect(
    useCallback(() => {
      void (async () => {
        try {
          const token = await requireToken();
          const board =
            scope === 'club' ? await getClubBoard(token, id) : await getPublicBoard(token);
          setEntries(board.entries);
          setMonth(board.month);
          setErrorKey(null);
        } catch (error) {
          setErrorKey(rideErrorKey(error));
          setEntries([]);
        }
      })();
    }, [id, scope]),
  );

  const ranked = sortBoard(entries, axis);
  const place = placeOf(entries, selfId, axis);
  const excluded = excludedCount(entries);

  return (
    <Screen scroll>
      <ScreenHeader
        overline={month}
        title={t('board.title')}
        subtitle={t('board.subtitle')}
      />

      <View style={styles.tabs}>
        {(['club', 'public'] as Scope[]).map((option) => (
          <Pressable
            key={option}
            accessibilityRole="button"
            accessibilityState={{ selected: option === scope }}
            onPress={() => setScope(option)}
            style={[styles.tab, option === scope && styles.tabActive]}
          >
            <Text style={[styles.tabLabel, option === scope && styles.tabLabelActive]}>
              {t(`board.scope.${option}`)}
            </Text>
          </Pressable>
        ))}
      </View>

      <View style={styles.tabs}>
        {(['distance', 'smoothness'] as BoardAxis[]).map((option) => (
          <Pressable
            key={option}
            accessibilityRole="button"
            accessibilityState={{ selected: option === axis }}
            onPress={() => setAxis(option)}
            style={[styles.tab, option === axis && styles.tabActive]}
          >
            <Text style={[styles.tabLabel, option === axis && styles.tabLabelActive]}>
              {t(`respect.axis.${option}`)}
            </Text>
          </Pressable>
        ))}
      </View>

      <Text style={styles.hint}>
        {t(axis === 'distance' ? 'board.aboutDistance' : 'board.aboutSmoothness')}
      </Text>

      {scope === 'public' ? <Text style={styles.hint}>{t('board.publicNote')}</Text> : null}

      {place != null ? (
        <View style={styles.you}>
          <Text style={styles.youLabel}>{t('board.you')}</Text>
          <Text style={styles.youValue}>{t('board.place', { n: place })}</Text>
        </View>
      ) : null}

      <View style={styles.section}>
        <Overline>{t('board.ridersOverline', { n: ranked.length })}</Overline>
        {ranked.length === 0 ? (
          <Text style={styles.hint}>{t('board.empty')}</Text>
        ) : (
          ranked.map((entry, index) => {
            const value = rankValue(entry, axis);
            const distance = distanceParts(entry.distance_m, unit);
            return (
              <View
                key={entry.user_id}
                style={[styles.row, entry.user_id === selfId && styles.rowSelf]}
              >
                <Text style={styles.rank}>{value == null ? '—' : index + 1}</Text>
                <View style={styles.rowText}>
                  <Text style={styles.name} numberOfLines={1}>
                    {entry.display_name || entry.username}
                    {entry.novice ? ` · ${t('board.novice')}` : ''}
                  </Text>
                  <Text style={styles.meta} numberOfLines={1}>
                    {entry.badges.length > 0
                      ? entry.badges.map((b) => t(`respect.badge.${b}.name`)).join(' · ')
                      : t('board.noBadges')}
                  </Text>
                </View>
                <Text style={styles.value}>
                  {axis === 'distance'
                    ? `${distance.value} ${distance.unit}`
                    : value == null
                      ? t('board.needsKm', {
                          km: Math.round(MIN_SMOOTHNESS_M / 1000),
                        })
                      : `${Math.round(value)}/100`}
                </Text>
              </View>
            );
          })
        )}
      </View>

      {excluded > 0 ? (
        <Text style={styles.hint}>{t('board.excluded', { n: excluded })}</Text>
      ) : null}

      {errorKey ? <Text style={styles.error}>{t(errorKey)}</Text> : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  tabs: {
    flexDirection: 'row',
    gap: space.sm,
    marginBottom: space.sm,
  },
  tab: {
    flex: 1,
    minHeight: 56,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  tabActive: {
    backgroundColor: colors.accent,
    borderColor: colors.accent,
  },
  tabLabel: {
    color: colors.muted,
    fontFamily: fonts.sansMedium,
    fontSize: 14,
  },
  tabLabelActive: {
    color: colors.bg,
  },
  you: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: space.md,
    paddingHorizontal: space.md,
    paddingVertical: 14,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceRaised,
    borderWidth: 1,
    borderColor: colors.accent,
  },
  youLabel: {
    color: colors.muted,
    fontFamily: fonts.monoMedium,
    fontSize: 11,
    letterSpacing: 1.5,
  },
  youValue: {
    color: colors.accent,
    fontFamily: fonts.monoMedium,
    fontSize: 18,
  },
  section: {
    marginTop: space.lg,
    gap: space.xs,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    minHeight: 56,
    paddingHorizontal: space.sm,
    paddingVertical: 10,
    borderRadius: radius.sm,
  },
  rowSelf: {
    backgroundColor: colors.surface,
  },
  rank: {
    width: 28,
    color: colors.muted,
    fontFamily: fonts.monoMedium,
    fontSize: 16,
    textAlign: 'right',
  },
  rowText: {
    flex: 1,
    minWidth: 0,
    gap: 3,
  },
  name: {
    color: colors.text,
    fontFamily: fonts.sansMedium,
    fontSize: 15,
  },
  meta: {
    color: colors.muted,
    fontFamily: fonts.sans,
    fontSize: 12,
  },
  value: {
    color: colors.text,
    fontFamily: fonts.monoMedium,
    fontSize: 14,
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
