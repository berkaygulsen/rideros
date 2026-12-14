import { useCallback, useState } from 'react';
import { FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { Button } from '@/components/ui/Button';
import { Screen } from '@/components/ui/Screen';
import { ScreenHeader } from '@/components/ui/ScreenHeader';
import { listBikes, type BikeDetail } from '@/lib/api';
import { describeBike, formatKm, mostUrgent, worstStatus } from '@/lib/garage';
import { reminderLabel, STATUS_COLOR } from '@/lib/garage-ui';
import { rideErrorKey } from '@/lib/ride-errors';
import { requireToken } from '@/lib/session';
import { colors, fonts, hitTarget, radius, space, type } from '@/theme/tokens';

export default function GarageScreen() {
  const { t } = useTranslation();
  const [bikes, setBikes] = useState<BikeDetail[]>([]);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    try {
      const { bikes: items } = await listBikes(await requireToken());
      setBikes(items);
      setErrorKey(null);
    } catch (error) {
      setErrorKey(rideErrorKey(error));
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  return (
    <Screen>
      <ScreenHeader title={t('garage.title')} subtitle={t('garage.subtitle')} />

      {errorKey ? <Text style={styles.error}>{t(errorKey)}</Text> : null}

      <FlatList
        data={bikes}
        keyExtractor={(bike) => bike.id}
        contentContainerStyle={styles.list}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            tintColor={colors.accent}
            onRefresh={() => {
              setRefreshing(true);
              void load().finally(() => setRefreshing(false));
            }}
          />
        }
        ListEmptyComponent={
          <View style={styles.empty}>
            <Text style={styles.emptyTitle}>{t('garage.empty')}</Text>
            <Text style={styles.emptyBody}>{t('garage.emptyBody')}</Text>
          </View>
        }
        ListFooterComponent={
          <View style={styles.footer}>
            <Button label={t('garage.add')} onPress={() => router.push('/(app)/garage/new')} />
          </View>
        }
        renderItem={({ item }) => <BikeRow bike={item} />}
      />
    </Screen>
  );
}

function BikeRow({ bike }: { bike: BikeDetail }) {
  const { t } = useTranslation();
  const status = worstStatus(bike.reminders, bike.odometer_km);
  const next = mostUrgent(bike.reminders, bike.odometer_km);
  const description = describeBike(bike);

  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => router.push(`/(app)/garage/${bike.id}`)}
      style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
    >
      <View style={[styles.dot, { backgroundColor: STATUS_COLOR[status] }]} />
      <View style={styles.rowText}>
        <Text style={styles.rowTitle} numberOfLines={1}>
          {bike.name}
        </Text>
        <Text style={styles.rowMeta} numberOfLines={1}>
          {[description, next ? reminderLabel(t, next) : null]
            .filter(Boolean)
            .join(' · ')}
        </Text>
      </View>
      <View style={styles.rowRight}>
        <Text style={styles.odometer}>
          {formatKm(bike.odometer_km)}
          <Text style={styles.unit}> {t('garage.km')}</Text>
        </Text>
        {bike.active ? <Text style={styles.badge}>{t('garage.active')}</Text> : null}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  list: {
    flexGrow: 1,
    gap: space.sm,
    paddingBottom: space.xl,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    minHeight: hitTarget,
    padding: space.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
  },
  rowPressed: {
    borderColor: colors.muted,
  },
  dot: {
    width: 10,
    height: 10,
    borderRadius: 5,
  },
  rowText: {
    flex: 1,
    minWidth: 0,
    gap: space.xs,
  },
  rowTitle: {
    color: colors.text,
    fontFamily: fonts.sansBold,
    fontSize: 16,
  },
  rowMeta: {
    color: colors.muted,
    fontFamily: fonts.sans,
    fontSize: 13,
  },
  rowRight: {
    alignItems: 'flex-end',
    gap: space.xs,
  },
  odometer: {
    color: colors.text,
    fontFamily: fonts.monoMedium,
    fontSize: 15,
  },
  unit: {
    color: colors.muted,
    fontFamily: fonts.mono,
    fontSize: 11,
  },
  badge: {
    paddingVertical: 2,
    paddingHorizontal: 6,
    borderRadius: 4,
    backgroundColor: colors.surfaceRaised,
    color: colors.accent,
    fontFamily: fonts.mono,
    fontSize: 10,
    letterSpacing: 0.8,
    overflow: 'hidden',
  },
  footer: {
    paddingTop: space.lg,
  },
  empty: {
    gap: space.sm,
    paddingVertical: space.lg,
  },
  emptyTitle: {
    color: colors.text,
    fontFamily: fonts.sansBold,
    fontSize: type.body,
  },
  emptyBody: {
    color: colors.muted,
    fontFamily: fonts.sans,
    fontSize: type.caption,
    lineHeight: 20,
  },
  error: {
    color: colors.danger,
    fontFamily: fonts.sans,
    fontSize: type.caption,
    marginBottom: space.sm,
  },
});
