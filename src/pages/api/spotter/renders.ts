import type { APIRoute } from 'astro';
import { isAuthorizedBot, json } from '../../../lib/signups';
import {
  clearStaleSpotterRenders,
  resolveSpotterEnv,
  saveSpotterRender,
  SPOTTER_IMAGE_MAX_BYTES,
} from '../../../lib/spotterRenders';

export const prerender = false;

/**
 * POST /api/spotter/renders?livery=<id>&fingerprint=<from jobs>: one picture, as an image/webp body.
 * 200 { status: 'saved' | 'outdated' }; 400 for anything that isn't a small WebP.
 */
export const POST: APIRoute = async ({ request, locals, url }) => {
  const env = resolveSpotterEnv(locals);
  if (!(await isAuthorizedBot(request, env.botToken))) return json({ error: 'unauthorized' }, 401);
  if (Number(request.headers.get('Content-Length') ?? 0) > SPOTTER_IMAGE_MAX_BYTES) {
    return json({ error: 'The picture is too large' }, 413);
  }
  try {
    const bytes = new Uint8Array(await request.arrayBuffer());
    const livery = url.searchParams.get('livery') ?? '';
    const status = await saveSpotterRender(env, livery, url.searchParams.get('fingerprint') ?? '', bytes);
    if (status === 'invalid')
      return json({ error: 'Send a WebP picture for a job from /api/spotter/jobs' }, 400);
    return json({ status });
  } catch (err) {
    console.error('Spotter picture failed:', err);
    return json({ error: 'Could not save the picture' }, 500);
  }
};

/** DELETE /api/spotter/renders: removes pictures no longer wanted. The script calls it last. */
export const DELETE: APIRoute = async ({ request, locals }) => {
  const env = resolveSpotterEnv(locals);
  if (!(await isAuthorizedBot(request, env.botToken))) return json({ error: 'unauthorized' }, 401);
  try {
    return json({ deleted: await clearStaleSpotterRenders(env) });
  } catch (err) {
    console.error('Spotter clean-up failed:', err);
    return json({ error: 'Could not remove old pictures' }, 500);
  }
};
