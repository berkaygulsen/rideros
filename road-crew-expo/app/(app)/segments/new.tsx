import { useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { RouteMap } from '@/components/ride/RouteMap';
import { Button } from '@/components/ui/Button';
import { Screen } from '@/components/ui/Screen';
import { Overline, ScreenHeader } from '@/components/ui/ScreenHeader';
import { TextField } from '@/components/ui/TextField';
import {
  createSegment,
  getHistory,
  listClubs,
  type ClubSummary,
  type TrackPoint,
  type SegmentVisibility,
} from '@/lib/api';
import { formatDistance } from '@/lib/format';
import { routeLengthM } from '@/lib/group';
import { rideErrorKey } from '@/lib/ride-errors';
import {
  clampRange,
  lengthState,
  SEGMENT_MAX_M,
  SEGMENT_MIN_M,
  stepFor,
} from '@/lib/segments';
import { requireToken } from '@/lib/session';
import { useAuthStore } from '@/store/auth';
import { colors, fonts, hitTarget, radius, space, type } from '@/theme/tokens';

/**
 * Turning part of a ride into a named road.
 *
 * The only way a segment gets made in this product. No map provider is asked,
 * no file is imported and no coordinates are typed: a segment is a piece of
 * road somebody rode, which keeps the whole feature honest and means nobody
 * can plant one down a motorway slip road they have never seen.
 *
 * The two ends move in steps rather than on a slider, because this screen is
 * used at a petrol station with gloves on and a slider is a precision target.
 */
export default function NewSegmentScreen() {
  const { t } = useTranslation();
  const { ride } = useLocalSearchParams<{ ride: string }>();
  const unit = useAuthStore((state) => state.profile?.unit_system ?? 'metric');

  const [route, setRoute] = useState<TrackPoint[]>([]);
  const [range, setRange] = useState({ from: 0, to: 0 });
  const [name, setName] = useState('');
  const [visibility, setVisibility] = useState<SegmentVisibility>('private');
  const [clubs, setClubs] = useState<ClubSummary[]>([]);
  const [clubId, setClubId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [errorKey, setErrorKey] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const token = await requireToken();
        const detail = await getHistory(token, ride);
        if (cancelled) {
          return;
        }
        setRoute(detail.route);
        setRange({ from: 0, to: detail.route.length });
        setName(detail.ride.title);
        // The club list is allowed to fail on its own: a rider with no clubs
        // still gets the other two choices.
        const mine = await listClubs(token).catch(() => ({ clubs: [] }));
        if (!cancelled) {
          setClubs(mine.clubs);
        }
      } catch (error) {
        if (!cancelled) {
          setErrorKey(rideErrorKey(error));
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [ride]);

  const slice = useMemo(() => route.slice(range.from, range.to), [route, range]);
  const metres = useMemo(() => routeLengthM(slice), [slice]);
  const state = lengthState(metres);
  const step = stepFor(route.length);

  const move = (which: 'from' | 'to', by: number) =>
    setRange((current) =>
      clampRange(
        which === 'from' ? current.from + by : current.from,
        which === 'to' ? current.to + by : current.to,
        route.length,
      ),
    );

  const ready =
    state === 'ok' && name.trim().length > 0 && (visibility !== 'club' || clubId != null);

  return (
    <Screen scroll>
      <ScreenHeader title={t('segments.newTitle')} subtitle={t('segments.newSubtitle')} />

      {slice.length > 1 ? (
        <View style={styles.mapCard}>
          <RouteMap route={slice} events={[]} />
        </View>
      ) : null}

      <View style={styles.lengthRow}>
        <Text style={styles.lengthLabel}>{t('segments.selected')}</Text>
        <Text style={[styles.lengthValue, state !== 'ok' && styles.lengthBad]}>
          {formatDistance(Math.round(metres), unit)}
        </Text>
      </View>
      {state === 'short' ? (
        <Text style={styles.hint}>
          {t('segments.tooShort', { km: Math.round(SEGMENT_MIN_M / 1000) })}
        </Text>
      ) : null}
      {state === 'long' ? (
        <Text style={styles.hint}>
          {t('segments.tooLong', { km: Math.round(SEGMENT_MAX_M / 1000) })}
        </Text>
      ) : null}

      <View style={styles.section}>
        <Overline>{t('segments.start')}</Overline>
        <View style={styles.stepper}>
          <Stepper label="−" onPress={() => move('from', -step)} />
          <Stepper label="+" onPress={() => move('from', step)} />
        </View>
        <Overline>{t('segments.end')}</Overline>
        <View style={styles.stepper}>
          <Stepper label="−" onPress={() => move('to', -step)} />
          <Stepper label="+" onPress={() => move('to', step)} />
        </View>
      </View>

      <View style={styles.section}>
        <TextField
          label={t('segments.name')}
          value={name}
          onChangeText={setName}
          autoCapitalize="sentences"
          placeholder={t('segments.namePlaceholder')}
        />
      </View>

      <View style={styles.section}>
        <Overline>{t('segments.whoSees')}</Overline>
        <View style={styles.tabs}>
          {(['private', 'club', 'public'] as SegmentVisibility[])
            .filter((option) => option !== 'club' || clubs.length > 0)
            .map((option) => (
              <Pressable
                key={option}
                accessibilityRole="button"
                accessibilityState={{ selected: option === visibility }}
                onPress={() => {
                  setVisibility(option);
                  if (option !== 'club') {
                    setClubId(null);
                  }
                }}
                style={[styles.tab, option === visibility && styles.tabActive]}
              >
                <Text
                  style={[styles.tabLabel, option === visibility && styles.tabLabelActive]}
                >
                  {t(`segments.visibility.${option}`)}
                </Text>
              </Pressable>
            ))}
        </View>
        <Text style={styles.hint}>{t(`segments.visibilityAbout.${visibility}`)}</Text>
        {visibility === 'club'
          ? clubs.map((club) => (
              <Pressable
                key={club.id}
                accessibilityRole="button"
                accessibilityState={{ selected: club.id === clubId }}
                onPress={() => setClubId(club.id)}
                style={[styles.row, club.id === clubId && styles.rowSelected]}
              >
                <Text style={styles.name} numberOfLines={1}>
                  {club.name}
                </Text>
              </Pressable>
            ))
          : null}
      </View>

      {errorKey ? <Text style={styles.error}>{t(errorKey)}</Text> : null}

      <View style={styles.actions}>
        <Button
          label={t('segments.create')}
          disabled={!ready}
          loading={saving}
          onPress={() => {
            setSaving(true);
            void (async () => {
              try {
                const segment = await createSegment(await requireToken(), {
                  ride_id: ride,
                  name: name.trim(),
                  from: range.from,
                  to: range.to,
                  visibility,
                  ...(clubId ? { club_id: clubId } : {}),
                });
                router.replace(`/(app)/segments/${segment.id}`);
              } catch (error) {
                setErrorKey(rideErrorKey(error));
              } finally {
                setSaving(false);
              }
            })();
          }}
        />
      </View>
    </Screen>
  );
}

function Stepper({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={styles.step}>
      <Text style={styles.stepLabel}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  mapCard: {
    height: 200,
    borderRadius: radius.md,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: colors.border,
    marginBottom: space.md,
  },
  lengthRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: space.md,
    paddingVertical: 14,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceRaised,
  },
  lengthLabel: {
    color: colors.muted,
    fontFamily: fonts.monoMedium,
    fontSize: 11,
    letterSpacing: 1.5,
  },
  lengthValue: {
    color: colors.accent,
    fontFamily: fonts.monoMedium,
    fontSize: 20,
  },
  lengthBad: {
    color: colors.danger,
  },
  section: {
    marginTop: space.lg,
    gap: space.sm,
  },
  stepper: {
    flexDirection: 'row',
    gap: space.sm,
  },
  step: {
    flex: 1,
    minHeight: hitTarget,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  stepLabel: {
    color: colors.text,
    fontFamily: fonts.sansBold,
    fontSize: 22,
  },
  tabs: {
    flexDirection: 'row',
    gap: space.sm,
  },
  tab: {
    flex: 1,
    minHeight: hitTarget,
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
  row: {
    minHeight: hitTarget,
    justifyContent: 'center',
    paddingHorizontal: space.md,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  rowSelected: {
    borderColor: colors.accent,
  },
  name: {
    color: colors.text,
    fontFamily: fonts.sansMedium,
    fontSize: 15,
  },
  actions: {
    marginTop: space.xl,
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
