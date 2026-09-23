import { useEffect, useState } from 'react';
import { Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import Svg, { Circle } from 'react-native-svg';

import { nextStep, progress, secondsToNext } from '@/lib/escalation';
import { iceCard, loadIce, type IceCard } from '@/lib/ice';
import type { Alert } from '@/lib/telemetry';
import { colors, fonts, radius, space, type } from '@/theme/tokens';

const RING = 200;
const STROKE = 8;
const RADIUS = (RING - STROKE) / 2;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

/**
 * The minute between "something happened" and "somebody knows".
 *
 * Everything on this screen is arranged around one question: what does a
 * rider who is completely fine have to do to stop it, and can they do it with
 * a glove on and a bike on their leg? The answer is one target, the biggest
 * thing on the screen, in the same place for the whole minute, needing one
 * tap and no confirmation. A confirmation dialog here would be a second
 * chance for the app to fail somebody who is fine, and it buys nothing: the
 * cost of a mis-tap is an alert that did not go out to people who would then
 * have found the rider standing next to their bike.
 *
 * Underneath it, in order of how much they matter and not of how they look:
 * what happens next and when, the emergency card for whoever arrives, and
 * 112.
 */
export function CrashCountdown({
  alert,
  now,
  onCancel,
  onShowCard,
}: {
  alert: Alert;
  /** Ticked by the screen, so this component reads no clock of its own. */
  now: number;
  onCancel: () => void;
  onShowCard: () => void;
}) {
  const { t } = useTranslation();
  const elapsed = Math.max(0, now - alert.startedAt);
  const seconds = secondsToNext(elapsed);
  const next = nextStep(elapsed);
  const sent = alert.taken.includes('group');

  return (
    <View style={styles.scrim}>
      <View style={styles.ring}>
        <Svg width={RING} height={RING}>
          <Circle
            cx={RING / 2}
            cy={RING / 2}
            r={RADIUS}
            stroke={colors.border}
            strokeWidth={2}
            fill="none"
          />
          <Circle
            cx={RING / 2}
            cy={RING / 2}
            r={RADIUS}
            stroke={colors.danger}
            strokeWidth={STROKE}
            fill="none"
            strokeLinecap="round"
            strokeDasharray={CIRCUMFERENCE}
            strokeDashoffset={CIRCUMFERENCE * (1 - progress(elapsed))}
            transform={`rotate(-90 ${RING / 2} ${RING / 2})`}
          />
        </Svg>
        <Text style={styles.count}>{seconds ?? '—'}</Text>
      </View>

      <Text style={styles.title}>
        {t(alert.source === 'crash' ? 'sos.crashTitle' : 'sos.manualTitle')}
      </Text>
      <Text style={styles.body}>
        {alert.failed
          ? t('sos.offline')
          : next
            ? t(`sos.next${next.charAt(0).toUpperCase()}${next.slice(1)}`, {
                seconds: seconds ?? 0,
              })
            : t('sos.allSent')}
      </Text>

      {/* The biggest thing on the screen, and never anywhere else. */}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('sos.imFine')}
        onPress={onCancel}
        style={({ pressed }) => [styles.fine, pressed && styles.finePressed]}
      >
        <Text style={styles.fineLabel}>{t('sos.imFine')}</Text>
      </Pressable>

      <View style={styles.row}>
        <Pressable
          accessibilityRole="button"
          onPress={onShowCard}
          style={styles.secondary}
        >
          <Text style={styles.secondaryLabel}>{t('ice.show')}</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('ride.sos.callEmergency')}
          onPress={() => void Linking.openURL('tel:112')}
          style={styles.emergency}
        >
          <Text style={styles.emergencyLabel}>112</Text>
        </Pressable>
      </View>

      {sent ? <Text style={styles.footnote}>{t('sos.sentFootnote')}</Text> : null}
    </View>
  );
}

/**
 * The card a stranger reads.
 *
 * Big type, no chrome, no navigation, and the helmet line at the top in the
 * loudest thing the palette has — because the single most useful sentence on
 * this screen is the one that stops a well-meaning passer-by pulling a helmet
 * off somebody with a neck injury.
 *
 * Every field on it is read from the phone's own keychain. None of it has
 * ever been on a server: it is health data, and the only moment it matters is
 * this one, with the phone in front of the person reading it.
 */
