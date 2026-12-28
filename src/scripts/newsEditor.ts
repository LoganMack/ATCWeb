// The news editor's Markdown tools, imported by src/pages/admin/news/new.astro and [id]/edit.astro only: the
// formatting toolbar, inline image uploads, the live preview (rendered by src/lib/newsMarkdown.ts, the same
// code as the public post page) and the "Images in this post" list with a caption and width per image.

import { resizedImageUrl } from '../lib/imageResize';
import { renderNewsBody, type MentionResolver } from '../lib/newsMarkdown';
import {
  NEWS_IMAGE_MAX_WIDTH,
  NEWS_IMAGE_MIN_WIDTH,
  NEWS_IMAGE_WIDTH_STEP,
  checkNewsImage,
  findBodyImages,
  formatImageMarkdown,
} from '../lib/newsImages';

const UPLOAD_URL = '/admin/news/upload-image';
const PREVIEW_DEBOUNCE_MS = 200;

interface Editor {
  root: HTMLElement;
  textarea: HTMLTextAreaElement;
  preview: HTMLElement;
  previewToggle: HTMLButtonElement;
  fileInput: HTMLInputElement;
  status: HTMLElement;
  imageList: HTMLElement;
  resolveMention: MentionResolver;
  previewTimer?: ReturnType<typeof setTimeout>;
}

