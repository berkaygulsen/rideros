import { useEffect, useMemo, useState } from 'react';
import * as Linking from 'expo-linking';

/**
 * The two mails Supabase sends the rider — recover your password, confirm your
 * address — come back to the app as the same shape of link, so both screens
 * read them through here.
 */
export type AuthLink =
  | { accessToken: string; refreshToken: string }
  | { code: string }
  | { error: string }
  | null;

/**
 * Supabase returns the session in the fragment, which expo-router does not
 * expose as a param, and React Native's URLSearchParams is not dependable
 * enough to lean on for something that only runs once.
 */
export function parseAuthLink(url: string | null): AuthLink {
  if (!url) {
    return null;
  }
  const marker = url.search(/[#?]/);
  if (marker === -1) {
    return null;
  }
  const params: Record<string, string> = {};
  for (const pair of url.slice(marker + 1).split(/[&#?]/)) {
    const eq = pair.indexOf('=');
    if (eq === -1) {
      continue;
    }
    params[decodeURIComponent(pair.slice(0, eq))] = decodeURIComponent(pair.slice(eq + 1));
  }
  if (params.error || params.error_description || params.error_code) {
    return { error: params.error_description || params.error_code || params.error };
  }
  if (params.access_token && params.refresh_token) {
    return { accessToken: params.access_token, refreshToken: params.refresh_token };
  }
  // The PKCE shape of the same link.
  if (params.code) {
    return { code: params.code };
  }
  return null;
}

/**
 * The link that opened the app, whether it arrived while the screen was already
 * mounted or brought the app up from cold.
 */
export function useAuthLink(): AuthLink {
  const url = Linking.useURL();

  // useURL only reports links that arrive while the screen is mounted; a cold
  // start from the mail app delivers the link through getInitialURL instead.
  const [initialUrl, setInitialUrl] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    let cancelled = false;
    void Linking.getInitialURL()
      .then((value) => !cancelled && setInitialUrl(value))
      .catch(() => !cancelled && setInitialUrl(null));
    return () => {
      cancelled = true;
    };
  }, []);

  return useMemo(() => parseAuthLink(url) ?? parseAuthLink(initialUrl ?? null), [url, initialUrl]);
}
