/**
 * The homepage poll card (poll voting FR10, W5). The homepage shell is edge-cached and the same for everyone, so
 * the card is asked for after load from /api/poll-card, which answers for this viewer. A poll comes back: the
 * card is built (all text set as text, never as HTML) and put above the results; nothing comes back or the
 * request fails: nothing is shown. The countdown ticks once a minute. Imported only by src/pages/index.astro.
 */
import { countdownLabel, countdownSentence } from '../lib/polls/countdown';

export interface HomePollCardData {
  id: string;
  title: string;
  description: string | null;
  closesAt: string | null;
}

type Doc = Pick<Document, 'createElement'>;

function el(doc: Doc, tag: string, attrs: Record<string, string>, text = ''): HTMLElement {
  const node = doc.createElement(tag);
  for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value);
  if (text) node.textContent = text;
  return node;
}

/** Reads the endpoint's answer; anything unexpected counts as no poll. */
export function parsePollCard(body: unknown): HomePollCardData | null {
  const poll = (body as { poll?: unknown } | null)?.poll as Partial<HomePollCardData> | null | undefined;
  if (!poll || typeof poll.id !== 'string' || typeof poll.title !== 'string') return null;
  return {
    id: poll.id,
    title: poll.title,
    description: typeof poll.description === 'string' ? poll.description : null,
    closesAt: typeof poll.closesAt === 'string' ? poll.closesAt : null,
  };
}

/** The card: stacked below md, text left and countdown right from md up (FR10.1, FR10.2). */
export function buildPollCard(doc: Doc, poll: HomePollCardData, now: Date): HTMLElement {
  const card = el(doc, 'article', {
    class:
      'reveal mx-auto mb-10 flex max-w-[86.4rem] flex-col gap-4 rounded-xl border border-brand-gold/40 bg-brand-ink p-6 md:flex-row md:items-center md:justify-between md:gap-8',
    'aria-labelledby': 'home-poll-title',
    'data-testid': 'home-poll-card',
  });
  const text = el(doc, 'div', { class: 'flex min-w-0 flex-col gap-2' });
  text.append(el(doc, 'p', { class: 'text-xs uppercase tracking-wide text-brand-gold' }, 'Poll open'));
  text.append(
    el(
      doc,
      'h2',
      { id: 'home-poll-title', class: 'font-display text-3xl uppercase tracking-wide text-white' },
      poll.title,
    ),
  );
  if (poll.description) {
    text.append(el(doc, 'p', { class: 'line-clamp-3 whitespace-pre-line text-white/70' }, poll.description));
  }
  const side = el(doc, 'div', { class: 'flex shrink-0 flex-col gap-3 md:items-end' });
  const label = countdownLabel(poll.closesAt, now);
  if (label) {
    const countdown = el(doc, 'p', {
      class: 'font-display text-4xl uppercase leading-none tracking-wide text-white',
      'data-home-poll-countdown': '',
      'data-testid': 'home-poll-countdown',
      'aria-label': countdownSentence(poll.closesAt, now) ?? '',
    });
    countdown.textContent = label;
    side.append(
      el(doc, 'p', { class: 'text-xs uppercase tracking-wide text-white/50' }, 'Closes in'),
      countdown,
    );
  }
  side.append(
    el(
      doc,
      'a',
      {
        href: `/polls/${encodeURIComponent(poll.id)}`,
        class: 'btn btn-primary self-start md:self-auto',
        'data-testid': 'home-poll-vote',
      },
      'Vote now',
    ),
  );
  card.append(text, side);
  return card;
}

/** Updates the countdown; false once the poll has closed, so the caller can stop the timer. */
export function tickCountdown(card: HTMLElement, closesAt: string | null, now: Date): boolean {
  const node = card.querySelector<HTMLElement>('[data-home-poll-countdown]');
  const label = countdownLabel(closesAt, now);
  if (!node) return false;
  node.textContent = label ?? 'CLOSED';
  node.setAttribute('aria-label', countdownSentence(closesAt, now) ?? 'Closed');
  return label !== null;
}

export interface CardDeps {
  fetch: (url: string, init: RequestInit) => Promise<Response>;
  now: () => Date;
  every: (fn: () => void, ms: number) => unknown;
  stop: (handle: unknown) => void;
  nextFrame: (fn: () => void) => void;
}

const defaultDeps = (): CardDeps => ({
  fetch: (url, init) => fetch(url, init),
  now: () => new Date(),
  every: (fn, ms) => setInterval(fn, ms),
  stop: (handle) => clearInterval(handle as ReturnType<typeof setInterval>),
  nextFrame: (fn) => requestAnimationFrame(() => fn()),
});

/** Fetches the card for this viewer and inserts it into the slot; true when a card was shown. */
export async function loadHomePollCard(
  slot: HTMLElement,
  doc: Doc = document,
  deps: CardDeps = defaultDeps(),
): Promise<boolean> {
  if (slot.dataset.pollCardInit === 'true') return false;
  slot.dataset.pollCardInit = 'true';
  let poll: HomePollCardData | null = null;
  try {
    const res = await deps.fetch('/api/poll-card', { cache: 'no-store', credentials: 'same-origin' });
    if (!res.ok) return false;
    poll = parsePollCard(await res.json());
  } catch {
    return false;
  }
  if (!poll) return false;
  const card = buildPollCard(doc, poll, deps.now());
  slot.replaceChildren(card);
  slot.hidden = false;
  deps.nextFrame(() => card.classList.add('is-visible'));
  if (card.querySelector('[data-home-poll-countdown]')) {
    const handle = deps.every(() => {
      if (!card.isConnected || !tickCountdown(card, poll!.closesAt, deps.now())) deps.stop(handle);
    }, 60_000);
  }
  return true;
}

function initHomePollCard(): void {
  const slot = document.querySelector<HTMLElement>('[data-home-poll-card]');
  if (slot) void loadHomePollCard(slot);
}

if (typeof document !== 'undefined') document.addEventListener('astro:page-load', initHomePollCard);
