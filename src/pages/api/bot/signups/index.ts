import type { APIRoute } from 'astro';
import {
  resolveBotApiEnv,
  isAuthorizedBot,
  readBotNumber,
  serviceRpc,
  json,
  SignupInputError,
  type SubmitSignupResult,
} from '../../../../lib/signups';

export const prerender = false;

/**
 * POST /api/bot/signups: the Discord bot's /atcsignup (docs/signup-integration.md). JSON body:
 *   { discord_user_id, discord_username?, name, numbers: ["04", ...], iracing_id? }
 * 200 with submit_signup_request()'s result ({ status: 'pending' | 'all_taken', ... }), 400 for bad input,
 * 401 without the bot token. Must be application/json: checkOrigin only lets non-form cross-origin POSTs in.
 */
export const POST: APIRoute = async ({ request, locals }) => {
  const env = resolveBotApiEnv(locals);
  if (!(await isAuthorizedBot(request, env.botToken))) return json({ error: 'unauthorized' }, 401);

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return json({ error: 'Body must be JSON' }, 400);
  }

  // Shape checks only — the database function does the real validation.
  // Discord IDs must arrive as strings: as JSON numbers they exceed JS's safe
  // integer range and would silently round to someone else's ID.
  if (typeof body.discord_user_id !== 'string') {
    return json({ error: 'discord_user_id must be a string' }, 400);
  }
  // Strictly whole numbers (or digit strings) — Number() would turn null, ''
  // or true into 0/1 and save a sign-up for the wrong car.
  const toWholeNumber = (v: unknown): number | null => {
    if (typeof v === 'number') return Number.isSafeInteger(v) ? v : null;
    if (typeof v === 'string' && /^\d{1,15}$/.test(v.trim())) return Number(v.trim());
    return null;
  };
  const typed = Array.isArray(body.numbers) ? body.numbers.map(readBotNumber) : [];
  const numbers = typed.filter((n) => n !== null);
  if (numbers.length === 0 || numbers.length !== typed.length) {
    return json({ error: 'numbers must be a list of whole numbers, 1 to 3 digits each' }, 400);
  }
  const iracingRaw = body.iracing_id;
  const iracingId =
    iracingRaw === undefined || iracingRaw === null || iracingRaw === '' ? null : toWholeNumber(iracingRaw);
  if (iracingId === null && !(iracingRaw === undefined || iracingRaw === null || iracingRaw === '')) {
    return json({ error: 'iracing_id must be a whole number' }, 400);
  }

  try {
    const result = await serviceRpc<SubmitSignupResult>(env, 'submit_signup_request', {
      p_discord_user_id: body.discord_user_id,
      p_discord_username: typeof body.discord_username === 'string' ? body.discord_username : null,
      p_name: typeof body.name === 'string' ? body.name : '',
      p_numbers: numbers.map((n) => n.number),
      p_iracing_cust_id: iracingId,
      p_number_texts: numbers.map((n) => n.text),
    });
    return json(result);
  } catch (err) {
    if (err instanceof SignupInputError) return json({ error: err.message }, 400);
    console.error('Bot sign-up submission failed:', err);
    return json({ error: 'Could not save the sign-up' }, 500);
  }
};
