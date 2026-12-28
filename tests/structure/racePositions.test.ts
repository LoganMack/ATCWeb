/**
 * Finishing position edits on Race Results (intent 261215-result-position-edit), checked in the source: the
 * migration's guard and access rules, the down script, the CI step and the README row, and the page's
 * position input. The database behaviour itself is checked in supabase/checks/race-positions-fixtures.sql.
 */
import { describe, expect, it } from 'vitest';
// A direct import, because import.meta.glob skips dot-folders such as .github.
import WORKFLOW from '../../.github/workflows/migrations-pr.yml?raw';

const read = (files: Record<string, string>) =>
  Object.fromEntries(Object.entries(files).map(([path, text]) => [path, text.replace(/\r\n/g, '\n')]));

const FILES = read(
  import.meta.glob(
    [
      '/supabase/migrations/20261215120000_race_position_adjustments.sql',
      '/supabase/down/20261215120000_race_position_adjustments.down.sql',
      '/supabase/checks/README.md',
      '/src/components/ResultsTable.astro',
      '/src/pages/results/[subsessionId]/fragment.astro',
    ],
    { query: '?raw', import: 'default', eager: true },
  ) as Record<string, string>,
);

const MIGRATION = FILES['/supabase/migrations/20261215120000_race_position_adjustments.sql'];
const DOWN = FILES['/supabase/down/20261215120000_race_position_adjustments.down.sql'];
const README = FILES['/supabase/checks/README.md'];
const CI = WORKFLOW.replace(/\r\n/g, '\n');
const TABLE = FILES['/src/components/ResultsTable.astro'];
const FRAGMENT = FILES['/src/pages/results/[subsessionId]/fragment.astro'];

/** One SQL statement starting at `start`, up to its terminating semicolon outside $$ bodies. */
function statement(sql: string, start: string): string {
  const from = sql.indexOf(start);
  expect(from, start).toBeGreaterThanOrEqual(0);
  let inBody = false;
  for (let i = from; i < sql.length; i++) {
    if (sql.startsWith('$$', i)) {
      inBody = !inBody;
      i++;
    } else if (sql[i] === ';' && !inBody) return sql.slice(from, i + 1);
  }
  return sql.slice(from);
}

describe('the migration (FR1, FR3, NFR1, NFR2, NFR4)', () => {
  it('refuses to apply over an older hand-set order, before creating anything', () => {
    const guard = MIGRATION.indexOf('do $$');
    expect(guard).toBeGreaterThan(-1);
    expect(guard).toBeLessThan(MIGRATION.indexOf('create table public.race_position_adjustments'));
    expect(statement(MIGRATION, 'do $$')).toMatch(
      /adjusted_position is not null and r\.adjusted_position is distinct from r\.finish_position/,
    );
  });

  it('keeps one driver per slot and closes the pins table to everyone but admins', () => {
    const table = statement(MIGRATION, 'create table public.race_position_adjustments');
    expect(table).toContain('primary key (subsession_id, race_number, cust_id)');
    expect(table).toContain('unique (subsession_id, race_number, adjusted_position)');
    expect(MIGRATION).toContain('alter table public.race_position_adjustments enable row level security;');
    expect(MIGRATION).toMatch(
      /revoke all on table public\.race_position_adjustments from public, anon, authenticated;/,
    );
    expect(MIGRATION).toMatch(/grant select on table public\.race_position_adjustments to authenticated;/);
    expect(MIGRATION).toMatch(/race_position_adjustments_admin_select[^;]*using \(private\.is_admin\(\)\)/);
    expect(MIGRATION).not.toMatch(/grant (insert|update|delete)[^;]*race_position_adjustments/);
  });

  it('runs every function as a definer with an empty search_path', () => {
    for (const start of [
      'create function public.set_race_results',
      'create function private.apply_race_positions',
      'create function private.reapply_race_positions',
    ]) {
      const fn = statement(MIGRATION, start);
      expect(fn, start).toContain('security definer');
      expect(fn, start).toContain("set search_path = ''");
    }
    expect(MIGRATION).toMatch(
      /revoke all on function public\.set_race_results\(bigint, integer, jsonb, jsonb\) from public, anon;/,
    );
    expect(MIGRATION).toMatch(
      /grant execute on function public\.set_race_results\(bigint, integer, jsonb, jsonb\) to authenticated;/,
    );
    expect(MIGRATION).toMatch(
      /revoke all on function private\.apply_race_positions\(bigint, integer\) from public, anon, authenticated;/,
    );
    expect(MIGRATION).toMatch(
      /revoke all on function private\.reapply_race_positions\(\) from public, anon, authenticated;/,
    );
  });

  it('checks for a full admin first and validates positions before saving incidents', () => {
    const body = statement(MIGRATION, 'create function public.set_race_results');
    const begin = body.slice(body.indexOf('\nbegin'));
    expect(begin.indexOf('private.is_full_admin()')).toBeGreaterThan(-1);
    expect(begin.indexOf('private.is_full_admin()')).toBeLessThan(begin.indexOf('jsonb_typeof'));
    expect(begin.indexOf("hint = 'position'")).toBeLessThan(begin.indexOf('public.set_race_incidents('));
    expect(begin).toContain("errcode = '23505'");
  });

  it('writes the slots in one update of curated_race_results', () => {
    const apply = statement(MIGRATION, 'create function private.apply_race_positions');
    expect(apply.match(/update public\.curated_race_results\b/g)).toHaveLength(1);
    expect(apply).toContain('nullif(s.slot, r.finish_position)');
    // set_race_results never writes curated_race_results itself.
    expect(statement(MIGRATION, 'create function public.set_race_results')).not.toMatch(
      /update public\.curated_race_results\b/,
    );
  });

  it('re-applies the pins after each import insert', () => {
    expect(MIGRATION).toMatch(
      /create trigger reapply_race_positions after insert on public\.curated_race_results\s+referencing new table as new_rows\s+for each statement/,
    );
  });

  it('adds original_position last to the masked view, keeping its options, and shows no editor', () => {
    const view = statement(MIGRATION, 'create or replace view public.curated_race_results_shown');
    expect(view).toContain('security_invoker = false');
    expect(view).toContain('security_barrier = true');
    expect(view).toMatch(/end as original_incidents,/);
    expect(view).toMatch(/end as original_position\s+from public\.curated_race_results r/);
    expect(view).not.toMatch(/adjusted_by|adjusted_at/);
    expect(MIGRATION).toMatch(
      /grant select on table public\.curated_race_results_shown to anon, authenticated, service_role;/,
    );
  });
});

