import { useState } from 'react';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import * as Application from 'expo-application';
import Constants from 'expo-constants';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { Screen } from '@/components/ui/Screen';
import { Overline, ScreenHeader } from '@/components/ui/ScreenHeader';
import { upsertMe } from '@/lib/api';
import { restore } from '@/lib/billing';
import { requireToken } from '@/lib/session';
import { useAuthStore } from '@/store/auth';
import { colors, fonts, radius, space, type } from '@/theme/tokens';

export default function SettingsScreen() {
  const { t, i18n } = useTranslation();
  const profile = useAuthStore((state) => state.profile);
  const email = useAuthStore((state) => state.user?.email);
  const refreshProfile = useAuthStore((state) => state.refreshProfile);
  const signOut = useAuthStore((state) => state.signOut);
  const [busy, setBusy] = useState(false);
  const [errorKey, setErrorKey] = useState<string | null>(null);

  const isPro = profile?.plan === 'pro';
  const imperial = profile?.unit_system === 'imperial';
  // Read off the installed binary rather than the bundled config: EAS assigns
  // the build number at build time and never writes it back to app.json, so
  // the config's copy is missing in exactly the builds a rider would report.
  const version = `${
    Application.nativeApplicationVersion ?? Constants.expoConfig?.version ?? '—'
  } (${Application.nativeBuildVersion ?? '—'})`;

  const toggleUnits = () => {
    setBusy(true);
    void (async () => {
      try {
        await upsertMe(await requireToken(), {
          unit_system: imperial ? 'metric' : 'imperial',
        });
        await refreshProfile();
        setErrorKey(null);
      } catch {
        setErrorKey('errors.generic');
      } finally {
        setBusy(false);
      }
    })();
  };

  const onRestore = () => {
    setBusy(true);
    void (async () => {
      try {
        const unlocked = await restore();
        await refreshProfile();
        if (!unlocked) {
          setErrorKey('paywall.errors.nothingToRestore');
        } else {
          setErrorKey(null);
        }
      } catch {
        setErrorKey('paywall.errors.restore');
      } finally {
        setBusy(false);
      }
    })();
  };

  return (
    <Screen scroll>
      <ScreenHeader title={t('account.settings')} />

      {errorKey ? <Text style={styles.error}>{t(errorKey)}</Text> : null}

      <Overline>{t('account.sectionRiding')}</Overline>
      <View style={styles.group}>
        <ValueRow
          label={t('account.units')}
          value={t(imperial ? 'account.imperial' : 'account.metric')}
          onPress={busy ? undefined : toggleUnits}
        />
        <ValueRow
          label={t('account.language')}
          value={i18n.language === 'tr' ? 'Türkçe' : 'English'}
        />
      </View>

      <Overline>{t('account.sectionAccount')}</Overline>
      <View style={styles.group}>
        <ValueRow label={t('account.username')} value={profile?.username ?? '—'} />
        <ValueRow label={t('account.displayName')} value={profile?.display_name || '—'} />
        <ValueRow label={t('account.email')} value={email ?? '—'} />
      </View>

      <Overline>{t('account.sectionSubscription')}</Overline>
      <View style={styles.group}>
        <ValueRow
          label={t('paywall.title')}
          value={t(isPro ? 'paywall.activePlan' : 'account.planFree')}
          tone={isPro ? colors.success : colors.accent}
          onPress={() => router.push('/(app)/paywall')}
        />
        <ValueRow label={t('paywall.restore')} value="→" onPress={busy ? undefined : onRestore} />
      </View>

      <Overline>{t('account.sectionLegal')}</Overline>
      <View style={styles.group}>
        <ValueRow
          label={t('paywall.terms')}
          value="↗"
          onPress={() => void Linking.openURL(t('paywall.termsUrl'))}
        />
        <ValueRow
          label={t('paywall.privacy')}
          value="↗"
          onPress={() => void Linking.openURL(t('paywall.privacyUrl'))}
        />
        <ValueRow label={t('account.version')} value={version} />
      </View>

      <View style={styles.danger}>
        <Pressable
          accessibilityRole="button"
          onPress={() => void signOut()}
          style={({ pressed }) => [styles.signOut, pressed && styles.signOutPressed]}
        >
          <Text style={styles.signOutLabel}>{t('home.signOut')}</Text>
        </Pressable>
        <Text style={styles.dangerNote}>{t('account.deleteNote')}</Text>
        <Pressable
          accessibilityRole="button"
          disabled={busy}
          onPress={() => router.push('/(app)/delete-account')}
          style={({ pressed }) => [styles.delete, pressed && styles.deletePressed]}
        >
          <Text style={styles.deleteLabel}>{t('account.deleteTitle')}</Text>
        </Pressable>
      </View>
    </Screen>
  );
}

function ValueRow({
  label,
  value,
  tone,
  onPress,
}: {
  label: string;
  value: string;
  tone?: string;
  onPress?: () => void;
}) {
  const body = (
    <>
      <Text style={styles.rowLabel} numberOfLines={1}>
        {label}
      </Text>
      <Text style={[styles.rowValue, tone != null && { color: tone }]} numberOfLines={1}>
        {value}
      </Text>
    </>
  );
  if (!onPress) {
    return <View style={styles.row}>{body}</View>;
  }
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
    >
      {body}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  group: {
    gap: space.sm,
    marginTop: space.sm,
    marginBottom: space.lg,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    minHeight: 56,
    paddingHorizontal: space.md,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  rowPressed: {
    borderColor: colors.muted,
  },
  rowLabel: {
    flex: 1,
    color: colors.text,
    fontFamily: fonts.sans,
    fontSize: 16,
  },
  rowValue: {
    maxWidth: '55%',
    color: colors.muted,
    fontFamily: fonts.mono,
    fontSize: 14,
  },
  danger: {
    gap: space.sm,
    marginTop: space.sm,
  },
  signOut: {
    minHeight: 56,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  signOutPressed: {
    backgroundColor: colors.surfaceRaised,
  },
  signOutLabel: {
    color: colors.text,
    fontFamily: fonts.sansMedium,
    fontSize: 16,
  },
  dangerNote: {
    color: colors.muted,
    fontFamily: fonts.sans,
    fontSize: type.caption,
    lineHeight: 20,
    marginTop: space.md,
  },
  delete: {
    minHeight: 56,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.danger,
  },
  deletePressed: {
    backgroundColor: 'rgba(255,59,48,0.12)',
  },
  deleteLabel: {
    color: colors.danger,
    fontFamily: fonts.sansBold,
    fontSize: 16,
  },
  error: {
    color: colors.danger,
    fontFamily: fonts.sans,
    fontSize: type.caption,
    marginBottom: space.md,
  },
});
