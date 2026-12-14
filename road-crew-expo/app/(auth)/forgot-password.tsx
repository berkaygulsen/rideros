import { router } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { Button } from '@/components/ui/Button';
import { Screen } from '@/components/ui/Screen';
import { ScreenHeader } from '@/components/ui/ScreenHeader';
import { TextField } from '@/components/ui/TextField';
import { authErrorKey } from '@/lib/auth-errors';
import { OTP_LENGTH, useAuthStore } from '@/store/auth';
import { colors, fonts, space, type } from '@/theme/tokens';

/**
 * Recovery happens entirely in the app: the mail carries a code rather than a
 * link, so there is nothing for a mail scanner to open and spend before the
 * rider gets to it, and nothing that has to bounce out to a browser and back.
 */
export default function ForgotPasswordScreen() {
  const { t } = useTranslation();
  const requestPasswordReset = useAuthStore((state) => state.requestPasswordReset);
  const verifyRecoveryCode = useAuthStore((state) => state.verifyRecoveryCode);
  const setPassword = useAuthStore((state) => state.setPassword);

  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [code, setCode] = useState('');
  const [password, setPasswordValue] = useState('');
  const [resent, setResent] = useState(false);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const onSend = async () => {
    setErrorKey(null);
    setLoading(true);
    try {
      await requestPasswordReset(email);
      setSent(true);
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
      await requestPasswordReset(email);
      setResent(true);
    } catch (error) {
      setErrorKey(authErrorKey(error));
    }
  };

  const onSave = async () => {
    setErrorKey(null);
    setLoading(true);
    try {
      // The code opens a session; the session is what lets the password change.
      await verifyRecoveryCode(email, code);
      await setPassword(password);
      router.replace('/');
    } catch (error) {
      setErrorKey(authErrorKey(error));
    } finally {
      setLoading(false);
    }
  };

  if (sent) {
    return (
      <Screen scroll>
        <ScreenHeader
          title={t('forgotPassword.codeTitle')}
          subtitle={t('forgotPassword.codeBody', { email: email.trim() })}
        />
        <View style={styles.form}>
          <TextField
            label={t('forgotPassword.codeLabel')}
            value={code}
            onChangeText={(value) => setCode(value.replace(/\D/g, '').slice(0, OTP_LENGTH))}
            placeholder="123456"
            keyboardType="number-pad"
            textContentType="oneTimeCode"
            style={styles.code}
          />
          <TextField
            label={t('forgotPassword.newPassword')}
            value={password}
            onChangeText={setPasswordValue}
            placeholder={t('auth.passwordPlaceholder')}
            secureTextEntry
            autoComplete="password"
            textContentType="newPassword"
          />
          {errorKey ? <Text style={styles.error}>{t(errorKey)}</Text> : null}
          {resent ? <Text style={styles.note}>{t('forgotPassword.resent')}</Text> : null}
          <Button
            label={t('forgotPassword.save')}
            onPress={() => void onSave()}
            loading={loading}
            disabled={code.length < OTP_LENGTH || password.length < 6}
          />
          <Button
            label={t('forgotPassword.resend')}
            variant="ghost"
            onPress={() => void onResend()}
          />
          <Button
            label={t('forgotPassword.backToSignIn')}
            variant="ghost"
            onPress={() => router.replace('/(auth)/sign-in')}
          />
        </View>
      </Screen>
    );
  }

  return (
    <Screen scroll>
      <ScreenHeader title={t('forgotPassword.title')} subtitle={t('forgotPassword.body')} />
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
        {errorKey ? <Text style={styles.error}>{t(errorKey)}</Text> : null}
        <Button
          label={t('forgotPassword.submit')}
          onPress={() => void onSend()}
          loading={loading}
          disabled={!email.trim()}
        />
        <Button
          label={t('forgotPassword.backToSignIn')}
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
  // Six digits read back one at a time, so they are spaced and fixed-width
  // rather than set in the interface face.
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
