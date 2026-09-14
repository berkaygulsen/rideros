import { useCallback, useState } from 'react';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { Button } from '@/components/ui/Button';
import { Screen } from '@/components/ui/Screen';
import {
  isBillingAvailable,
  listPackages,
  purchase,
  PurchaseCancelled,
  restore,
  type Package,
} from '@/lib/billing';
import { useAuthStore } from '@/store/auth';
import { colors, radius, space, type } from '@/theme/tokens';

/** Everything Pro opens, in the order a rider cares about it. */
const FEATURES = ['clubs', 'rideSize', 'history', 'stats', 'gpx', 'recurring'] as const;

export default function PaywallScreen() {
  const { t } = useTranslation();
  const refreshProfile = useAuthStore((state) => state.refreshProfile);
  const isPro = useAuthStore((state) => state.profile?.plan === 'pro');

  const [packages, setPackages] = useState<Package[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [errorKey, setErrorKey] = useState<string | null>(null);

  const available = isBillingAvailable();

  const load = useCallback(async () => {
    if (!available) {
      return;
    }
    try {
      const items = await listPackages();
      setPackages(items);
      // The annual plan is the one worth taking, so it starts selected.
      setSelected(
        (items.find((p) => p.kind === 'ANNUAL') ?? items[0])?.id ?? null,
      );
    } catch (error) {
      console.warn('offerings failed', error);
      setErrorKey('paywall.errors.offerings');
    }
  }, [available]);

  useFocusEffect(
    useCallback(() => {
      void load();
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

  return (
    <Screen scroll>
      <Button label={t('common.back')} variant="ghost" onPress={() => router.back()} />
      <Text style={styles.title}>{t('paywall.title')}</Text>
      <Text style={styles.body}>{t('paywall.body')}</Text>

      <View style={styles.features}>
        {FEATURES.map((key) => (
          <View key={key} style={styles.feature}>
            <Text style={styles.tick}>✓</Text>
            <View style={styles.featureText}>
              <Text style={styles.featureTitle}>{t(`paywall.features.${key}.title`)}</Text>
              <Text style={styles.featureBody}>{t(`paywall.features.${key}.body`)}</Text>
            </View>
          </View>
        ))}
      </View>

      <Text style={styles.freeNote}>{t('paywall.freeNote')}</Text>

      {isPro ? (
        <View style={styles.active}>
          <Text style={styles.activeLabel}>{t('paywall.alreadyPro')}</Text>
        </View>
      ) : !available ? (
        <View style={styles.soon}>
          <Text style={styles.soonLabel}>{t('paywall.comingSoon')}</Text>
        </View>
      ) : (
        <View style={styles.plans}>
          {packages.map((pkg) => (
            <Pressable
              key={pkg.id}
              accessibilityRole="button"
              accessibilityState={{ selected: pkg.id === selected }}
              onPress={() => setSelected(pkg.id)}
              style={[styles.plan, pkg.id === selected && styles.planSelected]}
            >
              <View style={styles.planText}>
                <Text style={styles.planTitle}>
                  {t(`paywall.plan.${pkg.kind === 'ANNUAL' ? 'annual' : 'monthly'}`)}
                </Text>
                {pkg.trialDays ? (
                  <Text style={styles.planTrial}>
                    {t('paywall.trial', { days: pkg.trialDays })}
                  </Text>
                ) : null}
              </View>
              <Text style={styles.planPrice}>{pkg.priceString}</Text>
            </Pressable>
          ))}

          {errorKey ? <Text style={styles.error}>{t(errorKey)}</Text> : null}

          <Button
            label={t('paywall.subscribe')}
            onPress={onBuy}
            loading={busy}
            disabled={!selected}
          />
          <Button label={t('paywall.restore')} variant="ghost" onPress={onRestore} />
          <Text style={styles.legal}>{t('paywall.legal')}</Text>
          {/* Apple requires both on the purchase screen itself. */}
          <View style={styles.links}>
            <Pressable accessibilityRole="link" onPress={() => void Linking.openURL(t('paywall.termsUrl'))}>
              <Text style={styles.link}>{t('paywall.terms')}</Text>
            </Pressable>
            <Text style={styles.legal}>·</Text>
            <Pressable accessibilityRole="link" onPress={() => void Linking.openURL(t('paywall.privacyUrl'))}>
              <Text style={styles.link}>{t('paywall.privacy')}</Text>
            </Pressable>
          </View>
        </View>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  title: {
    color: colors.text,
    fontSize: type.display,
    fontWeight: '800',
    marginTop: space.sm,
  },
  body: {
    color: colors.muted,
    fontSize: type.body,
    lineHeight: 26,
    marginTop: space.sm,
    marginBottom: space.lg,
  },
  features: {
    gap: space.md,
  },
  feature: {
    flexDirection: 'row',
    gap: space.md,
  },
  tick: {
    color: colors.accent,
    fontSize: type.body,
    fontWeight: '800',
  },
  featureText: {
    flex: 1,
    gap: 2,
  },
  featureTitle: {
    color: colors.text,
    fontSize: type.body,
    fontWeight: '700',
  },
  featureBody: {
    color: colors.muted,
    fontSize: type.caption,
    lineHeight: 22,
  },
  freeNote: {
    color: colors.muted,
    fontSize: type.caption,
    lineHeight: 22,
    marginTop: space.lg,
    marginBottom: space.lg,
  },
  plans: {
    gap: space.sm,
  },
  plan: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.md,
    minHeight: 72,
    paddingHorizontal: space.lg,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  planSelected: {
    borderColor: colors.accent,
    backgroundColor: colors.surfaceRaised,
  },
  planText: {
    gap: 2,
  },
  planTitle: {
    color: colors.text,
    fontSize: type.body,
    fontWeight: '700',
  },
  planTrial: {
    color: colors.accent,
    fontSize: type.caption,
    fontWeight: '700',
  },
  planPrice: {
    color: colors.text,
    fontSize: type.body,
    fontWeight: '800',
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
    fontSize: type.body,
    textAlign: 'center',
    lineHeight: 26,
  },
  active: {
    backgroundColor: colors.surfaceRaised,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.success,
    padding: space.lg,
  },
  activeLabel: {
    color: colors.success,
    fontSize: type.body,
    fontWeight: '800',
    textAlign: 'center',
  },
  legal: {
    color: colors.muted,
    fontSize: type.caption,
    lineHeight: 20,
    textAlign: 'center',
    marginTop: space.sm,
  },
  links: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: space.sm,
    paddingBottom: space.lg,
  },
  link: {
    color: colors.accent,
    fontSize: type.caption,
    fontWeight: '700',
  },
  error: {
    color: colors.danger,
    fontSize: type.caption,
    textAlign: 'center',
  },
});
