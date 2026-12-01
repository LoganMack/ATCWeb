/**
 * Corner number detection (map pin numbers FR1.1, FR2, FR3): the pure detection steps, and that the OCR reader
 * starts from the bundled same-origin worker (no blob: worker) and reports a load failure as OcrLoadError.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const ocr = vi.hoisted(() => {
  const worker = {
    setParameters: vi.fn(async () => undefined),
    recognize: vi.fn(async () => ({ data: { text: '' } })),
    terminate: vi.fn(async () => undefined),
  };
  return { worker, createWorker: vi.fn(async () => worker) };
});

vi.mock('tesseract.js/dist/tesseract.esm.min.js', () => ({ default: { createWorker: ocr.createWorker } }));
vi.mock('tesseract.js/dist/worker.min.js?url', () => ({ default: '/_astro/worker.test.js' }));

import {
  OcrLoadError,
  expectedChars,
  findNumberClusters,
  foregroundMask,
  readClusters,
} from '../../src/scripts/cornerDetect';

const W = 400;
const H = 400;

function blankMask(): Uint8Array {
  return new Uint8Array(W * H);
}

function fill(mask: Uint8Array, x0: number, y0: number, w: number, h: number): void {
  for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) mask[y * W + x] = 1;
}

describe('foregroundMask', () => {
  it('keeps white-on-black as foreground', () => {
    const rgba = new Uint8ClampedArray([255, 255, 255, 255, 0, 0, 0, 255, 0, 0, 0, 255, 0, 0, 0, 255]);
    expect(Array.from(foregroundMask(rgba, 2, 2))).toEqual([1, 0, 0, 0]);
  });

  it('inverts a mostly white image so the dark marks become foreground', () => {
    const rgba = new Uint8ClampedArray([
      255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 0, 0, 0, 255,
    ]);
    expect(Array.from(foregroundMask(rgba, 2, 2))).toEqual([0, 0, 0, 1]);
  });
});

describe('findNumberClusters', () => {
  it('merges two digit-sized shapes side by side into one group', () => {
    const mask = blankMask();
    fill(mask, 50, 50, 7, 10);
    fill(mask, 60, 50, 7, 10);
    expect(findNumberClusters(mask, W, H)).toEqual([{ x0: 50, y0: 50, x1: 67, y1: 60 }]);
  });

  it('ignores a long track-like line and a lone speck', () => {
    const mask = blankMask();
    fill(mask, 50, 50, 7, 10);
    fill(mask, 60, 50, 7, 10);
    fill(mask, 200, 300, 8, 10);
    fill(mask, 20, 150, 350, 3); // track line
    fill(mask, 300, 100, 2, 2); // speck
    expect(findNumberClusters(mask, W, H)).toEqual([
      { x0: 50, y0: 50, x1: 67, y1: 60 },
      { x0: 200, y0: 300, x1: 208, y1: 310 },
    ]);
  });

  it('returns no groups for an empty mask', () => {
    expect(findNumberClusters(blankMask(), W, H)).toEqual([]);
  });
});

describe('expectedChars', () => {
  it('counts one character for a narrow group and two for a wide one', () => {
    expect(expectedChars({ x0: 0, y0: 0, x1: 7, y1: 10 })).toBe(1);
    expect(expectedChars({ x0: 0, y0: 0, x1: 15, y1: 10 })).toBe(2);
  });
});

describe('readClusters', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('starts the worker from the bundled same-origin URL without a blob: worker, then terminates it', async () => {
    const found = await readClusters(blankMask(), W, H, []);

    expect(found).toEqual([]);
    expect(ocr.createWorker).toHaveBeenCalledTimes(1);
    const [lang, oem, options] = ocr.createWorker.mock.calls[0] as unknown as [
      string,
      number,
      Record<string, unknown>,
    ];
    expect(lang).toBe('eng');
    expect(oem).toBe(1);
    expect(options.workerPath).toBe('/_astro/worker.test.js');
    expect(options.workerBlobURL).toBe(false);
    expect(ocr.worker.setParameters).toHaveBeenCalledTimes(1);
    expect(ocr.worker.terminate).toHaveBeenCalledTimes(1);
  });

  it('throws OcrLoadError, keeping the cause, when the worker cannot start', async () => {
    const cause = new Error('worker script blocked');
    ocr.createWorker.mockRejectedValueOnce(cause);

    const err = await readClusters(blankMask(), W, H, []).catch((e: unknown) => e);

    expect(err).toBeInstanceOf(OcrLoadError);
    expect((err as OcrLoadError).cause).toBe(cause);
  });

  it('throws OcrLoadError and stops the worker when it cannot be set up', async () => {
    ocr.worker.setParameters.mockRejectedValueOnce(new Error('bad parameters'));

    await expect(readClusters(blankMask(), W, H, [])).rejects.toBeInstanceOf(OcrLoadError);
    expect(ocr.worker.terminate).toHaveBeenCalledTimes(1);
  });
});
