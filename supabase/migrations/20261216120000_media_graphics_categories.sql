-- Media graphics categories and downloadable files.
--
-- Why: the Media page's Posters tab becomes a Graphics tab with four categories (Paint Decals, Logos,
-- Posters, Misc), where each item downloads its original file. Admins can now upload any file (a TGA decal,
-- a ZIP of logos, a PDF) with a separate preview image, so a row needs a category and, for a file that is
-- not itself the preview, the file's own address.
--
-- What:
--   * media_graphics.category, not null, default 'posters', limited to four keys. Labels live in
--     src/lib/mediaGraphics.ts. The default puts every existing poster in Posters, and rows the code on main
--     inserts during rollout land there too.
--   * media_graphics.file_url, nullable: the downloadable file when it is not image_url. Null means
--     image_url is the file, which is true of every existing poster.
--   * An index on (category, created_at desc) for the public per-category read, newest first.
--
-- Writes stay full-Admin only through the existing media_graphics policies (row policies cover every
-- column), and reads stay public, so no policy or grant changes.
--
-- Expand-only: two new columns, one with a default, and an index; the code on main keeps working.
-- Undo: supabase/down/20261216120000_media_graphics_categories.down.sql.

-- 1. The category -----------------------------------------------------------------------------------------
alter table public.media_graphics
  add column category text not null default 'posters'
  constraint media_graphics_category_check
    check (category in ('paint-decals', 'logos', 'posters', 'misc'));

comment on column public.media_graphics.category is
  'Graphics category: paint-decals, logos, posters or misc. Labels in src/lib/mediaGraphics.ts.';

-- 2. The downloadable file --------------------------------------------------------------------------------
alter table public.media_graphics add column file_url text;

comment on column public.media_graphics.file_url is
  'The original file to download when it is not image_url (for example a TGA or ZIP); null means image_url is the file.';

-- 3. The per-category read --------------------------------------------------------------------------------
create index media_graphics_category_created_idx on public.media_graphics using btree (category, created_at desc);
