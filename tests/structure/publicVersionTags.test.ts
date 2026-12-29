import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// Public pages hide iRacing's [Legacy]/[Retired] tag on track, circuit, layout and car names
// (src/lib/versionTags.ts); admin pages keep the stored name. This keeps a new public page from showing a
// raw name field.

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
// Line endings normalised, so a Windows checkout reads the same as CI.
const read = (path: string) => readFileSync(join(ROOT, path), 'utf8').replace(/\r\n/g, '\n');

function astroFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(join(ROOT, dir))) {
    const path = `${dir}/${entry}`;
    if (statSync(join(ROOT, path)).isDirectory()) out.push(...astroFiles(path));
    else if (entry.endsWith('.astro')) out.push(path);
  }
  return out;
}

const PUBLIC_FILES = [...astroFiles('src/pages'), ...astroFiles('src/components')].filter(
  (f) => !f.startsWith('src/pages/admin/'),
);

/** A read of a stored track, circuit, layout or car name. */
const RAW_NAME =
  /(?:[\w$\])]\??\.)(?:track_name|trackName|carName|car_name)\b|\b(?:circuits?|layouts?|layoutRow|requestedLayout|car)\??\.name\b/g;

/**
 * Calls a raw name may sit inside: the display helpers, and keys that must match the stored name (matching,
 * map lookups, round and layout resolution).
 */
const WRAPPERS = new Set([
  'displayTrackName',
  'displayTrackNameOrNull',
  'displayCarName',
  'displayCarNameOrNull',
  'normalizeTrackOrLayoutName',
  'resolveLayout',
  'resolve',
  'findRoundsForLayout',
  'countRoundsForLayout',
  'getLayoutBestLapSeconds',
  'getRoundPenaltyData',
  'get',
  'find',
  'Map',
]);

/** The call a match sits inside, if any: the identifier before the nearest unclosed "(" to its left. */
function enclosingCalls(before: string): string[] {
  const calls: string[] = [];
  let depth = 0;
  for (let i = before.length - 1; i >= 0; i--) {
    const ch = before[i];
    if (ch === ')') depth++;
    else if (ch === '(') {
      if (depth > 0) depth--;
      else {
        const name = /([\w$]+)\s*$/.exec(before.slice(0, i));
        if (name) calls.push(name[1]);
      }
    }
  }
  return calls;
}

/**
 * Reviewed reads that stay raw, or that read a field a public-only builder in src/lib has already cleaned.
 * `cleanedIn` names that builder, which must call a display helper.
 */
const ALLOWED: { file: string; snippet: string; reason: string; cleanedIn?: string }[] = [
  // Fields public-only builders already clean.
  {
    file: 'src/pages/advanced-stats/pace/fragment.astro',
    snippet: '${race.sample.trackName}',
    reason: 'pace samples carry the shown track name',
    cleanedIn: 'src/lib/results/paceAnalysis.ts',
  },
  {
    file: 'src/pages/awards/fragment.astro',
    snippet: 'label: `${race.trackName}',
    reason: 'award observations carry the shown track name',
    cleanedIn: 'src/lib/results/awardMetrics.ts',
  },
  {
    file: 'src/pages/champions/season-results/[seasonId]/[driverId].astro',
    snippet: 'r.trackName',
    reason: 'race history rows carry shown names',
    cleanedIn: 'src/lib/results/raceHistory.ts',
  },
  {
    file: 'src/components/driverProfile/RacesView.astro',
    snippet: ': r.trackName}',
    reason: 'race history rows carry shown names',
    cleanedIn: 'src/lib/results/raceHistory.ts',
  },
  {
    file: 'src/components/driverProfile/RacesView.astro',
    snippet: 'data-sort-value={r.car?.name',
    reason: 'race history rows carry shown car names',
    cleanedIn: 'src/lib/results/raceHistory.ts',
  },
  {
    file: 'src/components/driverProfile/BestLapsView.astro',
    snippet: 'data-sort-value={r.trackName}>{r.trackName}',
    reason: 'the Bests rows take the shown track name from race history',
    cleanedIn: 'src/lib/results/raceHistory.ts',
  },
  {
    file: 'src/pages/interviews/fragment.astro',
    snippet: '{round.trackName}',
    reason: 'round contexts carry the shown track name',
    cleanedIn: 'src/lib/roundContext.ts',
  },
  {
    file: 'src/components/KudosEntryCard.astro',
    snippet: '{round.trackName}',
    reason: 'round contexts carry the shown track name',
    cleanedIn: 'src/lib/roundContext.ts',
  },
  {
    file: 'src/pages/news/[slug].astro',
    snippet: '{recap.trackName}',
    reason: 'the recap carries the shown track name',
    cleanedIn: 'src/lib/newsRecap.ts',
  },
  {
    file: 'src/components/Nav.astro',
    snippet: '{liveBanner.trackName}',
    reason: 'the live banner carries the shown track name',
    cleanedIn: 'src/lib/liveEvent.ts',
  },
  // Raw on purpose.
  {
    file: 'src/pages/briefing/[eventId].astro',
    snippet: 'recordCarLogoUrl = trackRecord.carName',
    reason: 'a truthiness test before the logo lookup by stored name',
  },
  {
    file: 'src/pages/news/[slug].astro',
    snippet: 'roundTrackName = round?.track_name ?? null;',
    reason: 'only tested for presence (the View Race Results link), never shown',
  },
  {
    file: 'src/pages/results/[subsessionId]/fragment.astro',
    snippet: 'if (saved?.track_name) track = saved.track_name;',
    reason: 'the admin activity log label keeps the stored name (FR5)',
  },
  {
    file: 'src/pages/results/[subsessionId]/incidents/fragment.astro',
    snippet: 'const roundLabel = roundForLog ? `${roundForLog.track_name}',
    reason: 'the admin activity log label keeps the stored name (FR5)',
  },
  {
    file: 'src/components/CarSpecCard.astro',
    snippet: 'data-car-spec-card={spec.carName}',
    reason: 'a hook keyed by the hard-coded spec name in src/lib/carSpecs.ts, never shown',
  },
  ...['<option value={c.carName}', "data-current={row.carName ?? ''}"].map((snippet) => ({
    file: 'src/components/LiveriesPanel.astro',
    snippet,
    reason: 'the saved value of the car dropdown; the option shows the display name',
  })),
];

