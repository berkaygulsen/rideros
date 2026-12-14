import { useEffect, useRef, useState } from 'react';

import { clubSocketURL, getClubSocketTicket, type ClubPost } from '@/lib/api';
import { getAccessToken } from '@/lib/supabase';

/** Backoff between reconnect attempts, matching the ride socket. */
const RETRY_DELAYS = [1000, 2000, 4000, 8000, 15000, 30000];

type Frame =
  | { type: 'post'; post: ClubPost }
  | { type: 'post_updated'; id: string; body: string }
  | { type: 'post_deleted'; id: string }
  | { type: 'post_pinned'; id: string; pinned: boolean }
  | { type: 'member'; user_id: string; action: string; role?: string }
  | { type: 'channel'; id: string; action: string }
  | { type: 'club'; id: string }
  | { type: 'club_deleted'; id: string };

export type ClubSocketHandlers = {
  onPost?: (post: ClubPost) => void;
  onPostUpdated?: (id: string, body: string) => void;
  onPostDeleted?: (id: string) => void;
  onPostPinned?: (id: string, pinned: boolean) => void;
  /** Members, roles, channels or club settings changed: refetch the club. */
  onClubChanged?: () => void;
  onClubDeleted?: () => void;
};

/**
 * One WebSocket per open club, write-only from the server's side: the feed has
 * nothing to send upwards that a normal request would not do better. It
 * reconnects with backoff and stops for good once the club is gone.
 */
export function useClubSocket(
  clubId: string | null,
  enabled: boolean,
  handlers: ClubSocketHandlers,
): { connected: boolean } {
  const [connected, setConnected] = useState(false);
  const socket = useRef<WebSocket | null>(null);
  const retry = useRef<ReturnType<typeof setTimeout> | null>(null);
  const attempt = useRef(0);
  const finished = useRef(false);
  // Read handlers through a ref so reconnecting never depends on their identity.
  const on = useRef(handlers);
  useEffect(() => {
    on.current = handlers;
  }, [handlers]);

  useEffect(() => {
    if (!clubId || !enabled) {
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
      // Always ask for a fresh token: a reconnect may happen long after the
      // cached one expired.
      const token = await getAccessToken();
      if (cancelled || finished.current) {
        return;
      }
      if (!token) {
        scheduleRetry();
        return;
      }

      // One ticket per attempt: the handshake spends it, so a reconnect asks
      // again. A refusal rides the same backoff as a socket that would not
      // open, so a phone with no signal is not looping on ticket requests.
      let ticket: string;
      try {
        ticket = (await getClubSocketTicket(token, clubId)).ticket;
      } catch {
        scheduleRetry();
        return;
      }
      if (cancelled || finished.current) {
        return;
      }

      const ws = new WebSocket(clubSocketURL(clubId, ticket));
      socket.current = ws;

      ws.onopen = () => {
        if (cancelled) {
          ws.close();
          return;
        }
        attempt.current = 0;
        setConnected(true);
        // A dropped connection may have missed posts; resync the feed.
        on.current.onClubChanged?.();
      };

      ws.onmessage = (event) => {
        let frame: Frame;
        try {
          frame = JSON.parse(String(event.data)) as Frame;
        } catch {
          return;
        }
        switch (frame.type) {
          case 'post':
            on.current.onPost?.(frame.post);
            break;
          case 'post_updated':
            on.current.onPostUpdated?.(frame.id, frame.body);
            break;
          case 'post_deleted':
            on.current.onPostDeleted?.(frame.id);
            break;
          case 'post_pinned':
            on.current.onPostPinned?.(frame.id, frame.pinned);
            break;
          case 'member':
          case 'channel':
          case 'club':
            on.current.onClubChanged?.();
            break;
          case 'club_deleted':
            // The server closes the socket right after this; do not retry.
            finished.current = true;
            on.current.onClubDeleted?.();
            break;
        }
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
  }, [clubId, enabled]);

  return { connected };
}
