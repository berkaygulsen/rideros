import { useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { router, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { Button } from '@/components/ui/Button';
import { Screen } from '@/components/ui/Screen';
import { TextField } from '@/components/ui/TextField';
import { getJoinPreview, joinRide, type JoinPreview } from '@/lib/api';
import { CODE_LENGTH, normalizeCode, parseJoinPayload } from '@/lib/join';
import { isProError, rideErrorKey } from '@/lib/ride-errors';
import { requireToken } from '@/lib/session';
import { colors, radius, space, type } from '@/theme/tokens';

export default function JoinRideScreen() {
  const { t } = useTranslation();
  // A deep link lands here with the code already filled in.
  const params = useLocalSearchParams<{ code?: string }>();
  const [code, setCode] = useState(() => normalizeCode(params.code ?? ''));
  const [preview, setPreview] = useState<JoinPreview | null>(null);
  const [scanning, setScanning] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  // A full free ride is not a dead end: the organiser can lift the limit.
  const [proError, setProError] = useState(false);
  const [permission, requestPermission] = useCameraPermissions();
  // A QR code fires onBarcodeScanned many times a second.
  const handled = useRef(false);

  const lookUp = (value: string) => {
    setErrorKey(null);
    setBusy(true);
    void (async () => {
      try {
        setPreview(await getJoinPreview(value));
      } catch (error) {
        setPreview(null);
        setErrorKey(rideErrorKey(error));
      } finally {
        setBusy(false);
      }
    })();
  };

  const onScanned = (raw: string) => {
    if (handled.current) {
      return;
    }
    const scanned = parseJoinPayload(raw);
    if (!scanned) {
      return; // some other QR code; keep the camera looking
    }
    handled.current = true;
    setScanning(false);
    setCode(scanned);
    lookUp(scanned);
  };

  const onScanPress = () => {
    void (async () => {
      const granted = permission?.granted ? permission : await requestPermission();
      if (!granted?.granted) {
        setErrorKey('join.errors.cameraDenied');
        return;
      }
      handled.current = false;
      setErrorKey(null);
      setScanning(true);
    })();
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

  if (scanning) {
    return (
      <View style={styles.scanner}>
        <CameraView
          style={StyleSheet.absoluteFill}
          facing="back"
          barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
          onBarcodeScanned={({ data }) => onScanned(data)}
        />
        <View style={styles.scannerOverlay}>
          <Text style={styles.scannerHint}>{t('join.scanHint')}</Text>
          <Button label={t('common.cancel')} variant="secondary" onPress={() => setScanning(false)} />
        </View>
      </View>
    );
  }

  return (
    <Screen scroll>
      <Button label={t('common.back')} variant="ghost" onPress={() => router.back()} />
      <Text style={styles.title}>{t('join.title')}</Text>
      <Text style={styles.body}>{t('join.body')}</Text>

      <View style={styles.form}>
        <TextField
          label={t('join.code')}
          value={code}
          onChangeText={(value) => {
            setCode(normalizeCode(value));
            setPreview(null);
          }}
          placeholder={t('join.codePlaceholder')}
          autoCapitalize="characters"
          autoComplete="off"
        />
        <Button
          label={t('join.lookUp')}
          variant="secondary"
          onPress={() => lookUp(code)}
          loading={busy && !preview}
          disabled={code.length < CODE_LENGTH}
        />
        <Button label={t('join.scan')} variant="ghost" onPress={onScanPress} />

        {errorKey ? <Text style={styles.error}>{t(errorKey)}</Text> : null}
        {proError ? (
          <Button label={t('paywall.open')} onPress={() => router.push('/(app)/paywall')} />
        ) : null}

        {preview ? (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>{preview.title}</Text>
            <Text style={styles.cardMeta}>
              {t(`ride.status.${preview.status}`)} · {t('join.members', { n: preview.member_count })}
            </Text>
            <Button label={t('join.submit')} onPress={onJoin} loading={busy} />
          </View>
        ) : null}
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
    gap: space.md,
  },
  error: {
    color: colors.danger,
    fontSize: type.caption,
    textAlign: 'center',
  },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: space.lg,
    gap: space.sm,
  },
  cardTitle: {
    color: colors.text,
    fontSize: type.body,
    fontWeight: '800',
  },
  cardMeta: {
    color: colors.muted,
    fontSize: type.caption,
    marginBottom: space.sm,
  },
  scanner: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  scannerOverlay: {
    position: 'absolute',
    left: space.lg,
    right: space.lg,
    bottom: space.xxl,
    gap: space.md,
  },
  scannerHint: {
    color: colors.text,
    fontSize: type.body,
    fontWeight: '700',
    textAlign: 'center',
    backgroundColor: 'rgba(11,13,16,0.8)',
    borderRadius: radius.md,
    padding: space.md,
    overflow: 'hidden',
  },
});
