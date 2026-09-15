import { useCallback, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import * as Sharing from 'expo-sharing';
import { useTranslation } from 'react-i18next';

import { Button } from '@/components/ui/Button';
import { Screen } from '@/components/ui/Screen';
import { Overline, ScreenHeader } from '@/components/ui/ScreenHeader';
import { getHistory, getRideGPX, type HistoryDetail } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { isProError, rideErrorKey } from '@/lib/ride-errors';
import { requireToken } from '@/lib/session';
import { colors, fonts, radius, space, type } from '@/theme/tokens';

type Stage = 'idle' | 'working' | 'ready' | 'failed';

/** Rough bytes per trackpoint in the server's GPX, for a size before download. */
const BYTES_PER_POINT = 120;

export default function GpxExportScreen() {
  const { t, i18n } = useTranslation();
  const { id } = useLocalSearchParams<{ id: string }>();

  const [detail, setDetail] = useState<HistoryDetail | null>(null);
  const [stage, setStage] = useState<Stage>('idle');
  const [progress, setProgress] = useState(0);
  const [file, setFile] = useState<{ uri: string; name: string } | null>(null);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [needsPro, setNeedsPro] = useState(false);

  useFocusEffect(
    useCallback(() => {
      void (async () => {
        try {
          setDetail(await getHistory(await requireToken(), id));
        } catch (error) {
          setErrorKey(rideErrorKey(error));
        }
      })();
    }, [id]),
  );

  const run = () => {
    if (stage === 'ready' && file) {
      void share(file);
      return;
    }
    setStage('working');
    setProgress(0.1);
    setErrorKey(null);
    setNeedsPro(false);
    void (async () => {
      try {
        const token = await requireToken();
        setProgress(0.35);
        const { body, filename } = await getRideGPX(token, id);
        setProgress(0.7);
        // The share sheet hands over a file, not a string, so it goes to disk
        // first — in the cache, because this is a copy the rider re-exports.
        const uri = `${FileSystem.cacheDirectory ?? ''}${filename}`;
        await FileSystem.writeAsStringAsync(uri, body);
        setProgress(1);
        setFile({ uri, name: filename });
        setStage('ready');
      } catch (error) {
        setNeedsPro(isProError(error));
        setErrorKey(rideErrorKey(error));
        setStage('failed');
        setProgress(0);
      }
    })();
  };

  const share = async (target: { uri: string; name: string }) => {
    if (!(await Sharing.isAvailableAsync())) {
      setErrorKey('errors.generic');
      return;
    }
    await Sharing.shareAsync(target.uri, {
      mimeType: 'application/gpx+xml',
      dialogTitle: target.name,
    });
  };

  const points = detail?.route?.length ?? 0;
  const tone =
    stage === 'ready' ? colors.success : stage === 'failed' ? colors.danger : colors.accent;

  return (
    <Screen scroll>
      <ScreenHeader
        overline={
          detail
            ? `${detail.ride.title} · ${formatDateTime(detail.ride.ended_at, i18n.language)}`
            : ' '
        }
        title={t('gpx.title')}
      />

      <View style={[styles.card, { borderColor: stage === 'idle' ? colors.border : tone }]}>
        <View style={styles.cardTop}>
          <View style={styles.badge}>
            <Text style={styles.badgeLabel}>GPX</Text>
          </View>
          <View style={styles.cardText}>
            <Text style={styles.filename} numberOfLines={1}>
              {file?.name ?? t('gpx.pendingName')}
            </Text>
            <Text style={styles.meta}>
              {t('gpx.meta', {
                points,
                size: Math.max(1, Math.round((points * BYTES_PER_POINT) / 1024)),
              })}
            </Text>
          </View>
          <Text style={[styles.state, { color: tone }]}>
            {t(`gpx.state.${stage}`).toLocaleUpperCase('tr')}
          </Text>
        </View>
        <View style={styles.track}>
          <View style={[styles.fill, { width: `${progress * 100}%`, backgroundColor: tone }]} />
        </View>
      </View>

      {errorKey ? <Text style={styles.error}>{t(errorKey)}</Text> : null}

      {needsPro ? (
        <Button label={t('paywall.open')} onPress={() => router.push('/(app)/paywall')} />
      ) : (
        <Pressable
          accessibilityRole="button"
          disabled={stage === 'working' || points === 0}
          onPress={run}
          style={({ pressed }) => [
            styles.cta,
            pressed && styles.ctaPressed,
            (stage === 'working' || points === 0) && styles.ctaDisabled,
          ]}
        >
          <Text style={styles.ctaLabel}>
            {t(stage === 'ready' ? 'gpx.share' : 'gpx.prepare')}
          </Text>
        </Pressable>
      )}

      <View style={styles.noteWrap}>
        <Overline>{t('gpx.aboutOverline')}</Overline>
        <View style={styles.note}>
          <View style={styles.mark} />
          <Text style={styles.noteText}>{t('gpx.about')}</Text>
        </View>
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  card: {
    padding: space.md,
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    borderWidth: 1,
    gap: 12,
  },
  cardTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
  },
  badge: {
    width: 48,
    height: 48,
    borderRadius: radius.sm,
    backgroundColor: colors.surfaceRaised,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeLabel: {
    color: colors.text,
    fontFamily: fonts.monoMedium,
    fontSize: 11,
  },
  cardText: {
    flex: 1,
    minWidth: 0,
    gap: space.xs,
  },
  filename: {
    color: colors.text,
    fontFamily: fonts.sansBold,
    fontSize: 15,
  },
  meta: {
    color: colors.muted,
    fontFamily: fonts.mono,
    fontSize: 12,
  },
  state: {
    fontFamily: fonts.mono,
    fontSize: 12,
  },
  track: {
    height: 6,
    borderRadius: 3,
    backgroundColor: colors.surfaceRaised,
    overflow: 'hidden',
  },
  fill: {
    height: '100%',
    borderRadius: 3,
  },
  cta: {
    minHeight: 56,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.md,
    backgroundColor: colors.accent,
    marginTop: space.md,
  },
  ctaPressed: {
    backgroundColor: colors.accentPressed,
  },
  ctaDisabled: {
    backgroundColor: colors.disabled,
  },
  ctaLabel: {
    color: colors.bg,
    fontFamily: fonts.sansBold,
    fontSize: type.body,
  },
  noteWrap: {
    marginTop: space.xl,
    gap: space.sm,
  },
  note: {
    flexDirection: 'row',
    gap: space.md,
    padding: space.md,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceRaised,
    borderWidth: 1,
    borderColor: colors.border,
  },
  mark: {
    width: 8,
    height: 8,
    borderRadius: 2,
    backgroundColor: colors.accent,
    marginTop: 5,
  },
  noteText: {
    flex: 1,
    color: colors.muted,
    fontFamily: fonts.sans,
    fontSize: 13,
    lineHeight: 19,
  },
  error: {
    color: colors.danger,
    fontFamily: fonts.sans,
    fontSize: type.caption,
    marginTop: space.md,
  },
});
