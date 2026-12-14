import { useEffect, useState } from "react";
import { Platform, StyleSheet, Text, View } from "react-native";
import { router } from "expo-router";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/Button";
import { colors, radius, space, type } from "@/theme/tokens";

const ACKNOWLEDGED = "rider-os.readiness.acknowledged";

/**
 * Shown once, in the lobby, before anyone's first ride.
 *
 * Both platforms will quietly stop a backgrounded app from holding the
 * microphone and the GPS, and the rider finds out two hours later when nobody
 * heard them. The settings that prevent it cannot be granted from code, so the
 * honest thing is to say what to check before the engine starts.
 */
export function ReadinessCard() {
  const { t } = useTranslation();
  const [show, setShow] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void AsyncStorage.getItem(ACKNOWLEDGED).then((value) => {
      if (!cancelled) {
        setShow(value == null);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  if (!show) {
    return null;
  }

  const items =
    Platform.OS === "android"
      ? [
          "readiness.androidLocation",
          "readiness.androidBattery",
          "readiness.androidNotify",
        ]
      : ["readiness.iosLocation", "readiness.iosBackground"];

  return (
    <View style={styles.card}>
      <Text style={styles.title}>{t("readiness.title")}</Text>
      <Text style={styles.body}>{t("readiness.body")}</Text>
      {items.map((key) => (
        <Text key={key} style={styles.item}>
          {`•  ${t(key)}`}
        </Text>
      ))}
      {/* The app has an SOS button, so it has to say plainly what that button
          is not. This card is the one screen every rider sees before their
          first ride. */}
      <Text style={styles.warning}>{t("readiness.sosNotEmergency")}</Text>
      <Button
        label={t("readiness.checkPermissions")}
        variant="secondary"
        onPress={() => router.push("/(app)/permissions")}
      />
      <Button
        label={t("readiness.done")}
        variant="ghost"
        onPress={() => {
          setShow(false);
          void AsyncStorage.setItem(ACKNOWLEDGED, "1");
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.surfaceRaised,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.accent,
    padding: space.lg,
    gap: space.sm,
  },
  title: {
    color: colors.text,
    fontSize: type.body,
    fontWeight: "800",
  },
  body: {
    color: colors.muted,
    fontSize: type.caption,
    lineHeight: 22,
  },
  warning: {
    color: colors.danger,
    fontSize: type.caption,
    lineHeight: 20,
    marginTop: space.xs,
  },
  item: {
    color: colors.text,
    fontSize: type.caption,
    lineHeight: 22,
  },
});
