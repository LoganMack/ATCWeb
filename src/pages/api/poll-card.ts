import type { APIRoute } from 'astro';
import { resolveSupabaseEnv } from '../../lib/db/client';
import { getPollCard } from '../../lib/db/pollVotes';
import { readVoterToken } from '../../lib/polls/voterToken';

export const prerender = false;

/**
 * `{ poll: { id, title, description, closesAt } | null }` for the homepage card (poll voting FR10, BR7.2), fetched
 * after the cached homepage renders. It works logged out, reads the voter cookie but never sets one, and is
 * never shared-cached because the answer depends on who is asking. A failure answers `{ poll: null }`.
 */
export const GET: APIRoute = async ({ locals, request }) => {
  const env = resolveSupabaseEnv(locals);
  const accessToken = locals.session?.accessToken ?? null;
  const voterToken = accessToken ? null : readVoterToken(request.headers.get('cookie'));
  try {
    const card = await getPollCard(env, accessToken, voterToken);
    const poll = card
      ? { id: card.id, title: card.title, description: card.description, closesAt: card.closes_at }
      : null;
    return json({ poll }, 200);
  } catch (err) {
    console.error('Failed to load the homepage poll card:', err);
    return json({ poll: null }, 200);
  }
};

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'private, no-store' },
  });
}
