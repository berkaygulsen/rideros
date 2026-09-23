import { useCallback, useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { Screen } from '@/components/ui/Screen';
import { Overline, ScreenHeader } from '@/components/ui/ScreenHeader';
import {
  getClubTill,
  grantClubPro,
  listClubMembers,
  type ClubMember,
  type ClubTill,
} from '@/lib/api';
import { rideErrorKey } from '@/lib/ride-errors';
import { requireToken } from '@/lib/session';
import { colors, fonts, hitTarget, radius, space, type } from '@/theme/tokens';

/**
 * The club's till.
 *
 * Credit, not cash, and the screen says why in one line: a commission paid to
 * a club president is an invoice and a tax filing their club has never had to
 * make, over a couple of hundred lira. Credit that becomes Pro for the club's
 * own members is worth more to them and is nobody's taxable income.
 *
 * There is no separate affiliate code. The code on this screen is the club's
 * ordinary invite code, the one already on the poster and in the WhatsApp
 * group -- a club that has to hand out two codes hands out the wrong one.
 *
 * Every member can read it. A till whose spending only the president can see
 * is a till the club stops trusting.
 */
export default function ClubCreditsScreen() {
  const { t } = useTranslation();
  const { id } = useLocalSearchParams<{ id: string }>();

  const [till, setTill] = useState<ClubTill | null>(null);
  const [members, setMembers] = useState<ClubMember[]>([]);
  const [errorKey, setErrorKey] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const token = await requireToken();
      const [loaded, roster] = await Promise.all([
        getClubTill(token, id),
        listClubMembers(token, id).catch(() => ({ members: [] as ClubMember[] })),
      ]);
      setTill(loaded);
      setMembers(roster.members);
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

  const onGrant = (member: ClubMember) => {
    if (!till) {
      return;
    }
    Alert.alert(
      t('till.grantTitle', { name: member.display_name || member.username }),
      t('till.grantBody', { n: till.per_pro_month }),
      [
        { text: t('common.cancel'), style: 'cancel' },
        {
          text: t('till.grantConfirm'),
          onPress: () => {
            void (async () => {
              try {
                setTill(await grantClubPro(await requireToken(), id, member.user_id, 1));
                setErrorKey(null);
              } catch (error) {
                setErrorKey(rideErrorKey(error));
              }
            })();
          },
        },
      ],
    );
  };

  if (!till) {
    return (
      <Screen scroll>
        <ScreenHeader title={t('till.title')} />
        <Text style={styles.hint}>{errorKey ? t(errorKey) : t('common.loading')}</Text>
      </Screen>
    );
  }

  const affordable = Math.floor(till.balance / till.per_pro_month);
  const canGrant = affordable > 0;

  return (
    <Screen scroll>
      <ScreenHeader title={t('till.title')} subtitle={t('till.subtitle')} />

      <View style={styles.card}>
        <Text style={styles.balance}>{t('till.balance', { n: till.balance })}</Text>
        <Text style={styles.line}>
          {t('till.worth', { n: affordable, cost: till.per_pro_month })}
        </Text>
        <Text style={styles.line}>
          {t('till.thisMonth', { n: till.earned_this_month, cap: till.monthly_cap })}
        </Text>
      </View>

      <Text style={styles.hint}>{t('till.whyCredit')}</Text>

      <View style={styles.section}>
        <Overline>{t('till.codeOverline')}</Overline>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('till.copyCode')}
          onPress={() => void Clipboard.setStringAsync(till.link)}
          style={styles.codeBox}
        >
          <Text style={styles.code}>{till.code}</Text>
          <Text style={styles.line}>{till.link}</Text>
        </Pressable>
        <Text style={styles.hint}>{t('till.codeExplainer', { n: till.per_join })}</Text>
      </View>

      <View style={styles.section}>
        <Overline>{t('till.spendOverline')}</Overline>
        <Text style={styles.hint}>
          {canGrant ? t('till.spendExplainer') : t('till.notEnough', { n: till.per_pro_month })}
        </Text>
        {members.map((member) => (
          <Pressable
            key={member.user_id}
            accessibilityRole="button"
            disabled={!canGrant}
            onPress={() => onGrant(member)}
            style={[styles.row, !canGrant && styles.rowOff]}
          >
            <Text style={styles.name} numberOfLines={1}>
              {member.display_name || member.username}
            </Text>
            <Text style={styles.action}>{canGrant ? t('till.give') : '—'}</Text>
          </Pressable>
        ))}
      </View>

      <View style={styles.section}>
        <Overline>{t('till.ledgerOverline')}</Overline>
        {till.events.length === 0 ? (
          <Text style={styles.hint}>{t('till.noLedger')}</Text>
        ) : (
          till.events.map((event) => (
            <View key={event.id} style={styles.ledgerRow}>
              <Text style={styles.ledgerText} numberOfLines={1}>
                {t(`till.kind.${event.kind}`)}
                {event.username ? ` · ${event.username}` : ''}
              </Text>
              <Text style={[styles.delta, event.delta < 0 && styles.deltaOut]}>
                {event.delta > 0 ? `+${event.delta}` : event.delta}
              </Text>
            </View>
          ))
        )}
      </View>

      {errorKey ? <Text style={styles.error}>{t(errorKey)}</Text> : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  card: {
    gap: space.xs,
    padding: space.md,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  balance: {
    color: colors.accent,
    fontFamily: fonts.monoMedium,
    fontSize: type.display,
  },
  line: {
    color: colors.muted,
    fontFamily: fonts.sans,
    fontSize: type.caption,
    lineHeight: 20,
  },
  section: {
    marginTop: space.lg,
    gap: space.sm,
  },
  codeBox: {
    gap: space.xs,
    padding: space.md,
    minHeight: hitTarget,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceRaised,
    borderWidth: 1,
    borderColor: colors.border,
  },
  code: {
    color: colors.text,
    fontFamily: fonts.monoMedium,
    fontSize: type.title,
    letterSpacing: 2,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.md,
    minHeight: hitTarget,
    paddingHorizontal: space.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
  },
  rowOff: {
    opacity: 0.5,
  },
  name: {
    flex: 1,
    color: colors.text,
    fontFamily: fonts.sansMedium,
    fontSize: 15,
  },
  action: {
    color: colors.accent,
    fontFamily: fonts.sansBold,
    fontSize: 14,
  },
  ledgerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.md,
    paddingVertical: space.sm,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  ledgerText: {
    flex: 1,
    color: colors.muted,
    fontFamily: fonts.sans,
    fontSize: 13,
  },
  delta: {
    color: colors.success,
    fontFamily: fonts.monoMedium,
    fontSize: 13,
  },
  deltaOut: {
    color: colors.accent,
  },
  hint: {
    color: colors.muted,
    fontFamily: fonts.sans,
    fontSize: type.caption,
    lineHeight: 19,
    marginTop: space.sm,
  },
  error: {
    color: colors.danger,
    fontFamily: fonts.sans,
    fontSize: type.caption,
    marginTop: space.md,
  },
});
