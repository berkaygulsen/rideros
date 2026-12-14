import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import {
  LiveKitRoom,
  useConnectionState,
  useIsMuted,
  useIsSpeaking,
  useLocalParticipant,
  useParticipants,
  useSpeakingParticipants,
} from '@livekit/react-native';
import {
  AudioPresets,
  ConnectionState,
  Track,
  type AudioCaptureOptions,
  type Participant,
  type RoomOptions,
  type TrackPublishDefaults,
} from 'livekit-client';

import { Button } from '@/components/ui/Button';
import { MicGate } from '@/components/voice/MicGate';
import { prefs, setPref } from '@/lib/prefs';
import { setGroupSpeaking } from '@/lib/voice-activity';
import { colors, fonts, radius, space, type } from '@/theme/tokens';

const AUDIO_CAPTURE: AudioCaptureOptions = {
  echoCancellation: true,
  noiseSuppression: true,
  // AGC off: wind and engine noise would otherwise keep VAD open.
  autoGainControl: false,
};

/**
 * The SDK publishes at the music preset by default, which is 48 kbps of stereo-
 * grade Opus for what is a helmet intercom. Speech halves the upstream, and a
 * rider on a twenty-strong ride subscribes to everyone else: 19 x 48 kbps is
 * most of a phone's headroom on the one bar of signal a mountain road gives.
 */
const AUDIO_PUBLISH: TrackPublishDefaults = { audioPreset: AudioPresets.speech };

// Module scope: useLiveKitRoom rebuilds the Room whenever these options change.
const ROOM_OPTIONS: RoomOptions = {
  audioCaptureDefaults: AUDIO_CAPTURE,
  publishDefaults: AUDIO_PUBLISH,
};

type VoiceSessionProps = {
  serverUrl: string;
  token: string;
  /** Kept by the parent so mute survives a reconnect. */
  muted: boolean;
  onMutedChange: (muted: boolean) => void;
  /** Rider tapped Disconnect. */
  onDisconnect: () => void;
  /**
   * The SDK gave up reconnecting (or the room was closed). The parent decides
   * whether to fetch a fresh token and remount, or to stop.
   */
  onConnectionLost: () => void;
  /** 'dock' is the one-line form that sits over the live map. */
  layout?: 'panel' | 'dock';
  /** Rendered beside the mic button in dock layout — the SOS button. */
  trailing?: ReactNode;
};

/**
 * One LiveKit connection. Mount it only once useVoiceRuntime is ready, and give
 * it a new `key` for every fresh token. Short drops are handled inside the SDK
 * (it resumes with tokens LiveKit refreshes on its own).
 */
export function VoiceSession({
  serverUrl,
  token,
  muted,
  onMutedChange,
  onDisconnect,
  onConnectionLost,
  layout = 'panel',
  trailing,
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
        muted={muted}
        onMutedChange={onMutedChange}
        layout={layout}
        trailing={trailing}
        onDisconnect={() => {
          leaving.current = true;
          onDisconnect();
        }}
      />
    </LiveKitRoom>
  );
}

function displayName(participant: Participant): string {
  return participant.name || participant.identity;
}

