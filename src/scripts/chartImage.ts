/**
 * Saves a chart as a PNG. The chart is drawn again off screen, its theme colours and fonts are written into the
 * SVG (an image can't see the page's stylesheet), and a canvas turns it into the file.
 */
export interface ChartImage {
  /** The chart's SVG markup, drawn at `width` by `height`. */
  svg: string;
  width: number;
  height: number;
}

/** The width charts are drawn at for a file, and how many image pixels each unit becomes: 2560 wide. */
export const IMAGE_WIDTH = 1280;
export const IMAGE_HEIGHT = 720;
const SCALE = 2;
const MARGIN = 24;
const TITLE_HEIGHT = 40;

/** The site's own font files (global.css), for the letters driver and track names use. */
export const FONT_FILES = [
  { family: 'Roboto', file: '/fonts/roboto-latin-ext-v1.woff2' },
  { family: 'Roboto', file: '/fonts/roboto-latin-v1.woff2' },
  { family: 'Teko', file: '/fonts/teko-latin-ext-v1.woff2' },
  { family: 'Teko', file: '/fonts/teko-latin-v1.woff2' },
] as const;

/** "ATC18 · Round 12 · Lap Chart" as atc18-round-12-lap-chart.png. */
export function imageFileName(title: string): string {
  const slug = title
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `${slug || 'chart'}.png`;
}

const escapeXml = (s: string) =>
  s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string);

/** The whole picture as a standalone SVG: solid background, title, then the chart. */
export function wrapChart(
  chart: string,
  image: Pick<ChartImage, 'width' | 'height'>,
  title: string,
  theme: { background: string; text: string; fonts: string },
): { svg: string; width: number; height: number } {
  const width = image.width + MARGIN * 2;
  const height = image.height + MARGIN * 2 + TITLE_HEIGHT;
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width * SCALE}" height="${height * SCALE}">` +
    `<style>${theme.fonts}</style>` +
    `<rect width="${width}" height="${height}" fill="${escapeXml(theme.background)}"/>` +
    `<text x="${MARGIN}" y="${MARGIN + 20}" font-family="Teko, sans-serif" font-size="28" fill="${escapeXml(theme.text)}">${escapeXml(title)}</text>` +
    `<svg x="${MARGIN}" y="${MARGIN + TITLE_HEIGHT}" width="${image.width}" height="${image.height}" overflow="visible">${chart}</svg>` +
    '</svg>';
  return { svg, width: width * SCALE, height: height * SCALE };
}

/** Writes each element's computed colour and font onto it and drops its classes and anything hidden. */
export function inlineStyles(svg: SVGSVGElement): void {
  for (const el of [...svg.querySelectorAll<SVGElement>('.hidden, [data-hover-dot]')]) el.remove();
  for (const el of [svg, ...svg.querySelectorAll<SVGElement>('[class], text')]) {
    const style = getComputedStyle(el);
    el.style.color = style.color;
    if (el === svg || el.tagName === 'text') el.style.fontFamily = style.fontFamily;
  }
  // After every read: dropping a class changes what the elements inside it compute to.
  for (const el of [svg, ...svg.querySelectorAll('[class]')]) el.removeAttribute('class');
}

async function dataUrl(file: string): Promise<string> {
  const res = await fetch(file);
  if (!res.ok) throw new Error(`${file} answered ${res.status}`);
  const blob = await res.blob();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error(`Could not read ${file}`));
    reader.readAsDataURL(blob);
  });
}

async function fontFaces(): Promise<string> {
  const faces = await Promise.all(
    FONT_FILES.map(async ({ family, file }) => {
      try {
        return `@font-face{font-family:'${family}';font-weight:100 900;src:url(${await dataUrl(file)}) format('woff2');}`;
      } catch (err) {
        // The picture is still readable in the browser's own font.
        console.error('Failed to load a font for the chart image:', err);
        return '';
      }
    }),
  );
  return faces.join('');
}

/** Resolves the chart's classes in the page's current theme and returns its markup. */
function resolveChart(image: ChartImage): { chart: string; background: string; text: string } {
  const host = document.createElement('div');
  host.className = 'pointer-events-none fixed left-0 top-0 -z-10 bg-brand-ink text-white opacity-0';
  host.setAttribute('aria-hidden', 'true');
  host.innerHTML = image.svg;
  document.body.append(host);
  try {
    const svg = host.querySelector('svg');
    if (!svg) throw new Error('The chart drew nothing');
    const { backgroundColor, color } = getComputedStyle(host);
    inlineStyles(svg);
    return { chart: new XMLSerializer().serializeToString(svg), background: backgroundColor, text: color };
  } finally {
    host.remove();
  }
}

export async function downloadChart(image: ChartImage, title: string): Promise<void> {
  const { chart, background, text } = resolveChart(image);
  const page = wrapChart(chart, image, title, { background, text, fonts: await fontFaces() });
  const picture = new Image();
  picture.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(page.svg)}`;
  await picture.decode();
  const canvas = document.createElement('canvas');
  canvas.width = page.width;
  canvas.height = page.height;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('No canvas');
  context.drawImage(picture, 0, 0, page.width, page.height);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('The canvas gave no image');
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = imageFileName(title);
  document.body.append(link);
  link.click();
  link.remove();
  // Later, because some browsers start the download after the click returns.
  setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
}
