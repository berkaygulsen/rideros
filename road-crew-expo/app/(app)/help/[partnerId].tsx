import { useCallback, useState } from 'react';
import { Alert, Linking, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import * as Location from 'expo-location';
import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { Button } from '@/components/ui/Button';
import { Screen } from '@/components/ui/Screen';
import { Overline, ScreenHeader } from '@/components/ui/ScreenHeader';
import {
  callPartner,
  getPartner,
  listBikes,
  listPartnerReviews,
  reviewPartner,
  type Bike,
  type Partner,
  type PartnerReview,
} from '@/lib/api';
import { rideErrorKey } from '@/lib/ride-errors';
import { requireToken } from '@/lib/session';
import { colors, fonts, radius, space, type } from '@/theme/tokens';

/**
 * One partner, and the button that rings them.
 *
 * Two things this screen refuses to do, and both are the point:
 *
 *   - it never dials on its own. The call records what would be sent --
 *     position, make, model, year -- and then asks. A tap on a wet screen in
 *     gloves is not consent to hand a business somebody's location, and an
 *     app that dials by itself is an app that gets deleted.
 *
 *   - it never hides a missing price. A partner with no published call-out
 *     fee says so in words, because "would not say" is information a rider
 *     standing on a hard shoulder at midnight is entitled to have.
 */
export default function PartnerScreen() {
  const { t } = useTranslation();
  const { partnerId } = useLocalSearchParams<{ partnerId: string }>();

  const [partner, setPartner] = useState<Partner | null>(null);
  const [reviews, setReviews] = useState<PartnerReview[]>([]);
  const [bike, setBike] = useState<Bike | null>(null);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [calling, setCalling] = useState(false);
  const [rating, setRating] = useState(0);
  const [paid, setPaid] = useState('');
  const [body, setBody] = useState('');

  const load = useCallback(async () => {
    try {
      const token = await requireToken();
      const [detail, list, bikes] = await Promise.all([
        getPartner(token, partnerId),
        listPartnerReviews(token, partnerId),
        listBikes(token).catch(() => ({ bikes: [] as Bike[] })),
      ]);
      setPartner(detail);
      setReviews(list.reviews);
      // The active bike is what a tow operator needs to know about; a rider
      // with an empty garage still gets the number.
      setBike(bikes.bikes.find((b) => b.active) ?? bikes.bikes[0] ?? null);
      setErrorKey(null);
    } catch (error) {
      setErrorKey(rideErrorKey(error));
    }
  }, [partnerId]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  const onCall = async () => {
    if (!partner) {
      return;
    }
    setCalling(true);
    try {
      const token = await requireToken();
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
        // No fix: the call still records, and the rider reads their location
        // out loud like everybody did before 2008.
      }
      const call = await callPartner(token, partner.id, {
        lat,
        lng,
        bike_id: bike?.id,
      });
      // The confirmation is the feature. It shows exactly what the operator
      // is being told before the phone rings, and the rider is the one who
      // decides that it does.
      const summary = [
        call.sent.bike || t('help.noBike'),
        call.sent.lat != null && call.sent.lng != null
          ? `${call.sent.lat.toFixed(4)}, ${call.sent.lng.toFixed(4)}`
          : t('help.noPosition'),
      ].join('\n');
      Alert.alert(t('help.confirmTitle', { name: partner.name }), `${summary}\n\n${partner.phone}`, [
        { text: t('common.cancel'), style: 'cancel' },
        {
          text: t('help.dial'),
          onPress: () => void Linking.openURL(`tel:${partner.phone.replace(/\s/g, '')}`),
        },
      ]);
      setErrorKey(null);
    } catch (error) {
      setErrorKey(rideErrorKey(error));
    } finally {
      setCalling(false);
    }
  };

  const onReview = async () => {
    if (rating < 1) {
      return;
    }
    try {
      const parsed = Number.parseInt(paid, 10);
      await reviewPartner(await requireToken(), partnerId, {
        rating,
        paid_try: Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined,
        body,
      });
      setBody('');
      setPaid('');
      await load();
    } catch (error) {
      setErrorKey(rideErrorKey(error));
    }
  };

  if (!partner) {
    return (
      <Screen scroll>
        <ScreenHeader title={t('help.title')} />
        <Text style={styles.hint}>{errorKey ? t(errorKey) : t('common.loading')}</Text>
      </Screen>
    );
  }

  return (
    <Screen scroll>
      <ScreenHeader
        title={partner.name}
        overline={t(`help.kind.${partner.kind}`)}
        subtitle={[partner.district, partner.city].filter(Boolean).join(', ')}
      />

      <View style={styles.card}>
        <Text style={styles.cardLine}>
          {partner.open_247 ? t('help.open247') : partner.hours || t('help.hoursUnknown')}
        </Text>
        {/* Price transparency, and the reason the column exists: a number said
            in public before anybody was desperate. */}
        <Text style={styles.cardLine}>
          {partner.callout_fee_try != null
            ? t('help.fee', { n: partner.callout_fee_try })
            : t('help.feeUnknown')}
        </Text>
        <Text style={styles.cardLine}>
          {partner.rating != null
            ? t('help.rating', { n: partner.rating.toFixed(1), count: partner.rating_count })
            : t('help.unrated')}
        </Text>
        {partner.verified ? <Text style={styles.verified}>{t('help.verified')}</Text> : null}
      </View>

      {partner.deals.length > 0 ? (
        <View style={styles.section}>
          <Overline>{t('help.dealsOverline')}</Overline>
          {partner.deals.map((deal) => (
            <Text key={deal} style={styles.deal}>
              • {deal}
            </Text>
          ))}
        </View>
      ) : null}

      <View style={styles.section}>
        <Button label={t('help.call')} onPress={() => void onCall()} loading={calling} />
        <Text style={styles.hint}>{t('help.callExplainer')}</Text>
      </View>

      <View style={styles.section}>
        <Overline>{t('help.reviewsOverline')}</Overline>
        {reviews.length === 0 ? (
          <Text style={styles.hint}>{t('help.noReviews')}</Text>
        ) : (
          reviews.map((review) => (
            <View key={review.id} style={styles.review}>
              <Text style={styles.reviewHead}>
                {'★'.repeat(review.rating)}
                {'  '}
                {review.display_name || review.username}
                {review.paid_try != null ? `  ·  ${t('help.paid', { n: review.paid_try })}` : ''}
              </Text>
              {review.body ? <Text style={styles.reviewBody}>{review.body}</Text> : null}
            </View>
          ))
        )}
      </View>

      <View style={styles.section}>
        <Overline>{t('help.rateOverline')}</Overline>
        <Text style={styles.hint}>{t('help.rateExplainer')}</Text>
        <View style={styles.stars}>
          {[1, 2, 3, 4, 5].map((n) => (
            <Pressable
              key={n}
              accessibilityRole="button"
              accessibilityLabel={t('help.starLabel', { n })}
              accessibilityState={{ selected: rating === n }}
              onPress={() => setRating(n)}
              style={[styles.star, rating >= n && styles.starOn]}
            >
              <Text style={[styles.starLabel, rating >= n && styles.starLabelOn]}>★</Text>
            </Pressable>
          ))}
        </View>
        <TextInput
          style={styles.input}
          value={paid}
          onChangeText={setPaid}
          keyboardType="number-pad"
          placeholder={t('help.paidPlaceholder')}
          placeholderTextColor={colors.muted}
        />
        <TextInput
          style={[styles.input, styles.multiline]}
          value={body}
          onChangeText={setBody}
          multiline
          placeholder={t('help.bodyPlaceholder')}
          placeholderTextColor={colors.muted}
        />
        <Button
          label={t('help.submitReview')}
          variant="secondary"
          disabled={rating < 1}
          onPress={() => void onReview()}
        />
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
  cardLine: {
    color: colors.text,
    fontFamily: fonts.sans,
    fontSize: type.caption,
    lineHeight: 20,
  },
  verified: {
    color: colors.success,
    fontFamily: fonts.sansMedium,
    fontSize: 12,
  },
  section: {
    marginTop: space.lg,
    gap: space.sm,
  },
  deal: {
    color: colors.text,
    fontFamily: fonts.sans,
    fontSize: type.caption,
    lineHeight: 20,
  },
  review: {
    gap: space.xs,
    padding: space.md,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  reviewHead: {
    color: colors.accent,
    fontFamily: fonts.monoMedium,
    fontSize: 13,
  },
  reviewBody: {
    color: colors.text,
    fontFamily: fonts.sans,
    fontSize: type.caption,
    lineHeight: 19,
  },
  stars: {
    flexDirection: 'row',
    gap: space.sm,
  },
  star: {
    width: 56,
    height: 56,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  starOn: {
    borderColor: colors.accent,
  },
  starLabel: {
    color: colors.muted,
    fontSize: 22,
  },
  starLabelOn: {
    color: colors.accent,
  },
  input: {
    minHeight: 56,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    color: colors.text,
    fontFamily: fonts.sans,
    fontSize: type.caption,
  },
  multiline: {
    minHeight: 96,
    textAlignVertical: 'top',
  },
  hint: {
    color: colors.muted,
    fontFamily: fonts.sans,
    fontSize: type.caption,
    lineHeight: 19,
  },
  error: {
    color: colors.danger,
    fontFamily: fonts.sans,
    fontSize: type.caption,
    marginTop: space.md,
  },
});
