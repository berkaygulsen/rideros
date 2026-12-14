import { useEffect, useRef } from 'react';
import { useLocalParticipant, useTrackVolume } from '@livekit/react-native';
import type { LocalAudioTrack } from 'livekit-client';

import { MEASURE_MS, SHUT, feed, isOpen, thresholdFrom, toDb, type Gate } from '@/lib/noise-gate';

/**
 * How long the meter may say nothing at all before the mic is opened anyway.
 * See the note on the gate below: silence here means "no evidence", and no
 * evidence has to resolve to a live microphone.
 */
const BLIND_MS = 2000;

/**
 * The one line in the app that decides whether an unmuted microphone actually
 * sends anything, kept in a function of its own because it is a mutation of a
 * live capture track and worth being able to point at.
 */
function pass(media: { enabled: boolean }, open: boolean): void {
  media.enabled = open;
}

type MicGateProps = {
  /** dBFS that counts as this rider talking, or null while unmeasured. */
  thresholdDb: number | null;
  /** True for the three seconds the rider is measuring their ambience. */
  measuring: boolean;
  /** The measured threshold, or null when too little was heard to use. */
  onMeasured: (thresholdDb: number | null) => void;
};

/**
 * Renders nothing, and that is the point.
 *
 * The microphone level arrives from a native sink every 10-40 ms, and reading
 * it re-renders whatever component subscribes. Putting that in the voice panel
 * would redraw the rider roster a hundred times a second over a live map, so
 * the subscription lives alone in a leaf that renders null; the panel above it
 * only re-renders when the rider starts or finishes a measurement.
 *
 * Mount it only while the gate is wanted: with no component there is no native
 * volume processor, and nothing is measuring a mic nobody is gating.
 */
export function MicGate({ thresholdDb, measuring, onMeasured }: MicGateProps) {
  const { microphoneTrack } = useLocalParticipant();
  const track = microphoneTrack?.audioTrack as LocalAudioTrack | undefined;
  const media = track?.mediaStreamTrack;
  const volume = useTrackVolume(track);

  const gate = useRef<Gate>(SHUT);
  const samples = useRef<number[]>([]);
  // Read through a ref: the level effect must not re-run because the panel
  // above happened to hand down a new callback.
  const measured = useRef(onMeasured);
  useEffect(() => {
    measured.current = onMeasured;
  }, [onMeasured]);

  // Three seconds of ambience, then a threshold. The samples are collected by
  // the effect below, which is the only thing that sees the level.
  useEffect(() => {
    if (!measuring) {
      return;
    }
    samples.current = [];
    const id = setTimeout(() => measured.current(thresholdFrom(samples.current)), MEASURE_MS);
    return () => clearTimeout(id);
  }, [measuring]);

  // One level reading in, one decision out. Runs on every reading.
  useEffect(() => {
    if (!media) {
      return;
    }
    const db = toDb(volume);

    // While measuring, and until something has been measured, the mic is wide
    // open: the gate never takes a rider's voice on a threshold that nobody
    // stood behind. LiveKit's own mute is untouched either way — it belongs to
    // the rider, this only decides what an unmuted mic sends.
    if (measuring) {
      samples.current.push(db);
      pass(media, true);
      return;
    }
    if (thresholdDb == null) {
      pass(media, true);
      return;
    }

    const now = Date.now();
    gate.current = feed(gate.current, db, thresholdDb, now);
    const open = isOpen(gate.current, now);
    // Not track.mute(): that tells the server, and every rider's roster would
    // blink "muted" beside this name on every gap between two words. Flipping
    // the raw capture track sends nothing instead, DTX drops the bitrate to
    // near zero, and all the group sees is the speaking ring going out.
    pass(media, open);

    if (open) {
      return;
    }
    // ponytail: the platform level sinks attach to the capture source rather
    // than the sent track, so a disabled track should keep reporting — but
    // that is libwebrtc's current behaviour, not a promise, and if it ever
    // went quiet here the gate would latch shut and take the rider's voice
    // with it. So a meter that says nothing for two seconds means "open the
    // mic", not "nobody is talking". Confirm on a real bike (POC 5) before
    // tightening this; it also fires in a garage quiet enough for the level to
    // repeat bit for bit, where an open mic costs nothing anyway.
    const id = setTimeout(() => {
      gate.current = SHUT;
      pass(media, true);
    }, BLIND_MS);
    return () => clearTimeout(id);
  }, [media, measuring, thresholdDb, volume]);

  // A gate that goes away leaves the mic open behind it — turning the setting
  // off mid-ride, or a reconnect swapping the capture track, must not strand a
  // rider with a track somebody disabled a second ago.
  useEffect(
    () => () => {
      if (media) {
        pass(media, true);
      }
    },
    [media],
  );

  return null;
}
