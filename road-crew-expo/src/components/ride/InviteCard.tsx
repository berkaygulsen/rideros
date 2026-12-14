import { useEffect, useState } from 'react';
import { Pressable, Share, StyleSheet, Text, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import QRCode from 'react-native-qrcode-svg';
import { useTranslation } from 'react-i18next';

import { getRideInvite, rotateRideInvite, type RideInvite } from '@/lib/api';
import { rideErrorKey } from '@/lib/ride-errors';
import { requireToken } from '@/lib/session';
import { colors, fonts, radius, space, type } from '@/theme/tokens';

type InviteCardProps = {
  /** Loads the current code. */
  load: (token: string) => Promise<RideInvite>;
  /** Invalidates it and returns the new one; omitted when the caller may not. */
  rotate?: (token: string) => Promise<RideInvite>;
};

/** The ride flavour: the two callers differ only in which endpoint they hit. */
export function RideInviteCard({ rideId, canRotate }: { rideId: string; canRotate: boolean }) {
  return (
    <InviteCard
      load={(token) => getRideInvite(token, rideId)}
      rotate={canRotate ? (token) => rotateRideInvite(token, rideId) : undefined}
    />
  );
}

/**
 * How riders actually join at the meeting point: someone holds up a phone and
 * the rest scan it. The code is there for whoever is already on the move.
 */
export function InviteCard({ load, rotate }: InviteCardProps) {
  const { t } = useTranslation();
  const [invite, setInvite] = useState<RideInvite | null>(null);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const loaded = await load(await requireToken());
        if (!cancelled) {
          setInvite(loaded);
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
  }, [load]);

  const onRotate = () => {
    if (!rotate) {
      return;
    }
    setBusy(true);
    void (async () => {
      try {
        setInvite(await rotate(await requireToken()));
        setErrorKey(null);
      } catch (error) {
        setErrorKey(rideErrorKey(error));
      } finally {
        setBusy(false);
      }
    })();
  };

  const onCopy = () => {
    if (!invite) {
      return;
    }
    // The link, not the code: it is what gets pasted into a group chat, and it
    // carries the code inside it for anyone who would rather type six letters.
    void Clipboard.setStringAsync(invite.link).then(() => setCopied(true));
  };

  return (
    <View style={styles.card}>
      <Text style={styles.label}>{t('ride.invite.title')}</Text>

      <View style={styles.top}>
        <View style={styles.codeColumn}>
          <Text style={styles.code} selectable>
            {invite?.code ?? '······'}
          </Text>
          {rotate ? (
            <Pressable
              accessibilityRole="button"
              accessibilityHint={t('ride.invite.rotateHint')}
              disabled={busy}
              onPress={onRotate}
              style={({ pressed }) => [styles.rotate, pressed && styles.rotatePressed]}
            >
              <Text style={styles.rotateLabel}>{t('ride.invite.rotate')}</Text>
            </Pressable>
          ) : null}
        </View>

        <View style={styles.qr}>
          {invite ? (
            <QRCode value={invite.link} size={84} backgroundColor="#FFFFFF" color="#000000" />
          ) : null}
        </View>
      </View>

      {errorKey ? <Text style={styles.error}>{t(errorKey)}</Text> : null}

      <View style={styles.actions}>
        <Pressable
          accessibilityRole="button"
          disabled={!invite}
          onPress={onCopy}
          style={({ pressed }) => [styles.copy, pressed && styles.copyPressed, !invite && styles.dim]}
        >
          <Text style={styles.copyLabel} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>
            {copied ? t('ride.invite.copied') : t('ride.invite.copyLink')}
          </Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          disabled={!invite}
          onPress={() => {
            if (invite) {
              void Share.share({ message: t('ride.invite.message', { link: invite.link }) });
            }
          }}
          style={({ pressed }) => [styles.share, pressed && styles.sharePressed, !invite && styles.dim]}
        >
          <Text style={styles.shareLabel}>{t('ride.invite.share')}</Text>
        </Pressable>
      </View>

      <Text style={styles.link} numberOfLines={1} selectable>
        {invite?.link ?? ' '}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: space.md,
    gap: space.md,
  },
  label: {
    color: colors.muted,
    fontFamily: fonts.monoMedium,
    fontSize: 11,
    letterSpacing: 1.5,
  },
  top: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
  },
  codeColumn: {
    flex: 1,
    minWidth: 0,
    gap: space.sm,
    alignItems: 'flex-start',
  },
  code: {
    color: colors.text,
    fontFamily: fonts.monoMedium,
    fontSize: 32,
    letterSpacing: 3.5,
  },
  rotate: {
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: 12,
    borderRadius: radius.sm,
    backgroundColor: colors.surfaceRaised,
    borderWidth: 1,
    borderColor: colors.border,
  },
  rotatePressed: {
    borderColor: colors.accent,
  },
  rotateLabel: {
    color: colors.text,
    fontFamily: fonts.monoMedium,
    fontSize: 13,
  },
  qr: {
    width: 96,
    height: 96,
    padding: 6,
    backgroundColor: '#FFFFFF',
    borderRadius: radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actions: {
    flexDirection: 'row',
    gap: space.sm,
  },
  copy: {
    flex: 1,
    minHeight: 56,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.md,
    backgroundColor: colors.accent,
  },
  copyPressed: {
    backgroundColor: colors.accentPressed,
  },
  copyLabel: {
    color: colors.bg,
    fontFamily: fonts.sansBold,
    fontSize: 16,
  },
  share: {
    minHeight: 56,
    paddingHorizontal: space.md,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.md,
    backgroundColor: colors.surfaceRaised,
    borderWidth: 1,
    borderColor: colors.border,
  },
  sharePressed: {
    borderColor: colors.accent,
  },
  shareLabel: {
    color: colors.text,
    fontFamily: fonts.monoMedium,
    fontSize: 14,
  },
  dim: {
    opacity: 0.5,
  },
  link: {
    color: colors.muted,
    fontFamily: fonts.mono,
    fontSize: 12,
  },
  error: {
    color: colors.danger,
    fontFamily: fonts.sans,
    fontSize: type.caption,
  },
});
