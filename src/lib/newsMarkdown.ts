/**
 * News post bodies, Markdown to HTML, shared by the public post page and the admin editor's preview so the
 * two always match. GitHub-flavoured Markdown through `marked` in one pass with no DOM library (the Worker's
 * CPU budget). Raw HTML is shown as text, links stay links only for http(s), mailto and in-page anchors,
 * `@[Name](driverId)` mentions become driver links, and `![Caption|W](https-url)` images render at W% of the
 * column through `data-w` (styled in global.css, so no inline style and no CSP change). Imported by a browser
 * script too, so it must never import the database client.
 */
import { Marked, type TokenizerAndRendererExtension, type Tokens } from 'marked';
import { escapeHtml } from './security';
import { resizedImageSrcset, resizedImageUrl } from './imageResize';
import { parseImageAlt } from './newsImages';

export interface MentionLink {
  href: string;
  label: string;
}

/** A tagged driver's link for a mention, or null to show the mention's own name as plain text. */
export type MentionResolver = (driverId: string, name: string) => MentionLink | null;

// The same token as MENTION_PATTERN in src/lib/db/news.ts, anchored for the tokenizer.
const MENTION_AT_START = /^@\[([^\]]+)\]\(([0-9a-fA-F-]{36})\)/;

const SAFE_PROTOCOLS = new Set(['http:', 'https:', 'mailto:']);

/** Widths offered to the browser for storage images, and the article column's width in CSS pixels. */
const SRCSET_WIDTHS = [400, 800, 1200, 1600];
const COLUMN_PX = 720;

function linkProtocol(href: string): string | null {
  try {
    return new URL(href.trim()).protocol;
  } catch {
    return null;
  }
}

function isSafeHref(href: string): boolean {
  const trimmed = href.trim();
  if (trimmed.startsWith('#')) return trimmed.length > 1;
  const protocol = linkProtocol(trimmed);
  return protocol !== null && SAFE_PROTOCOLS.has(protocol);
}

interface MentionToken {
  type: 'newsMention';
  raw: string;
  name: string;
  id: string;
}

// Set for the duration of one synchronous render, read by the mention renderer below.
let currentResolver: MentionResolver = () => null;

const mentionExtension: TokenizerAndRendererExtension = {
  name: 'newsMention',
  level: 'inline',
  // Stops the text tokenizer at "@[" so this extension, which runs before the link tokenizer, sees the token.
  start(src: string) {
    const index = src.indexOf('@[');
    return index < 0 ? undefined : index;
  },
  tokenizer(src: string): MentionToken | undefined {
    const match = MENTION_AT_START.exec(src);
    if (!match) return undefined;
    return { type: 'newsMention', raw: match[0], name: match[1], id: match[2] };
  },
  renderer(token) {
    const { name, id } = token as unknown as MentionToken;
    const link = currentResolver(id, name);
    if (!link) return escapeHtml(name);
    return `<a href="${escapeHtml(link.href)}">${escapeHtml(link.label)}</a>`;
  },
};

function renderImage(token: Tokens.Image): string {
  const { caption, width } = parseImageAlt(token.text);
  if (linkProtocol(token.href) !== 'https:') return escapeHtml(caption);
  const url = token.href.trim();
  const srcset = resizedImageSrcset(url, SRCSET_WIDTHS);
  const src = srcset ? resizedImageUrl(url, { width: 1200 }) : url;
  const sizes = `(min-width: 768px) ${Math.round((COLUMN_PX * width) / 100)}px, ${width}vw`;
  const responsive = srcset ? ` srcset="${escapeHtml(srcset)}" sizes="${escapeHtml(sizes)}"` : '';
  // The caption is also the alt text, so screen readers skip the visible copy.
  const captionHtml = caption
    ? `<span class="news-caption" aria-hidden="true">${escapeHtml(caption)}</span>`
    : '';
  return (
    `<span class="news-figure" data-w="${width}"><img src="${escapeHtml(src)}" alt="${escapeHtml(caption)}" ` +
    `loading="lazy" decoding="async"${responsive}>${captionHtml}</span>`
  );
}

const newsMarked = new Marked({
  gfm: true,
  breaks: false,
  extensions: [mentionExtension],
  renderer: {
    html({ text }) {
      return escapeHtml(text);
    },
    // The post title is the page's only h1, so body headings start at h2.
    heading(token) {
      const level = Math.min(token.depth + 1, 6);
      return `<h${level}>${this.parser.parseInline(token.tokens)}</h${level}>\n`;
    },
    link(token) {
      const inner = this.parser.parseInline(token.tokens);
      if (!isSafeHref(token.href)) return inner;
      const href = token.href.trim();
      const title = token.title ? ` title="${escapeHtml(token.title)}"` : '';
      const protocol = linkProtocol(href);
      const external = protocol === 'http:' || protocol === 'https:';
      const target = external ? ' target="_blank" rel="noopener noreferrer"' : '';
      return `<a href="${escapeHtml(href)}"${title}${target}>${inner}</a>`;
    },
    image(token) {
      return renderImage(token);
    },
  },
});

/** Renders a news body to safe HTML; `resolveMention` decides which mentions become driver links. */
export function renderNewsBody(markdown: string, resolveMention: MentionResolver): string {
  currentResolver = resolveMention;
  try {
    return newsMarked.parse(markdown, { async: false });
  } finally {
    currentResolver = () => null;
  }
}
