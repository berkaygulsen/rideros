import assert from 'node:assert/strict';
import test from 'node:test';

import { authErrorKey, AuthConfigError } from './auth-errors.ts';

test('a mistyped or expired code gets its own message, not the generic one', () => {
  // What supabase-js raises for a wrong six-digit code.
  assert.equal(
    authErrorKey({ code: 'otp_expired', message: 'Token has expired or is invalid' }),
    'auth.errors.invalidCode',
  );
  // Older releases send the same failure without the code.
  assert.equal(
    authErrorKey({ message: 'Token has expired or is invalid' }),
    'auth.errors.invalidCode',
  );
});

test('the errors a rider can act on keep their own copy', () => {
  assert.equal(authErrorKey({ code: 'invalid_credentials' }), 'auth.errors.invalidCredentials');
  assert.equal(authErrorKey({ code: 'email_exists' }), 'auth.errors.emailTaken');
  assert.equal(authErrorKey({ code: 'weak_password' }), 'auth.errors.weakPassword');
  assert.equal(
    authErrorKey({ code: 'over_email_send_rate_limit' }),
    'auth.errors.rateLimit',
  );
  assert.equal(authErrorKey(new AuthConfigError('not_configured')), 'auth.errors.notConfigured');
});

test('anything unrecognised still falls back', () => {
  assert.equal(authErrorKey({ code: 'something_new' }), 'auth.errors.generic');
  assert.equal(authErrorKey(null), 'auth.errors.generic');
});
