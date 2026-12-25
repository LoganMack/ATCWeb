/**
 * Lap charts on the results page and Admin › Lap Charts (C1-C9, FR2-FR4, BR3.2, BR4.3, BR4.4), checked in the
 * source: the session and class links, the tabs behind a chart, the media line, script loading, the upload
 * dialog, the corner radius rule, the Admin Tools entry and the laps.json cache headers.
 */
import { describe, expect, it } from 'vitest';
import { isStaffRestrictedPath } from '../../src/lib/auth';

const read = (files: Record<string, string>) =>
  Object.fromEntries(Object.entries(files).map(([path, text]) => [path, text.replace(/\r\n/g, '\n')]));

const SRC = read(
  import.meta.glob(['/src/**/*.astro', '/src/**/*.ts'], {
    query: '?raw',
    import: 'default',
    eager: true,
  }) as Record<string, string>,
);

const FRAGMENT = SRC['/src/pages/results/[subsessionId]/fragment.astro'];
const SHELL = SRC['/src/pages/results/[subsessionId].astro'];
const LAYOUT = SRC['/src/layouts/Layout.astro'];
const TABLE = SRC['/src/components/ResultsTable.astro'];
const ADMIN_PAGE = SRC['/src/pages/admin/lap-charts/index.astro'];
const DASHBOARD = SRC['/src/pages/admin/fragment.astro'];
const LAPS = SRC['/src/pages/results/[subsessionId]/laps.json.ts'];
const NEW_MARKUP = [
  '/src/components/RaceMediaLine.astro',
  '/src/components/ResultsTabs.astro',
  '/src/components/LapChartPanel.astro',
  '/src/components/PitStopPanel.astro',
  '/src/components/ConsistencyPanel.astro',
  '/src/components/LapChartUploadDialog.astro',
  '/src/pages/admin/lap-charts/index.astro',
];

describe('results page Session and Class dropdowns (owner feedback: back to dropdowns)', () => {
  it('keeps the Round, Session and Class selects, sized alike and carrying the open view', () => {
    for (const label of ['Round', 'Session', 'Class']) {
      expect(FRAGMENT).toMatch(
        new RegExp(`<select aria-label="${label}" class=\\{selectClass\\}[^>]*data-filter-default=`),
      );
    }
    expect(FRAGMENT).toMatch(/<select aria-label="Session"[^>]*data-keep-view/);
    expect(FRAGMENT).toMatch(/<select aria-label="Class"[^>]*data-keep-view/);
    expect(FRAGMENT).not.toContain('<SessionLinks');
    expect(FRAGMENT).not.toContain('<ClassLinks');
    expect(SRC['/src/scripts/resultsViews.ts']).toContain('select[data-keep-view]');
  });
});

