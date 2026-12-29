import type { APIRoute } from 'astro';
import { isAuthorizedBot, json } from '../../../lib/signups';
import { getSpotterJobs, resolveSpotterEnv } from '../../../lib/spotterRenders';

export const prerender = false;

/** GET /api/spotter/jobs: the Spotter Guide pictures still to make (docs/spotter-guide.md). */
export const GET: APIRoute = async ({ request, locals }) => {
  const env = resolveSpotterEnv(locals);
  if (!(await isAuthorizedBot(request, env.botToken))) return json({ error: 'unauthorized' }, 401);
  try {
    return json(await getSpotterJobs(env));
  } catch (err) {
    console.error('Spotter jobs failed:', err);
    return json({ error: 'Could not load the pictures to make' }, 500);
  }
};
