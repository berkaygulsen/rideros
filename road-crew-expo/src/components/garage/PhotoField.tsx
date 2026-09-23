import { useState } from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { useTranslation } from 'react-i18next';

import { Overline } from '@/components/ui/ScreenHeader';
import { uploadBikeMedia } from '@/lib/api';
import { rideErrorKey } from '@/lib/ride-errors';
import { requireToken } from '@/lib/session';
import { colors, fonts, hitTarget, radius, space } from '@/theme/tokens';

type PhotoFieldProps = {
  label: string;
  bikeId: string;
  /** The stored URL, or null when there is no photo yet. */
  value: string | null;
  onChange: (url: string | null) => void;
};

/**
 * One photo: the bike itself, or the invoice for a service. Both go through
 * the same route on the server, and both are a single tap here — a rider
 * standing at a service counter with the receipt in one hand has one hand.
 */
export function PhotoField({ label, bikeId, value, onChange }: PhotoFieldProps) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [errorKey, setErrorKey] = useState<string | null>(null);

  const pick = () => {
    void (async () => {
      // Expo asks for permission itself and returns cancelled if refused.
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        quality: 0.7,
        allowsMultipleSelection: false,
      });
      if (result.canceled || !result.assets[0]) {
        return;
      }
      const asset = result.assets[0];
      setBusy(true);
      setErrorKey(null);
      try {
        const uploaded = await uploadBikeMedia(await requireToken(), bikeId, {
          uri: asset.uri,
          mime: asset.mimeType ?? 'image/jpeg',
          name: asset.fileName ?? 'photo.jpg',
        });
        onChange(uploaded.url);
      } catch (error) {
        setErrorKey(rideErrorKey(error));
      } finally {
        setBusy(false);
      }
    })();
  };

  return (
    <View style={styles.wrap}>
      <Overline>{label}</Overline>
      <View style={styles.row}>
        {value ? <Image source={{ uri: value }} style={styles.preview} /> : null}
        <View style={styles.actions}>
          <Pressable
            accessibilityRole="button"
            disabled={busy}
            onPress={pick}
            style={({ pressed }) => [styles.button, pressed && styles.buttonPressed]}
          >
            <Text style={styles.buttonLabel}>
              {busy
                ? t('common.loading')
                : t(value ? 'garage.changePhoto' : 'garage.addPhoto')}
            </Text>
          </Pressable>
          {value ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => onChange(null)}
              style={({ pressed }) => [styles.button, pressed && styles.buttonPressed]}
            >
              <Text style={styles.removeLabel}>{t('garage.removePhoto')}</Text>
            </Pressable>
          ) : null}
        </View>
      </View>
      {errorKey ? <Text style={styles.error}>{t(errorKey)}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    gap: space.sm,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
  },
  preview: {
    width: 88,
    height: 88,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceRaised,
  },
  actions: {
    flex: 1,
    gap: space.sm,
  },
  button: {
    minHeight: hitTarget,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  buttonPressed: {
    borderColor: colors.accent,
  },
  buttonLabel: {
    color: colors.text,
    fontFamily: fonts.sans,
    fontSize: 15,
  },
  removeLabel: {
    color: colors.danger,
    fontFamily: fonts.sans,
    fontSize: 15,
  },
  error: {
    color: colors.danger,
    fontFamily: fonts.sans,
    fontSize: 14,
  },
});
