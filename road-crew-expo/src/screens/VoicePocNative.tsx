import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { VoiceSession } from '@/components/voice/VoiceSession';
import { Button } from '@/components/ui/Button';
import { Screen } from '@/components/ui/Screen';
import { TextField } from '@/components/ui/TextField';
import {
  createRide,
  endRide,
  getJoinPreview,
  getRide,
  getVoiceToken,
  joinRide,
  startRide,
  type RideDetail,
} from '@/lib/api';
import { resolveLiveKitUrl } from '@/lib/livekit';
import { rideErrorKey } from '@/lib/ride-errors';
import { useAuthStore } from '@/store/auth';
import { colors, radius, space, type } from '@/theme/tokens';

function normalizeCode(value: string): string {
  return value.trim().toUpperCase().replace(/[^A-Z2-9]/g, '');
}

export function VoicePocNative() {
  const { t } = useTranslation();
  const accessToken = useAuthStore((state) => state.session?.access_token);
  const userId = useAuthStore((state) => state.user?.id);
  const [ride, setRide] = useState<RideDetail | null>(null);
  const [codeInput, setCodeInput] = useState('');
  const [voiceUrl, setVoiceUrl] = useState<string | null>(null);
  const [voiceToken, setVoiceToken] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [errorKey, setErrorKey] = useState<string | null>(null);

  const isOwner = Boolean(ride && userId && ride.owner_id === userId);
  const joinedCount = ride?.members.filter((member) => member.status === 'joined').length ?? 0;

  useEffect(() => {
    if (!ride || ride.status !== 'draft' || !accessToken) {
      return;
    }
    const rideId = ride.id;
    const timer = setInterval(() => {
      void getRide(accessToken, rideId)
        .then(setRide)
        .catch(() => undefined);
    }, 4000);
    return () => clearInterval(timer);
  }, [accessToken, ride?.id, ride?.status]);

  const run = async (fn: () => Promise<void>) => {
    if (!accessToken) {
      return;
    }
    setErrorKey(null);
    setBusy(true);
    try {
      await fn();
    } catch (error) {
      setErrorKey(rideErrorKey(error));
    } finally {
      setBusy(false);
    }
  };

  const onCreate = () =>
    void run(async () => {
      if (!accessToken) {
        return;
      }
      const created = await createRide(accessToken, {
        title: t('voice.pocTitle'),
        visibility: 'public',
      });
      try {
        setRide(await startRide(accessToken, created.id));
      } catch (error) {
        setRide(created);
        throw error;
      }
    });

  const onJoin = () =>
    void run(async () => {
      if (!accessToken) {
        return;
      }
      const code = normalizeCode(codeInput);
      const preview = await getJoinPreview(code);
      setRide(await joinRide(accessToken, preview.id, { code }));
    });

  const onStart = () =>
    void run(async () => {
      if (!accessToken || !ride) {
        return;
      }
      setRide(await startRide(accessToken, ride.id));
    });

  const onConnect = () =>
    void run(async () => {
      if (!accessToken || !ride) {
        return;
      }
      const voice = await getVoiceToken(accessToken, ride.id);
      const url = resolveLiveKitUrl(voice.url);
      if (!url) {
        setErrorKey('voice.errors.noLiveKitUrl');
        return;
      }
      setVoiceUrl(url);
      setVoiceToken(voice.token);
    });

  const onEnd = () =>
    void run(async () => {
      if (!accessToken || !ride) {
        return;
      }
      setVoiceToken(null);
      setVoiceUrl(null);
      setRide(await endRide(accessToken, ride.id));
    });

  const onLeaveRoom = () => {
    setVoiceToken(null);
    setVoiceUrl(null);
  };

  const onReset = () => {
    setVoiceToken(null);
    setVoiceUrl(null);
    setRide(null);
    setCodeInput('');
    setErrorKey(null);
  };

  return (
    <Screen scroll>
      <Button label={t('voice.back')} variant="ghost" onPress={() => router.back()} />
      <Text style={styles.title}>{t('voice.title')}</Text>
      <Text style={styles.body}>{t('voice.body')}</Text>

      {errorKey ? <Text style={styles.error}>{t(errorKey)}</Text> : null}

      {!ride ? (
        <View style={styles.form}>
          <Button label={t('voice.createRoom')} onPress={onCreate} loading={busy} />
          <Text style={styles.or}>{t('voice.orJoin')}</Text>
          <TextField
            label={t('voice.joinCode')}
            value={codeInput}
            onChangeText={setCodeInput}
            placeholder={t('voice.joinCodePlaceholder')}
            autoCapitalize="characters"
            autoComplete="off"
          />
          <Button
            label={t('voice.join')}
            variant="secondary"
            onPress={onJoin}
            loading={busy}
            disabled={normalizeCode(codeInput).length < 6}
          />
        </View>
      ) : voiceToken && voiceUrl ? (
        <View style={styles.form}>
          <View style={styles.card}>
            <Text style={styles.cardLabel}>{t('voice.inviteCode')}</Text>
            <Text style={styles.code}>{ride.code}</Text>
          </View>
          <VoiceSession serverUrl={voiceUrl} token={voiceToken} onDisconnect={onLeaveRoom} />
        </View>
      ) : (
        <View style={styles.form}>
          <View style={styles.card}>
            <Text style={styles.cardLabel}>{t('voice.inviteCode')}</Text>
            <Text style={styles.code}>{ride.code}</Text>
            <Text style={styles.meta}>
              {t('voice.rideStatus', { status: ride.status })} · {t('voice.members', { n: joinedCount })}
            </Text>
          </View>
          {ride.status === 'draft' && isOwner ? (
            <Button label={t('voice.startRide')} onPress={onStart} loading={busy} />
          ) : null}
          {ride.status === 'draft' && !isOwner ? (
            <Text style={styles.wait}>{t('voice.waitingStart')}</Text>
          ) : null}
          {ride.status === 'live' ? (
            <Button label={t('voice.connect')} onPress={onConnect} loading={busy} />
          ) : null}
          {ride.status === 'ended' || ride.status === 'cancelled' ? (
            <Text style={styles.wait}>{t('voice.rideClosed')}</Text>
          ) : null}
          {isOwner && ride.status === 'live' ? (
            <Button label={t('voice.endRide')} variant="secondary" onPress={onEnd} loading={busy} />
          ) : null}
          <Button label={t('voice.leavePoc')} variant="ghost" onPress={onReset} />
        </View>
      )}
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
    gap: space.md,
  },
  or: {
    color: colors.muted,
    fontSize: type.caption,
    textAlign: 'center',
  },
  error: {
    color: colors.danger,
    fontSize: type.caption,
    textAlign: 'center',
    marginBottom: space.md,
  },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: space.lg,
    gap: space.sm,
    alignItems: 'center',
  },
  cardLabel: {
    color: colors.muted,
    fontSize: type.caption,
    fontWeight: '600',
  },
  code: {
    color: colors.text,
    fontSize: 36,
    fontWeight: '800',
    letterSpacing: 4,
  },
  meta: {
    color: colors.muted,
    fontSize: type.caption,
  },
  wait: {
    color: colors.muted,
    fontSize: type.body,
    textAlign: 'center',
  },
});
