/** The driver number text migration. supabase/checks/driver-number-text-fixtures.sql runs its rules in Postgres. */
import { describe, expect, it } from 'vitest';
import up from '../../supabase/migrations/20261231120000_driver_number_text.sql?raw';
import down from '../../supabase/down/20261231120000_driver_number_text.down.sql?raw';
import fix from '../../supabase/data-fixes/20261231_restore_leading_zeroes.sql?raw';
import workflow from '../../.github/workflows/migrations-pr.yml?raw';

const matches = (sql: string, pattern: RegExp) => [...sql.matchAll(pattern)].map((m) => m[1]);

describe('the driver number text migration', () => {
  it('ties every text to its number and keeps the number columns', () => {
    expect(
      up.match(/car_number_text ~ '\^\[0-9\]\{1,3\}\$' then car_number_text::integer = car_number/g),
    ).toHaveLength(2);
    expect(up).toContain('check (private.number_texts_match(requested_numbers, requested_number_texts))');
    expect(up).not.toMatch(/drop (column|index|constraint)|alter column (car_number|requested_numbers) /);
  });

  it('fills existing drivers without touching who last changed them', () => {
    const fill = up.indexOf('update public.drivers set car_number_text = car_number::text');
    expect(up.indexOf('alter table public.drivers disable trigger user;')).toBeLessThan(fill);
    expect(up.indexOf('alter table public.drivers enable trigger user;')).toBeGreaterThan(fill);
  });

  it('closes and grants every function it drops and creates again', () => {
    const dropped = matches(up, /^drop function (public\.\w+)/gm);
    expect(dropped.sort()).toEqual([
      'public.list_unlinked_drivers',
      'public.set_driver_car_number',
      'public.spotter_render_jobs',
      'public.submit_driver_signup',
      'public.submit_signup_request',
    ]);
    for (const sql of [up, down]) {
      expect(matches(sql, /^revoke all on function (public\.\w+)/gm).sort()).toEqual(dropped);
      expect(matches(sql, /^grant execute on function (public\.\w+)/gm).sort()).toEqual(dropped);
    }
    expect(up).toMatch(/grant execute on function public\.submit_signup_request\([^)]*\) to service_role;/);
    expect(up).toMatch(/grant execute on function public\.spotter_render_jobs\(\) to service_role;/);
  });

  it('has an undo script that removes what it added and puts back what it replaced', () => {
    for (const name of matches(up, /^create trigger (\w+)/gm))
      expect(down).toContain(`drop trigger ${name} `);
    for (const name of matches(up, /^create function (private\.\w+)/gm))
      expect(down).toContain(`drop function ${name}(`);
    for (const name of matches(up, /add constraint (\w+)/g))
      expect(down).toContain(`drop constraint ${name};`);
    for (const name of matches(up, /add column (\w+)/g)) expect(down).toContain(`drop column ${name};`);
    for (const name of matches(
      up,
      /^create (?:or replace )?(?:function|view) (public\.\w+|private\.spotter_wanted)/gm,
    )) {
      expect(down).toMatch(
        new RegExp(`^create (or replace )?(function|view) ${name.replace('.', '\\.')}\\b`, 'm'),
      );
    }
  });

  it('is checked in CI', () => {
    expect(workflow).toContain('supabase/checks/driver-number-text-fixtures.sql');
  });

  it('leaves the four agreed drivers to a data fix that changes only rows still holding the plain number', () => {
    expect(up).not.toContain('e9e0cec6-1910-4274-883e-b55e68794a6b');
    const updates = fix.match(/^update [\s\S]*?;/gm) ?? [];
    expect(updates).toHaveLength(2);
    for (const update of updates) {
      expect(update).toMatch(/set car_number_text = f\.wanted\s/);
      expect(update).toMatch(/car_number = f\.expected\s+and \w\.car_number_text = f\.expected::text;/);
    }
    // Three current numbers and six season numbers, each text reading as the number expected.
    const pairs = [...updates.join('\n').matchAll(/, (\d+), '(\d+)'\)/g)];
    expect(pairs).toHaveLength(9);
    for (const [, expected, wanted] of pairs) expect(wanted).toBe(`0${expected}`);
  });
});
