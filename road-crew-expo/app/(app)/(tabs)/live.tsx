import { useCallback, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { Button } from '@/components/ui/Button';
import { Screen } from '@/components/ui/Screen';
import { listRides, type RideSummary } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { rideErrorKey } from '@/lib/ride-errors';
import { requireToken } from '@/lib/session';
import { colors, radius, space, type } from '@/theme/tokens';

/**
 * One tap back into whatever is running. A rider who locked the phone at a
 * petrol stop should not have to remember which list their ride was in.
 *
 * It deliberately does not open the ride on its own: dropping someone into a
 * full-screen map because they brushed a tab is not a thing to do to a phone
 * mounted on handlebars.
 */
export default function LiveScreen() {
  const { t, i18n } = useTranslation();
  const [rides, setRides] = useState<RideSummary[]>([]);
  const [errorKey, setErrorKey] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const { rides: live } = await listRides(await requireToken(), 'live');
      setRides(live);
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
      <Text style={styles.title}>{t('live.title')}</Text>

      {errorKey ? <Text style={styles.error}>{t(errorKey)}</Text> : null}

      {rides.length === 0 ? (
        <View style={styles.empty}>
          <Text style={styles.emptyTitle}>{t('live.emptyTitle')}</Text>
          <Text style={styles.emptyBody}>{t('live.emptyBody')}</Text>
        </View>
      ) : (
        <View style={styles.list}>
          {rides.map((ride) => (
            <Pressable
              key={ride.id}
              accessibilityRole="button"
              onPress={() => router.push(`/(app)/ride/${ride.id}`)}
              style={({ pressed }) => [styles.card, pressed && styles.cardPressed]}
            >
              <View style={styles.badge}>
                <View style={styles.dot} />
                <Text style={styles.badgeLabel}>{t('ride.status.live')}</Text>
              </View>
              <Text style={styles.cardTitle} numberOfLines={1}>
                {ride.title}
              </Text>
              <Text style={styles.cardMeta}>
                {ride.code} · {formatDateTime(ride.started_at ?? ride.created_at, i18n.language)}
              </Text>
              <Button label={t('live.open')} onPress={() => router.push(`/(app)/ride/${ride.id}`)} />
            </Pressable>
          ))}
        </View>
      )}

      <View style={styles.actions}>
        <Button label={t('home.createRide')} onPress={() => router.push('/(app)/ride/create')} />
        <Button
          label={t('home.joinRide')}
          variant="secondary"
          onPress={() => router.push('/(app)/ride/join')}
        />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  title: {
    color: colors.text,
    fontSize: type.title,
    fontWeight: '800',
    marginTop: space.sm,
    marginBottom: space.md,
  },
  list: {
    flex: 1,
    gap: space.sm,
  },
  empty: {
    flex: 1,
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: space.lg,
    justifyContent: 'center',
    gap: space.sm,
  },
  emptyTitle: {
    color: colors.text,
    fontSize: type.body,
    fontWeight: '700',
  },
  emptyBody: {
    color: colors.muted,
    fontSize: type.body,
    lineHeight: 26,
  },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.accent,
    padding: space.md,
    gap: space.sm,
  },
  cardPressed: {
    backgroundColor: colors.surfaceRaised,
  },
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
  },
  dot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: colors.success,
  },
  badgeLabel: {
    color: colors.success,
    fontSize: type.caption,
    fontWeight: '800',
    letterSpacing: 1,
  },
  cardTitle: {
    color: colors.text,
    fontSize: type.title,
    fontWeight: '800',
  },
  cardMeta: {
    color: colors.muted,
    fontSize: type.caption,
  },
  actions: {
    gap: space.sm,
    paddingTop: space.md,
  },
  error: {
    color: colors.danger,
    fontSize: type.caption,
    marginBottom: space.sm,
  },
});
