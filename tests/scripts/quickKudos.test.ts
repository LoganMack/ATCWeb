// @vitest-environment happy-dom
/**
 * The results table's kudos buttons (src/scripts/quickKudos.ts): one click posts the quick kudos and marks
 * every button for that driver given, then shows a confirmation with Add details and Undo; a repeat click
 * only shows the confirmation; Undo posts the delete; a refusal shows its message; signed-out visitors are
 * sent to sign in; and the gutter falls back to the expanded row when there's no room.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const DRIVER = '99999999-0000-0000-0000-000000000872';
const OWN = '99999999-0000-0000-0000-000000000871';
const KUDOS_ID = '11111111-2222-4333-8444-555555555555';

let quick: typeof import('../../src/scripts/quickKudos');

beforeAll(async () => {
  quick = await import('../../src/scripts/quickKudos');
});

function page(signedIn = true) {
  document.body.innerHTML = `
    <div data-quick-kudos-root data-action="/results/77/fragment" data-session="race:1"
         ${signedIn ? 'data-signed-in="true"' : ''} data-own-driver-id="${OWN}" data-signin-href="/login?next=%2Fresults%2F77">
      <div data-quick-kudos-column><span class="quick-kudos-gutter" data-kudos-driver="${DRIVER}">
        <button type="button" data-quick-kudos="${DRIVER}" data-driver-name="Qk Visible" id="gutter"></button>
      </span></div>
      <table><tbody>
        <tr data-expand-row data-kudos-driver="${DRIVER}" id="row"><td>Qk Visible</td></tr>
        <tr data-detail-row><td><span class="quick-kudos-inline">
          <button type="button" data-quick-kudos="${DRIVER}" data-driver-name="Qk Visible" id="inline"><span data-quick-kudos-text>Give kudos</span></button>
        </span></td></tr>
      </tbody></table>
    </div>
    <dialog data-kudos-dialog><form data-kudos-form>
      <input type="hidden" name="intent" value="submit-kudos" data-kudos-intent />
      <input type="hidden" name="kudos_id" value="" data-kudos-id-input />
      <h4 data-kudos-dialog-title>Share Kudos</h4>
      <select name="session"><option value="race:1">Race 1</option><option value="qualifying:0">Qualifying</option></select>
      <input name="lap" /><input name="turn" /><textarea name="description"></textarea><input name="clip_url" />
      <input type="checkbox" name="involved_driver_ids" value="${DRIVER}" />
      <input type="checkbox" name="involved_driver_ids" value="${OWN}" />
      <input type="checkbox" name="involved_driver_ids" value="other" />
      <button type="submit" data-kudos-submit>Share Kudos</button>
    </form></dialog>`;
}

function stubFetch(...replies: { status: number; body: unknown }[]) {
  const calls: { url: string; body: FormData }[] = [];
  globalThis.fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), body: init?.body as FormData });
    const reply = replies.shift() ?? { status: 500, body: { ok: false } };
    return new Response(JSON.stringify(reply.body), { status: reply.status });
  }) as typeof fetch;
  return calls;
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const click = async (el: Element | null) => {
  (el as HTMLElement).click();
  await flush();
  await flush();
};
const toast = () => document.querySelector<HTMLElement>('[data-quick-kudos-toast]');
const toastButton = (label: string) =>
  [...(toast()?.querySelectorAll('button') ?? [])].find((b) => b.textContent === label) ?? null;

beforeEach(() => {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
});

afterEach(() => {
  document.querySelector('[data-quick-kudos-toast]')?.remove();
  vi.restoreAllMocks();
});

describe('helpers', () => {
  it('needs room for the button left of the table', () => {
    expect(quick.hasGutterRoom(120)).toBe(true);
    expect(quick.hasGutterRoom(quick.KUDOS_GUTTER_PX)).toBe(true);
    expect(quick.hasGutterRoom(10)).toBe(false);
  });

  it('starts the cars with the driver, then the giver’s own car', () => {
    expect(quick.quickKudosCars(DRIVER, OWN)).toEqual([DRIVER, OWN]);
    expect(quick.quickKudosCars(DRIVER, undefined)).toEqual([DRIVER]);
    expect(quick.quickKudosCars(DRIVER, DRIVER)).toEqual([DRIVER]);
  });
});

describe('giving kudos', () => {
  it('posts the quick kudos, marks both buttons given and confirms', async () => {
    page();
    const calls = stubFetch({ status: 200, body: { ok: true, kudosId: KUDOS_ID } });
    await click(document.getElementById('gutter'));
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('/results/77/fragment');
    expect(calls[0].body.get('intent')).toBe('quick-kudos');
    expect(calls[0].body.get('driver_id')).toBe(DRIVER);
    expect(calls[0].body.get('session')).toBe('race:1');
    for (const id of ['gutter', 'inline']) {
      const button = document.getElementById(id)!;
      expect(button.dataset.given).toBe('true');
      expect(button.dataset.kudosId).toBe(KUDOS_ID);
      expect(button.getAttribute('aria-label')).toBe('Kudos given to Qk Visible');
    }
    expect(document.querySelector('#inline [data-quick-kudos-text]')?.textContent).toBe('Kudos given');
    expect(toast()?.textContent).toContain('Kudos given to Qk Visible');
    expect(toastButton('Add details')).not.toBeNull();
    expect(toastButton('Undo')).not.toBeNull();
  });

  it('only confirms again for a driver already given kudos', async () => {
    page();
    const calls = stubFetch({ status: 200, body: { ok: true, kudosId: KUDOS_ID } });
    await click(document.getElementById('gutter'));
    await click(document.getElementById('gutter'));
    expect(calls).toHaveLength(1);
    expect(toast()?.textContent).toContain('Kudos given to Qk Visible');
  });

  it('shows the refusal and leaves the button as it was', async () => {
    page();
    stubFetch({
      status: 500,
      body: { ok: false, error: 'Couldn’t give kudos right now. Please try again.' },
    });
    await click(document.getElementById('gutter'));
    expect(document.getElementById('gutter')!.dataset.given).toBeUndefined();
    expect(toast()?.textContent).toContain('Couldn’t give kudos right now');
    expect(toastButton('Undo')).toBeNull();
  });

  it('shows a connection message when the post fails', async () => {
    page();
    globalThis.fetch = vi.fn(async () => {
      throw new TypeError('offline');
    }) as typeof fetch;
    await click(document.getElementById('gutter'));
    expect(toast()?.textContent).toContain('Couldn’t reach the site');
  });

  it('undoes the kudos', async () => {
    page();
    const calls = stubFetch(
      { status: 200, body: { ok: true, kudosId: KUDOS_ID } },
      { status: 200, body: { ok: true } },
    );
    await click(document.getElementById('gutter'));
    await click(toastButton('Undo'));
    expect(calls[1].body.get('intent')).toBe('undo-kudos');
    expect(calls[1].body.get('kudos_id')).toBe(KUDOS_ID);
    expect(document.getElementById('gutter')!.dataset.given).toBeUndefined();
    expect(document.getElementById('inline')!.getAttribute('aria-label')).toBe('Give Qk Visible kudos');
    expect(toast()?.textContent).toContain('Kudos for Qk Visible removed');
  });

  it('opens the details dialog filled in with the session and both cars', async () => {
    page();
    stubFetch({ status: 200, body: { ok: true, kudosId: KUDOS_ID } });
    await click(document.getElementById('gutter'));
    await click(toastButton('Add details'));
    const dialog = document.querySelector<HTMLDialogElement>('dialog[data-kudos-dialog]')!;
    expect(dialog.hasAttribute('open')).toBe(true);
    expect(dialog.querySelector<HTMLInputElement>('[data-kudos-intent]')!.value).toBe('update-kudos');
    expect(dialog.querySelector<HTMLInputElement>('[data-kudos-id-input]')!.value).toBe(KUDOS_ID);
    expect(dialog.querySelector('[data-kudos-dialog-title]')!.textContent).toBe('Add Kudos Details');
    expect(dialog.querySelector<HTMLSelectElement>('select[name="session"]')!.value).toBe('race:1');
    const checked = [
      ...dialog.querySelectorAll<HTMLInputElement>('input[name="involved_driver_ids"]:checked'),
    ].map((b) => b.value);
    expect(checked).toEqual([DRIVER, OWN]);
    // Lap and turn are still empty, so Save stays off until they're filled in.
    expect(dialog.querySelector<HTMLButtonElement>('[data-kudos-submit]')!.disabled).toBe(true);
  });

  it('sends a signed-out visitor to sign in without posting', async () => {
    page(false);
    const calls = stubFetch();
    const assign = vi.fn();
    Object.defineProperty(window, 'location', {
      value: { href: '', assign },
      writable: true,
      configurable: true,
    });
    await click(document.getElementById('gutter'));
    expect(calls).toHaveLength(0);
    expect(window.location.href).toBe('/login?next=%2Fresults%2F77');
  });
});

describe('showing the button beside its row', () => {
  const gutter = () => document.querySelector<HTMLElement>('.quick-kudos-gutter')!;
  const hover = (el: Element) => el.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));

  it('shows while the row is hovered and hides shortly after the pointer leaves', async () => {
    page();
    vi.useFakeTimers();
    try {
      hover(document.getElementById('row')!);
      expect(gutter().hasAttribute('data-shown')).toBe(true);
      // Crossing onto the button itself keeps it shown.
      hover(document.getElementById('gutter')!);
      expect(gutter().hasAttribute('data-shown')).toBe(true);
      hover(document.body);
      expect(gutter().hasAttribute('data-shown')).toBe(true);
      vi.advanceTimersByTime(200);
      expect(gutter().hasAttribute('data-shown')).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('stays shown while the row is expanded', () => {
    page();
    hover(document.body);
    document.getElementById('row')!.setAttribute('aria-expanded', 'true');
    document.getElementById('row')!.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    document.body.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    expect(gutter().hasAttribute('data-shown')).toBe(true);
  });
});
