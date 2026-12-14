import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { Button } from '@/components/ui/Button';
import { Screen } from '@/components/ui/Screen';
import { Overline } from '@/components/ui/ScreenHeader';
import { getClubPreview, joinClub, type ClubPreview } from '@/lib/api';
import { inviteHost } from '@/lib/env';
import { normalizeCode } from '@/lib/join';
import { rideErrorKey } from '@/lib/ride-errors';
import { requireToken } from '@/lib/session';
import { useAuthStore } from '@/store/auth';
import { colors, fonts, radius, space, type } from '@/theme/tokens';

/**
 * Where `rideros://club/CODE` and the https club link land. Like the ride
 * invite, it shows the club first and only then asks for an account.
 */
export default function ClubDeepLink() {
  const { t } = useTranslation();
  const { code: raw } = useLocalSearchParams<{ code: string }>();
  const code = normalizeCode(raw ?? '');
  const session = useAuthStore((state) => state.session);
  const hydrated = useAuthStore((state) => state.hydrated);

  const [preview, setPreview] = useState<ClubPreview | null>(null);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const found = await getClubPreview(code);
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
        await joinClub(await requireToken(), preview.id, { code });
        router.replace(`/(app)/clubs/${preview.id}`);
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
          {inviteHost()}/club/{code}
        </Text>
        <Text style={[styles.linkTag, session ? styles.tagOk : styles.tagWarn]}>
          {session ? t('invite.clubOverline').toLocaleUpperCase('tr') : t('invite.signInTag')}
        </Text>
      </View>

      <Overline>{t('invite.clubOverline')}</Overline>

      <View style={styles.head}>
        <View style={styles.logo}>
          <Text style={styles.logoLabel}>
            {(preview?.name ?? '?').slice(0, 2).toLocaleUpperCase('tr')}
          </Text>
        </View>
        <View style={styles.headText}>
          <Text style={styles.title} numberOfLines={2}>
            {preview?.name ?? '…'}
          </Text>
          <Text style={styles.meta}>
            {preview ? t('club.members', { n: preview.member_count }) : ''}
          </Text>
        </View>
      </View>

      {preview?.description ? <Text style={styles.body}>{preview.description}</Text> : null}
      {errorKey ? <Text style={styles.error}>{t(errorKey)}</Text> : null}

      {session ? (
        <View style={styles.actions}>
          <Button
            label={t('invite.joinClub')}
            onPress={onJoin}
            loading={busy}
            disabled={!preview}
          />
          <Pressable
            accessibilityRole="button"
            onPress={() => router.replace('/(app)/(tabs)/clubs')}
            style={styles.ghost}
          >
            <Text style={styles.ghostLabel}>{t('invite.notNow')}</Text>
          </Pressable>
        </View>
      ) : (
        <View style={styles.actions}>
          <View style={styles.note}>
            <View style={styles.noteMark} />
            <Text style={styles.noteText}>{t('invite.afterSignInClub')}</Text>
          </View>
          <Button
            label={t('invite.signInAndJoin')}
            onPress={() => router.push(`/(auth)/sign-in?club=${code}`)}
          />
          <Button
            label={t('invite.createAccount')}
            variant="secondary"
            onPress={() => router.push(`/(auth)/sign-up?club=${code}`)}
          />
        </View>
      )}
    </Screen>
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
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    marginTop: space.sm,
  },
  logo: {
    width: 72,
    height: 72,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceRaised,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  logoLabel: {
    color: colors.text,
    fontFamily: fonts.sansBold,
    fontSize: type.title,
  },
  headText: {
    flex: 1,
    minWidth: 0,
    gap: 6,
  },
  title: {
    color: colors.text,
    fontFamily: fonts.sansBold,
    fontSize: type.title,
    letterSpacing: -0.3,
  },
  meta: {
    color: colors.muted,
    fontFamily: fonts.sans,
    fontSize: 13,
  },
  body: {
    color: colors.muted,
    fontFamily: fonts.sans,
    fontSize: 15,
    lineHeight: 23,
    marginTop: space.lg,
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
    marginTop: space.md,
  },
});
