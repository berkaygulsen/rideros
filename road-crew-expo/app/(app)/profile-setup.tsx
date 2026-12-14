import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { Button } from '@/components/ui/Button';
import { Screen } from '@/components/ui/Screen';
import { ScreenHeader } from '@/components/ui/ScreenHeader';
import { TextField } from '@/components/ui/TextField';
import { ApiError } from '@/lib/api';
import { useAuthStore } from '@/store/auth';
import { colors, hitTarget, radius, space, type } from '@/theme/tokens';

const USERNAME_RE = /^[a-zA-Z0-9_]{3,30}$/;

export default function ProfileSetupScreen() {
  const { t, i18n } = useTranslation();
  const saveProfile = useAuthStore((state) => state.saveProfile);
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [locale, setLocale] = useState(i18n.language.startsWith('tr') ? 'tr' : 'en');
  const [unitSystem, setUnitSystem] = useState<'metric' | 'imperial'>('metric');
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const trimmedUsername = username.trim();
  const usernameValid = USERNAME_RE.test(trimmedUsername);

  const onSave = async () => {
    if (!usernameValid) {
      setErrorKey('profile.usernameInvalid');
      return;
    }
    setErrorKey(null);
    setLoading(true);
    try {
      const name = displayName.trim() || trimmedUsername;
      await saveProfile({
        username: trimmedUsername,
        display_name: name,
        locale,
        unit_system: unitSystem,
      });
      router.replace('/');
    } catch (error) {
      if (
        error instanceof ApiError &&
        (error.reason === 'username_taken' || (!error.reason && error.code === 'conflict'))
      ) {
        setErrorKey('profile.usernameTaken');
      } else if (error instanceof ApiError && error.code === 'invalid') {
        setErrorKey('profile.usernameInvalid');
      } else {
        setErrorKey('profile.genericError');
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <Screen scroll>
      <ScreenHeader
        overline={t('profile.step')}
        title={t('profile.title')}
        subtitle={t('profile.body')}
        onBack={null}
      />
      <View style={styles.form}>
        <TextField
          label={t('profile.username')}
          value={username}
          onChangeText={setUsername}
          placeholder={t('profile.usernamePlaceholder')}
          autoComplete="off"
        />
        <TextField
          label={t('profile.displayName')}
          value={displayName}
          onChangeText={setDisplayName}
          placeholder={t('profile.displayNamePlaceholder')}
          autoCapitalize="words"
          autoComplete="off"
        />
        <View style={styles.field}>
          <Text style={styles.label}>{t('profile.locale')}</Text>
          <View style={styles.choices}>
            <Choice
              label={t('profile.localeTr')}
              selected={locale === 'tr'}
              onPress={() => {
                setLocale('tr');
                void i18n.changeLanguage('tr');
              }}
            />
            <Choice
              label={t('profile.localeEn')}
              selected={locale === 'en'}
              onPress={() => {
                setLocale('en');
                void i18n.changeLanguage('en');
              }}
            />
          </View>
        </View>
        <View style={styles.field}>
          <Text style={styles.label}>{t('profile.unit')}</Text>
          <View style={styles.choices}>
            <Choice
              label={t('profile.metric')}
              selected={unitSystem === 'metric'}
              onPress={() => setUnitSystem('metric')}
            />
            <Choice
              label={t('profile.imperial')}
              selected={unitSystem === 'imperial'}
              onPress={() => setUnitSystem('imperial')}
            />
          </View>
        </View>
        {errorKey ? <Text style={styles.error}>{t(errorKey)}</Text> : null}
        <Button
          label={t('profile.submit')}
          onPress={() => void onSave()}
          loading={loading}
          disabled={!trimmedUsername}
        />
      </View>
    </Screen>
  );
}

function Choice({
  label,
  selected,
  onPress,
}: {
  label: string;
  selected: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      onPress={onPress}
      style={[styles.choice, selected && styles.choiceSelected]}
    >
      <Text style={[styles.choiceLabel, selected && styles.choiceLabelSelected]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  title: {
    color: colors.text,
    fontSize: type.title,
    fontWeight: '800',
    marginTop: space.md,
  },
  body: {
    color: colors.muted,
    fontSize: type.body,
    lineHeight: 26,
    marginTop: space.sm,
    marginBottom: space.lg,
  },
  form: {
    gap: space.md,
  },
  field: {
    gap: space.sm,
  },
  label: {
    color: colors.text,
    fontSize: type.body,
    fontWeight: '600',
  },
  choices: {
    flexDirection: 'row',
    gap: space.sm,
  },
  choice: {
    flex: 1,
    minHeight: hitTarget,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: space.md,
  },
  choiceSelected: {
    borderColor: colors.accent,
    backgroundColor: colors.surfaceRaised,
  },
  choiceLabel: {
    color: colors.muted,
    fontSize: type.body,
    fontWeight: '700',
  },
  choiceLabelSelected: {
    color: colors.text,
  },
  error: {
    color: colors.danger,
    fontSize: type.caption,
    textAlign: 'center',
  },
});