function VoiceControls({
  muted,
  onMutedChange,
  onDisconnect,
  layout,
  trailing,
}: {
  muted: boolean;
  onMutedChange: (muted: boolean) => void;
  onDisconnect: () => void;
  layout: 'panel' | 'dock';
  trailing?: ReactNode;
}) {
  const { t } = useTranslation();
  const connectionState = useConnectionState();
  const { localParticipant } = useLocalParticipant();
  const participants = useParticipants();
  const speaking = useSpeakingParticipants();

  // The wind gate. Read off prefs on every render rather than subscribed to:
  // it is changed in Settings, which means leaving this screen, and this
  // component re-renders whenever anybody in the channel opens their mouth.
  const gateOn = prefs().micGate;
  const [thresholdDb, setThresholdDb] = useState(() => prefs().micGateThresholdDb);
  const [measuring, setMeasuring] = useState(false);
  const [measureFailed, setMeasureFailed] = useState(false);

  const onMeasured = useCallback((db: number | null) => {
    setMeasuring(false);
    setMeasureFailed(db == null);
    if (db == null) {
      return;
    }
    setThresholdDb(db);
    void setPref('micGateThresholdDb', db);
  }, []);

  // One effect owns the publish call, so a reconnect restores the rider's last
  // choice instead of silently dropping the mic.
  useEffect(() => {
    if (connectionState !== ConnectionState.Connected) {
      return;
    }
    void localParticipant.setMicrophoneEnabled(!muted, AUDIO_CAPTURE);
  }, [connectionState, localParticipant, muted]);

  const statusLabel =
    connectionState === ConnectionState.Connected
      ? t('voice.connected')
      : connectionState === ConnectionState.Reconnecting ||
          connectionState === ConnectionState.SignalReconnecting
        ? t('voice.reconnecting')
        : connectionState === ConnectionState.Connecting
          ? t('voice.connecting')
          : t('voice.disconnected');

  // Sorted by name: the roster must not reshuffle under a gloved thumb every
  // time someone reconnects and lands at a different spot in join order.
  const roster = [...participants].sort((a, b) =>
    displayName(a).localeCompare(displayName(b)),
  );

  // Whoever has the channel right now, named in the one line a rider can read
  // at a glance. Someone else speaking beats your own voice: hearing yourself
  // is not news, and on a shared channel the question is always who is talking.
  const talker = speaking.find((p) => !p.isLocal) ?? speaking[0];

  // The one place the app can learn that someone has the channel. The hazard
  // voice waits on this: a rider mid-sentence to their group must not be
  // talked over by a machine saying "radar in one kilometre".
  //
  // Only other riders count. Hearing the app duck out of your own voice would
  // mean a rider who talks a lot never gets a warning at all.
  const othersSpeaking = speaking.some((p) => !p.isLocal);
  useEffect(() => {
    setGroupSpeaking(othersSpeaking);
  }, [othersSpeaking]);
  // And the channel going away is silence, not a permanently blocked queue.
  useEffect(() => () => setGroupSpeaking(false), []);

  const speakingLabel = talker
    ? talker.isLocal
      ? t('voice.youSpeaking')
      : t('voice.speaking', { name: displayName(talker) })
    : null;

  // Calibration happens here rather than in Settings, and not for want of a
  // screen: the hook that reads the level needs a published track, and a
  // threshold set in a quiet room is worthless at 90 km/h. The rider measures
  // the wind they are actually riding in.
  const gate =
    gateOn && connectionState === ConnectionState.Connected ? (
      <>
        <MicGate thresholdDb={thresholdDb} measuring={measuring} onMeasured={onMeasured} />
        {/* Its own full-width row on purpose. A small control beside the
            disconnect line is a mis-tap in winter gloves, and the mis-tap
            drops the rider out of the channel. */}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('voice.gate.measure')}
          disabled={measuring}
          onPress={() => {
            setMeasureFailed(false);
            setMeasuring(true);
          }}
          style={styles.gate}
        >
          <Text style={styles.gateLabel} numberOfLines={1}>
            {measuring
              ? t('voice.gate.measuring')
              : measureFailed
                ? t('voice.gate.failed')
                : thresholdDb == null
                  ? t('voice.gate.measure')
                  : t('voice.gate.threshold', { db: Math.round(thresholdDb) })}
          </Text>
          {!measuring && thresholdDb != null ? (
            <Text style={styles.gateAction}>{t('voice.gate.remeasure')}</Text>
          ) : null}
        </Pressable>
      </>
    ) : null;

  if (layout === 'dock') {
    return (
      <View style={styles.dock}>
        {gate}
        <Pressable
          accessibilityRole="button"
          accessibilityHint={t('voice.disconnect')}
          // The only way out of the channel on this screen; a plain tap would
          // drop a rider mid-sentence, so it asks first.
          onPress={() =>
            Alert.alert(t('voice.disconnect'), t('voice.disconnectBody'), [
              { text: t('common.cancel'), style: 'cancel' },
              { text: t('voice.disconnect'), style: 'destructive', onPress: onDisconnect },
            ])
          }
          style={styles.dockLine}
        >
          <View
            style={[
              styles.dot,
              connectionState === ConnectionState.Connected && styles.dotLive,
            ]}
          />
          <Text style={styles.dockLabel} numberOfLines={1}>
            {speakingLabel ?? statusLabel}
          </Text>
          <Text style={styles.dockCount}>{t('voice.inChannel', { n: roster.length })}</Text>
        </Pressable>
        <View style={styles.dockRow}>
          <Pressable
            accessibilityRole="switch"
            accessibilityState={{ checked: !muted }}
            onPress={() => onMutedChange(!muted)}
            style={[styles.dockMic, !muted && styles.dockMicOn]}
          >
            <Text style={[styles.dockMicLabel, !muted && styles.dockMicLabelOn]}>
              {muted ? t('voice.unmute') : t('voice.mute')}
            </Text>
          </Pressable>
          {trailing}
        </View>
      </View>
    );
  }

  return (
    <View style={styles.session}>
      <View style={styles.statusRow}>
        <View
          style={[styles.dot, connectionState === ConnectionState.Connected && styles.dotLive]}
        />
        <Text style={[styles.status, speakingLabel != null && styles.statusSpeaking]} numberOfLines={1}>
          {speakingLabel ?? statusLabel}
        </Text>
        <Text style={styles.count}>{t('voice.inChannel', { n: roster.length })}</Text>
      </View>

      <View style={styles.roster}>
        {roster.length > 0 ? (
          roster.map((participant) => (
            <RiderRow key={participant.sid} participant={participant} />
          ))
        ) : (
          <Text style={styles.empty}>{t('voice.channelEmpty')}</Text>
        )}
      </View>

      {gate}

      <Pressable
        accessibilityRole="switch"
        accessibilityState={{ checked: !muted }}
        accessibilityLabel={muted ? t('voice.unmute') : t('voice.mute')}
        onPress={() => onMutedChange(!muted)}
        style={[styles.mic, !muted && styles.micOn]}
      >
        <Text style={[styles.micLabel, !muted && styles.micLabelOn]}>
          {muted ? t('voice.unmute') : t('voice.mute')}
        </Text>
      </Pressable>

      <Button label={t('voice.disconnect')} variant="ghost" onPress={onDisconnect} />
    </View>
  );
}

