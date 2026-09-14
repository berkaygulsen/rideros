import { router } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { Button } from '@/components/ui/Button';
import { Screen } from '@/components/ui/Screen';
import { TextField } from '@/components/ui/TextField';
import { authErrorKey } from '@/lib/auth-errors';
import { useAuthStore } from '@/store/auth';
import { colors, space, type } from '@/theme/tokens';

export default function SignInScreen() {
  const { t } = useTranslation();
  const signIn = useAuthStore((state) => state.signIn);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const onContinue = async () => {
    setErrorKey(null);
    setLoading(true);
    try {
      await signIn(email, password);
      router.replace('/');
    } catch (error) {
      setErrorKey(authErrorKey(error));
    } finally {
      setLoading(false);
    }
  };

  return (
    <Screen scroll>
      <Text style={styles.title}>{t('signIn.title')}</Text>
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
          textContentType="password"
        />
        {errorKey ? <Text style={styles.error}>{t(errorKey)}</Text> : null}
        <Button
          label={t('signIn.submit')}
          onPress={() => void onContinue()}
          loading={loading}
          disabled={!email.trim() || !password}
        />
        <Button
          label={t('signIn.forgotPassword')}
          variant="ghost"
          onPress={() => router.push('/(auth)/forgot-password')}
        />
        <Text style={styles.note}>{t('signIn.socialLater')}</Text>
        <Button
          label={t('signIn.noAccount')}
          variant="ghost"
          onPress={() => router.replace('/(auth)/sign-up')}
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
  form: {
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
