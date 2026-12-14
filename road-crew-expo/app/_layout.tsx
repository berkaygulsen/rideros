import { DarkTheme, ThemeProvider } from '@react-navigation/native';
import {
  IBMPlexMono_400Regular,
  IBMPlexMono_500Medium,
} from '@expo-google-fonts/ibm-plex-mono';
import {
  SpaceGrotesk_400Regular,
  SpaceGrotesk_500Medium,
  SpaceGrotesk_700Bold,
  useFonts,
} from '@expo-google-fonts/space-grotesk';
import * as Notifications from 'expo-notifications';
import { router, Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';

import '@/i18n';
import { registerLiveKitGlobals } from '@/lib/livekit';
import { loadPrefs } from '@/lib/prefs';
import { loadOffline } from '@/lib/offline-store';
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
  const [fontsLoaded] = useFonts({
    SpaceGrotesk_400Regular,
    SpaceGrotesk_500Medium,
    SpaceGrotesk_700Bold,
    IBMPlexMono_400Regular,
    IBMPlexMono_500Medium,
  });
  const bootstrap = useAuthStore((state) => state.bootstrap);
  const hydrated = useAuthStore((state) => state.hydrated);
  const session = useAuthStore((state) => state.session);
  const profileStatus = useAuthStore((state) => state.profileStatus);

  const profile = useAuthStore((state) => state.profile);
  const lastNotification = Notifications.useLastNotificationResponse();

  useEffect(() => {
    void bootstrap();
    // Glove mode and the spoken warnings are read synchronously by the
    // background location task, which cannot await storage on every fix.
    void loadPrefs();
    // The offline queue and the road cache, read once so the location task
    // never has to await a disk read on a fix. Same reasoning as loadPrefs.
    void loadOffline();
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
    // A volunteer call first: it is the only notification here where somebody
    // is on the floor and this rider is a stranger who has to decide quickly.
    if (payload.type === 'angel_call' && payload.alert_id) {
      router.push({
        pathname: '/(app)/angel/[alertId]',
        params: {
          alertId: payload.alert_id,
          distance: String(payload.distance_m ?? ''),
          bearing: String(payload.bearing ?? ''),
        },
      });
      return;
    }
    // A club ride notification carries both ids; the ride is the useful one.
    if (payload.ride_id) {
      router.push(`/(app)/ride/${payload.ride_id}`);
    } else if (payload.club_id) {
      router.push(`/(app)/clubs/${payload.club_id}`);
    }
  }, [lastNotification, profile]);

  // Holding the splash until the faces land avoids the frame where every label
  // is set in the system font and then jumps.
  const ready = isAuthReady(hydrated, session, profileStatus) && fontsLoaded;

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
        <Stack.Screen name="join/[code]" />
        <Stack.Screen name="club/[code]" />
      </Stack>
    </ThemeProvider>
  );
}
