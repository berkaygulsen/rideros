import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { router, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { Button } from '@/components/ui/Button';
import { Screen } from '@/components/ui/Screen';
import { Overline, ScreenHeader } from '@/components/ui/ScreenHeader';
import { getJoinPreview, joinRide, type JoinPreview } from '@/lib/api';
import { CODE_LENGTH, normalizeCode, parseJoinPayload } from '@/lib/join';
import { isProError, rideErrorKey } from '@/lib/ride-errors';
import { requireToken } from '@/lib/session';
import { colors, fonts, radius, space, type } from '@/theme/tokens';

export default function JoinRideScreen() {
  const { t } = useTranslation();
  // A deep link lands here with the code already filled in.
  const params = useLocalSearchParams<{ code?: string }>();
  const [code, setCode] = useState(() => normalizeCode(params.code ?? ''));
  const [preview, setPreview] = useState<JoinPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  // A full free ride is not a dead end: the organiser can lift the limit.
  const [proError, setProError] = useState(false);
  const [permission, requestPermission] = useCameraPermissions();
  // A QR code fires onBarcodeScanned many times a second.
  const handled = useRef(false);

  // Six characters is the whole form: looking the ride up the moment the code
  // is complete saves a button nobody wants to find in gloves.
  useEffect(() => {
    if (code.length < CODE_LENGTH) {
      return;
    }
    let cancelled = false;
    // Nothing is set before the first await: a synchronous setState in an
    // effect body cascades a second render for every keystroke.
    void (async () => {
      try {
        const found = await getJoinPreview(code);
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

  const onScanned = (raw: string) => {
    if (handled.current) {
      return;
    }
    const scanned = parseJoinPayload(raw);
    if (!scanned) {
      return; // some other QR code; keep the camera looking
    }
    handled.current = true;
    setCode(scanned);
    setPreview(null);
    setErrorKey(null);
    setBusy(true);
  };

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
        setProError(isProError(error));
        setErrorKey(rideErrorKey(error));
      } finally {
        setBusy(false);
      }
    })();
  };

  return (
    <Screen scroll>
      <ScreenHeader title={t('join.title')} subtitle={t('join.subtitle')} />

      <Overline>{t('join.code')}</Overline>
      <TextInput
        value={code}
        onChangeText={(value) => {
          const next = normalizeCode(value);
          setCode(next);
          setPreview(null);
          setErrorKey(null);
          setProError(false);
          setBusy(next.length === CODE_LENGTH);
        }}
        placeholder={t('join.codePlaceholder')}
        placeholderTextColor={colors.disabled}
        autoCapitalize="characters"
        autoComplete="off"
        autoCorrect={false}
        maxLength={CODE_LENGTH}
        style={[styles.codeInput, errorKey != null && styles.codeInvalid]}
      />
      <Text style={styles.hint}>{t('join.codeHint')}</Text>

      {errorKey ? <Text style={styles.error}>{t(errorKey)}</Text> : null}
      {proError ? (
        <Button label={t('paywall.open')} onPress={() => router.push('/(app)/paywall')} />
      ) : null}

      {preview ? (
        <View style={styles.card}>
          <Text style={styles.cardTitle} numberOfLines={1}>
            {preview.title}
          </Text>
          <Text style={styles.cardMeta}>
            {t(`ride.status.${preview.status}`)} · {t('join.members', { n: preview.member_count })}
          </Text>
        </View>
      ) : null}

      <View style={styles.submit}>
        <Button
          label={t('join.submit')}
          onPress={onJoin}
          loading={busy}
          disabled={!preview}
        />
      </View>

      <View style={styles.divider}>
        <View style={styles.rule} />
        <Text style={styles.or}>{t('join.or')}</Text>
        <View style={styles.rule} />
      </View>

      {permission?.granted ? (
        <View style={styles.camera}>
          <CameraView
            style={StyleSheet.absoluteFill}
            facing="back"
            barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
            onBarcodeScanned={({ data }) => onScanned(data)}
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

      <Text style={styles.scanHint}>{t('join.scanHint')}</Text>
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
  hint: {
    color: colors.muted,
    fontFamily: fonts.mono,
    fontSize: 12,
    lineHeight: 17,
    marginTop: space.sm,
  },
  error: {
    color: colors.danger,
    fontFamily: fonts.sans,
    fontSize: type.caption,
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
    marginTop: space.md,
  },
  divider: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    marginVertical: space.lg,
  },
  rule: {
    flex: 1,
    height: 1,
    backgroundColor: colors.border,
  },
  or: {
    color: colors.muted,
    fontFamily: fonts.mono,
    fontSize: 11,
  },
  camera: {
    height: 220,
    borderRadius: radius.lg,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cameraOff: {
    height: 220,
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
    width: 140,
    height: 140,
    borderRadius: radius.md,
    borderWidth: 2,
    borderColor: colors.accent,
  },
  scanHint: {
    color: colors.muted,
    fontFamily: fonts.sans,
    fontSize: 13,
    lineHeight: 19,
    marginTop: space.md,
  },
});
