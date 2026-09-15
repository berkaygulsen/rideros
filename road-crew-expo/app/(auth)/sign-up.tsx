import { router } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { Button } from '@/components/ui/Button';
import { Screen } from '@/components/ui/Screen';
import { ScreenHeader } from '@/components/ui/ScreenHeader';
import { TextField } from '@/components/ui/TextField';
import { authErrorKey } from '@/lib/auth-errors';
import { useAuthStore } from '@/store/auth';
import { colors, space, type } from '@/theme/tokens';

export default function SignUpScreen() {
  const { t } = useTranslation();
  const signUp = useAuthStore((state) => state.signUp);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [needsEmailConfirm, setNeedsEmailConfirm] = useState(false);

  const onContinue = async () => {
    setErrorKey(null);
    setLoading(true);
    try {
      const result = await signUp(email, password);
      if (result.alreadyRegistered) {
        setErrorKey('auth.errors.emailTaken');
        return;
      }
      if (result.needsEmailConfirm) {
        setNeedsEmailConfirm(true);
        return;
      }
      router.replace('/');
    } catch (error) {
      setErrorKey(authErrorKey(error));
    } finally {
      setLoading(false);
    }
  };

  if (needsEmailConfirm) {
    return (
      <Screen>
        <View style={styles.confirm}>
          <Text style={styles.title}>{t('signUp.checkEmailTitle')}</Text>
          <Text style={styles.body}>{t('signUp.checkEmailBody')}</Text>
          <Button
            label={t('signUp.goToSignIn')}
            onPress={() => router.replace('/(auth)/sign-in')}
          />
        </View>
      </Screen>
    );
  }

  return (
    <Screen scroll>
      <ScreenHeader title={t('signUp.title')} subtitle={t('signUp.subtitle')} />
      <View style={styles.form}>
        <TextField
          label={t('auth.email')}
          value={email}
          onChangeText={setEmail}
          placeholder={t('auth.emailPlaceholder')}
          keyboardType="email-address"
          autoComplete="email"
          textContentType="emailAddress"
        />
        <TextField
          label={t('auth.password')}
          value={password}
          onChangeText={setPassword}
          placeholder={t('auth.passwordPlaceholder')}
          secureTextEntry
          autoComplete="password"
          textContentType="newPassword"
        />
        {errorKey ? <Text style={styles.error}>{t(errorKey)}</Text> : null}
        <Button
          label={t('signUp.submit')}
          onPress={() => void onContinue()}
          loading={loading}
          disabled={!email.trim() || password.length < 6}
        />
        <Button
          label={t('signUp.haveAccount')}
          variant="ghost"
          onPress={() => router.replace('/(auth)/sign-in')}
        />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  title: {
    color: colors.text,
    fontSize: type.title,
    fontWeight: '800',
    marginBottom: space.lg,
    marginTop: space.md,
  },
  body: {
    color: colors.muted,
    fontSize: type.body,
    lineHeight: 26,
  },
  form: {
    gap: space.md,
  },
  confirm: {
    flex: 1,
    justifyContent: 'center',
    gap: space.md,
  },
  note: {
    color: colors.muted,
    fontSize: type.caption,
    textAlign: 'center',
  },
  error: {
    color: colors.danger,
    fontSize: type.caption,
    textAlign: 'center',
  },
});
