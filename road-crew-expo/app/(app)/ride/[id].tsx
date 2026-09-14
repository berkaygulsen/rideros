import { useCallback, useEffect, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { RideInviteCard } from '@/components/ride/InviteCard';
import { MemberSheet } from '@/components/ride/MemberSheet';
import { ReadinessCard } from '@/components/ride/ReadinessCard';
import { RideMap, type FollowMode } from '@/components/ride/RideMap';
import { SosButton } from '@/components/ride/SosButton';
import { Button } from '@/components/ui/Button';
import { Screen } from '@/components/ui/Screen';
import { LazyVoiceDock } from '@/components/voice/LazyVoiceDock';
import { useRideSocket } from '@/hooks/useRideSocket';
import {
  cancelRide,
  endRide,
  getRide,
  leaveRide,
  sendSos,
  startRide,
  type RideDetail,
} from '@/lib/api';
import { ApiError } from '@/lib/api';
import { isProError, rideErrorKey } from '@/lib/ride-errors';
import {
  getCurrentFix,
  requestTrackingPermissions,
  startRideTracking,
  stopRideTracking,
  type TrackingMode,
} from '@/lib/ride-tracking';
import { requireToken } from '@/lib/session';
import { useAuthStore } from '@/store/auth';
import { colors, radius, space, type } from '@/theme/tokens';

export default function RideScreen() {
  const { t } = useTranslation();
  const { id } = useLocalSearchParams<{ id: string }>();
  const selfId = useAuthStore((state) => state.user?.id ?? '');
  const unit = useAuthStore((state) => state.profile?.unit_system ?? 'metric');

  const [ride, setRide] = useState<RideDetail | null>(null);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [membersOpen, setMembersOpen] = useState(false);
  const [follow, setFollow] = useState<FollowMode>('me');
  const [trackingMode, setTrackingMode] = useState<TrackingMode>('balanced');
  const [locationDenied, setLocationDenied] = useState(false);
  // Kept apart from errorKey so the screen can offer the upgrade, not just the text.
  const [lastError, setLastError] = useState<unknown>(null);
  const insets = useSafeAreaInsets();

  const reload = useCallback(async () => {
    try {
      const token = await requireToken();
      setRide(await getRide(token, id));
      setErrorKey(null);
    } catch (error) {
      // Removed from the ride: there is nothing left on this screen to show,
      // and the map would otherwise sit there frozen on the last fix.
      if (error instanceof ApiError && (error.reason === 'kicked' || error.reason === 'not_member')) {
        await stopRideTracking();
        router.replace('/(app)');
        return;
      }
      setErrorKey(rideErrorKey(error));
    }
  }, [id]);

  useFocusEffect(
    useCallback(() => {
      void reload();
    }, [reload]),
  );

  const live = ride?.status === 'live';
  const isOwner = ride?.owner_id === selfId;
  const leaderId = ride?.members.find((m) => m.role === 'leader')?.user_id ?? null;

  const socket = useRideSocket(live ? id : null, live, {
    onMembershipChange: () => void reload(),
    // The owner ended the ride under everyone: pick up the new status.
    onRideEnded: () => void reload(),
  });

  // Reporting position is what puts this rider on everyone else's map. It runs
  // in its own background task so it survives the screen being closed and the
  // phone being locked, which is where a motorcycle phone spends the ride.
  useEffect(() => {
    if (!live) {
      return;
    }
    let cancelled = false;
    void (async () => {
      const permission = await requestTrackingPermissions();
      if (cancelled) {
        return;
      }
      if (!permission.foreground) {
        setLocationDenied(true);
        return;
      }
      setLocationDenied(false);
      await startRideTracking(id, trackingMode);
    })();
    return () => {
      cancelled = true;
      void stopRideTracking();
    };
  }, [live, id, trackingMode]);

  const run = (fn: () => Promise<void>) => {
    setBusy(true);
    setErrorKey(null);
    void (async () => {
      try {
        await fn();
      } catch (error) {
        setLastError(error);
        setErrorKey(rideErrorKey(error));
      } finally {
        setBusy(false);
      }
    })();
  };

  const onStart = () => run(async () => setRide(await startRide(await requireToken(), id)));

  const onEnd = () =>
    confirmThen(t('ride.confirmEnd'), t('ride.end'), t('common.cancel'), () =>
      run(async () => {
        await stopRideTracking();
        setRide(await endRide(await requireToken(), id));
      }),
    );

  const onCancel = () =>
    confirmThen(t('ride.confirmCancel'), t('ride.cancel'), t('common.cancel'), () =>
      run(async () => {
        setRide(await cancelRide(await requireToken(), id));
      }),
    );

  const onLeave = () =>
    confirmThen(t('ride.confirmLeave'), t('ride.leave'), t('common.cancel'), () =>
      run(async () => {
        await stopRideTracking();
        await leaveRide(await requireToken(), id);
        router.replace('/(app)');
      }),
    );

  const onSos = () =>
    run(async () => {
      // The server falls back to the last fix it stored; sending a fresh one
      // covers the rider who never gave location permission.
      const fix = await getCurrentFix();
      await sendSos(await requireToken(), id, {
        lat: fix?.coords.latitude,
        lng: fix?.coords.longitude,
      });
    });

  if (!ride) {
    return (
      <Screen>
        <Button label={t('common.back')} variant="ghost" onPress={() => router.back()} />
        <Text style={styles.wait}>{errorKey ? t(errorKey) : t('common.loading')}</Text>
      </Screen>
    );
  }

  if (ride.status === 'ended' || ride.status === 'cancelled') {
    return (
      <Screen scroll>
        <Button label={t('common.back')} variant="ghost" onPress={() => router.replace('/(app)')} />
        <Text style={styles.title}>{ride.title}</Text>
        <Text style={styles.body}>{t(`ride.closed.${ride.status}`)}</Text>
        {ride.status === 'ended' ? (
          <Button
            label={t('ride.viewSummary')}
            onPress={() => router.replace(`/(app)/history/${ride.id}`)}
          />
        ) : null}
      </Screen>
    );
  }

  if (!live) {
    return (
      <Screen scroll>
        <Button label={t('common.back')} variant="ghost" onPress={() => router.back()} />
        <Text style={styles.title}>{ride.title}</Text>
        <Text style={styles.body}>{t('ride.lobbyBody')}</Text>

        {errorKey ? <Text style={styles.error}>{t(errorKey)}</Text> : null}
        {isProError(lastError) ? (
          <Button label={t('paywall.open')} onPress={() => router.push('/(app)/paywall')} />
        ) : null}

        <View style={styles.form}>
          <ReadinessCard />

          <RideInviteCard rideId={ride.id} canRotate={isOwner} />

          <Button
            label={t('ride.seats', {
              n: ride.members.filter((m) => m.status === 'joined').length,
              capacity: ride.capacity,
            })}
            variant="secondary"
            onPress={() => setMembersOpen(true)}
          />

          {isOwner && ride.capacity < 20 ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => router.push('/(app)/paywall')}
              style={styles.upsell}
            >
              <Text style={styles.upsellText}>
                {t('ride.capacityUpsell', { capacity: ride.capacity })}
              </Text>
            </Pressable>
          ) : null}

          {isOwner ? (
            <>
              <Button label={t('ride.start')} onPress={onStart} loading={busy} />
              <Button label={t('ride.cancel')} variant="ghost" onPress={onCancel} loading={busy} />
            </>
          ) : (
            <>
              <Text style={styles.wait}>{t('ride.waitingForOwner')}</Text>
              <Button label={t('ride.leave')} variant="ghost" onPress={onLeave} loading={busy} />
            </>
          )}
        </View>

        <MemberSheet
          visible={membersOpen}
          onClose={() => setMembersOpen(false)}
          ride={ride}
          riders={socket.riders}
          selfId={selfId}
          unit={unit}
          onChanged={setRide}
        />
      </Screen>
    );
  }

  const joinedCount = ride.members.filter((m) => m.status === 'joined').length;
  const alert = socket.alerts[0];

  return (
    <View style={styles.live}>
      <View style={styles.map}>
        <RideMap
          riders={socket.riders}
          members={ride.members}
          selfId={selfId}
          leaderId={leaderId}
          alerts={socket.alerts}
          follow={follow}
          onPanned={() => setFollow('free')}
        />

        <View style={[styles.topBar, { top: insets.top + space.sm }]}>
          <Pressable
            accessibilityRole="button"
            onPress={() => router.back()}
            style={styles.topButton}
          >
            <Text style={styles.topLabel}>{t('common.back')}</Text>
          </Pressable>
          <View style={styles.topStatus}>
            <View style={[styles.dot, socket.connected && styles.dotLive]} />
            <Text style={styles.topLabel} numberOfLines={1}>
              {ride.title}
            </Text>
          </View>
          <Pressable
            accessibilityRole="button"
            onPress={() => setMembersOpen(true)}
            style={styles.topButton}
          >
            <Text style={styles.topLabel}>{joinedCount}</Text>
          </Pressable>
        </View>

        <View style={[styles.followBar, { bottom: space.md }]}>
          <FollowChip label={t('ride.follow.me')} active={follow === 'me'} onPress={() => setFollow('me')} />
          <FollowChip
            label={t('ride.follow.leader')}
            active={follow === 'leader'}
            onPress={() => setFollow('leader')}
            disabled={!leaderId}
          />
          <FollowChip
            label={t(`ride.tracking.${trackingMode}`)}
            active={trackingMode === 'high'}
            onPress={() => setTrackingMode((m) => (m === 'high' ? 'balanced' : 'high'))}
          />
        </View>

        {alert ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => socket.dismissAlert(alert.id)}
            style={[styles.alert, { top: insets.top + space.sm + 56 }]}
          >
            <Text style={styles.alertTitle}>{t('ride.sos.alert', { name: alert.name })}</Text>
            <Text style={styles.alertBody}>{alert.note || t('ride.sos.alertBody')}</Text>
          </Pressable>
        ) : null}
      </View>

      <ScrollView style={styles.panel} contentContainerStyle={styles.panelContent}>
        {locationDenied ? <Text style={styles.warning}>{t('ride.locationDenied')}</Text> : null}
        {errorKey ? <Text style={styles.error}>{t(errorKey)}</Text> : null}

        <LazyVoiceDock rideId={ride.id} live={live} onRideClosed={() => void reload()} />

        <SosButton onTrigger={onSos} disabled={busy} />

        {isOwner ? (
          <Button label={t('ride.end')} variant="secondary" onPress={onEnd} loading={busy} />
        ) : (
          <Button label={t('ride.leave')} variant="ghost" onPress={onLeave} loading={busy} />
        )}
      </ScrollView>

      <MemberSheet
        visible={membersOpen}
        onClose={() => setMembersOpen(false)}
        ride={ride}
        riders={socket.riders}
        selfId={selfId}
        unit={unit}
        onChanged={setRide}
      />
    </View>
  );
}

