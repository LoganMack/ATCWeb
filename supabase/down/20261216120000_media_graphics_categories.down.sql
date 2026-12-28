-- Undoes 20261216120000_media_graphics_categories.sql: drops the per-category index, then the file_url and
-- category columns (the category CHECK goes with its column).
--
-- Data loss, on purpose: every item's category and separate file address are dropped, because the old
-- schema cannot hold them. Rows whose file is not an image keep only their preview image.

drop index public.media_graphics_category_created_idx;

alter table public.media_graphics drop column file_url;

alter table public.media_graphics drop column category;
