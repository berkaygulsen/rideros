import { useCallback, useState } from 'react';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { Screen } from '@/components/ui/Screen';
import { ScreenHeader } from '@/components/ui/ScreenHeader';
import {
  isBillingAvailable,
  listPackages,
  purchase,
  PurchaseCancelled,
  restore,
  type Package,
} from '@/lib/billing';
import { syncBilling, type BillingState } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { requireToken } from '@/lib/session';
import { useAuthStore } from '@/store/auth';
import { colors, fonts, radius, space, type } from '@/theme/tokens';

/** Everything Pro opens, in the order a rider cares about it. */
const FEATURES = ['clubs', 'rideSize', 'history', 'stats', 'gpx', 'recurring'] as const;

/** Where a subscription is actually cancelled, which is never inside the app. */
const MANAGE_URL = 'https://apps.apple.com/account/subscriptions';

export default function PaywallScreen() {
  const { t, i18n } = useTranslation();
  const refreshProfile = useAuthStore((state) => state.refreshProfile);
  const isPro = useAuthStore((state) => state.profile?.plan === 'pro');

  const [packages, setPackages] = useState<Package[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [billing, setBilling] = useState<BillingState | null>(null);

  const available = isBillingAvailable();

  const load = useCallback(async () => {
    if (!available) {
      return;
    }
    try {
      const items = await listPackages();
      setPackages(items);
      // The annual plan is the one worth taking, so it starts selected.
      setSelected((items.find((p) => p.kind === 'ANNUAL') ?? items[0])?.id ?? null);
    } catch (error) {
      console.warn('offerings failed', error);
      setErrorKey('paywall.errors.offerings');
    }
  }, [available]);

  useFocusEffect(
    useCallback(() => {
      void load();
      // The renewal date is the only thing a subscriber comes here to read.
      void (async () => {
        setBilling(await syncBilling(await requireToken()).catch(() => null));
      })();
    }, [load]),
  );

  const finish = async (unlocked: boolean) => {
    await refreshProfile();
    if (unlocked) {
      router.back();
    }
  };

  const onBuy = () => {
    if (!selected) {
      return;
    }
    setBusy(true);
    setErrorKey(null);
    void (async () => {
      try {
        await finish(await purchase(selected));
      } catch (error) {
        if (!(error instanceof PurchaseCancelled)) {
          console.warn('purchase failed', error);
          setErrorKey('paywall.errors.purchase');
        }
      } finally {
        setBusy(false);
      }
    })();
  };

  const onRestore = () => {
    setBusy(true);
    setErrorKey(null);
    void (async () => {
      try {
        const unlocked = await restore();
        await finish(unlocked);
        if (!unlocked) {
          setErrorKey('paywall.errors.nothingToRestore');
        }
      } catch (error) {
        console.warn('restore failed', error);
        setErrorKey('paywall.errors.restore');
      } finally {
        setBusy(false);
      }
    })();
  };

  // --- already subscribed ----------------------------------------------------
  if (isPro) {
    return (
      <Screen scroll>
        <ScreenHeader overline={t('paywall.activeOverline')} title={t('paywall.activeTitle')} />

        <View style={styles.activeCard}>
          {billing?.expires_at ? (
            <ActiveRow
              label={t('paywall.renewsOn')}
              value={formatDateTime(billing.expires_at, i18n.language)}
            />
          ) : null}
          <ActiveRow label={t('paywall.payment')} value="App Store" />
        </View>

        <View style={styles.actions}>
          <Secondary
            label={t('paywall.manage')}
            onPress={() => void Linking.openURL(MANAGE_URL)}
          />
          <Secondary label={t('paywall.restore')} onPress={onRestore} />
        </View>

        {errorKey ? <Text style={styles.error}>{t(errorKey)}</Text> : null}
      </Screen>
    );
  }

  // --- offer -----------------------------------------------------------------
  return (
    <Screen scroll>
      <ScreenHeader overline={t('paywall.overline')} title={t('paywall.title')} />

      <View style={styles.features}>
        {FEATURES.map((key) => (
          <View key={key} style={styles.feature}>
            <View style={styles.dot} />
            <View style={styles.featureText}>
              <Text style={styles.featureTitle}>{t(`paywall.features.${key}.title`)}</Text>
              <Text style={styles.featureBody}>{t(`paywall.features.${key}.body`)}</Text>
            </View>
          </View>
        ))}
      </View>

      <Text style={styles.freeNote}>{t('paywall.freeNote')}</Text>

      {!available ? (
        <View style={styles.soon}>
          <Text style={styles.soonLabel}>{t('paywall.comingSoon')}</Text>
        </View>
      ) : (
        <>
          <View style={styles.plans}>
            {packages.map((pkg) => {
              const annual = pkg.kind === 'ANNUAL';
              const picked = pkg.id === selected;
              return (
                <Pressable
                  key={pkg.id}
                  accessibilityRole="button"
                  accessibilityState={{ selected: picked }}
                  onPress={() => setSelected(pkg.id)}
                  style={[styles.plan, picked && styles.planSelected]}
                >
                  <Text style={[styles.planLabel, annual && styles.planLabelAnnual]}>
                    {t(`paywall.plan.${annual ? 'annual' : 'monthly'}`).toLocaleUpperCase('tr')}
                  </Text>
                  <Text style={styles.planPrice}>{pkg.priceString}</Text>
                  <Text style={styles.planRenew}>
                    {t(`paywall.renews.${annual ? 'annual' : 'monthly'}`)}
                  </Text>
                  {pkg.trialDays ? (
                    <Text style={styles.planTrial}>
                      {t('paywall.trial', { days: pkg.trialDays })}
                    </Text>
                  ) : null}
                </Pressable>
              );
            })}
          </View>

          {errorKey ? <Text style={styles.error}>{t(errorKey)}</Text> : null}

          <Pressable
            accessibilityRole="button"
            disabled={!selected || busy}
            onPress={onBuy}
            style={({ pressed }) => [
              styles.cta,
              pressed && styles.ctaPressed,
              (!selected || busy) && styles.ctaDisabled,
            ]}
          >
            <Text style={styles.ctaLabel}>{t('paywall.subscribe')}</Text>
          </Pressable>

          <View style={styles.links}>
            <Pressable accessibilityRole="button" onPress={onRestore} style={styles.linkHit}>
              <Text style={styles.link}>{t('paywall.restore')}</Text>
            </Pressable>
            <Pressable
              accessibilityRole="link"
              onPress={() => void Linking.openURL(t('paywall.termsUrl'))}
              style={styles.linkHit}
            >
              <Text style={styles.link}>{t('paywall.terms')}</Text>
            </Pressable>
            <Pressable
              accessibilityRole="link"
              onPress={() => void Linking.openURL(t('paywall.privacyUrl'))}
              style={styles.linkHit}
            >
              <Text style={styles.link}>{t('paywall.privacy')}</Text>
            </Pressable>
          </View>

          <Text style={styles.legal}>{t('paywall.legal')}</Text>
        </>
      )}
    </Screen>
  );
}

function ActiveRow({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.activeRow}>
      <Text style={styles.activeLabel}>{label}</Text>
      <Text style={styles.activeValue}>{value}</Text>
    </View>
  );
}