describe('the down script', () => {
  it('drops everything the migration added and restores both views', () => {
    expect(DOWN).toBeDefined();
    for (const drop of [
      'drop trigger if exists reapply_race_positions on public.curated_race_results',
      'drop function if exists private.reapply_race_positions()',
      'drop function if exists public.set_race_results(bigint, integer, jsonb, jsonb)',
      'drop function if exists private.apply_race_positions(bigint, integer)',
      'drop type if exists private.position_change',
      'drop table if exists public.race_position_adjustments',
    ])
      expect(DOWN).toContain(drop);
    const view = statement(DOWN, 'create view public.curated_race_results_shown');
    expect(view).toMatch(/end as original_incidents\s+from public\.curated_race_results r/);
    expect(view).not.toContain('original_position');
    expect(DOWN).toContain('create view public.round_best_laps_shown');
  });

  it('puts every race back to the imported order', () => {
    expect(DOWN).toContain(
      'update public.curated_race_results set adjusted_position = null where adjusted_position is not null;',
    );
  });
});

describe('CI and the checks README', () => {
  it('runs the fixtures right after the race incident fixtures', () => {
    const incidents = CI.indexOf('-f supabase/checks/race-incidents-fixtures.sql');
    const positions = CI.indexOf('-f supabase/checks/race-positions-fixtures.sql');
    expect(incidents).toBeGreaterThan(-1);
    expect(positions).toBeGreaterThan(incidents);
    expect(CI.indexOf('-f supabase/checks/series-rating-fixtures.sql')).toBeGreaterThan(positions);
  });

  it('lists the fixture file in the README', () => {
    expect(README).toMatch(
      /^\| `race-positions-fixtures\.sql` \| the same rebuilt database, after `race-incidents-fixtures\.sql` \|/m,
    );
  });
});

describe('the Race Results page (FR1.1)', () => {
  it('renders a position input only in the Overall view, tied to the Edit Results form', () => {
    expect(TABLE).toContain('const positionEditable = editable && showClass;');
    expect(TABLE).toMatch(/\{positionEditable && \(\s*<input/);
    expect(TABLE).toContain('name={`positions[${row.custId}]`}');
    expect(TABLE).toContain('data-positions-input');
    expect(TABLE).toContain('data-positions-display');
  });

  it('saves incidents and positions through one call', () => {
    const handler = FRAGMENT.slice(FRAGMENT.indexOf("if (intent === 'save-incidents')"));
    expect(handler).toContain('parsePositionChanges(form)');
    expect(handler).toContain('saveRaceResults(');
    expect(handler).not.toContain('saveRaceIncidents(');
  });
});
