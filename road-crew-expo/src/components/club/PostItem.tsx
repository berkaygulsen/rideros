import { Alert, Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { Button } from '@/components/ui/Button';
import type { ClubPost } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { colors, radius, space, type } from '@/theme/tokens';

type PostItemProps = {
  post: ClubPost;
  selfId: string;
  canModerate: boolean;
  onOpenRide: (rideId: string) => void;
  onPin: (post: ClubPost) => void;
  onDelete: (post: ClubPost) => void;
};

export function PostItem({
  post,
  selfId,
  canModerate,
  onOpenRide,
  onPin,
  onDelete,
}: PostItemProps) {
  const { t, i18n } = useTranslation();
  const mine = post.author?.user_id === selfId;
  const name = post.author?.display_name || post.author?.username || t('club.post.someone');

  if (post.deleted) {
    // The post keeps its place so the conversation still reads in order.
    return (
      <View style={[styles.post, styles.removed]}>
        <Text style={styles.removedLabel}>{t('club.post.removed')}</Text>
      </View>
    );
  }

  const actions = () => {
    const buttons: { text: string; style?: 'destructive' | 'cancel'; onPress?: () => void }[] = [];
    if (canModerate) {
      buttons.push({
        text: post.pinned_at ? t('club.post.unpin') : t('club.post.pin'),
        onPress: () => onPin(post),
      });
    }
    if (mine || canModerate) {
      buttons.push({
        text: t('club.post.delete'),
        style: 'destructive',
        onPress: () => onDelete(post),
      });
    }
    if (buttons.length === 0) {
      return;
    }
    buttons.push({ text: t('common.cancel'), style: 'cancel' });
    Alert.alert(name, post.body || '', buttons);
  };

  return (
    <Pressable onLongPress={actions} style={styles.post}>
      <View style={styles.header}>
        <View style={styles.avatar}>
          <Text style={styles.avatarLabel}>{name.slice(0, 2).toUpperCase()}</Text>
        </View>
        <Text style={styles.name} numberOfLines={1}>
          {name}
        </Text>
        {post.pinned_at ? <Text style={styles.pin}>{t('club.post.pinned')}</Text> : null}
        <Text style={styles.time}>{formatDateTime(post.created_at, i18n.language)}</Text>
      </View>

      {post.body ? (
        <Text style={styles.body}>
          {post.body}
          {post.edited_at ? <Text style={styles.edited}> · {t('club.post.edited')}</Text> : null}
        </Text>
      ) : null}

      {(post.attachments ?? []).map((attachment) => (
        <Image
          key={attachment.url}
          source={{ uri: attachment.url }}
          style={styles.photo}
          resizeMode="cover"
          accessibilityIgnoresInvertColors
        />
      ))}

      {post.ride ? (
        <View style={styles.ride}>
          <Text style={styles.rideLabel}>{t('club.post.rideLabel')}</Text>
          <Text style={styles.rideTitle}>{post.ride.title}</Text>
          <Text style={styles.rideMeta}>
            {post.ride.starts_at
              ? formatDateTime(post.ride.starts_at, i18n.language)
              : t('createRide.noTime')}
            {' · '}
            {t(`ride.status.${post.ride.status}`)}
          </Text>
          <Button
            label={
              post.ride.status === 'ended' || post.ride.status === 'cancelled'
                ? t('club.post.rideClosed')
                : t('club.post.joinRide')
            }
            variant="secondary"
            disabled={post.ride.status === 'ended' || post.ride.status === 'cancelled'}
            onPress={() => post.ride && onOpenRide(post.ride.id)}
          />
        </View>
      ) : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  post: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: space.md,
    gap: space.sm,
  },
  removed: {
    backgroundColor: 'transparent',
    borderStyle: 'dashed',
  },
  removedLabel: {
    color: colors.muted,
    fontSize: type.caption,
    fontStyle: 'italic',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
  },
  avatar: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: colors.surfaceRaised,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarLabel: {
    color: colors.text,
    fontSize: 12,
    fontWeight: '800',
  },
  name: {
    flex: 1,
    color: colors.text,
    fontSize: type.caption,
    fontWeight: '700',
  },
  pin: {
    color: colors.accent,
    fontSize: type.caption,
    fontWeight: '700',
  },
  time: {
    color: colors.muted,
    fontSize: type.caption,
  },
  body: {
    color: colors.text,
    fontSize: type.body,
    lineHeight: 26,
  },
  edited: {
    color: colors.muted,
    fontSize: type.caption,
  },
  photo: {
    width: '100%',
    aspectRatio: 4 / 3,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceRaised,
  },
  ride: {
    backgroundColor: colors.surfaceRaised,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.accent,
    padding: space.md,
    gap: space.xs,
  },
  rideLabel: {
    color: colors.accent,
    fontSize: type.caption,
    fontWeight: '800',
  },
  rideTitle: {
    color: colors.text,
    fontSize: type.body,
    fontWeight: '700',
  },
  rideMeta: {
    color: colors.muted,
    fontSize: type.caption,
    marginBottom: space.sm,
  },
});
