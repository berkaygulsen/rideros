import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { router, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { Button } from '@/components/ui/Button';
import { Screen } from '@/components/ui/Screen';
import { Overline, ScreenHeader } from '@/components/ui/ScreenHeader';
import { getClubPreview, joinClub, type ClubPreview } from '@/lib/api';
import { inviteHost } from '@/lib/env';
import { CODE_LENGTH, normalizeCode } from '@/lib/join';
import { rideErrorKey } from '@/lib/ride-errors';
import { requireToken } from '@/lib/session';
import { colors, fonts, radius, space, type } from '@/theme/tokens';

/** A club QR carries the club link, not the ride one. */
function parseClubPayload(value: string): string | null {
  const trimmed = value.trim();
  const fromLink = /\/club\/([^/?#\s]+)/i.exec(trimmed);
  const candidate = fromLink ? fromLink[1] : /[:/]/.test(trimmed) ? '' : trimmed;
  const code = normalizeCode(candidate);
  return code.length === CODE_LENGTH ? code : null;
}

export default function JoinClubScreen() {
  const { t } = useTranslation();
  const params = useLocalSearchParams<{ code?: string }>();
  const [code, setCode] = useState(() => normalizeCode(params.code ?? ''));
  const [preview, setPreview] = useState<ClubPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [permission, requestPermission] = useCameraPermissions();
  const handled = useRef(false);

  useEffect(() => {
    if (code.length < CODE_LENGTH) {
      return;
    }
    let cancelled = false;
    // Nothing is set before the first await: a synchronous setState in an
    // effect body cascades a second render for every keystroke.
    void (async () => {
      try {
        const found = await getClubPreview(code);
        if (!cancelled) {
          setPreview(found);
          setErrorKey(null);
        }
      } catch (error) {
        if (!cancelled) {
          setPreview(null);
          setErrorKey(rideErrorKey(error));
        }
      } finally {
        if (!cancelled) {
          setBusy(false);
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

  return (
    <Screen scroll>
      <ScreenHeader title={t('club.join.title')} subtitle={t('club.join.body')} />

      <Overline>{t('club.join.code')}</Overline>
      <TextInput
        value={code}
        onChangeText={(value) => {
          const next = normalizeCode(value);
          setCode(next);
          setPreview(null);
          setErrorKey(null);
          setBusy(next.length === CODE_LENGTH);
        }}
        placeholder="WHRDTX"
        placeholderTextColor={colors.disabled}
        autoCapitalize="characters"
        autoComplete="off"
        autoCorrect={false}
        maxLength={CODE_LENGTH}
        style={[styles.codeInput, errorKey != null && styles.codeInvalid]}
      />
      <Text style={styles.link} numberOfLines={1}>
        {inviteHost()}/club/{code || '······'}
      </Text>

      {errorKey ? <Text style={styles.error}>{t(errorKey)}</Text> : null}

      {preview ? (
        <View style={styles.card}>
          <Text style={styles.cardTitle} numberOfLines={1}>
            {preview.name}
          </Text>
          <Text style={styles.cardMeta}>{t('club.members', { n: preview.member_count })}</Text>
        </View>
      ) : null}

      <View style={styles.submit}>
        <Button label={t('club.join.submit')} onPress={onJoin} loading={busy} disabled={!preview} />
      </View>

      {permission?.granted ? (
        <View style={styles.camera}>
          <CameraView
            style={StyleSheet.absoluteFill}
            facing="back"
            barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
            onBarcodeScanned={({ data }) => {
              if (handled.current) {
                return;
              }
              const scanned = parseClubPayload(data);
              if (!scanned) {
                return;
              }
              handled.current = true;
              setCode(scanned);
              setPreview(null);
              setErrorKey(null);
              setBusy(true);
            }}
          />
          <Text style={styles.cameraTag}>{t('join.camera')}</Text>
          <View style={styles.reticle} />
        </View>
      ) : (
        <Pressable
          accessibilityRole="button"
          onPress={() => void requestPermission()}
          style={styles.cameraOff}
        >
          <Text style={styles.cameraTag}>{t('join.camera')}</Text>
          <Text style={styles.cameraOffLabel}>{t('join.enableCamera')}</Text>
        </Pressable>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  codeInput: {
    minHeight: 72,
    marginTop: space.sm,
    paddingHorizontal: 20,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    color: colors.text,
    fontFamily: fonts.monoMedium,
    fontSize: 32,
    letterSpacing: 7,
  },
  codeInvalid: {
    borderColor: colors.danger,
  },
  link: {
    color: colors.muted,
    fontFamily: fonts.mono,
    fontSize: 12,
    marginTop: space.sm,
  },
  card: {
    marginTop: space.md,
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.accent,
    padding: space.md,
    gap: space.xs,
  },
  cardTitle: {
    color: colors.text,
    fontFamily: fonts.sansBold,
    fontSize: type.body,
  },
  cardMeta: {
    color: colors.muted,
    fontFamily: fonts.sans,
    fontSize: type.caption,
  },
  submit: {
    marginVertical: space.lg,
  },
  camera: {
    height: 200,
    borderRadius: radius.lg,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cameraOff: {
    height: 200,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.sm,
  },
  cameraOffLabel: {
    color: colors.accent,
    fontFamily: fonts.sansBold,
    fontSize: 16,
  },
  cameraTag: {
    position: 'absolute',
    top: space.md,
    left: space.md,
    color: colors.muted,
    fontFamily: fonts.monoMedium,
    fontSize: 11,
    letterSpacing: 1.5,
  },
  reticle: {
    width: 130,
    height: 130,
    borderRadius: radius.md,
    borderWidth: 2,
    borderColor: colors.accent,
  },
  error: {
    color: colors.danger,
    fontFamily: fonts.sans,
    fontSize: type.caption,
    marginTop: space.sm,
  },
});
