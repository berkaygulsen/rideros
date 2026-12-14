import { Redirect, Stack, useSegments } from 'expo-router';

import { useAuthStore } from '@/store/auth';
import { colors } from '@/theme/tokens';

export default function AppLayout() {
  const session = useAuthStore((state) => state.session);
  const profileStatus = useAuthStore((state) => state.profileStatus);
  const segments = useSegments();
  const onSetup = segments[segments.length - 1] === 'profile-setup';

  if (!session) {
    return <Redirect href="/(auth)/welcome" />;
  }

  if (profileStatus === 'missing' && !onSetup) {
    return <Redirect href="/(app)/profile-setup" />;
  }

  if (profileStatus === 'error') {
    return <Redirect href="/" />;
  }

  if (profileStatus === 'ready' && onSetup) {
    return <Redirect href="/(app)/(tabs)" />;
  }

  return (
    <Stack
      screenOptions={{
        headerShown: false,
        contentStyle: { backgroundColor: colors.bg },
      }}
    >
      <Stack.Screen name="(tabs)" />
      <Stack.Screen name="profile-setup" />
      <Stack.Screen name="ride/create" />
      <Stack.Screen name="ride/join" />
      <Stack.Screen name="ride/edit/[id]" />
      {/* Voice and the live map own the screen; a swipe back mid-ride is a
          gesture a rider makes by accident in a tank bag. */}
      <Stack.Screen name="ride/[id]" options={{ gestureEnabled: false }} />
      <Stack.Screen name="history/index" />
      <Stack.Screen name="history/[id]" />
      <Stack.Screen name="gpx/[id]" />
      <Stack.Screen name="segments/index" />
      <Stack.Screen name="segments/new" />
      <Stack.Screen name="segments/[id]" />
      <Stack.Screen name="paywall" />
      <Stack.Screen name="settings" />
      <Stack.Screen name="permissions" />
      <Stack.Screen name="notifications" />
      <Stack.Screen name="delete-account" />
      <Stack.Screen name="garage/index" />
      <Stack.Screen name="garage/new" />
      <Stack.Screen name="garage/[id]/index" />
      <Stack.Screen name="garage/[id]/edit" />
      <Stack.Screen name="garage/[id]/reminder" />
      <Stack.Screen name="garage/[id]/expense" />
      <Stack.Screen name="garage/[id]/logbook" />
      <Stack.Screen name="schedules/index" />
      <Stack.Screen name="schedules/new" />
      <Stack.Screen name="clubs/create" />
      <Stack.Screen name="clubs/join" />
      <Stack.Screen name="clubs/[id]/index" />
      <Stack.Screen name="clubs/[id]/members" />
      <Stack.Screen name="clubs/[id]/settings" />
      <Stack.Screen name="clubs/[id]/schedule" />
      <Stack.Screen name="clubs/[id]/credits" />
      <Stack.Screen name="help/index" />
      <Stack.Screen name="help/[partnerId]" />
      {/* Opened from a push, so it is often the first screen in the stack --
          ScreenHeader's goBack already falls back to the tabs for exactly
          that case. */}
      <Stack.Screen name="angel/[alertId]" />
      <Stack.Screen name="posts/[postId]" />
    </Stack>
  );
}
