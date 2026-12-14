import { useCallback, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { RouteMap } from '@/components/ride/RouteMap';
import { Button } from '@/components/ui/Button';
import { Screen } from '@/components/ui/Screen';
import { Overline, ScreenHeader } from '@/components/ui/ScreenHeader';
import { deleteSegment, getSegment, type SegmentBoard } from '@/lib/api';
import { formatDateTime, formatDistance } from '@/lib/format';
import { rideErrorKey } from '@/lib/ride-errors';
import {
  bestPass,
  excludedPasses,
  segmentPlace,
  sortSegmentBoard,
  type SegmentScope,
} from '@/lib/segments';
import { requireToken } from '@/lib/session';
import { useAuthStore } from '@/store/auth';
import { colors, fonts, radius, space, type } from '@/theme/tokens';

/**
 * One road, and the table it has.
 *
 * The table is smoothness and there is no second tab holding a time. The
 * competitor's version of this screen ranks the same bends by how quickly
 * people got through them and pushes a notification when somebody takes the
 * top spot; that is a race on a public road with an app keeping score, and it
 * ends with a funeral and a delisting.
 *
 * "Kendi geçişlerin" is the tab it opens on, always. The club is second and
 * the public one is last and opt-in, which is the same order and the same
 * consent the monthly board uses.
 */
export default function SegmentBoardScreen() {
  const { t, i18n } = useTranslation();
  const { id } = useLocalSearchParams<{ id: string }>();
  const unit = useAuthStore((state) => state.profile?.unit_system ?? 'metric');
  const selfId = useAuthStore((state) => state.profile?.id ?? '');

  const [scope, setScope] = useState<SegmentScope>('me');
  const [reverse, setReverse] = useState(false);
  const [board, setBoard] = useState<SegmentBoard | null>(null);
  const [errorKey, setErrorKey] = useState<string | null>(null);

  useFocusEffect(
    useCallback(() => {
      void (async () => {
        try {
          const loaded = await getSegment(await requireToken(), id, { scope, reverse });
          setBoard(loaded);
          setErrorKey(null);
        } catch (error) {
          setErrorKey(rideErrorKey(error));
        }
      })();
    }, [id, scope, reverse]),
  );

  if (!board) {
    return (
      <Screen>
        <ScreenHeader title={t('segments.title')} />
        <Text style={styles.hint}>{errorKey ? t(errorKey) : t('common.loading')}</Text>
      </Screen>
    );
  }

  const segment = board.segment;
  const scopes: SegmentScope[] = segment.club_id ? ['me', 'club', 'public'] : ['me', 'public'];
  const ranked = sortSegmentBoard(board.entries);
  const place = segmentPlace(board.entries, selfId);
  const excluded = excludedPasses(board.entries);
  const best = bestPass(board.mine);

  return (
    <Screen scroll>
      <ScreenHeader
        overline={formatDistance(segment.length_m, unit)}
        title={segment.name}
        subtitle={t('segments.boardSubtitle')}
      />

      {segment.points.length > 1 ? (
        <View style={styles.mapCard}>
          <RouteMap
            route={segment.points.map((p) => ({ lat: p.lat, lng: p.lng, ts: '' }))}
            events={[]}
          />
        </View>
      ) : null}

      {/* Which way round. Two directions of a mountain road are two roads,
          and ranking a descent against a climb is something nobody would
          accept — so they are two tables rather than one. */}
      <View style={styles.tabs}>
        {[false, true].map((option) => (
          <Pressable
            key={String(option)}
            accessibilityRole="button"
            accessibilityState={{ selected: option === reverse }}
            onPress={() => setReverse(option)}
            style={[styles.tab, option === reverse && styles.tabActive]}
          >
            <Text style={[styles.tabLabel, option === reverse && styles.tabLabelActive]}>
              {t(option ? 'segments.direction.reverse' : 'segments.direction.forward')}
            </Text>
          </Pressable>
        ))}
      </View>

      <View style={styles.tabs}>
        {scopes.map((option) => (
          <Pressable
            key={option}
            accessibilityRole="button"
            accessibilityState={{ selected: option === scope }}
            onPress={() => setScope(option)}
            style={[styles.tab, option === scope && styles.tabActive]}
          >
            <Text style={[styles.tabLabel, option === scope && styles.tabLabelActive]}>
              {t(`segments.scope.${option}`)}
            </Text>
          </Pressable>
        ))}
      </View>

      <Text style={styles.hint}>{t('segments.aboutSmoothness')}</Text>
      {scope === 'public' ? <Text style={styles.hint}>{t('segments.publicNote')}</Text> : null}

      {scope === 'me' ? (
        <View style={styles.section}>
          <Overline>{t('segments.myPassesOverline', { n: board.mine.length })}</Overline>
          {best?.smoothness != null ? (
            <View style={styles.you}>
              <Text style={styles.youLabel}>{t('segments.myBest')}</Text>
              <Text style={styles.youValue}>{t('segments.outOf', { score: best.smoothness })}</Text>
            </View>
          ) : null}
          {board.mine.length === 0 ? (
            <Text style={styles.hint}>{t('segments.notRiddenYet')}</Text>
          ) : (
            board.mine.map((pass) => (
              <Pressable
                key={pass.id}
                accessibilityRole="button"
                onPress={() => router.push(`/(app)/history/${pass.ride_id}`)}
                style={styles.row}
              >
                <View style={styles.rowText}>
                  <Text style={styles.name}>
                    {formatDateTime(pass.entered_at, i18n.language)}
                  </Text>
                  <Text style={styles.meta} numberOfLines={1}>
                    {pass.over_limit
                      ? t('segments.note.overLimit')
                      : pass.had_gap
                        ? t('segments.gapMeta')
                        : t('segments.harshMeta', { n: pass.harsh_events })}
                  </Text>
                </View>
                <Text style={[styles.value, pass.over_limit && styles.valueMuted]}>
                  {pass.over_limit || pass.smoothness == null
                    ? '—'
                    : t('segments.outOf', { score: pass.smoothness })}
                </Text>
              </Pressable>
            ))
          )}
        </View>
      ) : (
        <View style={styles.section}>
          <Overline>{t('segments.ridersOverline', { n: ranked.length })}</Overline>
          {place != null ? (
            <View style={styles.you}>
              <Text style={styles.youLabel}>{t('board.you')}</Text>
              <Text style={styles.youValue}>{t('board.place', { n: place })}</Text>
            </View>
          ) : null}
          {ranked.length === 0 ? (
            <Text style={styles.hint}>{t('segments.boardEmpty')}</Text>
          ) : (
            ranked.map((entry, index) => (
              <View
                key={entry.user_id}
                style={[styles.row, entry.user_id === selfId && styles.rowSelf]}
              >
                <Text style={styles.rank}>{entry.best == null ? '—' : index + 1}</Text>
                <View style={styles.rowText}>
                  <Text style={styles.name} numberOfLines={1}>
                    {entry.display_name || entry.username}
                    {entry.novice ? ` · ${t('board.novice')}` : ''}
                  </Text>
                  <Text style={styles.meta} numberOfLines={1}>
                    {t('segments.passCount', { n: entry.passes })}
                  </Text>
                </View>
                <Text style={styles.value}>
                  {entry.best == null ? '—' : t('segments.outOf', { score: entry.best })}
                </Text>
              </View>
            ))
          )}
          {excluded > 0 ? (
            <Text style={styles.hint}>{t('segments.excluded', { n: excluded })}</Text>
          ) : null}
        </View>
      )}

      {errorKey ? <Text style={styles.error}>{t(errorKey)}</Text> : null}

      {segment.mine ? (
        <View style={styles.actions}>
          <Button
            label={t('segments.delete')}
            variant="secondary"
            onPress={() => void remove(id, setErrorKey)}
          />
        </View>
      ) : null}
    </Screen>
  );
}

async function remove(id: string, onError: (key: string | null) => void): Promise<void> {
  try {
    await deleteSegment(await requireToken(), id);
    router.back();
  } catch (error) {
    onError(rideErrorKey(error));
  }
}

const styles = StyleSheet.create({
  mapCard: {
    height: 180,
    borderRadius: radius.md,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: colors.border,
    marginBottom: space.lg,
  },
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
  rowSelf: {
    borderColor: colors.accent,
  },
  rank: {
    width: 24,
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
  valueMuted: {
    color: colors.muted,
  },
  actions: {
    marginTop: space.xl,
    gap: space.sm,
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
