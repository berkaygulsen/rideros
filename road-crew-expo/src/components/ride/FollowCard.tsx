import { useState } from 'react';
import { Pressable, Share, StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { createFollowLink, revokeFollowLinks } from '@/lib/api';
import { requireToken } from '@/lib/session';
import { colors, fonts, hitTarget, radius, space, type } from '@/theme/tokens';

/**
 * "Beni izle": the link a rider sends their family before setting off alone.
 *
 * Three things make it safe rather than a tracking device, and none of them is
 * optional:
 *
 *   - the token is 32 random bytes and the server keeps only its hash, so
 *     there is nothing to guess and nothing to leak;
 *   - it dies on its own, when the ride ends or the clock runs out, whichever
 *     comes first;
 *   - it can be killed right now, from one button, with a glove on.
 *
 * The link is shown once and never again, because the server genuinely cannot
 * produce it a second time. That is why sharing happens in the same breath as
 * creating, and why the card says so.
 */
export function FollowCard({ rideId, prominent }: { rideId: string; prominent?: boolean }) {
  const { t } = useTranslation();
  const [url, setUrl] = useState<string | null>(null);
  /**
   * Hours left, worked out when the link is minted rather than on every
   * render: a component that reads the clock while rendering is a component
   * that renders differently for no reason.
   */
  const [hours, setHours] = useState(0);
  const [busy, setBusy] = useState(false);
  const [errorKey, setErrorKey] = useState<string | null>(null);

  const onCreate = () => {
    setBusy(true);
    void (async () => {
      try {
        const link = await createFollowLink(await requireToken(), rideId);
        setUrl(link.url);
        setHours(
          Math.max(1, Math.round((new Date(link.expires_at).getTime() - Date.now()) / 3_600_000)),
        );
        setErrorKey(null);
        // Straight into the share sheet: this is the only moment the link
        // exists anywhere but in this variable.
        await Share.share({ message: `${t('follow.title')}: ${link.url}` });
      } catch {
        setErrorKey('follow.failed');
      } finally {
        setBusy(false);
      }
    })();
  };

  const onShare = () => {
    if (url) {
      void Share.share({ message: `${t('follow.title')}: ${url}` });
    }
  };

  const onRevoke = () => {
    setBusy(true);
    void (async () => {
      try {
        await revokeFollowLinks(await requireToken(), rideId);
        setUrl(null);
        setHours(0);
        setErrorKey('follow.revoked');
      } catch {
        setErrorKey('follow.failed');
      } finally {
        setBusy(false);
      }
    })();
  };

  if (!url) {
    return (
      <View style={[styles.card, prominent && styles.prominent]}>
        <Text style={styles.title}>{t('follow.title')}</Text>
        {prominent ? <Text style={styles.hint}>{t('follow.hint')}</Text> : null}
        {errorKey ? <Text style={styles.error}>{t(errorKey)}</Text> : null}
        <Pressable
          accessibilityRole="button"
          disabled={busy}
          onPress={onCreate}
          style={({ pressed }) => [styles.action, pressed && styles.actionPressed]}
        >
          <Text style={styles.actionLabel}>{t('follow.create')}</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <View style={[styles.card, styles.live]}>
      <Text style={styles.title}>{t('follow.active', { hours })}</Text>
      <Text style={styles.hint}>{t('follow.onceOnly')}</Text>
      <View style={styles.row}>
        <Pressable
          accessibilityRole="button"
          onPress={onShare}
          style={({ pressed }) => [styles.action, styles.grow, pressed && styles.actionPressed]}
        >
          <Text style={styles.actionLabel}>{t('follow.share')}</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          disabled={busy}
          onPress={onRevoke}
          style={({ pressed }) => [styles.revoke, pressed && styles.revokePressed]}
        >
          <Text style={styles.revokeLabel}>{t('follow.revoke')}</Text>
        </Pressable>
      </View>
    </View>
  );
}

const GLASS = 'rgba(20,24,31,0.92)';

const styles = StyleSheet.create({
  card: {
    marginHorizontal: space.md,
    gap: space.sm,
    padding: space.md,
    borderRadius: radius.md,
    backgroundColor: GLASS,
    borderWidth: 1,
    borderColor: colors.border,
  },
  prominent: {
    borderColor: colors.accent,
  },
  live: {
    borderColor: colors.success,
  },
  title: {
    color: colors.text,
    fontFamily: fonts.sansBold,
    fontSize: 16,
  },
  hint: {
    color: colors.muted,
    fontFamily: fonts.sans,
    fontSize: type.caption,
    lineHeight: 19,
  },
  error: {
    color: colors.danger,
    fontFamily: fonts.sans,
    fontSize: type.caption,
  },
  row: {
    flexDirection: 'row',
    gap: space.sm,
  },
  grow: {
    flex: 1,
  },
  action: {
    minHeight: hitTarget,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: space.md,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceRaised,
    borderWidth: 1,
    borderColor: colors.border,
  },
  actionPressed: {
    backgroundColor: colors.surface,
  },
  actionLabel: {
    color: colors.text,
    fontFamily: fonts.sansBold,
    fontSize: 16,
  },
  revoke: {
    minHeight: hitTarget,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: space.md,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.danger,
  },
  revokePressed: {
    backgroundColor: 'rgba(255,59,48,0.12)',
  },
  revokeLabel: {
    color: colors.danger,
    fontFamily: fonts.sansBold,
    fontSize: 16,
  },
});
