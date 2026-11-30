/**
 * The homepage poll card (src/scripts/homePollCard.ts; poll voting FR10, W5): it asks /api/poll-card without the
 * cache, inserts the card only when a poll comes back, shows nothing on null or an error, escapes nothing into
 * HTML, and ticks the countdown once a minute until the poll closes.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installFakeDom, type FakeDocument, type FakeElement } from './fakeDom';
import {
  buildPollCard,
  loadHomePollCard,
  parsePollCard,
  tickCountdown,
  type CardDeps,
} from '../../src/scripts/homePollCard';

const NOW = new Date('2026-11-30T12:00:00Z');
const POLL = {
  id: 'p1',
  title: 'Best <b>car</b>',
  description: 'Pick one',
  closesAt: '2026-12-06T13:00:00Z',
};

let doc: FakeDocument;
let slot: FakeElement;

function deps(answer: () => Promise<Response>) {
  const timers: (() => void)[] = [];
  const calls: { url: string; init: RequestInit }[] = [];
  let now = NOW;
  const d: CardDeps = {
    fetch: (url, init) => {
      calls.push({ url, init });
      return answer();
    },
    now: () => now,
    every: (fn) => timers.push(fn),
    stop: vi.fn(),
    nextFrame: (fn) => fn(),
  };
  return { d, timers, calls, setNow: (n: Date) => (now = n) };
}

const load = (d: CardDeps) => loadHomePollCard(slot as never, doc as never, d);
const json = (body: unknown, status = 200) => () => Promise.resolve(new Response(JSON.stringify(body), { status }));

beforeEach(() => {
  doc = installFakeDom();
  slot = doc.createElement('div');
  slot.setAttribute('data-home-poll-card', '');
  slot.hidden = true;
  doc.body.append(slot);
});
afterEach(() => vi.unstubAllGlobals());

describe('loadHomePollCard', () => {
  it('asks for this viewer’s card without the cache and inserts it, revealed', async () => {
    const { d, calls } = deps(json({ poll: POLL }));
    expect(await load(d)).toBe(true);
    expect(calls).toEqual([{ url: '/api/poll-card', init: { cache: 'no-store', credentials: 'same-origin' } }]);
    expect(slot.hidden).toBe(false);
    const card = slot.querySelector('[data-testid="home-poll-card"]')!;
    expect(card.classes).toEqual(expect.arrayContaining(['reveal', 'is-visible', 'flex-col', 'md:flex-row']));
    expect(card.querySelector('h2')!.textContent).toBe('Best <b>car</b>');
    expect(card.querySelector('[data-testid="home-poll-vote"]')!.getAttribute('href')).toBe('/polls/p1');
    expect(card.querySelector('[data-testid="home-poll-countdown"]')!.textContent).toBe('6 DAYS');
  });

  it('shows nothing when there is no poll, the answer is malformed, or the request fails', async () => {
    for (const answer of [
      json({ poll: null }),
      json({ nope: 1 }),
      json({ poll: POLL }, 500),
      () => Promise.reject(new Error('offline')),
    ]) {
      slot.dataset.pollCardInit = '';
      expect(await load(deps(answer).d)).toBe(false);
      expect(slot.hidden).toBe(true);
      expect(slot.children).toHaveLength(0);
    }
  });

  it('fetches once per slot', async () => {
    const { d, calls } = deps(json({ poll: POLL }));
    await load(d);
    expect(await load(d)).toBe(false);
    expect(calls).toHaveLength(1);
  });

  it('ticks the countdown each minute and stops once the poll closes', async () => {
    const { d, timers, setNow } = deps(json({ poll: POLL }));
    await load(d);
    expect(timers).toHaveLength(1);
    const countdown = slot.querySelector('[data-testid="home-poll-countdown"]')!;
    setNow(new Date('2026-12-06T12:30:00Z'));
    timers[0]();
    expect(countdown.textContent).toBe('<1 HOUR');
    expect(countdown.getAttribute('aria-label')).toBe('Closes in less than 1 hour');
    expect(d.stop).not.toHaveBeenCalled();
    setNow(new Date('2026-12-06T13:00:00Z'));
    timers[0]();
    expect(countdown.textContent).toBe('CLOSED');
    expect(d.stop).toHaveBeenCalled();
  });

  it('starts no timer for a poll with no close time', async () => {
    const { d, timers } = deps(json({ poll: { ...POLL, closesAt: null } }));
    await load(d);
    expect(slot.querySelector('[data-testid="home-poll-countdown"]')).toBeNull();
    expect(timers).toHaveLength(0);
  });
});

describe('the card pieces', () => {
  it('reads only well-formed answers', () => {
    expect(parsePollCard({ poll: { id: 'p', title: 't', description: 5, closesAt: null } })).toEqual({
      id: 'p',
      title: 't',
      description: null,
      closesAt: null,
    });
    expect(parsePollCard(null)).toBeNull();
    expect(parsePollCard({ poll: { id: 1, title: 't' } })).toBeNull();
  });

  it('leaves the description out when there is none', () => {
    const card = buildPollCard(doc as never, { ...POLL, description: null }, NOW) as unknown as FakeElement;
    expect(card.querySelectorAll('p').map((p) => p.textContent)).not.toContain('Pick one');
    expect(tickCountdown(card as never, POLL.closesAt, NOW)).toBe(true);
  });
});
