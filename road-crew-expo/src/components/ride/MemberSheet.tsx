import { useState } from 'react';
import { FlatList, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { Button } from '@/components/ui/Button';
import {
  kickMember,
  setRideDuty,
  setRideLeader,
  transferOwner,
  type Duty,
  type RideDetail,
  type RideMember,
  type RiderState,
  type UnitSystem,
} from '@/lib/api';
import { rollCall } from '@/lib/crew';
import { formatSpeed } from '@/lib/format';
import { rideErrorKey } from '@/lib/ride-errors';
import { requireToken } from '@/lib/session';
import { colors, radius, space, type } from '@/theme/tokens';

type MemberSheetProps = {
  visible: boolean;
  onClose: () => void;
  ride: RideDetail;
  riders: RiderState[];
  selfId: string;
  unit: UnitSystem;
  onChanged: (ride: RideDetail) => void;
  /**
   * Ending or leaving a running ride. The live map has no room for a control
   * this consequential, and the sheet is already where a ride is administered.
   */
  onEnd?: () => void;
  onLeave?: () => void;
};

export function MemberSheet({
  visible,
  onClose,
  ride,
  riders,
  selfId,
  unit,
  onChanged,
  onEnd,
  onLeave,
}: MemberSheetProps) {
  const { t } = useTranslation();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [errorKey, setErrorKey] = useState<string | null>(null);

  const isOwner = ride.owner_id === selfId;
  // Duties are handed out at the roadside by whoever is running the ride,
  // which on a club ride is not always the person whose phone created it.
  const isLeader =
    isOwner || ride.members.some((m) => m.user_id === selfId && m.role === 'leader');
  const joined = ride.members.filter((m) => m.status === 'joined');
  const byId = new Map(riders.map((r) => [r.user_id, r]));
  const leaderId =
    ride.members.find((m) => m.role === 'leader')?.user_id ?? ride.owner_id;
  // Only worth showing before the engines start: once the ride is live the
  // map answers "where is everyone" far better than a check-in does.
  const call = ride.status === 'live' ? null : rollCall(ride.members, leaderId);

  const run = (userId: string, action: (token: string) => Promise<RideDetail>) => {
    setBusyId(userId);
    setErrorKey(null);
    void (async () => {
      try {
        onChanged(await action(await requireToken()));
      } catch (error) {
        setErrorKey(rideErrorKey(error));
      } finally {
        setBusyId(null);
      }
    })();
  };

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose} />
      <View style={styles.sheet}>
        <Text style={styles.title}>{t('ride.members.title', { n: joined.length })}</Text>
        {call ? (
          <Text style={styles.roll}>
            {t('crew.roll.summary', {
              here: call.here,
              enroute: call.enroute,
              unknown: call.unknown,
            })}
          </Text>
        ) : null}
        {errorKey ? <Text style={styles.error}>{t(errorKey)}</Text> : null}

        <FlatList
          data={joined}
          keyExtractor={(member) => member.user_id}
          contentContainerStyle={styles.list}
          renderItem={({ item }) => (
            <MemberRow
              member={item}
              rider={byId.get(item.user_id)}
              roll={call?.rows.find((r) => r.id === item.user_id)}
              unit={unit}
              isSelf={item.user_id === selfId}
              canManage={isOwner && item.user_id !== selfId}
              canAssignDuty={isLeader}
              busy={busyId === item.user_id}
              onSetDuty={(duty) =>
                run(item.user_id, async (token) => {
                  const { members } = await setRideDuty(token, ride.id, item.user_id, duty);
                  return { ...ride, members };
                })
              }
              onMakeLeader={() =>
                run(item.user_id, (token) => setRideLeader(token, ride.id, item.user_id))
              }
              onTransfer={() =>
                run(item.user_id, (token) => transferOwner(token, ride.id, item.user_id))
              }
              onKick={() => run(item.user_id, (token) => kickMember(token, ride.id, item.user_id))}
            />
          )}
        />

        {isOwner && onEnd ? (
          <Button label={t('ride.end')} variant="secondary" onPress={onEnd} />
        ) : null}
        {!isOwner && onLeave ? (
          <Button label={t('ride.leave')} variant="ghost" onPress={onLeave} />
        ) : null}
        <Button label={t('common.close')} variant="secondary" onPress={onClose} />
      </View>
    </Modal>
  );
}

