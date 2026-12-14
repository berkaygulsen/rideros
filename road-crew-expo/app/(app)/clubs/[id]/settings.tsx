import { useCallback, useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { Button } from '@/components/ui/Button';
import { Screen } from '@/components/ui/Screen';
import { Overline, ScreenHeader } from '@/components/ui/ScreenHeader';
import { TextField } from '@/components/ui/TextField';
import {
  createChannel,
  deleteChannel,
  deleteClub,
  getClub,
  getClubInvite,
  rotateClubInvite,
  updateChannel,
  updateClub,
  type ClubChannel,
  type ClubDetail,
  type RideInvite,
  type PostPolicy,
  type RideVisibility,
} from '@/lib/api';
import { rideErrorKey } from '@/lib/ride-errors';
import { requireToken } from '@/lib/session';
import { colors, fonts, hitTarget, radius, space, type } from '@/theme/tokens';

export default function ClubSettingsScreen() {
  const { t } = useTranslation();
  const { id } = useLocalSearchParams<{ id: string }>();
  const [club, setClub] = useState<ClubDetail | null>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [visibility, setVisibility] = useState<RideVisibility>('private');
  const [newChannel, setNewChannel] = useState('');
  const [invite, setInvite] = useState<RideInvite | null>(null);
  const [busy, setBusy] = useState(false);
  const [errorKey, setErrorKey] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const detail = await getClub(await requireToken(), id);
      setClub(detail);
      setName(detail.name);
      setDescription(detail.description);
      setVisibility(detail.visibility);
      setErrorKey(null);
      // The code is a nicety on this screen; losing it is not an error banner.
      setInvite(await getClubInvite(await requireToken(), id).catch(() => null));
    } catch (error) {
      setErrorKey(rideErrorKey(error));
    }
  }, [id]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  const run = (action: () => Promise<unknown>) => {
    setBusy(true);
    setErrorKey(null);
    void (async () => {
      try {
        await action();
        await load();
      } catch (error) {
        setErrorKey(rideErrorKey(error));
      } finally {
        setBusy(false);
      }
    })();
  };

  const manageChannel = (channel: ClubChannel) => {
    const nextPolicy: PostPolicy = channel.post_policy === 'everyone' ? 'moderators' : 'everyone';
    Alert.alert(`#${channel.name}`, t(`club.channel.${channel.post_policy}`), [
      {
        text: t(`club.channel.switchTo.${nextPolicy}`),
        onPress: () =>
          run(async () =>
            updateChannel(await requireToken(), channel.id, { post_policy: nextPolicy }),
          ),
      },
      {
        text: t('club.channel.delete'),
        style: 'destructive',
        onPress: () => run(async () => deleteChannel(await requireToken(), channel.id)),
      },
      { text: t('common.cancel'), style: 'cancel' },
    ]);
  };

  const onDeleteClub = () => {
    Alert.alert(t('club.settings.deleteTitle'), t('club.settings.deleteBody'), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('club.settings.deleteConfirm'),
        style: 'destructive',
        onPress: () =>
          void (async () => {
            try {
              await deleteClub(await requireToken(), id);
              router.replace('/(app)/(tabs)/clubs');
            } catch (error) {
              setErrorKey(rideErrorKey(error));
            }
          })(),
      },
    ]);
  };

  if (!club) {
    return (
      <Screen>
        <ScreenHeader title={t('club.settings.title')} />
        <Text style={styles.wait}>{errorKey ? t(errorKey) : t('common.loading')}</Text>
      </Screen>
    );
  }

  const isOwner = club.role === 'owner';

  return (
    <Screen scroll>
      <ScreenHeader title={t('club.settings.title')} />

      {errorKey ? <Text style={styles.error}>{t(errorKey)}</Text> : null}

      <View style={styles.form}>
        <TextField
          label={t('club.create.name')}
          value={name}
          onChangeText={setName}
          editable={isOwner}
          autoCapitalize="words"
        />
        <View style={styles.field}>
          <Overline>{t('club.create.description')}</Overline>
          <TextInput
            value={description}
            onChangeText={setDescription}
            editable={isOwner}
            placeholder={t('club.create.descriptionPlaceholder')}
            placeholderTextColor={colors.muted}
            multiline
            numberOfLines={3}
            style={styles.textarea}
          />
        </View>

        {isOwner ? (
          <>
            <View style={styles.field}>
              <Overline>{t('club.create.visibility')}</Overline>
              <View style={styles.choices}>
                {(['private', 'public'] as RideVisibility[]).map((value) => (
                  <Pressable
                    key={value}
                    accessibilityRole="button"
                    accessibilityState={{ selected: visibility === value }}
                    onPress={() => setVisibility(value)}
                    style={[styles.choice, visibility === value && styles.choiceSelected]}
                  >
                    <Text
                      style={[
                        styles.choiceLabel,
                        visibility === value && styles.choiceLabelSelected,
                      ]}
                    >
                      {t(`createRide.${value}`)}
                    </Text>
                  </Pressable>
                ))}
              </View>
            </View>

            <Button
              label={t('club.settings.save')}
              onPress={() =>
                run(async () =>
                  updateClub(await requireToken(), id, {
                    name: name.trim(),
                    description: description.trim(),
                    visibility,
                  }),
                )
              }
              loading={busy}
              disabled={name.trim().length === 0}
            />
          </>
        ) : null}

        <View style={styles.sectionGap} />
        <Overline>{t('club.settings.channels')}</Overline>
        {club.channels.map((channel) => (
          <Pressable
            key={channel.id}
            accessibilityRole="button"
            disabled={!isOwner}
            onPress={() => manageChannel(channel)}
            style={styles.row}
          >
            <Text style={styles.rowName}>#{channel.name}</Text>
            <Text style={styles.rowMeta}>{t(`club.channel.${channel.post_policy}`)}</Text>
          </Pressable>
        ))}

        {isOwner ? (
          <>
            <TextField
              label={t('club.settings.newChannel')}
              value={newChannel}
              onChangeText={setNewChannel}
              placeholder={t('club.settings.newChannelPlaceholder')}
              autoCapitalize="none"
            />
            <Button
              label={t('club.settings.addChannel')}
              variant="secondary"
              disabled={newChannel.trim().length === 0}
              loading={busy}
              onPress={() =>
                run(async () => {
                  await createChannel(await requireToken(), id, { name: newChannel.trim() });
                  setNewChannel('');
                })
              }
            />

            <View style={styles.sectionGap} />
            <Overline>{t('club.settings.joining')}</Overline>
            <View style={styles.codeRow}>
              <Text style={styles.code} selectable>
                {invite?.code ?? '······'}
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityHint={t('ride.invite.rotateHint')}
                disabled={busy}
                onPress={() =>
                  run(async () => {
                    setInvite(await rotateClubInvite(await requireToken(), id));
                  })
                }
                style={({ pressed }) => [styles.renew, pressed && styles.renewPressed]}
              >
                <Text style={styles.renewLabel}>{t('ride.invite.rotate')}</Text>
              </Pressable>
            </View>
            <Text style={styles.link} numberOfLines={1} selectable>
              {invite?.link ?? ' '}
            </Text>

            <View style={styles.sectionGap} />
            <Text style={styles.hint}>{t('club.settings.deleteNote')}</Text>
            <Pressable
              accessibilityRole="button"
              onPress={onDeleteClub}
              style={({ pressed }) => [styles.danger, pressed && styles.dangerPressed]}
            >
              <Text style={styles.dangerLabel}>{t('club.settings.deleteTitle')}</Text>
            </Pressable>
          </>
        ) : null}
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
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
  sectionGap: {
    height: space.sm,
  },
  codeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    minHeight: 56,
    paddingHorizontal: space.md,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  code: {
    flex: 1,
    color: colors.text,
    fontFamily: fonts.monoMedium,
    fontSize: 15,
    letterSpacing: 1.5,
  },
  renew: {
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: 12,
    borderRadius: radius.sm,
    backgroundColor: colors.surfaceRaised,
    borderWidth: 1,
    borderColor: colors.border,
  },
  renewPressed: {
    borderColor: colors.accent,
  },
  renewLabel: {
    color: colors.text,
    fontFamily: fonts.monoMedium,
    fontSize: 13,
  },
  link: {
    color: colors.muted,
    fontFamily: fonts.mono,
    fontSize: 12,
  },
  danger: {
    minHeight: 56,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.danger,
  },
  dangerPressed: {
    backgroundColor: 'rgba(255,59,48,0.12)',
  },
  dangerLabel: {
    color: colors.danger,
    fontFamily: fonts.sansBold,
    fontSize: 16,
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
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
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
  section: {
    color: colors.text,
    fontSize: type.body,
    fontWeight: '800',
    marginTop: space.lg,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.sm,
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    padding: space.md,
    minHeight: hitTarget,
  },
  rowName: {
    color: colors.text,
    fontSize: type.body,
    fontWeight: '700',
  },
  rowMeta: {
    color: colors.muted,
    fontSize: type.caption,
  },
  hint: {
    color: colors.muted,
    fontSize: type.caption,
    lineHeight: 22,
  },
  wait: {
    color: colors.muted,
    fontSize: type.body,
    textAlign: 'center',
    paddingTop: space.xxl,
  },
  error: {
    color: colors.danger,
    fontSize: type.caption,
  },
});
