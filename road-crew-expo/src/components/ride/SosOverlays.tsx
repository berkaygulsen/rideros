import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import Svg, { Circle } from 'react-native-svg';

import { colors, fonts, radius, space, type } from '@/theme/tokens';

const RING = 180;
const STROKE = 6;
const RADIUS = (RING - STROKE) / 2;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

/**
 * What a rider sees while their thumb is down on SOS. It exists so the hold is
 * legible — a progress sliver inside a 96pt button is not something anyone
 * reads through a visor.
 */
export function SosHold({ progress }: { progress: number }) {
  const { t } = useTranslation();
  return (
    <View style={styles.scrim} pointerEvents="none">
      <View style={styles.ring}>
        <Svg width={RING} height={RING}>
          <Circle
            cx={RING / 2}
            cy={RING / 2}
            r={RADIUS}
            stroke={colors.border}
            strokeWidth={2}
            fill="none"
          />
          <Circle
            cx={RING / 2}
            cy={RING / 2}
            r={RADIUS}
            stroke={colors.danger}
            strokeWidth={STROKE}
            fill="none"
            strokeLinecap="round"
            strokeDasharray={CIRCUMFERENCE}
            strokeDashoffset={CIRCUMFERENCE * (1 - progress)}
            // Start the sweep at twelve o'clock rather than three.
            transform={`rotate(-90 ${RING / 2} ${RING / 2})`}
          />
        </Svg>
        <Text style={styles.count}>{progress >= 0.5 ? '0' : '1'}</Text>
      </View>
      <Text style={styles.holdTitle}>{t('ride.sos.holdTitle')}</Text>
      <Text style={styles.holdBody}>{t('ride.sos.holdBody')}</Text>
    </View>
  );
}

