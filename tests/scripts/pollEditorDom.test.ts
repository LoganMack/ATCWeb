// @vitest-environment happy-dom
/**
 * The poll editor in a browser-like page (poll editor fixes FR1, FR2): each option is drawn exactly once, on
 * first draw, on Add section and Add option, and moves reuse the same row; a Circuit row hides its image
 * button with the `hidden` class, because `.btn`'s display beats the hidden attribute alone.
 */
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { blankOption, type EditorOption, type EditorState } from '../../src/lib/polls/editorState';
import type { LayoutChoice } from '../../src/lib/polls/types';

const LAYOUTS: LayoutChoice[] = [
  { id: 'spa', label: 'Spa', imageUrl: 'https://x.supabase.co/storage/v1/object/public/layouts/spa.png' },
  { id: 'monza', label: 'Monza', imageUrl: null },
  { id: 'suzuka', label: 'Suzuka', imageUrl: null },
];

function circuitOption(key: string, layout: LayoutChoice): EditorOption {
  return { ...blankOption(key), mode: 'circuits', layout_id: layout.id, layout_name: layout.label };
}

function textOption(key: string, name: string): EditorOption {
  return { ...blankOption(key), mode: 'text', name };
}

/** One Select One section with 6 saved options: 3 Circuit rows, then 3 Text rows. */
function savedState(): EditorState {
  return {
    sections: [
      {
        id: 'sec-1',
        key: 'k1',
        name: 'Track',
        answer_type: 'single',
        text_max_length: '200',
        is_required: true,
        error: null,
        options: [
          circuitOption('k2', LAYOUTS[0]),
          circuitOption('k3', LAYOUTS[1]),
          circuitOption('k4', LAYOUTS[2]),
          textOption('k5', 'Road America'),
          textOption('k6', 'Laguna Seca'),
          textOption('k7', 'Watkins Glen'),
        ],
      },
    ],
    next_key: 8,
  };
}

/** The markup PollEditor.astro renders around the script's mount point. */
function mountEditor(state: EditorState): HTMLFormElement {
  document.body.innerHTML = `
    <div data-poll-editor-grid>
      <form method="POST" data-poll-editor data-locked="false">
        <input type="hidden" name="structure" value="" />
        <script type="application/json" data-poll-editor-state>${JSON.stringify(state)}</script>
        <script type="application/json" data-poll-layouts>${JSON.stringify(LAYOUTS)}</script>
        <input name="title" value="Next season" />
        <div tabindex="-1" data-poll-sections></div>
        <button type="button" data-poll-add-section>Add section</button>
      </form>
    </div>`;
  document.dispatchEvent(new Event('astro:page-load'));
  return document.querySelector<HTMLFormElement>('form[data-poll-editor]')!;
}

const sections = () => document.querySelector<HTMLElement>('[data-poll-sections]')!;
const card = (key: string) => sections().querySelector<HTMLElement>(`[data-section-key="${key}"]`)!;
const rowsIn = (scope: ParentNode) => [...scope.querySelectorAll<HTMLElement>('[data-option-key]')];
const row = (key: string) => sections().querySelector<HTMLElement>(`[data-option-key="${key}"]`)!;
const click = (node: Element) => (node as HTMLElement).click();
const imageButton = (r: HTMLElement) => r.querySelector<HTMLButtonElement>('[data-action="option-image"]')!;

beforeAll(async () => {
  await import('../../src/scripts/pollEditor');
});

beforeEach(() => {
  document.body.innerHTML = '';
});

describe('poll editor rows in the page (FR1)', () => {
  it('draws a section with 6 saved options as exactly 6 rows and 6 file inputs (FR1.1, FR1.4)', () => {
    mountEditor(savedState());

    expect(rowsIn(card('k1')).map((r) => r.dataset.optionKey)).toEqual(['k2', 'k3', 'k4', 'k5', 'k6', 'k7']);
    expect(sections().querySelectorAll('input[type="file"]')).toHaveLength(6);
    expect(
      new Set([...sections().querySelectorAll('input[type="file"]')].map((i) => i.getAttribute('name'))).size,
    ).toBe(6);
  });

  it('adds a section with exactly 2 rows, and Add option makes it 3 (FR1.2)', () => {
    mountEditor(savedState());

    click(document.querySelector('[data-poll-add-section]')!);
    const cards = [...sections().querySelectorAll<HTMLElement>('[data-section-key]')];
    expect(cards).toHaveLength(2);
    const added = cards[1];
    expect(rowsIn(added)).toHaveLength(2);

    click(added.querySelector('[data-action="add-option"]')!);
    expect(rowsIn(added)).toHaveLength(3);
    expect(rowsIn(card('k1'))).toHaveLength(6);
    expect(sections().querySelectorAll('input[type="file"]')).toHaveLength(9);
  });

  it('keeps the row count and the same row node when a row moves (FR1.3)', () => {
    mountEditor(savedState());
    const moved = row('k5');

    click(moved.querySelector('[data-action="option-down"]')!);

    const rows = rowsIn(card('k1'));
    expect(rows).toHaveLength(6);
    expect(rows.map((r) => r.dataset.optionKey)).toEqual(['k2', 'k3', 'k4', 'k6', 'k5', 'k7']);
    expect(row('k5')).toBe(moved);
  });
});

describe('the image button on Circuit rows (FR2.1)', () => {
  it('hides the image button with the hidden class on Circuit rows only', () => {
    mountEditor(savedState());

    for (const key of ['k2', 'k3', 'k4']) {
      expect(imageButton(row(key)).classList.contains('hidden'), key).toBe(true);
      expect(imageButton(row(key)).hidden, key).toBe(true);
    }
    for (const key of ['k5', 'k6', 'k7']) {
      expect(imageButton(row(key)).classList.contains('hidden'), key).toBe(false);
      expect(imageButton(row(key)).hidden, key).toBe(false);
    }
  });

  it('toggles the image button both ways when the row switches mode', () => {
    mountEditor(savedState());

    click(row('k2').querySelector('[data-action="option-mode"]')!);
    expect(row('k2').dataset.mode).toBe('text');
    expect(imageButton(row('k2')).classList.contains('hidden')).toBe(false);
    expect(row('k2').querySelector('[data-field="layout_id"]')!.classList.contains('hidden')).toBe(true);

    click(row('k2').querySelector('[data-action="option-mode"]')!);
    expect(row('k2').dataset.mode).toBe('circuits');
    expect(imageButton(row('k2')).classList.contains('hidden')).toBe(true);
    expect(row('k2').querySelector('input[data-field="name"]')!.classList.contains('hidden')).toBe(true);
  });
});
