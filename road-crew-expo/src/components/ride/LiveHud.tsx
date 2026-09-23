import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { cornerStatus, integrity, type CornerMark, type GroupSignal } from '@/lib/crew';
import type { Group } from '@/lib/rider-rows';
import type { LeanMaxima } from '@/lib/lean';
import type { CoolingReason } from '@/lib/telemetry';
import { colors, fonts, hitTarget, radius, space, type } from '@/theme/tokens';

/**
 * The three figures a rider glances at without slowing down, and the one line
 * that says whether the group is still a group.
 */
export function LiveStats({
  elapsed,
  distance,
  spread,
  stretched,
}: {
  elapsed: string;
  distance: string;
  spread: string;
  /** Draws the spread tile in warning colours once the group strings out. */
  stretched: boolean;
}) {
  const { t } = useTranslation();
  return (
    <View style={styles.stats}>
      <Tile label={t('ride.hud.elapsed')} value={elapsed} />
      <Tile label={t('ride.hud.distance')} value={distance} />
      <Tile
        label={t('ride.hud.spread')}
        value={spread}
        tone={stretched ? colors.accent : undefined}
      />
    </View>
  );
}

function Tile({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <View style={[styles.tile, tone != null && { borderColor: tone }]}>
      <Text style={styles.tileLabel}>{label}</Text>
      <Text style={[styles.tileValue, tone != null && { color: tone }]} numberOfLines={1}>
        {value}
      </Text>
    </View>
  );
}

export function SpeedPill({ label, unit }: { label: string; unit: string }) {
  return (
    <View style={styles.speed}>
      <Text style={styles.speedValue}>{label}</Text>
      <Text style={styles.speedUnit}>{unit}</Text>
    </View>
  );
}

/**
 * Reads the group's shape in one phrase: together, strung out, somebody gone.
 *
 * Three states rather than a number, because a rider at 90 km/h reads a word
 * and does not read a figure. The order matters: a rider who has genuinely
 * been left behind outranks a group that is merely strung out, which outranks
 * a rider whose phone has stopped reporting — and that last one is its own
 * sentence rather than "left behind", because a tunnel is not a breakaway.
 */
export function GroupPill({ group, detached }: { group: Group; detached: number }) {
  const { t } = useTranslation();
  const state = integrity(group.spreadM, detached);
  const warn = state !== 'together' || group.lostCount > 0;
  const text =
    detached > 0
      ? t('ride.hud.detached', { n: detached })
      : group.lostCount > 0
        ? t('ride.hud.lost', { n: group.lostCount })
        : state === 'stretched'
          ? t('ride.hud.stretched')
          : t('ride.hud.together');

  return (
    <View style={[styles.pill, warn && styles.pillWarn]}>
      <View style={[styles.pillDot, warn ? styles.dotWarn : styles.dotOk]} />
      <Text style={[styles.pillLabel, warn ? styles.labelWarn : styles.labelOk]}>{text}</Text>
    </View>
  );
}

/**
 * The junction somebody is holding.
 *
 * For the rider holding it this is the most important thing on the screen and
 * is drawn as such: a count, what it is waiting for, and one enormous target
 * that says either "still waiting" or "go". They are standing at the roadside
 * with the engine running and a glove on.
 *
 * For everybody else it is one line, because a rider who is riding does not
 * need to know how the counting is going.
 */
export function CornerCard({
  mark,
  markerName,
  isMarker,
  onRelease,
  onDismiss,
}: {
  mark: CornerMark;
  markerName: string;
  isMarker: boolean;
  /** The marker giving up and riding on. */
  onRelease: () => void;
  /** Taking a cleared card off the screen. */
  onDismiss: () => void;
}) {
  const { t } = useTranslation();
  const status = cornerStatus(mark);
  const counted = `${mark.passed.length}/${mark.expected}`;

  if (!isMarker) {
    if (status !== 'waiting') {
      return null;
    }
    return (
      <View style={styles.cornerLine}>
        <Text style={styles.cornerLineText} numberOfLines={1}>
          {t('crew.corner.heldBy', { name: markerName, counted })}
        </Text>
      </View>
    );
  }

  if (status === 'waiting') {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('crew.corner.release')}
        onPress={onRelease}
        style={styles.corner}
      >
        <Text style={styles.cornerLabel}>{t('crew.corner.holding')}</Text>
        <Text style={styles.cornerCount}>{counted}</Text>
        <Text style={styles.cornerBody}>
          {t(mark.has_sweep ? 'crew.corner.waitingSweep' : 'crew.corner.waitingAll')}
        </Text>
        <Text style={styles.cornerAction}>{t('crew.corner.release')}</Text>
      </Pressable>
    );
  }

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t('crew.corner.clear')}
      onPress={onDismiss}
      style={styles.cornerClear}
    >
      <Text style={styles.cornerClearLabel}>{t('crew.corner.clear')}</Text>
      <Text style={styles.cornerBody}>{t(`crew.corner.by.${status}`)}</Text>
    </Pressable>
  );
}

