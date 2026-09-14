import { useEffect, useState } from 'react';
import { Share, StyleSheet, Text, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import QRCode from 'react-native-qrcode-svg';
import { useTranslation } from 'react-i18next';

import { Button } from '@/components/ui/Button';
import { getRideInvite, rotateRideInvite, type RideInvite } from '@/lib/api';
import { rideErrorKey } from '@/lib/ride-errors';
import { requireToken } from '@/lib/session';
import { colors, radius, space, type } from '@/theme/tokens';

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
    void Clipboard.setStringAsync(invite.code).then(() => setCopied(true));
  };

  return (
    <View style={styles.card}>
      <Text style={styles.label}>{t('ride.invite.label')}</Text>
      <Text style={styles.code} selectable>
        {invite?.code ?? '······'}
      </Text>

      {invite ? (
        <View style={styles.qr}>
          <QRCode value={invite.link} size={168} backgroundColor="#FFFFFF" color="#000000" />
        </View>
      ) : null}

      {errorKey ? <Text style={styles.error}>{t(errorKey)}</Text> : null}

      <View style={styles.actions}>
        <Button
          label={copied ? t('ride.invite.copied') : t('ride.invite.copy')}
          variant="secondary"
          onPress={onCopy}
          disabled={!invite}
        />
        <Button
          label={t('ride.invite.share')}
          variant="secondary"
          onPress={() => {
            if (invite) {
              void Share.share({ message: t('ride.invite.message', { link: invite.link }) });
            }
          }}
          disabled={!invite}
        />
        {rotate ? (
          <Button
            label={t('ride.invite.rotate')}
            variant="ghost"
            onPress={onRotate}
            loading={busy}
          />
        ) : null}
      </View>
      {rotate ? <Text style={styles.hint}>{t('ride.invite.rotateHint')}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: space.lg,
    gap: space.md,
    alignItems: 'center',
  },
  label: {
    color: colors.muted,
    fontSize: type.caption,
    fontWeight: '600',
  },
  code: {
    color: colors.text,
    fontSize: 40,
    fontWeight: '800',
    letterSpacing: 6,
  },
  qr: {
    padding: space.sm,
    backgroundColor: '#FFFFFF',
    borderRadius: radius.md,
  },
  actions: {
    alignSelf: 'stretch',
    gap: space.sm,
  },
  hint: {
    color: colors.muted,
    fontSize: type.caption,
    textAlign: 'center',
  },
  error: {
    color: colors.danger,
    fontSize: type.caption,
    textAlign: 'center',
  },
});
