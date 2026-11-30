/**
 * The logged-out voter's browser token (BR3.7, NFR2): 32 random bytes as base64url, kept in an HttpOnly cookie
 * for a year. The database stores only its SHA-256, so the cookie alone links a browser to its response.
 */
export const VOTER_COOKIE = 'atc_voter';
export const VOTER_COOKIE_MAX_AGE = 31_536_000;

const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

function base64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** A new token: 32 bytes from the platform's CSPRNG, 43 characters. */
export function newVoterToken(random: (bytes: Uint8Array) => Uint8Array = (b) => crypto.getRandomValues(b)): string {
  return base64Url(random(new Uint8Array(32)));
}

export function isVoterToken(value: unknown): value is string {
  return typeof value === 'string' && TOKEN_PATTERN.test(value);
}

/** The token from a Cookie header, or null when there is none or it is malformed. */
export function readVoterToken(cookieHeader: string | null | undefined): string | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(';')) {
    const eq = part.indexOf('=');
    if (eq < 0 || part.slice(0, eq).trim() !== VOTER_COOKIE) continue;
    const value = part.slice(eq + 1).trim();
    return isVoterToken(value) ? value : null;
  }
  return null;
}

/** The Set-Cookie value for a token. */
export function voterCookie(token: string): string {
  return `${VOTER_COOKIE}=${token}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${VOTER_COOKIE_MAX_AGE}`;
}
