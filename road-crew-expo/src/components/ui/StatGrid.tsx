import { StyleSheet, Text, View } from 'react-native';

import { colors, fonts, radius, space } from '@/theme/tokens';

export type StatItem = {
  label: string;
  value: string;
  /** Rendered small and muted after the value: km, km/s. */
  unit?: string;
};

/**
 * The two-column block of figures that ends a ride and opens the history. Mono
 * throughout, because these numbers are read, compared and screenshotted.
 */
export function StatGrid({ items }: { items: StatItem[] }) {
  return (
    <View style={styles.grid}>
      {items.map((item) => (
        <View key={item.label} style={styles.tile}>
          <Text style={styles.label}>{item.label.toLocaleUpperCase('tr')}</Text>
          <Text style={styles.value} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>
            {item.value}
            {item.unit ? <Text style={styles.unit}> {item.unit}</Text> : null}
          </Text>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: space.sm,
  },
  tile: {
    // Two per row, allowing for the gap between them.
    flexBasis: '48%',
    flexGrow: 1,
    padding: space.md,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    gap: 6,
  },
  label: {
    color: colors.muted,
    fontFamily: fonts.monoMedium,
    fontSize: 11,
    letterSpacing: 1.5,
  },
  value: {
    color: colors.text,
    fontFamily: fonts.monoMedium,
    fontSize: 24,
  },
  unit: {
    color: colors.muted,
    fontFamily: fonts.mono,
    fontSize: 12,
  },
});
