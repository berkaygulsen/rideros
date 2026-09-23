import { useCallback, useEffect, useState } from 'react';
import { Alert, Linking, Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { IceSheet } from '@/components/ride/CrashOverlays';
import { Button } from '@/components/ui/Button';
import { Screen } from '@/components/ui/Screen';
import { Overline, ScreenHeader } from '@/components/ui/ScreenHeader';
import { TextField } from '@/components/ui/TextField';
import { addContact, deleteContact, listContacts, type EmergencyContact } from '@/lib/api';
import { ApiError } from '@/lib/api';
import {
  BLOOD_TYPES,
  clearIce,
  EMPTY_CARD,
  loadIce,
  saveIce,
  type BloodType,
  type IceCard,
} from '@/lib/ice';
import { requireToken } from '@/lib/session';
import { colors, fonts, hitTarget, radius, space, type } from '@/theme/tokens';

/**
 * The Emergency Card, and the contacts the SOS ladder ends at.
 *
 * Two kinds of data on one screen, kept visibly apart because they are stored
 * in two different places for a reason the rider deserves to be told:
 *
 *   - the card itself is health data, and never leaves this phone. It is in
 *     the keychain, not on our server, not in an SOS payload, not shown to
 *     the group. The note under the heading says so in as many words.
 *   - the contacts are names and numbers, and are on the server, because the
 *     escalation ladder runs there and cannot ring somebody it has never
 *     heard of. They are returned to nobody but their owner.
 */
export default function IceScreen() {
  const { t } = useTranslation();
  const [card, setCard] = useState<IceCard>(EMPTY_CARD);
  const [contacts, setContacts] = useState<EmergencyContact[]>([]);
  const [max, setMax] = useState(3);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [relation, setRelation] = useState('');
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState(false);
  const [errorKey, setErrorKey] = useState<string | null>(null);

  useEffect(() => {
    void loadIce().then(setCard);
  }, []);

  const reloadContacts = useCallback(async () => {
    try {
      const token = await requireToken();
      const { contacts: rows, max: limit } = await listContacts(token);
      setContacts(rows);
      setMax(limit);
    } catch {
      // Offline. The card below is the half that matters at the roadside and
      // it needs no network at all.
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void reloadContacts();
    }, [reloadContacts]),
  );

  const patch = (over: Partial<IceCard>) => {
    const next = { ...card, ...over };
    setCard(next);
    void saveIce(next);
  };

  const onAdd = () => {
    setBusy(true);
    void (async () => {
      try {
        await addContact(await requireToken(), {
          name: name.trim(),
          phone: phone.trim(),
          relation: relation.trim(),
        });
        setName('');
        setPhone('');
        setRelation('');
        setErrorKey(null);
        await reloadContacts();
      } catch (error) {
        setErrorKey(
          error instanceof ApiError && error.reason === 'contact_limit'
            ? 'sos.contactLimitReached'
            : 'errors.generic',
        );
      } finally {
        setBusy(false);
      }
    })();
  };

  const onDelete = (contact: EmergencyContact) => {
    Alert.alert(t('sos.deleteContact'), contact.name, [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('sos.deleteContact'),
        style: 'destructive',
        onPress: () => {
          void (async () => {
            try {
              await deleteContact(await requireToken(), contact.id);
              await reloadContacts();
            } catch {
              setErrorKey('errors.generic');
            }
          })();
        },
      },
    ]);
  };

  const onClear = () => {
    Alert.alert(t('ice.clear'), t('ice.clearBody'), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('ice.clear'),
        style: 'destructive',
        onPress: () => {
          void clearIce().then(() => setCard(EMPTY_CARD));
        },
      },
    ]);
  };

  if (preview) {
    return <IceSheet onClose={() => setPreview(false)} />;
  }

  return (
    <Screen scroll>
      <ScreenHeader title={t('ice.edit')} subtitle={t('ice.hint')} />

      {errorKey ? <Text style={styles.error}>{t(errorKey, { n: max })}</Text> : null}

      <Text style={styles.privacy}>{t('ice.privacy')}</Text>

      <Overline>{t('ice.title')}</Overline>
      <View style={styles.group}>
        <Pressable
          accessibilityRole="switch"
          accessibilityState={{ checked: card.keepHelmetOn }}
          onPress={() => patch({ keepHelmetOn: !card.keepHelmetOn })}
          style={styles.switchRow}
        >
          <View style={styles.switchText}>
            <Text style={styles.rowLabel}>{t('ice.keepHelmetOnLabel')}</Text>
            <Text style={styles.rowHint}>{t('ice.keepHelmetOnHint')}</Text>
          </View>
          <Switch
            value={card.keepHelmetOn}
            onValueChange={(value) => patch({ keepHelmetOn: value })}
            trackColor={{ true: colors.danger, false: colors.disabled }}
            thumbColor={colors.text}
          />
        </Pressable>

        <Text style={styles.fieldLabel}>{t('ice.bloodType')}</Text>
        {/* A grid of eight, not a text field: "0 rh+", "O Rh Pozitif" and
            "sıfır pozitif" are the same blood group and none of them is
            readable at a glance by somebody holding a stranger's phone. */}
        <View style={styles.bloodGrid}>
          {BLOOD_TYPES.map((value) => (
            <Pressable
              key={value}
              accessibilityRole="radio"
              accessibilityState={{ selected: card.bloodType === value }}
              onPress={() =>
                patch({ bloodType: card.bloodType === value ? null : (value as BloodType) })
              }
              style={[styles.blood, card.bloodType === value && styles.bloodOn]}
            >
              <Text style={[styles.bloodLabel, card.bloodType === value && styles.bloodLabelOn]}>
                {value}
              </Text>
            </Pressable>
          ))}
        </View>

        <TextField
          label={t('ice.allergies')}
          value={card.allergies}
          onChangeText={(value) => patch({ allergies: value })}
          autoCapitalize="sentences"
        />
        <TextField
          label={t('ice.medications')}
          value={card.medications}
          onChangeText={(value) => patch({ medications: value })}
          autoCapitalize="sentences"
        />
        <TextField
          label={t('ice.notes')}
          value={card.notes}
          onChangeText={(value) => patch({ notes: value })}
          autoCapitalize="sentences"
        />
        <TextField
          label={t('ice.insurer')}
          value={card.insurer}
          onChangeText={(value) => patch({ insurer: value })}
          autoCapitalize="words"
        />
        <TextField
          label={t('ice.policyNumber')}
          value={card.policyNumber}
          onChangeText={(value) => patch({ policyNumber: value })}
        />
        <Button label={t('ice.show')} variant="secondary" onPress={() => setPreview(true)} />
        <Text style={styles.note}>{t('ice.lockScreenNote')}</Text>
      </View>

      <Overline>{t('sos.contactsTitle')}</Overline>
      <Text style={styles.privacy}>{t('sos.contactsHint')}</Text>
      <View style={styles.group}>
        {contacts.length === 0 ? <Text style={styles.empty}>{t('sos.noContacts')}</Text> : null}
        {contacts.map((contact) => (
          <View key={contact.id} style={styles.contact}>
            <View style={styles.contactText}>
              <Text style={styles.rowLabel}>
                {contact.name}
                {contact.relation ? ` · ${contact.relation}` : ''}
              </Text>
              <Text style={styles.rowHint}>{contact.phone}</Text>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('sos.callContact')}
              onPress={() => void Linking.openURL(`tel:${contact.phone.replace(/\s/g, '')}`)}
              style={styles.contactAction}
            >
              <Text style={styles.contactActionLabel}>☎</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('sos.deleteContact')}
              onPress={() => onDelete(contact)}
              style={styles.contactAction}
            >
              <Text style={styles.contactDelete}>×</Text>
            </Pressable>
          </View>
        ))}

        {contacts.length < max ? (
          <>
            <TextField
              label={t('sos.contactName')}
              value={name}
              onChangeText={setName}
              autoCapitalize="words"
            />
            <TextField
              label={t('sos.contactPhone')}
              value={phone}
              onChangeText={setPhone}
              keyboardType="phone-pad"
            />
            <TextField
              label={t('sos.contactRelation')}
              value={relation}
              onChangeText={setRelation}
              autoCapitalize="sentences"
            />
            <Button
              label={t('sos.addContact')}
              onPress={onAdd}
              loading={busy}
              disabled={name.trim() === '' || phone.trim().length < 3}
            />
          </>
        ) : (
          <Text style={styles.empty}>{t('sos.contactLimitReached', { n: max })}</Text>
        )}
      </View>

      <Pressable
        accessibilityRole="button"
        onPress={onClear}
        style={({ pressed }) => [styles.delete, pressed && styles.deletePressed]}
      >
        <Text style={styles.deleteLabel}>{t('ice.clear')}</Text>
      </Pressable>
    </Screen>
  );
}

