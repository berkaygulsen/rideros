import { useCallback, useMemo, useRef, useState } from 'react';
import {
  Alert,
  FlatList,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Composer } from '@/components/club/Composer';
import { PostItem } from '@/components/club/PostItem';
import { Button } from '@/components/ui/Button';
import { goBack } from '@/components/ui/ScreenHeader';
import { useClubSocket } from '@/hooks/useClubSocket';
import {
  atLeast,
  createPost,
  deletePost,
  getClub,
  listPinned,
  listPosts,
  pinPost,
  type ClubDetail,
  type ClubPost,
  type PostAttachment,
} from '@/lib/api';
import { rideErrorKey } from '@/lib/ride-errors';
import { requireToken } from '@/lib/session';
import { useAuthStore } from '@/store/auth';
import { colors, fonts, radius, space, type } from '@/theme/tokens';

const PAGE = 40;

export default function ClubScreen() {
  const { t } = useTranslation();
  const { id } = useLocalSearchParams<{ id: string }>();
  const selfId = useAuthStore((state) => state.user?.id ?? '');

  const [club, setClub] = useState<ClubDetail | null>(null);
  const [channelId, setChannelId] = useState<string | null>(null);
  const [posts, setPosts] = useState<ClubPost[]>([]);
  const [pinned, setPinned] = useState<ClubPost[]>([]);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  // True once the feed has reached the first post ever written in the channel.
  const exhausted = useRef(false);

  const canModerate = atLeast(club?.role, 'moderator');
  const channel = club?.channels.find((c) => c.id === channelId) ?? club?.channels[0];
  const paused = club != null && !club.active;
  const canPost = !paused && (channel?.post_policy === 'everyone' || canModerate);

  const loadClub = useCallback(async () => {
    try {
      const detail = await getClub(await requireToken(), id);
      setClub(detail);
      setChannelId((current) =>
        current && detail.channels.some((c) => c.id === current)
          ? current
          : (detail.channels[0]?.id ?? null),
      );
      setErrorKey(null);
    } catch (error) {
      setErrorKey(rideErrorKey(error));
    }
  }, [id]);

  const loadPinned = useCallback(async () => {
    try {
      const { posts: items } = await listPinned(await requireToken(), id);
      setPinned(items);
    } catch {
      // A missing pinned strip is not worth an error banner.
    }
  }, [id]);

  const loadPosts = useCallback(async (target: string) => {
    exhausted.current = false;
    try {
      const { posts: items } = await listPosts(await requireToken(), target, { limit: PAGE });
      setPosts(items);
      exhausted.current = items.length < PAGE;
    } catch (error) {
      setErrorKey(rideErrorKey(error));
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void loadClub();
      void loadPinned();
    }, [loadClub, loadPinned]),
  );

  const activeChannel = channel?.id ?? null;
  useFocusEffect(
    useCallback(() => {
      if (activeChannel) {
        void loadPosts(activeChannel);
      }
    }, [activeChannel, loadPosts]),
  );

  const handlers = useMemo(
    () => ({
      onPost: (post: ClubPost) => {
        setPosts((current) =>
          post.channel_id === activeChannel && !current.some((p) => p.id === post.id)
            ? [post, ...current]
            : current,
        );
      },
      onPostUpdated: (postId: string, body: string) =>
        setPosts((current) =>
          current.map((p) => (p.id === postId ? { ...p, body, edited_at: new Date().toISOString() } : p)),
        ),
      onPostDeleted: (postId: string) => {
        setPosts((current) =>
          current.map((p) =>
            p.id === postId ? { ...p, deleted: true, body: '', attachments: [] } : p,
          ),
        );
        void loadPinned();
      },
      onPostPinned: () => void loadPinned(),
      onClubChanged: () => void loadClub(),
      onClubDeleted: () => {
        Alert.alert(t('club.deletedTitle'), t('club.deletedBody'));
        router.replace('/(app)/(tabs)/clubs');
      },
    }),
    [activeChannel, loadClub, loadPinned, t],
  );

  useClubSocket(id, Boolean(club), handlers);

  const loadOlder = () => {
    const oldest = posts[posts.length - 1];
    if (!activeChannel || !oldest || loadingOlder || exhausted.current) {
      return;
    }
    setLoadingOlder(true);
    void (async () => {
      try {
        const { posts: older } = await listPosts(await requireToken(), activeChannel, {
          before: oldest.created_at,
          limit: PAGE,
        });
        exhausted.current = older.length < PAGE;
        setPosts((current) => [...current, ...older.filter((p) => !current.some((c) => c.id === p.id))]);
      } catch (error) {
        setErrorKey(rideErrorKey(error));
      } finally {
        setLoadingOlder(false);
      }
    })();
  };

  const onSend = async (body: string, attachments: PostAttachment[]) => {
    if (!activeChannel) {
      return;
    }
    const post = await createPost(await requireToken(), activeChannel, { body, attachments });
    // The socket echoes this back, but showing it immediately is what makes
    // the composer feel like a chat rather than a form.
    setPosts((current) => (current.some((p) => p.id === post.id) ? current : [post, ...current]));
  };

  const onPin = (post: ClubPost) => {
    void (async () => {
      try {
        await pinPost(await requireToken(), post.id, post.pinned_at == null);
        await loadPinned();
        setPosts((current) =>
          current.map((p) =>
            p.id === post.id
              ? { ...p, pinned_at: post.pinned_at == null ? new Date().toISOString() : null }
              : p,
          ),
        );
      } catch (error) {
        setErrorKey(rideErrorKey(error));
      }
    })();
  };

  const onDelete = (post: ClubPost) => {
    void (async () => {
      try {
        await deletePost(await requireToken(), post.id);
        setPosts((current) =>
          current.map((p) => (p.id === post.id ? { ...p, deleted: true, body: '', attachments: [] } : p)),
        );
        await loadPinned();
      } catch (error) {
        setErrorKey(rideErrorKey(error));
      }
    })();
  };

  if (!club) {
    return (
      <SafeAreaView style={styles.screen} edges={['top', 'left', 'right']}>
        <Button label={t('common.back')} variant="ghost" onPress={() => goBack()} />
        <Text style={styles.wait}>{errorKey ? t(errorKey) : t('common.loading')}</Text>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.screen} edges={['top', 'left', 'right']}>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <View style={styles.header}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('common.back')}
            onPress={() => goBack()}
            style={styles.back}
          >
            <Text style={styles.backLabel}>←</Text>
          </Pressable>
          <View style={styles.headerText}>
            <Text style={styles.headerTitle} numberOfLines={1}>
              {club.name}
            </Text>
            <Text style={styles.headerMeta} numberOfLines={1}>
              {t('club.members', { n: club.member_count })} ·{' '}
              <Text style={styles.headerRole}>{t(`club.role.${club.role}`)}</Text>
            </Text>
          </View>
          {canModerate ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('club.manage')}
              onPress={() => router.push(`/(app)/clubs/${club.id}/settings`)}
              style={styles.gear}
            >
              <Text style={styles.gearLabel}>⚙</Text>
            </Pressable>
          ) : null}
        </View>

        <View style={styles.actionRow}>
          {canModerate && !paused ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => router.push(`/(app)/clubs/${club.id}/schedule`)}
              style={({ pressed }) => [styles.plan, pressed && styles.planPressed]}
            >
              <Text style={styles.planLabel} numberOfLines={2}>
                {t('club.scheduleRide')}
              </Text>
            </Pressable>
          ) : null}
          <Pressable
            accessibilityRole="button"
            onPress={() => router.push(`/(app)/clubs/${club.id}/board`)}
            style={({ pressed }) => [styles.membersButton, pressed && styles.membersPressed]}
          >
            <Text style={styles.membersLabel}>{t('board.short')}</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            onPress={() => router.push(`/(app)/clubs/${club.id}/members`)}
            style={({ pressed }) => [styles.membersButton, pressed && styles.membersPressed]}
          >
            <Text style={styles.membersLabel}>{t('club.membersShort')}</Text>
          </Pressable>
          {/* The till. Every member can read it, not just the president: a
              club whose balance only one person can see is a club that stops
              believing the number. */}
          <Pressable
            accessibilityRole="button"
            onPress={() => router.push(`/(app)/clubs/${club.id}/credits`)}
            style={({ pressed }) => [styles.membersButton, pressed && styles.membersPressed]}
          >
            <Text style={styles.membersLabel}>{t('till.short')}</Text>
          </Pressable>
        </View>

        <View style={styles.channels}>
          {club.channels.map((item) => (
            <Pressable
              key={item.id}
              accessibilityRole="button"
              accessibilityState={{ selected: item.id === activeChannel }}
              onPress={() => setChannelId(item.id)}
              style={[styles.channel, item.id === activeChannel && styles.channelActive]}
            >
              <Text
                style={[
                  styles.channelLabel,
                  item.id === activeChannel && styles.channelLabelActive,
                ]}
                numberOfLines={1}
              >
                #{item.name}
              </Text>
            </Pressable>
          ))}
        </View>

        {paused ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => router.push('/(app)/paywall')}
            style={styles.paused}
          >
            <Text style={styles.pausedTitle}>{t('club.paused.title')}</Text>
            <Text style={styles.pausedBody}>
              {t(club.role === 'owner' ? 'club.paused.owner' : 'club.paused.member')}
            </Text>
          </Pressable>
        ) : null}

        {pinned.length > 0 ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => router.push(`/(app)/posts/${pinned[0].id}`)}
            style={styles.pinnedBar}
          >
            <View style={styles.pinnedMark} />
            <View style={styles.pinnedText}>
              <Text style={styles.pinnedLabel}>{t('club.post.pinnedOverline')}</Text>
              <Text style={styles.pinnedBody} numberOfLines={2}>
                {pinned[0].body || pinned[0].ride?.title || t('club.post.photo')}
              </Text>
            </View>
          </Pressable>
        ) : null}

        {errorKey ? <Text style={styles.error}>{t(errorKey)}</Text> : null}

        <FlatList
          data={posts}
          keyExtractor={(item) => item.id}
          inverted
          contentContainerStyle={styles.feed}
          onEndReachedThreshold={0.4}
          onEndReached={loadOlder}
          ListEmptyComponent={<Text style={styles.empty}>{t('club.feedEmpty')}</Text>}
          renderItem={({ item }) => (
            <PostItem
              post={item}
              selfId={selfId}
              canModerate={canModerate}
              onOpenRide={(rideId) => router.push(`/(app)/ride/${rideId}`)}
              onOpen={(target) => router.push(`/(app)/posts/${target.id}`)}
              onPin={onPin}
              onDelete={onDelete}
            />
          )}
        />

        <Composer
          clubId={club.id}
          canPost={Boolean(canPost)}
          closedReason={paused ? 'club.paused.composer' : undefined}
          onSend={onSend}
        />
      </KeyboardAvoidingView>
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
  header: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: space.md,
    paddingHorizontal: space.md,
    paddingTop: space.sm,
  },
  back: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.sm,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  backLabel: {
    color: colors.text,
    fontFamily: fonts.sans,
    fontSize: 20,
    lineHeight: 22,
  },
  headerText: {
    flex: 1,
    minWidth: 0,
    gap: space.xs,
  },
  headerTitle: {
    color: colors.text,
    fontFamily: fonts.sansBold,
    fontSize: type.title,
    letterSpacing: -0.5,
  },
  headerMeta: {
    color: colors.muted,
    fontFamily: fonts.sans,
    fontSize: 13,
  },
  headerRole: {
    color: colors.text,
  },
  gear: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: colors.surfaceRaised,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  gearLabel: {
    color: colors.text,
    fontFamily: fonts.mono,
    fontSize: 16,
  },
  actionRow: {
    flexDirection: 'row',
    gap: space.sm,
    paddingHorizontal: space.md,
    paddingTop: space.md,
  },
  plan: {
    flex: 1,
    minHeight: 56,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: space.sm,
    borderRadius: radius.md,
    backgroundColor: colors.accent,
  },
  planPressed: {
    backgroundColor: colors.accentPressed,
  },
  planLabel: {
    color: colors.bg,
    fontFamily: fonts.sansBold,
    fontSize: 14,
    textAlign: 'center',
  },
  membersButton: {
    minHeight: 56,
    paddingHorizontal: space.md,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  membersPressed: {
    borderColor: colors.accent,
  },
  membersLabel: {
    color: colors.text,
    fontFamily: fonts.sansMedium,
    fontSize: 14,
  },
  channels: {
    flexDirection: 'row',
    gap: space.sm,
    paddingHorizontal: space.md,
    paddingVertical: space.md,
  },
  channel: {
    flex: 1,
    minHeight: 56,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  channelActive: {
    backgroundColor: colors.accent,
    borderColor: colors.accent,
  },
  channelLabel: {
    color: colors.muted,
    fontFamily: fonts.monoMedium,
    fontSize: 16,
  },
  channelLabelActive: {
    color: colors.bg,
  },
  pinnedBar: {
    flexDirection: 'row',
    gap: space.md,
    marginHorizontal: space.md,
    marginBottom: space.md,
    paddingVertical: 12,
    paddingHorizontal: space.md,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceRaised,
    borderWidth: 1,
    borderColor: colors.border,
  },
  pinnedMark: {
    width: 8,
    height: 8,
    borderRadius: 2,
    backgroundColor: colors.accent,
    marginTop: 5,
  },
  pinnedText: {
    flex: 1,
    minWidth: 0,
    gap: space.xs,
  },
  pinnedLabel: {
    color: colors.accent,
    fontFamily: fonts.monoMedium,
    fontSize: 11,
    letterSpacing: 1.5,
  },
  pinnedBody: {
    color: colors.text,
    fontFamily: fonts.sans,
    fontSize: 14,
    lineHeight: 20,
  },
  paused: {
    marginHorizontal: space.md,
    marginBottom: space.sm,
    padding: space.md,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceRaised,
    borderWidth: 1,
    borderColor: colors.accent,
    gap: space.xs,
  },
  pausedTitle: {
    color: colors.accent,
    fontSize: type.caption,
    fontWeight: '800',
  },
  pausedBody: {
    color: colors.text,
    fontSize: type.caption,
    lineHeight: 22,
  },
  feed: {
    gap: space.lg,
    paddingHorizontal: space.md,
    paddingBottom: space.md,
    flexGrow: 1,
    justifyContent: 'flex-end',
  },
  empty: {
    color: colors.muted,
    fontSize: type.body,
    textAlign: 'center',
    paddingVertical: space.xxl,
    transform: [{ scaleY: -1 }],
  },
  scheduleRow: {
    paddingHorizontal: space.md,
    paddingBottom: space.sm,
  },
  wait: {
    color: colors.muted,
    fontSize: type.body,
    textAlign: 'center',
    paddingTop: space.xxl,
  },
  error: {
    color: colors.danger,
    fontSize: type.caption,
    textAlign: 'center',
    paddingBottom: space.sm,
  },
});
