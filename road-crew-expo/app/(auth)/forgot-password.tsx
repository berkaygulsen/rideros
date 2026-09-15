import { router } from "expo-router";
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/Button";
import { Screen } from "@/components/ui/Screen";
import { ScreenHeader } from "@/components/ui/ScreenHeader";
import { TextField } from "@/components/ui/TextField";
import { authErrorKey } from "@/lib/auth-errors";
import { useAuthStore } from "@/store/auth";
import { colors, space, type } from "@/theme/tokens";

export default function ForgotPasswordScreen() {
  const { t } = useTranslation();
  const requestPasswordReset = useAuthStore(
    (state) => state.requestPasswordReset,
  );
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const onSend = async () => {
    setErrorKey(null);
    setLoading(true);
    try {
      await requestPasswordReset(email);
      setSent(true);
    } catch (error) {
      setErrorKey(authErrorKey(error));
    } finally {
      setLoading(false);
    }
  };

  if (sent) {
    return (
      <Screen scroll>
        <ScreenHeader title={t("forgotPassword.sentTitle")} />
        <View style={styles.form}>
          <Text style={styles.body}>
            {t("forgotPassword.sentBody", { email: email.trim() })}
          </Text>
          <Text style={styles.body}>{t("forgotPassword.openOnPhone")}</Text>
          <Button
            label={t("forgotPassword.backToSignIn")}
            onPress={() => router.replace("/(auth)/sign-in")}
          />
        </View>
      </Screen>
    );
  }

  return (
    <Screen scroll>
      <ScreenHeader
        title={t("forgotPassword.title")}
        subtitle={t("forgotPassword.body")}
      />
      <View style={styles.form}>
        <TextField
          label={t("auth.email")}
          value={email}
          onChangeText={setEmail}
          placeholder={t("auth.emailPlaceholder")}
          keyboardType="email-address"
          autoComplete="email"
          textContentType="emailAddress"
        />
        {errorKey ? <Text style={styles.error}>{t(errorKey)}</Text> : null}
        <Button
          label={t("forgotPassword.submit")}
          onPress={() => void onSend()}
          loading={loading}
          disabled={!email.trim()}
        />
        <Button
          label={t("forgotPassword.backToSignIn")}
          variant="ghost"
          onPress={() => router.replace("/(auth)/sign-in")}
        />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  title: {
    color: colors.text,
    fontSize: type.title,
    fontWeight: "800",
    marginBottom: space.lg,
    marginTop: space.md,
  },
  form: {
    gap: space.md,
  },
  body: {
    color: colors.muted,
    fontSize: type.body,
    lineHeight: 24,
  },
  error: {
    color: colors.danger,
    fontSize: type.caption,
    textAlign: "center",
  },
});
