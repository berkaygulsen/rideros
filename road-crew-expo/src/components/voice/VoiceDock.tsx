import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { useVoiceRuntime } from '@/components/voice/useVoiceRuntime';
import { VoiceSession } from '@/components/voice/VoiceSession';
import { Button } from '@/components/ui/Button';
import { ApiError, getVoiceToken } from '@/lib/api';
import { resolveLiveKitUrl } from '@/lib/livekit';
import { isTerminalVoiceError, rideErrorKey } from '@/lib/ride-errors';
import { getAccessToken } from '@/lib/supabase';
import { colors, space, type } from '@/theme/tokens';

/** Backoff between reconnect attempts after the SDK gives up (ms). */
const RECONNECT_DELAYS = [1000, 2000, 4000, 8000, 15000, 30000];

type Connection = { url: string; token: string; key: number };

type VoiceDockProps = {
  rideId: string;
  /** False once the ride stops being live: no token will be issued. */
  live: boolean;
  /** The ride ended under the rider; the screen shows the reason. */
  onRideClosed?: () => void;
  /** 'dock' is the one-line form that floats over the live map. */
  layout?: 'panel' | 'dock';
  /** Rendered beside the mic button in dock layout — the SOS button. */
  trailing?: ReactNode;
};

/**
 * The voice half of a ride: permissions and audio session (useVoiceRuntime),
 * a LiveKit token from the API, and reconnection when the link drops.
 *
 * It connects on its own as soon as the ride is live — a rider in gloves
 * should not have to find a button — and keeps running while the app is in
 * the background, which is what the whole product is for.
 */
