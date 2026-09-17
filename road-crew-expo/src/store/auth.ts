import type { Session, User } from '@supabase/supabase-js';
import { create } from 'zustand';

import i18n from '@/i18n';
import {
  ApiError,
  deleteAccount,
  getMe,
  upsertMe,
  type UpsertMeBody,
  type UserProfile,
} from '@/lib/api';
import { AuthConfigError } from '@/lib/auth-errors';
import { configureBilling, resetBilling } from '@/lib/billing';
import { unregisterPush } from '@/lib/push';
import { getAccessToken, supabase } from '@/lib/supabase';

export type ProfileStatus = 'idle' | 'loading' | 'ready' | 'missing' | 'error';

type AuthState = {
  hydrated: boolean;
  session: Session | null;
  user: User | null;
  profile: UserProfile | null;
  profileStatus: ProfileStatus;
  profileError: string | null;
  bootstrap: () => Promise<void>;
  signIn: (email: string, password: string) => Promise<void>;
  signUp: (
    email: string,
    password: string,
  ) => Promise<{ needsEmailConfirm: boolean; alreadyRegistered: boolean }>;
  signOut: () => Promise<void>;
  /** Sends the recovery mail. Resolves even for an unknown address. */
  requestPasswordReset: (email: string) => Promise<void>;
  /** Opens the session the recovery link carries, so the password can be set. */
  /** Finishes a sign-up with the six-digit code the confirmation mail carries. */
  verifySignUpCode: (email: string, code: string) => Promise<void>;
  /** Sends that mail again, for the rider who never got the first one. */
  resendSignUpCode: (email: string) => Promise<void>;
  openSessionFromLink: (accessToken: string, refreshToken: string) => Promise<void>;
  /** The same thing for the PKCE shape of the link, which carries a code. */
  exchangeLinkCode: (code: string) => Promise<void>;
  setPassword: (password: string) => Promise<void>;
  deleteAccount: () => Promise<void>;
  saveProfile: (body: UpsertMeBody) => Promise<void>;
  retryProfile: () => Promise<void>;
  /** Re-reads the profile without flashing the loading state, after a purchase. */
  refreshProfile: () => Promise<void>;
};

let bootstrapped = false;

/**
 * Where the recovery mail sends the rider back to. A custom scheme rather than
 * a web page: the password has to be typed in the app, and the app is where
 * the session it carries is useful. The same value must be on Supabase's
 * redirect allow list.
 */
export function passwordResetRedirect(): string {
  return 'rideros://reset-password';
}

function applyLocale(locale: string | undefined) {
  if (!locale) {
    return;
  }
  const lng = locale.toLowerCase().startsWith('tr') ? 'tr' : 'en';
  void i18n.changeLanguage(lng);
}

async function loadProfile(token: string): Promise<{
  profile: UserProfile | null;
  profileStatus: Exclude<ProfileStatus, 'idle' | 'loading'>;
  profileError: string | null;
}> {
  try {
    const profile = await getMe(token);
    applyLocale(profile.locale);
    // RevenueCat is keyed by our own user id, which is what lets the store
    // webhook credit the right rider.
    void configureBilling(profile.id);
    return { profile, profileStatus: 'ready', profileError: null };
  } catch (error) {
    if (
      error instanceof ApiError &&
      (error.reason === 'user_not_found' || (!error.reason && error.code === 'not_found'))
    ) {
      return { profile: null, profileStatus: 'missing', profileError: null };
    }
    const message = error instanceof Error ? error.message : 'profile load failed';
    return { profile: null, profileStatus: 'error', profileError: message };
  }
}

async function applySession(session: Session | null, event?: string) {
  if (!session) {
    useAuthStore.setState({
      hydrated: true,
      session: null,
      user: null,
      profile: null,
      profileStatus: 'idle',
      profileError: null,
    });
    return;
  }

  const current = useAuthStore.getState();
  if (
    current.session?.access_token === session.access_token &&
    current.profileStatus !== 'idle' &&
    current.profileStatus !== 'error'
  ) {
    useAuthStore.setState({
      hydrated: true,
      session,
      user: session.user,
    });
    return;
  }

  if (
    event === 'TOKEN_REFRESHED' &&
    current.user?.id === session.user.id &&
    (current.profileStatus === 'ready' || current.profileStatus === 'missing')
  ) {
    useAuthStore.setState({
      hydrated: true,
      session,
      user: session.user,
    });
    return;
  }

  useAuthStore.setState({
    session,
    user: session.user,
    profileStatus: 'loading',
    profileError: null,
  });

  const token = session.access_token;
  const loaded = await loadProfile(token);
  if (useAuthStore.getState().session?.access_token !== token) {
    return;
  }

  useAuthStore.setState({
    hydrated: true,
    ...loaded,
  });
}

