export class AuthConfigError extends Error {
  // A plain field rather than a parameter property: node --test strips types
  // without compiling them, and parameter properties are real code.
  readonly code: 'not_configured';

  constructor(code: 'not_configured') {
    super(code);
    this.name = 'AuthConfigError';
    this.code = code;
  }
}

export function authErrorKey(error: unknown): string {
  if (error instanceof AuthConfigError) {
    return 'auth.errors.notConfigured';
  }

  const code =
    error && typeof error === 'object' && 'code' in error
      ? String((error as { code: unknown }).code)
      : '';

  switch (code) {
    case 'invalid_credentials':
      return 'auth.errors.invalidCredentials';
    case 'user_already_exists':
    case 'email_exists':
      return 'auth.errors.emailTaken';
    case 'email_not_confirmed':
      return 'auth.errors.emailNotConfirmed';
    case 'weak_password':
      return 'auth.errors.weakPassword';
    case 'over_email_send_rate_limit':
      return 'auth.errors.rateLimit';
    // Supabase does not distinguish a mistyped code from an expired one, and
    // neither does the copy: the rider's next move is the same either way.
    case 'otp_expired':
      return 'auth.errors.invalidCode';
    default:
      break;
  }

  const message =
    error && typeof error === 'object' && 'message' in error
      ? String((error as { message: unknown }).message).toLowerCase()
      : '';

  if (message.includes('expired or is invalid') || message.includes('invalid otp')) {
    return 'auth.errors.invalidCode';
  }
  if (message.includes('invalid login')) {
    return 'auth.errors.invalidCredentials';
  }
  if (message.includes('already registered') || message.includes('already been registered')) {
    return 'auth.errors.emailTaken';
  }
  if (message.includes('email not confirmed')) {
    return 'auth.errors.emailNotConfirmed';
  }
  if (message.includes('password')) {
    return 'auth.errors.weakPassword';
  }

  return 'auth.errors.generic';
}
