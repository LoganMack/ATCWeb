import type { APIRoute } from 'astro';
import { resolveSupabaseEnv } from '../../../lib/db/client';
import { getSessionLapChart } from '../../../lib/db/lapCharts';
import { parseSessionParam } from '../../../lib/lapCharts/types';

export const prerender = false;

/**
 * One session's lap data for the results page's chart and lap strips (FR3, BR3.1, BR3.2), read through the
 * masked view, so a hidden driver comes back under the same stand-in id as the results table. Cached like
 * the results fragment; the page's `?v=` changes on every replacement.
 */
export const GET: APIRoute = async ({ params, url, locals }) => {
  const signedIn = Boolean(locals.session);
  const cache = signedIn ? 'private, no-store' : 'public, s-maxage=60, stale-while-revalidate=300';
  const json = (body: unknown, status: number, cacheControl = 'no-store') =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json', 'Cache-Control': cacheControl },
    });

  const subsessionId = Number(params.subsessionId);
  const key = parseSessionParam(url.searchParams.get('session'));
  if (!Number.isSafeInteger(subsessionId) || subsessionId === 0 || !key) {
    return json({ error: 'Unknown session' }, 400);
  }

  try {
    const chart = await getSessionLapChart(resolveSupabaseEnv(locals), subsessionId, key);
    if (!chart) return json({ error: 'No lap chart for this session' }, 404, cache);
    return json(chart, 200, cache);
  } catch (err) {
    console.error('Failed to load a lap chart:', err);
    return json({ error: 'Failed to load the lap chart' }, 500);
  }
};
