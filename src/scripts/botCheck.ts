// The bot check (Cloudflare Turnstile) on the sign-up, sign-in, forgot-password and profile reset forms
// (intent 261207-signup-abuse; BR1.1, BR1.5, NFR6). Imported only by the pages that render
// src/components/BotCheck.astro, and inert without one, so Turnstile is never loaded when no site key is
// set (BR1.3). Explicit render: one widget per container, in the site's theme, refreshed by Turnstile when
// its token expires. If the script fails to load, the widget reports an error or nothing has rendered after
// 10 seconds, the live region shows the failure message and Try again.

interface TurnstileOptions {
  sitekey: string;
  action?: string;
  theme?: 'light' | 'dark';
  'refresh-expired'?: 'auto' | 'manual' | 'never';
  callback?: (token: string) => void;
  'error-callback'?: (code?: string) => boolean | void;
}

interface TurnstileApi {
  render(container: HTMLElement, options: TurnstileOptions): string | undefined;
  reset(widgetId?: string): void;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

export const TURNSTILE_SCRIPT_SRC = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
export const LOAD_TIMEOUT_MS = 10_000;

let loading: Promise<TurnstileApi> | null = null;
/** Rendered widgets by container, so Try again and resetBotChecks() can reset them. */
const widgets = new Map<HTMLElement, string>();

/** Loads Turnstile once. A failure or a timeout forgets the attempt, so Try again loads it afresh. */
function loadTurnstile(): Promise<TurnstileApi> {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  if (loading) return loading;
  loading = new Promise<TurnstileApi>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = TURNSTILE_SCRIPT_SRC;
    script.async = true;
    script.dataset.botCheckScript = '';
    const fail = (reason: string) => {
      window.clearTimeout(timer);
      script.remove();
      loading = null;
      reject(new Error(reason));
    };
    const timer = window.setTimeout(() => fail('timeout'), LOAD_TIMEOUT_MS);
    script.addEventListener('load', () => {
      window.clearTimeout(timer);
      if (window.turnstile) resolve(window.turnstile);
      else fail('no api');
    });
    script.addEventListener('error', () => fail('load error'));
    document.head.appendChild(script);
  });
  return loading;
}

function theme(): 'light' | 'dark' {
  return document.documentElement.classList.contains('light') ? 'light' : 'dark';
}

function failureRegion(wrapper: HTMLElement): HTMLElement | null {
  return wrapper.querySelector<HTMLElement>('[data-bot-check-failed]');
}

function showFailure(wrapper: HTMLElement): void {
  const region = failureRegion(wrapper);
  region?.classList.remove('hidden');
  region?.classList.add('flex');
}

function hideFailure(wrapper: HTMLElement): void {
  const region = failureRegion(wrapper);
  region?.classList.add('hidden');
  region?.classList.remove('flex');
}

async function mount(wrapper: HTMLElement): Promise<void> {
  const container = wrapper.querySelector<HTMLElement>('[data-turnstile]');
  const sitekey = container?.dataset.sitekey ?? '';
  if (!container || !sitekey) return;
  hideFailure(wrapper);
  // A widget that never renders (blocked frame, stalled challenge) counts as a failure too.
  const timer = window.setTimeout(() => {
    if (!widgets.has(container)) showFailure(wrapper);
  }, LOAD_TIMEOUT_MS);
  try {
    const api = await loadTurnstile();
    const id = api.render(container, {
      sitekey,
      action: container.dataset.action,
      theme: theme(),
      'refresh-expired': 'auto',
      callback: () => hideFailure(wrapper),
      'error-callback': () => {
        showFailure(wrapper);
        return true;
      },
    });
    if (id === undefined) throw new Error('not rendered');
    widgets.set(container, id);
    window.clearTimeout(timer);
  } catch {
    window.clearTimeout(timer);
    showFailure(wrapper);
  }
}

function retry(wrapper: HTMLElement): void {
  const container = wrapper.querySelector<HTMLElement>('[data-turnstile]');
  const id = container ? widgets.get(container) : undefined;
  if (id !== undefined && window.turnstile) {
    hideFailure(wrapper);
    window.turnstile.reset(id);
    return;
  }
  void mount(wrapper);
}

/**
 * Resets every widget on the page: a Turnstile token works once, so forms that post in place (the profile's
 * Reset password) call this after each response to get a fresh one.
 */
export function resetBotChecks(): void {
  if (!window.turnstile) return;
  for (const [container, id] of widgets) {
    if (container.isConnected) window.turnstile.reset(id);
  }
}

/** Renders a lazy bot check once its popup is open; one that failed earlier is tried again. */
export function mountBotCheck(root: ParentNode): void {
  const wrapper = root.querySelector<HTMLElement>('[data-bot-check]');
  if (!wrapper) return;
  if (wrapper.dataset.botCheckMounted !== 'true') {
    wrapper.dataset.botCheckMounted = 'true';
    void mount(wrapper);
  } else if (!failureRegion(wrapper)?.classList.contains('hidden')) retry(wrapper);
}

/** Renders every bot check on the page that has not been rendered yet, except the lazy ones. */
export function initBotChecks(): void {
  for (const container of [...widgets.keys()]) {
    if (!container.isConnected) widgets.delete(container);
  }
  document.querySelectorAll<HTMLElement>('[data-bot-check]:not([data-bot-check-lazy])').forEach((wrapper) => {
    if (wrapper.dataset.botCheckMounted === 'true') return;
    wrapper.dataset.botCheckMounted = 'true';
    void mount(wrapper);
  });
}

function onClick(e: MouseEvent): void {
  const button = (e.target as HTMLElement | null)?.closest<HTMLElement>('[data-bot-check-retry]');
  const wrapper = button?.closest<HTMLElement>('[data-bot-check]');
  if (wrapper) retry(wrapper);
}

// Module-scoped rather than a flag on <body>: the client router swaps <body> on navigation.
let bound = false;

if (typeof document !== 'undefined') {
  if (!bound) {
    bound = true;
    document.addEventListener('click', onClick);
    document.addEventListener('astro:page-load', initBotChecks);
  }
  initBotChecks();
}
