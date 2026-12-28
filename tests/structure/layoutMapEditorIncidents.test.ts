/**
 * The layout map editor's Incidents card (FR1.1-FR1.4, FR2.5, FR2.7): it sits in the map column under the map,
 * with no inner height limit, and each row's label carries the penalty's turn.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Line endings normalised, so a Windows checkout reads the same as CI.
const PAGE = readFileSync(
  new URL('../../src/pages/admin/circuits/[id]/map/[layoutId].astro', import.meta.url),
  'utf8',
).replace(/\r\n/g, '\n');

const MARKUP = PAGE.slice(PAGE.indexOf('\n---', 4));
const MAP_COLUMN_START = MARKUP.indexOf('data-editor-plate');
const RIGHT_COLUMN_START = MARKUP.indexOf('<div class="flex flex-col gap-4">');
const CARD_START = MARKUP.indexOf('data-incidents-card');
const CARD = MARKUP.slice(CARD_START, MARKUP.indexOf('</section>', CARD_START));

describe('layout map editor Incidents card', () => {
  it('sits in the map column, after the map and its help line', () => {
    expect(MAP_COLUMN_START).toBeGreaterThan(-1);
    expect(RIGHT_COLUMN_START).toBeGreaterThan(-1);
    expect(CARD_START).toBeGreaterThan(MARKUP.indexOf('Drag a pin to adjust it.'));
    expect(CARD_START).toBeGreaterThan(MAP_COLUMN_START);
    expect(CARD_START).toBeLessThan(RIGHT_COLUMN_START);
    expect(CARD).toContain('<h2 class="font-display text-lg">Incidents</h2>');
  });

  it('leaves the right-hand column with Map image, Pit lane, Corners and Save', () => {
    const right = MARKUP.slice(RIGHT_COLUMN_START);
    expect(right).not.toContain('data-incident-row');
    expect(right).toContain('>Map image</h2>');
    expect(right).toContain('>Pit lane</h2>');
    expect(right).toContain('>Corners</h2>');
    expect(right).toContain('type="submit"');
  });

  it('numbers reports with the database order, one read per round, not a second rule', () => {
    expect(PAGE).toContain("import { getIncidentReportOrder } from '../../../../../lib/incidentOrder';");
    expect(PAGE).toContain('turnRounds.map((id) => getIncidentReportOrder(supabaseEnv, accessToken, id))');
  });

  it('has no inner height limit or scroll area on the list', () => {
    expect(CARD).toContain('data-incident-row');
    expect(CARD).not.toMatch(/max-h-/);
    expect(CARD).not.toMatch(/overflow-y-/);
  });

  it('puts the turn in the row label, which the pin tooltip and placing banner reuse', () => {
    expect(PAGE).toContain("import { roundsNeedingTurns, turnsForPenalties } from '../../../../../lib/incidentReportNumbers';");
    expect(PAGE).toMatch(/const turnByPenaltyId = turnsForPenalties\(\s*incidents,\s*turnRows,/);
    expect(PAGE).toMatch(/function incidentLabel[\s\S]*?turnByPenaltyId\.get\(row\.id\)[\s\S]*?Lap \$\{row\.lap\} · `[\s\S]*?\$\{turn \? `\$\{turn\} · ` : ''\}\$\{formatDateShort/);
    expect(CARD).toContain('data-incident-label={incidentLabel(row)}');
  });
});
