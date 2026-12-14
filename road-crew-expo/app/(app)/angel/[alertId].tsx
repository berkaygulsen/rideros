import { useCallback, useState } from 'react';
import { Linking, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { Button } from '@/components/ui/Button';
import { Screen } from '@/components/ui/Screen';
import { ScreenHeader } from '@/components/ui/ScreenHeader';
import { ackSos, viewSosAlert, type SafetyAlert } from '@/lib/api';
import { rideErrorKey } from '@/lib/ride-errors';
import { requireToken } from '@/lib/session';
import { colors, fonts, radius, space, type } from '@/theme/tokens';

/**
 * "Yakınında biri yardım istiyor."
 *
 * Opened from the volunteer push, and the sequence on this screen is the
 * privacy design rather than a UX flourish:
 *
 *   before you answer  — a distance and a direction, from the push payload.
 *                        No coordinates. Not even rounded ones.
 *   after you answer   — the position, because you are going.
 *
 * The server enforces it: the read below returns 404 until this rider has
 * acked, and it keeps returning 404 to the other nineteen volunteers who were
 * woken and did not answer. Nothing on this screen could leak it even if the
 * screen were wrong, which is the point of putting the rule in a WHERE clause.
 *
 * Nobody is obliged to go. The copy says so.
 */
export default function AngelCallScreen() {
  const { t } = useTranslation();
  const params = useLocalSearchParams<{ alertId: string; distance?: string; bearing?: string }>();

  const [alert, setAlert] = useState<SafetyAlert | null>(null);
  const [name, setName] = useState('');
  const [going, setGoing] = useState(false);
  const [errorKey, setErrorKey] = useState<string | null>(null);

  const read = useCallback(async () => {
    try {
      const view = await viewSosAlert(await requireToken(), params.alertId);
      setAlert(view.alert);
      setName(view.name);
    } catch {
      // 404 here is the normal state before answering, not an error worth
      // showing: it is the rule working.
      setAlert(null);
    }
  }, [params.alertId]);

  useFocusEffect(
    useCallback(() => {
      void read();
    }, [read]),
  );

  const onGo = async () => {
    setGoing(true);
    try {
      await ackSos(await requireToken(), params.alertId);
      await read();
      setErrorKey(null);
    } catch (error) {
      setErrorKey(rideErrorKey(error));
    } finally {
      setGoing(false);
    }
  };

  const distanceKm = params.distance ? Number(params.distance) / 1000 : null;
  const answered = alert?.acked_at != null;

  return (
    <Screen scroll>
      <ScreenHeader title={t('angel.callTitle')} subtitle={t('angel.callSubtitle')} />

      <View style={styles.card}>
        {/* Everything above the answer: how far, which way, and nothing else.
            A volunteer decides on "3 km, to the north-east". */}
        <Text style={styles.big}>
          {distanceKm != null ? t('angel.away', { n: distanceKm.toFixed(1) }) : t('angel.nearby')}
        </Text>
        {params.bearing ? (
          <Text style={styles.line}>
            {t('angel.direction', { dir: t(`angel.compass.${compass(Number(params.bearing))}`) })}
          </Text>
        ) : null}
        <Text style={styles.line}>{t('angel.noPositionYet')}</Text>
      </View>

      {!answered ? (
        <View style={styles.section}>
          <Button label={t('angel.go')} onPress={() => void onGo()} loading={going} />
          <Text style={styles.hint}>{t('angel.goExplainer')}</Text>
        </View>
      ) : (
        <View style={styles.section}>
          <View style={styles.card}>
            <Text style={styles.big}>{name || t('angel.aRider')}</Text>
            {alert?.lat != null && alert?.lng != null ? (
              <>
                <Text style={styles.coords}>
                  {alert.lat.toFixed(5)}, {alert.lng.toFixed(5)}
                </Text>
                {alert.note ? <Text style={styles.line}>{alert.note}</Text> : null}
              </>
            ) : (
              // The alert had no fix at all. Honest about it: a volunteer who
              // sets off believing there is a pin and finds none is worse off
              // than one who was told.
              <Text style={styles.line}>{t('angel.noFix')}</Text>
            )}
          </View>
          {alert?.lat != null && alert?.lng != null ? (
            <Button
              label={t('angel.openMaps')}
              variant="secondary"
              onPress={() =>
                void Linking.openURL(
                  `https://maps.apple.com/?daddr=${alert.lat},${alert.lng}&dirflg=d`,
                )
              }
            />
          ) : null}
          <Text style={styles.hint}>{t('angel.goingExplainer')}</Text>
        </View>
      )}

      {errorKey ? <Text style={styles.error}>{t(errorKey)}</Text> : null}
    </Screen>
  );
}

/** Eight points is as precise as "which way do I set off" ever needs to be. */
function compass(deg: number): string {
  const names = ['n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw'];
  const index = Math.round(((deg % 360) + 360) % 360 / 45) % 8;
  return names[index];
}

const styles = StyleSheet.create({
  card: {
    gap: space.sm,
    padding: space.md,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  big: {
    color: colors.text,
    fontFamily: fonts.sansBold,
    fontSize: type.title,
  },
  coords: {
    color: colors.accent,
    fontFamily: fonts.monoMedium,
    fontSize: type.body,
  },
  line: {
    color: colors.muted,
    fontFamily: fonts.sans,
    fontSize: type.caption,
    lineHeight: 20,
  },
  section: {
    marginTop: space.lg,
    gap: space.sm,
  },
  hint: {
    color: colors.muted,
    fontFamily: fonts.sans,
    fontSize: type.caption,
    lineHeight: 19,
  },
  error: {
    color: colors.danger,
    fontFamily: fonts.sans,
    fontSize: type.caption,
    marginTop: space.md,
  },
});
