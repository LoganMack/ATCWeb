/** The logged-out voter's browser token (src/lib/polls/voterToken.ts; poll voting BR3.7, NFR2). */
import { describe, expect, it } from 'vitest';
import {
  VOTER_COOKIE,
  isVoterToken,
  newVoterToken,
  readVoterToken,
  voterCookie,
} from '../../src/lib/polls/voterToken';

describe('newVoterToken', () => {
  it('is 32 random bytes as 43 base64url characters', () => {
    const token = newVoterToken();
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(isVoterToken(token)).toBe(true);
    expect(newVoterToken()).not.toBe(token);
  });

  it('encodes the bytes it is given with the URL-safe alphabet and no padding', () => {
    const ones = newVoterToken((b) => b.fill(0xff));
    expect(ones).toBe('_'.repeat(42) + '8');
    const plusy = newVoterToken((b) => b.fill(0xfb));
    expect(plusy).toMatch(/-/);
    expect(plusy).not.toMatch(/[+/=]/);
  });
});

describe('readVoterToken', () => {
  const token = 'A'.repeat(43);

  it('finds the token among other cookies', () => {
    expect(readVoterToken(`theme=dark; ${VOTER_COOKIE}=${token}; sb=1`)).toBe(token);
    expect(readVoterToken(`${VOTER_COOKIE}=${token}`)).toBe(token);
  });

  it('is null with no header, no token, or a malformed one', () => {
    expect(readVoterToken(null)).toBeNull();
    expect(readVoterToken(undefined)).toBeNull();
    expect(readVoterToken('theme=dark')).toBeNull();
    expect(readVoterToken(`${VOTER_COOKIE}=short`)).toBeNull();
    expect(readVoterToken(`${VOTER_COOKIE}=${'A'.repeat(42)}+`)).toBeNull();
    expect(readVoterToken(`x${VOTER_COOKIE}=${token}`)).toBeNull();
  });

  it('rejects anything that is not a string', () => {
    expect(isVoterToken(42)).toBe(false);
    expect(isVoterToken(null)).toBe(false);
  });
});

describe('voterCookie', () => {
  it('is HttpOnly, Secure, SameSite=Lax, site-wide and kept for a year', () => {
    expect(voterCookie('t')).toBe('atc_voter=t; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=31536000');
  });
});
