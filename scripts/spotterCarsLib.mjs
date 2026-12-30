/** The parts of render-spotter-cars.mjs that need no iRacing, no network and no files (docs/spotter-guide.md). */

export const IRACING_URL = 'http://127.0.0.1:32034/pk_car.png';

/** iRacing's paint folder for each livery car, by the name in src/lib/carSpecs.ts. */
export const CAR_FOLDERS = {
  'Hyundai Veloster N TCR': 'hyundaivelostern',
  'Hyundai Elantra N TCR': 'hyundaielantracn7',
  'Honda Civic Type R TCR': 'hondacivictyper',
  'Audi RS3 LMS Gen2 TCR': 'audirs3lmsgen2',
  '[Legacy] Audi RS3 LMS TCR': 'audirs3lms',
};

/** iRacing's largest picture (size=2), and the part of it the car fills, the same for every car. */
export const RENDER_SIZE = { width: 508, height: 272 };
export const CROP = { left: 44, top: 36, width: 440, height: 184 };

/**
 * The address that makes iRacing draw a car. Without `paintPath` it wears iRacing's own plain paint.
 * `number` is drawn as given, so '04' keeps its zero.
 * @param {{ carName: string, number: string | number | null, paintPath?: string, colours?: string, pattern?: number }} car
 */
export function renderUrl({ carName, number, paintPath, colours = 'ffffff,000000,000000', pattern = 0 }) {
  const folder = CAR_FOLDERS[carName];
  if (!folder) throw new Error(`Unknown car: ${carName}`);
  const query = new URLSearchParams({
    size: '2',
    carPath: folder,
    carPat: String(pattern),
    carCol: colours,
    // A space leaves the number plate blank; nothing at all makes iRacing pick a number.
    number: number === null ? ' ' : String(number),
    numPat: '0',
    numSlnt: '0',
    numCol: 'ffffff,000000,000000',
    licCol: 'FFFFFF',
    sponsors: '0,0',
  });
  if (paintPath) query.set('carCustPaint', paintPath);
  return `${IRACING_URL}?${query}`;
}

/** Why a picture from iRacing can't be used, or null when it can. `plain` is the same car without the paint. */
export function renderProblem({ width, height }, painted, plain) {
  if (width !== RENDER_SIZE.width || height !== RENDER_SIZE.height) {
    return `iRacing sent a ${width} x ${height} picture instead of ${RENDER_SIZE.width} x ${RENDER_SIZE.height}; it may have changed`;
  }
  // iRacing answers with the plain car, and no error, when it can't read the paint.
  if (painted.equals(plain)) return 'iRacing could not read the paint file';
  return null;
}

/** Only an https site (or this PC) gets the key. */
export function siteOrigin(value) {
  const url = new URL(value || 'https://alphatouringchallenge.com');
  const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
  if (url.protocol !== 'https:' && !local) throw new Error('SPOTTER_SITE must start with https://');
  return url.origin;
}
