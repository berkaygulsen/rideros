import { useCallback, useState } from 'react';
import { Alert, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { InviteCard } from '@/components/ride/InviteCard';
import { Button } from '@/components/ui/Button';
import { Screen } from '@/components/ui/Screen';
import { ScreenHeader } from '@/components/ui/ScreenHeader';
import {
  atLeast,
  banClubMember,
  getClub,
  getClubInvite,
  leaveClub,
  listClubMembers,
  rotateClubInvite,
  setClubRole,
  type ClubDetail,
  type ClubMember,
  type ClubRole,
} from '@/lib/api';
import { rideErrorKey } from '@/lib/ride-errors';
import { requireToken } from '@/lib/session';
import { useAuthStore } from '@/store/auth';
import { colors, fonts, radius, space, type } from '@/theme/tokens';

export default function ClubMembersScreen() {
  const { t } = useTranslation();
  const { id } = useLocalSearchParams<{ id: string }>();
  const selfId = useAuthStore((state) => state.user?.id ?? '');

  const [club, setClub] = useState<ClubDetail | null>(null);
  const [members, setMembers] = useState<ClubMember[]>([]);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const token = await requireToken();
      const [detail, list] = await Promise.all([getClub(token, id), listClubMembers(token, id)]);
      setClub(detail);
      setMembers(list.members);
      setErrorKey(null);
    } catch (error) {
      setErrorKey(rideErrorKey(error));
    }
  }, [id]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  const isOwner = club?.role === 'owner';
  const canModerate = atLeast(club?.role, 'moderator');

  const run = (userId: string, action: () => Promise<unknown>) => {
    setBusyId(userId);
    setErrorKey(null);
    void (async () => {
      try {
        await action();
        await load();
      } catch (error) {
        setErrorKey(rideErrorKey(error));
      } finally {
        setBusyId(null);
      }
    })();
  };

  const manage = (member: ClubMember) => {
    const buttons: { text: string; style?: 'destructive' | 'cancel'; onPress?: () => void }[] = [];
    if (isOwner) {
      const promotions: ClubRole[] = ['owner', 'moderator', 'member'];
      for (const role of promotions) {
        if (role !== member.role) {
          buttons.push({
            text: t('club.member.makeRole', { role: t(`club.role.${role}`) }),
            onPress: () =>
              run(member.user_id, async () =>
                setClubRole(await requireToken(), id, member.user_id, role),
              ),
          });
        }
      }
    }
    if (canModerate && member.user_id !== selfId) {
      buttons.push({
        text: t('club.member.ban'),
        style: 'destructive',
        onPress: () =>
          run(member.user_id, async () => banClubMember(await requireToken(), id, member.user_id)),
      });
    }
    if (buttons.length === 0) {
      return;
    }
    buttons.push({ text: t('common.cancel'), style: 'cancel' });
    Alert.alert(member.display_name || member.username, t(`club.role.${member.role}`), buttons);
  };

  const onLeave = () => {
    Alert.alert(t('club.member.leave'), t('club.member.leaveBody'), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('club.member.leave'),
        style: 'destructive',
        onPress: () =>
          void (async () => {
            try {
              await leaveClub(await requireToken(), id);
              router.replace('/(app)/(tabs)/clubs');
            } catch (error) {
              setErrorKey(rideErrorKey(error));
            }
          })(),
      },
    ]);
  };

  const loadInvite = useCallback((token: string) => getClubInvite(token, id), [id]);
  const rotate = useCallback((token: string) => rotateClubInvite(token, id), [id]);

  return (
    <Screen>
      <ScreenHeader
        title={t('club.member.title')}
        subtitle={t('club.member.counts', {
          n: members.length,
          owners: members.filter((m) => m.role === 'owner').length,
          moderators: members.filter((m) => m.role === 'moderator').length,
        })}
      />

      {errorKey ? <Text style={styles.error}>{t(errorKey)}</Text> : null}

      <FlatList
        data={members}
        keyExtractor={(item) => item.user_id}
        contentContainerStyle={styles.list}
        ListHeaderComponent={
          <View style={styles.invite}>
            <InviteCard load={loadInvite} rotate={canModerate ? rotate : undefined} />
          </View>
        }
        renderItem={({ item }) => (
          <Pressable
            accessibilityRole="button"
            disabled={busyId === item.user_id}
            onPress={() => manage(item)}
            style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
          >
            <View style={styles.avatar}>
              <Text style={styles.avatarLabel}>
                {(item.display_name || item.username).slice(0, 2).toUpperCase()}
              </Text>
            </View>
            <View style={styles.rowText}>
              <Text style={styles.name} numberOfLines={1}>
                {item.display_name || item.username}
                {item.user_id === selfId ? ` · ${t('ride.members.you')}` : ''}
              </Text>
              <Text style={[styles.meta, item.role !== 'member' && styles.metaRank]}>
                {t(`club.role.${item.role}`).toLocaleUpperCase('tr')}
                {' · '}
                {t('respect.short', { n: item.respect }).toLocaleUpperCase('tr')}
                {item.novice ? ` · ${t('board.novice').toLocaleUpperCase('tr')}` : ''}
              </Text>
              {/* The badges on the roster, because "went to somebody's SOS"
                  is worth knowing about a person before you ride with them,
                  and a number of kilometres is not. */}
              {item.badges.length > 0 ? (
                <Text style={styles.badges} numberOfLines={1}>
                  {item.badges.map((b) => t(`respect.badge.${b}.name`)).join(' · ')}
                </Text>
              ) : null}
            </View>
            {canModerate || isOwner ? <Text style={styles.more}>⋯</Text> : null}
          </Pressable>
        )}
        ListFooterComponent={
          <View style={styles.footer}>
            <Button label={t('club.member.leave')} variant="ghost" onPress={onLeave} />
          </View>
        }
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  list: {
    gap: space.sm,
    paddingBottom: space.lg,
  },
  invite: {
    marginBottom: space.md,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    minHeight: 56,
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    paddingVertical: space.sm,
    paddingHorizontal: 12,
  },
  more: {
    width: 44,
    height: 44,
    textAlign: 'center',
    textAlignVertical: 'center',
    lineHeight: 44,
    borderRadius: radius.sm,
    backgroundColor: colors.surfaceRaised,
    borderWidth: 1,
    borderColor: colors.border,
    color: colors.text,
    fontFamily: fonts.mono,
    fontSize: 16,
    overflow: 'hidden',
  },
  rowPressed: {
    backgroundColor: colors.surfaceRaised,
  },
  avatar: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: colors.surfaceRaised,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarLabel: {
    color: colors.muted,
    fontFamily: fonts.monoMedium,
    fontSize: 13,
  },
  rowText: {
    flex: 1,
    gap: 2,
  },
  name: {
    color: colors.text,
    fontFamily: fonts.sansBold,
    fontSize: 14,
  },
  meta: {
    color: colors.muted,
    fontFamily: fonts.mono,
    fontSize: 11,
    letterSpacing: 0.9,
  },
  badges: {
    color: colors.accent,
    fontFamily: fonts.sans,
    fontSize: 12,
  },
  // Owners and moderators read as rank, not as a grey caption.
  metaRank: {
    color: colors.text,
  },
  footer: {
    paddingTop: space.lg,
  },
  error: {
    color: colors.danger,
    fontSize: type.caption,
    marginBottom: space.sm,
  },
});
