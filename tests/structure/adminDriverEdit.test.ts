/**
 * The admin driver editor (FR1 to FR7, BR3.1, BR4.1, BR4.2, BR5.1, BR5.2): no Career stats block, the new
 * labels, one Save per season section with Reset boxes instead of per-row saves, and the delete block and
 * handler limited to full Admins.
 */
import { describe, expect, it } from 'vitest';

const SRC = Object.fromEntries(
  Object.entries(
    import.meta.glob(['/src/pages/admin/drivers/[[]id[]].astro', '/src/scripts/adminDriverEdit.ts'], {
      query: '?raw',
      import: 'default',
      eager: true,
    }) as Record<string, string>,
  ).map(([path, text]) => [path, text.replace(/\r\n/g, '\n')]),
);
const PAGE = SRC['/src/pages/admin/drivers/[id].astro'];
const SCRIPT = SRC['/src/scripts/adminDriverEdit.ts'];

describe('admin driver editor', () => {
  it('loads both files', () => {
    expect(PAGE).toBeTruthy();
    expect(SCRIPT).toBeTruthy();
  });

  it('no longer shows the Career stats block (BR4.1)', () => {
    expect(PAGE).not.toContain('Career stats');
    expect(PAGE).not.toContain('d.appearances');
    expect(PAGE).not.toContain('d.penalty_points_max');
  });

  it('uses the new checkbox labels, with the AI Driver help on its own line (BR4.2)', () => {
    for (const label of ['>AI Driver<', '>Hall of Fame<', '>On Probation<', 'Probation Started'])
      expect(PAGE).toContain(label);
    expect(PAGE).not.toContain('Hall of Fame member');
    expect(PAGE).not.toContain('AI driver (hidden');
    expect(PAGE).toContain(
      'Hidden from the roster, standings and stats; shown only in the exhibition results they connect to.',
    );
    // The checkbox comes before the date in the pair (FR6).
    expect(PAGE.indexOf('name="on_probation"')).toBeLessThan(PAGE.indexOf('name="probation_started_at"'));
  });

  it('checks the probation pair on the server before saving (BR4.3)', () => {
    expect(PAGE).toContain('validateProbationPair(!!data.on_probation, data.probation_started_at ?? null)');
  });

  it('has one Save per season section and no per-row saves (BR3.1)', () => {
    expect(PAGE.match(/>Save classes</g)).toHaveLength(1);
    expect(PAGE.match(/>Save numbers</g)).toHaveLength(1);
    expect(PAGE).toContain('value="save-classes"');
    expect(PAGE).toContain('value="save-numbers"');
    for (const old of [
      'set-season-class',
      'clear-season-class',
      'set-season-number',
      'clear-season-number',
    ]) {
      expect(PAGE).not.toContain(old);
    }
    expect(PAGE).not.toContain('Reset to primary');
    expect(PAGE).toContain('data-season-reset');
  });

  it('lists only the seasons the driver took part in, plus the current one (BR1.2)', () => {
    expect(PAGE).toContain('listed = await loadListedSeasons(supabaseEnv, id, seasons);');
    expect(PAGE.match(/listed\.seasons\.map\(/g)).toHaveLength(2);
    expect(PAGE).not.toContain('seasons\n            .slice()');
  });

  it('renders the delete block only for full Admins (BR5.1)', () => {
    expect(PAGE).toContain('const fullAdmin = isFullAdmin(admin.profile);');
    const block = PAGE.indexOf('<input type="hidden" name="intent" value="delete" />');
    expect(PAGE.lastIndexOf('{!isNew && fullAdmin && (', block)).toBeGreaterThan(-1);
    expect(PAGE.slice(PAGE.lastIndexOf('{!isNew', block), block)).toContain('fullAdmin');
  });

  it('refuses a delete from anyone but a full Admin before calling the database (BR5.2)', () => {
    const handler = PAGE.slice(
      PAGE.indexOf("if (intent === 'delete'"),
      PAGE.indexOf('deleteDriver(supabaseEnv'),
    );
    expect(handler).toContain('if (!fullAdmin) {');
    expect(handler).toContain("error = 'Only an Admin can delete drivers.';");
  });

  it('loads its page script from the page only (team rule)', () => {
    expect(PAGE).toContain("import '../../../scripts/adminDriverEdit';");
    expect(SCRIPT).toContain("document.addEventListener('astro:page-load', initAdminDriverEdit);");
  });
});
