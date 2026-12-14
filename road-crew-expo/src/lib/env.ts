/**
 * Build-time configuration.
 *
 * Expo inlines `process.env.EXPO_PUBLIC_*` only when it is written as a static
 * member expression. Reading it dynamically (process.env[key]) works in
 * development, because the dev server injects the values at runtime, but ships
 * an empty string in a release build - so every URL below must stay literal.
 *
 * Values come from .env locally and from the matching profile in eas.json on
 * EAS Build (.env is gitignored and never uploaded).
 */
export const env = {
  apiUrl: process.env.EXPO_PUBLIC_API_URL ?? '',
  supabaseUrl: process.env.EXPO_PUBLIC_SUPABASE_URL ?? '',
  supabaseAnonKey: process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? '',
  livekitUrl: process.env.EXPO_PUBLIC_LIVEKIT_URL ?? '',
  // Public SDK keys, safe to ship: they can only read offerings and start a
  // purchase. The secret key that grants entitlements lives on the server.
  revenueCatIosKey: process.env.EXPO_PUBLIC_REVENUECAT_IOS_KEY ?? '',
  revenueCatAndroidKey: process.env.EXPO_PUBLIC_REVENUECAT_ANDROID_KEY ?? '',
};

/**
 * The bare host an invite link is shown under, e.g. "rideros.com.tr". Only for
 * display — every request still goes through env.apiUrl.
 */
export function inviteHost(): string {
  const host = env.apiUrl.replace(/^https?:\/\//, '').split('/')[0] ?? '';
  // The API lives on api.<domain>; invites are handed out on the bare domain.
  return host.replace(/^api\./, '');
}
