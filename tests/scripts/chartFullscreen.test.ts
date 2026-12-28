// @vitest-environment happy-dom
/** A graph's fullscreen box: the graph moves in and back, Escape works like the button, and downloads report. */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const downloadChart = vi.hoisted(() => vi.fn());
vi.mock('../../src/scripts/chartImage', () => ({ downloadChart }));
import { bindFullscreen, fullscreenHeight } from '../../src/scripts/chartFullscreen';

const $ = <T extends HTMLElement = HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const picture = { svg: '<svg></svg>', width: 10, height: 10 };
let redraw: ReturnType<typeof vi.fn<() => void>>;
let image: ReturnType<typeof vi.fn<() => Promise<typeof picture | null>>>;

beforeEach(() => {
  downloadChart.mockReset().mockResolvedValue(undefined);
  redraw = vi.fn<() => void>();
  image = vi.fn<() => Promise<typeof picture | null>>().mockResolvedValue(picture);
  document.body.innerHTML = `
    <section id="panel">
      <label id="filter">Class</label><button data-chart-fullscreen-open></button>
      <div id="home"><div id="frame"></div></div>
      <dialog data-chart-fullscreen data-context="ATC18 · Round 12">
        <h2 data-chart-fullscreen-title></h2>
        <button data-chart-download></button><button data-chart-fullscreen-exit></button>
        <p data-chart-download-error hidden></p><div data-chart-fullscreen-body></div>
      </dialog>
    </section>`;
  bindFullscreen($('#panel'), { frame: $('#frame'), name: () => 'Lap Chart', redraw, image });
});

describe('opening and closing', () => {
  it('moves the graph, and nothing else, into the box and draws it for the new room', () => {
    $('[data-chart-fullscreen-open]').click();
    expect($<HTMLDialogElement>('dialog').open).toBe(true);
    expect($('[data-chart-fullscreen-body]').children).toHaveLength(1);
    expect($('dialog').contains($('#frame'))).toBe(true);
    expect($('dialog').contains($('#filter'))).toBe(false);
    expect($('[data-chart-fullscreen-title]').textContent).toBe('ATC18 · Round 12 · Lap Chart');
    expect(redraw).toHaveBeenCalledTimes(1);
  });

  it('puts the graph back and focuses the button it came from', async () => {
    $('[data-chart-fullscreen-open]').click();
    $('[data-chart-fullscreen-exit]').click();
    await settle();
    expect($('#home').children).toHaveLength(1);
    expect($('#home').firstElementChild).toBe($('#frame'));
    expect(document.activeElement).toBe($('[data-chart-fullscreen-open]'));
    expect(redraw).toHaveBeenCalledTimes(2);
  });

  it('has a height to fill only while open', () => {
    expect(fullscreenHeight($('#panel'))).toBeNull();
    $('[data-chart-fullscreen-open]').click();
    Object.defineProperty($('[data-chart-fullscreen-body]'), 'clientHeight', { value: 701 });
    expect(fullscreenHeight($('#panel'))).toBe(700);
  });
});

describe('Download Graph', () => {
  const error = () => $('[data-chart-download-error]');
  const download = async () => {
    $('[data-chart-fullscreen-open]').click();
    $('[data-chart-download]').click();
    await settle();
  };

  it('saves the graph under its title', async () => {
    await download();
    expect(downloadChart).toHaveBeenCalledWith(picture, 'ATC18 · Round 12 · Lap Chart');
    expect(error().hidden).toBe(true);
  });

  it('says so when the filters leave nothing to draw', async () => {
    image.mockResolvedValue(null);
    await download();
    expect(downloadChart).not.toHaveBeenCalled();
    expect(error().textContent).toContain('nothing to download');
  });

  it('says so when the image fails, and can be tried again', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    downloadChart.mockRejectedValueOnce(new Error('no canvas'));
    await download();
    expect(error().hidden).toBe(false);
    expect($<HTMLButtonElement>('[data-chart-download]').disabled).toBe(false);
    $('[data-chart-download]').click();
    await settle();
    expect(error().hidden).toBe(true);
  });
});
