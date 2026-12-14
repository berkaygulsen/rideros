import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text } from 'react-native';
import { useTranslation } from 'react-i18next';

import { colors, fonts, radius, space } from '@/theme/tokens';

/** Hold time before an alert fires: long enough to survive a knee or a glove. */
export const HOLD_MS = 1000;
const TICK_MS = 40;

type SosButtonProps = {
  onTrigger: () => void;
  /** 0 while idle, rising to 1 over the hold. Drives the full-screen ring. */
  onProgress?: (progress: number) => void;
  disabled?: boolean;
};

/**
 * A rider in gloves cannot hit a confirm dialog, and a bump in a tank bag must
 * not alert twenty people. Holding for a second is the whole confirmation.
 */
export function SosButton({ onTrigger, onProgress, disabled = false }: SosButtonProps) {
  const { t } = useTranslation();
  const [held, setHeld] = useState(false);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const fired = useRef(false);
  const report = useRef(onProgress);
  useEffect(() => {
    report.current = onProgress;
  }, [onProgress]);

  const stop = () => {
    if (timer.current) {
      clearInterval(timer.current);
      timer.current = null;
    }
    setHeld(false);
    report.current?.(0);
  };

  useEffect(() => stop, []);

  const start = () => {
    if (disabled || timer.current) {
      return;
    }
    fired.current = false;
    setHeld(true);
    const startedAt = Date.now();
    timer.current = setInterval(() => {
      const ratio = Math.min(1, (Date.now() - startedAt) / HOLD_MS);
      report.current?.(ratio);
      if (ratio >= 1 && !fired.current) {
        fired.current = true;
        stop();
        onTrigger();
      }
    }, TICK_MS);
  };

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t('ride.sos.hold')}
      disabled={disabled}
      onPressIn={start}
      onPressOut={stop}
      style={[styles.button, held && styles.held, disabled && styles.disabled]}
    >
      <Text style={styles.label}>{t('ride.sos.label')}</Text>
      <Text style={styles.hint}>{t('ride.sos.holdHint')}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    width: 96,
    minHeight: 64,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
    paddingHorizontal: space.sm,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.danger,
  },
  held: {
    backgroundColor: colors.danger,
  },
  disabled: {
    opacity: 0.5,
  },
  label: {
    color: colors.danger,
    fontFamily: fonts.sansBold,
    fontSize: 16,
  },
  hint: {
    color: colors.muted,
    fontFamily: fonts.mono,
    fontSize: 9,
  },
});