export const useAuthStore = create<AuthState>((set, get) => ({
  hydrated: false,
  session: null,
  user: null,
  profile: null,
  profileStatus: 'idle',
  profileError: null,

  bootstrap: async () => {
    if (bootstrapped) {
      return;
    }
    bootstrapped = true;

    if (!supabase) {
      set({
        hydrated: true,
        session: null,
        user: null,
        profile: null,
        profileStatus: 'idle',
        profileError: null,
      });
      return;
    }

    const { data } = await supabase.auth.getSession();
    await applySession(data.session);

    supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'INITIAL_SESSION') {
        return;
      }
      void applySession(session, event);
    });
  },

  signIn: async (email, password) => {
    if (!supabase) {
      throw new AuthConfigError('not_configured');
    }
    const { data, error } = await supabase.auth.signInWithPassword({
      email: email.trim(),
      password,
    });
    if (error) {
      throw error;
    }
    await applySession(data.session, 'SIGNED_IN');
  },

  signUp: async (email, password) => {
    if (!supabase) {
      throw new AuthConfigError('not_configured');
    }
    const { data, error } = await supabase.auth.signUp({
      email: email.trim(),
      password,
    });
    if (error) {
      throw error;
    }
    // Supabase hides "this email is already registered" to stop people probing
    // for addresses: it answers 200 with a user that has no identities, sends
    // no email, and creates nothing. Without this check the app would tell the
    // rider to go and look for a mail that is never coming.
    const alreadyRegistered = data.user != null && (data.user.identities?.length ?? 0) === 0;
    if (data.session) {
      await applySession(data.session, 'SIGNED_IN');
    }
    return { needsEmailConfirm: !alreadyRegistered && data.session == null, alreadyRegistered };
  },

  requestPasswordReset: async (email) => {
    if (!supabase) {
      throw new AuthConfigError('not_configured');
    }
    // Supabase answers the same way for an address it has never seen, so that
    // nobody can use this screen to find out who has an account. The UI says
    // "if that address is registered" for the same reason.
    const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
      redirectTo: passwordResetRedirect(),
    });
    if (error) {
      throw error;
    }
  },

  verifySignUpCode: async (email, code) => {
    if (!supabase) {
      throw new AuthConfigError('not_configured');
    }
    const { data, error } = await supabase.auth.verifyOtp({
      email: email.trim(),
      token: code.trim(),
      type: 'signup',
    });
    if (error) {
      throw error;
    }
    await applySession(data.session, 'SIGNED_IN');
  },

  resendSignUpCode: async (email) => {
    if (!supabase) {
      throw new AuthConfigError('not_configured');
    }
    const { error } = await supabase.auth.resend({ type: 'signup', email: email.trim() });
    if (error) {
      throw error;
    }
  },

  openSessionFromLink: async (accessToken, refreshToken) => {
    if (!supabase) {
      throw new AuthConfigError('not_configured');
    }
    const { error } = await supabase.auth.setSession({
      access_token: accessToken,
      refresh_token: refreshToken,
    });
    if (error) {
      throw error;
    }
    // Deliberately not awaiting applySession: setSession already fires the auth
    // listener, which loads the profile. Waiting for that here would make a
    // slow profile request look like a broken recovery link.
  },

  exchangeLinkCode: async (code) => {
    if (!supabase) {
      throw new AuthConfigError('not_configured');
    }
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (error) {
      throw error;
    }
  },

  setPassword: async (password) => {
    if (!supabase) {
      throw new AuthConfigError('not_configured');
    }
    const { error } = await supabase.auth.updateUser({ password });
    if (error) {
      throw error;
    }
  },

  signOut: async () => {
    // While the session is still valid: the API authenticates the delete.
    await unregisterPush();
    await resetBilling();
    if (supabase) {
      await supabase.auth.signOut();
    }
    set({
      session: null,
      user: null,
      profile: null,
      profileStatus: 'idle',
      profileError: null,
    });
  },

  deleteAccount: async () => {
    const token = await getAccessToken();
    if (!token) {
      throw new ApiError(401, 'unauthorized', 'not signed in');
    }
    await unregisterPush();
    await resetBilling();
    await deleteAccount(token);
    // The Supabase user is gone, so signOut may fail server-side; the local
    // session has to be cleared either way.
    try {
      await supabase?.auth.signOut();
    } catch {
      // ignored: the account no longer exists
    }
    set({
      session: null,
      user: null,
      profile: null,
      profileStatus: 'idle',
      profileError: null,
    });
  },

  saveProfile: async (body) => {
    const token = get().session?.access_token;
    if (!token) {
      throw new ApiError(401, 'unauthorized', 'not signed in');
    }
    const profile = await upsertMe(token, body);
    applyLocale(profile.locale);
    set({ profile, profileStatus: 'ready', profileError: null });
  },

  refreshProfile: async () => {
    const token = await getAccessToken();
    if (!token) {
      return;
    }
    try {
      const profile = await getMe(token);
      applyLocale(profile.locale);
      set({ profile, profileStatus: 'ready', profileError: null });
    } catch {
      // Keep whatever is on screen: this only ever runs to pick up a change.
    }
  },

  retryProfile: async () => {
    const session = get().session;
    if (!session) {
      return;
    }
    set({ profileStatus: 'idle', profileError: null });
    await applySession(session);
  },
}));

/** What the app offers. What it allows is decided by the server. */
export function useIsPro(): boolean {
  return useAuthStore((state) => state.profile?.plan === 'pro');
}

export function isAuthReady(
  hydrated: boolean,
  session: Session | null,
  profileStatus: ProfileStatus,
): boolean {
  if (!hydrated) {
    return false;
  }
  if (!session) {
    return true;
  }
  return profileStatus !== 'idle' && profileStatus !== 'loading';
}
