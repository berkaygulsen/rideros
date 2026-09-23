import { useCallback, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import * as Location from 'expo-location';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { Screen } from '@/components/ui/Screen';
import { Overline, ScreenHeader } from '@/components/ui/ScreenHeader';
import { listPartners, type Partner, type PartnerKind } from '@/lib/api';
import { formatDistance } from '@/lib/format';
import { rideErrorKey } from '@/lib/ride-errors';
import { requireToken } from '@/lib/session';
import { useAuthStore } from '@/store/auth';
import { colors, fonts, hitTarget, radius, space, type } from '@/theme/tokens';

const KINDS: PartnerKind[] = ['tow', 'service', 'gear', 'tyre'];

/**
 * "Yolda kaldım."
 *
 * The screen a rider opens standing next to a bike that will not start. Two
 * design rules and nothing else:
 *
 *   - the list is sorted by how far away they are, because at the roadside
 *     distance beats every other consideration;
 *   - the empty state is a sentence, not a spinner and not a fabricated list.
 *     We have not signed an agreement with a tow company in every province,
 *     and saying so is better than sending somebody to a number that does not
 *     answer. The 112 line stays on screen either way.
 *
 * `kind` can be preset from the garage, so a reminder that is nearly due
 * opens this screen already filtered to authorised service.
 */
export default function HelpScreen() {
  const { t } = useTranslation();
  const params = useLocalSearchParams<{ kind?: string }>();
  const unit = useAuthStore((state) => state.profile?.unit_system ?? 'metric');

  const initialKind = KINDS.includes(params.kind as PartnerKind)
    ? (params.kind as PartnerKind)
    : 'tow';
  const [kind, setKind] = useState<PartnerKind>(initialKind);
  const [partners, setPartners] = useState<Partner[] | null>(null);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [located, setLocated] = useState(true);

  const load = useCallback(
    async (which: PartnerKind) => {
      setPartners(null);
      try {
        const token = await requireToken();
        // The position the rider already granted for riding. No new prompt
        // and no background watcher: one fix, now, for one list.
        let lat: number | undefined;
        let lng: number | undefined;
        try {
          const permission = await Location.getForegroundPermissionsAsync();
          if (permission.granted) {
            const fix = await Location.getLastKnownPositionAsync();
            lat = fix?.coords.latitude;
            lng = fix?.coords.longitude;
          }
        } catch {
          // No fix is not a failure here: the list falls back to the city,
          // which is how a mobile tow operator with no pin is found anyway.
        }
        setLocated(lat != null && lng != null);
        const result = await listPartners(token, { lat, lng, radiusKm: 40, kind: which });
        setPartners(result.partners);
        setErrorKey(null);
      } catch (error) {
        setPartners([]);
        setErrorKey(rideErrorKey(error));
      }
    },
    [],
  );

  useFocusEffect(
    useCallback(() => {
      void load(kind);
    }, [kind, load]),
  );

  return (
    <Screen scroll>
      <ScreenHeader title={t('help.title')} subtitle={t('help.subtitle')} />

      {/* 112 first, above everything. No list in this app is a substitute for
          an ambulance, and a rider who needs one should not have to scroll. */}
      <View style={styles.emergency}>
        <Text style={styles.emergencyText}>{t('help.emergency')}</Text>
      </View>

      <View style={styles.kinds}>
        {KINDS.map((option) => (
          <Pressable
            key={option}
            accessibilityRole="button"
            accessibilityState={{ selected: kind === option }}
            onPress={() => setKind(option)}
            style={[styles.kind, kind === option && styles.kindOn]}
          >
            <Text style={[styles.kindLabel, kind === option && styles.kindLabelOn]}>
              {t(`help.kind.${option}`)}
            </Text>
          </Pressable>
        ))}
      </View>

      {!located ? <Text style={styles.hint}>{t('help.noFix')}</Text> : null}

      <View style={styles.section}>
        <Overline>{t('help.listOverline')}</Overline>
        {partners === null ? (
          <Text style={styles.hint}>{t('common.loading')}</Text>
        ) : partners.length === 0 ? (
          // The honest empty state. There is no seeded partner data in this
          // product: an invented tow company is a disconnected number at
          // midnight.
          <Text style={styles.hint}>{t('help.empty')}</Text>
        ) : (
          partners.map((partner) => (
            <Pressable
              key={partner.id}
              accessibilityRole="button"
              onPress={() => router.push(`/(app)/help/${partner.id}`)}
              style={styles.row}
            >
              <View style={styles.rowText}>
                <Text style={styles.name} numberOfLines={1}>
                  {partner.name}
                  {partner.verified ? ` ${t('help.verifiedMark')}` : ''}
                </Text>
                <Text style={styles.meta} numberOfLines={1}>
                  {partner.distance_m != null
                    ? formatDistance(partner.distance_m, unit)
                    : [partner.district, partner.city].filter(Boolean).join(', ')}
                  {partner.open_247 ? ` · ${t('help.open247')}` : ''}
                  {partner.rating != null
                    ? ` · ★ ${partner.rating.toFixed(1)} (${partner.rating_count})`
                    : ` · ${t('help.unrated')}`}
                </Text>
              </View>
              <Text style={styles.fee}>
                {partner.callout_fee_try != null
                  ? t('help.feeShort', { n: partner.callout_fee_try })
                  : '—'}
              </Text>
            </Pressable>
          ))
        )}
      </View>

      {errorKey ? <Text style={styles.error}>{t(errorKey)}</Text> : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  emergency: {
    padding: space.md,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceRaised,
    borderWidth: 1,
    borderColor: colors.danger,
  },
  emergencyText: {
    color: colors.text,
    fontFamily: fonts.sansMedium,
    fontSize: type.caption,
    lineHeight: 20,
  },
  kinds: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: space.sm,
    marginTop: space.md,
  },
  kind: {
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: space.md,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  kindOn: {
    borderColor: colors.accent,
    backgroundColor: colors.surfaceRaised,
  },
  kindLabel: {
    color: colors.muted,
    fontFamily: fonts.sansMedium,
    fontSize: 14,
  },
  kindLabelOn: {
    color: colors.accent,
  },
  section: {
    marginTop: space.lg,
    gap: space.sm,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    minHeight: hitTarget,
    paddingVertical: space.sm,
    paddingHorizontal: space.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
  },
  rowText: {
    flex: 1,
    minWidth: 0,
    gap: 3,
  },
  name: {
    color: colors.text,
    fontFamily: fonts.sansBold,
    fontSize: 15,
  },
  meta: {
    color: colors.muted,
    fontFamily: fonts.sans,
    fontSize: 12,
  },
  fee: {
    color: colors.accent,
    fontFamily: fonts.monoMedium,
    fontSize: 13,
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