export function VoiceDock({
  rideId,
  live,
  onRideClosed,
  layout = 'panel',
  trailing,
}: VoiceDockProps) {
  const { t } = useTranslation();

  // voiceSessionId is the rider's intent (non-null while they want voice);
  // connection is the current LiveKit token. They differ while reconnecting.
  const [voiceSessionId, setVoiceSessionId] = useState<number | null>(null);
  const [connection, setConnection] = useState<Connection | null>(null);
  const [reconnecting, setReconnecting] = useState(false);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  // Open mic by default: a rider in gloves should not have to tap to be heard.
  const [muted, setMuted] = useState(false);

  const wantVoice = useRef(false);
  const reconnectingRef = useRef(false);
  const retryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const attempt = useRef(0);
  const reconnectRef = useRef<() => void>(() => undefined);
  const closed = useRef(onRideClosed);
  useEffect(() => {
    closed.current = onRideClosed;
  }, [onRideClosed]);

  const runtime = useVoiceRuntime(voiceSessionId);

  const clearRetry = () => {
    if (retryTimer.current) {
      clearTimeout(retryTimer.current);
      retryTimer.current = null;
    }
  };

  const stopVoice = useCallback(() => {
    wantVoice.current = false;
    reconnectingRef.current = false;
    clearRetry();
    attempt.current = 0;
    setVoiceSessionId(null);
    setConnection(null);
    setReconnecting(false);
  }, []);

  const fetchConnection = useCallback(async (): Promise<Connection | null> => {
    const token = await getAccessToken();
    if (!token) {
      throw new ApiError(401, 'unauthorized', 'not signed in', 'missing_token');
    }
    const voice = await getVoiceToken(token, rideId);
    const url = resolveLiveKitUrl(voice.url);
    if (!url) {
      setErrorKey('voice.errors.noLiveKitUrl');
      return null;
    }
    return { url, token: voice.token, key: Date.now() };
  }, [rideId]);

  const reconnect = useCallback(async () => {
    // onDisconnected and onError can both fire for one drop; run once.
    if (!wantVoice.current || reconnectingRef.current) {
      return;
    }
    reconnectingRef.current = true;
    clearRetry();
    setConnection(null);
    setReconnecting(true);
    try {
      const next = await fetchConnection();
      if (!wantVoice.current) {
        return;
      }
      if (!next) {
        stopVoice();
        return;
      }
      attempt.current = 0;
      reconnectingRef.current = false;
      setReconnecting(false);
      setErrorKey(null);
      setConnection(next);
    } catch (error) {
      reconnectingRef.current = false;
      if (!wantVoice.current) {
        return;
      }
      if (isTerminalVoiceError(error)) {
        // Ride ended, rider left, or the session is gone: stop and say why.
        stopVoice();
        const ended = error instanceof ApiError && error.reason === 'ride_not_live';
        setErrorKey(ended ? 'voice.errors.closed' : rideErrorKey(error));
        closed.current?.();
        return;
      }
      const delay = RECONNECT_DELAYS[attempt.current];
      if (delay === undefined) {
        setReconnecting(false);
        setErrorKey('voice.errors.reconnectFailed');
        return;
      }
      attempt.current += 1;
      setReconnecting(true);
      retryTimer.current = setTimeout(() => reconnectRef.current(), delay);
    }
  }, [fetchConnection, stopVoice]);

  useEffect(() => {
    reconnectRef.current = () => void reconnect();
  }, [reconnect]);

  const connect = useCallback(async () => {
    try {
      // Nothing is set before the first await on purpose: this runs straight
      // out of an effect, and a synchronous setState there cascades renders.
      const next = await fetchConnection();
      if (!next) {
        return;
      }
      setErrorKey(null);
      attempt.current = 0;
      wantVoice.current = true;
      setVoiceSessionId(Date.now());
      setConnection(next);
    } catch (error) {
      setErrorKey(rideErrorKey(error));
      if (isTerminalVoiceError(error)) {
        closed.current?.();
      }
    }
  }, [fetchConnection]);

  // Join the channel as soon as the ride is running. The cleanup covers both
  // ways out: the ride stops being live, and the screen going away.
  useEffect(() => {
    if (!live) {
      return;
    }
    // connect() awaits before it touches state, so nothing here is a
    // synchronous setState; the rule cannot see past the await.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void connect();
    return stopVoice;
  }, [live, connect, stopVoice]);

  if (!live) {
    return null;
  }

  return (
    <View style={styles.dock}>
      {errorKey ? <Text style={styles.error}>{t(errorKey)}</Text> : null}

      {runtime.status === 'micDenied' ? (
        <>
          <Text style={styles.error}>{t('voice.errors.micDenied')}</Text>
          <Button label={t('voice.retryMic')} onPress={() => void connect()} />
        </>
      ) : null}

      {runtime.status === 'ready' && runtime.backgroundLimited ? (
        <Text style={styles.warning}>{t('voice.backgroundLimited')}</Text>
      ) : null}

      {runtime.status === 'preparing' ? <Text style={styles.wait}>{t('voice.connecting')}</Text> : null}

      {runtime.status === 'ready' && connection ? (
        <VoiceSession
          key={connection.key}
          serverUrl={connection.url}
          token={connection.token}
          muted={muted}
          onMutedChange={setMuted}
          onDisconnect={stopVoice}
          onConnectionLost={() => void reconnect()}
          layout={layout}
          trailing={trailing}
        />
      ) : null}

      {runtime.status === 'ready' && !connection ? (
        reconnecting ? (
          <Text style={styles.wait}>{t('voice.reconnectingBanner')}</Text>
        ) : (
          <Button
            label={t('voice.reconnect')}
            onPress={() => {
              attempt.current = 0;
              void reconnect();
            }}
          />
        )
      ) : null}

      {runtime.status === 'idle' ? (
        <Button label={t('voice.connect')} onPress={() => void connect()} />
      ) : null}

      {/* Voice can be down for a dozen reasons; SOS may not go down with it. */}
      {layout === 'dock' && !(runtime.status === 'ready' && connection) ? (
        <View style={styles.fallbackRow}>{trailing}</View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  dock: {
    gap: space.sm,
  },
  fallbackRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
  },
  error: {
    color: colors.danger,
    fontSize: type.caption,
    textAlign: 'center',
  },
  warning: {
    color: colors.accent,
    fontSize: type.caption,
    textAlign: 'center',
  },
  wait: {
    color: colors.muted,
    fontSize: type.body,
    textAlign: 'center',
  },
});
