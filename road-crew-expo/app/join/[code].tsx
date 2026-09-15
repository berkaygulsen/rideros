import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { Button } from '@/components/ui/Button';
import { Screen } from '@/components/ui/Screen';
import { Overline } from '@/components/ui/ScreenHeader';
import { getJoinPreview, joinRide, type JoinPreview } from '@/lib/api';
import { inviteHost } from '@/lib/env';
import { formatDateTime } from '@/lib/format';
import { normalizeCode } from '@/lib/join';
import { rideErrorKey } from '@/lib/ride-errors';
import { requireToken } from '@/lib/session';
import { useAuthStore } from '@/store/auth';
import { colors, fonts, radius, space, type } from '@/theme/tokens';

/**
 * Where `rideros://join/CODE` and the https invite link land.
 *
 * It shows the ride before asking for anything: someone who followed a link
 * from a group chat should be able to see what they were invited to without
 * an account, and land back here after signing in.
 */
export default function JoinDeepLink() {
  const { t, i18n } = useTranslation();
  const { code: raw } = useLocalSearchParams<{ code: string }>();
  const code = normalizeCode(raw ?? '');
  const session = useAuthStore((state) => state.session);
  const hydrated = useAuthStore((state) => state.hydrated);

  const [preview, setPreview] = useState<JoinPreview | null>(null);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const found = await getJoinPreview(code);
        if (!cancelled) {
          setPreview(found);
        }
      } catch (error) {
        if (!cancelled) {
          setErrorKey(rideErrorKey(error));
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [code]);

  const onJoin = () => {
    if (!preview) {
      return;
    }
    setBusy(true);
    void (async () => {
      try {
        await joinRide(await requireToken(), preview.id, { code });
        router.replace(`/(app)/ride/${preview.id}`);
      } catch (error) {
        setErrorKey(rideErrorKey(error));
      } finally {
        setBusy(false);
      }
    })();
  };

  if (!hydrated) {
    return null;
  }

  return (
    <Screen scroll>
      <View style={styles.linkBar}>
        <Text style={styles.linkText} numberOfLines={1}>
          {inviteHost()}/join/{code}
        </Text>
        <Text style={[styles.linkTag, session ? styles.tagOk : styles.tagWarn]}>
          {session ? t('invite.tag') : t('invite.signInTag')}
        </Text>
      </View>

      <Overline>{t('invite.rideOverline')}</Overline>
      <Text style={styles.title}>{preview?.title ?? '…'}</Text>

      {errorKey ? <Text style={styles.error}>{t(errorKey)}</Text> : null}

      {preview ? (
        <View style={styles.rows}>
          <Row label={t('invite.owner')} value={preview.owner_name || '—'} />
          <Row
            label={t('invite.when')}
            value={preview.starts_at ? formatDateTime(preview.starts_at, i18n.language) : '—'}
            mono
          />
          <Row
            label={t('invite.joined')}
            value={
              preview.capacity
                ? t('ride.seats', { n: preview.member_count, capacity: preview.capacity })
                : t('join.members', { n: preview.member_count })
            }
            mono
          />
        </View>
      ) : null}

      {session ? (
        <View style={styles.actions}>
          <Button label={t('join.submit')} onPress={onJoin} loading={busy} disabled={!preview} />
          <Pressable
            accessibilityRole="button"
            onPress={() => router.replace('/(app)/(tabs)')}
            style={styles.ghost}
          >
            <Text style={styles.ghostLabel}>{t('invite.notNow')}</Text>
          </Pressable>
        </View>
      ) : (
        <View style={styles.actions}>
          <View style={styles.note}>
            <View style={styles.noteMark} />
            <Text style={styles.noteText}>{t('invite.afterSignIn')}</Text>
          </View>
          <Button
            label={t('invite.signInAndJoin')}
            onPress={() => router.push(`/(auth)/sign-in?join=${code}`)}
          />
          <Button
            label={t('invite.createAccount')}
            variant="secondary"
            onPress={() => router.push(`/(auth)/sign-up?join=${code}`)}
          />
        </View>
      )}
    </Screen>
  );
}

function Row({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <View style={styles.row}>
      <Text style={styles.rowLabel}>{label}</Text>
      <Text style={[styles.rowValue, mono && styles.rowValueMono]} numberOfLines={1}>
        {value}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  linkBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceRaised,
    borderWidth: 1,
    borderColor: colors.border,
    marginBottom: space.lg,
  },
  linkText: {
    flex: 1,
    minWidth: 0,
    color: colors.muted,
    fontFamily: fonts.mono,
    fontSize: 12,
  },
  linkTag: {
    fontFamily: fonts.mono,
    fontSize: 11,
  },
  tagOk: {
    color: colors.success,
  },
  tagWarn: {
    color: colors.accent,
  },
  title: {
    color: colors.text,
    fontFamily: fonts.sansBold,
    fontSize: type.display,
    letterSpacing: -0.6,
    marginTop: space.sm,
    marginBottom: space.md,
  },
  rows: {
    gap: space.sm,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    minHeight: 56,
    paddingHorizontal: space.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
  },
  rowLabel: {
    flex: 1,
    color: colors.muted,
    fontFamily: fonts.sans,
    fontSize: 15,
  },
  rowValue: {
    color: colors.text,
    fontFamily: fonts.sansMedium,
    fontSize: 15,
  },
  rowValueMono: {
    fontFamily: fonts.monoMedium,
  },
  actions: {
    marginTop: space.lg,
    gap: space.sm,
  },
  ghost: {
    minHeight: 56,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ghostLabel: {
    color: colors.muted,
    fontFamily: fonts.sans,
    fontSize: type.caption,
  },
  note: {
    flexDirection: 'row',
    gap: space.md,
    padding: space.md,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  noteMark: {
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
  error: {
    color: colors.danger,
    fontFamily: fonts.sans,
    fontSize: type.caption,
    marginBottom: space.md,
  },
});
