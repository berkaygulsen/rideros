import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';
import { router, useLocalSearchParams } from 'expo-router';
import * as Sharing from 'expo-sharing';
import { useTranslation } from 'react-i18next';

import { RideCard } from '@/components/ride/RideCard';
import { RouteMap } from '@/components/ride/RouteMap';
import { Button } from '@/components/ui/Button';
import { Screen } from '@/components/ui/Screen';
import { Overline, ScreenHeader } from '@/components/ui/ScreenHeader';
import { StatGrid } from '@/components/ui/StatGrid';
import {
  getHistory,
  getRideSegments,
  getRideTelemetry,
  listRecordings,
  type HistoryDetail,
  type RideSegmentPass,
  type RideTelemetry,
} from '@/lib/api';
import { fromSamples, toCSV } from '@/lib/blackbox';
import { rideFeedback } from '@/lib/respect';
import { passNote } from '@/lib/segments';
import { scoreBand } from '@/lib/score';
import {
  distanceParts,
  formatDateTime,
  formatDistance,
  formatDuration,
  speedParts,
} from '@/lib/format';
import { maxSpeed } from '@/lib/group';
import { rideErrorKey } from '@/lib/ride-errors';
import { requireToken } from '@/lib/session';
import { useAuthStore } from '@/store/auth';
import { colors, fonts, radius, space, type } from '@/theme/tokens';