describe('results tabs and the chart panel (C4, C5)', () => {
  it('shows the Lap Chart tab and panel only when the session has a chart', () => {
    expect(FRAGMENT).toContain('<ResultsTabs hasChart={sessionLapChart !== null}');
    expect(FRAGMENT).toMatch(/\{sessionLapChart && lapChartKey && \(\s*<LapChartPanel/);
    const tabs = SRC['/src/components/ResultsTabs.astro'];
    expect(tabs).toMatch(/\{hasChart && \(/);
    expect(tabs).toContain('role="tablist"');
    expect(tabs.match(/role="tab"/g)).toHaveLength(4);
    expect(tabs).toContain('aria-controls="results-panel-chart"');
    const panel = SRC['/src/components/LapChartPanel.astro'];
    expect(panel).toContain('role="tabpanel"');
    expect(panel).toContain('role="img"');
    expect(panel).toContain('set:html={safeJson(driverMeta)}');
    // Drawn at the frame's width: no sideways scroll wrapper.
    expect(panel).toContain('data-lap-chart-frame');
    expect(panel).not.toContain('overflow-x-auto');
    expect(panel).not.toMatch(/min-w-\[\d+px\]/);
    expect(panel).toContain('Couldn’t load the lap chart — try again.');
  });

  it('switches views with icon buttons, never links, so the router does not reload the fragment', () => {
    const tabs = SRC['/src/components/ResultsTabs.astro'];
    expect(tabs).not.toContain('<a ');
    expect(tabs.match(/<button\s+type="button"\s+role="tab"/g)).toHaveLength(4);
    expect(FRAGMENT).toMatch(
      /<div class="relative" data-results-views-anchor>\s*<ResultsTabs hasChart=\{sessionLapChart !== null\} isRace=\{category === 'race'\} \/>/,
    );
  });

  it('hides the load error with the hidden class, because flex beats the hidden attribute', () => {
    const panel = SRC['/src/components/LapChartPanel.astro'];
    expect(panel).toMatch(/<div data-lap-chart-error class="[^"]*\bhidden\b[^"]*"/);
    expect(panel).not.toMatch(/data-lap-chart-error hidden/);
  });

  it('offers the chart filters in order: Graph, the steppers, then the checkbox, and drops the subtitle', () => {
    const panel = SRC['/src/components/LapChartPanel.astro'];
    const order = [
      '<span class={filterLabel}>Graph</span>',
      '<span class={filterLabel}>Line Color</span>',
      'data-chart-stepper="min-finish"',
      'data-chart-stepper="floor" data-chart-has-floor',
      'Lead Lap Finishers Only',
    ].map((marker) => panel.indexOf(marker));
    expect(order.every((at) => at > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(panel).toContain('data-lap-chart-graph');
    expect(panel).not.toContain('data-lap-chart-view');
    expect(panel).toContain('value={gridSize}');
    expect(panel).toContain("value={views[0] === 'gaps' ? '120' : '10'}");
    expect(panel).not.toContain('Hover or tap a line');
  });

  it('lists every driver under the chart in finishing order, four columns, all ticked', () => {
    const panel = SRC['/src/components/LapChartPanel.astro'];
    expect(panel).toContain('const byFinish = [...driverMeta].sort((a, b) => a.finish - b.finish);');
    expect(panel).toContain('sm:columns-4');
    expect(panel).toMatch(/<input type="checkbox" checked [^>]*data-chart-driver=\{m\.cust_id\}/);
    expect(panel.indexOf('data-chart-drivers')).toBeGreaterThan(panel.indexOf('data-lap-chart-frame'));
    expect(panel).toContain("{ value: 'class', label: 'by Class' }");
    expect(panel).toContain('h-[40rem]');
    // The page sends each driver's team colour for Line Color by Team.
    expect(FRAGMENT).toContain('teamColour: raceTeamByCustId.get(custId)?.colour ?? null');
  });

  it('reads the lap-chart index in the first stage and carries on without it', () => {
    const firstStage = FRAGMENT.slice(
      FRAGMENT.indexOf('await Promise.all(['),
      FRAGMENT.indexOf('if (!loadError && !round)'),
    );
    expect(firstStage).toContain(
      'getRoundLapChartIndex(supabaseEnv, subsessionId).catch(optional("this round\'s lap charts"',
    );
    expect(FRAGMENT).toContain('v=${lapChartUrlVersion(sessionLapChart)}');
    // ?view= and ?chart= are never read by the server.
    expect(FRAGMENT).not.toMatch(/searchParams\.get\('(?:view|chart)'\)/);
  });
});

describe('Pit Stop Rankings and Driver Consistency', () => {
  const tabs = SRC['/src/components/ResultsTabs.astro'];
  const PITS = SRC['/src/components/PitStopPanel.astro'];
  const CONSISTENCY = SRC['/src/components/ConsistencyPanel.astro'];

  it('names the four buttons in order, tooltip and accessible name alike', () => {
    const names = ['Results Table', 'Lap Chart', 'Pit Stop Rankings', 'Driver Consistency'];
    expect([...tabs.matchAll(/ aria-label="([^"]+)"\n\s+title="([^"]+)"/g)].map((m) => [m[1], m[2]])).toEqual(
      names.map((n) => [n, n]),
    );
  });

  it('offers the last two for races only, buttons and panels alike', () => {
    for (const view of ['pits', 'consistency']) {
      expect(tabs).toMatch(new RegExp(`\\{isRace && \\(\\s*<button[^>]*id="results-tab-${view}"`));
    }
    expect(FRAGMENT).toMatch(
      /\{sessionLapChart && category === 'race' && \(\s*<>\s*<PitStopPanel src=\{lapChartSrc\}[^>]*\/>\s*<ConsistencyPanel src=\{lapChartSrc\}/,
    );
  });

  it('ties each panel to its button and starts it hidden', () => {
    for (const [panel, view] of [
      [PITS, 'pits'],
      [CONSISTENCY, 'consistency'],
    ]) {
      expect(panel).toMatch(
        new RegExp(
          `id="results-panel-${view}"\\s+role="tabpanel"\\s+aria-labelledby="results-tab-${view}"\\s+hidden`,
        ),
      );
      for (const part of ['loading', 'ready', 'error']) expect(panel).toContain(`data-view-part="${part}"`);
      expect(panel).toContain('data-view-retry');
      expect(panel).not.toContain('overflow-x-auto');
      expect(panel).not.toMatch(/text-white\/[1-5]\d?\b/);
    }
  });

  it('marks each panel with an attribute nothing else on the page uses, so its script finds the panel', () => {
    for (const [marker, file] of [
      ['data-pit-rankings', 'PitStopPanel'],
      ['data-consistency', 'ConsistencyPanel'],
    ]) {
      const users = Object.entries(SRC).filter(
        ([path, text]) => path.endsWith('.astro') && new RegExp(`\\s${marker}[\\s=>]`).test(text),
      );
      expect(users.map(([path]) => path)).toEqual([`/src/components/${file}.astro`]);
    }
  });

  it('has the Lap Chart’s two filters plus Order, starting at the full grid', () => {
    expect(CONSISTENCY).toContain('>Minimum Finish</span>');
    expect(CONSISTENCY).toContain('Lead Lap Finishers Only');
    expect(CONSISTENCY).toContain('value={lastFinish}');
    for (const label of ['Finishing order', 'Most consistent', 'Fastest median'])
      expect(CONSISTENCY).toContain(`label: '${label}'`);
  });

  it('sends the names once, each with its page link unless the driver is hidden', () => {
    expect(FRAGMENT).toContain('href: driverHref(row.driver)');
    expect(PITS + CONSISTENCY).not.toContain('safeJson');
  });

  it('loads the scripts from the page and the laps through one shared loader', () => {
    for (const name of ['resultsViews', 'pitStopRankings', 'driverConsistency']) {
      expect(SHELL).toContain(`import '../../scripts/${name}';`);
      expect(LAYOUT).not.toContain(name);
    }
    for (const name of ['lapChart', 'pitStopRankings', 'driverConsistency']) {
      const text = SRC[`/src/scripts/${name}.ts`];
      expect(text).toContain('loadLaps(');
      expect(text).not.toMatch(/fetch\([^)]*laps\.json/);
    }
  });
});

describe('media line (C1)', () => {
  it('replaces the film-strip button and keeps the race-links dialog for the pencil', () => {
    expect(FRAGMENT).toContain('<RaceMediaLine links={raceLinks}');
    expect(FRAGMENT).toMatch(/<RaceLinksBlock [^>]*showButton=\{false\} \/>/);
    const line = SRC['/src/components/RaceMediaLine.astro'];
    expect(line).toContain('<nav aria-label="Race media"');
    expect(line).toContain('data-open-race-links={dialogId}');
    expect(line).toContain('data-testid="race-media-kudos"');
    expect(FRAGMENT).toMatch(/<RaceMediaLine [^>]*kudosHref=\{kudosHref\}/);
    expect(SRC['/src/components/RaceLinksBlock.astro']).toContain(
      '{showButton && <span class="group relative">',
    );
  });
});

describe('results table columns (C6, C7)', () => {
  it('adds +/-, Gap, Avg and Pits, and the driver chart mounts in the expanded row', () => {
    for (const key of ['plusminus', 'margin', 'avg', 'pits']) {
      expect(TABLE, key).toContain(`data-sort-key="${key}"`);
      expect(TABLE, key).toContain(`data-col="${key}"`);
    }
    expect(TABLE).toMatch(/data-sort-key="margin">Gap</);
    expect(TABLE).toContain('const columnCount = showClass ? 13 : 12;');
    expect(TABLE).toContain('<td colspan={columnCount}');
    expect(TABLE).toMatch(
      /\{hasLapChart && row\.custId !== undefined && \(\s*<div class="mb-4 grid[^"]*sm:grid-cols-2" data-lap-strip/,
    );
    expect(TABLE).toContain('data-driver-chart="gaps"');
    expect(TABLE).toContain('data-driver-chart="positions"');
    // +/- sits right after Start.
    expect(TABLE).toMatch(/data-sort-key="start">Start<\/th>\s*<th[^>]*data-sort-key="plusminus"/);
    expect(TABLE.indexOf('data-col="start"')).toBeLessThan(TABLE.indexOf('data-col="plusminus"'));
    expect(TABLE).toContain('>Pit stops</td>');
  });
});

describe('script loading and the upload dialog (C8)', () => {
  it('imports the lap chart scripts in the shell and the admin page, never the site layout', () => {
    expect(SHELL).toContain("import '../../scripts/lapChart';");
    expect(SHELL).toContain("import '../../scripts/lapChartUpload';");
    expect(ADMIN_PAGE).toContain("import '../../../scripts/lapChartUpload';");
    expect(LAYOUT).not.toContain('lapChart');
    expect(SHELL).toContain('max-w-6xl');
  });

  it('opens the upload dialog as a native <dialog> with showModal()', () => {
    expect(SRC['/src/components/LapChartUploadDialog.astro']).toMatch(/<dialog\s+data-lap-chart-upload/);
    expect(SRC['/src/scripts/lapChartUpload.ts']).toContain(
      "querySelector<HTMLDialogElement>('dialog[data-lap-chart-upload]')?.showModal()",
    );
    expect(FRAGMENT).toMatch(/\{isAdmin && !sessionLapChart && sessionHasResults && \(/);
    expect(FRAGMENT).toContain('border-dashed border-brand-gold/60');
  });

  it('styles buttons through .btn and keeps rounded-full for the status dots only', () => {
    for (const path of NEW_MARKUP) {
      const text = SRC[path];
      expect(text, path).toBeDefined();
      // The chart's steppers copy the Incidents page's Minimum Starts stepper, whose buttons are not .btn.
      for (const tag of text.match(/<button\b[^>]*>/g) ?? []) {
        if (!tag.includes('data-chart-step')) expect(tag, path).toMatch(/class="btn\b/);
      }
      for (const m of text.matchAll(/class=\{?[`"][^`"]*\brounded-full\b[^`"]*[`"]/g)) {
        expect(m[0], path).toMatch(/h-2\.5 w-2\.5/);
      }
      expect(text, path).not.toMatch(/#[0-9a-fA-F]{6}\b/);
    }
  });
});

describe('Admin › Lap Charts (C9)', () => {
  it('is listed in Admin Tools with an icon, open to Staff', () => {
    const tools = DASHBOARD.slice(DASHBOARD.indexOf('const allTools'), DASHBOARD.indexOf('const tools ='));
    expect(tools).toContain("{ href: '/admin/lap-charts', label: 'Lap Charts'");
    expect(DASHBOARD).toMatch(/\n {2}'Lap Charts': \['/);
    expect(isStaffRestrictedPath('/admin/lap-charts')).toBe(false);
    expect(isStaffRestrictedPath('/admin/lap-charts/api')).toBe(false);
    expect(ADMIN_PAGE).toContain('<LapChartUploadDialog mode="bulk"');
    expect(ADMIN_PAGE).toContain('requireAdmin(Astro)');
  });
});

describe('laps.json (BR3.2)', () => {
  it('caches anonymous reads at the edge and never signed-in ones', () => {
    expect(LAPS).toContain(
      "signedIn ? 'private, no-store' : 'public, s-maxage=60, stale-while-revalidate=300'",
    );
    expect(LAPS).toContain('getSessionLapChart(');
    expect(LAPS).toContain('export const prerender = false;');
  });
});

describe('filter card and quick kudos (owner feedback at Build and Test)', () => {
  const KUDOS_PAGE = SRC['/src/pages/results/[subsessionId]/kudos/fragment.astro'];

  it('drops the kudos button from the filter card and puts the buttons beside the table', () => {
    expect(FRAGMENT).not.toMatch(/<FilterCard[\s\S]*?kudos[\s\S]*?<\/FilterCard>/i);
    expect(FRAGMENT).toContain('data-quick-kudos-root');
    expect(FRAGMENT).toContain('quickKudos={quickKudos}');
    expect(TABLE).toContain('data-quick-kudos-column');
    expect(TABLE).toContain('variant="inline"');
    expect(SHELL).toContain("import '../../scripts/quickKudos'");
  });

  it('removes the subtitle from the round kudos page', () => {
    expect(KUDOS_PAGE).not.toMatch(/<h1[\s\S]{0,400}?<p class="mt-[0-9]/);
  });
});
