import { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';
import { router, useLocalSearchParams } from 'expo-router';
import * as Sharing from 'expo-sharing';
import { useTranslation } from 'react-i18next';

import { RouteMap } from '@/components/ride/RouteMap';
import { Button } from '@/components/ui/Button';
import { Screen } from '@/components/ui/Screen';
import { getHistory, getRideGPX, type HistoryDetail } from '@/lib/api';
import { formatDateTime, formatDistance, formatDuration } from '@/lib/format';
import { isProError, rideErrorKey } from '@/lib/ride-errors';
import { requireToken } from '@/lib/session';
import { useAuthStore } from '@/store/auth';
import { colors, radius, space, type } from '@/theme/tokens';

export default function HistoryDetailScreen() {
  const { t, i18n } = useTranslation();
  const { id } = useLocalSearchParams<{ id: string }>();
  const unit = useAuthStore((state) => state.profile?.unit_system ?? 'metric');
  const [detail, setDetail] = useState<HistoryDetail | null>(null);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [needsPro, setNeedsPro] = useState(false);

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
        <Button label={t('common.back')} variant="ghost" onPress={() => router.back()} />
        <Text style={styles.wait}>{errorKey ? t(errorKey) : t('common.loading')}</Text>
      </Screen>
    );
  }

  const myDuration = detail.sessions.reduce((max, s) => Math.max(max, s.duration_s), 0);

  const onExport = () => {
    setExporting(true);
    setErrorKey(null);
    void (async () => {
      try {
        const { body, filename } = await getRideGPX(await requireToken(), id);
        // Write it out first: the share sheet hands over a file, not a string.
        const target = `${FileSystem.cacheDirectory ?? ''}${filename}`;
        await FileSystem.writeAsStringAsync(target, body);
        if (await Sharing.isAvailableAsync()) {
          await Sharing.shareAsync(target, {
            mimeType: 'application/gpx+xml',
            dialogTitle: filename,
          });
        }
      } catch (error) {
        setNeedsPro(isProError(error));
        setErrorKey(rideErrorKey(error));
      } finally {
        setExporting(false);
      }
    })();
  };

  return (
    <View style={styles.screen}>
      <View style={styles.map}>
        <RouteMap route={detail.route} events={detail.events} />
      </View>

      <ScrollView style={styles.panel} contentContainerStyle={styles.panelContent}>
        <Button label={t('common.back')} variant="ghost" onPress={() => router.back()} />
        <Text style={styles.title}>{detail.ride.title}</Text>
        <Text style={styles.meta}>{formatDateTime(detail.ride.ended_at, i18n.language)}</Text>

        <View style={styles.stats}>
          <Stat label={t('history.distance')} value={formatDistance(detail.distance_m, unit)} />
          <Stat label={t('history.duration')} value={formatDuration(myDuration)} />
          <Stat label={t('history.riders')} value={String(detail.sessions.length)} />
        </View>

        {errorKey ? <Text style={styles.error}>{t(errorKey)}</Text> : null}
        {needsPro ? (
          <Button label={t('paywall.open')} onPress={() => router.push('/(app)/paywall')} />
        ) : (
          <Button
            label={t('history.exportGpx')}
            variant="secondary"
            onPress={onExport}
            loading={exporting}
          />
        )}

        <Text style={styles.section}>{t('history.riders')}</Text>
        {detail.sessions.map((session) => (
          <View key={session.user_id} style={styles.row}>
            <Text style={styles.rowName} numberOfLines={1}>
              {session.display_name || session.username}
            </Text>
            <Text style={styles.rowMeta}>
              {formatDistance(session.distance_m, unit)} · {formatDuration(session.duration_s)}
            </Text>
          </View>
        ))}

        {detail.events.length > 0 ? (
          <>
            <Text style={styles.section}>{t('history.events')}</Text>
            {detail.events.map((event) => (
              <View key={event.id} style={styles.row}>
                <Text style={styles.rowName} numberOfLines={1}>
                  {t(`history.event.${event.type}`, { defaultValue: event.type })}
                  {event.display_name ? ` · ${event.display_name}` : ''}
                </Text>
                <Text style={styles.rowMeta}>
                  {formatDateTime(event.created_at, i18n.language)}
                </Text>
              </View>
            ))}
          </>
        ) : null}
      </ScrollView>
    </View>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.stat}>
      <Text style={styles.statLabel}>{label}</Text>
      <Text style={styles.statValue}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  map: {
    flex: 1,
  },
  panel: {
    maxHeight: '55%',
    borderTopWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.bg,
  },
  panelContent: {
    padding: space.lg,
    gap: space.sm,
    paddingBottom: space.xxl,
  },
  title: {
    color: colors.text,
    fontSize: type.title,
    fontWeight: '800',
  },
  meta: {
    color: colors.muted,
    fontSize: type.caption,
  },
  stats: {
    flexDirection: 'row',
    gap: space.lg,
    paddingVertical: space.md,
  },
  stat: {
    gap: 2,
  },
  statLabel: {
    color: colors.muted,
    fontSize: type.caption,
  },
  statValue: {
    color: colors.text,
    fontSize: type.body,
    fontWeight: '700',
  },
  section: {
    color: colors.text,
    fontSize: type.body,
    fontWeight: '700',
    marginTop: space.md,
  },
  row: {
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    padding: space.md,
    gap: 2,
  },
  rowName: {
    color: colors.text,
    fontSize: type.body,
    fontWeight: '600',
  },
  rowMeta: {
    color: colors.muted,
    fontSize: type.caption,
  },
  error: {
    color: colors.danger,
    fontSize: type.caption,
  },
  wait: {
    color: colors.muted,
    fontSize: type.body,
    textAlign: 'center',
    paddingTop: space.xxl,
  },
});
