import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { AppState, Platform } from 'react-native';

import { env } from './env';
import { sessionStorage } from './secure-session-storage';

export function isSupabaseConfigured(): boolean {
  return (
    env.supabaseUrl.startsWith('https://') &&
    env.supabaseUrl.includes('.supabase.co') &&
    !env.supabaseUrl.includes('xxxx') &&
    env.supabaseAnonKey.length > 20 &&
    !env.supabaseAnonKey.startsWith('eyJ...')
  );
}

export const supabase: SupabaseClient | null = isSupabaseConfigured()
  ? createClient(env.supabaseUrl, env.supabaseAnonKey, {
      auth: {
        storage: sessionStorage,
        autoRefreshToken: true,
        persistSession: true,
        detectSessionInUrl: false,
      },
    })
  : null;

// React Native timers are unreliable in the background, so supabase-js
// refreshes only while the app is active and catches up when it returns.
// Code that may run in the background calls getAccessToken() instead of
// trusting a cached token.
if (supabase && Platform.OS !== 'web') {
  AppState.addEventListener('change', (state) => {
    if (state === 'active') {
      void supabase.auth.startAutoRefresh();
    } else {
      void supabase.auth.stopAutoRefresh();
    }
  });
}

/** Current access token, refreshed first if it has expired. */
export async function getAccessToken(): Promise<string | null> {
  if (!supabase) {
    return null;
  }
  const { data } = await supabase.auth.getSession();
  return data.session?.access_token ?? null;
}
