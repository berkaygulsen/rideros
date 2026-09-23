import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';

import { RideInviteCard } from '@/components/ride/InviteCard';
import { MemberSheet } from '@/components/ride/MemberSheet';
import { ReadinessCard } from '@/components/ride/ReadinessCard';
import {
  CoolingScreen,
  CornerCard,
  CrewBar,
  DetachedBanner,
  GroupPill,
  LeanTile,
  LiveStats,
  SpeedPill,
} from '@/components/ride/LiveHud';
import { CrashCountdown, IceSheet } from '@/components/ride/CrashOverlays';
import { FollowCard } from '@/components/ride/FollowCard';
import { RiderRail } from '@/components/ride/RiderRail';
import { SosHold, SosIncoming, SosSent } from '@/components/ride/SosOverlays';
import {
  GloveLock,
  HazardBanner,
  HazardButton,
  HazardPad,
  HazardPrompt,
} from '@/components/ride/HazardOverlays';
import { RideMap, type FollowMode } from '@/components/ride/RideMap';
import { SosButton } from '@/components/ride/SosButton';
import { Button } from '@/components/ui/Button';
import { Screen } from '@/components/ui/Screen';
import { goBack } from '@/components/ui/ScreenHeader';
import { LazyVoiceDock } from '@/components/voice/LazyVoiceDock';
import { useRideSocket } from '@/hooks/useRideSocket';
import {
  ackSos,
  checkInRide,
  deleteHazard,
  endRide,
  getRide,
  leaveRide,
  listCornerMarks,
  markCorner,
  passCorner,
  releaseCorner,
  reportHazard,
  sendGroupSignal,
  startRide,
  type GroupSignal,
  type HazardPin,
  type RideDetail,
} from '@/lib/api';
import { ApiError } from '@/lib/api';
import { formatDateTime, formatDistance, formatDuration } from '@/lib/format';
import {
  rollCall,
  trackBreakaway,
  trackCorners,
  type BreakawayState,
  type CornerProgress,
} from '@/lib/crew';
import { shouldFlagNovice } from '@/lib/respect';
import { kmToStop, LOW_RANGE_KM, lowestRange, REST_WARN_KM } from '@/lib/fuel';
import { say } from '@/lib/speech';
import { rememberParking } from '@/lib/garage-ui';
import type { HazardKind } from '@/lib/hazards';
import { hazardLabel, remainingLabel } from '@/lib/hazards-ui';
import { loadIce } from '@/lib/ice';
import { queuedCount, roadCache } from '@/lib/offline-store';
import { loadPrefs, prefs } from '@/lib/prefs';
import {
  answerQuestion,
  dismissQuestion,
  forgetHazard,
  recordVote,
  roadState,
  subscribeRoad,
  type RoadState,
} from '@/lib/road-watch';
import { group as groupOf } from '@/lib/rider-rows';
import { isProError, rideErrorKey } from '@/lib/ride-errors';
import {
  getCurrentFix,
  clearRideSos,
  markRideSos,
  requestTrackingPermissions,
  startRideTracking,
  stopRideTracking,
  type TrackingMode,
} from '@/lib/ride-tracking';
import { requireToken } from '@/lib/session';
import {
  beginAlert,
  calibrate,
  cancelAlert,
  checkCooling,
  finishTelemetry,
  subscribeTelemetry,
  telemetryState,
  wakeScreen,
  type TelemetryState,
} from '@/lib/telemetry';
import type { Conditions } from '@/lib/weather';
import { SOLO } from '@/lib/solo';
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
  // Everything the background task has learned about the road: the pins in
  // range, the warning it just spoke, the question it is asking, the weather
  // and what is left in the tank. The screen only ever reads it.
  const [road, setRoad] = useState<RoadState>(() => roadState());
  const [padOpen, setPadOpen] = useState(false);
  const [locked, setLocked] = useState(false);
  const [glove, setGlove] = useState(() => prefs().gloveMode);
  // Everything the sensors have learned: lean angle, the maxima, the crash
  // countdown, and whether the phone has taken its own screen away. Like the
  // road watch, the screen only ever reads it -- the loop that fills it runs
  // whether or not this screen is mounted, which is the whole point.
  const [tele, setTele] = useState<TelemetryState>(() => telemetryState());
  const [cardOpen, setCardOpen] = useState(false);
  const insets = useSafeAreaInsets();

  useEffect(() => subscribeRoad(setRoad), []);
  useEffect(() => subscribeTelemetry(setTele), []);
  // The card is read off the keychain, and the one moment it is needed is one
  // where nothing may be awaited. Warmed here, while the rider is still
  // looking at the screen.
  useEffect(() => {
    void loadIce();
  }, []);
  useEffect(() => {
    void loadPrefs().then((loaded) => setGlove(loaded.gloveMode));
  }, []);
  // What is on this phone: the trace so far and how many fixes the valley
  // swallowed. Polled on the same second as the clock rather than subscribed
  // to, because both change at the cadence of a location fix and a second
  // subscription would be a second thing to unsubscribe.
  const [offline, setOffline] = useState(() => ({
    trace: roadCache().trace,
    queued: queuedCount(),
  }));
  useEffect(() => {
    const timer = setInterval(
      () => setOffline({ trace: roadCache().trace, queued: queuedCount() }),
      5000,
    );
    return () => clearInterval(timer);
  }, []);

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
  // A ride of one: no invite to share, no voice room to join, nobody to follow.
  const solo = ride?.visibility === SOLO;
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
    const timer = setInterval(() => {
      setNow(Date.now());
      // The screen budget can only come due while a screen is lit, so this is
      // where it is checked rather than on a timer of its own.
      checkCooling();
    }, 1000);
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

  // Everything group-shaped is worked out up here rather than in the render
  // below, because the effects that speak it out loud are hooks and the
  // render happens after three early returns.
  const members = ride?.members;
  const group = useMemo(
    () => groupOf(socket.riders, members ?? [], selfId),
    [socket.riders, members, selfId],
  );
  const me = useMemo(
    () => socket.riders.find((rider) => rider.user_id === selfId),
    [socket.riders, selfId],
  );
  const nameOf = useCallback(
    (userId: string) => {
      const member = members?.find((m) => m.user_id === userId);
      return member?.display_name || member?.username || '';
    },
    [members],
  );

  // Who has actually been left behind, as opposed to merely being a long way
  // back or having ridden into a tunnel. The state lives in a ref because it
  // is a clock, not something the screen draws: only the conclusion is.
  const breakaway = useRef<BreakawayState>({});
  const [detachedIds, setDetachedIds] = useState<string[]>([]);
  useEffect(() => {
    if (!live || solo) {
      return;
    }
    const outcome = trackBreakaway(group.rows, breakaway.current, Date.now());
    breakaway.current = outcome.state;
    setDetachedIds((previous) =>
      previous.length === outcome.detachedIds.length &&
      previous.every((id, i) => id === outcome.detachedIds[i])
        ? previous
        : outcome.detachedIds,
    );
    // Said once each, on the tick the gap became real. Everyone on the ride
    // hears it, including the rider it is about -- who is the one person who
    // cannot see their own card go red from where they are.
    for (const id of outcome.newlyDetachedIds) {
      say({
        id: `detached:${id}`,
        channel: 'group',
        text: t('crew.speech.detached', { name: nameOf(id) }),
        speedMs: me?.speed,
      });
    }
    for (const id of outcome.rejoinedIds) {
      say({
        id: `rejoined:${id}`,
        channel: 'group',
        text: t('crew.speech.rejoined', { name: nameOf(id) }),
        speedMs: me?.speed,
      });
    }
  }, [group, live, solo, nameOf, me?.speed, t]);

  // Corner marking. This phone reports its own rider past a junction off its
  // own fix; the server never watches the location stream for proximity.
  const cornerProgress = useRef<CornerProgress>({});
  const [dismissedMarks, setDismissedMarks] = useState<string[]>([]);
  useEffect(() => {
    if (!live || solo || !me) {
      return;
    }
    const { progress, passedIds } = trackCorners(
      socket.marks,
      me,
      selfId,
      cornerProgress.current,
    );
    cornerProgress.current = progress;
    if (passedIds.length === 0) {
      return;
    }
    void (async () => {
      const token = await requireToken();
      for (const markId of passedIds) {
        // A lost pass costs the marker a wait, which the manual release
        // exists for; interrupting a moving rider about it would cost more.
        await passCorner(token, markId).catch(() => {});
      }
    })();
  }, [socket.marks, me, live, solo, selfId]);

  // A phone that reconnects mid-ride has missed every mark broadcast so far.
  const { adoptMark } = socket;
  const connected = socket.connected;
  useEffect(() => {
    if (!live || solo || !connected) {
      return;
    }
    void (async () => {
      try {
        const token = await requireToken();
        const { marks } = await listCornerMarks(token, id);
        for (const mark of marks) {
          adoptMark(mark);
        }
      } catch {
        // The next broadcast fills this in; a held junction is not worth an
        // error on a map screen.
      }
    })();
  }, [live, solo, connected, id, adoptMark]);

  const myMark =
    socket.marks.find(
      (mark) => mark.marker_id === selfId && !dismissedMarks.includes(mark.id),
    ) ?? null;
  const heldMark = socket.marks.find((mark) => mark.released_at == null) ?? null;
  // Said once per junction. The ref rather than the queue's own de-duplication
  // because that only holds while a line is still waiting to be spoken, and
  // a mark keeps arriving on the socket long after "you can go" was said.
  const cornerSaid = useRef<Set<string>>(new Set());
  const clearedMarkId = myMark?.released_at != null ? myMark.id : null;
  const clearedBySweep = myMark?.released_by === 'sweep';
  useEffect(() => {
    if (clearedMarkId == null || cornerSaid.current.has(clearedMarkId)) {
      return;
    }
    cornerSaid.current.add(clearedMarkId);
    say({
      id: `corner:${clearedMarkId}`,
      channel: 'group',
      text: t(clearedBySweep ? 'crew.speech.sweepPassed' : 'crew.speech.cornerClear'),
    });
  }, [clearedMarkId, clearedBySweep, t]);

  // Somebody's one-tap shout. Spoken on every phone but the sender's, whose
  // thumb already knows, and off the screen again after a few seconds.
  const signal = socket.signal;
  const { clearSignal } = socket;
  useEffect(() => {
    if (!signal) {
      return;
    }
    if (signal.user_id !== selfId) {
      say({
        id: `signal:${signal.user_id}`,
        channel: 'group',
        text: t(`crew.speech.signal.${signal.kind}`, { name: nameOf(signal.user_id) }),
        speedMs: me?.speed,
      });
    }
    const timer = setTimeout(clearSignal, 12_000);
    return () => clearTimeout(timer);
  }, [signal, selfId, nameOf, me?.speed, clearSignal, t]);

  // The group's stop, from the smallest tank in it. Said once, far enough out
  // that there is still a choice of where to pull in.
  const thirstiest = solo ? null : lowestRange(socket.riders);
  const stopKm = kmToStop(thirstiest?.range_km);
  const restSaid = useRef(false);
  useEffect(() => {
    if (!live || solo || stopKm == null || stopKm > REST_WARN_KM || restSaid.current) {
      return;
    }
    restSaid.current = true;
    say({ id: 'rest', channel: 'group', text: t('crew.speech.rest', { km: stopKm }) });
  }, [stopKm, live, solo, t]);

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

  /**
   * "I'm here." The position is what turns a name on the leader's list into a
   * time they can wait for; a rider whose phone has no recent fix still
   * checks in, they simply arrive with no ETA beside their name.
   */
  const onCheckIn = () =>
    run(async () => {
      const token = await requireToken();
      const fix = await getCurrentFix();
      const { members: updated } = await checkInRide(
        token,
        id,
        fix ? { lat: fix.coords.latitude, lng: fix.coords.longitude } : undefined,
      );
      setRide((current) => (current ? { ...current, members: updated } : current));
    });

  /**
   * Start holding this junction, or let go of the one being held.
   *
   * The rider tapping this is stopped at the roadside with the engine
   * running, which is the only reason a two-state button is acceptable here:
   * every other control on this screen does one thing.
   */
  const onCorner = () =>
    run(async () => {
      const token = await requireToken();
      if (myMark && myMark.released_at == null) {
        await releaseCorner(token, myMark.id);
        return;
      }
      const fix = await getCurrentFix();
      const at = fix
        ? { lat: fix.coords.latitude, lng: fix.coords.longitude }
        : me
          ? { lat: me.lat, lng: me.lng }
          : null;
      if (!at) {
        setErrorKey('ride.locationDenied');
        return;
      }
      await markCorner(token, id, at);
    });

  /** One tap, one word, to everybody. Nothing is stored and nothing waits. */
  const onSignal = (kind: GroupSignal) =>
    run(async () => {
      await sendGroupSignal(await requireToken(), id, kind);
    });

  const onEnd = () =>
    confirmThen(t('ride.confirmEnd'), t('ride.end'), t('common.cancel'), () =>
      run(async () => {
        // Before stopRideTracking, which throws the counters away with the
        // ring buffer: this is the only moment the score exists.
        await finishTelemetry(await requireToken(), id);
        await stopRideTracking();
        setRide(await endRide(await requireToken(), id));
        // Where the bike now stands, before the rider walks away from it.
        await rememberParking();
      }),
    );

  const onLeave = () =>
    confirmThen(t('ride.confirmLeave'), t('ride.leave'), t('common.cancel'), () =>
      run(async () => {
        // A rider who peels off halfway still rode, and still has a score.
        await finishTelemetry(await requireToken(), id);
        await stopRideTracking();
        await leaveRide(await requireToken(), id);
        await rememberParking();
        router.replace('/(app)/(tabs)');
      }),
    );

  // One tap, no confirmation. A rider passing gravel has two seconds and one
  // hand; a wrong pin can be removed, and two riders saying "it is gone"
  // clears it anyway, whereas a confirm dialog means it is never reported.
  const onReport = (kind: HazardKind) => {
    setPadOpen(false);
    run(async () => {
      const fix = await getCurrentFix();
      if (!fix) {
        setErrorKey('hazard.errors.noFix');
        return;
      }
      await reportHazard(await requireToken(), {
        kind,
        lat: fix.coords.latitude,
        lng: fix.coords.longitude,
        // The direction the rider is facing is what makes the warning land on
        // the right carriageway. A phone that does not know is left out, and
        // the pin then warns both ways.
        heading:
          fix.coords.heading != null && fix.coords.heading >= 0
            ? fix.coords.heading % 360
            : undefined,
      });
    });
  };

  const onAnswer = (stillThere: boolean) =>
    void (async () => {
      await answerQuestion(await requireToken(), stillThere);
    })();

  // Tapping a pin. Your own is a mis-tap to take back; somebody else's is the
  // same question the voice asks while riding, for the rider who is stopped
  // and knows the radar they passed half an hour ago has gone.
  const onHazardPress = (hazard: HazardPin) => {
    const name = hazardLabel(t, hazard.kind);
    if (hazard.mine) {
      confirmThen(t('hazard.removeBody', { hazard: name }), t('hazard.remove'), t('common.cancel'), () =>
        run(async () => {
          const id = hazard.id;
          await deleteHazard(await requireToken(), id);
          forgetHazard(id);
        }),
      );
      return;
    }
    Alert.alert(t('hazard.stillThere', { hazard: name }), remainingLabel(t, hazard), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('hazard.no'),
        style: 'destructive',
        onPress: () => void requireToken().then((token) => recordVote(token, hazard.id, false)),
      },
      {
        text: t('hazard.yes'),
        onPress: () => void requireToken().then((token) => recordVote(token, hazard.id, true)),
      },
    ]);
  };

  /**
   * The held button. It no longer posts to the ride's own SOS endpoint,
   * because that one reaches the members of a ride and a rider on a solo ride
   * has none -- which was the whole hole in this feature. It opens the
   * ladder instead: the ride, then this rider's clubs, then the people whose
   * numbers they wrote down, a minute apart, stopping the moment anybody
   * answers. The countdown overlay carries the cancel.
   */
  const onSos = () => {
    setSosSentAt(Date.now());
    markRideSos();
    beginAlert('manual');
  };

  const onCalibrate = () => {
    void calibrate().then((ok) => {
      if (!ok) {
        setErrorKey('telemetry.calibrateFailed');
      }
    });
  };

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
    // The roll call: who is at the meeting point, who is still on the way,
    // and who has said nothing at all. The meeting point is not configured
    // anywhere -- it is wherever whoever is running the ride checked in from,
    // which is both less to set up and more truthful than a pin.
    const call = rollCall(ride.members, leaderId);
    const rollById = new Map(call.rows.map((row) => [row.id, row]));
    const checkedIn = ride.members.some(
      (m) => m.user_id === selfId && m.checked_in_at != null,
    );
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

          {/* Addressed at the group, never at the rider it is about. A new
              rider who sees their own name in a warning puts the flag back
              off, and then nobody leaves them any room. */}
          {shouldFlagNovice(seats, selfId) ? (
            <View style={styles.noviceCard}>
              <Text style={styles.noviceTitle}>{t('respect.noviceHere.title')}</Text>
              <Text style={styles.noviceBody}>{t('respect.noviceHere.body')}</Text>
            </View>
          ) : null}

          {solo ? null : (
            <Button
              label={t(checkedIn ? 'crew.roll.checkedIn' : 'crew.roll.checkIn')}
              variant={checkedIn ? 'secondary' : 'primary'}
              loading={busy}
              onPress={onCheckIn}
            />
          )}

          {solo ? null : <RideInviteCard rideId={ride.id} canRotate={isOwner} />}

          <Text style={styles.overline}>
            {solo
              ? t('ride.lobby.riders', { n: seats.length })
              : t('crew.roll.summary', {
                  here: call.here,
                  enroute: call.enroute,
                  unknown: call.unknown,
                })}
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
                    {member.duty ? ` · ${t(`crew.duty.${member.duty}.short`)}` : ''}
                    {solo ? '' : ` · ${rollLabel(rollById.get(member.user_id), t)}`}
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
  const thirstiestName = thirstiest
    ? ride.members.find((m) => m.user_id === thirstiest.user_id)?.display_name
    : null;
  // A warning is worth a banner for as long as it is worth having been said.
  const warning = road.warning && now - road.warning.at < 15_000 ? road.warning : null;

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
        hazards={road.hazards}
        trace={offline.trace}
        onHazardPress={onHazardPress}
        follow={follow}
        focus={focus}
        onPanned={() => setFollow('free')}
      />

      <LinearGradient
        pointerEvents="none"
        colors={[colors.bg, 'rgba(11,13,16,0)']}
        style={styles.scrimTop}
      />

      {/* Signal gone. Says what is true and nothing more: the positions are
          being kept and will go, and the map underneath may be blank because
          no map component here can cache tiles. */}
      {offline.queued > 0 ? (
        <View pointerEvents="none" style={[styles.offline, { top: insets.top + space.sm }]}>
          <Text style={styles.offlineText}>
            {t('offline.queued', { n: offline.queued })}
          </Text>
        </View>
      ) : null}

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
          {solo ? null : (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('ride.members.title', { n: joinedCount })}
              onPress={() => setMembersOpen(true)}
              style={styles.topButton}
            >
              <Text style={styles.topLabel}>{joinedCount}</Text>
            </Pressable>
          )}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={isOwner ? t('ride.end') : t('ride.leave')}
            onPress={isOwner ? onEnd : onLeave}
            disabled={busy}
            style={({ pressed }) => [styles.topButton, styles.topFinish, pressed && styles.topPressed]}
          >
            <Text style={[styles.topLabel, styles.topFinishLabel]}>
              {isOwner ? t('ride.end') : t('ride.leave')}
            </Text>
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
          stretched={group.laggingCount > 0 || detachedIds.length > 0}
        />

        <LeanTile
          deg={tele.leanDeg}
          maxima={tele.maxima}
          calibrated={tele.calibration != null}
          calibrating={tele.calibrating}
          onCalibrate={onCalibrate}
        />

        <View style={styles.pills}>
          <SpeedPill
            label={me?.speed != null ? String(Math.round(me.speed * (unit === 'imperial' ? 2.23694 : 3.6))) : '—'}
            unit={unit === 'imperial' ? 'mph' : 'km/s'}
          />
          {solo ? null : <GroupPill group={group} detached={detachedIds.length} />}
        </View>

        <RoadStrip
          rangeKm={road.rangeKm}
          weather={road.weather}
          lowestKm={thirstiest?.range_km ?? null}
          lowestName={thirstiestName ?? null}
        />

        {locationDenied ? <Text style={styles.warning}>{t('ride.locationDenied')}</Text> : null}
        {errorKey ? <Text style={styles.error}>{t(errorKey)}</Text> : null}
      </View>

      <View
        pointerEvents="box-none"
        style={[styles.bottom, { paddingBottom: Math.max(insets.bottom, space.md) }]}
      >
        {warning ? (
          <View style={styles.roadOverlay}>
            <HazardBanner hazard={warning.hazard} distanceM={warning.distanceM} />
          </View>
        ) : null}

        {road.question ? (
          <View style={styles.roadOverlay}>
            <HazardPrompt
              hazard={road.question.hazard}
              onAnswer={onAnswer}
              onDismiss={dismissQuestion}
            />
          </View>
        ) : null}

        {myMark ? (
          <View style={styles.roadOverlay}>
            <CornerCard
              mark={myMark}
              markerName={nameOf(myMark.marker_id)}
              isMarker
              onRelease={onCorner}
              onDismiss={() => setDismissedMarks((current) => [...current, myMark.id])}
            />
          </View>
        ) : heldMark && heldMark.marker_id !== selfId ? (
          <View style={styles.roadOverlay}>
            <CornerCard
              mark={heldMark}
              markerName={nameOf(heldMark.marker_id)}
              isMarker={false}
              onRelease={() => {}}
              onDismiss={() => {}}
            />
          </View>
        ) : null}

        {/* The rider this is about cannot see their own card go red from
            where they are, so they get the sentence instead. */}
        {detachedIds.includes(selfId) && me?.user_id ? (
          <View style={styles.roadOverlay}>
            <DetachedBanner
              aheadLabel={formatDistance(
                group.rows.find((row) => row.id === selfId)?.behindM ?? 0,
                unit,
              )}
            />
          </View>
        ) : null}

        {signal && signal.user_id !== selfId ? (
          <View style={styles.roadOverlay}>
            <Text style={styles.signal}>
              {t(`crew.signal.${signal.kind}`, { name: nameOf(signal.user_id) })}
            </Text>
          </View>
        ) : null}

        {solo ? null : (
          <CrewBar
            holding={myMark != null && myMark.released_at == null}
            onMark={onCorner}
            onSignal={onSignal}
            glove={glove}
            disabled={busy}
          />
        )}

        <View style={styles.followBar}>
          <FollowChip
            label={t('ride.follow.me')}
            active={follow === 'me'}
            onPress={() => setFollow('me')}
            glove={glove}
          />
          {solo ? null : (
            <FollowChip
              label={t('ride.follow.leader')}
              active={follow === 'leader'}
              onPress={() => setFollow('leader')}
              disabled={!leaderId}
              glove={glove}
            />
          )}
          <FollowChip
            label={t(`ride.tracking.${trackingMode}`)}
            active={trackingMode === 'high'}
            onPress={() => setTrackingMode((m) => (m === 'high' ? 'balanced' : 'high'))}
            glove={glove}
          />
          {glove ? (
            <FollowChip
              label={t('glove.lock')}
              active={locked}
              onPress={() => setLocked(true)}
              glove
            />
          ) : null}
        </View>

        {solo ? null : (
          <RiderRail
            rows={group.rows}
            unit={unit}
            now={now}
            detachedIds={detachedIds}
            onPress={() => setMembersOpen(true)}
          />
        )}

        {/* "Beni izle". Offered on every live ride and put first on a solo
            one, where it is the single most useful thing on this screen. */}
        {live ? <FollowCard rideId={id} prominent={solo} /> : null}

        {sosSentAt != null && tele.alert == null ? (
          <SosSent
            at={sosSentAt}
            now={now}
            riders={joinedCount - 1}
            onDismiss={() => setSosSentAt(null)}
          />
        ) : null}

        <View style={[styles.dock, solo && styles.dockSolo]}>
          {solo ? (
            <View style={styles.soloDock}>
              <HazardButton onPress={() => setPadOpen(true)} disabled={busy} />
              <SosButton onTrigger={onSos} onProgress={setSosProgress} disabled={busy} />
            </View>
          ) : (
            <LazyVoiceDock
              rideId={ride.id}
              live={live}
              onRideClosed={() => void reload()}
              layout="dock"
              trailing={
                <>
                  <HazardButton onPress={() => setPadOpen(true)} disabled={busy} />
                  <SosButton onTrigger={onSos} onProgress={setSosProgress} disabled={busy} />
                </>
              }
            />
          )}
        </View>
      </View>

      <HazardPad
        open={padOpen}
        busy={busy}
        onPick={onReport}
        onClose={() => setPadOpen(false)}
      />

      {/* Last, and over everything but an SOS: a wet screen makes touches
          nobody made, and the lock is the only thing that stops them. */}
      {glove && locked ? <GloveLock onUnlock={() => setLocked(false)} /> : null}

      {sosProgress > 0 ? <SosHold progress={sosProgress} /> : null}

      {/* The screen taking itself away in the heat. Over the HUD and the
          glove lock, under the countdown: measuring, warning and crash
          detection all carry on behind it. */}
      {tele.cooling && tele.alert == null ? (
        <CoolingScreen reason={tele.coolingReason} onWake={wakeScreen} />
      ) : null}

      {/* Over everything, including an incoming SOS from somebody else: if
          this rider is on the floor, what is on their own screen is the only
          thing that matters. */}
      {tele.alert ? (
        <CrashCountdown
          alert={tele.alert}
          now={now}
          onCancel={() => {
            cancelAlert();
            setSosSentAt(null);
            clearRideSos();
          }}
          onShowCard={() => setCardOpen(true)}
        />
      ) : null}

      {cardOpen ? <IceSheet onClose={() => setCardOpen(false)} /> : null}

      {alert ? (
        <SosIncoming
          name={alert.name}
          note={alert.note}
          canLocate={alert.lat != null && alert.lng != null}
          onGoing={() => {
            socket.dismissAlert(alert.id);
            // Best effort: the rider has already set off, and a failed ack
            // only means the ladder keeps climbing, which is the safe way
            // round.
            void requireToken().then((token) => ackSos(token, alert.id).catch(() => {}));
          }}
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

/**
 * Where one rider is, in three words, for the leader's list in the lobby.
 * A rider on their way carries the one figure that is worth anything there,
 * which is how many minutes the group is waiting for them.
 */
function rollLabel(
  row: { state: 'here' | 'enroute' | 'unknown'; etaMin?: number } | undefined,
  t: (key: string, opts?: Record<string, unknown>) => string,
): string {
  if (row?.state === 'enroute' && row.etaMin != null) {
    return t('crew.roll.eta', { n: row.etaMin });
  }
  return t(`crew.roll.state.${row?.state ?? 'unknown'}`);
}

/**
 * The two figures a rider glances at rather than reads: what is left in the
 * tank, and whether it is about to rain on them. Both are blank when the app
 * does not know — an empty space is honest, an invented range is not.
 */
function RoadStrip({
  rangeKm,
  weather,
  lowestKm,
  lowestName,
}: {
  rangeKm: number | null;
  weather: Conditions | null;
  lowestKm: number | null;
  lowestName: string | null;
}) {
  const { t } = useTranslation();
  const rain = weather?.ahead;
  // In a group, the number that decides the stop is the lowest one, not
  // this rider's — but only when it is somebody else's, or it is the same
  // figure twice.
  const showLowest = lowestKm != null && lowestName != null && lowestKm !== rangeKm;
  if (rangeKm == null && !rain && !weather?.windy && !showLowest) {
    return null;
  }
  return (
    <View style={styles.strip}>
      {rangeKm != null ? (
        <Text style={[styles.stripItem, rangeKm <= LOW_RANGE_KM && styles.stripAlert]}>
          {t('fuel.range', { km: rangeKm })}
        </Text>
      ) : null}
      {showLowest ? (
        <Text style={styles.stripItem}>
          {t('fuel.groupLowest', { name: lowestName, km: lowestKm })}
        </Text>
      ) : null}
      {rain ? (
        <Text style={[styles.stripItem, styles.stripAlert]}>
          {t('weather.rainIn', { minutes: rain.inMinutes })}
        </Text>
      ) : null}
      {weather?.windy ? <Text style={styles.stripItem}>{t('weather.windy')}</Text> : null}
    </View>
  );
}

function FollowChip({
  label,
  active,
  onPress,
  disabled = false,
  glove = false,
}: {
  label: string;
  active: boolean;
  onPress: () => void;
  disabled?: boolean;
  /** Winter gloves and a vibrating handlebar need more than 44 points. */
  glove?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: active, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[
        styles.chip,
        glove && styles.chipGlove,
        active && styles.chipActive,
        disabled && styles.chipDisabled,
      ]}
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
  offline: {
    position: 'absolute',
    alignSelf: 'center',
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.pill,
    backgroundColor: colors.surfaceRaised,
    borderWidth: 1,
    borderColor: colors.border,
  },
  offlineText: {
    color: colors.muted,
    fontFamily: fonts.sans,
    fontSize: 12,
  },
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
  dockSolo: {
    alignItems: 'flex-end',
  },
  soloDock: {
    flexDirection: 'row',
    gap: space.sm,
  },
  roadOverlay: {
    marginHorizontal: space.md,
  },
  strip: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: space.sm,
    marginHorizontal: space.md,
  },
  stripItem: {
    color: colors.muted,
    fontFamily: fonts.mono,
    fontSize: type.caption,
  },
  stripAlert: {
    color: colors.accent,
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
  topFinish: {
    borderColor: colors.danger,
  },
  topFinishLabel: {
    color: colors.danger,
  },
  topPressed: {
    opacity: 0.6,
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
  chipGlove: {
    minHeight: 64,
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
  noviceCard: {
    padding: space.md,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceRaised,
    borderWidth: 1,
    borderColor: colors.border,
    gap: space.xs,
  },
  noviceTitle: {
    color: colors.accent,
    fontFamily: fonts.sansBold,
    fontSize: 14,
  },
  noviceBody: {
    color: colors.text,
    fontFamily: fonts.sans,
    fontSize: 13,
    lineHeight: 19,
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
  signal: {
    color: colors.text,
    fontFamily: fonts.monoMedium,
    fontSize: 13,
    letterSpacing: 0.5,
    textAlign: 'center',
    paddingVertical: space.sm,
    paddingHorizontal: space.md,
    borderRadius: radius.pill,
    backgroundColor: 'rgba(20,24,31,0.92)',
    borderWidth: 1,
    borderColor: colors.accent,
  },
  error: {
    color: colors.danger,
    fontSize: type.caption,
    textAlign: 'center',
  },
});