/** One rider in the channel: speaking ring, name, muted tag. */
function RiderRow({ participant }: { participant: Participant }) {
  const { t } = useTranslation();
  const speaking = useIsSpeaking(participant);
  const muted = useIsMuted({ participant, source: Track.Source.Microphone });
  const name = displayName(participant);
  // toLocaleUpperCase, not toUpperCase: Turkish 'i' has to become 'İ'.
  const initial = name.slice(0, 1).toLocaleUpperCase() || '?';

  return (
    <View style={styles.row}>
      <View style={[styles.avatar, speaking && styles.avatarSpeaking]}>
        <Text style={styles.initial}>{initial}</Text>
      </View>
      <Text style={[styles.rowName, speaking && styles.rowNameSpeaking]} numberOfLines={1}>
        {name}
        {participant.isLocal ? ` · ${t('voice.you')}` : ''}
      </Text>
      {muted ? <Text style={styles.rowMuted}>{t('voice.mutedTag')}</Text> : null}
    </View>
  );
}

const GLASS = 'rgba(20,24,31,0.92)';

const styles = StyleSheet.create({
  session: {
    gap: space.md,
  },
  dock: {
    gap: space.sm,
  },
  dockLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 44,
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: radius.md,
    backgroundColor: GLASS,
    borderWidth: 1,
    borderColor: colors.border,
  },
  dockLabel: {
    flex: 1,
    minWidth: 0,
    color: colors.text,
    fontFamily: fonts.sans,
    fontSize: 13,
  },
  dockCount: {
    color: colors.muted,
    fontFamily: fonts.mono,
    fontSize: 11,
  },
  dockRow: {
    flexDirection: 'row',
    gap: space.sm,
  },
  gate: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    minHeight: 44,
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: radius.md,
    backgroundColor: GLASS,
    borderWidth: 1,
    borderColor: colors.border,
  },
  gateLabel: {
    flex: 1,
    minWidth: 0,
    color: colors.text,
    fontFamily: fonts.mono,
    fontSize: 12,
  },
  gateAction: {
    color: colors.accent,
    fontFamily: fonts.sansBold,
    fontSize: 12,
  },
  dockMic: {
    flex: 1,
    minHeight: 64,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  dockMicOn: {
    backgroundColor: colors.success,
    borderColor: colors.success,
  },
  dockMicLabel: {
    color: colors.text,
    fontFamily: fonts.sansBold,
    fontSize: 16,
  },
  dockMicLabelOn: {
    color: colors.bg,
    fontFamily: fonts.sansBold,
    fontSize: 16,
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
    flexShrink: 1,
    color: colors.text,
    fontSize: type.body,
    fontWeight: '700',
  },
  statusSpeaking: {
    color: colors.success,
    fontWeight: '800',
  },
  count: {
    marginLeft: 'auto',
    color: colors.muted,
    fontSize: type.caption,
    fontWeight: '600',
  },
  roster: {
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    padding: space.sm,
    gap: space.xs,
  },
  empty: {
    color: colors.muted,
    fontSize: type.caption,
    padding: space.sm,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingVertical: space.xs,
    paddingHorizontal: space.xs,
  },
  avatar: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: 2,
    borderColor: 'transparent',
    backgroundColor: colors.surfaceRaised,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarSpeaking: {
    borderColor: colors.success,
  },
  initial: {
    color: colors.text,
    fontSize: type.caption,
    fontWeight: '800',
  },
  rowName: {
    flex: 1,
    color: colors.muted,
    fontSize: type.body,
    fontWeight: '600',
  },
  rowNameSpeaking: {
    color: colors.text,
    fontWeight: '800',
  },
  rowMuted: {
    color: colors.danger,
    fontSize: type.caption,
    fontWeight: '700',
  },
  mic: {
    minHeight: 88,
    borderRadius: radius.lg,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  micOn: {
    backgroundColor: colors.success,
  },
  micLabel: {
    color: colors.text,
    fontSize: type.title,
    fontWeight: '800',
  },
  micLabelOn: {
    color: colors.bg,
  },
});
