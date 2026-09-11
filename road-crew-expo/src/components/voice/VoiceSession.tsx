import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import {
  AndroidAudioTypePresets,
  AudioSession,
  LiveKitRoom,
  useConnectionState,
  useLocalParticipant,
  useSpeakingParticipants,
} from '@livekit/react-native';
import { ConnectionState, type AudioCaptureOptions } from 'livekit-client';

import { Button } from '@/components/ui/Button';
import { colors, hitTarget, radius, space, type } from '@/theme/tokens';

const AUDIO_CAPTURE: AudioCaptureOptions = {
  echoCancellation: true,
  noiseSuppression: true,
  autoGainControl: false,
};

type MicMode = 'vad' | 'ptt';

type VoiceSessionProps = {
  serverUrl: string;
  token: string;
  onDisconnect: () => void;
};

export function VoiceSession({ serverUrl, token, onDisconnect }: VoiceSessionProps) {
  const { t } = useTranslation();
  const [connectError, setConnectError] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      await AudioSession.configureAudio({
        android: {
          preferredOutputList: ['bluetooth', 'headset', 'speaker', 'earpiece'],
          audioTypeOptions: AndroidAudioTypePresets.communication,
        },
        ios: { defaultOutput: 'speaker' },
      });
      if (!cancelled) {
        await AudioSession.startAudioSession();
      }
    })();
    return () => {
      cancelled = true;
      void AudioSession.stopAudioSession();
    };
  }, []);

  return (
    <LiveKitRoom
      serverUrl={serverUrl}
      token={token}
      connect
      audio={AUDIO_CAPTURE}
      video={false}
      options={{ audioCaptureDefaults: AUDIO_CAPTURE }}
      onError={() => setConnectError(true)}
    >
      {connectError ? <Text style={styles.error}>{t('voice.errors.generic')}</Text> : null}
      <VoiceControls onDisconnect={onDisconnect} />
    </LiveKitRoom>
  );
}

function VoiceControls({ onDisconnect }: { onDisconnect: () => void }) {
  const { t } = useTranslation();
  const connectionState = useConnectionState();
  const { localParticipant, isMicrophoneEnabled } = useLocalParticipant();
  const speakers = useSpeakingParticipants();
  const [mode, setMode] = useState<MicMode>('vad');
  const [muted, setMuted] = useState(false);
  const [pttHeld, setPttHeld] = useState(false);

  useEffect(() => {
    if (connectionState !== ConnectionState.Connected) {
      return;
    }
    if (mode === 'vad') {
      void localParticipant.setMicrophoneEnabled(!muted, AUDIO_CAPTURE);
      return;
    }
    void localParticipant.setMicrophoneEnabled(pttHeld, AUDIO_CAPTURE);
  }, [connectionState, localParticipant, mode, muted, pttHeld]);

  const statusLabel =
    connectionState === ConnectionState.Connected
      ? t('voice.connected')
      : connectionState === ConnectionState.Reconnecting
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
          style={[
            styles.dot,
            connectionState === ConnectionState.Connected && styles.dotLive,
          ]}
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
            selected={mode === 'vad'}
            onPress={() => {
              setMode('vad');
              setPttHeld(false);
            }}
          />
          <Choice
            label={t('voice.ptt')}
            selected={mode === 'ptt'}
            onPress={() => {
              setMode('ptt');
              setMuted(false);
              setPttHeld(false);
            }}
          />
        </View>
      </View>

      {mode === 'vad' ? (
        <Button
          label={isMicrophoneEnabled ? t('voice.mute') : t('voice.unmute')}
          variant={isMicrophoneEnabled ? 'secondary' : 'primary'}
          onPress={() => setMuted((value) => !value)}
        />
      ) : (
        <Pressable
          accessibilityRole="button"
          onPressIn={() => setPttHeld(true)}
          onPressOut={() => setPttHeld(false)}
          style={[styles.ptt, pttHeld && styles.pttHeld]}
        >
          <Text style={styles.pttLabel}>
            {pttHeld ? t('voice.pttRelease') : t('voice.pttHold')}
          </Text>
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
  error: {
    color: colors.danger,
    fontSize: type.caption,
    textAlign: 'center',
  },
});
