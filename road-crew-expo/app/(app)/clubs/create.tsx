import { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { Button } from '@/components/ui/Button';
import { Screen } from '@/components/ui/Screen';
import { Overline, ScreenHeader } from '@/components/ui/ScreenHeader';
import { TextField } from '@/components/ui/TextField';
import { createClub, type RideVisibility } from '@/lib/api';
import { rideErrorKey } from '@/lib/ride-errors';
import { requireToken } from '@/lib/session';
import { colors, fonts, hitTarget, radius, space, type } from '@/theme/tokens';

export default function CreateClubScreen() {
  const { t } = useTranslation();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [visibility, setVisibility] = useState<RideVisibility>('private');
  const [busy, setBusy] = useState(false);
  const [errorKey, setErrorKey] = useState<string | null>(null);

  const onCreate = () => {
    setBusy(true);
    setErrorKey(null);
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
      <ScreenHeader title={t('club.create.title')} subtitle={t('club.create.body')} />

      <View style={styles.form}>
        <TextField
          label={t('club.create.name')}
          value={name}
          onChangeText={setName}
          placeholder={t('club.create.namePlaceholder')}
          autoCapitalize="words"
        />

        <View style={styles.field}>
          <Overline>{t('club.create.description')}</Overline>
          <TextInput
            value={description}
            onChangeText={setDescription}
            placeholder={t('club.create.descriptionPlaceholder')}
            placeholderTextColor={colors.muted}
            multiline
            numberOfLines={3}
            style={styles.textarea}
          />
        </View>

        <View style={styles.field}>
          <Overline>{t('club.create.visibility')}</Overline>
          <Option
            name={t('club.create.private')}
            meta={t('club.create.privateHint')}
            selected={visibility === 'private'}
            onPress={() => setVisibility('private')}
          />
          <Option
            name={t('club.create.public')}
            meta={t('club.create.publicHint')}
            selected={visibility === 'public'}
            onPress={() => setVisibility('public')}
          />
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

function Option({
  name,
  meta,
  selected,
  onPress,
}: {
  name: string;
  meta: string;
  selected: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ selected }}
      onPress={onPress}
      style={[styles.option, selected && styles.optionSelected]}
    >
      <View style={[styles.dot, selected && styles.dotSelected]}>
        {selected ? <View style={styles.dotFill} /> : null}
      </View>
      <View style={styles.optionText}>
        <Text style={styles.optionName}>{name}</Text>
        <Text style={styles.optionMeta}>{meta}</Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  form: {
    gap: space.md,
  },
  field: {
    gap: space.sm,
  },
  textarea: {
    minHeight: 96,
    padding: space.md,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    color: colors.text,
    fontFamily: fonts.sans,
    fontSize: 16,
    lineHeight: 22,
    textAlignVertical: 'top',
  },
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    minHeight: hitTarget,
    paddingVertical: space.sm,
    paddingHorizontal: space.md,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  optionSelected: {
    borderColor: colors.accent,
  },
  dot: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dotSelected: {
    borderColor: colors.accent,
  },
  dotFill: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: colors.accent,
  },
  optionText: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  optionName: {
    color: colors.text,
    fontFamily: fonts.sansMedium,
    fontSize: 15,
  },
  optionMeta: {
    color: colors.muted,
    fontFamily: fonts.sans,
    fontSize: 12,
  },
  hint: {
    color: colors.muted,
    fontFamily: fonts.sans,
    fontSize: type.caption,
    lineHeight: 20,
  },
  error: {
    color: colors.danger,
    fontFamily: fonts.sans,
    fontSize: type.caption,
  },
});
