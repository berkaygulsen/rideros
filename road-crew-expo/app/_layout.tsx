import { DarkTheme, ThemeProvider } from '@react-navigation/native';
import * as Notifications from 'expo-notifications';
import { router, Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';

import '@/i18n';
import { registerLiveKitGlobals } from '@/lib/livekit';
import { payloadOf, registerForPush } from '@/lib/push';
import { stopOrphanedTracking } from '@/lib/ride-tracking';
import { isAuthReady, useAuthStore } from '@/store/auth';
import { colors } from '@/theme/tokens';

registerLiveKitGlobals();

void SplashScreen.preventAutoHideAsync();

const riderTheme = {
  ...DarkTheme,
  colors: {
    ...DarkTheme.colors,
    background: colors.bg,
    card: colors.surface,
    primary: colors.accent,
    text: colors.text,
    border: colors.border,
    notification: colors.danger,
  },
};

export default function RootLayout() {
  const bootstrap = useAuthStore((state) => state.bootstrap);
  const hydrated = useAuthStore((state) => state.hydrated);
  const session = useAuthStore((state) => state.session);
  const profileStatus = useAuthStore((state) => state.profileStatus);

  const profile = useAuthStore((state) => state.profile);
  const lastNotification = Notifications.useLastNotificationResponse();

  useEffect(() => {
    void bootstrap();
    // A force-kill leaves the location task running; nothing else stops it.
    void stopOrphanedTracking();
  }, [bootstrap]);

  // Register once there is a profile: the API keys push tokens by user.
  useEffect(() => {
    if (profile) {
      void registerForPush();
    }
  }, [profile]);

  // Tapping an SOS or a ride-started notification should open that ride.
  useEffect(() => {
    if (!lastNotification || !profile) {
      return;
    }
    const payload = payloadOf(lastNotification);
    // A club ride notification carries both ids; the ride is the useful one.
    if (payload.ride_id) {
      router.push(`/(app)/ride/${payload.ride_id}`);
    } else if (payload.club_id) {
      router.push(`/(app)/clubs/${payload.club_id}`);
    }
  }, [lastNotification, profile]);

  const ready = isAuthReady(hydrated, session, profileStatus);

  useEffect(() => {
    if (ready) {
      void SplashScreen.hideAsync();
    }
  }, [ready]);

  return (
    <ThemeProvider value={riderTheme}>
      <StatusBar style="light" />
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.bg } }}>
        <Stack.Screen name="index" />
        <Stack.Screen name="(auth)" />
        <Stack.Screen name="(app)" />
        <Stack.Screen name="reset-password" />
        <Stack.Screen name="join/[code]" />
        <Stack.Screen name="club/[code]" />
      </Stack>
    </ThemeProvider>
  );
}
