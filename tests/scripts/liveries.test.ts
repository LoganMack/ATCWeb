// @vitest-environment happy-dom
/**
 * The Liveries tab's browser helpers (profile-liveries FR5.6, FR5.9, FR5.10): the file checks before upload,
 * the gzip round trip that gives back the original bytes, the answers it follows (only web links), and a change
 * in the Saved Liveries card, which answers in the Upload Livery card and refreshes only its own rows.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  downloadFilesOf,
  gunzipBlob,
  gzipBlob,
  linkOf,
  liveryFileProblem,
  saveName,
  uploadsOf,
} from '../../src/scripts/liveries';

const MB = 1024 * 1024;

describe('liveryFileProblem (FR5.10)', () => {
  it('accepts a .tga or .mip of up to 20 MB, whatever the case of the extension', () => {
    expect(liveryFileProblem({ name: 'car_123.TGA', size: 20 * MB }, '.tga')).toBeNull();
    expect(liveryFileProblem({ name: 'car_spec_123.mip', size: 1 }, '.mip')).toBeNull();
  });

  it('refuses the wrong extension for each picker', () => {
    expect(liveryFileProblem({ name: 'car.png', size: 10 }, '.tga')).toBe(
      'Pick a .tga file as the base livery.',
    );
    expect(liveryFileProblem({ name: 'car.tga', size: 10 }, '.mip')).toBe(
      'Pick a .mip file as the spec map.',
    );
  });

  it('refuses a file over 20 MB, naming the limit, and an empty file', () => {
    expect(liveryFileProblem({ name: 'car.tga', size: 20 * MB + 1 }, '.tga')).toBe(
      'Files can be at most 20 MB.',
    );
    expect(liveryFileProblem({ name: 'car.tga', size: 0 }, '.tga')).toBe('That file is empty.');
  });
});

describe('gzip round trip (FR5.9)', () => {
  it('compresses to gzip and gives back exactly the original bytes', async () => {
    const original = new Uint8Array(4096).map((_, i) => i % 7);
    const zipped = await gzipBlob(new Blob([original]));
    expect(zipped.type).toBe('application/gzip');
    expect(zipped.size).toBeLessThan(original.length);
    const bytes = new Uint8Array(await zipped.arrayBuffer());
    expect([bytes[0], bytes[1]]).toEqual([0x1f, 0x8b]);
    const restored = new Uint8Array(await (await gunzipBlob(zipped)).arrayBuffer());
    expect(restored).toEqual(original);
  });

  it('rejects data that is not gzip', async () => {
    await expect(
      gunzipBlob(new Blob([new Uint8Array([1, 2, 3, 4])])).then((b) => b.arrayBuffer()),
    ).rejects.toThrow();
  });
});

describe('the answers the tab follows (FR5.6)', () => {
  it('reads the three upload links of prepare-livery and refuses anything but web links', () => {
    const data = {
      id: 'x',
      uploads: { base: 'https://s.test/b', thumb: 'https://s.test/t', preview: 'https://s.test/p' },
    };
    expect(uploadsOf({ ok: true, message: '', data })).toEqual({ id: 'x', ...data.uploads });
    expect(
      uploadsOf({
        ok: true,
        message: '',
        data: { ...data, uploads: { ...data.uploads, base: 'javascript:alert(1)' } },
      }),
    ).toBeNull();
    expect(uploadsOf({ ok: false, message: 'no', data })).toBeNull();
  });

  it('reads the download files with their original names, all or nothing', () => {
    const files = [
      { name: 'car.tga', url: 'https://s.test/a' },
      { name: 'car_spec.mip', url: 'https://s.test/b' },
    ];
    expect(downloadFilesOf({ ok: true, message: '', data: { files } })).toEqual(files);
    expect(
      downloadFilesOf({ ok: true, message: '', data: { files: [...files, { name: 'x', url: 'data:x' }] } }),
    ).toBeNull();
    expect(downloadFilesOf({ ok: true, message: '', data: { files: [] } })).toBeNull();
  });

  it('reads a single link and keeps a saved file name free of folders', () => {
    expect(linkOf({ ok: true, message: '', data: { url: 'https://s.test/p' } })).toBe('https://s.test/p');
    expect(linkOf({ ok: true, message: '', data: { url: '/relative' } })).toBeNull();
    expect(saveName('..\\..\\car.tga')).toBe('car.tga');
    expect(saveName('')).toBe('livery');
  });
});

describe('the two cards (BR6.1)', () => {
  const rows = (label: string) => `<div data-liveries-rows>${label}
    <select data-livery-season-select data-livery-id="l1" data-current="s1">
      <option value="s1" selected></option><option value="s2"></option>
    </select></div>`;
  const cards = (label: string) => `<div data-liveries-panel>
    <section id="upload"><p data-liveries-status></p></section>
    <section id="saved"><h3>Saved Liveries</h3>${rows(label)}</section></div>`;
  const text = (selector: string) => document.querySelector(selector)?.textContent?.trim();
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

  /** Answers the change with `ok`, and the page re-read with fresh rows. */
  async function moveSeason(ok: boolean): Promise<HTMLSelectElement> {
    document.body.innerHTML = cards('old');
    vi.stubGlobal('fetch', (_url: string, init?: RequestInit) =>
      Promise.resolve(
        init?.method === 'POST'
          ? new Response(JSON.stringify({ ok, message: ok ? 'Season changed.' : 'Not saved.' }))
          : new Response(cards('new')),
      ),
    );
    const select = document.querySelector<HTMLSelectElement>('[data-livery-season-select]')!;
    select.value = 's2';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
    await settle();
    return select;
  }
  afterEach(() => vi.unstubAllGlobals());

  it('refreshes the saved rows and says so in the upload card', async () => {
    await moveSeason(true);
    expect(text('#upload [data-liveries-status]')).toBe('Season changed.');
    expect(text('#saved [data-liveries-rows]')).toBe('new');
    expect(text('#saved h3')).toBe('Saved Liveries');
  });

  it('puts the dropdown back and keeps the rows when the change is refused', async () => {
    const select = await moveSeason(false);
    expect(select.value).toBe('s1');
    expect(text('#upload [data-liveries-status]')).toBe('Not saved.');
    expect(text('#saved [data-liveries-rows]')).toBe('old');
  });
});

