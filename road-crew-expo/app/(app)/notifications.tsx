import { useCallback, useState } from 'react';
import { FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { Screen } from '@/components/ui/Screen';
import { ScreenHeader } from '@/components/ui/ScreenHeader';
import { listNotifications, markNotificationsRead, type AppNotification } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { rideErrorKey } from '@/lib/ride-errors';
import { requireToken } from '@/lib/session';
import { colors, fonts, radius, space, type } from '@/theme/tokens';

/** Which kinds read as an alarm rather than news. */
// A volunteer call is urgent for the same reason an SOS is: somebody is on
// the floor. It is also the one kind here with nowhere to tap through to --
// the alert id travels in the push, not in this table, and a volunteer call
// read three hours later is correctly inert rather than a dead link.
const URGENT = new Set(['sos', 'angel_call', 'document_due']);

export default function NotificationsScreen() {
  const { t, i18n } = useTranslation();
  const [items, setItems] = useState<AppNotification[]>([]);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    try {
      const token = await requireToken();
      const { notifications } = await listNotifications(token);
      setItems(notifications);
      setErrorKey(null);
      // Opening the list is what marks it read; there is no per-row state.
      if (notifications.some((item) => !item.read)) {
        await markNotificationsRead(token).catch(() => undefined);
      }
    } catch (error) {
      setErrorKey(rideErrorKey(error));
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  const open = (item: AppNotification) => {
    if (item.ride_id) {
      router.push(`/(app)/ride/${item.ride_id}`);
    } else if (item.club_id) {
      router.push(`/(app)/clubs/${item.club_id}`);
    } else if (item.bike_id) {
      router.push(`/(app)/garage/${item.bike_id}`);
    } else if (item.segment_id) {
      router.push(`/(app)/segments/${item.segment_id}`);
    }
  };

  return (
    <Screen>
      <ScreenHeader title={t('notifications.title')} />

      {errorKey ? <Text style={styles.error}>{t(errorKey)}</Text> : null}

      <FlatList
        data={items}
        keyExtractor={(item) => item.id}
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
            <Text style={styles.emptyTitle}>{t('notifications.emptyTitle')}</Text>
            <Text style={styles.emptyBody}>{t('notifications.emptyBody')}</Text>
          </View>
        }
        renderItem={({ item }) => {
          const urgent = URGENT.has(item.kind);
          return (
            <Pressable
              accessibilityRole="button"
              disabled={!item.ride_id && !item.club_id && !item.bike_id && !item.segment_id}
              onPress={() => open(item)}
              style={({ pressed }) => [
                styles.row,
                urgent && styles.rowUrgent,
                !item.read && styles.rowUnread,
                pressed && styles.rowPressed,
              ]}
            >
              <View style={[styles.dot, urgent ? styles.dotUrgent : styles.dotNormal]} />
              <View style={styles.rowText}>
                <Text style={[styles.rowTitle, urgent && styles.rowTitleUrgent]}>
                  {t(`notifications.kind.${item.kind}`)}
                </Text>
                <Text style={styles.rowBody} numberOfLines={2}>
                  {t(`notifications.body.${item.kind}`, {
                    // A badge's subject is its key rather than its name: the
                    // row is stored once and read in whichever language the
                    // rider has the app in today.
                    subject:
                      item.kind === 'badge'
                        ? t(`respect.badge.${item.subject}.name`, { defaultValue: item.subject })
                        : item.subject,
                  })}
                </Text>
                <Text style={styles.rowTime}>
                  {formatDateTime(item.created_at, i18n.language)}
                </Text>
              </View>
            </Pressable>
          );
        }}
      />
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
    gap: space.md,
    minHeight: 56,
    padding: space.md,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  rowUnread: {
    backgroundColor: colors.surfaceRaised,
  },
  rowUrgent: {
    borderColor: colors.danger,
  },
  rowPressed: {
    borderColor: colors.muted,
  },
  dot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    marginTop: 6,
  },
  dotNormal: {
    backgroundColor: colors.accent,
  },
  dotUrgent: {
    backgroundColor: colors.danger,
  },
  rowText: {
    flex: 1,
    minWidth: 0,
    gap: space.xs,
  },
  rowTitle: {
    color: colors.text,
    fontFamily: fonts.sansBold,
    fontSize: 15,
  },
  rowTitleUrgent: {
    color: colors.danger,
  },
  rowBody: {
    color: colors.muted,
    fontFamily: fonts.sans,
    fontSize: 13,
    lineHeight: 19,
  },
  rowTime: {
    color: colors.muted,
    fontFamily: fonts.mono,
    fontSize: 11,
  },
  empty: {
    gap: space.sm,
    padding: space.lg,
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  emptyTitle: {
    color: colors.text,
    fontFamily: fonts.sansBold,
    fontSize: type.body,
  },
  emptyBody: {
    color: colors.muted,
    fontFamily: fonts.sans,
    fontSize: type.body,
    lineHeight: 26,
  },
  error: {
    color: colors.danger,
    fontFamily: fonts.sans,
    fontSize: type.caption,
    marginBottom: space.sm,
  },
});