export function IceSheet({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  // Seeded from the cache, which the ride screen warms on mount, and topped
  // up from the keychain in case this is the first read of the session. Both
  // paths matter: the first is the one that works with a phone on tarmac.
  const [card, setCard] = useState<IceCard>(() => iceCard());
  useEffect(() => {
    void loadIce().then(setCard);
  }, []);

  return (
    <View style={styles.iceScrim}>
      <ScrollView contentContainerStyle={styles.ice}>
        <Text style={styles.iceTag}>{t('ice.title')}</Text>

        {card.keepHelmetOn ? (
          <View style={styles.helmet}>
            <Text style={styles.helmetLabel}>{t('ice.keepHelmetOn')}</Text>
          </View>
        ) : null}

        <Field label={t('ice.bloodType')} value={card.bloodType ?? '—'} big />
        <Field label={t('ice.allergies')} value={card.allergies || t('ice.none')} />
        <Field label={t('ice.medications')} value={card.medications || t('ice.none')} />
        {card.notes ? <Field label={t('ice.notes')} value={card.notes} /> : null}
        {card.insurer || card.policyNumber ? (
          <Field
            label={t('ice.insurance')}
            value={[card.insurer, card.policyNumber].filter(Boolean).join(' · ')}
          />
        ) : null}

        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('ride.sos.callEmergency')}
          onPress={() => void Linking.openURL('tel:112')}
          style={styles.emergencyWide}
        >
          <Text style={styles.emergencyLabel}>{t('ice.call112')}</Text>
        </Pressable>
        <Pressable accessibilityRole="button" onPress={onClose} style={styles.iceClose}>
          <Text style={styles.iceCloseLabel}>{t('common.close')}</Text>
        </Pressable>
      </ScrollView>
    </View>
  );
}

function Field({ label, value, big }: { label: string; value: string; big?: boolean }) {
  return (
    <View style={styles.field}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <Text style={[styles.fieldValue, big && styles.fieldValueBig]}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  scrim: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(11,13,16,0.96)',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.md,
    padding: space.lg,
  },
  ring: {
    width: RING,
    height: RING,
    alignItems: 'center',
    justifyContent: 'center',
  },
  count: {
    position: 'absolute',
    color: colors.danger,
    fontFamily: fonts.monoMedium,
    fontSize: 64,
  },
  title: {
    color: colors.text,
    fontFamily: fonts.sansBold,
    fontSize: type.title,
    textAlign: 'center',
  },
  body: {
    color: colors.muted,
    fontFamily: fonts.sans,
    fontSize: type.caption,
    lineHeight: 20,
    textAlign: 'center',
    maxWidth: 300,
  },
  fine: {
    alignSelf: 'stretch',
    minHeight: 96,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.lg,
    backgroundColor: colors.success,
  },
  finePressed: {
    backgroundColor: '#2FBF80',
  },
  fineLabel: {
    color: colors.bg,
    fontFamily: fonts.sansBold,
    fontSize: 26,
  },
  row: {
    alignSelf: 'stretch',
    flexDirection: 'row',
    gap: space.sm,
  },
  secondary: {
    flex: 1,
    minHeight: 64,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.md,
    backgroundColor: colors.surfaceRaised,
    borderWidth: 1,
    borderColor: colors.border,
  },
  secondaryLabel: {
    color: colors.text,
    fontFamily: fonts.sansBold,
    fontSize: 16,
  },
  emergency: {
    minWidth: 96,
    minHeight: 64,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.md,
    backgroundColor: colors.danger,
  },
  emergencyWide: {
    minHeight: 72,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.md,
    backgroundColor: colors.danger,
    marginTop: space.md,
  },
  emergencyLabel: {
    color: colors.text,
    fontFamily: fonts.sansBold,
    fontSize: 20,
  },
  footnote: {
    color: colors.muted,
    fontFamily: fonts.mono,
    fontSize: 11,
    textAlign: 'center',
  },
  iceScrim: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: colors.bg,
  },
  ice: {
    padding: space.lg,
    paddingTop: space.xxl,
    gap: space.md,
  },
  iceTag: {
    color: colors.muted,
    fontFamily: fonts.monoMedium,
    fontSize: 12,
    letterSpacing: 2,
  },
  helmet: {
    padding: space.md,
    borderRadius: radius.md,
    backgroundColor: colors.danger,
  },
  helmetLabel: {
    color: colors.text,
    fontFamily: fonts.sansBold,
    fontSize: 22,
    lineHeight: 28,
  },
  field: {
    gap: 4,
    paddingVertical: space.sm,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  fieldLabel: {
    color: colors.muted,
    fontFamily: fonts.monoMedium,
    fontSize: 11,
    letterSpacing: 1.2,
  },
  fieldValue: {
    color: colors.text,
    fontFamily: fonts.sans,
    fontSize: type.body,
    lineHeight: 26,
  },
  fieldValueBig: {
    fontFamily: fonts.sansBold,
    fontSize: 34,
  },
  iceClose: {
    minHeight: 56,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iceCloseLabel: {
    color: colors.muted,
    fontFamily: fonts.sans,
    fontSize: type.caption,
  },
});
