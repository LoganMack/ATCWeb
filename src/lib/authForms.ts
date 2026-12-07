/**
 * The decisions behind the sign-up, sign-in and forgot-password pages (intent 261207-signup-abuse; WF1-WF3,
 * BR1.2, BR1.4, BR2.8, BR3.1, BR3.2). Each page reads its form once, calls one of these and renders what
 * comes back, so the order (fields, bot check, limit, Supabase, release) is defined and tested here.
 */

import type { SupabaseEnv } from './db/client';
import {
  AuthError,
  BOT_CHECK_MESSAGE,
  isCaptchaFailure,
  readBotCheckToken,
  requestPasswordReset,
  signInWithPassword,
  signUp,
  type Session,
} from './auth';
import {
  claimAuthAttempt,
  releaseAuthAttempt,
  type AttemptReason,
  type AuthAttemptEnv,
} from './authAttempts';
import { validatePassword } from './password';

export const IP_LIMIT_MESSAGE = 'Too many attempts, please try again later.';
export const SITE_LIMIT_MESSAGE =
  'Sign-ups are busy right now, please try again in an hour or contact an admin on the league Discord.';
export const SIGNUP_FAILED_MESSAGE = "Sign-up didn't go through. Check your details and try again.";
export const LOGIN_FAILED_MESSAGE = "Email or password is incorrect, or the account isn't confirmed yet.";
export const RESET_FAILED_MESSAGE = "Couldn't send the reset link. Try again.";

/** What the protected pages need besides the form: the Auth env, the limits' env and the request. */
export interface AuthFormDeps {
  supabase: SupabaseEnv;
  attempts: AuthAttemptEnv;
  request: Request;
  /** The Turnstile site key; '' means no bot check is configured (BR1.3). */
  siteKey: string;
}

/** A log-safe description of an Auth failure: status and code only, since GoTrue's text can echo the email. */
export function describeAuthFailure(err: unknown): string {
  if (err instanceof AuthError) return `status ${err.status}${err.errorCode ? ` (${err.errorCode})` : ''}`;
  return err instanceof Error ? err.name : 'unknown error';
}

export function limitMessage(reason: AttemptReason): string {
  return reason === 'site_limit' ? SITE_LIMIT_MESSAGE : IP_LIMIT_MESSAGE;
}

/** True when a bot check is configured but the form brought no token (BR1.2). */
function missingToken(deps: AuthFormDeps, token: string): boolean {
  return deps.siteKey !== '' && token === '';
}

// --- Sign-up (WF1) -----------------------------------------------------------------------------------------

export interface SignupForm {
  email: string;
  password: string;
  confirmPassword: string;
  displayName: string;
  honeypot: string;
  token: string;
}

export function readSignupForm(form: FormData): SignupForm {
  return {
    email: String(form.get('email') ?? '').trim(),
    password: String(form.get('password') ?? ''),
    confirmPassword: String(form.get('confirm_password') ?? ''),
    // Stored in the profile and shown on the site: control characters out, at most 60 characters.
    // eslint-disable-next-line no-control-regex
    displayName: String(form.get('display_name') ?? '')
      .replace(/[\u0000-\u001f\u007f]/g, '')
      .trim()
      .slice(0, 60),
    // A hidden field people never see; scripts that fill every input trip it (FR7.1).
    honeypot: String(form.get('website') ?? '').trim(),
    token: readBotCheckToken(form),
  };
}

export type SignupOutcome =
  { kind: 'check-email' } | { kind: 'session'; session: Session } | { kind: 'error'; message: string };

function signupFieldProblem(input: SignupForm): string | null {
  if (!input.email || !input.password) return 'Enter an email and a password.';
  if (input.email.length > 254) return 'That email address is too long.';
  const passwordProblem = validatePassword(input.password);
  if (passwordProblem) return passwordProblem;
  if (input.password !== input.confirmPassword) return "Passwords don't match.";
  return null;
}

/**
 * Runs one sign-up. Everyone who gets past the checks and the limit sees the same "Check your email" answer,
 * whether or not the address already has an account (BR3.1); only the session path (email confirmation off in
 * Supabase) differs. A failed bot check releases the attempt (BR2.5); any other failure keeps it counted,
 * because Supabase may already have sent an email.
 */
