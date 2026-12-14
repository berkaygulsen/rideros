import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import {
  getRideSocketTicket,
  rideSocketURL,
  type CornerMark,
  type Duty,
  type GroupSignal,
  type RideStatus,
  type RiderState,
} from '@/lib/api';
import { getAccessToken } from '@/lib/supabase';

/** Backoff between reconnect attempts, mirroring the voice reconnect ladder. */
const RETRY_DELAYS = [1000, 2000, 4000, 8000, 15000, 30000];

/** A fix older than this reads as offline, matching the server's own window. */
const ONLINE_WINDOW_MS = 30_000;

/** How often stale riders are re-evaluated so markers fade without new fixes. */
const FRESHNESS_TICK_MS = 10_000;

/** Somebody pressing one of the three one-tap buttons. */
export type SignalBroadcast = {
  user_id: string;
  kind: GroupSignal;
  at: string;
};

export type SosBroadcast = {
  id: string;
  user_id: string;
  name: string;
  lat: number | null;
  lng: number | null;
  note: string;
  created_at: string;
};

type Frame =
  | { type: 'snapshot'; riders: RiderState[] }
  | { type: 'location'; rider: RiderState }
  | ({ type: 'sos' } & SosBroadcast)
  // The two halves of an alert ending. Both take it off this screen: an
  // alarm nobody has cleared, still sitting over the map an hour later, is
  // how a rider learns to swipe the next one away without reading it.
  | { type: 'sos_ack'; id: string; acked_by: string }
  | { type: 'sos_clear'; id: string }
  | { type: 'member'; user_id: string; action: 'joined' | 'left' | 'kicked' }
  // Group integrity, all of it on the socket that was already open. A duty
  // or a check-in changes the member list, so both are followed by the same
  // refetch a join is; a corner mark and a signal are live-only state that
  // no screen reloads for.
  | { type: 'duty'; user_id: string; duty: Duty | null }
  | { type: 'checkin'; user_id: string; lat: number | null; lng: number | null }
  | ({ type: 'corner_mark' } & CornerMark)
  | ({ type: 'signal' } & SignalBroadcast)
  | { type: 'owner'; user_id: string }
  | { type: 'ride'; status: RideStatus };

export type RideSocket = {
  riders: RiderState[];
  /** Alerts newest first; the screen decides what to show and when to clear. */
  alerts: SosBroadcast[];
  /**
   * Junctions being held, released ones included: the marker's screen has to
   * be able to say "you can go" rather than simply losing the card, and the
   * riders behind have to stop counting themselves past it.
   */
  marks: CornerMark[];
  /** The last one-tap shout, or null. The screen decides how long it lives. */
  signal: SignalBroadcast | null;
  connected: boolean;
  dismissAlert: (id: string) => void;
  clearSignal: () => void;
  /**
   * Folds a mark fetched over HTTP into the live list. A phone that
   * reconnects mid-ride has missed every broadcast so far, and the junction
   * somebody is standing at is exactly the state it must not be missing.
   */
  adoptMark: (mark: CornerMark) => void;
};

type Options = {
  /** Called when the roster changes, so the screen can refetch members. */
  onMembershipChange?: () => void;
  /** Called once the server announces the ride is no longer live. */
  onRideEnded?: (status: RideStatus) => void;
};

/**
 * One WebSocket per live ride, carrying locations, SOS, membership and ride
 * status down to the screen. Fixes go up over HTTP instead (see ride-tracking),
 * because they must keep flowing with no screen mounted. It reconnects with
 * backoff, and stops for good once the server says the ride is over —
 * reconnecting then would only be refused.
 */
