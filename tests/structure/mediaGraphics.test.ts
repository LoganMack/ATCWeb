/**
 * Media > Graphics pages (logo-graphics-page FR2.3, FR3.1, FR3.5-FR3.7, FR4.1, FR5.2, FR6.1-FR6.4, NFR5):
 * the Media picker lists Graphics first and no Posters, the grid goes up to 5 columns, tiles are download
 * links rather than a lightbox, the shell redirects the old Posters tab, and the admin form takes a category,
 * a file and a preview.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (rel: string) =>
  readFileSync(resolve(__dirname, '../../src/pages', rel), 'utf8').replace(/\r\n/g, '\n');
const FRAGMENT = read('media/fragment.astro');
const SHELL = read('media.astro');
const ADMIN = read('admin/media/index.astro');

function graphicsGrid(): string {
  const start = FRAGMENT.indexOf('id="media-graphics-grid"');
  expect(start).toBeGreaterThan(-1);
  return FRAGMENT.slice(start, FRAGMENT.indexOf('</div>', start));
}

describe('Media page tabs', () => {
  it('lists Graphics first and no Posters tab', () => {
    const tabs = FRAGMENT.match(/const TABS = \[([^\]]*)\]/)?.[1];
    expect(tabs).toBeDefined();
    expect(tabs!.split(',').map((t) => t.trim().replace(/'/g, ''))).toEqual([
      'graphics',
      'videos',
      'race-photos',
      'replays',
      'meetups',
    ]);
    expect(FRAGMENT).toContain("graphics: 'Graphics'");
    expect(FRAGMENT).not.toMatch(/posters: 'Posters'/);
  });

  it('has a Graphics category picker built from the four categories and an always-on search box', () => {
    expect(FRAGMENT).toMatch(/aria-label="Graphics category"[\s\S]*?GRAPHIC_CATEGORIES\.map/);
    expect(FRAGMENT).toContain("{ id: 'media-search-graphics', placeholder: 'Search graphics…' }");
    expect(FRAGMENT).toContain('getMediaGraphicsByCategory(supabaseEnv, graphicCategory)');
  });

  it('shows No results. for an empty category and No matches. for a search with no hits', () => {
    const block = FRAGMENT.slice(FRAGMENT.indexOf("tab === 'graphics' && (\n      <>"));
    expect(block).toMatch(/graphics\.length === 0 \?[\s\S]*?No results\./);
    expect(FRAGMENT).toMatch(/id="media-search-empty-graphics"[^>]*>No matches\.</);
  });
});

describe('Graphics grid', () => {
  it('goes up to 5 columns on wide screens and 2 on phones', () => {
    const grid = graphicsGrid();
    expect(grid).toContain('grid-cols-2');
    expect(grid).toContain('lg:grid-cols-5');
  });

  it('makes each tile a named download link to the original file, not a lightbox', () => {
    const grid = graphicsGrid();
    expect(grid).toMatch(/<a\s/);
    expect(grid).toContain('href={graphicDownloadUrl(g)}');
    expect(grid).toContain('download={graphicDownloadName(');
    expect(grid).toContain('aria-label={`Download ${g.title}`}');
    expect(grid).toContain('resizedImageUrl(g.image_url, { width: 400 })');
    expect(grid).not.toContain('data-lightbox');
  });
});

describe('Media shell', () => {
  it('redirects the old Posters tab and binds the Graphics search', () => {
    expect(SHELL).toMatch(
      /const redirectTo = mediaTabRedirect\(Astro\.url\.searchParams\);\s*if \(redirectTo\) return Astro\.redirect\(redirectTo, 301\);/,
    );
    expect(SHELL).toContain(
      "initGridSearch('media-search-graphics', 'media-graphics-grid', 'media-search-empty-graphics')",
    );
    expect(SHELL).not.toContain('media-search-posters');
  });
});

describe('admin Graphics section', () => {
  it('lists every item with its category label and a Remove button', () => {
    expect(ADMIN).toContain('<h3 class="text-sm font-semibold text-white/80">Graphics</h3>');
    expect(ADMIN).toContain('graphicCategoryLabel(g.category)');
    expect(ADMIN).toMatch(/value="delete-graphic"[\s\S]*?Remove/);
  });

  it('posts a category, any file and an optional image preview, validated before upload', () => {
    const form = ADMIN.slice(ADMIN.indexOf('data-testid="admin-add-graphic-form"'));
    expect(form).toMatch(/<select name="category" required/);
    expect(form).toMatch(/type="file"\s+name="file"\s+required\s+class=/);
    expect(form).toMatch(/type="file"\s+name="preview"\s+accept="image\/png,image\/jpeg,image\/webp"/);
    expect(ADMIN).toContain('error = validateGraphicUpload({ title, category, file, preview });');
    expect(ADMIN).toContain('`media-graphic-${stamp}-preview.${graphicFileExtension(preview)}`');
  });

  it('stays behind the full-Admin check', () => {
    expect(ADMIN).toContain('const admin = requireFullAdmin(Astro);');
  });
});