/** Page-local helpers that clean the name they are given; each must call a display helper. */
const LOCAL_CLEANERS: Record<string, string[]> = {
  'src/pages/standings/fragment.astro': ['matrixColumnTitle'],
};

interface Finding {
  file: string;
  line: number;
  text: string;
}

function isCovered(file: string, line: string, index: number, match: string): boolean {
  const before = line.slice(0, index);
  const after = line.slice(index + match.length);
  const local = LOCAL_CLEANERS[file] ?? [];
  if (enclosingCalls(before).some((c) => WRAPPERS.has(c) || local.includes(c))) return true;
  // TeamLogo cleans its own name (hover text, alt and initials).
  if (/<TeamLogo\b[^>]*\bname=\{[^}]*$/.test(before)) return true;
  // A truthiness test or comparison, not a render.
  if (/^\s*(?:\?(?![.?])|===|!==|&&)/.test(after)) return true;
  return ALLOWED.some((a) => a.file === file && line.includes(a.snippet));
}

function findRawNames(): Finding[] {
  const findings: Finding[] = [];
  for (const file of PUBLIC_FILES) {
    const lines = read(file).split('\n');
    lines.forEach((line, i) => {
      const trimmed = line.trim();
      if (trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*')) return;
      for (const m of line.matchAll(RAW_NAME)) {
        if (!isCovered(file, line, m.index ?? 0, m[0])) findings.push({ file, line: i + 1, text: trimmed });
      }
    });
  }
  return findings;
}

describe('public pages hide [Legacy]/[Retired] tags (FR2, FR3)', () => {
  it('scans the public pages and components', () => {
    expect(PUBLIC_FILES.length).toBeGreaterThan(50);
    expect(PUBLIC_FILES).toContain('src/components/TeamLogo.astro');
    expect(PUBLIC_FILES.some((f) => f.startsWith('src/pages/admin/'))).toBe(false);
  });

  it('renders no raw track, circuit, layout or car name', () => {
    const findings = findRawNames().map((f) => `${f.file}:${f.line}: ${f.text}`);
    expect(findings).toEqual([]);
  });

  it('keeps every allow-list entry in use, and each builder it names cleans the name', () => {
    for (const a of ALLOWED) {
      expect(read(a.file), `${a.file} no longer has: ${a.snippet}`).toContain(a.snippet);
      if (a.cleanedIn) expect(read(a.cleanedIn)).toMatch(/display(?:Track|Car)Name(?:OrNull)?\(/);
    }
    for (const [file, names] of Object.entries(LOCAL_CLEANERS)) {
      const source = read(file);
      for (const name of names) {
        const body = source.slice(source.indexOf(`function ${name}(`));
        expect(body.slice(0, body.indexOf('\n}')), `${file} ${name}`).toMatch(
          /displayTrackName\(|displayCarName\(/,
        );
      }
    }
  });

  it('cleans the name inside TeamLogo, which no admin page renders', () => {
    const teamLogo = read('src/components/TeamLogo.astro');
    expect(teamLogo).toContain('const name = stripVersionTag(rawName);');
    const adminFiles = astroFiles('src/pages/admin');
    for (const f of adminFiles) expect(read(f), f).not.toContain('components/TeamLogo.astro');
  });
});

describe('admin pages keep the stored names (FR5)', () => {
  it('never imports the display helpers', () => {
    const adminFiles = astroFiles('src/pages/admin');
    expect(adminFiles.length).toBeGreaterThan(10);
    for (const f of adminFiles) expect(read(f), relative('src', f)).not.toContain('versionTags');
  });
});
