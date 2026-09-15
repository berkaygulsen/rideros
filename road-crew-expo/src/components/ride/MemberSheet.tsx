import { useState } from 'react';
import { FlatList, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { Button } from '@/components/ui/Button';
import {
  kickMember,
  setRideLeader,
  transferOwner,
  type RideDetail,
  type RideMember,
  type RiderState,
  type UnitSystem,
} from '@/lib/api';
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
  const joined = ride.members.filter((m) => m.status === 'joined');
  const byId = new Map(riders.map((r) => [r.user_id, r]));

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
        {errorKey ? <Text style={styles.error}>{t(errorKey)}</Text> : null}

        <FlatList
          data={joined}
          keyExtractor={(member) => member.user_id}
          contentContainerStyle={styles.list}
          renderItem={({ item }) => (
            <MemberRow
              member={item}
              rider={byId.get(item.user_id)}
              unit={unit}
              isSelf={item.user_id === selfId}
              canManage={isOwner && item.user_id !== selfId}
              busy={busyId === item.user_id}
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

function MemberRow({
  member,
  rider,
  unit,
  isSelf,
  canManage,
  busy,
  onMakeLeader,
  onTransfer,
  onKick,
}: {
  member: RideMember;
  rider?: RiderState;
  unit: UnitSystem;
  isSelf: boolean;
  canManage: boolean;
  busy: boolean;
  onMakeLeader: () => void;
  onTransfer: () => void;
  onKick: () => void;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);

  return (
    <View style={styles.row}>
      <Pressable
        accessibilityRole="button"
        disabled={!canManage}
        onPress={() => setOpen((v) => !v)}
        style={styles.rowHeader}
      >
        <View style={[styles.dot, rider?.online ? styles.dotOnline : null]} />
        <View style={styles.rowText}>
          <Text style={styles.name} numberOfLines={1}>
            {member.display_name || member.username}
            {isSelf ? ` · ${t('ride.members.you')}` : ''}
          </Text>
          <Text style={styles.meta}>
            {t(`ride.role.${member.role}`)}
            {rider ? ` · ${formatSpeed(rider.speed, unit)}` : ` · ${t('ride.members.noFix')}`}
          </Text>
        </View>
      </Pressable>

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
});