/**
 * This rider is the one who has been left behind.
 *
 * Shown to them and nobody else, because the group hears it out loud and the
 * one person who cannot hear it that way is the person it is about. The
 * distance is the whole message: two kilometres is a minute of riding, eight
 * is a decision about whether to bother.
 */
export function DetachedBanner({ aheadLabel }: { aheadLabel: string }) {
  const { t } = useTranslation();
  return (
    <View style={styles.detached}>
      <Text style={styles.detachedLabel}>{t('crew.detached.title')}</Text>
      <Text style={styles.detachedBody}>{t('crew.detached.body', { distance: aheadLabel })}</Text>
    </View>
  );
}

/**
 * The three things a rider does for the group without stopping: hold this
 * junction, ask for a stop, ask to be waited for.
 *
 * All three are one tap and all three are heard rather than read: the app
 * says them out loud on every phone on the ride. There is no confirmation
 * step on any of them, because a confirmation step is a second tap and the
 * rider has one hand and a glove.
 */
export function CrewBar({
  holding,
  onMark,
  onSignal,
  glove,
  disabled,
}: {
  /** Whether this rider is already holding a junction. */
  holding: boolean;
  onMark: () => void;
  onSignal: (kind: GroupSignal) => void;
  glove: boolean;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <View style={styles.crewBar}>
      <CrewButton
        label={t(holding ? 'crew.bar.held' : 'crew.bar.mark')}
        active={holding}
        glove={glove}
        disabled={disabled}
        onPress={onMark}
      />
      <CrewButton
        label={t('crew.bar.rest')}
        glove={glove}
        disabled={disabled}
        onPress={() => onSignal('rest')}
      />
      <CrewButton
        label={t('crew.bar.wait')}
        glove={glove}
        disabled={disabled}
        onPress={() => onSignal('wait')}
      />
    </View>
  );
}

function CrewButton({
  label,
  active,
  glove,
  disabled,
  onPress,
}: {
  label: string;
  active?: boolean;
  glove: boolean;
  disabled?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      onPress={onPress}
      style={[
        styles.crewButton,
        glove && styles.crewButtonGlove,
        active && styles.crewButtonActive,
        disabled && styles.crewButtonOff,
      ]}
    >
      <Text
        style={[styles.crewButtonLabel, active && styles.crewButtonLabelActive]}
        numberOfLines={1}
      >
        {label}
      </Text>
    </Pressable>
  );
}

/**
 * Lean angle: the live figure, and how far over the bike has been each way.
 *
 * Two things about this are deliberate and neither is decoration.
 *
 * The sides are separate because the difference between them is the only
 * thing on a ride summary that makes anybody go out and practise. Nearly
 * every rider is worse one way and nearly none of them know which.
 *
 * And an uncalibrated phone shows no angle at all — not a greyed-out number,
 * not a zero, not a guess. A phone in a cradle angled twenty degrees towards
 * the rider reads twenty degrees of lean standing still, and a HUD that shows
 * that is lying to somebody about how far over they were on a public road.
 * The tile says so, in words, and offers the two seconds that fix it.
 */
