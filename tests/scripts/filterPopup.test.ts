/**
 * The phone filters popup's helpers (mobile layout batch, BR1.4, BR1.5, BR1.7): the key diff between two
 * filter addresses, several diffs merged into one address, the prefix form of data-navigate-on-change,
 * changed-control detection, the restore on Cancel and the badge count. The tests have no DOM, so the
 * delegated wiring in src/scripts/filterPopup.ts is not loaded in Node; controls are plain stand-ins.
 */
import { describe, expect, it } from 'vitest';
import {
  applyDiffs,
  changedControls,
  countActive,
  escapeCancelsPanel,
  hasOpenList,
  listMaxHeight,
  navigationDiff,
  navigationTarget,
  navigationUrl,
  restoreControls,
  snapshotControls,
  type ControlLike,
} from '../../src/scripts/filterPopup';

function control(value: string, extra: Partial<ControlLike> = {}): ControlLike {
  return { value, dataset: {}, ...extra };
}

function panelOf(controls: ControlLike[]) {
  return { querySelectorAll: () => controls };
}

describe('filter popup key diff (BR1.4)', () => {
  it('sets a key whose value changed', () => {
    const diff = navigationDiff('/advanced-stats?view=compare&season=7', '/advanced-stats?view=compare&season=8');
    expect(diff).toEqual({ path: null, set: [['season', '8']], remove: [] });
    expect(applyDiffs('/advanced-stats?view=compare&class=alpha&season=7', [diff!])).toBe(
      '/advanced-stats?view=compare&class=alpha&season=8',
    );
  });

  it('deletes a key the new address drops (a reset to the default)', () => {
    const diff = navigationDiff('/advanced-stats?view=compare&class=alpha', '/advanced-stats?view=compare');
    expect(diff).toEqual({ path: null, set: [], remove: ['class'] });
  });

  it('merges two changes into one address, as the desktop card reaches in two steps (worked example)', () => {
    // DOM order on the Compare card: Class, then Season. Class Overall drops `class`; Season 8 sets it.
    const url = navigationUrl([
      { before: '/advanced-stats?view=compare&class=alpha&season=7', after: '/advanced-stats?view=compare&season=7' },
      {
        before: '/advanced-stats?view=compare&class=alpha&season=7',
        after: '/advanced-stats?view=compare&class=alpha&season=8',
      },
    ]);
    expect(url).toBe('/advanced-stats?view=compare&season=8');
    // Starting from the current address gives the same result.
    const diffs = [
      navigationDiff('/advanced-stats?view=compare&class=alpha&season=7', '/advanced-stats?view=compare&season=7')!,
      navigationDiff(
        '/advanced-stats?view=compare&class=alpha&season=7',
        '/advanced-stats?view=compare&class=alpha&season=8',
      )!,
    ];
    expect(applyDiffs('/advanced-stats?view=compare&class=alpha&season=7', diffs)).toBe(url);
  });

  it('builds the prefix form of data-navigate-on-change with the encoded value', () => {
    const season = control('Season 8', { dataset: { navigateOnChange: '/kudos?season=' } });
    expect(navigationTarget(season)).toBe('/kudos?season=Season%208');
    expect(navigationTarget(season, '7')).toBe('/kudos?season=7');
    expect(navigationTarget(control('/team-stats?view=delta', { dataset: { navigateOnChange: '' } }))).toBe(
      '/team-stats?view=delta',
    );
    expect(navigationTarget(control('/x', { dataset: { compareNav: '' } }))).toBe('/x');
    expect(navigationTarget(control('alpha'))).toBeNull();
    // A single change lands exactly on that control's own address.
    expect(navigationUrl([{ before: '/kudos?season=7', after: '/kudos?season=8' }])).toBe('/kudos?season=8');
  });

  it('returns null for an address it cannot read, without throwing', () => {
    expect(() => navigationDiff('http://[bad', '/ok')).not.toThrow();
    expect(navigationDiff('http://[bad', '/ok')).toBeNull();
    expect(navigationUrl([{ before: '/a', after: '/a?x=1' }, { before: 'http://[bad', after: '/b' }])).toBeNull();
    expect(navigationUrl([])).toBeNull();
  });
});

describe('filter popup draft (BR1.4, BR1.5)', () => {
  it('finds only the controls that changed, reading checkbox state', () => {
    const view = control('all');
    const minStarts = control('0', { type: 'number' });
    const nation = control('gb', { type: 'checkbox', checked: false });
    const panel = panelOf([view, minStarts, nation]);
    const snapshot = snapshotControls(panel);
    expect(changedControls(snapshot, panel)).toEqual([]);
    nation.checked = true;
    minStarts.value = '3';
    expect(changedControls(snapshot, panel)).toEqual([minStarts, nation]);
    // Changing back counts as unchanged.
    minStarts.value = '0';
    expect(changedControls(snapshot, panel)).toEqual([nation]);
  });

  it('restores every snapshot value on Cancel', () => {
    const season = control('/kudos?season=8');
    const nation = control('gb', { type: 'checkbox', checked: true });
    const snapshot = snapshotControls(panelOf([season, nation]));
    season.value = '/kudos?season=6';
    nation.checked = false;
    expect(restoreControls(snapshot)).toEqual([season, nation]);
    expect(season.value).toBe('/kudos?season=8');
    expect(nation.checked).toBe(true);
    expect(restoreControls(snapshot)).toEqual([]);
  });
});

describe('filter popup badge (BR1.7)', () => {
  it('counts panel controls off their default and ignores controls with no default', () => {
    const classSelect = control('/driver-stats?class=alpha', { dataset: { filterDefault: '/driver-stats' } });
    const status = control('Active', { dataset: { filterDefault: 'Active' } });
    const nation = control('gb', { type: 'checkbox', checked: true, dataset: { filterDefault: 'false' } });
    const search = control('ann');
    expect(countActive(panelOf([classSelect, status, nation, search]))).toBe(2);
    nation.checked = false;
    classSelect.value = '/driver-stats';
    expect(countActive(panelOf([classSelect, status, nation, search]))).toBe(0);
  });
});

describe('filter popup Escape (BR1.5)', () => {
  const panelWith = (openList: boolean) => ({
    querySelector: (selector: string) => (openList && selector === '[aria-expanded="true"]' ? ({} as Element) : null),
  });

  it('keeps the panel open when Escape closes a list that was open at keydown', () => {
    // The page's own keydown listener has already closed the list by the time the dialog's cancel fires.
    expect(escapeCancelsPanel(true, panelWith(false))).toBe(false);
  });

  it('keeps the panel open while a list is still open', () => {
    expect(hasOpenList(panelWith(true))).toBe(true);
    expect(escapeCancelsPanel(false, panelWith(true))).toBe(false);
  });

  it('cancels the panel when no list is open', () => {
    expect(hasOpenList(panelWith(false))).toBe(false);
    expect(escapeCancelsPanel(false, panelWith(false))).toBe(true);
  });
});

describe('list height inside the popup (BR1.11)', () => {
  it('keeps a list above the bottom of a 375 x 667 screen', () => {
    // The Results list season picker opens at y=391 in the popup.
    expect(listMaxHeight(391, 667)).toBe(264);
  });

  it('never squeezes a list below 120px', () => {
    expect(listMaxHeight(600, 667)).toBe(120);
  });
});
