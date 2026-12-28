// @vitest-environment happy-dom
/**
 * The bot-check widget script (intent 261207-signup-abuse; BR1.1, BR1.5, NFR6) in a browser-like page: it
 * renders Turnstile with the container's site key, action, the site's theme and auto refresh; shows the
 * failure region when the script fails to load, when the widget reports an error, or after 10 seconds; Try
 * again resets a rendered widget or loads the script afresh; and resetBotChecks() resets every widget. A fake
 * window.turnstile stands in for Cloudflare's script; nothing is fetched.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

function page(siteKey = 'site-key-test'): void {
  document.body.innerHTML = `
    <form>
      <div data-bot-check data-testid="bot-check-signup">
        <div data-turnstile data-sitekey="${siteKey}" data-action="signup"></div>
        <div role="status" aria-live="polite" class="hidden flex-col" data-bot-check-failed>
          <p>The security check could not load.</p>
          <button type="button" data-bot-check-retry>Try again</button>
        </div>
      </div>
    </form>`;
}

const failed = () => document.querySelector<HTMLElement>('[data-bot-check-failed]')!;
const isShown = () => !failed().classList.contains('hidden');

function fakeTurnstile(renderResult: string | undefined = 'widget-1') {
  const api = {
    render: vi.fn((_el: HTMLElement, _options: Record<string, unknown>) => renderResult),
    reset: vi.fn(),
  };
  window.turnstile = api as never;
  return api;
}

/** Document listeners each fresh copy of the script adds; removed after every test so copies don't stack. */
const listeners: [string, EventListenerOrEventListenerObject][] = [];

/** Imports a fresh copy of the script, so its module state starts empty, and lets its promises settle. */
async function loadScript() {
  for (const [type, fn] of listeners.splice(0)) document.removeEventListener(type, fn);
  vi.resetModules();
  const add = document.addEventListener.bind(document);
  const spy = vi.spyOn(document, 'addEventListener').mockImplementation(((
    type: string,
    fn: EventListenerOrEventListenerObject,
  ) => {
    listeners.push([type, fn]);
    add(type, fn);
  }) as typeof document.addEventListener);
  const mod = await import('../../src/scripts/botCheck');
  spy.mockRestore();
  await vi.advanceTimersByTimeAsync(0);
  return mod;
}

/** Keeps the Turnstile <script> out of the page, so happy-dom never tries to fetch it. */
function captureScriptTags(): HTMLScriptElement[] {
  const added: HTMLScriptElement[] = [];
  const append = document.head.appendChild.bind(document.head);
  vi.spyOn(document.head, 'appendChild').mockImplementation(<T extends Node>(node: T): T => {
    if (node instanceof HTMLScriptElement) {
      added.push(node);
      return node;
    }
    return append(node);
  });
  return added;
}

beforeEach(() => {
  vi.useFakeTimers();
  document.documentElement.classList.remove('light');
});

afterEach(() => {
  for (const [type, fn] of listeners.splice(0)) document.removeEventListener(type, fn);
  vi.useRealTimers();
  vi.restoreAllMocks();
  delete window.turnstile;
  document.body.innerHTML = '';
});

describe('botCheck', () => {
  it('renders the widget with the site key, action, theme and auto refresh', async () => {
    page();
    document.documentElement.classList.add('light');
    const api = fakeTurnstile();
    await loadScript();
    expect(api.render).toHaveBeenCalledTimes(1);
    const [el, options] = api.render.mock.calls[0];
    expect(el).toBe(document.querySelector('[data-turnstile]'));
    expect(options).toMatchObject({
      sitekey: 'site-key-test',
      action: 'signup',
      theme: 'light',
      'refresh-expired': 'auto',
    });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(isShown()).toBe(false);
  });

  it('loads nothing when the page has no bot check', async () => {
    document.body.innerHTML = '<form></form>';
    const scripts = captureScriptTags();
    await loadScript();
    expect(scripts).toHaveLength(0);
  });

  it('shows the failure region when the Turnstile script fails to load', async () => {
    page();
    const scripts = captureScriptTags();
    await loadScript();
    expect(scripts).toHaveLength(1);
    expect(scripts[0].src).toContain('challenges.cloudflare.com/turnstile/v0/api.js?render=explicit');
    expect(isShown()).toBe(false);
    scripts[0].dispatchEvent(new Event('error'));
    await vi.advanceTimersByTimeAsync(0);
    expect(isShown()).toBe(true);
  });

  it('shows the failure region after 10 seconds when nothing has loaded', async () => {
    page();
    captureScriptTags();
    await loadScript();
    await vi.advanceTimersByTimeAsync(9_999);
    expect(isShown()).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(isShown()).toBe(true);
  });

  it("shows the failure region when the widget's error callback fires", async () => {
    page();
    const api = fakeTurnstile();
    await loadScript();
    const options = api.render.mock.calls[0][1] as { 'error-callback': () => boolean };
    expect(options['error-callback']()).toBe(true);
    expect(isShown()).toBe(true);
  });

  it('Try again resets a rendered widget, or loads the script afresh after a failed load', async () => {
    page();
    const api = fakeTurnstile();
    await loadScript();
    (api.render.mock.calls[0][1] as { 'error-callback': () => void })['error-callback']();
    document.querySelector<HTMLElement>('[data-bot-check-retry]')!.click();
    expect(api.reset).toHaveBeenCalledWith('widget-1');
    expect(isShown()).toBe(false);

    delete window.turnstile;
    page();
    const scripts = captureScriptTags();
    await loadScript();
    scripts[0].dispatchEvent(new Event('error'));
    await vi.advanceTimersByTimeAsync(0);
    expect(isShown()).toBe(true);
    document.querySelector<HTMLElement>('[data-bot-check-retry]')!.click();
    expect(scripts).toHaveLength(2);
    const retried = fakeTurnstile('widget-2');
    scripts[1].dispatchEvent(new Event('load'));
    await vi.advanceTimersByTimeAsync(0);
    expect(retried.render).toHaveBeenCalledTimes(1);
    expect(isShown()).toBe(false);
  });

  it('resetBotChecks resets every rendered widget, for forms that post in place', async () => {
    page();
    const api = fakeTurnstile();
    const { resetBotChecks } = await loadScript();
    resetBotChecks();
    expect(api.reset).toHaveBeenCalledWith('widget-1');
  });
});
