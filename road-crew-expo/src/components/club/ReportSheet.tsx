import { useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import {
  reportContent,
  REPORT_REASONS,
  type ReportReason,
  type ReportTargetKind,
} from '@/lib/moderation';
import { requireToken } from '@/lib/session';
import { colors, fonts, radius, space, type } from '@/theme/tokens';

type ReportSheetProps = {
  target: { kind: ReportTargetKind; id: string } | null;
  onClose: () => void;
};

/**
 * The reason picker behind "report". Apple requires a way to flag content in
 * any app that carries other people's writing; this is it.
 *
 * A second report on the same thing is answered the same as the first. The
 * server already knows it is a duplicate and counts it once — telling the
 * reporter off for tapping twice would only teach them not to bother.
 */
export function ReportSheet({ target, onClose }: ReportSheetProps) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);

  const send = (reason: ReportReason) => {
    if (!target) {
      return;
    }
    setBusy(true);
    void (async () => {
      try {
        await reportContent(await requireToken(), target, reason);
      } catch {
        // Already reported, or the post is gone: either way the rider has
        // done their part and there is nothing useful to ask them to redo.
      } finally {
        setBusy(false);
        setSent(true);
      }
    })();
  };

  const close = () => {
    setSent(false);
    onClose();
  };

  return (
    <Modal visible={target != null} animationType="slide" transparent onRequestClose={close}>
      <Pressable style={styles.backdrop} onPress={close} />
      <View style={styles.sheet}>
        {sent ? (
          <>
            <Text style={styles.title}>{t('report.sentTitle')}</Text>
            <Text style={styles.body}>{t('report.sentBody')}</Text>
            <Pressable accessibilityRole="button" onPress={close} style={styles.cancel}>
              <Text style={styles.cancelLabel}>{t('common.close')}</Text>
            </Pressable>
          </>
        ) : (
          <>
            <Text style={styles.title}>{t('report.title')}</Text>
            <Text style={styles.body}>{t('report.body')}</Text>
            {REPORT_REASONS.map((reason) => (
              <Pressable
                key={reason}
                accessibilityRole="button"
                disabled={busy}
                onPress={() => send(reason)}
                style={({ pressed }) => [styles.option, pressed && styles.optionPressed]}
              >
                <Text style={styles.optionLabel}>{t(`report.reason.${reason}`)}</Text>
              </Pressable>
            ))}
            <Pressable accessibilityRole="button" onPress={close} style={styles.cancel}>
              <Text style={styles.cancelLabel}>{t('common.cancel')}</Text>
            </Pressable>
          </>
        )}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(11,13,16,0.75)',
  },
  sheet: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    padding: space.md,
    paddingBottom: space.xl,
    borderTopLeftRadius: radius.lg,
    borderTopRightRadius: radius.lg,
    backgroundColor: colors.surface,
    borderTopWidth: 1,
    borderColor: colors.border,
    gap: space.sm,
  },
  title: {
    color: colors.text,
    fontFamily: fonts.sansBold,
    fontSize: type.title,
  },
  body: {
    color: colors.muted,
    fontFamily: fonts.sans,
    fontSize: type.caption,
    lineHeight: 20,
    marginBottom: space.sm,
  },
  option: {
    minHeight: 56,
    justifyContent: 'center',
    paddingHorizontal: space.md,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceRaised,
    borderWidth: 1,
    borderColor: colors.border,
  },
  optionPressed: {
    borderColor: colors.accent,
  },
  optionLabel: {
    color: colors.text,
    fontFamily: fonts.sansMedium,
    fontSize: 16,
  },
  cancel: {
    minHeight: 56,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: space.sm,
  },
  cancelLabel: {
    color: colors.muted,
    fontFamily: fonts.sans,
    fontSize: 16,
  },
});
