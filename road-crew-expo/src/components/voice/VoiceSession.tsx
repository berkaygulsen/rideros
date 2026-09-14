import { useCallback, useEffect, useRef } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import {
  LiveKitRoom,
  useConnectionState,
  useLocalParticipant,
  useSpeakingParticipants,
} from '@livekit/react-native';
import { ConnectionState, type AudioCaptureOptions, type RoomOptions } from 'livekit-client';

import { Button } from '@/components/ui/Button';
import { colors, hitTarget, radius, space, type } from '@/theme/tokens';

const AUDIO_CAPTURE: AudioCaptureOptions = {
  echoCancellation: true,
  noiseSuppression: true,
  // AGC off: wind and engine noise would otherwise keep VAD open.
  autoGainControl: false,
};

// Module scope: useLiveKitRoom rebuilds the Room whenever these options change.
const ROOM_OPTIONS: RoomOptions = { audioCaptureDefaults: AUDIO_CAPTURE };

export type MicMode = 'vad' | 'ptt';

export type MicState = {
  mode: MicMode;
  muted: boolean;
};

type VoiceSessionProps = {
  serverUrl: string;
  token: string;
  /** Kept by the parent so mute survives a reconnect. */
  mic: MicState;
  onMicChange: (mic: MicState) => void;
  /** Rider tapped Disconnect. */
  onDisconnect: () => void;
  /**
   * The SDK gave up reconnecting (or the room was closed). The parent decides
   * whether to fetch a fresh token and remount, or to stop.
   */
  onConnectionLost: () => void;
};

/**
 * One LiveKit connection. Mount it only once useVoiceRuntime is ready, and give
 * it a new `key` for every fresh token. Short drops are handled inside the SDK
 * (it resumes with tokens LiveKit refreshes on its own).
 */
export function VoiceSession({
  serverUrl,
  token,
  mic,
  onMicChange,
  onDisconnect,
  onConnectionLost,
}: VoiceSessionProps) {
  const leaving = useRef(false);
  // Read through a ref so the handlers below never change identity.
  const lost = useRef(onConnectionLost);
  useEffect(() => {
    lost.current = onConnectionLost;
  }, [onConnectionLost]);

  // useLiveKitRoom re-runs room.connect() whenever `onError` changes identity, and a
  // second connect on a live room joins again with the same identity: the new session
  // kicks the old one (DUPLICATE_IDENTITY) and the aborted one dies on its 15s
  // peer-connection timeout, which the parent then treats as a lost link. Inline
  // callbacks here turn every re-render into that loop, so keep them stable.
  const handleDisconnected = useCallback(() => {
    if (!leaving.current) {
      lost.current();
    }
  }, []);

  const handleError = useCallback((error: Error) => {
    console.warn('livekit connect failed', error);
    if (!leaving.current) {
      lost.current();
    }
  }, []);

  return (
    <LiveKitRoom
      serverUrl={serverUrl}
      token={token}
      connect
      audio={false}
      video={false}
      options={ROOM_OPTIONS}
      onDisconnected={handleDisconnected}
      onError={handleError}
    >
      <VoiceControls
        mic={mic}
        onMicChange={onMicChange}
        onDisconnect={() => {
          leaving.current = true;
          onDisconnect();
        }}
      />
    </LiveKitRoom>
  );
}

