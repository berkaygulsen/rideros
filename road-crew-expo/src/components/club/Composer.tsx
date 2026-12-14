import { useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { useTranslation } from 'react-i18next';

import { uploadClubMedia, type PostAttachment } from '@/lib/api';
import { rideErrorKey } from '@/lib/ride-errors';
import { requireToken } from '@/lib/session';
import { colors, hitTarget, radius, space, type } from '@/theme/tokens';

/** The server accepts four; more than that is a gallery, not a message. */
const MAX_ATTACHMENTS = 4;

type ComposerProps = {
  clubId: string;
  /** False in an announcements channel the rider may not post in. */
  canPost: boolean;
  /** Translation key shown instead of the box; defaults to the channel policy. */
  closedReason?: string;
  onSend: (body: string, attachments: PostAttachment[]) => Promise<void>;
};

export function Composer({ clubId, canPost, closedReason, onSend }: ComposerProps) {
  const { t } = useTranslation();
  const [body, setBody] = useState('');
  const [attachments, setAttachments] = useState<PostAttachment[]>([]);
  const [busy, setBusy] = useState(false);
  const [errorKey, setErrorKey] = useState<string | null>(null);

  if (!canPost) {
    return (
      <View style={styles.readOnly}>
        <Text style={styles.readOnlyLabel}>{t(closedReason ?? 'club.composer.readOnly')}</Text>
      </View>
    );
  }

  const pickPhoto = () => {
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
        const uploaded = await uploadClubMedia(await requireToken(), clubId, {
          uri: asset.uri,
          mime: asset.mimeType ?? 'image/jpeg',
          name: asset.fileName ?? 'photo.jpg',
        });
        setAttachments((current) => [...current, uploaded].slice(0, MAX_ATTACHMENTS));
      } catch (error) {
        setErrorKey(rideErrorKey(error));
      } finally {
        setBusy(false);
      }
    })();
  };

  const send = () => {
    const text = body.trim();
    if (!text && attachments.length === 0) {
      return;
    }
    setBusy(true);
    setErrorKey(null);
    void (async () => {
      try {
        await onSend(text, attachments);
        setBody('');
        setAttachments([]);
      } catch (error) {
        setErrorKey(rideErrorKey(error));
      } finally {
        setBusy(false);
      }
    })();
  };

  return (
    <View style={styles.composer}>
      {errorKey ? <Text style={styles.error}>{t(errorKey)}</Text> : null}

      {busy ? (
        <View style={styles.uploading}>
          <ActivityIndicator color={colors.accent} size="small" />
          <Text style={styles.uploadingLabel}>{t('club.composer.uploading')}</Text>
        </View>
      ) : null}

      {attachments.length > 0 ? (
        <View style={styles.previews}>
          {attachments.map((attachment) => (
            <Pressable
              key={attachment.url}
              accessibilityRole="button"
              accessibilityLabel={t('club.composer.removePhoto')}
              onPress={() =>
                setAttachments((current) => current.filter((a) => a.url !== attachment.url))
              }
            >
              <Image
                source={{ uri: attachment.url }}
                style={styles.preview}
                accessibilityIgnoresInvertColors
              />
            </Pressable>
          ))}
        </View>
      ) : null}

      <View style={styles.row}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('club.composer.addPhoto')}
          disabled={busy || attachments.length >= MAX_ATTACHMENTS}
          onPress={pickPhoto}
          style={[styles.iconButton, attachments.length >= MAX_ATTACHMENTS && styles.disabled]}
        >
          <Text style={styles.icon}>+</Text>
        </Pressable>

        <TextInput
          style={styles.input}
          value={body}
          onChangeText={setBody}
          placeholder={t('club.composer.placeholder')}
          placeholderTextColor={colors.muted}
          multiline
          maxLength={4000}
        />

        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('club.composer.send')}
          disabled={busy || (!body.trim() && attachments.length === 0)}
          onPress={send}
          style={[
            styles.iconButton,
            styles.send,
            (busy || (!body.trim() && attachments.length === 0)) && styles.disabled,
          ]}
        >
          <Text style={styles.icon}>↑</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  uploading: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingBottom: space.sm,
  },
  uploadingLabel: {
    color: colors.muted,
    fontSize: type.caption,
  },
  composer: {
    borderTopWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.bg,
    padding: space.sm,
    gap: space.sm,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: space.sm,
  },
  input: {
    flex: 1,
    minHeight: hitTarget,
    maxHeight: 140,
    color: colors.text,
    fontSize: type.body,
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: space.md,
    paddingTop: space.sm,
    paddingBottom: space.sm,
  },
  iconButton: {
    width: hitTarget,
    height: hitTarget,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  send: {
    backgroundColor: colors.accent,
    borderColor: colors.accent,
  },
  disabled: {
    opacity: 0.4,
  },
  icon: {
    color: colors.text,
    fontSize: type.title,
    fontWeight: '800',
  },
  previews: {
    flexDirection: 'row',
    gap: space.sm,
  },
  preview: {
    width: 64,
    height: 64,
    borderRadius: radius.sm,
    backgroundColor: colors.surfaceRaised,
  },
  readOnly: {
    borderTopWidth: 1,
    borderColor: colors.border,
    padding: space.md,
  },
  readOnlyLabel: {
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
