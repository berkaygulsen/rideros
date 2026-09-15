import { Alert, Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { Button } from '@/components/ui/Button';
import type { ClubPost } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { colors, fonts, radius, space, type } from '@/theme/tokens';

type PostItemProps = {
  post: ClubPost;
  selfId: string;
  canModerate: boolean;
  onOpenRide: (rideId: string) => void;
  /** Opens the post on its own, where the comments live. */
  onOpen: (post: ClubPost) => void;
  onPin: (post: ClubPost) => void;
  onDelete: (post: ClubPost) => void;
};

export function PostItem({
  post,
  selfId,
  canModerate,
  onOpenRide,
  onOpen,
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
    <Pressable onPress={() => onOpen(post)} onLongPress={actions} style={styles.post}>
      <View style={styles.avatar}>
        <Text style={styles.avatarLabel}>{name.slice(0, 2).toLocaleUpperCase('tr')}</Text>
      </View>

      <View style={styles.column}>
        <View style={styles.header}>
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

        {post.like_count > 0 || post.comment_count > 0 ? (
          <Text style={styles.stats}>
            {t('club.post.stats', { likes: post.like_count, comments: post.comment_count })}
          </Text>
        ) : null}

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
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  post: {
    flexDirection: 'row',
    gap: space.md,
  },
  removed: {
    paddingVertical: space.sm,
  },
  removedLabel: {
    color: colors.muted,
    fontFamily: fonts.sans,
    fontSize: type.caption,
    fontStyle: 'italic',
  },
  avatar: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: colors.surfaceRaised,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarLabel: {
    color: colors.muted,
    fontFamily: fonts.monoMedium,
    fontSize: 12,
  },
  column: {
    flex: 1,
    minWidth: 0,
    gap: 6,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: space.sm,
  },
  name: {
    color: colors.text,
    fontFamily: fonts.sansBold,
    fontSize: 14,
  },
  pin: {
    paddingVertical: 3,
    paddingHorizontal: 6,
    borderRadius: 4,
    backgroundColor: colors.surfaceRaised,
    color: colors.accent,
    fontFamily: fonts.mono,
    fontSize: 10,
    letterSpacing: 0.8,
    overflow: 'hidden',
  },
  time: {
    marginLeft: 'auto',
    color: colors.muted,
    fontFamily: fonts.mono,
    fontSize: 11,
  },
  // A bordered bubble rather than bare text: it separates one rider's words
  // from the next without a divider line for every post.
  body: {
    padding: space.sm + 4,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    color: colors.text,
    fontFamily: fonts.sans,
    fontSize: 14,
    lineHeight: 20,
  },
  edited: {
    color: colors.muted,
    fontFamily: fonts.sans,
    fontSize: 12,
  },
  stats: {
    color: colors.muted,
    fontFamily: fonts.mono,
    fontSize: 12,
  },
  photo: {
    width: '100%',
    height: 160,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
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
    fontFamily: fonts.monoMedium,
    fontSize: 11,
    letterSpacing: 1.5,
  },
  rideTitle: {
    color: colors.text,
    fontFamily: fonts.sansBold,
    fontSize: type.body,
  },
  rideMeta: {
    color: colors.muted,
    fontFamily: fonts.sans,
    fontSize: type.caption,
    marginBottom: space.sm,
  },
});
