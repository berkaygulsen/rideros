import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { HAZARD_GLYPH, hazardColor, hazardLabel, spokenDistance } from '@/lib/hazards-ui';
import { HAZARD_KINDS, type HazardKind } from '@/lib/hazards';
import type { HazardPin } from '@/lib/api';
import { colors, fonts, hitTarget, radius, space, type } from '@/theme/tokens';

/**
 * Every target on this screen is sized for a winter glove and a visor, which
 * is a different problem from a thumb and a clear view. Eighty points is
 * roughly a gloved fingertip with the slop a bike's vibration adds; the
 * 56-point hitTarget the rest of the app uses is the seated minimum, not the
 * moving one.
 */
const GLOVE_TARGET = 80;

/**
 * The report pad: one tap, on a big target, to put a warning on the map for
 * everyone behind.
 *
 * Deliberately not a confirm dialog and not a long press. A rider passing
 * gravel has about two seconds and one hand. A wrong tap is cheap — the pin
 * can be removed, and two other riders saying "it is gone" clears it anyway —
 * whereas a two-step flow means the hazard is never reported at all.
 */
export function HazardPad({
  open,
  onPick,
  onClose,
  busy,
}: {
  open: boolean;
  onPick: (kind: HazardKind) => void;
  onClose: () => void;
  busy: boolean;
}) {
  const { t } = useTranslation();
  if (!open) {
    return null;
  }
  return (
    <View style={styles.padScrim}>
      <Text style={styles.padTitle}>{t('hazard.report')}</Text>
      <View style={styles.pad}>
        {HAZARD_KINDS.map((kind) => (
          <Pressable
            key={kind}
            accessibilityRole="button"
            accessibilityLabel={hazardLabel(t, kind)}
            disabled={busy}
            onPress={() => onPick(kind)}
            style={({ pressed }) => [
              styles.padButton,
              { borderColor: hazardColor(kind) },
              pressed && styles.padButtonPressed,
              busy && styles.dim,
            ]}
          >
            <Text style={styles.padGlyph}>{HAZARD_GLYPH[kind]}</Text>
            <Text style={styles.padLabel} numberOfLines={2}>
              {hazardLabel(t, kind)}
            </Text>
          </Pressable>
        ))}
      </View>
      <Pressable accessibilityRole="button" onPress={onClose} style={styles.padClose}>
        <Text style={styles.padCloseLabel}>{t('common.cancel')}</Text>
      </Pressable>
    </View>
  );
}

/**
 * The button that opens the pad. Sits beside SOS, and is never mistaken for it.
 *
 * ponytail: the spec also asks for a headset's media button to drop a pin
 * without touching the phone at all. Neither Expo nor React Native delivers
 * remote media-key events, so that needs a native module (MPRemoteCommandCenter
 * on iOS, a MediaSession callback on Android) — deliberately not built here.
 * The pad and the voice cover the same ground; the media key would only make
 * it faster.
 */
export function HazardButton({ onPress, disabled }: { onPress: () => void; disabled?: boolean }) {
  const { t } = useTranslation();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t('hazard.report')}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.reportButton,
        pressed && styles.reportButtonPressed,
        disabled && styles.dim,
      ]}
    >
      <Text style={styles.reportGlyph}>⚠</Text>
      <Text style={styles.reportLabel}>{t('hazard.short')}</Text>
    </Pressable>
  );
}

/**
 * "Is it still there?", asked once the rider has actually reached the pin.
 *
 * Two targets, the width of the screen between them, so a wrong answer needs
 * a wrong hand. It is also spoken, so a rider who never looks down still
 * knows what the buttons are for — and if they do not answer, it goes away by
 * itself rather than sitting over the map.
 */
export function HazardPrompt({
  hazard,
  onAnswer,
  onDismiss,
}: {
  hazard: HazardPin;
  onAnswer: (stillThere: boolean) => void;
  onDismiss: () => void;
}) {
  const { t } = useTranslation();
  return (
    <View style={styles.prompt}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('common.close')}
        onPress={onDismiss}
        style={styles.promptHeader}
      >
        <Text style={styles.promptGlyph}>{HAZARD_GLYPH[hazard.kind] ?? '⚠'}</Text>
        <Text style={styles.promptTitle} numberOfLines={1}>
          {t('hazard.stillThere', { hazard: hazardLabel(t, hazard.kind) })}
        </Text>
      </Pressable>
      <View style={styles.promptRow}>
        <Pressable
          accessibilityRole="button"
          onPress={() => onAnswer(true)}
          style={({ pressed }) => [styles.answer, styles.answerYes, pressed && styles.dim]}
        >
          <Text style={styles.answerLabel}>{t('hazard.yes')}</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          onPress={() => onAnswer(false)}
          style={({ pressed }) => [styles.answer, styles.answerNo, pressed && styles.dim]}
        >
          <Text style={styles.answerLabel}>{t('hazard.no')}</Text>
        </Pressable>
      </View>
    </View>
  );
}

/** The banner for the warning that was just spoken, for a rider who glanced down. */
export function HazardBanner({ hazard, distanceM }: { hazard: HazardPin; distanceM: number }) {
  const { t, i18n } = useTranslation();
  return (
    <View style={[styles.banner, { borderColor: hazardColor(hazard.kind) }]}>
      <Text style={styles.bannerGlyph}>{HAZARD_GLYPH[hazard.kind] ?? '⚠'}</Text>
      <Text style={styles.bannerText} numberOfLines={1}>
        {hazardLabel(t, hazard.kind)} · {spokenDistance(t, i18n.language, distanceM)}
      </Text>
    </View>
  );
}