export async function runSignup(
  input: SignupForm,
  deps: AuthFormDeps,
  redirectTo: string,
): Promise<SignupOutcome> {
  if (input.honeypot) return { kind: 'check-email' };
  const problem = signupFieldProblem(input);
  if (problem) return { kind: 'error', message: problem };
  if (missingToken(deps, input.token)) return { kind: 'error', message: BOT_CHECK_MESSAGE };

  const attempt = await claimAuthAttempt(deps.attempts, deps.request, 'signup');
  if (!attempt.allowed) return { kind: 'error', message: limitMessage(attempt.reason) };

  try {
    const result = await signUp(
      deps.supabase,
      input.email,
      input.password,
      input.displayName || undefined,
      redirectTo,
      input.token || undefined,
    );
    return result.kind === 'session' ? result : { kind: 'check-email' };
  } catch (err) {
    if (isCaptchaFailure(err)) {
      await releaseAuthAttempt(deps.attempts, attempt.attemptId);
      return { kind: 'error', message: BOT_CHECK_MESSAGE };
    }
    console.error('Sign-up failed:', describeAuthFailure(err));
    return { kind: 'error', message: SIGNUP_FAILED_MESSAGE };
  }
}

// --- Sign-in (WF2) -----------------------------------------------------------------------------------------

export type LoginOutcome = { kind: 'session'; session: Session } | { kind: 'error'; message: string };

/**
 * One sign-in. Sign-in sends no email, so no limit is counted. A failed bot check says so; every other
 * failure keeps the single message, so the page never reveals whether an email has an account.
 */
export async function runLogin(
  input: { email: string; password: string; token: string },
  deps: Pick<AuthFormDeps, 'supabase' | 'siteKey'>,
): Promise<LoginOutcome> {
  if (!input.email || !input.password)
    return { kind: 'error', message: 'Enter both an email and a password.' };
  if (deps.siteKey !== '' && input.token === '') return { kind: 'error', message: BOT_CHECK_MESSAGE };
  try {
    const session = await signInWithPassword(
      deps.supabase,
      input.email,
      input.password,
      input.token || undefined,
    );
    return { kind: 'session', session };
  } catch (err) {
    if (isCaptchaFailure(err)) return { kind: 'error', message: BOT_CHECK_MESSAGE };
    // The reason goes to the log, never the page; the message holds no address.
    console.error('Login failed:', describeAuthFailure(err));
    return { kind: 'error', message: LOGIN_FAILED_MESSAGE };
  }
}

// --- Forgot password (WF3) ---------------------------------------------------------------------------------

export type ForgotPasswordOutcome = { kind: 'sent' } | { kind: 'error'; message: string };

/**
 * One reset request from the forgot-password form. GoTrue answers unknown addresses like known ones, so
 * "sent" is shown whenever the request reached it; failures show a plain message, never Supabase's text
 * (BR3.2).
 */
export async function runForgotPassword(
  input: { email: string; token: string },
  deps: AuthFormDeps,
  redirectTo: string,
): Promise<ForgotPasswordOutcome> {
  if (!input.email) return { kind: 'error', message: 'Enter your email.' };
  if (input.email.length > 254) return { kind: 'error', message: 'That email address is too long.' };
  if (missingToken(deps, input.token)) return { kind: 'error', message: BOT_CHECK_MESSAGE };

  const attempt = await claimAuthAttempt(deps.attempts, deps.request, 'reset');
  if (!attempt.allowed) return { kind: 'error', message: IP_LIMIT_MESSAGE };

  try {
    await requestPasswordReset(deps.supabase, input.email, redirectTo, input.token || undefined);
    return { kind: 'sent' };
  } catch (err) {
    if (isCaptchaFailure(err)) {
      await releaseAuthAttempt(deps.attempts, attempt.attemptId);
      return { kind: 'error', message: BOT_CHECK_MESSAGE };
    }
    console.error('Failed to request password reset:', describeAuthFailure(err));
    return { kind: 'error', message: RESET_FAILED_MESSAGE };
  }
}
