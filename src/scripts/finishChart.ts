/**
 * The driver profile's "finish in every race" graphs: the scroll wheel zooms about the cursor, or about the
 * middle when the cursor is beside the graph; dragging moves a zoomed graph; and the graph opens fullscreen.
 * RacesView.astro draws it in percentages, so zooming only resizes the layers its marks sit in. Imported by
 * drivers/[id].astro.
 */
import { bindFullscreen, fullscreenHeight, setFullscreenReady } from './chartFullscreen';
import { IMAGE_HEIGHT, IMAGE_WIDTH, type ChartImage } from './chartImage';

/** `x` and `y`: the part of the whole graph left of and above the view, 0 to 1 - 1 / scale. */
export interface ZoomView {
  scale: number;
  x: number;
  y: number;
}
export const FULL_VIEW: ZoomView = { scale: 1, x: 0, y: 0 };
export const MAX_SCALE = 16;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/** Zooms by `factor`, keeping what is at (`atX`, `atY`), each 0 to 1 across the view, where it is. */
export function zoomAt(view: ZoomView, factor: number, atX = 0.5, atY = 0.5): ZoomView {
  const scale = clamp(view.scale * factor, 1, MAX_SCALE);
  const shift = 1 / view.scale - 1 / scale;
  const max = 1 - 1 / scale;
  return { scale, x: clamp(view.x + atX * shift, 0, max), y: clamp(view.y + atY * shift, 0, max) };
}

/** Moves the view by a part of its own width and height. */
export function panBy(view: ZoomView, dx: number, dy: number): ZoomView {
  const max = 1 - 1 / view.scale;
  return {
    scale: view.scale,
    x: clamp(view.x + dx / view.scale, 0, max),
    y: clamp(view.y + dy / view.scale, 0, max),
  };
}

/** How much one wheel event zooms: up (a negative delta) zooms in. */
export function wheelFactor(delta: number, deltaMode: number): number {
  const pixels = delta * (deltaMode === 1 ? 33 : deltaMode === 2 ? 400 : 1);
  return Math.exp(-clamp(pixels, -240, 240) * 0.002);
}

/** Positions between labelled guides, so that labels `perPosition` pixels apart never touch. */
export function tickStep(perPosition: number): number {
  return [1, 2, 5, 10, 20].find((step) => step * perPosition >= 16) ?? 50;
}

/**
 * Where each season's label goes, in pixels: the one in progress sticks to the left edge, and one that would run
 * off the right edge moves in. Null hides it.
 */
export function placeMarks(
  starts: readonly number[],
  view: ZoomView,
  width: number,
  gap = 48,
): (number | null)[] {
  const at = starts.map((x) => (x - view.x) * view.scale * width);
  const current = at.reduce((last, x, i) => (x <= 0 ? i : last), -1);
  let left = -Infinity;
  return at.map((x, i) => {
    if (i < current || x > width + 1) return null;
    const px = clamp(x, 0, width - gap);
    // The label in progress gives way to the next season's.
    if (x < 0 && i === current && i + 1 < at.length && at[i + 1] < gap) return null;
    if (px - left < gap) return null;
    left = px;
    return px;
  });
}

const svgText = (s: string) =>
  s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string);

