/**
 * Short driver names in tight rows (AC2, AC4, AC5, AC7): the fit decision in src/scripts/fitDriverNamesModel.ts
 * and the existing "F. Lastname" rule. The tests have no DOM, so rows are plain boxes; the DOM side in
 * src/scripts/fitDriverNames.ts is checked in the browser.
 */
import { describe, expect, it } from 'vitest';
import { nextFit, rowWraps } from '../../src/scripts/fitDriverNamesModel';
import { shortDriverName } from '../../src/lib/db/circuits';
import { HIDDEN_DRIVER_NAME } from '../../src/lib/privacy';

const oneLineName = { height: 20, lineHeight: 20 };

describe('rowWraps', () => {
  it('is false when every item sits on one line', () => {
    const items = [
      { top: 0, bottom: 20 },
      { top: 2, bottom: 18 },
      { top: 0, bottom: 20 },
    ];
    expect(rowWraps(items, oneLineName)).toBe(false);
  });

  it('is true when an item starts below the first item', () => {
    const items = [
      { top: 0, bottom: 20 },
      { top: 0, bottom: 20 },
      { top: 24, bottom: 44 },
    ];
    expect(rowWraps(items, oneLineName)).toBe(true);
  });

  it('is false for a small centred chevron beside taller badges', () => {
    const items = [
      { top: 8, bottom: 16 },
      { top: 2, bottom: 22 },
      { top: 0, bottom: 24 },
    ];
    expect(rowWraps(items, oneLineName)).toBe(false);
  });

  it('is true when the name itself wraps onto two lines', () => {
    const items = [{ top: 0, bottom: 40 }];
    expect(rowWraps(items, { height: 40, lineHeight: 20 })).toBe(true);
  });

  it('ignores zero-size (hidden) items', () => {
    const items = [
      { top: 0, bottom: 0 },
      { top: 10, bottom: 30 },
      { top: 0, bottom: 0 },
      { top: 12, bottom: 28 },
    ];
    expect(rowWraps(items, oneLineName)).toBe(false);
  });

  it('is false for an empty row with no name box', () => {
    expect(rowWraps([], null)).toBe(false);
  });
});

describe('nextFit', () => {
  it('steps from the full name to the short name, then to hiding the badges, and stays there', () => {
    expect(nextFit('none', true)).toBe('short');
    expect(nextFit('short', true)).toBe('clip');
    expect(nextFit('clip', true)).toBe('clip');
  });

  it('keeps the current fit when the row fits', () => {
    expect(nextFit('none', false)).toBe('none');
    expect(nextFit('short', false)).toBe('short');
  });
});

describe('shortDriverName', () => {
  it('uses the first initial and the last word of a three-word name', () => {
    expect(shortDriverName('Spencer RS Elliott')).toBe('S. Elliott');
  });

  it('leaves a one-word name and the hidden-driver stand-in whole', () => {
    expect(shortDriverName('Cher')).toBe('Cher');
    expect(shortDriverName(HIDDEN_DRIVER_NAME)).toBe(HIDDEN_DRIVER_NAME);
  });
});
