import { useCallback, useState } from 'react';
import { Alert, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { Button } from '@/components/ui/Button';
import { Screen } from '@/components/ui/Screen';
import { ScreenHeader } from '@/components/ui/ScreenHeader';
import {
  deleteSchedule,
  listSchedules,
  setScheduleActive,
  type RideSchedule,
} from '@/lib/api';
import { rideErrorKey } from '@/lib/ride-errors';
import { requireToken } from '@/lib/session';
import { useAuthStore } from '@/store/auth';
import { colors, fonts, radius, space, type } from '@/theme/tokens';

export default function SchedulesScreen() {
  const { t } = useTranslation();
  const isPro = useAuthStore((state) => state.profile?.plan === 'pro');
  const [schedules, setSchedules] = useState<RideSchedule[]>([]);
  const [errorKey, setErrorKey] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const { schedules: items } = await listSchedules(await requireToken());
      setSchedules(items);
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

  const manage = (item: RideSchedule) => {
    Alert.alert(item.title, t(`schedules.weekdayLong.${item.weekday}`), [
      {
        text: item.active ? t('schedules.pause') : t('schedules.resume'),
        onPress: () =>
          void (async () => {
            await setScheduleActive(await requireToken(), item.id, !item.active).catch(
              () => undefined,
            );
            await load();
          })(),
      },
      {
        text: t('schedules.delete'),
        style: 'destructive',
        onPress: () =>
          void (async () => {
            await deleteSchedule(await requireToken(), item.id).catch(() => undefined);
            await load();
          })(),
      },
      { text: t('common.cancel'), style: 'cancel' },
    ]);
  };

  return (
    <Screen>
      <ScreenHeader title={t('schedules.title')} subtitle={t('schedules.subtitle')} />

      {errorKey ? <Text style={styles.error}>{t(errorKey)}</Text> : null}

      <FlatList
        data={schedules}
        keyExtractor={(item) => item.id}
        contentContainerStyle={styles.list}
        showsVerticalScrollIndicator={false}
        ListEmptyComponent={<Text style={styles.empty}>{t('schedules.empty')}</Text>}
        renderItem={({ item }) => (
          <Pressable
            accessibilityRole="button"
            onPress={() => manage(item)}
            style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
          >
            <View style={styles.rowText}>
              <Text style={styles.rowTitle} numberOfLines={1}>
                {item.title}
              </Text>
              <Text style={styles.rowRule} numberOfLines={1}>
                ↻ {t(`schedules.weekdayLong.${item.weekday}`)}{' '}
                {String(Math.floor(item.minute_of_day / 60)).padStart(2, '0')}:
                {String(item.minute_of_day % 60).padStart(2, '0')}
              </Text>
            </View>
            <Text style={[styles.state, item.active ? styles.stateOn : styles.stateOff]}>
              {item.active ? t('schedules.active') : t('schedules.paused')}
            </Text>
          </Pressable>
        )}
      />

      <View style={styles.footer}>
        {isPro ? (
          <Button
            label={t('schedules.create')}
            onPress={() => router.push('/(app)/schedules/new')}
          />
        ) : (
          <Button label={t('paywall.open')} onPress={() => router.push('/(app)/paywall')} />
        )}
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  list: {
    flexGrow: 1,
    gap: space.sm,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    minHeight: 56,
    padding: space.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
  },
  rowPressed: {
    borderColor: colors.muted,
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
  rowRule: {
    color: colors.muted,
    fontFamily: fonts.mono,
    fontSize: 13,
  },
  state: {
    fontFamily: fonts.mono,
    fontSize: 12,
  },
  stateOn: {
    color: colors.success,
  },
  stateOff: {
    color: colors.muted,
  },
  empty: {
    color: colors.muted,
    fontFamily: fonts.sans,
    fontSize: type.body,
    lineHeight: 26,
  },
  footer: {
    paddingTop: space.md,
  },
  error: {
    color: colors.danger,
    fontFamily: fonts.sans,
    fontSize: type.caption,
    marginBottom: space.sm,
  },
});