function bindChart(panel: HTMLElement): void {
  const part = (name: string) => panel.querySelector<HTMLElement>(`[data-finish-${name}]`);
  const all = (name: string) => [...panel.querySelectorAll<HTMLElement>(`[data-finish-${name}]`)];
  const frame = part('frame');
  const plot = part('plot');
  const layer = part('layer');
  const labels = part('labels');
  const labelBox = part('label-box');
  const marksBox = part('marks');
  const dialog = panel.querySelector<HTMLDialogElement>('[data-chart-fullscreen]');
  if (!frame || !plot || !layer || !labels || !labelBox || !marksBox || !dialog) return;
  const ticks = all('tick');
  const marks = all('mark');
  const starts = marks.map((m) => Number(m.dataset.finishMark) / 100);
  const worst = Number(panel.dataset.worst);
  let view = FULL_VIEW;

  const showTicks = () => {
    const step = tickStep((plot.clientHeight * view.scale * 0.92) / (worst - 1));
    for (const tick of ticks) {
      const p = Number(tick.dataset.finishTick);
      tick.hidden = !(p === 1 || (p % step === 0 && p - 1 >= step / 2));
    }
  };
  const showMarks = () => {
    const places = placeMarks(starts, view, plot.clientWidth);
    marks.forEach((mark, i) => {
      const px = places[i];
      mark.hidden = px === null;
      mark.style.left = `${px ?? 0}px`;
      mark.style.right = 'auto';
    });
  };

  const draw = () => {
    const room = fullscreenHeight(panel);
    const around = frame.offsetHeight - plot.offsetHeight;
    const height = room === null ? '' : `${Math.max(160, room - around)}px`;
    plot.style.height = height;
    labelBox.style.height = height;
    const size = `${view.scale * 100}%`;
    layer.style.width = size;
    layer.style.height = size;
    layer.style.left = `${-view.x * view.scale * 100}%`;
    layer.style.top = `${-view.y * view.scale * 100}%`;
    labels.style.height = size;
    labels.style.top = layer.style.top;
    plot.style.cursor = view.scale > 1 ? 'grab' : '';
    showTicks();
    showMarks();
  };

  const onWheel = (e: WheelEvent) => {
    if (!frame.contains(e.target as Node) && !dialog.open) return;
    const factor = wheelFactor(e.deltaY, e.deltaMode);
    // Nothing left to zoom out of: the page scrolls as usual.
    if (factor === 1 || (factor < 1 && view.scale === 1)) return;
    e.preventDefault();
    const box = plot.getBoundingClientRect();
    const x = (e.clientX - box.left) / box.width;
    const y = (e.clientY - box.top) / box.height;
    const over = x >= 0 && x <= 1 && y >= 0 && y <= 1;
    view = over ? zoomAt(view, factor, x, y) : zoomAt(view, factor);
    draw();
  };
  frame.addEventListener('wheel', onWheel, { passive: false });
  dialog.addEventListener(
    'wheel',
    (e) => {
      if (!frame.contains(e.target as Node)) onWheel(e);
    },
    { passive: false },
  );

  let from: { x: number; y: number } | null = null;
  plot.addEventListener('pointerdown', (e) => {
    if (view.scale === 1 || e.button !== 0 || e.pointerType !== 'mouse') return;
    e.preventDefault();
    from = { x: e.clientX, y: e.clientY };
    plot.setPointerCapture(e.pointerId);
  });
  plot.addEventListener('pointermove', (e) => {
    if (!from) return;
    view = panBy(view, (from.x - e.clientX) / plot.clientWidth, (from.y - e.clientY) / plot.clientHeight);
    from = { x: e.clientX, y: e.clientY };
    draw();
  });
  for (const type of ['pointerup', 'pointercancel'] as const)
    plot.addEventListener(type, () => (from = null));

  /** The part of the graph in view, drawn as SVG for a file. */
  const image = async (): Promise<ChartImage> => {
    const [left, top, right, bottom] = [48, 40, 12, 32];
    const [w, h] = [IMAGE_WIDTH - left - right, IMAGE_HEIGHT - top - bottom];
    const px = (percent: number) => left + (percent / 100 - view.x) * view.scale * w;
    const py = (percent: number) => top + (percent / 100 - view.y) * view.scale * h;
    const fill = (el: Element) => getComputedStyle(el).backgroundColor;
    const dots = all('point').map((el) => ({
      x: px(Number(el.dataset.x)),
      y: py(Number(el.dataset.y)),
      win: el.dataset.win !== undefined,
      fill: fill(el),
    }));
    const text = (x: number, y: number, value: string, anchor = 'start') =>
      `<text x="${x}" y="${y}" font-size="14" fill="currentColor" text-anchor="${anchor}">${svgText(value)}</text>`;
    const step = tickStep((h * view.scale * 0.92) / (worst - 1));
    const guides = all('tick')
      .filter((el) => el.dataset.y !== undefined)
      .map((el) => ({ p: Number(el.dataset.finishTick), y: py(Number(el.dataset.y)) }))
      .filter(
        ({ p, y }) => (p === 1 || (p % step === 0 && p - 1 >= step / 2)) && y >= top - 1 && y <= top + h + 1,
      )
      .map(
        ({ p, y }) =>
          `<line x1="${left}" x2="${left + w}" y1="${y}" y2="${y}" stroke="currentColor" stroke-opacity="0.15"/>` +
          text(left - 10, y + 5, `P${p}`, 'end'),
      );
    let keyX = left;
    const key = all('key').map((el) => {
      const name = el.textContent?.trim() ?? '';
      const at = keyX;
      keyX += 40 + name.length * 8;
      return `<circle cx="${at + 6}" cy="12" r="5" fill="${fill(el.firstElementChild ?? el)}"/>${text(at + 18, 17, name)}`;
    });
    const seasons = placeMarks(starts, view, w, 60).map((x, i) =>
      x === null ? '' : text(left + x, IMAGE_HEIGHT - 8, marks[i].textContent ?? ''),
    );
    const svg =
      `<svg xmlns="http://www.w3.org/2000/svg" class="text-white" viewBox="0 0 ${IMAGE_WIDTH} ${IMAGE_HEIGHT}" width="${IMAGE_WIDTH}" height="${IMAGE_HEIGHT}">` +
      `<clipPath id="finish-clip"><rect x="${left - 8}" y="${top - 8}" width="${w + 16}" height="${h + 16}"/></clipPath>` +
      `${key.join('')}${guides.join('')}${seasons.join('')}<g clip-path="url(#finish-clip)">` +
      `<polyline points="${dots.map((d) => `${d.x},${d.y}`).join(' ')}" fill="none" stroke="currentColor" stroke-opacity="0.3" stroke-width="2"/>` +
      dots
        .map(
          (d) =>
            `<circle cx="${d.x}" cy="${d.y}" r="${d.win ? 7 : 5}" fill="${d.fill}"${d.win ? ' stroke="currentColor" stroke-width="2.5"' : ''}/>`,
        )
        .join('') +
      '</g></svg>';
    return { svg, width: IMAGE_WIDTH, height: IMAGE_HEIGHT };
  };

  const driver = document.querySelector('h1')?.textContent?.trim();
  const name = () => [driver, panel.dataset.title].filter(Boolean).join(' · ');
  bindFullscreen(panel, { frame, name, redraw: draw, image });
  setFullscreenReady(panel, true);
  // The graph is hidden, with no size, until its view and count are picked.
  new ResizeObserver(() => {
    if (plot.clientWidth > 0) draw();
  }).observe(plot);
}

function init(): void {
  document.querySelectorAll<HTMLElement>('[data-finish-chart]').forEach((panel) => {
    if (panel.dataset.bound === 'true') return;
    panel.dataset.bound = 'true';
    bindChart(panel);
  });
}

if (typeof document !== 'undefined') document.addEventListener('astro:page-load', init);
