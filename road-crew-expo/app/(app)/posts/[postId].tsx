import { useCallback, useState } from 'react';
import {
  Alert,
  Image,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ReportSheet } from '@/components/club/ReportSheet';
import { goBack, Overline } from '@/components/ui/ScreenHeader';
import { deletePost, getPost, pinPost, type ClubPost } from '@/lib/api';
import {
  createComment,
  deleteComment,
  likePost,
  listComments,
  unlikePost,
  MAX_COMMENT_LENGTH,
  type ClubComment,
} from '@/lib/club-social';
import { formatDateTime } from '@/lib/format';
import { blockUser, type ReportTargetKind } from '@/lib/moderation';
import { rideErrorKey } from '@/lib/ride-errors';
import { requireToken } from '@/lib/session';
import { useAuthStore } from '@/store/auth';
import { colors, fonts, radius, space, type } from '@/theme/tokens';

export default function PostScreen() {
  const { t, i18n } = useTranslation();
  const { postId } = useLocalSearchParams<{ postId: string }>();
  const selfId = useAuthStore((state) => state.user?.id ?? '');

  const [post, setPost] = useState<ClubPost | null>(null);
  const [comments, setComments] = useState<ClubComment[]>([]);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [reporting, setReporting] = useState<{ kind: ReportTargetKind; id: string } | null>(null);
  const [errorKey, setErrorKey] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const token = await requireToken();
      const [loaded, thread] = await Promise.all([
        getPost(token, postId),
        listComments(token, postId),
      ]);
      setPost(loaded);
      setComments(thread.comments);
      setErrorKey(null);
    } catch (error) {
      setErrorKey(rideErrorKey(error));
    }
  }, [postId]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  const onToggleLike = () => {
    if (!post) {
      return;
    }
    const wasLiked = post.liked;
    // Move the counter first: a like that waits for the network feels broken.
    setPost({
      ...post,
      liked: !wasLiked,
      like_count: post.like_count + (wasLiked ? -1 : 1),
    });
    void (async () => {
      try {
        const token = await requireToken();
        const social = wasLiked ? await unlikePost(token, postId) : await likePost(token, postId);
        setPost((current) =>
          current
            ? { ...current, liked: social.liked, like_count: social.like_count }
            : current,
        );
      } catch (error) {
        setErrorKey(rideErrorKey(error));
        void load();
      }
    })();
  };

  const onSend = () => {
    const body = draft.trim();
    if (body.length === 0) {
      return;
    }
    setBusy(true);
    void (async () => {
      try {
        const comment = await createComment(await requireToken(), postId, body);
        setComments((current) => [...current, comment]);
        setPost((current) =>
          current ? { ...current, comment_count: current.comment_count + 1 } : current,
        );
        setDraft('');
        setErrorKey(null);
      } catch (error) {
        setErrorKey(rideErrorKey(error));
      } finally {
        setBusy(false);
      }
    })();
  };

  const onCommentLongPress = (comment: ClubComment) => {
    const mine = comment.author?.user_id === selfId;
    if (!mine) {
      Alert.alert(comment.author?.display_name ?? '', comment.body, [
        {
          text: t('report.title'),
          onPress: () => setReporting({ kind: 'comment', id: comment.id }),
        },
        ...(comment.author
          ? [
              {
                text: t('report.block'),
                style: 'destructive' as const,
                onPress: () =>
                  confirmBlock(comment.author!.user_id, comment.author!.display_name),
              },
            ]
          : []),
        { text: t('common.cancel'), style: 'cancel' as const },
      ]);
      return;
    }
    Alert.alert(t('club.post.deleteComment'), comment.body, [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('club.post.delete'),
        style: 'destructive',
        onPress: () =>
          void (async () => {
            try {
              await deleteComment(await requireToken(), comment.id);
              setComments((current) => current.filter((c) => c.id !== comment.id));
              setPost((current) =>
                current
                  ? { ...current, comment_count: Math.max(0, current.comment_count - 1) }
                  : current,
              );
            } catch (error) {
              setErrorKey(rideErrorKey(error));
            }
          })(),
      },
    ]);
  };

  const confirmBlock = (userId: string, name: string) => {
    Alert.alert(t('report.blockTitle', { name }), t('report.blockBody'), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('report.block'),
        style: 'destructive',
        onPress: () =>
          void (async () => {
            try {
              await blockUser(await requireToken(), userId);
              goBack();
            } catch (error) {
              setErrorKey(rideErrorKey(error));
            }
          })(),
      },
    ]);
  };

  const onMenu = () => {
    if (!post) {
      return;
    }
    const mine = post.author?.user_id === selfId;
    Alert.alert(post.author?.display_name ?? '', post.body, [
      {
        text: post.pinned_at ? t('club.post.unpin') : t('club.post.pin'),
        onPress: () =>
          void (async () => {
            try {
              await pinPost(await requireToken(), postId, post.pinned_at == null);
              await load();
            } catch (error) {
              setErrorKey(rideErrorKey(error));
            }
          })(),
      },
      ...(mine
        ? []
        : [
            {
              text: t('report.title'),
              onPress: () => setReporting({ kind: 'post', id: postId }),
            },
            ...(post.author
              ? [
                  {
                    text: t('report.block'),
                    style: 'destructive' as const,
                    onPress: () =>
                      confirmBlock(post.author!.user_id, post.author!.display_name),
                  },
                ]
              : []),
          ]),
      ...(mine
        ? [
            {
              text: t('club.post.delete'),
              style: 'destructive' as const,
              onPress: () =>
                void (async () => {
                  try {
                    await deletePost(await requireToken(), postId);
                    goBack();
                  } catch (error) {
                    setErrorKey(rideErrorKey(error));
                  }
                })(),
            },
          ]
        : []),
      { text: t('common.cancel'), style: 'cancel' },
    ]);
  };

  const name = post?.author?.display_name || post?.author?.username || t('club.post.someone');

  return (
    <SafeAreaView style={styles.screen} edges={['top', 'left', 'right']}>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <View style={styles.bar}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('common.back')}
            onPress={() => goBack()}
            style={styles.barButton}
          >
            <Text style={styles.barLabel}>←</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('club.post.menu')}
            onPress={onMenu}
            style={styles.barButton}
          >
            <Text style={styles.barLabel}>⋯</Text>
          </Pressable>
        </View>

        <ScrollView contentContainerStyle={styles.page} showsVerticalScrollIndicator={false}>
          {errorKey ? <Text style={styles.error}>{t(errorKey)}</Text> : null}

          {post ? (
            <>
              <View style={styles.author}>
                <View style={styles.avatar}>
                  <Text style={styles.avatarLabel}>
                    {name.slice(0, 2).toLocaleUpperCase('tr')}
                  </Text>
                </View>
                <View style={styles.authorText}>
                  <Text style={styles.authorName}>{name}</Text>
                  <Text style={styles.authorMeta}>
                    {formatDateTime(post.created_at, i18n.language)}
                    {post.pinned_at ? ` · ${t('club.post.pinnedShort')}` : ''}
                    {post.edited_at ? ` · ${t('club.post.edited')}` : ''}
                  </Text>
                </View>
              </View>

              {post.body ? <Text style={styles.body}>{post.body}</Text> : null}

              {(post.attachments ?? []).map((attachment) => (
                <Image
                  key={attachment.url}
                  source={{ uri: attachment.url }}
                  style={styles.photo}
                  resizeMode="cover"
                  accessibilityIgnoresInvertColors
                />
              ))}

              <View style={styles.counters}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ selected: post.liked }}
                  onPress={onToggleLike}
                  style={[styles.counter, post.liked && styles.counterOn]}
                >
                  <Text style={[styles.counterLabel, post.liked && styles.counterLabelOn]}>
                    {t('club.post.like')} · {post.like_count}
                  </Text>
                </Pressable>
                <View style={styles.counter}>
                  <Text style={styles.counterLabel}>
                    {t('club.post.comment')} · {post.comment_count}
                  </Text>
                </View>
              </View>

              <View style={styles.thread}>
                <Overline>{t('club.post.comments')}</Overline>
                {comments.length === 0 ? (
                  <Text style={styles.empty}>{t('club.post.noComments')}</Text>
                ) : (
                  comments.map((comment) => (
                    <Pressable
                      key={comment.id}
                      onLongPress={() => onCommentLongPress(comment)}
                      style={styles.comment}
                    >
                      <View style={styles.commentAvatar}>
                        <Text style={styles.commentInitials}>
                          {(comment.author?.display_name || comment.author?.username || '?')
                            .slice(0, 2)
                            .toLocaleUpperCase('tr')}
                        </Text>
                      </View>
                      <View style={styles.commentText}>
                        <Text style={styles.commentName}>
                          {comment.author?.display_name ||
                            comment.author?.username ||
                            t('club.post.someone')}
                        </Text>
                        <Text style={styles.commentBody}>{comment.body}</Text>
                      </View>
                    </Pressable>
                  ))
                )}
              </View>
            </>
          ) : null}
        </ScrollView>

        <View style={styles.composer}>
          <TextInput
            value={draft}
            onChangeText={setDraft}
            placeholder={t('club.post.commentPlaceholder')}
            placeholderTextColor={colors.muted}
            maxLength={MAX_COMMENT_LENGTH}
            multiline
            style={styles.input}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('club.post.send')}
            disabled={busy || draft.trim().length === 0}
            onPress={onSend}
            style={[styles.send, draft.trim().length > 0 && styles.sendOn]}
          >
            <Text style={styles.sendLabel}>↑</Text>
          </Pressable>
        </View>
      </KeyboardAvoidingView>
      <ReportSheet target={reporting} onClose={() => setReporting(null)} />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  flex: {
    flex: 1,
  },
  bar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: space.md,
    paddingTop: space.sm,
  },
  barButton: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.sm,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  barLabel: {
    color: colors.text,
    fontFamily: fonts.mono,
    fontSize: 16,
  },
  page: {
    padding: space.md,
    paddingBottom: space.xl,
  },
  author: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    marginBottom: space.md,
  },
  avatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.surfaceRaised,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarLabel: {
    color: colors.muted,
    fontFamily: fonts.monoMedium,
    fontSize: 13,
  },
  authorText: {
    flex: 1,
    minWidth: 0,
    gap: space.xs,
  },
  authorName: {
    color: colors.text,
    fontFamily: fonts.sansBold,
    fontSize: 16,
  },
  authorMeta: {
    color: colors.muted,
    fontFamily: fonts.mono,
    fontSize: 12,
  },
  body: {
    color: colors.text,
    fontFamily: fonts.sans,
    fontSize: 16,
    lineHeight: 24,
    marginBottom: space.md,
  },
  photo: {
    width: '100%',
    height: 220,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceRaised,
    marginBottom: space.md,
  },
  counters: {
    flexDirection: 'row',
    gap: space.sm,
    marginBottom: space.lg,
  },
  counter: {
    flex: 1,
    minHeight: 56,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  counterOn: {
    borderColor: colors.accent,
    backgroundColor: colors.surfaceRaised,
  },
  counterLabel: {
    color: colors.text,
    fontFamily: fonts.sansMedium,
    fontSize: 14,
  },
  counterLabelOn: {
    color: colors.accent,
    fontFamily: fonts.sansBold,
  },
  thread: {
    gap: space.md,
  },
  comment: {
    flexDirection: 'row',
    gap: space.md,
  },
  commentAvatar: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: colors.surfaceRaised,
    alignItems: 'center',
    justifyContent: 'center',
  },
  commentInitials: {
    color: colors.muted,
    fontFamily: fonts.monoMedium,
    fontSize: 11,
  },
  commentText: {
    flex: 1,
    minWidth: 0,
    gap: space.xs,
  },
  commentName: {
    color: colors.text,
    fontFamily: fonts.sansBold,
    fontSize: 13,
  },
  commentBody: {
    color: colors.muted,
    fontFamily: fonts.sans,
    fontSize: 14,
    lineHeight: 20,
  },
  empty: {
    color: colors.muted,
    fontFamily: fonts.sans,
    fontSize: type.caption,
  },
  composer: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: space.sm,
    padding: space.md,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  input: {
    flex: 1,
    minHeight: 56,
    maxHeight: 120,
    paddingHorizontal: space.md,
    paddingTop: 18,
    paddingBottom: 18,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    color: colors.text,
    fontFamily: fonts.sans,
    fontSize: 14,
  },
  send: {
    width: 56,
    height: 56,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  sendOn: {
    backgroundColor: colors.accent,
    borderColor: colors.accent,
  },
  sendLabel: {
    color: colors.text,
    fontFamily: fonts.mono,
    fontSize: 18,
  },
  error: {
    color: colors.danger,
    fontFamily: fonts.sans,
    fontSize: type.caption,
    marginBottom: space.md,
  },
});
