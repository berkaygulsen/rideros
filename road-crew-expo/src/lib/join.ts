/**
 * Ride codes use the server's alphabet, which drops the characters people
 * misread off a phone screen at a petrol station: 0/O and 1/I are not in it.
 */
const NOT_IN_ALPHABET = /[^23456789ABCDEFGHJKLMNPQRSTUVWXYZ]/g;

export const CODE_LENGTH = 6;

export function normalizeCode(value: string): string {
  return value.trim().toUpperCase().replace(NOT_IN_ALPHABET, '').slice(0, CODE_LENGTH);
}

/** Accepts a bare code, `rideros://join/CODE` or an https invite link. */
export function parseJoinPayload(value: string): string | null {
  const trimmed = value.trim();
  const fromLink = /\/join\/([^/?#\s]+)/i.exec(trimmed);
  if (fromLink) {
    return sixChars(fromLink[1]);
  }
  // Some other URL. Stripping its punctuation can leave six letters that look
  // like a code ("https://example.com" -> HTTPSE); it is not one.
  if (/[:/]/.test(trimmed)) {
    return null;
  }
  return sixChars(trimmed);
}

function sixChars(value: string): string | null {
  const code = normalizeCode(value);
  return code.length === CODE_LENGTH ? code : null;
}
