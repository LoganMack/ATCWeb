/**
 * A chart's fullscreen box (ChartFullscreen.astro). The chart's own frame moves into the box while it is open and
 * back when it closes, so its hover, tap and keyboard handling is the same one in both places.
 */
import { downloadChart, type ChartImage } from './chartImage';

export interface FullscreenChart {
  /** Moved into the box while it is open. */
  frame: HTMLElement;
  /** What the chart shows, for the title and the file name: "Driver Consistency". */
  name: () => string;
  /** Draws the chart again for the room it now has. */
  redraw: () => void;
  /** The chart drawn for a file, or null when the filters leave nothing to draw. */
  image: () => Promise<ChartImage | null>;
}

const box = (panel: HTMLElement) => panel.querySelector<HTMLDialogElement>('[data-chart-fullscreen]');

/** The height a chart has to fill in the open box, or null on the page. */
export function fullscreenHeight(panel: HTMLElement): number | null {
  const dialog = box(panel);
  if (!dialog?.open) return null;
  const height = dialog.querySelector('[data-chart-fullscreen-body]')?.clientHeight ?? 0;
  // A pixel spare, so a rounded height never brings up a scrollbar.
  return height > 1 ? height - 1 : null;
}

/** The button waits for a drawn chart: loading and errors show outside the frame that moves into the box. */
export function setFullscreenReady(panel: HTMLElement, ready: boolean): void {
  const open = panel.querySelector<HTMLButtonElement>('[data-chart-fullscreen-open]');
  if (open) open.disabled = !ready;
}

export function bindFullscreen(panel: HTMLElement, chart: FullscreenChart): void {
  const dialog = box(panel);
  const open = panel.querySelector<HTMLButtonElement>('[data-chart-fullscreen-open]');
  const body = dialog?.querySelector<HTMLElement>('[data-chart-fullscreen-body]');
  const heading = dialog?.querySelector<HTMLElement>('[data-chart-fullscreen-title]');
  const error = dialog?.querySelector<HTMLElement>('[data-chart-download-error]');
  const download = dialog?.querySelector<HTMLButtonElement>('[data-chart-download]');
  if (!dialog || !open || !body) return;
  const title = () => [dialog.dataset.context, chart.name()].filter(Boolean).join(' · ');
  const say = (message: string) => {
    if (!error) return;
    error.textContent = message;
    error.hidden = message === '';
  };
  // Holds the frame's place, at its height, so the page behind doesn't jump.
  const place = document.createElement('div');

  open.addEventListener('click', () => {
    if (dialog.open) return;
    if (heading) heading.textContent = title();
    say('');
    place.style.height = `${chart.frame.offsetHeight}px`;
    chart.frame.replaceWith(place);
    body.append(chart.frame);
    dialog.showModal();
    chart.redraw();
  });
  dialog.querySelector('[data-chart-fullscreen-exit]')?.addEventListener('click', () => dialog.close());
  // Fires for Exit Fullscreen and for Escape.
  dialog.addEventListener('close', () => {
    place.replaceWith(chart.frame);
    chart.redraw();
    open.focus();
  });
  download?.addEventListener('click', async () => {
    say('');
    download.disabled = true;
    try {
      const image = await chart.image();
      if (image) await downloadChart(image, title());
      else say('There is nothing to download with these filters.');
    } catch (err) {
      console.error('Failed to make the chart image:', err);
      say('Couldn’t make the image. Please try again.');
    } finally {
      download.disabled = false;
    }
  });
  let resizeFrame = 0;
  window.addEventListener('resize', () => {
    if (!dialog.open) return;
    cancelAnimationFrame(resizeFrame);
    resizeFrame = requestAnimationFrame(() => {
      if (dialog.open) chart.redraw();
    });
  });
}
