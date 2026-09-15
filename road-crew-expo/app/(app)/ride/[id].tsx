import { useCallback, useEffect, useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';

import { RideInviteCard } from '@/components/ride/InviteCard';
import { MemberSheet } from '@/components/ride/MemberSheet';
import { ReadinessCard } from '@/components/ride/ReadinessCard';
import { GroupPill, LiveStats, SpeedPill } from '@/components/ride/LiveHud';
import { RiderRail } from '@/components/ride/RiderRail';
import { SosHold, SosIncoming, SosSent } from '@/components/ride/SosOverlays';
import { RideMap, type FollowMode } from '@/components/ride/RideMap';
import { SosButton } from '@/components/ride/SosButton';
import { Button } from '@/components/ui/Button';
import { Screen } from '@/components/ui/Screen';
import { goBack } from '@/components/ui/ScreenHeader';
import { LazyVoiceDock } from '@/components/voice/LazyVoiceDock';
import { useRideSocket } from '@/hooks/useRideSocket';
import {
  endRide,
  getRide,
  leaveRide,
  sendSos,
  startRide,
  type RideDetail,
} from '@/lib/api';
import { ApiError } from '@/lib/api';
import { formatDateTime, formatDistance, formatDuration } from '@/lib/format';
import { group as groupOf } from '@/lib/rider-rows';
import { isProError, rideErrorKey } from '@/lib/ride-errors';
import {
  getCurrentFix,
  markRideSos,
  requestTrackingPermissions,
  startRideTracking,
  stopRideTracking,
  type TrackingMode,
} from '@/lib/ride-tracking';
import { requireToken } from '@/lib/session';
import { useAuthStore } from '@/store/auth';
import { colors, fonts, radius, space, type } from '@/theme/tokens';

export default function RideScreen() {
  const { t, i18n } = useTranslation();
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
  const [sosProgress, setSosProgress] = useState(0);
  const [sosSentAt, setSosSentAt] = useState<number | null>(null);
  const [focus, setFocus] = useState<{ lat: number; lng: number; key: string } | null>(null);
  const [now, setNow] = useState(() => Date.now());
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
        router.replace('/(app)/(tabs)');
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
  // Nothing promotes a rider to 'leader' yet, so without the owner fallback the
  // follow-the-leader chip is disabled on every ride there has ever been.
  const leaderId =
    ride?.members.find((m) => m.role === 'leader')?.user_id ??
    ride?.members.find((m) => m.role === 'owner')?.user_id ??
    null;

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

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  // Someone in the group pressed it. The live activity is what a rider with a
  // locked phone actually sees, so it has to go red for their SOS too.
  const alertId = socket.alerts[0]?.id ?? null;
  useEffect(() => {
    if (alertId != null) {
      markRideSos();
    }
  }, [alertId]);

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

  const onLeave = () =>
    confirmThen(t('ride.confirmLeave'), t('ride.leave'), t('common.cancel'), () =>
      run(async () => {
        await stopRideTracking();
        await leaveRide(await requireToken(), id);
        router.replace('/(app)/(tabs)');
      }),
    );

  const onSos = () =>
    run(async () => {
      setSosSentAt(Date.now());
      markRideSos();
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
        <Button label={t('common.back')} variant="ghost" onPress={() => goBack()} />
        <Text style={styles.wait}>{errorKey ? t(errorKey) : t('common.loading')}</Text>
      </Screen>
    );
  }

  if (ride.status === 'ended' || ride.status === 'cancelled') {
    return (
      <Screen scroll>
        <Button label={t('common.back')} variant="ghost" onPress={() => router.replace('/(app)/(tabs)')} />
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
    const seats = ride.members.filter((m) => m.status === 'joined');
    const startsAt = ride.starts_at ? new Date(ride.starts_at) : null;
    const countdown =
      startsAt && startsAt.getTime() > now
        ? formatDuration((startsAt.getTime() - now) / 1000, i18n.language)
        : null;

    return (
      <Screen scroll>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('common.back')}
          onPress={() => goBack()}
          style={styles.backButton}
        >
          <Text style={styles.backLabel}>←</Text>
        </Pressable>

        <Text style={styles.overline}>
          {countdown
            ? t('ride.lobby.countdown', { time: countdown })
            : t('ride.lobby.label')}
        </Text>
        <Text style={styles.lobbyTitle}>{ride.title}</Text>
        <Text style={styles.lobbyMeta}>
          {formatDateTime(ride.starts_at ?? ride.created_at, i18n.language)} ·{' '}
          {t('ride.seats', { n: seats.length, capacity: ride.capacity })}
        </Text>

        {errorKey ? <Text style={styles.error}>{t(errorKey)}</Text> : null}
        {isProError(lastError) ? (
          <Button label={t('paywall.open')} onPress={() => router.push('/(app)/paywall')} />
        ) : null}

        <View style={styles.form}>
          <ReadinessCard />

          <RideInviteCard rideId={ride.id} canRotate={isOwner} />

          <Text style={styles.overline}>
            {t('ride.lobby.riders', { n: seats.length })}
          </Text>
          <View style={styles.seatList}>
            {seats.map((member) => (
              <View key={member.user_id} style={styles.seat}>
                <View style={styles.seatAvatar}>
                  <Text style={styles.seatInitials}>
                    {(member.display_name || member.username).slice(0, 2).toLocaleUpperCase('tr')}
                  </Text>
                </View>
                <View style={styles.seatText}>
                  <Text style={styles.seatName} numberOfLines={1}>
                    {member.display_name || member.username}
                    {member.user_id === selfId ? ` · ${t('ride.members.you')}` : ''}
                  </Text>
                  <Text style={styles.seatRole}>
                    {t(`ride.role.${member.role}`).toLocaleUpperCase('tr')}
                  </Text>
                </View>
              </View>
            ))}
          </View>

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
              <View style={styles.lobbyActions}>
                <View style={styles.lobbyAction}>
                  <Button
                    label={t('ride.lobby.manage')}
                    variant="secondary"
                    onPress={() => setMembersOpen(true)}
                  />
                </View>
                <View style={styles.lobbyAction}>
                  <Button
                    label={t('editRide.short')}
                    variant="secondary"
                    onPress={() => router.push(`/(app)/ride/edit/${ride.id}`)}
                  />
                </View>
              </View>
              <Button label={t('ride.start')} onPress={onStart} loading={busy} />
              <Text style={styles.lobbyNote}>{t('ride.lobby.ownerNote')}</Text>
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
  // The server fans an SOS out to the whole ride, sender included. Telling a
  // rider that they are asking for help is not news; they get the sent banner.
  const alert = socket.alerts.find((item) => item.user_id !== selfId);
  const group = groupOf(socket.riders, ride.members, selfId);
  const me = socket.riders.find((rider) => rider.user_id === selfId);

  const closeSheets = () => {
    setMembersOpen(false);
    setSosSentAt(null);
  };

  return (
    <View style={styles.live}>
      <RideMap
        riders={socket.riders}
        members={ride.members}
        selfId={selfId}
        leaderId={leaderId}
        alerts={socket.alerts}
        follow={follow}
        focus={focus}
        onPanned={() => setFollow('free')}
      />

      <LinearGradient
        pointerEvents="none"
        colors={[colors.bg, 'rgba(11,13,16,0)']}
        style={styles.scrimTop}
      />

      <View
        pointerEvents="box-none"
        style={[styles.hud, { top: insets.top + space.sm }]}
      >
        <View style={styles.topBar}>
          <Pressable
            accessibilityRole="button"
            onPress={() => goBack()}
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
            accessibilityLabel={t('ride.members.title', { n: joinedCount })}
            onPress={() => setMembersOpen(true)}
            style={styles.topButton}
          >
            <Text style={styles.topLabel}>{joinedCount}</Text>
          </Pressable>
        </View>

        <LiveStats
          elapsed={
            ride.started_at
              ? formatDuration((now - new Date(ride.started_at).getTime()) / 1000, i18n.language)
              : '—'
          }
          distance={me ? formatDistance(me.distance_m, unit) : '—'}
          spread={group.spreadM > 0 ? formatDistance(group.spreadM, unit) : '—'}
          stretched={group.laggingCount > 0}
        />

        <View style={styles.pills}>
          <SpeedPill
            label={me?.speed != null ? String(Math.round(me.speed * (unit === 'imperial' ? 2.23694 : 3.6))) : '—'}
            unit={unit === 'imperial' ? 'mph' : 'km/s'}
          />
          <GroupPill group={group} />
        </View>

        {locationDenied ? <Text style={styles.warning}>{t('ride.locationDenied')}</Text> : null}
        {errorKey ? <Text style={styles.error}>{t(errorKey)}</Text> : null}
      </View>

      <View
        pointerEvents="box-none"
        style={[styles.bottom, { paddingBottom: Math.max(insets.bottom, space.md) }]}
      >
        <View style={styles.followBar}>
          <FollowChip
            label={t('ride.follow.me')}
            active={follow === 'me'}
            onPress={() => setFollow('me')}
          />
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

        <RiderRail
          rows={group.rows}
          unit={unit}
          now={now}
          onPress={() => setMembersOpen(true)}
        />

        {sosSentAt != null ? (
          <SosSent
            at={sosSentAt}
            now={now}
            riders={joinedCount - 1}
            onDismiss={() => setSosSentAt(null)}
          />
        ) : null}

        <View style={styles.dock}>
          <LazyVoiceDock
            rideId={ride.id}
            live={live}
            onRideClosed={() => void reload()}
            layout="dock"
            trailing={<SosButton onTrigger={onSos} onProgress={setSosProgress} disabled={busy} />}
          />
        </View>
      </View>

      {sosProgress > 0 ? <SosHold progress={sosProgress} /> : null}

      {alert ? (
        <SosIncoming
          name={alert.name}
          note={alert.note}
          canLocate={alert.lat != null && alert.lng != null}
          onShowOnMap={() => {
            if (alert.lat != null && alert.lng != null) {
              setFollow('free');
              setFocus({ lat: alert.lat, lng: alert.lng, key: alert.id });
            }
            socket.dismissAlert(alert.id);
          }}
          onDismiss={() => socket.dismissAlert(alert.id)}
        />
      ) : null}

      <MemberSheet
        visible={membersOpen}
        onClose={() => setMembersOpen(false)}
        ride={ride}
        riders={socket.riders}
        selfId={selfId}
        unit={unit}
        onChanged={setRide}
        onEnd={() => {
          closeSheets();
          onEnd();
        }}
        onLeave={() => {
          closeSheets();
          onLeave();
        }}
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
  backButton: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.sm,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    marginBottom: space.md,
  },
  backLabel: {
    color: colors.muted,
    fontFamily: fonts.mono,
    fontSize: 16,
  },
  overline: {
    color: colors.muted,
    fontFamily: fonts.monoMedium,
    fontSize: 11,
    letterSpacing: 1.5,
  },
  lobbyTitle: {
    color: colors.text,
    fontFamily: fonts.sansBold,
    fontSize: type.display,
    letterSpacing: -0.6,
    marginTop: space.sm,
  },
  lobbyMeta: {
    color: colors.muted,
    fontFamily: fonts.sans,
    fontSize: type.caption,
    marginTop: space.sm,
    marginBottom: space.lg,
  },
  lobbyActions: {
    flexDirection: 'row',
    gap: space.sm,
  },
  lobbyAction: {
    flex: 1,
  },
  lobbyNote: {
    color: colors.muted,
    fontFamily: fonts.sans,
    fontSize: 12,
    lineHeight: 17,
  },
  seatList: {
    gap: space.sm,
  },
  seat: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    minHeight: 56,
    paddingVertical: space.sm,
    paddingHorizontal: space.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
  },
  seatAvatar: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: colors.surfaceRaised,
    alignItems: 'center',
    justifyContent: 'center',
  },
  seatInitials: {
    color: colors.muted,
    fontFamily: fonts.monoMedium,
    fontSize: 13,
  },
  seatText: {
    flex: 1,
    minWidth: 0,
    gap: 3,
  },
  seatName: {
    color: colors.text,
    fontFamily: fonts.sansBold,
    fontSize: 14,
  },
  seatRole: {
    color: colors.muted,
    fontFamily: fonts.mono,
    fontSize: 11,
    letterSpacing: 0.9,
  },
  live: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  map: {
    flex: 1,
  },
  // The map runs edge to edge; a scrim under the top controls keeps them
  // readable over a pale stretch of coastline.
  scrimTop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 160,
  },
  // Everything floating over the map lives in one of two stacks, so a rider
  // strip and an SOS banner can never land on top of each other.
  hud: {
    position: 'absolute',
    left: 0,
    right: 0,
    gap: space.sm,
  },
  bottom: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    gap: space.sm,
  },
  pills: {
    marginHorizontal: space.md,
    gap: space.sm,
    alignItems: 'flex-start',
  },
  dock: {
    marginHorizontal: space.md,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    marginHorizontal: space.md,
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
    flexDirection: 'row',
    gap: space.sm,
    marginHorizontal: space.md,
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
    marginHorizontal: space.md,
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
