import { useEffect, useState } from 'react';
import { Linking, Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import * as Application from 'expo-application';
import Constants from 'expo-constants';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { Screen } from '@/components/ui/Screen';
import { Overline, ScreenHeader } from '@/components/ui/ScreenHeader';
import { getAngel, setAngel, upsertMe, type AngelStatus } from '@/lib/api';
import { restore } from '@/lib/billing';
import { SENSITIVITY, type Sensitivity } from '@/lib/crash';
import { formatDateTime } from '@/lib/format';
import { DEFAULT_PREFS, loadPrefs, setPref, type Prefs } from '@/lib/prefs';
import { requireToken } from '@/lib/session';
import { calibrate } from '@/lib/telemetry';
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
  // Device settings, not account ones: they are about the hardware in this
  // tank bag -- the headset, the gloves, the weather here -- and following a
  // rider to a borrowed phone with no intercom would start it talking to
  // itself.
  const [prefs, setPrefs] = useState<Prefs>(DEFAULT_PREFS);
  const [calibrating, setCalibrating] = useState(false);
  // "Yol Meleği". An account setting rather than a device one, unlike
  // everything above: it is a promise this rider made, and it should follow
  // them to a new phone rather than quietly switching itself off.
  const [angel, setAngelStatus] = useState<AngelStatus | null>(null);
  useEffect(() => {
    void loadPrefs().then(setPrefs);
    void (async () => {
      try {
        setAngelStatus(await getAngel(await requireToken()));
      } catch {
        // The switch simply does not appear as "on" until the server has
        // answered. Nothing here is worth an error on a settings screen.
      }
    })();
  }, []);

  const toggleAngel = () => {
    void (async () => {
      try {
        setAngelStatus(await setAngel(await requireToken(), !(angel?.enabled ?? false)));
        setErrorKey(null);
      } catch {
        setErrorKey('errors.generic');
      }
    })();
  };

  const toggle = (key: keyof Prefs) => {
    void setPref(key, !prefs[key]).then(setPrefs);
  };

  /**
   * The two-second ritual, from a standstill in a car park rather than at the
   * start of a ride. Failing is a normal outcome and says so: a rider who
   * calibrated while the bike was still rocking gets an offset that is wrong
   * by however much it was leaning, silently, until they notice.
   */
  const onCalibrate = () => {
    setCalibrating(true);
    void (async () => {
      const ok = await calibrate();
      setPrefs(await loadPrefs());
      setCalibrating(false);
      setErrorKey(ok ? null : 'telemetry.calibrateFailed');
    })();
  };

  const cycleSensitivity = () => {
    const order = Object.keys(SENSITIVITY) as Sensitivity[];
    const next = order[(order.indexOf(prefs.crashSensitivity) + 1) % order.length];
    void setPref('crashSensitivity', next).then(setPrefs);
  };

  const sensitivityLabel: Record<Sensitivity, string> = {
    city: t('telemetry.sensitivityCity'),
    trail: t('telemetry.sensitivityTrail'),
    closed: t('telemetry.sensitivityClosed'),
  };

  const isPro = profile?.pro === true;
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

      <Overline>{t('account.sectionRoad')}</Overline>
      <View style={styles.group}>
        <SwitchRow
          label={t('glove.title')}
          hint={t('glove.hint')}
          value={prefs.gloveMode}
          onChange={() => toggle('gloveMode')}
        />
        <SwitchRow
          label={t('account.voiceWarnings')}
          hint={t('account.voiceWarningsHint')}
          value={prefs.voiceWarnings}
          onChange={() => toggle('voiceWarnings')}
        />
        <SwitchRow
          label={t('account.hazardsEnabled')}
          hint={t('account.hazardsEnabledHint')}
          value={prefs.hazardsEnabled}
          onChange={() => toggle('hazardsEnabled')}
        />
      </View>

      <Overline>{t('sos.contactsTitle')}</Overline>
      <View style={styles.group}>
        <ValueRow
          label={t('ice.edit')}
          value="→"
          onPress={() => router.push('/(app)/ice')}
        />
        <SwitchRow
          label={t('telemetry.crashDetection')}
          hint={t('telemetry.crashDetectionHint')}
          value={prefs.crashDetection}
          onChange={() => toggle('crashDetection')}
        />
        <ValueRow
          label={t('telemetry.sensitivity')}
          value={sensitivityLabel[prefs.crashSensitivity]}
          onPress={cycleSensitivity}
        />
        <Text style={styles.rowHint}>{t('telemetry.sensitivityHint')}</Text>
        <ValueRow
          label={t('telemetry.calibrate')}
          value={
            calibrating
              ? t('telemetry.holdStraight')
              : prefs.leanCalibration
                ? formatDateTime(new Date(prefs.leanCalibration.at).toISOString(), i18n.language)
                : t('telemetry.never')
          }
          tone={prefs.leanCalibration ? undefined : colors.accent}
          onPress={calibrating ? undefined : onCalibrate}
        />
        <Text style={styles.rowHint}>{t('telemetry.calibrateHelp')}</Text>
        {/* The fourth rung of the ladder. Off by default and it stays off
            until a rider taps this: it is the only thing in the product that
            asks somebody to turn a bike round for a stranger. Switching it
            off deletes the last known square as well as the flag. */}
        <SwitchRow
          label={t('angel.title')}
          hint={t('angel.hint')}
          value={angel?.enabled ?? false}
          onChange={toggleAngel}
        />
        {angel?.enabled ? (
          <Text style={styles.rowHint}>
            {angel.findable ? t('angel.findable') : t('angel.notFindableYet')}
          </Text>
        ) : null}
        <Text style={styles.rowHint}>{t('angel.privacy')}</Text>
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

/** A setting that is on or off. The whole row is the target, not the switch. */
function SwitchRow({
  label,
  hint,
  value,
  onChange,
}: {
  label: string;
  hint: string;
  value: boolean;
  onChange: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityState={{ checked: value }}
      onPress={onChange}
      style={({ pressed }) => [styles.row, styles.switchRow, pressed && styles.rowPressed]}
    >
      <View style={styles.switchText}>
        <Text style={styles.rowLabel} numberOfLines={1}>
          {label}
        </Text>
        <Text style={styles.rowHint}>{hint}</Text>
      </View>
      <Switch
        value={value}
        onValueChange={onChange}
        trackColor={{ true: colors.accent, false: colors.disabled }}
        thumbColor={colors.text}
      />
    </Pressable>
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
  switchRow: {
    paddingVertical: space.sm,
  },
  switchText: {
    flex: 1,
    gap: 2,
  },
  rowHint: {
    color: colors.muted,
    fontFamily: fonts.sans,
    fontSize: type.caption,
    lineHeight: 18,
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