export default function HistoryDetailScreen() {
  const { t, i18n } = useTranslation();
  const { id } = useLocalSearchParams<{ id: string }>();
  const unit = useAuthStore((state) => state.profile?.unit_system ?? 'metric');
  const novice = useAuthStore((state) => state.profile?.novice ?? false);
  const [detail, setDetail] = useState<HistoryDetail | null>(null);
  const [tele, setTele] = useState<RideTelemetry | null>(null);
  const [passes, setPasses] = useState<RideSegmentPass[]>([]);
  const [errorKey, setErrorKey] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const token = await requireToken();
        const loaded = await getHistory(token, id);
        if (!cancelled) {
          setDetail(loaded);
        }
        // Separate from the ride itself, and allowed to fail on its own: a
        // ride from before this feature has no telemetry and that is not an
        // error, it is a ride with no score.
        const telemetry = await getRideTelemetry(token, id).catch(() => null);
        if (!cancelled) {
          setTele(telemetry);
        }
        // Same treatment: a ride that went through no named road has no
        // passes, which is not an error and must not blank the summary.
        const through = await getRideSegments(token, id).catch(() => ({ passes: [] }));
        if (!cancelled) {
          setPasses(through.passes);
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
  }, [id]);

  if (!detail) {
    return (
      <Screen>
        <ScreenHeader title={t('history.title')} />
        <Text style={styles.wait}>{errorKey ? t(errorKey) : t('common.loading')}</Text>
      </Screen>
    );
  }

  const myDuration = detail.sessions.reduce((max, s) => Math.max(max, s.duration_s), 0);
  const distance = distanceParts(detail.distance_m, unit);
  // Average over the time actually spent riding, not wall clock.
  const average = speedParts(
    myDuration > 0 ? detail.distance_m / myDuration : undefined,
    unit,
  );
  const top = speedParts(maxSpeed(detail.route), unit);
  // The one sentence at the top of the telemetry block. A rider who has
  // marked themselves new gets the encouraging version and never the count of
  // what they did wrong; everyone else gets the count they did not opt out of.
  const feedback = rideFeedback(
    novice ? 'novice' : 'standard',
    tele?.score ?? null,
    (tele?.harsh_brakes ?? 0) + (tele?.harsh_accels ?? 0),
  );
  const maxLean = Math.max(tele?.max_lean_left_deg ?? 0, tele?.max_lean_right_deg ?? 0);

  return (
    <Screen scroll>
      <ScreenHeader
        overline={t('history.finished', {
          date: formatDateTime(detail.ride.ended_at, i18n.language),
        }).toLocaleUpperCase(i18n.language)}
        title={detail.ride.title}
      />

      {(detail.route?.length ?? 0) > 0 ? (
        <View style={styles.mapCard}>
          <RouteMap route={detail.route} events={detail.events} />
        </View>
      ) : null}

      <StatGrid
        items={[
          { label: t('history.duration'), value: formatDuration(myDuration, i18n.language) },
          { label: t('history.distance'), value: distance.value, unit: distance.unit },
          { label: t('history.average'), value: average.value, unit: average.unit },
          { label: t('history.top'), value: top.value, unit: top.unit },
        ]}
      />

      {errorKey ? <Text style={styles.error}>{t(errorKey)}</Text> : null}

      <View style={styles.section}>
        <Overline>{t('history.ridersOverline', { n: detail.sessions.length })}</Overline>
        {detail.sessions.map((session) => (
          <View key={session.user_id} style={styles.row}>
            <View style={styles.avatar}>
              <Text style={styles.initials}>
                {(session.display_name || session.username).slice(0, 2).toLocaleUpperCase('tr')}
              </Text>
            </View>
            <Text style={styles.rowName} numberOfLines={1}>
              {session.display_name || session.username}
            </Text>
            <Text style={styles.rowMeta}>{formatDistance(session.distance_m, unit)}</Text>
          </View>
        ))}
      </View>

      {detail.events.length > 0 ? (
        <View style={styles.section}>
          <Overline>{t('history.events')}</Overline>
          {detail.events.map((event) => (
            <View key={event.id} style={styles.row}>
              <Text style={styles.rowName} numberOfLines={1}>
                {t(`history.event.${event.type}`, { defaultValue: event.type })}
                {event.display_name ? ` · ${event.display_name}` : ''}
              </Text>
              <Text style={styles.rowMeta}>{formatDateTime(event.created_at, i18n.language)}</Text>
            </View>
          ))}
        </View>
      ) : null}

      {/* How the ride was ridden, not just how far. Absent on a ride from
          before this feature and on one too short to say anything about --
          both of which read as nothing rather than as a zero, which would
          look like the worst ride ever recorded. */}
      {tele?.score != null ? (
        <View style={styles.section}>
          <Overline>{t('telemetry.score')}</Overline>
          {/* What the rider did, never what they failed to do. Nobody learns
              to ride better from a phone that tells them off at a petrol
              station, and a new rider learns least of all. */}
          <Text style={styles.hint}>{t(feedback.key, feedback.params)}</Text>
          <View style={styles.row}>
            <Text style={styles.rowName}>
              {t(`telemetry.band${bandLabel(scoreBand(tele.score))}`)}
            </Text>
            <Text style={styles.rowMeta}>{t('telemetry.scoreOf', { score: tele.score })}</Text>
          </View>
          <View style={styles.row}>
            <Text style={styles.rowName}>{t('telemetry.harshBrakes')}</Text>
            <Text style={styles.rowMeta}>{tele.harsh_brakes ?? 0}</Text>
          </View>
          <View style={styles.row}>
            <Text style={styles.rowName}>{t('telemetry.harshAccels')}</Text>
            <Text style={styles.rowMeta}>{tele.harsh_accels ?? 0}</Text>
          </View>
          {tele.max_lean_left_deg != null || tele.max_lean_right_deg != null ? (
            <View style={styles.row}>
              <Text style={styles.rowName}>{t('telemetry.maxLean')}</Text>
              <Text style={styles.rowMeta}>
                {t('telemetry.left')} {Math.round(tele.max_lean_left_deg ?? 0)}° ·{' '}
                {t('telemetry.right')} {Math.round(tele.max_lean_right_deg ?? 0)}°
              </Text>
            </View>
          ) : null}
        </View>
      ) : null}

      {/* The named roads this ride went through, and how smoothly. Never how
          quickly: the server does not store when a pass ended, so there is no
          time here to show even if somebody wanted one. */}
      <View style={styles.section}>
        <Overline>{t('segments.onThisRide')}</Overline>
        {passes.length === 0 ? (
          <Text style={styles.hint}>{t('segments.noneOnThisRide')}</Text>
        ) : (
          passes.map((pass) => {
            const note = passNote(pass);
            return (
              <Pressable
                key={pass.id}
                accessibilityRole="button"
                onPress={() => router.push(`/(app)/segments/${pass.segment_id}`)}
                style={styles.row}
              >
                <View style={styles.passText}>
                  <Text style={styles.rowName} numberOfLines={1}>
                    {pass.segment_name}
                    {pass.reverse ? ` · ${t('segments.direction.reverse')}` : ''}
                  </Text>
                  <Text style={styles.passNote} numberOfLines={2}>
                    {t(note.key, note.params)}
                  </Text>
                </View>
                <Text style={styles.rowMeta}>
                  {pass.over_limit || pass.smoothness == null
                    ? '—'
                    : t('segments.outOf', { score: pass.smoothness })}
                </Text>
              </Pressable>
            );
          })
        )}
        {(detail.route?.length ?? 0) > 1 ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => router.push(`/(app)/segments/new?ride=${id}`)}
            style={styles.export}
          >
            <Text style={styles.exportLabel}>{t('segments.makeFromRide')}</Text>
          </Pressable>
        ) : null}
      </View>

      <View style={styles.section}>
        <Overline>{t('telemetry.blackBox')}</Overline>
        <Text style={styles.hint}>{t('telemetry.blackBoxHint')}</Text>
        <View style={styles.row}>
          <Pressable
            accessibilityRole="button"
            onPress={() => void exportBox(id, 'csv', setErrorKey)}
            style={styles.export}
          >
            <Text style={styles.exportLabel}>{t('telemetry.exportCsv')}</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            onPress={() => void exportBox(id, 'json', setErrorKey)}
            style={styles.export}
          >
            <Text style={styles.exportLabel}>{t('telemetry.exportJson')}</Text>
          </Pressable>
        </View>
      </View>

      {/* The Sunday-evening card. Above the exports because this is the one
          thing on the screen that leaves the phone and is read by strangers,
          and it carries no speed of any kind. */}
      <View style={styles.section}>
        <Overline>{t('card.overline')}</Overline>
        <RideCard
          onError={setErrorKey}
          input={{
            title: detail.ride.title,
            distance: formatDistance(detail.distance_m, unit),
            duration: formatDuration(myDuration, i18n.language),
            leanDeg: maxLean > 0 ? maxLean : null,
            riders: detail.sessions.length,
            date: formatDateTime(detail.ride.ended_at, i18n.language),
            route: detail.route ?? [],
          }}
        />
      </View>

      <View style={styles.actions}>
        <Button
          label={t('history.exportGpx')}
          variant="secondary"
          onPress={() => router.push(`/(app)/gpx/${id}`)}
        />
      </View>
    </Screen>
  );
}

