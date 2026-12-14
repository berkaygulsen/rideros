import { ApiError } from './api';
import { getAccessToken } from './supabase';

/**
 * The access token for an API call, refreshed if needed. Always call this
 * instead of reading a cached session: a ride can outlive a token, and code
 * that runs in the background may not have looked at the session in an hour.
 */
export async function requireToken(): Promise<string> {
  const token = await getAccessToken();
  if (!token) {
    throw new ApiError(401, 'unauthorized', 'not signed in', 'missing_token');
  }
  return token;
}
