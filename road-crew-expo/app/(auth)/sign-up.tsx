import { router } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { Button } from '@/components/ui/Button';
import { Screen } from '@/components/ui/Screen';
import { ScreenHeader } from '@/components/ui/ScreenHeader';
import { TextField } from '@/components/ui/TextField';
import { authErrorKey } from '@/lib/auth-errors';
import { CODE_LENGTH } from '@/lib/join';
import { useAuthStore } from '@/store/auth';
import { colors, fonts, space, type } from '@/theme/tokens';

export default function SignUpScreen() {
  const { t } = useTranslation();
  const signUp = useAuthStore((state) => state.signUp);
  const verifySignUpCode = useAuthStore((state) => state.verifySignUpCode);
  const resendSignUpCode = useAuthStore((state) => state.resendSignUpCode);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [needsEmailConfirm, setNeedsEmailConfirm] = useState(false);
  const [code, setCode] = useState('');
  const [resent, setResent] = useState(false);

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

  const onVerify = async () => {
    setErrorKey(null);
    setLoading(true);
    try {
      await verifySignUpCode(email, code);
      router.replace('/');
    } catch (error) {
      setErrorKey(authErrorKey(error));
    } finally {
      setLoading(false);
    }
  };

  const onResend = async () => {
    setErrorKey(null);
    setResent(false);
    try {
      await resendSignUpCode(email);
      setResent(true);
    } catch (error) {
      setErrorKey(authErrorKey(error));
    }
  };

  if (needsEmailConfirm) {
    return (
      <Screen scroll>
        <ScreenHeader
          title={t('signUp.codeTitle')}
          subtitle={t('signUp.codeBody', { email: email.trim() })}
        />
        <View style={styles.form}>
          <TextField
            label={t('signUp.codeLabel')}
            value={code}
            onChangeText={(value) => setCode(value.replace(/\D/g, '').slice(0, CODE_LENGTH))}
            placeholder="123456"
            keyboardType="number-pad"
            textContentType="oneTimeCode"
            style={styles.code}
          />
          {errorKey ? <Text style={styles.error}>{t(errorKey)}</Text> : null}
          {resent ? <Text style={styles.note}>{t('signUp.resent')}</Text> : null}
          <Button
            label={t('signUp.codeSubmit')}
            onPress={() => void onVerify()}
            loading={loading}
            disabled={code.length < CODE_LENGTH}
          />
          <Button label={t('signUp.resend')} variant="ghost" onPress={() => void onResend()} />
          <Button
            label={t('signUp.goToSignIn')}
            variant="ghost"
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
  form: {
    gap: space.md,
  },
  // Six digits read back to the rider one at a time, so they are spaced and
  // fixed-width rather than set in the interface face.
  code: {
    fontFamily: fonts.monoMedium,
    fontSize: type.title,
    letterSpacing: 8,
    textAlign: 'center',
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
