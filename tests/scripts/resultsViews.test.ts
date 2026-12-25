/** The results page's view buttons: ?view= and the keyboard (FR1.5). Runs in Node, so nothing binds on import. */
import { describe, expect, it } from 'vitest';
import {
  fitsBeside,
  readView,
  viewForKey,
  withViewParams,
  type ResultsView,
} from '../../src/scripts/resultsViews';

const RACE: ResultsView[] = ['results', 'chart', 'pits', 'consistency'];
const PRACTICE: ResultsView[] = ['results', 'chart'];

describe('address state', () => {
  it('opens each offered view and falls back to the results table', () => {
    for (const view of RACE) expect(readView(`?view=${view}`, RACE)).toBe(view);
    expect(readView('?view=other', RACE)).toBe('results');
    expect(readView('', RACE)).toBe('results');
    expect(readView('?view=pits', PRACTICE)).toBe('results');
    expect(readView('?view=chart', [])).toBe('results');
  });

  it('writes the view into a link and drops it for the results table', () => {
    const base = '/results/123?session=race-2&class=alpha';
    expect(withViewParams(base, 'pits', 'gaps', 'gaps')).toBe(`${base}&view=pits`);
    expect(withViewParams(`${base}&view=pits`, 'consistency', 'gaps', 'gaps')).toBe(
      `${base}&view=consistency`,
    );
    expect(withViewParams(`${base}&view=consistency`, 'results', 'gaps', 'gaps')).toBe(base);
  });

  it('keeps the Lap Chart’s graph for the Lap Chart only', () => {
    const chart = withViewParams('/results/1', 'chart', 'positions', 'gaps');
    expect(chart).toBe('/results/1?view=chart&chart=positions');
    expect(withViewParams(chart, 'pits', 'positions', 'gaps')).toBe('/results/1?view=pits');
  });
});

describe('keyboard', () => {
  it('steps through four buttons and wraps at both ends', () => {
    expect(viewForKey('ArrowDown', 'chart', RACE)).toBe('pits');
    expect(viewForKey('ArrowRight', 'consistency', RACE)).toBe('results');
    expect(viewForKey('ArrowUp', 'results', RACE)).toBe('consistency');
    expect(viewForKey('Home', 'pits', RACE)).toBe('results');
    expect(viewForKey('End', 'results', RACE)).toBe('consistency');
  });

  it('steps between two buttons as before, and ignores other keys', () => {
    expect(viewForKey('ArrowDown', 'chart', PRACTICE)).toBe('results');
    expect(viewForKey('ArrowLeft', 'results', PRACTICE)).toBe('chart');
    expect(viewForKey('End', 'results', PRACTICE)).toBe('chart');
    expect(viewForKey('Enter', 'results', PRACTICE)).toBeNull();
  });
});

describe('view buttons room check (owner feedback)', () => {
  it('floats the buttons only when they fit beside the table', () => {
    expect(fitsBeside(1000, 1100, 36)).toBe(true);
    expect(fitsBeside(1000, 1040, 36)).toBe(false);
  });
});