/** 'smooth' -> 'Smooth', so the band lines up with the i18n key it names. */
function bandLabel(band: string): string {
  return band.charAt(0).toUpperCase() + band.slice(1);
}

/**
 * Writes the black box out as something an adjuster or a lawyer can open.
 *
 * CSV first, because the person who ends up reading this has Excel and an
 * insurance claim rather than a JSON viewer. JSON second, for whoever wants
 * every field exactly as it was recorded.
 */
async function exportBox(
  rideId: string,
  format: 'csv' | 'json',
  onError: (key: string | null) => void,
): Promise<void> {
  try {
    const { recordings } = await listRecordings(await requireToken(), rideId);
    if (recordings.length === 0) {
      onError('telemetry.exportEmpty');
      return;
    }
    // The newest is the one that matters: a ride with two recordings had two
    // alerts, and the second is the one somebody is asking about.
    const frames = fromSamples(recordings[0].samples);
    const body = format === 'csv' ? toCSV(frames) : JSON.stringify(frames, null, 2);
    const name = `rideros-blackbox-${rideId.slice(0, 8)}.${format}`;
    // The share sheet hands over a file, not a string, so it goes to the
    // cache first -- this is a copy the rider re-exports, not a document.
    const uri = `${FileSystem.cacheDirectory ?? ''}${name}`;
    await FileSystem.writeAsStringAsync(uri, body);
    if (await Sharing.isAvailableAsync()) {
      await Sharing.shareAsync(uri, {
        mimeType: format === 'csv' ? 'text/csv' : 'application/json',
        UTI: format === 'csv' ? 'public.comma-separated-values-text' : 'public.json',
      });
    }
    onError(null);
  } catch {
    onError('errors.generic');
  }
}

const styles = StyleSheet.create({
  hint: {
    color: colors.muted,
    fontFamily: fonts.sans,
    fontSize: type.caption,
    lineHeight: 19,
    marginBottom: space.sm,
  },
  export: {
    flex: 1,
    minHeight: 56,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  exportLabel: {
    color: colors.text,
    fontFamily: fonts.sansBold,
    fontSize: 15,
  },
  mapCard: {
    height: 180,
    borderRadius: radius.md,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: colors.border,
    marginBottom: space.lg,
  },
  section: {
    gap: space.sm,
    marginTop: space.lg,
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
  avatar: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: colors.surfaceRaised,
    alignItems: 'center',
    justifyContent: 'center',
  },
  initials: {
    color: colors.muted,
    fontFamily: fonts.monoMedium,
    fontSize: 13,
  },
  rowName: {
    flex: 1,
    minWidth: 0,
    color: colors.text,
    fontFamily: fonts.sansBold,
    fontSize: 14,
  },
  rowMeta: {
    color: colors.muted,
    fontFamily: fonts.mono,
    fontSize: 13,
  },
  passText: {
    flex: 1,
    minWidth: 0,
    gap: 3,
  },
  passNote: {
    color: colors.muted,
    fontFamily: fonts.sans,
    fontSize: 12,
    lineHeight: 17,
  },
  actions: {
    marginTop: space.lg,
    gap: space.sm,
  },
  wait: {
    color: colors.muted,
    fontFamily: fonts.sans,
    fontSize: type.body,
  },
  error: {
    color: colors.danger,
    fontFamily: fonts.sans,
    fontSize: type.caption,
    marginTop: space.md,
  },
});
