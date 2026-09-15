import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import type { RiderRow } from '@/lib/rider-rows';
import type { UnitSystem } from '@/lib/api';
import { formatDistance } from '@/lib/format';
import { colors, fonts, radius, space } from '@/theme/tokens';

type RiderRailProps = {
  rows: RiderRow[];
  unit: UnitSystem;
  /** Epoch milliseconds, passed in so every card ages on the same tick. */
  now: number;
  /** Opens the full member list, where the roles and actions live. */
  onPress: () => void;
};

/**
 * The group along the bottom of the map: one column per rider, ordered front
 * to back. It answers "is everyone still here" in a glance, which is the only
 * question worth asking a phone while riding.
 */
export function RiderRail({ rows, unit, now, onPress }: RiderRailProps) {
  const { t } = useTranslation();
  if (rows.length === 0) {
    return null;
  }

  return (
    <View style={styles.rail}>
      {rows.map((row) => {
        const warn = row.lagging || !row.online;
        return (
          <Pressable
            key={row.id}
            accessibilityRole="button"
            accessibilityLabel={`${row.name}, ${label(row, unit, now, t)}`}
            onPress={onPress}
            style={[styles.card, warn && styles.cardWarn]}
          >
            <View style={[styles.avatar, row.isSelf && styles.avatarSelf]}>
              <Text
                style={[
                  styles.initials,
                  row.isSelf && styles.textSelf,
                  warn && styles.textWarn,
                ]}
              >
                {row.initials}
              </Text>
            </View>
            <Text style={styles.name} numberOfLines={1}>
              {row.first}
            </Text>
            <Text
              style={[styles.gap, row.isSelf && styles.textSelf, warn && styles.textWarn]}
              numberOfLines={1}
            >
              {label(row, unit, now, t)}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

function label(
  row: RiderRow,
  unit: UnitSystem,
  now: number,
  t: (key: string, opts?: Record<string, unknown>) => string,
): string {
  if (!row.online) {
    return t('ride.rail.ago', { n: Math.max(1, Math.round((now - row.at) / 60_000)) });
  }
  if (row.isFront) {
    return t('ride.strip.front');
  }
  if (row.behindM == null) {
    return t('ride.strip.riding');
  }
  return `−${formatDistance(row.behindM, unit)}`;
}

const styles = StyleSheet.create({
  rail: {
    flexDirection: 'row',
    gap: 4,
    paddingHorizontal: space.md,
  },
  card: {
    flex: 1,
    minWidth: 0,
    alignItems: 'center',
    gap: 6,
    paddingVertical: space.sm,
    paddingHorizontal: 4,
    borderRadius: radius.md,
    backgroundColor: 'rgba(20,24,31,0.92)',
    borderWidth: 1,
    borderColor: colors.border,
  },
  cardWarn: {
    borderColor: colors.accent,
  },
  avatar: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: colors.surfaceRaised,
    borderWidth: 1.5,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarSelf: {
    borderColor: colors.success,
  },
  initials: {
    color: colors.text,
    fontFamily: fonts.monoMedium,
    fontSize: 11,
  },
  name: {
    color: colors.text,
    fontFamily: fonts.sansMedium,
    fontSize: 11,
    maxWidth: '100%',
  },
  gap: {
    color: colors.text,
    fontFamily: fonts.mono,
    fontSize: 10,
  },
  textSelf: {
    color: colors.success,
  },
  textWarn: {
    color: colors.accent,
  },
});
