import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { Button } from '@/components/ui/Button';
import { Screen } from '@/components/ui/Screen';
import { TextField } from '@/components/ui/TextField';
import { authErrorKey } from '@/lib/auth-errors';
import { useAuthLink } from '@/lib/auth-link';
import { useAuthStore } from '@/store/auth';
import { colors, space, type } from '@/theme/tokens';

/**
 * Where the recovery mail lands: `rideros://reset-password#access_token=…`.
 *
 * It sits outside the (auth) group on purpose. The link carries a real session,
 * and that group sends anyone holding one straight to the app — which would
 * skip the very screen the rider came here to use.
 */

/** How long to wait for a link to produce a session before calling it broken. */
const RECOVERY_TIMEOUT_MS = 8000;

export default function ResetPasswordScreen() {
  const { t } = useTranslation();
  const recovery = useAuthLink();
  const session = useAuthStore((state) => state.session);
  const openSessionFromLink = useAuthStore((state) => state.openSessionFromLink);
  const exchangeLinkCode = useAuthStore((state) => state.exchangeLinkCode);
  const setPassword = useAuthStore((state) => state.setPassword);

  const [recoveryState, setRecoveryState] = useState<'pending' | 'open' | 'failed'>('pending');
  const [password, setPasswordValue] = useState('');
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!recovery || 'error' in recovery) {
      return;
    }
    let cancelled = false;
    const opened =
      'code' in recovery
        ? exchangeLinkCode(recovery.code)
        : openSessionFromLink(recovery.accessToken, recovery.refreshToken);
    void opened
      .then(() => !cancelled && setRecoveryState('open'))
      .catch(() => !cancelled && setRecoveryState('failed'));
    return () => {
      cancelled = true;
    };
  }, [recovery, openSessionFromLink, exchangeLinkCode]);

  // A spinner that never resolves is worse than an error: it leaves the rider
  // with nothing to tap. If nothing usable turns up, say the link is broken and
  // offer a new one.
  const [timedOut, setTimedOut] = useState(false);
  useEffect(() => {
    if (recoveryState === 'open') {
      return;
    }
    const timer = setTimeout(() => setTimedOut(true), RECOVERY_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [recoveryState]);

  // No token in the link means the rider opened this screen themselves, which
  // is only useful when they are already signed in.
  const ready = recoveryState === 'open' || (recovery == null && Boolean(session));
  const expired =
    (recovery != null && 'error' in recovery) || recoveryState === 'failed' || (timedOut && !ready);

  const onSave = async () => {
    setErrorKey(null);
    setLoading(true);
    try {
      await setPassword(password);
      router.replace('/');
    } catch (error) {
      setErrorKey(authErrorKey(error));
    } finally {
      setLoading(false);
    }
  };

  if (expired) {
    return (
      <Screen scroll>
        <Text style={styles.title}>{t('resetPassword.expiredTitle')}</Text>
        <View style={styles.form}>
          <Text style={styles.body}>{t('resetPassword.expiredBody')}</Text>
          <Button
            label={t('resetPassword.requestAgain')}
            onPress={() => router.replace('/(auth)/forgot-password')}
          />
        </View>
      </Screen>
    );
  }

  if (!ready) {
    return (
      <View style={styles.boot}>
        <ActivityIndicator color={colors.accent} />
      </View>
    );
  }

  return (
    <Screen scroll>
      <Text style={styles.title}>{t('resetPassword.title')}</Text>
      <View style={styles.form}>
        <Text style={styles.body}>{t('resetPassword.body')}</Text>
        <TextField
          label={t('resetPassword.newPassword')}
          value={password}
          onChangeText={setPasswordValue}
          placeholder={t('auth.passwordPlaceholder')}
          secureTextEntry
          autoComplete="password"
          textContentType="newPassword"
        />
        {errorKey ? <Text style={styles.error}>{t(errorKey)}</Text> : null}
        <Button
          label={t('resetPassword.submit')}
          onPress={() => void onSave()}
          loading={loading}
          disabled={password.length < 6}
        />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  boot: {
    flex: 1,
    backgroundColor: colors.bg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    color: colors.text,
    fontSize: type.title,
    fontWeight: '800',
    marginBottom: space.lg,
    marginTop: space.md,
  },
  form: {
    gap: space.md,
  },
  body: {
    color: colors.muted,
    fontSize: type.body,
    lineHeight: 24,
  },
  error: {
    color: colors.danger,
    fontSize: type.caption,
    textAlign: 'center',
  },
});
