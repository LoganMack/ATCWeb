/**
 * Stats > Numbers search (pace-numbers-awards FR4.3, C7): filters the table by number (with or without "#")
 * or any driver who used it, and collapses a hidden row's open detail row, which carries no data-search.
 * Imported by number-stats.astro only; waits for the fragment and re-runs on its astro:page-load.
 */

/**
 * Whether a row's search text ("#7 7 driver names") matches what was typed. A number, with or without "#",
 * matches that number exactly, so "7" finds #7 and not #17; anything else matches part of a driver's name.
 * An empty search matches every row.
 */
export function numberRowMatches(searchText: string, typed: string): boolean {
  const term = typed.trim().toLowerCase();
  if (!term) return true;
  const number = /^#?(\d+)$/.exec(term);
  if (number) return searchText.split(' ')[1] === String(Number(number[1]));
  return searchText.includes(term);
}

function initNumberStatsSearch() {
  const body = document.getElementById('number-stats-body');
  const searchInput = document.getElementById('number-stats-search') as HTMLInputElement | null;
  const empty = document.getElementById('number-stats-search-empty');
  if (!body || !searchInput || searchInput.dataset.searchInit === 'true') return;
  searchInput.dataset.searchInit = 'true';

  const applyFilter = () => {
    let visibleCount = 0;
    body.querySelectorAll<HTMLTableRowElement>('[data-expand-row]').forEach((row) => {
      const matches = numberRowMatches(row.dataset.search ?? '', searchInput.value);
      row.hidden = !matches;
      if (matches) {
        visibleCount += 1;
      } else if (row.getAttribute('aria-expanded') === 'true') {
        row.setAttribute('aria-expanded', 'false');
        (row.nextElementSibling as HTMLElement | null)?.classList.add('hidden');
        row.querySelector<HTMLElement>('[data-chevron]')?.classList.remove('rotate-90');
      }
    });
    empty?.classList.toggle('hidden', visibleCount > 0);
  };

  searchInput.addEventListener('input', applyFilter);
  // A search typed before the fragment arrived applies as soon as the table is there.
  if (searchInput.value) applyFilter();
}

// Guarded so tests can import the matcher without a DOM.
if (typeof document !== 'undefined') document.addEventListener('astro:page-load', initNumberStatsSearch);
