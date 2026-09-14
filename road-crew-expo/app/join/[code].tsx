import { Redirect, useLocalSearchParams } from 'expo-router';

import { normalizeCode } from '@/lib/join';
import { useAuthStore } from '@/store/auth';

/**
 * Where `rideros://join/CODE` and the https invite link land. It only routes:
 * an invite that arrives while signed out should end at the sign-in screen,
 * not at a ride the rider cannot join yet.
 */
export default function JoinDeepLink() {
  const { code } = useLocalSearchParams<{ code: string }>();
  const session = useAuthStore((state) => state.session);
  const hydrated = useAuthStore((state) => state.hydrated);

  if (!hydrated) {
    return null;
  }
  if (!session) {
    return <Redirect href="/(auth)/welcome" />;
  }
  return <Redirect href={`/(app)/ride/join?code=${normalizeCode(code ?? '')}`} />;
}