/** How long the rider must hold to take the lock off. Long enough that a */
/** raindrop, a knee or a glove brushing past cannot do it by accident.    */
const UNLOCK_MS = 1200;
const TICK_MS = 40;

/**
 * The wet-screen lock.
 *
 * A capacitive screen in rain reports touches nobody made: the navigation
 * closes itself, the music skips, and on a bad day a ride ends. Blocking
 * every touch behind one deliberate held gesture is the only thing that
 * actually works, because water cannot hold still for a second.
 *
 * The map keeps drawing underneath and the voice keeps talking — the lock is
 * over the controls, not over the ride.
 */
export function GloveLock({ onUnlock }: { onUnlock: () => void }) {
  const { t } = useTranslation();
  const [progress, setProgress] = useState(0);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const fired = useRef(false);

  const stop = () => {
    if (timer.current) {
      clearInterval(timer.current);
      timer.current = null;
    }
    setProgress(0);
  };

  useEffect(() => stop, []);

  const start = () => {
    if (timer.current) {
      return;
    }
    fired.current = false;
    const startedAt = Date.now();
    timer.current = setInterval(() => {
      const ratio = Math.min(1, (Date.now() - startedAt) / UNLOCK_MS);
      setProgress(ratio);
      if (ratio >= 1 && !fired.current) {
        fired.current = true;
        stop();
        onUnlock();
      }
    }, TICK_MS);
  };

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t('glove.unlock')}
      onPressIn={start}
      onPressOut={stop}
      style={styles.lock}
    >
      <View style={styles.lockPill}>
        <View style={[styles.lockFill, { width: `${progress * 100}%` }]} />
        <Text style={styles.lockLabel}>{t('glove.unlock')}</Text>
      </View>
      <Text style={styles.lockHint}>{t('glove.unlockHint')}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  padScrim: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(11,13,16,0.94)',
    paddingHorizontal: space.md,
    paddingVertical: space.lg,
    justifyContent: 'center',
    gap: space.md,
  },
  padTitle: {
    color: colors.muted,
    fontFamily: fonts.sansBold,
    fontSize: type.caption,
    letterSpacing: 2,
    textAlign: 'center',
  },
  pad: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: space.sm,
  },
  padButton: {
    width: '47%',
    minHeight: GLOVE_TARGET,
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.xs,
    paddingHorizontal: space.sm,
    paddingVertical: space.sm,
    borderRadius: radius.md,
    borderWidth: 2,
    backgroundColor: colors.surface,
  },
  padButtonPressed: {
    backgroundColor: colors.surfaceRaised,
  },
  padGlyph: {
    fontSize: 28,
  },
  padLabel: {
    color: colors.text,
    fontFamily: fonts.sansMedium,
    fontSize: type.caption,
    textAlign: 'center',
  },
  padClose: {
    minHeight: hitTarget,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
  },
  padCloseLabel: {
    color: colors.muted,
    fontFamily: fonts.sansMedium,
    fontSize: 16,
  },
  reportButton: {
    width: 96,
    minHeight: 64,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.accent,
  },
  reportButtonPressed: {
    backgroundColor: colors.surfaceRaised,
  },
  reportGlyph: {
    color: colors.accent,
    fontSize: 20,
  },
  reportLabel: {
    color: colors.accent,
    fontFamily: fonts.sansBold,
    fontSize: 13,
  },
  dim: {
    opacity: 0.55,
  },
  prompt: {
    gap: space.sm,
    padding: space.sm,
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.accent,
  },
  promptHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingHorizontal: space.xs,
  },
  promptGlyph: {
    fontSize: 22,
  },
  promptTitle: {
    flex: 1,
    color: colors.text,
    fontFamily: fonts.sansBold,
    fontSize: 16,
  },
  promptRow: {
    flexDirection: 'row',
    gap: space.sm,
  },
  answer: {
    flex: 1,
    minHeight: GLOVE_TARGET,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.md,
  },
  answerYes: {
    backgroundColor: colors.accent,
  },
  answerNo: {
    backgroundColor: colors.surfaceRaised,
    borderWidth: 1,
    borderColor: colors.border,
  },
  answerLabel: {
    color: colors.text,
    fontFamily: fonts.sansBold,
    fontSize: 20,
  },
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingHorizontal: space.sm,
    paddingVertical: space.xs,
    borderRadius: radius.md,
    borderWidth: 2,
    backgroundColor: colors.surface,
  },
  bannerGlyph: {
    fontSize: 20,
  },
  bannerText: {
    flex: 1,
    color: colors.text,
    fontFamily: fonts.sansBold,
    fontSize: 16,
  },
  lock: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'flex-end',
    paddingBottom: space.xxl,
    gap: space.sm,
    backgroundColor: 'rgba(11,13,16,0.35)',
  },
  lockPill: {
    width: '80%',
    minHeight: GLOVE_TARGET,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
    borderWidth: 2,
    borderColor: colors.accent,
  },
  lockFill: {
    ...StyleSheet.absoluteFillObject,
    right: undefined,
    backgroundColor: colors.accentPressed,
  },
  lockLabel: {
    color: colors.text,
    fontFamily: fonts.sansBold,
    fontSize: 18,
  },
  lockHint: {
    color: colors.muted,
    fontFamily: fonts.mono,
    fontSize: type.caption,
  },
});