const styles = StyleSheet.create({
  group: {
    gap: space.sm,
    marginTop: space.sm,
    marginBottom: space.lg,
  },
  privacy: {
    color: colors.muted,
    fontFamily: fonts.sans,
    fontSize: type.caption,
    lineHeight: 20,
    marginBottom: space.sm,
  },
  note: {
    color: colors.muted,
    fontFamily: fonts.sans,
    fontSize: 12,
    lineHeight: 18,
  },
  empty: {
    color: colors.muted,
    fontFamily: fonts.sans,
    fontSize: type.caption,
    lineHeight: 20,
  },
  fieldLabel: {
    color: colors.muted,
    fontFamily: fonts.monoMedium,
    fontSize: 11,
    letterSpacing: 1.5,
    marginTop: space.sm,
  },
  bloodGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: space.sm,
  },
  blood: {
    minWidth: 78,
    minHeight: hitTarget,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  bloodOn: {
    backgroundColor: colors.accent,
    borderColor: colors.accent,
  },
  bloodLabel: {
    color: colors.text,
    fontFamily: fonts.monoMedium,
    fontSize: 15,
  },
  bloodLabelOn: {
    color: colors.bg,
  },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    minHeight: hitTarget,
    paddingVertical: space.sm,
    paddingHorizontal: space.md,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  switchText: {
    flex: 1,
    gap: 2,
  },
  rowLabel: {
    color: colors.text,
    fontFamily: fonts.sans,
    fontSize: 16,
  },
  rowHint: {
    color: colors.muted,
    fontFamily: fonts.sans,
    fontSize: type.caption,
    lineHeight: 18,
  },
  contact: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    minHeight: hitTarget,
    paddingHorizontal: space.md,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  contactText: {
    flex: 1,
    gap: 2,
    paddingVertical: space.sm,
  },
  contactAction: {
    width: 48,
    height: 48,
    alignItems: 'center',
    justifyContent: 'center',
  },
  contactActionLabel: {
    color: colors.success,
    fontFamily: fonts.sans,
    fontSize: 20,
  },
  contactDelete: {
    color: colors.muted,
    fontFamily: fonts.sans,
    fontSize: 26,
  },
  delete: {
    minHeight: hitTarget,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.danger,
    marginTop: space.sm,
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
