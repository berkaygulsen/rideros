/**
 * The voice in the helmet: the impure half of ./announce.ts.
 *
 * Everything about *what* to say and *whether* to say it is decided by pure
 * functions next door. This file owns only the awkward parts — the platform
 * speech engine, the timer that keeps checking whether the group has stopped
 * talking, and the flag that stops the app talking over itself.
 *
 * It lives in a module rather than a hook because its only caller that
 * matters is the background location task, which runs with no screen mounted
 * and, most of the time, with the phone in a rider's pocket.
 */
import * as Speech from 'expo-speech';

import i18n from '@/i18n';
import {
  drain,
  enqueue,
  lifetimeMs,
  volumeFor,
  type Channel,
  type Utterance,
} from './announce';
import { prefs } from './prefs';
import { isGroupSpeaking } from './voice-activity';

/**
 * How often to look for a gap in the conversation while something is
 * waiting. Slow enough to cost nothing, fast enough that a warning lands in
 * the first pause rather than the second.
 */
const POLL_MS = 600;

let queue: Utterance[] = [];
let busy = false;
let timer: ReturnType<typeof setTimeout> | null = null;

/**
 * The BCP-47 tag the engine wants. The app has exactly two languages and the
 * synthesiser voices are named by region, so mapping them by hand is shorter
 * and more predictable than anything derived.
 */
function voiceLanguage(): string {
  return i18n.language === 'tr' ? 'tr-TR' : 'en-US';
}

export type SayInput = {
  /**
   * Identifies the *thing*, not the sentence: a hazard's id, 'rain', 'fuel'.
   * Saying it again with a newer distance replaces the queued line rather
   * than queueing a second one.
   */
  id: string;
  channel: Channel;
  text: string;
  /** Road speed in m/s, which sets both the volume and the deadline. */
  speedMs?: number;
};

/**
 * Queues a line. Returns immediately: the rider is riding, and nothing here
 * is worth an await in a location callback.
 *
 * Silent when the rider has turned spoken warnings off, which is the whole of
 * the setting — there is no second place the voice can come from.
 */
export function say(input: SayInput): void {
  if (!prefs().voiceWarnings) {
    return;
  }
  queue = enqueue(queue, {
    id: input.id,
    channel: input.channel,
    text: input.text,
    expiresAt: Date.now() + lifetimeMs(input.speedMs),
    volume: volumeFor(input.speedMs),
  });
  pump();
}

/**
 * Says the next line if the helmet is quiet, and otherwise arranges to look
 * again shortly. Both branches are the same call, which is why there is only
 * one timer in this file.
 */
function pump(): void {
  const outcome = drain(queue, {
    now: Date.now(),
    groupSpeaking: isGroupSpeaking(),
    busy,
  });
  queue = outcome.queue;

  if (!outcome.speak) {
    if (queue.length > 0) {
      schedule();
    }
    return;
  }

  busy = true;
  const done = () => {
    busy = false;
    // Straight on to the next one: a rider owed two warnings gets both,
    // back to back, in the same gap.
    pump();
  };
  try {
    Speech.speak(outcome.speak.text, {
      language: voiceLanguage(),
      // ponytail: expo-speech documents `volume` for Android and web only;
      // on iOS the system voice follows the media volume the rider set on
      // their headset. Passing it is free and correct where it is honoured.
      volume: outcome.speak.volume,
      onDone: done,
      onStopped: done,
      onError: done,
    });
  } catch {
    // No speech engine (a bare emulator, a locale with no voice installed):
    // the warning is still on the screen, which is what it is there for.
    done();
  }
}

function schedule(): void {
  if (timer) {
    return;
  }
  timer = setTimeout(() => {
    timer = null;
    pump();
  }, POLL_MS);
}

/**
 * Stops mid-sentence and throws the queue away. Called when a ride ends:
 * a warning about a bend the rider is no longer riding towards is noise, and
 * an app that keeps talking after the ride is over is the reason people turn
 * voices off.
 */
export function stopSpeaking(): void {
  queue = [];
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
  busy = false;
  try {
    void Speech.stop();
  } catch {
    // Nothing was speaking.
  }
}