function VoiceControls({
  mic,
  onMicChange,
  onDisconnect,
}: {
  mic: MicState;
  onMicChange: (mic: MicState) => void;
  onDisconnect: () => void;
}) {
  const { t } = useTranslation();
  const connectionState = useConnectionState();
  const { localParticipant, isMicrophoneEnabled } = useLocalParticipant();
  const speakers = useSpeakingParticipants();
  const pttHeld = useRef(false);

  const applyMic = (enabled: boolean) => {
    if (connectionState === ConnectionState.Connected) {
      void localParticipant.setMicrophoneEnabled(enabled, AUDIO_CAPTURE);
    }
  };

  useEffect(() => {
    if (connectionState !== ConnectionState.Connected) {
      return;
    }
    const enabled = mic.mode === 'vad' ? !mic.muted : pttHeld.current;
    void localParticipant.setMicrophoneEnabled(enabled, AUDIO_CAPTURE);
  }, [connectionState, localParticipant, mic.mode, mic.muted]);

  const statusLabel =
    connectionState === ConnectionState.Connected
      ? t('voice.connected')
      : connectionState === ConnectionState.Reconnecting ||
          connectionState === ConnectionState.SignalReconnecting
        ? t('voice.reconnecting')
        : connectionState === ConnectionState.Connecting
          ? t('voice.connecting')
          : t('voice.disconnected');

  const speakerNames = speakers
    .map((participant) => participant.name || participant.identity)
    .filter(Boolean);

  return (
    <View style={styles.session}>
      <View style={styles.statusRow}>
        <View
          style={[styles.dot, connectionState === ConnectionState.Connected && styles.dotLive]}
        />
        <Text style={styles.status}>{statusLabel}</Text>
      </View>

      <View style={styles.speakers}>
        <Text style={styles.speakersLabel}>{t('voice.speaking')}</Text>
        <Text style={styles.speakersValue}>
          {speakerNames.length > 0 ? speakerNames.join(', ') : t('voice.nobodySpeaking')}
        </Text>
      </View>

      <View style={styles.field}>
        <Text style={styles.label}>{t('voice.micMode')}</Text>
        <View style={styles.choices}>
          <Choice
            label={t('voice.vad')}
            selected={mic.mode === 'vad'}
            onPress={() => {
              pttHeld.current = false;
              onMicChange({ ...mic, mode: 'vad' });
            }}
          />
          <Choice
            label={t('voice.ptt')}
            selected={mic.mode === 'ptt'}
            onPress={() => {
              pttHeld.current = false;
              onMicChange({ mode: 'ptt', muted: false });
            }}
          />
        </View>
      </View>

      {mic.mode === 'vad' ? (
        <Button
          label={isMicrophoneEnabled ? t('voice.mute') : t('voice.unmute')}
          variant={isMicrophoneEnabled ? 'secondary' : 'primary'}
          onPress={() => onMicChange({ ...mic, muted: !mic.muted })}
        />
      ) : (
        <Pressable
          accessibilityRole="button"
          onPressIn={() => {
            pttHeld.current = true;
            applyMic(true);
          }}
          onPressOut={() => {
            pttHeld.current = false;
            applyMic(false);
          }}
          style={({ pressed }) => [styles.ptt, pressed && styles.pttHeld]}
        >
          {({ pressed }) => (
            <Text style={styles.pttLabel}>
              {pressed ? t('voice.pttRelease') : t('voice.pttHold')}
            </Text>
          )}
        </Pressable>
      )}

      <Button label={t('voice.disconnect')} variant="ghost" onPress={onDisconnect} />
    </View>
  );
}

function Choice({
  label,
  selected,
  onPress,
}: {
  label: string;
  selected: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      onPress={onPress}
      style={[styles.choice, selected && styles.choiceSelected]}
    >
      <Text style={[styles.choiceLabel, selected && styles.choiceLabelSelected]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  session: {
    gap: space.md,
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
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
  status: {
    color: colors.text,
    fontSize: type.body,
    fontWeight: '700',
  },
  speakers: {
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    padding: space.md,
    gap: space.xs,
  },
  speakersLabel: {
    color: colors.muted,
    fontSize: type.caption,
    fontWeight: '600',
  },
  speakersValue: {
    color: colors.text,
    fontSize: type.body,
    fontWeight: '700',
  },
  field: {
    gap: space.sm,
  },
  label: {
    color: colors.text,
    fontSize: type.body,
    fontWeight: '600',
  },
  choices: {
    flexDirection: 'row',
    gap: space.sm,
  },
  choice: {
    flex: 1,
    minHeight: hitTarget,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: space.md,
  },
  choiceSelected: {
    borderColor: colors.accent,
    backgroundColor: colors.surfaceRaised,
  },
  choiceLabel: {
    color: colors.muted,
    fontSize: type.body,
    fontWeight: '700',
  },
  choiceLabelSelected: {
    color: colors.text,
  },
  ptt: {
    minHeight: 88,
    borderRadius: radius.lg,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pttHeld: {
    backgroundColor: colors.accentPressed,
  },
  pttLabel: {
    color: colors.text,
    fontSize: type.title,
    fontWeight: '800',
  },
});
