import * as Linking from 'expo-linking';
import { router } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { Button } from '@/components/ui/Button';
import { Screen } from '@/components/ui/Screen';
import { TextField } from '@/components/ui/TextField';
import { authErrorKey } from '@/lib/auth-errors';
import { useAuthStore } from '@/store/auth';
import { colors, space, type } from '@/theme/tokens';

/**
 * Where the recovery mail lands: `rideros://reset-password#access_token=…`.
 *
 * It sits outside the (auth) group on purpose. The link carries a real session,
 * and that group sends anyone holding one straight to the app — which would
 * skip the very screen the rider came here to use.
 */

type Recovery = { accessToken: string; refreshToken: string } | { error: string } | null;

/**
 * Supabase returns the session in the fragment, which expo-router does not
 * expose as a param, and React Native's URLSearchParams is not dependable
 * enough to lean on for something that only runs once.
 */
function parseRecovery(url: string | null): Recovery {
  if (!url) {
    return null;
  }
  const marker = url.search(/[#?]/);
  if (marker === -1) {
    return null;
  }
  const params: Record<string, string> = {};
  for (const pair of url.slice(marker + 1).split(/[&#?]/)) {
    const eq = pair.indexOf('=');
    if (eq === -1) {
      continue;
    }
    params[decodeURIComponent(pair.slice(0, eq))] = decodeURIComponent(pair.slice(eq + 1));
  }
  if (params.error || params.error_description || params.error_code) {
    return { error: params.error_description || params.error_code || params.error };
  }
  if (params.access_token && params.refresh_token) {
    return { accessToken: params.access_token, refreshToken: params.refresh_token };
  }
  return null;
}

export default function ResetPasswordScreen() {
  const { t } = useTranslation();
  const url = Linking.useURL();
  const session = useAuthStore((state) => state.session);
  const startPasswordRecovery = useAuthStore((state) => state.startPasswordRecovery);
  const setPassword = useAuthStore((state) => state.setPassword);

  const [recoveryState, setRecoveryState] = useState<'pending' | 'open' | 'failed'>('pending');
  const [password, setPasswordValue] = useState('');
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const recovery = useMemo(() => parseRecovery(url), [url]);

  useEffect(() => {
    if (!recovery || 'error' in recovery) {
      return;
    }
    let cancelled = false;
    void startPasswordRecovery(recovery.accessToken, recovery.refreshToken)
      .then(() => !cancelled && setRecoveryState('open'))
      .catch(() => !cancelled && setRecoveryState('failed'));
    return () => {
      cancelled = true;
    };
  }, [recovery, startPasswordRecovery]);

  const expired = (recovery != null && 'error' in recovery) || recoveryState === 'failed';
  // No token in the link means the rider opened this screen themselves, which
  // is only useful when they are already signed in.
  const ready = recoveryState === 'open' || (recovery == null && Boolean(session));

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
