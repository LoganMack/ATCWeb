/** The render script's checks: the iRacing address, unusable pictures, and where the key may be sent. */
import { describe, expect, it } from 'vitest';
import { LIVERY_CARS } from '../../src/lib/carSpecs';
import {
  CAR_FOLDERS,
  CROP,
  RENDER_SIZE,
  renderProblem,
  renderUrl,
  siteOrigin,
} from '../../scripts/spotterCarsLib.mjs';

describe('renderUrl', () => {
  it('knows every car a livery can be for', () => {
    expect(Object.keys(CAR_FOLDERS).sort()).toEqual(LIVERY_CARS.map((c) => c.carName).sort());
  });

  it('asks this PC’s iRacing for the car, number and paint', () => {
    const url = new URL(
      renderUrl({ carName: 'Audi RS3 LMS Gen2 TCR', number: 5, paintPath: 'C:\\a b\\car.tga' }),
    );
    expect(url.origin).toBe('http://127.0.0.1:32034');
    expect(url.searchParams.get('carPath')).toBe('audirs3lmsgen2');
    expect(url.searchParams.get('number')).toBe('5');
    expect(url.searchParams.get('carCustPaint')).toBe('C:\\a b\\car.tga');
  });

  it('draws the number as typed (driver-profile-redesign BR5.1)', () => {
    const url = new URL(renderUrl({ carName: 'Audi RS3 LMS Gen2 TCR', number: '04' }));
    expect(url.searchParams.get('number')).toBe('04');
  });

  it('refuses an unknown car', () => {
    expect(() => renderUrl({ carName: 'Tractor', number: 1 })).toThrow('Unknown car');
  });
});

describe('renderProblem', () => {
  const painted = Buffer.from('painted');
  const plain = Buffer.from('plain');

  it('accepts a painted car of the usual size, which the crop fits', () => {
    expect(renderProblem(RENDER_SIZE, painted, plain)).toBeNull();
    expect(CROP.left + CROP.width).toBeLessThanOrEqual(RENDER_SIZE.width);
    expect(CROP.top + CROP.height).toBeLessThanOrEqual(RENDER_SIZE.height);
  });

  it('refuses a plain car (the paint was not read) and an unexpected size', () => {
    expect(renderProblem(RENDER_SIZE, plain, Buffer.from('plain'))).toBe(
      'iRacing could not read the paint file',
    );
    expect(renderProblem({ width: 10, height: 10 }, painted, plain)).toContain('10 x 10');
  });
});

describe('siteOrigin', () => {
  it('sends the key only over https, or to this PC', () => {
    expect(siteOrigin('')).toBe('https://alphatouringchallenge.com');
    expect(siteOrigin('http://localhost:4321/x')).toBe('http://localhost:4321');
    expect(() => siteOrigin('http://example.com')).toThrow('https');
  });
});