export function LeanTile({
  deg,
  maxima,
  calibrated,
  calibrating,
  onCalibrate,
}: {
  /** Degrees, positive right. Null when there is no honest reading. */
  deg: number | null;
  maxima: LeanMaxima;
  calibrated: boolean;
  calibrating: boolean;
  onCalibrate: () => void;
}) {
  const { t } = useTranslation();

  if (!calibrated || calibrating) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('telemetry.calibrate')}
        disabled={calibrating}
        onPress={onCalibrate}
        style={styles.leanUncalibrated}
      >
        <Text style={styles.leanWarnLabel}>{t('telemetry.notCalibrated')}</Text>
        <Text style={styles.leanWarnBody}>
          {t(calibrating ? 'telemetry.holdStraight' : 'telemetry.calibrateHint')}
        </Text>
      </Pressable>
    );
  }

  const side = deg == null ? null : deg < 0 ? 'left' : 'right';
  return (
    <View style={styles.lean}>
      <View style={styles.leanNow}>
        <Text style={styles.leanValue}>{deg == null ? '—' : Math.abs(Math.round(deg))}</Text>
        <Text style={styles.leanUnit}>
          {side == null ? t('telemetry.lean') : t(`telemetry.${side}`)}
        </Text>
      </View>
      <View style={styles.leanMaxima}>
        <Text style={styles.leanMax}>
          {t('telemetry.left')} {Math.round(maxima.leftDeg)}°
        </Text>
        <Text style={styles.leanMax}>
          {t('telemetry.right')} {Math.round(maxima.rightDeg)}°
        </Text>
      </View>
    </View>
  );
}

/**
 * Cooling mode: the screen off, everything else still running.
 *
 * A phone clamped to a handlebar in July shuts itself down, and a phone that
 * shuts down mid-ride takes the map, the warnings and the crash detector with
 * it. Going dark first keeps all three. The black is the feature — on an OLED
 * panel an unlit pixel draws nothing — and the one line of text is there so
 * a rider whose screen just went black knows it was on purpose rather than a
 * crashed app.
 *
 * The whole thing is one target, because it is read at 90 km/h through a
 * visor and tapped with a glove.
 */
export function CoolingScreen({
  reason,
  onWake,
}: {
  reason: CoolingReason;
  onWake: () => void;
}) {
  const { t } = useTranslation();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t('telemetry.wake')}
      onPress={onWake}
      style={styles.cooling}
    >
      <Text style={styles.coolingTitle}>
        {t(reason === 'battery' ? 'telemetry.batteryMode' : 'telemetry.coolingMode')}
      </Text>
      <Text style={styles.coolingBody}>{t('telemetry.coolingBody')}</Text>
      <Text style={styles.coolingWake}>{t('telemetry.wake')}</Text>
    </Pressable>
  );
}

const GLASS = 'rgba(20,24,31,0.92)';

