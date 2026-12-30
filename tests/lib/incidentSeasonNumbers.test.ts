/**
 * Season car numbers on incident lines (pace-numbers-awards FR3, BR3.1-BR3.3): each row's drivers show the
 * number they used in that incident's season, the By Driver career line keeps the current number, and a
 * failed number read falls back to current numbers.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildIncidentRows,
  loadIncidentSeasonNumbering,
  rollUpByDriver,
  type IncidentSeasonNumbering,
} from '../../src/lib/incidents';
import type { Penalty } from '../../src/lib/db/penalties';
import type { DriverBasic, RoundSummary } from '../../src/lib/results/rows';
import { participationKey } from '../../src/lib/admin/driverSeasonEdit';
import { carNumberLabel } from '../../src/lib/carNumber';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const driver = (id: string, car_number: number | null): DriverBasic => ({
  id,
  name: `Driver ${id}`,
  car_number,
  photo_url: null,
  iracing_cust_id: null,
  is_rookie: false,
  nationality_1: null,
  nationality_2: null,
  is_ai: false,
});

const smith = driver('smith', 7);
const jones = driver('jones', 21);
const brown = driver('brown', null);
const drivers = [smith, jones, brown];

const round = (subsession_id: number, season_id: string, start_time: string): RoundSummary => ({
  subsession_id,
  season_id,
  start_time,
  track_name: 'Lime Rock',
  season_label: season_id ? `ATC${season_id.slice(1)}` : null,
  round_number: 1,
  format: 'sprint',
  strength_of_field: null,
  num_drivers: null,
});

// Round 300 belongs to no season (an orphan round), which must keep current numbers.
const rounds = [
  round(100, 's3', '2020-01-01T18:00:00Z'),
  round(200, 's10', '2025-01-01T18:00:00Z'),
  round(300, '', '2025-06-01T18:00:00Z'),
];

function penalty(id: string, subsession_id: number, driver_id: string | null, involved: string[]): Penalty {
  return {
    id,
    subsession_id,
    race_number: 1,
    session_type: 'race',
    driver_id,
    incident_number: null,
    lap: 1,
    description: null,
    time_penalty_seconds: null,
    points_penalty: 0,
    penalty_points: 1,
    is_warning: false,
    created_at: '2025-01-01T20:00:00Z',
    offense_ids: [],
    involved_driver_ids: involved,
    is_appealed: false,
    appeal_result: null,
    appeal_time_penalty_seconds: null,
    appeal_points_penalty: 0,
    appeal_penalty_points: 0,
  } as Penalty;
}

// Smith ran #14 in Season 3 and Jones #44 in Season 3; nothing is saved for Season 10.
const numbering: IncidentSeasonNumbering = {
  seasons: [
    { id: 's3', number: 3 },
    { id: 's10', number: 10 },
  ],
  book: new Map([
    [participationKey('smith', 's3'), { car_number: 14 }],
    [participationKey('jones', 's3'), { car_number: 44 }],
  ]),
};

const build = (penalties: Penalty[], n: IncidentSeasonNumbering = numbering) =>
  buildIncidentRows(penalties, rounds, drivers, [], new Set(), n);

describe('incident rows with season numbers (BR3.1)', () => {
  it("shows the at-fault driver's number from the incident's season", () => {
    const [row] = build([penalty('p1', 100, 'smith', [])]);
    expect(row.seasonId).toBe('s3');
    expect(row.seasonNumber).toBe(3);
    expect(row.driver?.car_number).toBe(14);
    // The shared driver record is never changed.
    expect(smith.car_number).toBe(7);
  });

  it('gives every involved driver their own season number', () => {
    const [row] = build([penalty('p1', 100, null, ['smith', 'jones', 'brown'])]);
    expect(row.involvedDrivers.map((d) => d.car_number)).toEqual([14, 44, null]);
  });

  it("shows the season number's own form, as typed (driver-profile-redesign BR3.1)", () => {
    const book = new Map([[participationKey('smith', 's3'), { car_number: 1, car_number_text: '01' }]]);
    const [row] = build([penalty('p1', 100, 'smith', ['smith'])], { ...numbering, book });
    expect(carNumberLabel(row.driver)).toBe('#01');
    expect(row.involvedDrivers.map(carNumberLabel)).toEqual(['#01']);
  });

  it('falls back to the current number when no number was saved for that season', () => {
    const [row] = build([penalty('p1', 200, 'smith', ['jones'])]);
    expect(row.seasonNumber).toBe(10);
    expect(row.driver?.car_number).toBe(7);
    expect(row.involvedDrivers[0].car_number).toBe(21);
  });

  it('keeps current numbers on a round with no season', () => {
    const [row] = build([penalty('p1', 300, 'smith', ['jones'])]);
    expect(row.seasonId).toBeNull();
    expect(row.seasonNumber).toBeNull();
    expect(row.driver?.car_number).toBe(7);
    expect(row.involvedDrivers[0].car_number).toBe(21);
  });

  it('keeps the current number on the By Driver career line (BR3.2)', () => {
    const rows = build([penalty('p1', 100, 'smith', ['jones']), penalty('p2', 200, 'jones', [])]);
    const byDriver = rollUpByDriver(rows, new Map(), drivers);
    const smithLine = byDriver.find((a) => a.driver.id === 'smith')!;
    const jonesLine = byDriver.find((a) => a.driver.id === 'jones')!;
    expect(smithLine.driver.car_number).toBe(7);
    expect(jonesLine.driver.car_number).toBe(21);
    expect(jonesLine.incidentsInvolvedIn).toBe(2);
    // The incident lines under it still show the season number.
    expect(smithLine.incidents[0].driver?.car_number).toBe(14);
  });
});

describe('loadIncidentSeasonNumbering (BR3.3)', () => {
  const env = { url: 'https://project.example.test', anonKey: 'anon-key' };

  it('falls back to current numbers, and logs, when the number book read fails', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) =>
        String(url).includes('driver_season_car_numbers')
          ? new Response('boom', { status: 500 })
          : new Response(JSON.stringify([{ id: 's3', number: 3 }]), { status: 200 }),
      ),
    );
    const loaded = await loadIncidentSeasonNumbering(env);
    expect(loaded.book.size).toBe(0);
    expect(loaded.seasons).toEqual([{ id: 's3', number: 3 }]);
    expect(log).toHaveBeenCalled();

    const [row] = build([penalty('p1', 100, 'smith', ['jones'])], loaded);
    expect(row.driver?.car_number).toBe(7);
    expect(row.involvedDrivers[0].car_number).toBe(21);
    expect(row.seasonNumber).toBe(3);
  });
});
