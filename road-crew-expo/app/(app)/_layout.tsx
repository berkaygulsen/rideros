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
    return <Redirect href="/(app)" />;
  }

  return (
    <Stack
      screenOptions={{
        headerShown: false,
        contentStyle: { backgroundColor: colors.bg },
      }}
    >
      <Stack.Screen name="index" />
      <Stack.Screen name="profile-setup" />
      <Stack.Screen name="voice-poc" />
    </Stack>
  );
}
