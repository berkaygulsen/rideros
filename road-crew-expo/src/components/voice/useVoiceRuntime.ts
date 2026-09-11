import { useEffect, useState } from 'react';
import { AndroidAudioTypePresets, AudioSession } from '@livekit/react-native';

import i18n from '@/i18n';
import { ensureVoicePermissions } from '@/lib/voice-permissions';
import {
  startVoiceForegroundService,
  stopVoiceForegroundService,
} from '@/lib/voice-foreground';

export type VoiceRuntimeStatus = 'idle' | 'preparing' | 'ready' | 'micDenied';

type Prepared = {
  sessionId: number;
  status: 'ready' | 'micDenied';
  backgroundLimited: boolean;
};

export type VoiceRuntime = {
  status: VoiceRuntimeStatus;
  /** True when voice works but may stop once the app leaves the foreground. */
  backgroundLimited: boolean;
};

/**
 * Owns everything that must outlive a single LiveKit connection: permissions,
 * the native audio session, and the Android microphone foreground service.
 *
 * It follows the rider's intent (`sessionId`: non-null while they want voice),
 * not the connection. Reconnecting after a tunnel swaps the LiveKit room
 * underneath without tearing this down, which matters because Android does
 * not let a backgrounded app start a microphone service again.
 */
export function useVoiceRuntime(sessionId: number | null): VoiceRuntime {
  const [prepared, setPrepared] = useState<Prepared | null>(null);

  useEffect(() => {
    if (sessionId == null) {
      return;
    }

    let cancelled = false;

    void (async () => {
      const permissions = await ensureVoicePermissions();
      if (cancelled) {
        return;
      }
      if (!permissions.microphone) {
        setPrepared({ sessionId, status: 'micDenied', backgroundLimited: false });
        return;
      }

      await AudioSession.configureAudio({
        android: {
          preferredOutputList: ['bluetooth', 'headset', 'speaker', 'earpiece'],
          audioTypeOptions: AndroidAudioTypePresets.communication,
        },
        ios: { defaultOutput: 'speaker' },
      });
      await AudioSession.startAudioSession();
      if (cancelled) {
        return;
      }

      let limited = !permissions.bluetooth || !permissions.notifications;
      try {
        await startVoiceForegroundService({
          channelName: i18n.t('voice.service.channel'),
          title: i18n.t('voice.service.title'),
          body: i18n.t('voice.service.body'),
        });
      } catch (error) {
        console.warn('voice foreground service failed to start', error);
        limited = true;
      }
      if (cancelled) {
        return;
      }
      setPrepared({ sessionId, status: 'ready', backgroundLimited: limited });
    })();

    return () => {
      cancelled = true;
      // Stop unconditionally: the async setup may still be mid-flight,
      // and both calls are harmless when nothing was started.
      void stopVoiceForegroundService().catch(() => undefined);
      void AudioSession.stopAudioSession();
    };
  }, [sessionId]);

  if (sessionId == null) {
    return { status: 'idle', backgroundLimited: false };
  }
  if (prepared?.sessionId !== sessionId) {
    return { status: 'preparing', backgroundLimited: false };
  }
  return { status: prepared.status, backgroundLimited: prepared.backgroundLimited };
}
