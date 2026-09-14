import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { colors, radius, space, type } from '@/theme/tokens';

/** Hold time before an alert fires: long enough to survive a knee or a glove. */
const HOLD_MS = 1000;
const TICK_MS = 50;

type SosButtonProps = {
  onTrigger: () => void;
  disabled?: boolean;
};

/**
 * A rider in gloves cannot hit a confirm dialog, and a bump in a tank bag must
 * not alert twenty people. Holding for a second is the whole confirmation.
 */
export function SosButton({ onTrigger, disabled = false }: SosButtonProps) {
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
    if (disabled || timer.current) {
      return;
    }
    fired.current = false;
    const startedAt = Date.now();
    timer.current = setInterval(() => {
      const ratio = Math.min(1, (Date.now() - startedAt) / HOLD_MS);
      setProgress(ratio);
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
      style={[styles.button, disabled && styles.disabled]}
    >
      <View style={[styles.fill, { width: `${progress * 100}%` }]} />
      <Text style={styles.label}>{progress > 0 ? t('ride.sos.holding') : t('ride.sos.label')}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    height: 72,
    borderRadius: radius.lg,
    backgroundColor: colors.danger,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    paddingHorizontal: space.lg,
  },
  disabled: {
    backgroundColor: colors.disabled,
  },
  fill: {
    ...StyleSheet.absoluteFillObject,
    right: undefined,
    backgroundColor: colors.text,
    opacity: 0.25,
  },
  label: {
    color: colors.text,
    fontSize: type.title,
    fontWeight: '800',
    letterSpacing: 2,
  },
});