describe('livery names', () => {
  const page = (names: Record<string, string>, active = 'l1') => `<form data-profile-form>
    <div data-liveries-panel><p data-liveries-status></p><div data-liveries-rows>${Object.entries(names)
      .map(
        ([
          id,
          name,
        ]) => `<input data-livery-name-input data-livery-id="${id}" data-current="${name}" value="${name}">
        <button type="button" data-livery-set-active data-livery-id="${id}" ${id === active ? 'disabled' : ''}></button>
        <button type="button" data-livery-add-mip data-livery-id="${id}"></button>`,
      )
      .join('')}</div></div></form>`;
  const box = (id: string) =>
    document.querySelector<HTMLInputElement>(`input[data-livery-name-input][data-livery-id="${id}"]`)!;
  const status = () => document.querySelector('[data-liveries-status]')?.textContent;
  const settle = async () => {
    for (let i = 0; i < 6; i++) await new Promise((resolve) => setTimeout(resolve, 0));
  };
  let posts: [string, string, string][];
  /** Answers posts with `ok`, holding each until its turn in `gates` when given; reads answer with `fresh`. */
  function answer(ok: boolean, fresh = '', gates: Promise<void>[] = []): void {
    posts = [];
    vi.stubGlobal('fetch', async (_url: string, init?: RequestInit) => {
      if (init?.method !== 'POST') return new Response(fresh);
      const body = init.body as FormData;
      const at = posts.push([
        String(body.get('intent')),
        String(body.get('livery_id')),
        String(body.get('livery_name') ?? ''),
      ]);
      await gates[at - 1];
      return new Response(JSON.stringify({ ok, message: ok ? 'Livery name saved.' : 'Not saved.' }));
    });
  }
  function type(id: string, value: string): void {
    box(id).focus();
    box(id).value = value;
  }
  afterEach(() => vi.unstubAllGlobals());

  it('saves on Enter without submitting the profile form, and once', async () => {
    document.body.innerHTML = page({ l1: '' });
    answer(true);
    type('l1', ' Night Shift ');
    const enter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    box('l1').dispatchEvent(enter);
    box('l1').blur();
    await settle();
    expect(enter.defaultPrevented).toBe(true);
    expect(posts).toEqual([['set-livery-name', 'l1', 'Night Shift']]);
    expect(status()).toBe('Livery name saved.');
    expect(box('l1').value).toBe('Night Shift');
  });

  it('saves on leaving the box only when the name changed', async () => {
    document.body.innerHTML = page({ l1: 'Old' });
    answer(true);
    type('l1', 'Old ');
    box('l1').blur();
    await settle();
    expect(posts).toEqual([]);
    type('l1', '');
    box('l1').blur();
    await settle();
    expect(posts).toEqual([['set-livery-name', 'l1', '']]);
  });

  it('keeps a saved name when other profile changes are discarded', async () => {
    document.body.innerHTML = page({ l1: 'Old' });
    answer(true);
    type('l1', 'New');
    box('l1').blur();
    await settle();
    document.querySelector('form')!.reset();
    expect(box('l1').value).toBe('New');
    box('l1').focus();
    box('l1').blur();
    await settle();
    expect(posts).toHaveLength(1);
  });

  it('keeps the typed name when it is refused, so it can be tried again', async () => {
    document.body.innerHTML = page({ l1: 'Old' });
    answer(false);
    type('l1', 'New');
    box('l1').blur();
    await settle();
    expect(status()).toBe('Not saved.');
    expect(box('l1').value).toBe('New');
    box('l1').focus();
    box('l1').blur();
    await settle();
    expect(posts).toHaveLength(2);
  });

  it('sends saves one after another, so the last name wins', async () => {
    document.body.innerHTML = page({ l1: '', l2: '' });
    let release = () => {};
    answer(true, '', [new Promise<void>((resolve) => (release = resolve))]);
    type('l1', 'One');
    box('l1').blur();
    type('l1', 'Two');
    box('l1').blur();
    await settle();
    expect(posts.map((p) => p[2])).toEqual(['One']);
    release();
    await settle();
    expect(posts.map((p) => p[2])).toEqual(['One', 'Two']);
    expect(box('l1').dataset.current).toBe('Two');
  });

  it('saves the name before the action whose button was clicked, and keeps a name typed meanwhile', async () => {
    document.body.innerHTML = page({ l1: '', l2: '' });
    let release = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    answer(true, page({ l1: 'One', l2: '' }, 'l2'), [Promise.resolve(), gate]);
    type('l1', 'One');
    box('l1').blur();
    document.querySelector<HTMLButtonElement>('[data-livery-set-active][data-livery-id="l2"]')!.click();
    await settle();
    expect(posts.map((p) => p[0])).toEqual(['set-livery-name', 'set-livery-active']);
    type('l2', 'Half typ');
    release();
    await settle();
    expect(box('l1').value).toBe('One');
    expect(box('l2').value).toBe('Half typ');
    expect(document.activeElement).toBe(box('l2'));
    expect(posts).toHaveLength(2);
  });

  it('moves focus to the row’s next button once Set Active is disabled', async () => {
    document.body.innerHTML = page({ l1: '', l2: '' });
    answer(true, page({ l1: '', l2: '' }, 'l2'));
    const button = document.querySelector<HTMLButtonElement>(
      '[data-livery-set-active][data-livery-id="l2"]',
    )!;
    button.focus();
    button.click();
    await settle();
    expect(document.activeElement).toBe(document.querySelector('[data-livery-add-mip][data-livery-id="l2"]'));
  });
});
