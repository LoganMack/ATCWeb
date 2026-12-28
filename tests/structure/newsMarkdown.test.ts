/**
 * Markdown news bodies: the image upload endpoint checks the panel role and writes only through src/lib
 * (FR4); both editor pages load the editor script and carry its hooks (FR3); the public post renders through
 * the shared renderer (FR1); and the CSP is unchanged (NFR2).
 */
import { describe, expect, it } from 'vitest';

const raw = (files: Record<string, unknown>) => files as Record<string, string>;
const SRC = raw(import.meta.glob('/src/**/*.{astro,ts}', { query: '?raw', import: 'default', eager: true }));

const ENDPOINT = SRC['/src/pages/admin/news/upload-image.ts'];
const NEW_PAGE = SRC['/src/pages/admin/news/new.astro'];
const EDIT_PAGE = SRC['/src/pages/admin/news/[id]/edit.astro'];
const PUBLIC = SRC['/src/pages/news/[slug].astro'];
const CSP = SRC['/src/lib/csp.ts'];

describe('the news image upload endpoint (FR4.1, FR4.2)', () => {
  it('exports only POST and is rendered on demand', () => {
    expect(ENDPOINT).toMatch(/export const prerender = false;/);
    expect(
      [...ENDPOINT.matchAll(/export const (GET|POST|PUT|PATCH|DELETE|ALL)\b/g)].map((m) => m[1]),
    ).toEqual(['POST']);
  });

  it('checks panel access first, then the file, and uploads to the photos bucket with the admin token', () => {
    const guard = ENDPOINT.indexOf('requireAdminSession(locals)');
    expect(guard).toBeGreaterThan(-1);
    expect(guard).toBeLessThan(ENDPOINT.indexOf('formData()'));
    expect(ENDPOINT).toMatch(/if \(!session\) return json\([^)]*, 401\)/);
    expect(ENDPOINT).toMatch(/checkNewsImage\(/);
    expect(ENDPOINT).toMatch(/newsImagePath\(/);
    expect(ENDPOINT).toMatch(
      /uploadToStorage\(\s*resolveSupabaseEnv\(locals\),\s*session\.accessToken,\s*'photos',/,
    );
    expect(ENDPOINT).toMatch(/'Cache-Control': 'no-store'/);
    expect(ENDPOINT).not.toMatch(/rest\/v1|storage\/v1|\bfetch\(/);
  });
});

describe('the news editor pages (FR3)', () => {
  for (const [name, page, path] of [
    ['new', NEW_PAGE, '../../../scripts/newsEditor'],
    ['edit', EDIT_PAGE, '../../../../scripts/newsEditor'],
  ] as const) {
    it(`${name} imports the editor script and carries its hooks`, () => {
      expect(page).toContain(`import '${path}';`);
      for (const action of ['bold', 'italic', 'heading', 'link', 'ul', 'ol', 'quote', 'image']) {
        expect(page).toContain(`data-md-action="${action}"`);
      }
      for (const hook of [
        'data-md-editor',
        'data-md-toolbar',
        'data-md-preview',
        'data-md-preview-toggle',
        'data-md-images',
        'data-md-image-list',
        'data-md-body',
      ]) {
        expect(page).toContain(hook);
      }
      expect(page).toMatch(
        /<input type="file" multiple accept="image\/png,image\/jpeg,image\/webp,image\/gif"[^>]*data-md-image-input/,
      );
      expect(page).toMatch(/role="status" aria-live="polite" data-md-status/);
      // The mention autocomplete stays (FR3.1).
      expect(page).toContain('initMentionAutocomplete');
      expect(page).toContain('id="mention-drivers-data"');
      for (const button of page.match(/<button[^>]*data-md-[^>]*>/g) ?? [])
        expect(button).toMatch(/class="btn btn-/);
    });
  }

  it('is imported by those two pages only', () => {
    const importers = Object.keys(SRC).filter((file) => /scripts\/newsEditor['"]/.test(SRC[file]));
    expect(importers.sort()).toEqual([
      '/src/pages/admin/news/[id]/edit.astro',
      '/src/pages/admin/news/new.astro',
    ]);
  });

  it('keeps the database client out of the browser bundle', () => {
    for (const file of [
      '/src/scripts/newsEditor.ts',
      '/src/lib/newsMarkdown.ts',
      '/src/lib/newsImages.ts',
      '/src/lib/imageResize.ts',
    ]) {
      expect(SRC[file], file).not.toMatch(/from '[^']*\/db\//);
    }
  });
});

describe('the public news post (FR1, NFR2)', () => {
  it('renders the body through renderNewsBody into a news-prose container', () => {
    expect(PUBLIC).toMatch(/import \{ renderNewsBody \} from '\.\.\/\.\.\/lib\/newsMarkdown';/);
    expect(PUBLIC).toMatch(/class="news-prose[^"]*"[^>]*set:html=\{bodyHtml\}/);
    expect(PUBLIC).not.toContain('parseMentions');
  });

  it('leaves the CSP with one inline script hash and no style-src', () => {
    expect(CSP.match(/'sha256-[^']+'/g)).toHaveLength(1);
    expect(CSP).not.toContain('style-src');
  });
});