const styles = StyleSheet.create({
  lean: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    marginHorizontal: space.md,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: radius.md,
    backgroundColor: GLASS,
    borderWidth: 1,
    borderColor: colors.border,
  },
  leanNow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 6,
  },
  leanValue: {
    color: colors.text,
    fontFamily: fonts.monoMedium,
    fontSize: 28,
    minWidth: 46,
  },
  leanUnit: {
    color: colors.muted,
    fontFamily: fonts.mono,
    fontSize: 11,
    letterSpacing: 1,
  },
  leanMaxima: {
    flex: 1,
    alignItems: 'flex-end',
    gap: 2,
  },
  leanMax: {
    color: colors.muted,
    fontFamily: fonts.mono,
    fontSize: 12,
  },
  leanUncalibrated: {
    marginHorizontal: space.md,
    minHeight: hitTarget,
    justifyContent: 'center',
    gap: 3,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: radius.md,
    backgroundColor: GLASS,
    borderWidth: 1,
    borderColor: colors.accent,
  },
  leanWarnLabel: {
    color: colors.accent,
    fontFamily: fonts.monoMedium,
    fontSize: 11,
    letterSpacing: 1,
  },
  leanWarnBody: {
    color: colors.text,
    fontFamily: fonts.sans,
    fontSize: 13,
  },
  cooling: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: '#000000',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.md,
    padding: space.lg,
  },
  coolingTitle: {
    color: colors.muted,
    fontFamily: fonts.monoMedium,
    fontSize: 12,
    letterSpacing: 2,
    textAlign: 'center',
  },
  coolingBody: {
    color: '#4A525F',
    fontFamily: fonts.sans,
    fontSize: type.caption,
    lineHeight: 20,
    textAlign: 'center',
    maxWidth: 280,
  },
  coolingWake: {
    color: '#4A525F',
    fontFamily: fonts.mono,
    fontSize: 11,
    letterSpacing: 1.5,
    marginTop: space.lg,
  },
  stats: {
    flexDirection: 'row',
    gap: space.sm,
    marginHorizontal: space.md,
  },
  tile: {
    flex: 1,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: radius.md,
    backgroundColor: GLASS,
    borderWidth: 1,
    borderColor: colors.border,
    gap: 6,
  },
  tileLabel: {
    color: colors.muted,
    fontFamily: fonts.monoMedium,
    fontSize: 10,
    letterSpacing: 1,
  },
  tileValue: {
    color: colors.text,
    fontFamily: fonts.monoMedium,
    fontSize: 18,
  },
  speed: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 6,
    paddingVertical: 12,
    paddingHorizontal: space.md,
    borderRadius: radius.md,
    backgroundColor: GLASS,
    borderWidth: 1,
    borderColor: colors.border,
  },
  speedValue: {
    color: colors.text,
    fontFamily: fonts.monoMedium,
    fontSize: 32,
    letterSpacing: -0.6,
  },
  speedUnit: {
    color: colors.muted,
    fontFamily: fonts.mono,
    fontSize: 12,
  },
  pill: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: radius.pill,
    backgroundColor: GLASS,
    borderWidth: 1,
    borderColor: colors.border,
  },
  pillWarn: {
    borderColor: colors.accent,
  },
  pillDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  dotOk: {
    backgroundColor: colors.success,
  },
  dotWarn: {
    backgroundColor: colors.accent,
  },
  pillLabel: {
    fontFamily: fonts.monoMedium,
    fontSize: 12,
    letterSpacing: 0.7,
  },
  labelOk: {
    color: colors.success,
  },
  labelWarn: {
    color: colors.accent,
  },
  corner: {
    marginHorizontal: space.md,
    alignItems: 'center',
    gap: 4,
    paddingVertical: space.md,
    paddingHorizontal: space.md,
    borderRadius: radius.md,
    backgroundColor: GLASS,
    borderWidth: 2,
    borderColor: colors.accent,
  },
  cornerClear: {
    marginHorizontal: space.md,
    minHeight: hitTarget,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingVertical: space.md,
    borderRadius: radius.md,
    backgroundColor: GLASS,
    borderWidth: 2,
    borderColor: colors.success,
  },
  cornerClearLabel: {
    color: colors.success,
    fontFamily: fonts.sansBold,
    fontSize: type.title,
    letterSpacing: 0.5,
  },
  cornerLabel: {
    color: colors.accent,
    fontFamily: fonts.monoMedium,
    fontSize: 11,
    letterSpacing: 1.5,
  },
  cornerCount: {
    color: colors.text,
    fontFamily: fonts.monoMedium,
    fontSize: 34,
  },
  cornerBody: {
    color: colors.muted,
    fontFamily: fonts.sans,
    fontSize: type.caption,
    textAlign: 'center',
  },
  cornerAction: {
    color: colors.text,
    fontFamily: fonts.monoMedium,
    fontSize: 12,
    letterSpacing: 1,
    marginTop: space.sm,
  },
  cornerLine: {
    marginHorizontal: space.md,
    paddingVertical: space.sm,
    paddingHorizontal: space.md,
    borderRadius: radius.pill,
    backgroundColor: GLASS,
    borderWidth: 1,
    borderColor: colors.border,
  },
  cornerLineText: {
    color: colors.text,
    fontFamily: fonts.mono,
    fontSize: 12,
  },
  detached: {
    marginHorizontal: space.md,
    gap: 3,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: radius.md,
    backgroundColor: GLASS,
    borderWidth: 2,
    borderColor: colors.danger,
  },
  detachedLabel: {
    color: colors.danger,
    fontFamily: fonts.monoMedium,
    fontSize: 11,
    letterSpacing: 1.5,
  },
  detachedBody: {
    color: colors.text,
    fontFamily: fonts.sansMedium,
    fontSize: type.body,
  },
  crewBar: {
    flexDirection: 'row',
    gap: space.sm,
    marginHorizontal: space.md,
  },
  crewButton: {
    flex: 1,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: space.sm,
    borderRadius: radius.md,
    backgroundColor: GLASS,
    borderWidth: 1,
    borderColor: colors.border,
  },
  crewButtonGlove: {
    minHeight: hitTarget,
  },
  crewButtonActive: {
    borderColor: colors.accent,
  },
  crewButtonOff: {
    opacity: 0.5,
  },
  crewButtonLabel: {
    color: colors.text,
    fontFamily: fonts.monoMedium,
    fontSize: 12,
    letterSpacing: 0.6,
  },
  crewButtonLabelActive: {
    color: colors.accent,
  },
});