/** Mention labels from the page's autocomplete data, without the car number the picker shows. */
function mentionResolver(): MentionResolver {
  const labels = new Map<string, string>();
  try {
    const data = JSON.parse(document.getElementById('mention-drivers-data')?.textContent || '[]') as {
      id: string;
      label: string;
    }[];
    for (const d of data) labels.set(d.id, d.label.replace(/ #\d+$/, ''));
  } catch (err) {
    console.error('News editor: could not read the driver list for the preview:', err);
  }
  return (id) => {
    const label = labels.get(id);
    return label ? { href: `/drivers/${id}`, label } : null;
  };
}

// --- text edits -------------------------------------------------------------------------------------------

/**
 * Tells the page the body changed: the preview and image list refresh on `input`. The mention autocomplete
 * also listens to `input`, and a programmatic edit is never a mention being typed, so Escape closes its list.
 */
function notifyChange(textarea: HTMLTextAreaElement): void {
  textarea.dispatchEvent(new Event('input', { bubbles: true }));
  textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
}

/** Wraps the selection (or a placeholder) in `before`/`after` and selects the inner text. */
function wrapSelection(
  textarea: HTMLTextAreaElement,
  before: string,
  after: string,
  placeholder: string,
): void {
  const { selectionStart: start, selectionEnd: end, value } = textarea;
  const inner = value.slice(start, end) || placeholder;
  textarea.setRangeText(`${before}${inner}${after}`, start, end, 'end');
  textarea.setSelectionRange(start + before.length, start + before.length + inner.length);
}

/** Puts a prefix at the start of every line the selection touches; `prefix` gets the line's position. */
function prefixLines(textarea: HTMLTextAreaElement, prefix: (index: number) => string): void {
  const { selectionStart, selectionEnd, value } = textarea;
  const start = value.lastIndexOf('\n', selectionStart - 1) + 1;
  const nextBreak = value.indexOf('\n', selectionEnd);
  const end = nextBreak === -1 ? value.length : nextBreak;
  const lines = value.slice(start, end).split('\n');
  const replaced = lines.map((line, i) => prefix(i) + line).join('\n');
  textarea.setRangeText(replaced, start, end, 'end');
  if (lines.length === 1) {
    const caret = selectionEnd + prefix(0).length;
    textarea.setSelectionRange(caret, caret);
  } else {
    textarea.setSelectionRange(start, start + replaced.length);
  }
}

/** A link around the selection, with the URL part selected so the admin can type it straight away. */
function insertLink(textarea: HTMLTextAreaElement): void {
  const { selectionStart: start, selectionEnd: end, value } = textarea;
  const text = value.slice(start, end) || 'link text';
  const markdown = `[${text}](https://)`;
  textarea.setRangeText(markdown, start, end, 'end');
  const urlStart = start + text.length + 3;
  textarea.setSelectionRange(urlStart, urlStart + 'https://'.length);
}

function runAction(editor: Editor, action: string): void {
  const { textarea } = editor;
  if (action === 'image') {
    editor.fileInput.click();
    return;
  }
  if (action === 'bold') wrapSelection(textarea, '**', '**', 'bold text');
  else if (action === 'italic') wrapSelection(textarea, '_', '_', 'italic text');
  else if (action === 'heading') prefixLines(textarea, () => '## ');
  else if (action === 'link') insertLink(textarea);
  else if (action === 'ul') prefixLines(textarea, () => '- ');
  else if (action === 'ol') prefixLines(textarea, (i) => `${i + 1}. `);
  else if (action === 'quote') prefixLines(textarea, () => '> ');
  else return;
  textarea.focus();
  notifyChange(textarea);
}

// --- image uploads ----------------------------------------------------------------------------------------

function setStatus(editor: Editor, message: string, isError = false): void {
  editor.status.textContent = message;
  editor.status.classList.toggle('text-brand-pink', isError);
  editor.status.classList.toggle('text-white/50', !isError);
}

/** Uploads one file; the stored image's URL, or the reason it failed. */
async function uploadImage(file: File): Promise<{ url: string } | { error: string }> {
  const form = new FormData();
  form.append('file', file);
  try {
    const res = await fetch(UPLOAD_URL, {
      method: 'POST',
      body: form,
      headers: { Accept: 'application/json' },
    });
    const data = (await res.json().catch(() => null)) as { url?: string; error?: string } | null;
    if (res.ok && data?.url) return { url: data.url };
    return { error: data?.error ?? `Upload failed (${res.status}).` };
  } catch (err) {
    console.error('News editor: image upload failed:', err);
    return { error: 'Upload failed. Check your connection and try again.' };
  }
}

/** Uploads the picked files in order, putting each on its own line at the caret; failures insert nothing. */
async function uploadFiles(editor: Editor, files: File[]): Promise<void> {
  const { textarea } = editor;
  const failures: string[] = [];
  let added = 0;
  for (const [i, file] of files.entries()) {
    const check = checkNewsImage(file);
    if (!check.ok) {
      failures.push(`${file.name}: ${check.message}`);
      continue;
    }
    setStatus(editor, `Uploading ${file.name} (${i + 1} of ${files.length})…`);
    const result = await uploadImage(file);
    if ('error' in result) {
      failures.push(`${file.name}: ${result.error}`);
      continue;
    }
    const caret = textarea.selectionEnd;
    textarea.setRangeText(
      `\n\n${formatImageMarkdown('', NEWS_IMAGE_MAX_WIDTH, result.url)}\n\n`,
      caret,
      caret,
      'end',
    );
    added++;
    notifyChange(textarea);
  }
  if (failures.length > 0) setStatus(editor, failures.join(' '), true);
  else setStatus(editor, added === 1 ? 'Image added.' : `${added} images added.`);
}

// --- preview ----------------------------------------------------------------------------------------------

function renderPreview(editor: Editor): void {
  if (editor.preview.hidden) return;
  // Safe to assign: renderNewsBody escapes raw HTML and drops unsafe links and image URLs.
  editor.preview.innerHTML = renderNewsBody(editor.textarea.value, editor.resolveMention);
}

function schedulePreview(editor: Editor): void {
  clearTimeout(editor.previewTimer);
  editor.previewTimer = setTimeout(() => renderPreview(editor), PREVIEW_DEBOUNCE_MS);
}

function togglePreview(editor: Editor): void {
  const show = editor.preview.hidden;
  editor.preview.hidden = !show;
  editor.previewToggle.setAttribute('aria-pressed', String(show));
  editor.previewToggle.dataset.active = String(show);
  renderPreview(editor);
}

// --- images in this post ----------------------------------------------------------------------------------

const INPUT_CLASS =
  'rounded-md border border-white/15 bg-white/5 px-2 py-1 text-sm text-white outline-none focus:border-brand-primary';

function imageRow(index: number, url: string): HTMLElement {
  const row = document.createElement('div');
  row.className = 'flex flex-wrap items-center gap-3 rounded-lg border border-white/10 p-2';
  row.dataset.mdImageRow = '';
  row.dataset.index = String(index);
  row.dataset.testid = 'news-editor-image-row';

  const thumb = document.createElement('img');
  thumb.className = 'h-12 w-16 flex-none rounded bg-white/5 object-cover';
  thumb.alt = '';
  thumb.loading = 'lazy';
  if (url.startsWith('https://')) thumb.src = resizedImageUrl(url, { width: 160 }) ?? url;

  const captionLabel = document.createElement('label');
  captionLabel.className = 'flex min-w-0 flex-1 flex-col gap-1 text-xs';
  const captionText = document.createElement('span');
  captionText.className = 'text-white/50';
  captionText.textContent = 'Caption (also the alt text)';
  const caption = document.createElement('input');
  caption.type = 'text';
  caption.className = INPUT_CLASS;
  caption.dataset.mdImageCaption = '';
  caption.dataset.testid = 'news-editor-image-caption';
  captionLabel.append(captionText, caption);

  const widthLabel = document.createElement('label');
  widthLabel.className = 'flex w-40 flex-col gap-1 text-xs';
  const widthText = document.createElement('span');
  widthText.className = 'text-white/50';
  const widthValue = document.createElement('output');
  widthValue.dataset.mdImageWidthValue = '';
  widthText.append('Width ', widthValue);
  const width = document.createElement('input');
  width.type = 'range';
  width.min = String(NEWS_IMAGE_MIN_WIDTH);
  width.max = String(NEWS_IMAGE_MAX_WIDTH);
  width.step = String(NEWS_IMAGE_WIDTH_STEP);
  width.className = 'accent-brand-primary';
  width.dataset.mdImageWidth = '';
  width.dataset.testid = 'news-editor-image-width';
  widthLabel.append(widthText, width);

  row.append(thumb, captionLabel, widthLabel);
  return row;
}

/**
 * Syncs the list with the body. Rows are rebuilt only when the set of images changes, and a control the admin
 * is using is never overwritten, so typing a caption or dragging a slider is not interrupted.
 */
function refreshImageList(editor: Editor): void {
  const images = findBodyImages(editor.textarea.value);
  const signature = images.map((image) => image.url).join('\n');
  const list = editor.imageList;
  if (list.dataset.signature !== signature || list.childElementCount === 0) {
    list.dataset.signature = signature;
    list.replaceChildren(...images.map((image, i) => imageRow(i, image.url)));
    if (images.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'text-xs text-white/40';
      empty.textContent = 'No images yet. Use the Image button to add some.';
      list.append(empty);
    }
  }
  images.forEach((image, i) => {
    const row = list.querySelector<HTMLElement>(`[data-md-image-row][data-index="${i}"]`);
    if (!row) return;
    const caption = row.querySelector<HTMLInputElement>('[data-md-image-caption]')!;
    const width = row.querySelector<HTMLInputElement>('[data-md-image-width]')!;
    if (document.activeElement !== caption) caption.value = image.caption;
    if (document.activeElement !== width) width.value = String(image.width);
    row.querySelector('[data-md-image-width-value]')!.textContent = `${width.value}%`;
  });
}

/** Rewrites one image's Markdown from its row, found again in the current text so earlier edits are safe. */
function onImageRowInput(editor: Editor, row: HTMLElement): void {
  const image = findBodyImages(editor.textarea.value)[Number(row.dataset.index)];
  if (!image) return;
  const caption = row.querySelector<HTMLInputElement>('[data-md-image-caption]')!.value;
  const width = Number(row.querySelector<HTMLInputElement>('[data-md-image-width]')!.value);
  row.querySelector('[data-md-image-width-value]')!.textContent = `${width}%`;
  editor.textarea.setRangeText(
    formatImageMarkdown(caption, width, image.url),
    image.start,
    image.end,
    'preserve',
  );
  notifyChange(editor.textarea);
}

// --- wiring -----------------------------------------------------------------------------------------------

function findEditor(root: HTMLElement): Editor | null {
  const textarea = root.querySelector<HTMLTextAreaElement>('textarea[data-md-body]');
  const preview = root.querySelector<HTMLElement>('[data-md-preview]');
  const previewToggle = root.querySelector<HTMLButtonElement>('[data-md-preview-toggle]');
  const fileInput = root.querySelector<HTMLInputElement>('[data-md-image-input]');
  const status = root.querySelector<HTMLElement>('[data-md-status]');
  const imageList = root.querySelector<HTMLElement>('[data-md-image-list]');
  if (!textarea || !preview || !previewToggle || !fileInput || !status || !imageList) return null;
  return {
    root,
    textarea,
    preview,
    previewToggle,
    fileInput,
    status,
    imageList,
    resolveMention: mentionResolver(),
  };
}

function initEditor(root: HTMLElement): void {
  if (root.dataset.mdInit === 'true') return; // astro:page-load can fire more than once for the same DOM
  const editor = findEditor(root);
  if (!editor) return;
  root.dataset.mdInit = 'true';

  root.querySelector('[data-md-toolbar]')?.addEventListener('click', (event) => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>('button[data-md-action]');
    if (button) runAction(editor, button.dataset.mdAction ?? '');
  });
  editor.previewToggle.addEventListener('click', () => togglePreview(editor));
  editor.fileInput.addEventListener('change', () => {
    const files = Array.from(editor.fileInput.files ?? []);
    editor.fileInput.value = '';
    if (files.length > 0) void uploadFiles(editor, files);
  });
  editor.textarea.addEventListener('input', () => {
    schedulePreview(editor);
    refreshImageList(editor);
  });
  editor.imageList.addEventListener('input', (event) => {
    const row = (event.target as HTMLElement).closest<HTMLElement>('[data-md-image-row]');
    if (row) onImageRowInput(editor, row);
  });
  refreshImageList(editor);
}

function initNewsEditors(): void {
  document.querySelectorAll<HTMLElement>('[data-md-editor]').forEach(initEditor);
}

if (typeof document !== 'undefined') document.addEventListener('astro:page-load', initNewsEditors);
