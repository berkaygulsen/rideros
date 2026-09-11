import AsyncStorage from '@react-native-async-storage/async-storage';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

import { env } from './env';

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
        storage: AsyncStorage,
        autoRefreshToken: true,
        persistSession: true,
        detectSessionInUrl: false,
      },
    })
  : null;