const DUTIES: Duty[] = ['lead', 'sweep', 'marker'];

function MemberRow({
  member,
  rider,
  roll,
  unit,
  isSelf,
  canManage,
  canAssignDuty,
  busy,
  onSetDuty,
  onMakeLeader,
  onTransfer,
  onKick,
}: {
  member: RideMember;
  rider?: RiderState;
  roll?: { state: 'here' | 'enroute' | 'unknown'; etaMin?: number };
  unit: UnitSystem;
  isSelf: boolean;
  canManage: boolean;
  canAssignDuty: boolean;
  busy: boolean;
  onSetDuty: (duty: Duty | null) => void;
  onMakeLeader: () => void;
  onTransfer: () => void;
  onKick: () => void;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  // A rider can open their own row to read it even when they may change
  // nothing in it; the actions below are what is gated, not the tap.
  const expandable = canManage || canAssignDuty;

  return (
    <View style={styles.row}>
      <Pressable
        accessibilityRole="button"
        disabled={!expandable}
        onPress={() => setOpen((v) => !v)}
        style={styles.rowHeader}
      >
        <View
          style={[
            styles.dot,
            rider?.online ? styles.dotOnline : null,
            roll?.state === 'here' ? styles.dotOnline : null,
          ]}
        />
        <View style={styles.rowText}>
          <Text style={styles.name} numberOfLines={1}>
            {member.display_name || member.username}
            {isSelf ? ` · ${t('ride.members.you')}` : ''}
            {member.duty ? ` · ${t(`crew.duty.${member.duty}.short`)}` : ''}
          </Text>
          <Text style={styles.meta}>
            {t(`ride.role.${member.role}`)}
            {roll
              ? ` · ${
                  roll.state === 'enroute' && roll.etaMin != null
                    ? t('crew.roll.eta', { n: roll.etaMin })
                    : t(`crew.roll.state.${roll.state}`)
                }`
              : rider
                ? ` · ${formatSpeed(rider.speed, unit)}`
                : ` · ${t('ride.members.noFix')}`}
          </Text>
        </View>
      </Pressable>

      {open && canAssignDuty ? (
        <View style={styles.duties}>
          {DUTIES.map((duty) => (
            <Button
              key={duty}
              label={t(`crew.duty.${duty}.assign`)}
              variant={member.duty === duty ? 'primary' : 'secondary'}
              loading={busy}
              onPress={() => onSetDuty(member.duty === duty ? null : duty)}
            />
          ))}
        </View>
      ) : null}

      {open && canManage ? (
        <View style={styles.rowActions}>
          <Button
            label={t('ride.members.makeLeader')}
            variant="secondary"
            onPress={onMakeLeader}
            loading={busy}
          />
          <Button
            label={t('ride.members.transfer')}
            variant="secondary"
            onPress={onTransfer}
            loading={busy}
          />
          <Button label={t('ride.members.kick')} variant="ghost" onPress={onKick} loading={busy} />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0,0,0,0.6)',
  },
  sheet: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    maxHeight: '75%',
    backgroundColor: colors.bg,
    borderTopLeftRadius: radius.lg,
    borderTopRightRadius: radius.lg,
    borderTopWidth: 1,
    borderColor: colors.border,
    padding: space.lg,
    gap: space.md,
  },
  title: {
    color: colors.text,
    fontSize: type.title,
    fontWeight: '800',
  },
  list: {
    gap: space.sm,
    paddingBottom: space.md,
  },
  row: {
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: 'hidden',
  },
  rowHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    padding: space.md,
  },
  rowText: {
    flex: 1,
    gap: 2,
  },
  dot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: colors.muted,
  },
  dotOnline: {
    backgroundColor: colors.success,
  },
  name: {
    color: colors.text,
    fontSize: type.body,
    fontWeight: '700',
  },
  meta: {
    color: colors.muted,
    fontSize: type.caption,
  },
  rowActions: {
    gap: space.sm,
    padding: space.md,
    paddingTop: 0,
  },
  error: {
    color: colors.danger,
    fontSize: type.caption,
  },
  roll: {
    color: colors.muted,
    fontSize: type.caption,
  },
  duties: {
    gap: space.sm,
    padding: space.md,
    paddingTop: 0,
  },
});
