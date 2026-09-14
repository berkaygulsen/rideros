import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { Button } from '@/components/ui/Button';
import { Screen } from '@/components/ui/Screen';
import { TextField } from '@/components/ui/TextField';
import { createClub, type RideVisibility } from '@/lib/api';
import { rideErrorKey } from '@/lib/ride-errors';
import { requireToken } from '@/lib/session';
import { colors, hitTarget, radius, space, type } from '@/theme/tokens';

export default function CreateClubScreen() {
  const { t } = useTranslation();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [visibility, setVisibility] = useState<RideVisibility>('private');
  const [busy, setBusy] = useState(false);
  const [errorKey, setErrorKey] = useState<string | null>(null);

  const onCreate = () => {
    setErrorKey(null);
    setBusy(true);
    void (async () => {
      try {
        const club = await createClub(await requireToken(), {
          name: name.trim(),
          description: description.trim(),
          visibility,
        });
        router.replace(`/(app)/clubs/${club.id}`);
      } catch (error) {
        setErrorKey(rideErrorKey(error));
      } finally {
        setBusy(false);
      }
    })();
  };

  return (
    <Screen scroll>
      <Button label={t('common.back')} variant="ghost" onPress={() => router.back()} />
      <Text style={styles.title}>{t('club.create.title')}</Text>
      <Text style={styles.body}>{t('club.create.body')}</Text>

      <View style={styles.form}>
        <TextField
          label={t('club.create.name')}
          value={name}
          onChangeText={setName}
          placeholder={t('club.create.namePlaceholder')}
          autoCapitalize="words"
        />
        <TextField
          label={t('club.create.description')}
          value={description}
          onChangeText={setDescription}
          placeholder={t('club.create.descriptionPlaceholder')}
          autoCapitalize="sentences"
        />

        <View style={styles.field}>
          <Text style={styles.label}>{t('club.create.visibility')}</Text>
          <View style={styles.choices}>
            <Choice
              label={t('createRide.private')}
              hint={t('club.create.privateHint')}
              selected={visibility === 'private'}
              onPress={() => setVisibility('private')}
            />
            <Choice
              label={t('createRide.public')}
              hint={t('club.create.publicHint')}
              selected={visibility === 'public'}
              onPress={() => setVisibility('public')}
            />
          </View>
        </View>

        {errorKey ? <Text style={styles.error}>{t(errorKey)}</Text> : null}

        <Button
          label={t('club.create.submit')}
          onPress={onCreate}
          loading={busy}
          disabled={name.trim().length === 0}
        />
        <Text style={styles.hint}>{t('club.create.channelsHint')}</Text>
      </View>
    </Screen>
  );
}

function Choice({
  label,
  hint,
  selected,
  onPress,
}: {
  label: string;
  hint: string;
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
      <Text style={styles.choiceHint}>{hint}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  title: {
    color: colors.text,
    fontSize: type.title,
    fontWeight: '800',
    marginTop: space.sm,
  },
  body: {
    color: colors.muted,
    fontSize: type.body,
    lineHeight: 26,
    marginTop: space.sm,
    marginBottom: space.lg,
  },
  form: {
    gap: space.lg,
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
    padding: space.md,
    gap: space.xs,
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
  choiceHint: {
    color: colors.muted,
    fontSize: type.caption,
  },
  hint: {
    color: colors.muted,
    fontSize: type.caption,
    textAlign: 'center',
  },
  error: {
    color: colors.danger,
    fontSize: type.caption,
  },
});
