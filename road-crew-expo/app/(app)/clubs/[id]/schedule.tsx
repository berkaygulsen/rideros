import { useCallback, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import DateTimePicker from '@react-native-community/datetimepicker';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { Button } from '@/components/ui/Button';
import { Screen } from '@/components/ui/Screen';
import { TextField } from '@/components/ui/TextField';
import { getClub, scheduleClubRide, type ClubChannel } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { rideErrorKey } from '@/lib/ride-errors';
import { requireToken } from '@/lib/session';
import { colors, hitTarget, radius, space, type } from '@/theme/tokens';

const HOUR_MS = 60 * 60 * 1000;
const EPOCH = new Date(0);

export default function ScheduleClubRideScreen() {
  const { t, i18n } = useTranslation();
  const { id } = useLocalSearchParams<{ id: string }>();
  const [channels, setChannels] = useState<ClubChannel[]>([]);
  const [channelId, setChannelId] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [startsAt, setStartsAt] = useState<Date | null>(null);
  const [picking, setPicking] = useState(false);
  const [pickerSeed, setPickerSeed] = useState(EPOCH);
  const [busy, setBusy] = useState(false);
  const [errorKey, setErrorKey] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const club = await getClub(await requireToken(), id);
      setChannels(club.channels);
      // Default to the announcements channel: a ride is an announcement.
      // A choice already made survives a refresh.
      const announcements = club.channels.find((c) => c.post_policy === 'moderators');
      setChannelId((current) =>
        current && club.channels.some((c) => c.id === current)
          ? current
          : ((announcements ?? club.channels[0])?.id ?? null),
      );
    } catch (error) {
      setErrorKey(rideErrorKey(error));
    }
  }, [id]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  const onSubmit = () => {
    if (!channelId) {
      return;
    }
    setErrorKey(null);
    setBusy(true);
    void (async () => {
      try {
        await scheduleClubRide(await requireToken(), id, {
          channel_id: channelId,
          title: title.trim(),
          visibility: 'private',
          starts_at: startsAt ? startsAt.toISOString() : null,
        });
        router.back();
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
      <Text style={styles.title}>{t('club.schedule.title')}</Text>
      <Text style={styles.body}>{t('club.schedule.body')}</Text>

      <View style={styles.form}>
        <TextField
          label={t('createRide.name')}
          value={title}
          onChangeText={setTitle}
          placeholder={t('createRide.namePlaceholder')}
          autoCapitalize="sentences"
        />

        <View style={styles.field}>
          <Text style={styles.label}>{t('club.schedule.channel')}</Text>
          <View style={styles.choices}>
            {channels.map((channel) => (
              <Pressable
                key={channel.id}
                accessibilityRole="button"
                accessibilityState={{ selected: channel.id === channelId }}
                onPress={() => setChannelId(channel.id)}
                style={[styles.choice, channel.id === channelId && styles.choiceSelected]}
              >
                <Text
                  style={[
                    styles.choiceLabel,
                    channel.id === channelId && styles.choiceLabelSelected,
                  ]}
                >
                  #{channel.name}
                </Text>
              </Pressable>
            ))}
          </View>
        </View>

        <View style={styles.field}>
          <Text style={styles.label}>{t('createRide.startsAt')}</Text>
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              setPickerSeed(new Date(Date.now() + HOUR_MS));
              setPicking(true);
            }}
            style={styles.pickerRow}
          >
            <Text style={styles.pickerValue}>
              {startsAt
                ? formatDateTime(startsAt.toISOString(), i18n.language)
                : t('createRide.noTime')}
            </Text>
          </Pressable>
          {picking ? (
            <DateTimePicker
              value={startsAt ?? pickerSeed}
              mode="datetime"
              display={Platform.OS === 'ios' ? 'spinner' : 'default'}
              themeVariant="dark"
              onChange={(event, date) => {
                if (Platform.OS !== 'ios') {
                  setPicking(false);
                }
                if (event.type === 'set' && date) {
                  setStartsAt(date);
                }
              }}
            />
          ) : null}
          {picking && Platform.OS === 'ios' ? (
            <Button label={t('common.done')} variant="secondary" onPress={() => setPicking(false)} />
          ) : null}
        </View>

        {errorKey ? <Text style={styles.error}>{t(errorKey)}</Text> : null}

        <Button
          label={t('club.schedule.submit')}
          onPress={onSubmit}
          loading={busy}
          disabled={title.trim().length === 0 || !channelId}
        />
        <Text style={styles.hint}>{t('club.schedule.hint')}</Text>
      </View>
    </Screen>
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
    flexWrap: 'wrap',
    gap: space.sm,
  },
  choice: {
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: space.md,
    borderRadius: radius.pill,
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
    fontSize: type.caption,
    fontWeight: '700',
  },
  choiceLabelSelected: {
    color: colors.text,
  },
  pickerRow: {
    minHeight: hitTarget,
    justifyContent: 'center',
    paddingHorizontal: space.md,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  pickerValue: {
    color: colors.text,
    fontSize: type.body,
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
