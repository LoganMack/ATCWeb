/**
 * The livery names and limit migration's rules (homepage-liveries-banner). supabase/checks/
 * livery-names-and-limit-fixtures.sql runs them in Postgres; this keeps a later edit from dropping one silently.
 */
import { describe, expect, it } from 'vitest';
import migration from '../../supabase/migrations/20270101120000_livery_names_and_limit.sql?raw';
import down from '../../supabase/down/20270101120000_livery_names_and_limit.down.sql?raw';
import workflow from '../../.github/workflows/migrations-pr.yml?raw';
import { LIVERY_NAME_MAX, LIVERY_SEASON_LIMIT } from '../../src/lib/liveries';

const code = (text: string) =>
  text
    .split(/\r?\n/)
    .filter((line) => !line.trim().startsWith('--'))
    .join('\n');
const sql = code(migration);

describe('livery names and limit migration', () => {
  it('says how to undo it, and its checks run on every database pull request', () => {
    expect(migration).toContain('supabase/down/20270101120000_livery_names_and_limit.down.sql');
    expect(workflow).toContain('supabase/checks/livery-names-and-limit-fixtures.sql');
  });

  it('holds the same limits as the page', () => {
    expect(sql).toContain(`if v_count >= ${LIVERY_SEASON_LIMIT} then`);
    expect(sql).toContain(`char_length(name) between 1 and ${LIVERY_NAME_MAX}`);
  });

  it("makes one account's changes take turns, so two uploads at once cannot pass the limit", () => {
    expect(sql).toMatch(
      /create trigger liveries_take_turn\s+before insert or update or delete on public\.liveries\s+for each statement execute function private\.liveries_take_turn\(\);/,
    );
    expect(sql).toContain("pg_advisory_xact_lock(hashtextextended('liveries:' || auth.uid()::text, 0))");
    expect(sql).toMatch(
      /pg_advisory_xact_lock\(hashtextextended\('liveries:' \|\| new\.profile_id::text, 0\)\);\s+select count\(\*\)/,
    );
  });

  it('lets an account write a name but not the active mark', () => {
    expect(sql).toContain('grant update (name) on table public.liveries to authenticated;');
    expect(sql).toContain('revoke update (is_active) on table public.liveries from authenticated;');
    expect(sql).toMatch(/where l\.id = p_id and l\.profile_id = v_owner;/);
  });

  it('lets only a full Admin clear a name', () => {
    expect(sql).toMatch(/admin_clear_livery_name[\s\S]*?if not private\.is_full_admin\(\) then/);
    expect(sql).toContain('revoke all on function public.admin_clear_livery_name(uuid) from public, anon;');
  });

  it('keeps hidden drivers out of the pictures, and names out of the fingerprint', () => {
    expect(sql).toContain('l.car_name is not null and not coalesce(s.hide_name, false)');
    expect(sql).toContain("md5(w.livery_id::text || '|' || w.car_name || '|' || w.car_number_text)");
  });

  it('is undone in full by its down script', () => {
    const undo = code(down);
    for (const gone of [
      'view public.spotter_liveries_shown',
      'function public.admin_clear_livery_name(uuid)',
      'function private.liveries_promote_newest()',
      'function private.liveries_take_turn()',
      'column name',
    ])
      expect(undo).toMatch(new RegExp(`drop ${gone.replace(/[().]/g, '\\$&')}`));
    expect(undo).toContain('grant update (is_active)');
  });
});