/** The confirmation that twenty phones just buzzed, and the way to call 112. */
export function SosSent({
  at,
  now,
  riders,
  onDismiss,
}: {
  at: number;
  /** Ticked by the screen, so the clock counts up without reading time here. */
  now: number;
  riders: number;
  onDismiss: () => void;
}) {
  const { t } = useTranslation();
  const seconds = Math.max(0, Math.floor((now - at) / 1000));
  const clock = `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;

  return (
    <View style={styles.sent}>
      <Text style={styles.sentTitle}>{t('ride.sos.sentTitle', { clock })}</Text>
      <Text style={styles.sentBody}>{t('ride.sos.sentBody', { n: riders })}</Text>
      <View style={styles.sentActions}>
        <Pressable
          accessibilityRole="button"
          onPress={onDismiss}
          style={styles.sentGhost}
        >
          <Text style={styles.sentGhostLabel}>{t('common.close')}</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('ride.sos.callEmergency')}
          onPress={() => void Linking.openURL('tel:112')}
          style={styles.emergency}
        >
          <Text style={styles.emergencyLabel}>112</Text>
        </Pressable>
      </View>
    </View>
  );
}

/** Someone else pressed it. This is the one alert allowed to take the screen. */
export function SosIncoming({
  name,
  note,
  canLocate,
  onShowOnMap,
  onGoing,
  onDismiss,
}: {
  name: string;
  note: string;
  canLocate: boolean;
  onShowOnMap: () => void;
  /**
   * "I am on my way." The first answer stops the alert climbing outwards,
   * which is the difference between one friend turning up and the rider's
   * mother being woken about a crash somebody is already at.
   */
  onGoing: () => void;
  onDismiss: () => void;
}) {
  const { t } = useTranslation();
  return (
    <View style={styles.incomingScrim}>
      <View style={styles.incoming}>
        <Text style={styles.incomingTag}>
          {t('ride.sos.label')} · {name.toLocaleUpperCase('tr')}
        </Text>
        <Text style={styles.incomingTitle}>{t('ride.sos.alert', { name })}</Text>
        <Text style={styles.incomingBody}>{note || t('ride.sos.alertBody')}</Text>
        <Pressable accessibilityRole="button" onPress={onGoing} style={styles.incomingPrimary}>
          <Text style={styles.incomingPrimaryLabel}>{t('ride.sos.going')}</Text>
        </Pressable>
        {canLocate ? (
          <Pressable
            accessibilityRole="button"
            onPress={onShowOnMap}
            style={styles.incomingSecondary}
          >
            <Text style={styles.incomingSecondaryLabel}>{t('ride.sos.showOnMap')}</Text>
          </Pressable>
        ) : null}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('ride.sos.callEmergency')}
          onPress={() => void Linking.openURL('tel:112')}
          style={styles.incomingSecondary}
        >
          <Text style={styles.incomingSecondaryLabel}>{t('ride.sos.callEmergency')}</Text>
        </Pressable>
        <Pressable accessibilityRole="button" onPress={onDismiss} style={styles.incomingGhost}>
          <Text style={styles.incomingGhostLabel}>{t('common.close')}</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  scrim: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(11,13,16,0.88)',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.lg,
    padding: space.lg,
  },
  ring: {
    width: RING,
    height: RING,
    alignItems: 'center',
    justifyContent: 'center',
  },
  count: {
    position: 'absolute',
    color: colors.danger,
    fontFamily: fonts.monoMedium,
    fontSize: 48,
  },
  holdTitle: {
    color: colors.text,
    fontFamily: fonts.sansBold,
    fontSize: type.title,
    textAlign: 'center',
  },
  holdBody: {
    color: colors.muted,
    fontFamily: fonts.sans,
    fontSize: type.caption,
    lineHeight: 20,
    textAlign: 'center',
    maxWidth: 260,
  },
  sent: {
    marginHorizontal: space.md,
    padding: space.md,
    borderRadius: radius.md,
    backgroundColor: colors.danger,
    gap: space.md,
  },
  sentTitle: {
    color: colors.bg,
    fontFamily: fonts.sansBold,
    fontSize: type.body,
  },
  sentBody: {
    color: 'rgba(11,13,16,0.8)',
    fontFamily: fonts.sans,
    fontSize: 13,
    lineHeight: 18,
  },
  sentActions: {
    flexDirection: 'row',
    gap: space.sm,
  },
  sentGhost: {
    flex: 1,
    minHeight: 56,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.sm,
    backgroundColor: 'rgba(11,13,16,0.18)',
  },
  sentGhostLabel: {
    color: colors.bg,
    fontFamily: fonts.sansBold,
    fontSize: 16,
  },
  emergency: {
    minHeight: 56,
    paddingHorizontal: space.md,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.sm,
    backgroundColor: colors.bg,
  },
  emergencyLabel: {
    color: colors.danger,
    fontFamily: fonts.sansBold,
    fontSize: 16,
  },
  incomingScrim: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(11,13,16,0.75)',
    justifyContent: 'flex-end',
    padding: space.md,
    paddingBottom: space.lg,
  },
  incoming: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.danger,
    borderRadius: radius.lg,
    padding: space.lg,
    gap: space.md,
  },
  incomingTag: {
    color: colors.danger,
    fontFamily: fonts.monoMedium,
    fontSize: 11,
    letterSpacing: 1.5,
  },
  incomingTitle: {
    color: colors.text,
    fontFamily: fonts.sansBold,
    fontSize: type.title,
  },
  incomingBody: {
    color: colors.muted,
    fontFamily: fonts.sans,
    fontSize: type.caption,
    lineHeight: 20,
  },
  incomingPrimary: {
    minHeight: 56,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.md,
    backgroundColor: colors.danger,
  },
  incomingPrimaryLabel: {
    color: colors.bg,
    fontFamily: fonts.sansBold,
    fontSize: 16,
  },
  incomingSecondary: {
    minHeight: 56,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.md,
    backgroundColor: colors.surfaceRaised,
    borderWidth: 1,
    borderColor: colors.border,
  },
  incomingSecondaryLabel: {
    color: colors.text,
    fontFamily: fonts.sansBold,
    fontSize: 16,
  },
  incomingGhost: {
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  incomingGhostLabel: {
    color: colors.muted,
    fontFamily: fonts.sans,
    fontSize: type.caption,
  },
});
