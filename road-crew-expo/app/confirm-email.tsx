import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { Button } from '@/components/ui/Button';
import { Screen } from '@/components/ui/Screen';
import { useAuthLink } from '@/lib/auth-link';
import { useAuthStore } from '@/store/auth';
import { colors, space, type } from '@/theme/tokens';

/**
 * Where the confirmation mail lands: `rideros://confirm-email#access_token=…`.
 *
 * The link carries a real session, so the rider who taps it is signed in and
 * sent straight into the app rather than back to a sign-in form for the
 * password they typed two minutes ago. A link that carries nothing usable —
 * opened twice, or expired — still confirmed the address on Supabase's side,
 * so the honest thing to offer is the sign-in screen, not an error.
 */

/** How long to wait for a link to produce a session before giving up on it. */
const CONFIRM_TIMEOUT_MS = 8000;

export default function ConfirmEmailScreen() {
  const { t } = useTranslation();
  const link = useAuthLink();
  const session = useAuthStore((state) => state.session);
  const openSessionFromLink = useAuthStore((state) => state.openSessionFromLink);
  const exchangeLinkCode = useAuthStore((state) => state.exchangeLinkCode);

  const [failed, setFailed] = useState(false);
  const [timedOut, setTimedOut] = useState(false);

  useEffect(() => {
    if (!link || 'error' in link) {
      return;
    }
    let cancelled = false;
    const opened =
      'code' in link
        ? exchangeLinkCode(link.code)
        : openSessionFromLink(link.accessToken, link.refreshToken);
    void opened.catch(() => !cancelled && setFailed(true));
    return () => {
      cancelled = true;
    };
  }, [link, openSessionFromLink, exchangeLinkCode]);

  // The session arrives through the auth listener rather than the promise
  // above, so the screen waits for it and then gets out of the way.
  useEffect(() => {
    if (session) {
      router.replace('/');
    }
  }, [session]);

  useEffect(() => {
    if (session) {
      return;
    }
    const timer = setTimeout(() => setTimedOut(true), CONFIRM_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [session]);

  const stuck = failed || timedOut || (link != null && 'error' in link);

  if (stuck) {
    return (
      <Screen scroll>
        <Text style={styles.title}>{t('confirmEmail.doneTitle')}</Text>
        <View style={styles.form}>
          <Text style={styles.body}>{t('confirmEmail.doneBody')}</Text>
          <Button
            label={t('confirmEmail.goToSignIn')}
            onPress={() => router.replace('/(auth)/sign-in')}
          />
        </View>
      </Screen>
    );
  }

  return (
    <Screen>
      <View style={styles.waiting}>
        <ActivityIndicator color={colors.accent} />
        <Text style={styles.body}>{t('confirmEmail.working')}</Text>
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  title: {
    color: colors.text,
    fontSize: type.display,
    fontWeight: '800',
  },
  body: {
    color: colors.muted,
    fontSize: type.body,
  },
  form: {
    gap: space.lg,
    marginTop: space.lg,
  },
  waiting: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.md,
  },
});
