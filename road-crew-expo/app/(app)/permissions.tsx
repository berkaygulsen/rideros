import { useCallback, useState } from 'react';
import { Linking, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import * as Location from 'expo-location';
import * as Notifications from 'expo-notifications';
import { router, useFocusEffect } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { Button } from '@/components/ui/Button';
import { Screen } from '@/components/ui/Screen';
import { ScreenHeader } from '@/components/ui/ScreenHeader';
import { ensureVoicePermissions } from '@/lib/voice-permissions';
import { colors, fonts, radius, space, type } from '@/theme/tokens';

type State = 'unknown' | 'granted' | 'denied';

/**
 * Why the app asks for three permissions, said before the system dialog rather
 * than after it. A rider who refuses the microphone at a petrol station with no
 * explanation never finds the switch again, so the denied state names exactly
 * what stops working and opens Settings.
 */
export default function PermissionsScreen() {
  const { t } = useTranslation();
  const [location, setLocation] = useState<State>('unknown');
  const [microphone, setMicrophone] = useState<State>('unknown');
  const [notifications, setNotifications] = useState<State>('unknown');
  const [busy, setBusy] = useState(false);

  const read = useCallback(async () => {
    const [loc, push] = await Promise.all([
      Location.getForegroundPermissionsAsync(),
      Notifications.getPermissionsAsync(),
    ]);
    setLocation(loc.granted ? 'granted' : loc.canAskAgain ? 'unknown' : 'denied');
    setNotifications(push.granted ? 'granted' : push.canAskAgain ? 'unknown' : 'denied');
  }, []);

  useFocusEffect(
    useCallback(() => {
      void read();
    }, [read]),
  );

  const askAll = () => {
    setBusy(true);
    void (async () => {
      // In this order on purpose: location is the one the ride cannot run
      // without, so it is asked while the rider still expects a dialog.
      await Location.requestForegroundPermissionsAsync();
      // iOS only prompts for the microphone on first capture, so this is a
      // no-op there and the row stays "unknown" until the first ride.
      const voice = await ensureVoicePermissions();
      setMicrophone(voice.microphone ? 'granted' : 'denied');
      await Notifications.requestPermissionsAsync();
      await read();
      setBusy(false);
    })();
  };

  const anyDenied =
    location === 'denied' || microphone === 'denied' || notifications === 'denied';
  const allGranted = location === 'granted' && notifications === 'granted';

  return (
    <Screen scroll>
      <ScreenHeader
        title={t(anyDenied ? 'permissions.deniedTitle' : 'permissions.title')}
        subtitle={t(anyDenied ? 'permissions.deniedBody' : 'permissions.body')}
      />

      <View style={styles.list}>
        <Item
          state={location}
          title={t('permissions.location')}
          body={t('permissions.locationBody')}
        />
        <Item
          state={microphone}
          title={t('permissions.microphone')}
          body={t('permissions.microphoneBody')}
        />
        <Item
          state={notifications}
          title={t('permissions.notifications')}
          body={t('permissions.notificationsBody')}
        />
      </View>

      {Platform.OS === 'ios' ? (
        <View style={styles.note}>
          <View style={styles.mark} />
          <Text style={styles.noteText}>{t('permissions.backgroundNote')}</Text>
        </View>
      ) : null}

      <View style={styles.actions}>
        {allGranted ? (
          <Button label={t('permissions.done')} onPress={() => router.back()} />
        ) : anyDenied ? (
          <Button label={t('readiness.openSettings')} onPress={() => void Linking.openSettings()} />
        ) : (
          <Button label={t('permissions.ask')} onPress={askAll} loading={busy} />
        )}
        <Pressable accessibilityRole="button" onPress={() => router.back()} style={styles.ghost}>
          <Text style={styles.ghostLabel}>{t('invite.notNow')}</Text>
        </Pressable>
      </View>
    </Screen>
  );
}

function Item({ state, title, body }: { state: State; title: string; body: string }) {
  const { t } = useTranslation();
  const tone =
    state === 'granted' ? colors.success : state === 'denied' ? colors.danger : colors.muted;
  return (
    <View style={styles.item}>
      <View style={[styles.dot, { backgroundColor: tone }]} />
      <View style={styles.itemText}>
        <Text style={styles.itemTitle}>{title}</Text>
        <Text style={styles.itemBody}>{body}</Text>
      </View>
      <Text style={[styles.state, { color: tone }]}>
        {t(`permissions.state.${state}`).toLocaleUpperCase('tr')}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  list: {
    gap: space.sm,
  },
  item: {
    flexDirection: 'row',
    gap: space.md,
    padding: space.md,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  dot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    marginTop: 6,
  },
  itemText: {
    flex: 1,
    minWidth: 0,
    gap: space.xs,
  },
  itemTitle: {
    color: colors.text,
    fontFamily: fonts.sansBold,
    fontSize: 15,
  },
  itemBody: {
    color: colors.muted,
    fontFamily: fonts.sans,
    fontSize: 13,
    lineHeight: 19,
  },
  state: {
    fontFamily: fonts.mono,
    fontSize: 10,
    letterSpacing: 0.8,
  },
  note: {
    flexDirection: 'row',
    gap: space.md,
    marginTop: space.md,
    padding: space.md,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceRaised,
    borderWidth: 1,
    borderColor: colors.border,
  },
  mark: {
    width: 8,
    height: 8,
    borderRadius: 2,
    backgroundColor: colors.accent,
    marginTop: 5,
  },
  noteText: {
    flex: 1,
    color: colors.muted,
    fontFamily: fonts.sans,
    fontSize: 13,
    lineHeight: 19,
  },
  actions: {
    gap: space.sm,
    marginTop: space.lg,
  },
  ghost: {
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ghostLabel: {
    color: colors.muted,
    fontFamily: fonts.sans,
    fontSize: type.caption,
  },
});
