import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { RouteMap } from '@/components/ride/RouteMap';
import { Button } from '@/components/ui/Button';
import { Screen } from '@/components/ui/Screen';
import { Overline, ScreenHeader } from '@/components/ui/ScreenHeader';
import { StatGrid } from '@/components/ui/StatGrid';
import { getHistory, type HistoryDetail } from '@/lib/api';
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
  const [detail, setDetail] = useState<HistoryDetail | null>(null);
  const [errorKey, setErrorKey] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const loaded = await getHistory(await requireToken(), id);
        if (!cancelled) {
          setDetail(loaded);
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

const styles = StyleSheet.create({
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