function Secondary({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.secondary, pressed && styles.secondaryPressed]}
    >
      <Text style={styles.secondaryLabel}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  features: {
    gap: space.sm,
  },
  feature: {
    flexDirection: 'row',
    gap: space.md,
    padding: space.md,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  dot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: colors.success,
    marginTop: 6,
  },
  featureText: {
    flex: 1,
    minWidth: 0,
    gap: space.xs,
  },
  featureTitle: {
    color: colors.text,
    fontFamily: fonts.sansBold,
    fontSize: 15,
  },
  featureBody: {
    color: colors.muted,
    fontFamily: fonts.sans,
    fontSize: 13,
    lineHeight: 19,
  },
  freeNote: {
    color: colors.muted,
    fontFamily: fonts.sans,
    fontSize: 13,
    lineHeight: 20,
    marginVertical: space.lg,
  },
  plans: {
    flexDirection: 'row',
    gap: space.sm,
  },
  plan: {
    flex: 1,
    minHeight: 88,
    padding: 12,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    gap: 6,
  },
  planSelected: {
    borderColor: colors.accent,
  },
  planLabel: {
    color: colors.muted,
    fontFamily: fonts.monoMedium,
    fontSize: 11,
    letterSpacing: 1,
  },
  planLabelAnnual: {
    color: colors.accent,
  },
  planPrice: {
    color: colors.text,
    fontFamily: fonts.monoMedium,
    fontSize: 20,
  },
  planRenew: {
    color: colors.muted,
    fontFamily: fonts.sans,
    fontSize: 11,
  },
  planTrial: {
    color: colors.success,
    fontFamily: fonts.sansBold,
    fontSize: 11,
  },
  cta: {
    minHeight: 64,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.md,
    backgroundColor: colors.accent,
    marginTop: space.md,
  },
  ctaPressed: {
    backgroundColor: colors.accentPressed,
  },
  ctaDisabled: {
    backgroundColor: colors.disabled,
  },
  ctaLabel: {
    color: colors.bg,
    fontFamily: fonts.sansBold,
    fontSize: type.body,
  },
  links: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: space.lg,
    marginTop: space.md,
  },
  linkHit: {
    minHeight: 44,
    justifyContent: 'center',
  },
  link: {
    color: colors.muted,
    fontFamily: fonts.sans,
    fontSize: 13,
  },
  legal: {
    color: colors.muted,
    fontFamily: fonts.sans,
    fontSize: 11,
    lineHeight: 17,
    marginTop: space.sm,
  },
  soon: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: space.lg,
  },
  soonLabel: {
    color: colors.muted,
    fontFamily: fonts.sans,
    fontSize: type.body,
    textAlign: 'center',
    lineHeight: 26,
  },
  activeCard: {
    padding: space.md,
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    gap: space.md,
  },
  activeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
  },
  activeLabel: {
    flex: 1,
    color: colors.muted,
    fontFamily: fonts.sans,
    fontSize: 14,
  },
  activeValue: {
    color: colors.text,
    fontFamily: fonts.monoMedium,
    fontSize: 14,
  },
  actions: {
    gap: space.sm,
    marginTop: space.lg,
  },
  secondary: {
    minHeight: 56,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  secondaryPressed: {
    borderColor: colors.accent,
  },
  secondaryLabel: {
    color: colors.text,
    fontFamily: fonts.sansMedium,
    fontSize: 16,
  },
  error: {
    color: colors.danger,
    fontFamily: fonts.sans,
    fontSize: type.caption,
    textAlign: 'center',
    marginTop: space.sm,
  },
});
