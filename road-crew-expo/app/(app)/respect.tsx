import { useCallback, useState } from 'react';
import { Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { Screen } from '@/components/ui/Screen';
import { Overline, ScreenHeader } from '@/components/ui/ScreenHeader';
import { StatGrid } from '@/components/ui/StatGrid';
import {
  getMyBoard,
  getRespect,
  listRespectEvents,
  setRespectPrefs,
  type RespectEvent,
} from '@/lib/api';
import { distanceParts, formatDateTime } from '@/lib/format';
import {
  badgeProgress,
  monthDelta,
  personalBest,
  type BoardAxis,
  type MonthRow,
  type RespectProfile,
} from '@/lib/respect';
import { rideErrorKey } from '@/lib/ride-errors';
import { requireToken } from '@/lib/session';
import { useAuthStore } from '@/store/auth';
import { colors, fonts, radius, space, type } from '@/theme/tokens';

/**
 * What a rider has earned, why, and the only table that is on by default:
 * their own months.
 *
 * The order of this screen is the argument. The number comes first because it
 * is what somebody opened the screen for; the badges come next because they
 * are the thing worth wanting; the personal months come after that; and the
 * ledger is at the bottom, because "where did these points come from" has to
 * be answerable but is not what anybody came here to read.
 *
 * Neither switch at the bottom is on by default, and neither is a setting
 * about other people: one says "I am new", which buys softer feedback and
 * somebody riding beside you, and one says "put me on the public board".
 */
export default function RespectScreen() {
  const { t, i18n } = useTranslation();
  const unit = useAuthStore((state) => state.profile?.unit_system ?? 'metric');
  const refreshProfile = useAuthStore((state) => state.refreshProfile);

  const [profile, setLocal] = useState<RespectProfile | null>(null);
  const [months, setMonths] = useState<MonthRow[]>([]);
  const [events, setEvents] = useState<RespectEvent[]>([]);
  const [axis, setAxis] = useState<BoardAxis>('distance');
  const [errorKey, setErrorKey] = useState<string | null>(null);

  useFocusEffect(
    useCallback(() => {
      void (async () => {
        try {
          const token = await requireToken();
          const [p, board, ledger] = await Promise.all([
            getRespect(token),
            getMyBoard(token),
            listRespectEvents(token),
          ]);
          setLocal(p);
          setMonths(board.months);
          setEvents(ledger.events);
          setErrorKey(null);
        } catch (error) {
          setErrorKey(rideErrorKey(error));
        }
      })();
    }, []),
  );

  const toggle = (key: 'novice' | 'board_opt_in') => (value: boolean) => {
    // Optimistic: a switch that waits for Istanbul before it moves feels
    // broken, and the worst case is it snaps back.
    setLocal((current) => (current ? { ...current, [key]: value } : current));
    void (async () => {
      try {
        await setRespectPrefs(await requireToken(), { [key]: value });
        // The flag is read from the store on the ride and history screens, so
        // it has to be the store's copy that changes rather than only this
        // screen's.
        await refreshProfile();
      } catch (error) {
        setErrorKey(rideErrorKey(error));
        setLocal((current) => (current ? { ...current, [key]: !value } : current));
      }
    })();
  };

  if (!profile) {
    return (
      <Screen>
        <ScreenHeader title={t('respect.title')} />
        <Text style={styles.wait}>{errorKey ? t(errorKey) : t('common.loading')}</Text>
      </Screen>
    );
  }

  const badges = badgeProgress(profile);
  const current = months[0];
  const best = personalBest(months, axis);
  const delta = monthDelta(months, axis);

  return (
    <Screen scroll>
      <ScreenHeader
        overline={t('respect.overline')}
        title={t('respect.title')}
        subtitle={t('respect.subtitle')}
      />

      <View style={styles.total}>
        <Text style={styles.totalValue}>{profile.respect}</Text>
        <Text style={styles.totalLabel}>{t('respect.points').toLocaleUpperCase('tr')}</Text>
      </View>

      <View style={styles.section}>
        <Overline>{t('respect.badgesOverline')}</Overline>
        {badges.map((row) => (
          <View key={row.badge} style={[styles.badge, row.earned && styles.badgeEarned]}>
            <View style={[styles.mark, row.earned && styles.markEarned]} />
            <View style={styles.badgeText}>
              <Text style={[styles.badgeName, row.earned && styles.badgeNameEarned]}>
                {t(`respect.badge.${row.badge}.name`)}
              </Text>
              <Text style={styles.badgeHow}>
                {row.earned
                  ? t(`respect.badge.${row.badge}.earned`)
                  : t(`respect.badge.${row.badge}.how`)}
              </Text>
            </View>
            {row.earned ? null : (
              <Text style={styles.badgeCount}>
                {row.have}/{row.need}
              </Text>
            )}
          </View>
        ))}
      </View>

      {/* The default table, and the only one that is always fair: the rider
          against themselves. The club board is a tab away and the public one
          is off until somebody turns it on. */}
      <View style={styles.section}>
        <Overline>{t('respect.monthsOverline')}</Overline>
        <View style={styles.axes}>
          {(['distance', 'smoothness'] as BoardAxis[]).map((option) => (
            <Pressable
              key={option}
              accessibilityRole="button"
              accessibilityState={{ selected: option === axis }}
              onPress={() => setAxis(option)}
              style={[styles.axis, option === axis && styles.axisActive]}
            >
              <Text style={[styles.axisLabel, option === axis && styles.axisLabelActive]}>
                {t(`respect.axis.${option}`)}
              </Text>
            </Pressable>
          ))}
        </View>

        {current ? (
          <StatGrid
            items={[
              {
                label: t('respect.thisMonth'),
                value:
                  axis === 'distance'
                    ? distanceParts(current.distance_m, unit).value
                    : current.smoothness == null
                      ? '—'
                      : String(Math.round(current.smoothness)),
                unit:
                  axis === 'distance' ? distanceParts(current.distance_m, unit).unit : '/100',
              },
              {
                label: t('respect.best'),
                value:
                  best == null
                    ? '—'
                    : axis === 'distance'
                      ? distanceParts(best.distance_m, unit).value
                      : String(Math.round(best.smoothness ?? 0)),
                unit: best == null ? '' : axis === 'distance' ? distanceParts(best.distance_m, unit).unit : '/100',
              },
              { label: t('respect.rides'), value: String(current.rides) },
              {
                label: t('respect.change'),
                value: delta == null ? '—' : `${delta > 0 ? '+' : ''}${Math.round(delta * 100)}`,
                unit: delta == null ? '' : '%',
              },
            ]}
          />
        ) : (
          <Text style={styles.hint}>{t('respect.noMonths')}</Text>
        )}

        {current && current.excluded_rides > 0 ? (
          <Text style={styles.hint}>
            {t('respect.excluded', { n: current.excluded_rides })}
          </Text>
        ) : null}
      </View>

      <View style={styles.section}>
        <Overline>{t('respect.prefsOverline')}</Overline>

        <View style={styles.pref}>
          <View style={styles.prefText}>
            <Text style={styles.prefName}>{t('respect.novice.title')}</Text>
            <Text style={styles.prefBody}>{t('respect.novice.body')}</Text>
          </View>
          <Switch
            accessibilityLabel={t('respect.novice.title')}
            value={profile.novice}
            onValueChange={toggle('novice')}
            trackColor={{ true: colors.accent, false: colors.disabled }}
          />
        </View>

        <View style={styles.pref}>
          <View style={styles.prefText}>
            <Text style={styles.prefName}>{t('respect.public.title')}</Text>
            <Text style={styles.prefBody}>{t('respect.public.body')}</Text>
          </View>
          <Switch
            accessibilityLabel={t('respect.public.title')}
            value={profile.board_opt_in}
            onValueChange={toggle('board_opt_in')}
            trackColor={{ true: colors.accent, false: colors.disabled }}
          />
        </View>
      </View>

      {/* Last, and complete. A score nobody can account for is a score people
          assume is rigged, so the revoked rows are here too. */}
      <View style={styles.section}>
        <Overline>{t('respect.ledgerOverline')}</Overline>
        {events.length === 0 ? (
          <Text style={styles.hint}>{t('respect.ledgerEmpty')}</Text>
        ) : (
          events.map((event) => (
            <View key={event.id} style={styles.row}>
              <View style={styles.rowText}>
                <Text style={[styles.rowName, event.revoked && styles.rowRevoked]}>
                  {t(`respect.kind.${event.kind}`)}
                </Text>
                <Text style={styles.rowMeta}>
                  {formatDateTime(event.created_at, i18n.language)}
                  {event.revoked ? ` · ${t('respect.revoked')}` : ''}
                </Text>
              </View>
              <Text style={[styles.rowPoints, event.revoked && styles.rowRevoked]}>
                {event.revoked ? '−' : '+'}
                {event.points}
              </Text>
            </View>
          ))
        )}
      </View>

      {errorKey ? <Text style={styles.error}>{t(errorKey)}</Text> : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  total: {
    alignItems: 'center',
    paddingVertical: space.lg,
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    gap: space.xs,
  },
  totalValue: {
    color: colors.accent,
    fontFamily: fonts.monoMedium,
    fontSize: 56,
  },
  totalLabel: {
    color: colors.muted,
    fontFamily: fonts.monoMedium,
    fontSize: 11,
    letterSpacing: 2,
  },
  section: {
    marginTop: space.xl,
    gap: space.sm,
  },
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    minHeight: 56,
    paddingHorizontal: space.md,
    paddingVertical: 12,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  badgeEarned: {
    borderColor: colors.accent,
  },
  mark: {
    width: 10,
    height: 10,
    borderRadius: 2,
    backgroundColor: colors.disabled,
  },
  markEarned: {
    backgroundColor: colors.accent,
  },
  badgeText: {
    flex: 1,
    minWidth: 0,
    gap: 3,
  },
  badgeName: {
    color: colors.muted,
    fontFamily: fonts.sansBold,
    fontSize: 15,
  },
  badgeNameEarned: {
    color: colors.text,
  },
  badgeHow: {
    color: colors.muted,
    fontFamily: fonts.sans,
    fontSize: 13,
    lineHeight: 18,
  },
  badgeCount: {
    color: colors.muted,
    fontFamily: fonts.mono,
    fontSize: 13,
  },
  axes: {
    flexDirection: 'row',
    gap: space.sm,
  },
  axis: {
    flex: 1,
    minHeight: 56,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  axisActive: {
    backgroundColor: colors.accent,
    borderColor: colors.accent,
  },
  axisLabel: {
    color: colors.muted,
    fontFamily: fonts.sansMedium,
    fontSize: 14,
  },
  axisLabelActive: {
    color: colors.bg,
  },
  pref: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    minHeight: 56,
    paddingHorizontal: space.md,
    paddingVertical: 12,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  prefText: {
    flex: 1,
    minWidth: 0,
    gap: 4,
  },
  prefName: {
    color: colors.text,
    fontFamily: fonts.sansBold,
    fontSize: 15,
  },
  prefBody: {
    color: colors.muted,
    fontFamily: fonts.sans,
    fontSize: 13,
    lineHeight: 18,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  rowText: {
    flex: 1,
    minWidth: 0,
    gap: 3,
  },
  rowName: {
    color: colors.text,
    fontFamily: fonts.sansMedium,
    fontSize: 15,
  },
  rowMeta: {
    color: colors.muted,
    fontFamily: fonts.mono,
    fontSize: 12,
  },
  rowPoints: {
    color: colors.accent,
    fontFamily: fonts.monoMedium,
    fontSize: 16,
  },
  rowRevoked: {
    color: colors.muted,
    textDecorationLine: 'line-through',
  },
  hint: {
    color: colors.muted,
    fontFamily: fonts.sans,
    fontSize: type.caption,
    lineHeight: 19,
  },
  wait: {
    color: colors.muted,
    fontSize: type.body,
    textAlign: 'center',
    paddingTop: space.xxl,
  },
  error: {
    color: colors.danger,
    fontFamily: fonts.sans,
    fontSize: type.caption,
    marginTop: space.md,
  },
});
