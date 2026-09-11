function read(key: string): string {
  return process.env[key] ?? '';
}

export const env = {
  apiUrl: read('EXPO_PUBLIC_API_URL'),
  supabaseUrl: read('EXPO_PUBLIC_SUPABASE_URL'),
  supabaseAnonKey: read('EXPO_PUBLIC_SUPABASE_ANON_KEY'),
  livekitUrl: read('EXPO_PUBLIC_LIVEKIT_URL'),
};