function FollowChip({
  label,
  active,
  onPress,
  disabled = false,
}: {
  label: string;
  active: boolean;
  onPress: () => void;
  disabled?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: active, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[styles.chip, active && styles.chipActive, disabled && styles.chipDisabled]}
    >
      <Text style={[styles.chipLabel, active && styles.chipLabelActive]}>{label}</Text>
    </Pressable>
  );
}

function confirmThen(
  message: string,
  confirmLabel: string,
  cancelLabel: string,
  action: () => void,
) {
  Alert.alert(confirmLabel, message, [
    { text: cancelLabel, style: 'cancel' },
    { text: confirmLabel, style: 'destructive', onPress: action },
  ]);
}

const styles = StyleSheet.create({
  live: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  map: {
    flex: 1,
  },
  topBar: {
    position: 'absolute',
    left: space.md,
    right: space.md,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
  },
  topButton: {
    minWidth: 56,
    minHeight: 44,
    paddingHorizontal: space.md,
    borderRadius: radius.md,
    backgroundColor: 'rgba(11,13,16,0.85)',
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  topStatus: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    minHeight: 44,
    paddingHorizontal: space.md,
    borderRadius: radius.md,
    backgroundColor: 'rgba(11,13,16,0.85)',
    borderWidth: 1,
    borderColor: colors.border,
  },
  topLabel: {
    color: colors.text,
    fontSize: type.caption,
    fontWeight: '700',
  },
  dot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: colors.muted,
  },
  dotLive: {
    backgroundColor: colors.success,
  },
  followBar: {
    position: 'absolute',
    left: space.md,
    right: space.md,
    flexDirection: 'row',
    gap: space.sm,
  },
  chip: {
    flex: 1,
    minHeight: 44,
    borderRadius: radius.pill,
    backgroundColor: 'rgba(11,13,16,0.85)',
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: space.sm,
  },
  chipActive: {
    backgroundColor: colors.accent,
    borderColor: colors.accent,
  },
  chipDisabled: {
    opacity: 0.4,
  },
  chipLabel: {
    color: colors.muted,
    fontSize: type.caption,
    fontWeight: '700',
  },
  chipLabelActive: {
    color: colors.text,
  },
  alert: {
    position: 'absolute',
    left: space.md,
    right: space.md,
    backgroundColor: colors.danger,
    borderRadius: radius.md,
    padding: space.md,
    gap: space.xs,
  },
  alertTitle: {
    color: colors.text,
    fontSize: type.body,
    fontWeight: '800',
  },
  alertBody: {
    color: colors.text,
    fontSize: type.caption,
  },
  panel: {
    maxHeight: '48%',
    borderTopWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.bg,
  },
  panelContent: {
    padding: space.lg,
    gap: space.md,
    paddingBottom: space.xl,
  },
  title: {
    color: colors.text,
    fontSize: type.title,
    fontWeight: '800',
    marginTop: space.sm,
  },
  body: {
    color: colors.muted,
    fontSize: type.body,
    lineHeight: 26,
    marginTop: space.sm,
    marginBottom: space.lg,
  },
  form: {
    gap: space.md,
  },
  wait: {
    color: colors.muted,
    fontSize: type.body,
    textAlign: 'center',
  },
  upsell: {
    backgroundColor: colors.surfaceRaised,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.accent,
    padding: space.md,
  },
  upsellText: {
    color: colors.text,
    fontSize: type.caption,
    lineHeight: 22,
  },
  warning: {
    color: colors.accent,
    fontSize: type.caption,
    textAlign: 'center',
  },
  error: {
    color: colors.danger,
    fontSize: type.caption,
    textAlign: 'center',
  },
});