export function useRideSocket(
  rideId: string | null,
  enabled: boolean,
  options: Options = {},
): RideSocket {
  const [riders, setRiders] = useState<Record<string, RiderState>>({});
  const [alerts, setAlerts] = useState<SosBroadcast[]>([]);
  const [marks, setMarks] = useState<CornerMark[]>([]);
  const [signal, setSignal] = useState<SignalBroadcast | null>(null);
  const [connected, setConnected] = useState(false);
  // 0 until the first tick; until then the server's own flag is trusted.
  const [now, setNow] = useState(0);

  const socket = useRef<WebSocket | null>(null);
  const retry = useRef<ReturnType<typeof setTimeout> | null>(null);
  const attempt = useRef(0);
  const finished = useRef(false);
  // Read handlers through a ref so reconnecting never depends on their identity.
  const onMembershipChange = useRef(options.onMembershipChange);
  const onRideEnded = useRef(options.onRideEnded);
  useEffect(() => {
    onMembershipChange.current = options.onMembershipChange;
    onRideEnded.current = options.onRideEnded;
  }, [options.onMembershipChange, options.onRideEnded]);

  const dismissAlert = useCallback((id: string) => {
    setAlerts((current) => current.filter((alert) => alert.id !== id));
  }, []);

  const clearSignal = useCallback(() => setSignal(null), []);

  const adoptMark = useCallback((mark: CornerMark) => {
    setMarks((current) =>
      current.some((m) => m.id === mark.id) ? current : [mark, ...current].slice(0, 8),
    );
  }, []);

  useEffect(() => {
    if (!rideId || !enabled) {
      return;
    }
    finished.current = false;
    attempt.current = 0;
    let cancelled = false;

    const clearRetry = () => {
      if (retry.current) {
        clearTimeout(retry.current);
        retry.current = null;
      }
    };

    const scheduleRetry = () => {
      if (cancelled || finished.current) {
        return;
      }
      const delay = RETRY_DELAYS[Math.min(attempt.current, RETRY_DELAYS.length - 1)];
      attempt.current += 1;
      clearRetry();
      retry.current = setTimeout(() => void connect(), delay);
    };

    const connect = async () => {
      if (cancelled || finished.current) {
        return;
      }
      // Always ask for a fresh token: a background reconnect may happen long
      // after the cached one expired.
      const token = await getAccessToken();
      if (cancelled || finished.current) {
        return;
      }
      if (!token) {
        scheduleRetry();
        return;
      }

      // One ticket per attempt, never reused: the handshake spends it, so a
      // reconnect has to ask again. A refusal here is the same kind of failure
      // as a socket that would not open, so it goes through the same backoff
      // rather than looping — a phone with no signal must not sit in a tight
      // loop asking for tickets it cannot use.
      let ticket: string;
      try {
        ticket = (await getRideSocketTicket(token, rideId)).ticket;
      } catch {
        scheduleRetry();
        return;
      }
      if (cancelled || finished.current) {
        return;
      }

      const ws = new WebSocket(rideSocketURL(rideId, ticket));
      socket.current = ws;

      ws.onopen = () => {
        if (cancelled) {
          ws.close();
          return;
        }
        attempt.current = 0;
        setConnected(true);
      };

      ws.onmessage = (event) => {
        let frame: Frame;
        try {
          frame = JSON.parse(String(event.data)) as Frame;
        } catch {
          return;
        }
        switch (frame.type) {
          case 'snapshot':
            setRiders(Object.fromEntries(frame.riders.map((r) => [r.user_id, r])));
            break;
          case 'location':
            setRiders((current) => ({ ...current, [frame.rider.user_id]: frame.rider }));
            break;
          case 'sos':
            setAlerts((current) => [frame, ...current.filter((a) => a.id !== frame.id)]);
            break;
          case 'sos_ack':
          case 'sos_clear':
            setAlerts((current) => current.filter((a) => a.id !== frame.id));
            break;
          case 'corner_mark': {
            const { type: _type, ...mark } = frame;
            setMarks((current) => [mark, ...current.filter((m) => m.id !== mark.id)].slice(0, 8));
            break;
          }
          case 'signal': {
            const { type: _type, ...shout } = frame;
            setSignal(shout);
            break;
          }
          case 'duty':
          case 'checkin':
            onMembershipChange.current?.();
            break;
          case 'member':
            if (frame.action !== 'joined') {
              setRiders((current) => {
                const next = { ...current };
                delete next[frame.user_id];
                return next;
              });
            }
            onMembershipChange.current?.();
            break;
          case 'owner':
            onMembershipChange.current?.();
            break;
          case 'ride':
            if (frame.status !== 'live') {
              // The server closes the socket right after this; do not retry.
              finished.current = true;
              onRideEnded.current?.(frame.status);
            }
            break;
        }
      };

      ws.onerror = () => {
        // onclose always follows, and that is where reconnecting is decided.
      };

      ws.onclose = () => {
        if (socket.current === ws) {
          socket.current = null;
        }
        setConnected(false);
        scheduleRetry();
      };
    };

    void connect();

    return () => {
      cancelled = true;
      finished.current = true;
      clearRetry();
      const ws = socket.current;
      socket.current = null;
      if (ws) {
        ws.onclose = null;
        ws.close();
      }
      setConnected(false);
    };
  }, [rideId, enabled]);

  // Markers must fade on their own: a rider who stops reporting sends nothing
  // to re-render on.
  useEffect(() => {
    if (!enabled) {
      return;
    }
    const timer = setInterval(() => setNow(Date.now()), FRESHNESS_TICK_MS);
    return () => clearInterval(timer);
  }, [enabled]);

  const list = useMemo(
    () =>
      Object.values(riders)
        .map((rider) => ({
          ...rider,
          online:
            now === 0 ? rider.online : now - new Date(rider.ts).getTime() < ONLINE_WINDOW_MS,
        }))
        .sort((a, b) => a.user_id.localeCompare(b.user_id)),
    [riders, now],
  );

  return {
    riders: list,
    alerts,
    marks,
    signal,
    connected,
    dismissAlert,
    clearSignal,
    adoptMark,
  };
}
