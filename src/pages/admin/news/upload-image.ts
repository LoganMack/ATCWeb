import type { APIRoute } from 'astro';
import { requireAdminSession } from '../../../lib/auth';
import { resolveSupabaseEnv } from '../../../lib/db/client';
import { uploadToStorage } from '../../../lib/db/assets';
import { checkNewsImage, newsImagePath } from '../../../lib/newsImages';

export const prerender = false;

/**
 * One inline image for a news body, from the editor's Image button: `{ url }` of the stored file. Uploads with
 * the admin's own token, so the photos bucket's storage policy still decides; Astro's origin check keeps it
 * same-site.
 */
export const POST: APIRoute = async ({ request, locals }) => {
  const session = requireAdminSession(locals);
  if (!session) return json({ error: 'Sign in as an admin to upload images.' }, 401);

  let file: FormDataEntryValue | null;
  try {
    file = (await request.formData()).get('file');
  } catch {
    return json({ error: 'Send the image as a form upload.' }, 400);
  }
  const image = file instanceof File ? file : null;
  const check = checkNewsImage(image);
  if (!check.ok || !image)
    return json({ error: check.ok ? 'Choose an image file to upload.' : check.message }, 400);

  try {
    const url = await uploadToStorage(
      resolveSupabaseEnv(locals),
      session.accessToken,
      'photos',
      newsImagePath(check.ext),
      image,
    );
    return json({ url }, 200);
  } catch (err) {
    console.error('Failed to upload a news body image:', err);
    return json({ error: 'The image could not be saved. Please try again.' }, 502);
  }
};

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}
