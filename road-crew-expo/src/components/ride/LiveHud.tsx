import { StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import type { Group } from '@/lib/rider-rows';
import { colors, fonts, radius, space } from '@/theme/tokens';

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

/** Reads the group's shape in one phrase: together, strung out, or gone quiet. */
export function GroupPill({ group }: { group: Group }) {
  const { t } = useTranslation();
  const warn = group.laggingCount > 0 || group.lostCount > 0;
  const text =
    group.laggingCount > 0
      ? t('ride.hud.lagging', { n: group.laggingCount })
      : group.lostCount > 0
        ? t('ride.hud.lost', { n: group.lostCount })
        : t('ride.hud.together');

  return (
    <View style={[styles.pill, warn && styles.pillWarn]}>
      <View style={[styles.pillDot, warn ? styles.dotWarn : styles.dotOk]} />
      <Text style={[styles.pillLabel, warn ? styles.labelWarn : styles.labelOk]}>{text}</Text>
    </View>
  );
}

const GLASS = 'rgba(20,24,31,0.92)';

const styles = StyleSheet.create({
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
});
