import { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { useVoiceRuntime } from '@/components/voice/useVoiceRuntime';
import { VoiceSession, type MicState } from '@/components/voice/VoiceSession';
import { Button } from '@/components/ui/Button';
import { Screen } from '@/components/ui/Screen';
import { TextField } from '@/components/ui/TextField';
import {
  ApiError,
  cancelRide,
  createRide,
  endRide,
  getJoinPreview,
  getRide,
  getVoiceToken,
  joinRide,
  leaveRide,
  startRide,
  type RideDetail,
} from '@/lib/api';
import { resolveLiveKitUrl } from '@/lib/livekit';
import { isTerminalVoiceError, rideErrorKey } from '@/lib/ride-errors';
import { getAccessToken } from '@/lib/supabase';
import { useAuthStore } from '@/store/auth';
import { colors, radius, space, type } from '@/theme/tokens';

/** Backoff between reconnect attempts after the SDK gives up (ms). */
const RECONNECT_DELAYS = [1000, 2000, 4000, 8000, 15000, 30000];

type Connection = { url: string; token: string; key: number };

function normalizeCode(value: string): string {
  return value.trim().toUpperCase().replace(/[^A-Z2-9]/g, '');
}

async function requireToken(): Promise<string> {
  const token = await getAccessToken();
  if (!token) {
    throw new Error('not signed in');
  }
  return token;
}

export function VoicePocNative() {
  const { t } = useTranslation();
  const signedIn = useAuthStore((state) => Boolean(state.session));
  const userId = useAuthStore((state) => state.user?.id);
  const [ride, setRide] = useState<RideDetail | null>(null);
  const [codeInput, setCodeInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [errorKey, setErrorKey] = useState<string | null>(null);

  // voiceSessionId is the rider's intent (non-null while they want voice);
  // connection is the current LiveKit token. They differ while reconnecting.
  const [voiceSessionId, setVoiceSessionId] = useState<number | null>(null);
  const [connection, setConnection] = useState<Connection | null>(null);
  const [reconnecting, setReconnecting] = useState(false);
  const [mic, setMic] = useState<MicState>({ mode: 'vad', muted: false });
  const wantVoiceRef = useRef(false);
  const reconnectingRef = useRef(false);
  const retryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const attemptRef = useRef(0);
  const rideRef = useRef<RideDetail | null>(null);
  const reconnectRef = useRef<() => void>(() => undefined);

  useEffect(() => {
    rideRef.current = ride;
  }, [ride]);

  const runtime = useVoiceRuntime(voiceSessionId);

  const isOwner = Boolean(ride && userId && ride.owner_id === userId);
  const joinedCount = ride?.members.filter((member) => member.status === 'joined').length ?? 0;

  const rideId = ride?.id;
  const rideStatus = ride?.status;

  useEffect(() => {
    if (!rideId || rideStatus !== 'draft' || !signedIn) {
      return;
    }
    const timer = setInterval(() => {
      void requireToken()
        .then((token) => getRide(token, rideId))
        .then(setRide)
        .catch(() => undefined);
    }, 4000);
    return () => clearInterval(timer);
  }, [signedIn, rideId, rideStatus]);

  const clearRetry = () => {
    if (retryTimer.current) {
      clearTimeout(retryTimer.current);
      retryTimer.current = null;
    }
  };

  const stopVoice = useCallback(() => {
    wantVoiceRef.current = false;
    reconnectingRef.current = false;
    clearRetry();
    attemptRef.current = 0;
    setVoiceSessionId(null);
    setConnection(null);
    setReconnecting(false);
  }, []);

  useEffect(() => stopVoice, [stopVoice]);

  const fetchConnection = useCallback(async (): Promise<Connection | null> => {
    const current = rideRef.current;
    if (!current) {
      return null;
    }
    const voice = await getVoiceToken(await requireToken(), current.id);
    const url = resolveLiveKitUrl(voice.url);
    if (!url) {
      setErrorKey('voice.errors.noLiveKitUrl');
      return null;
    }
    return { url, token: voice.token, key: Date.now() };
  }, []);

  const reconnect = useCallback(async () => {
    // onDisconnected and onError can both fire for one drop; run once.
    if (!wantVoiceRef.current || reconnectingRef.current) {
      return;
    }
    reconnectingRef.current = true;
    clearRetry();
    setConnection(null);
    setReconnecting(true);
    try {
      const next = await fetchConnection();
      if (!wantVoiceRef.current) {
        return;
      }
      if (!next) {
        stopVoice();
        return;
      }
      attemptRef.current = 0;
      reconnectingRef.current = false;
      setReconnecting(false);
      setErrorKey(null);
      setConnection(next);
    } catch (error) {
      reconnectingRef.current = false;
      if (!wantVoiceRef.current) {
        return;
      }
      if (isTerminalVoiceError(error)) {
        // Ride ended, rider left, or session is gone: stop and show why.
        stopVoice();
        // A live ride that stops being live mid-session was ended by the owner.
        const ended = error instanceof ApiError && error.reason === 'ride_not_live';
        setErrorKey(ended ? 'voice.errors.closed' : rideErrorKey(error));
        const current = rideRef.current;
        if (current) {
          void requireToken()
            .then((token) => getRide(token, current.id))
            .then(setRide)
            .catch(() => undefined);
        }
        return;
      }
      const delay = RECONNECT_DELAYS[attemptRef.current];
      if (delay === undefined) {
        setReconnecting(false);
        setErrorKey('voice.errors.reconnectFailed');
        return;
      }
      attemptRef.current += 1;
      setReconnecting(true);
      retryTimer.current = setTimeout(() => reconnectRef.current(), delay);
    }
  }, [fetchConnection, stopVoice]);

  useEffect(() => {
    reconnectRef.current = () => void reconnect();
  }, [reconnect]);

  const run = async (fn: () => Promise<void>) => {
    setErrorKey(null);
    setBusy(true);
    try {
      await fn();
    } catch (error) {
      setErrorKey(rideErrorKey(error));
    } finally {
      setBusy(false);
    }
  };

  const onCreate = () =>
    void run(async () => {
      const token = await requireToken();
      const created = await createRide(token, {
        title: t('voice.pocTitle'),
        visibility: 'public',
      });
      try {
        setRide(await startRide(token, created.id));
      } catch (error) {
        setRide(created);
        throw error;
      }
    });

  const onJoin = () =>
    void run(async () => {
      const token = await requireToken();
      const code = normalizeCode(codeInput);
      const preview = await getJoinPreview(code);
      setRide(await joinRide(token, preview.id, { code }));
    });

  const onStart = () =>
    void run(async () => {
      if (!ride) {
        return;
      }
      setRide(await startRide(await requireToken(), ride.id));
    });

  const onConnect = () =>
    void run(async () => {
      const next = await fetchConnection();
      if (!next) {
        return;
      }
      attemptRef.current = 0;
      wantVoiceRef.current = true;
      setVoiceSessionId(Date.now());
      setConnection(next);
    });

  const onEnd = () =>
    void run(async () => {
      if (!ride) {
        return;
      }
      stopVoice();
      setRide(await endRide(await requireToken(), ride.id));
    });

  /**
   * Leaves the POC without orphaning server state: the owner cancels a draft
   * or ends a live ride; a rider leaves. Best-effort — the UI resets anyway.
   */
  const closeRide = async () => {
    stopVoice();
    const current = rideRef.current;
    if (!current) {
      return;
    }
    try {
      const token = await requireToken();
      if (current.owner_id === userId) {
        if (current.status === 'draft') {
          await cancelRide(token, current.id);
        } else if (current.status === 'live') {
          await endRide(token, current.id);
        }
      } else if (current.status === 'draft' || current.status === 'live') {
        await leaveRide(token, current.id);
      }
    } catch (error) {
      console.warn('voice poc cleanup failed', error);
    }
  };

  const onReset = () => {
    void closeRide();
    setRide(null);
    setCodeInput('');
    setErrorKey(null);
  };

  const onBack = () => {
    void closeRide();
    router.back();
  };

  const voiceActive = voiceSessionId != null && ride?.status === 'live';

  return (
    <Screen scroll>
      <Button label={t('voice.back')} variant="ghost" onPress={onBack} />
      <Text style={styles.title}>{t('voice.title')}</Text>
      <Text style={styles.body}>{t('voice.body')}</Text>

      {errorKey ? <Text style={styles.error}>{t(errorKey)}</Text> : null}

      {!ride ? (
        <View style={styles.form}>
          <Button label={t('voice.createRoom')} onPress={onCreate} loading={busy} />
          <Text style={styles.or}>{t('voice.orJoin')}</Text>
          <TextField
            label={t('voice.joinCode')}
            value={codeInput}
            onChangeText={setCodeInput}
            placeholder={t('voice.joinCodePlaceholder')}
            autoCapitalize="characters"
            autoComplete="off"
          />
          <Button
            label={t('voice.join')}
            variant="secondary"
            onPress={onJoin}
            loading={busy}
            disabled={normalizeCode(codeInput).length < 6}
          />
        </View>
      ) : voiceActive ? (
        <View style={styles.form}>
          <View style={styles.card}>
            <Text style={styles.cardLabel}>{t('voice.inviteCode')}</Text>
            <Text style={styles.code}>{ride.code}</Text>
          </View>

          {runtime.status === 'micDenied' ? (
            <>
              <Text style={styles.error}>{t('voice.errors.micDenied')}</Text>
              <Button label={t('voice.disconnect')} variant="ghost" onPress={stopVoice} />
            </>
          ) : null}

          {runtime.status === 'ready' && runtime.backgroundLimited ? (
            <Text style={styles.warning}>{t('voice.backgroundLimited')}</Text>
          ) : null}

          {runtime.status === 'ready' && connection ? (
            <VoiceSession
              key={connection.key}
              serverUrl={connection.url}
              token={connection.token}
              mic={mic}
              onMicChange={setMic}
              onDisconnect={stopVoice}
              onConnectionLost={() => void reconnect()}
            />
          ) : null}

          {runtime.status === 'ready' && !connection ? (
            <View style={styles.form}>
              {reconnecting ? (
                <Text style={styles.wait}>{t('voice.reconnectingBanner')}</Text>
              ) : (
                <Button
                  label={t('voice.reconnect')}
                  onPress={() => {
                    attemptRef.current = 0;
                    void reconnect();
                  }}
                />
              )}
              <Button label={t('voice.disconnect')} variant="ghost" onPress={stopVoice} />
            </View>
          ) : null}

          {runtime.status === 'preparing' ? (
            <Text style={styles.wait}>{t('voice.connecting')}</Text>
          ) : null}

          {isOwner ? (
            <Button label={t('voice.endRide')} variant="secondary" onPress={onEnd} loading={busy} />
          ) : null}
        </View>
      ) : (
        <View style={styles.form}>
          <View style={styles.card}>
            <Text style={styles.cardLabel}>{t('voice.inviteCode')}</Text>
            <Text style={styles.code}>{ride.code}</Text>
            <Text style={styles.meta}>
              {t('voice.rideStatus', { status: ride.status })} · {t('voice.members', { n: joinedCount })}
            </Text>
          </View>
          {ride.status === 'draft' && isOwner ? (
            <Button label={t('voice.startRide')} onPress={onStart} loading={busy} />
          ) : null}
          {ride.status === 'draft' && !isOwner ? (
            <Text style={styles.wait}>{t('voice.waitingStart')}</Text>
          ) : null}
          {ride.status === 'live' ? (
            <Button label={t('voice.connect')} onPress={onConnect} loading={busy} />
          ) : null}
          {ride.status === 'ended' || ride.status === 'cancelled' ? (
            <Text style={styles.wait}>{t('voice.rideClosed')}</Text>
          ) : null}
          {isOwner && ride.status === 'live' ? (
            <Button label={t('voice.endRide')} variant="secondary" onPress={onEnd} loading={busy} />
          ) : null}
          <Button
            label={isOwner ? t('voice.closePoc') : t('voice.leavePoc')}
            variant="ghost"
            onPress={onReset}
          />
        </View>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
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
  or: {
    color: colors.muted,
    fontSize: type.caption,
    textAlign: 'center',
  },
  error: {
    color: colors.danger,
    fontSize: type.caption,
    textAlign: 'center',
    marginBottom: space.md,
  },
  warning: {
    color: colors.accent,
    fontSize: type.caption,
    textAlign: 'center',
  },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: space.lg,
    gap: space.sm,
    alignItems: 'center',
  },
  cardLabel: {
    color: colors.muted,
    fontSize: type.caption,
    fontWeight: '600',
  },
  code: {
    color: colors.text,
    fontSize: 36,
    fontWeight: '800',
    letterSpacing: 4,
  },
  meta: {
    color: colors.muted,
    fontSize: type.caption,
  },
  wait: {
    color: colors.muted,
    fontSize: type.body,
    textAlign: 'center',
  },
});
