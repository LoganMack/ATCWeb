/**
 * The lap-chart parser (BR1.2, BR2.3): reading iRacing's lap-chart export, regrouping its position rows by
 * driver, the compact record, pit-in counting, flag masking and the matching summary. Fixtures are trimmed
 * from two real exports, with names and identifying data removed and ids renumbered.
 */
import { describe, expect, it } from 'vitest';
import raceA from '../fixtures/lapCharts/race-90666256-trimmed.json';
import race2 from '../fixtures/lapCharts/race2-90499299-trimmed.json';
import {
  LapChartParseError,
  countPitStops,
  parseLapChart,
  parseLapChartText,
  pitInLaps,
} from '../../src/lib/lapCharts/parse';
import { KNOWN_LAP_FLAGS } from '../../src/lib/lapCharts/types';
import { validateLapChartSave } from '../../src/lib/lapCharts/validate';

const lap = (cust_id: number, lap_number: number, session_time: number, lap_time: number, flags = 0, lap_position = 1) => ({
  cust_id,
  lap_number,
  session_time,
  lap_time,
  flags,
  lap_position,
  car_number: String(cust_id % 100),
});

describe('rejecting files that are not lap charts', () => {
  it('refuses text that is not JSON, and objects without an id, lapData or any lap_N', () => {
    expect(() => parseLapChartText('not json')).toThrow(LapChartParseError);
    expect(() => parseLapChart({ lapData: [{ lap_0: lap(1, 0, 0, -1) }] })).toThrow('Not an iRacing lap-chart file');
    expect(() => parseLapChart({ subsession_id: 5 })).toThrow(LapChartParseError);
    expect(() => parseLapChart({ subsession_id: 5, lapData: [] })).toThrow(LapChartParseError);
    expect(() => parseLapChart({ subsession_id: 5, lapData: [{ finishing_position: { cust_id: 1 } }] })).toThrow(
      LapChartParseError,
    );
    expect(() => parseLapChart([1, 2, 3])).toThrow(LapChartParseError);
  });
});

describe('the compact record from a real export', () => {
  const parsed = parseLapChart(raceA);

  it('regroups the position rows into one record per driver, in grid order', () => {
    expect(parsed.subsessionId).toBe(90666256);
    expect(parsed.drivers.map((d) => d.cust_id)).toEqual([900001, 900002, 900003, 900004, 900005, 900006]);
    expect(parsed.lapCount).toBe(8);
    for (const d of parsed.drivers) {
      expect(d.lap_times).toHaveLength(8);
      expect(d.flags).toHaveLength(8);
      expect(d.crossings).toHaveLength(9);
    }
    // Driver 900002 led lap 2 (row 0) but sat second on lap 1 (row 1): both laps land in their own record.
    const second = parsed.drivers[1];
    expect(second.lap_times.slice(0, 3)).toEqual([991393, 914593, 912519]);
    expect(second.crossings.slice(0, 3)).toEqual([1371343, 2362736, 3277329]);
    expect(second.car_number).toBe('11');
  });

  it('passes the server checks unchanged', () => {
    const result = validateLapChartSave(
      {
        subsession_id: parsed.subsessionId,
        session: 'race',
        race_number: 1,
        record: parsed.drivers,
        summaries: parsed.summaries,
      },
      JSON.stringify(parsed.drivers).length,
    );
    expect(result.ok).toBe(true);
  });

  it('takes the finish from finishing_position (1-based) and the best lap from the file, not lap_position', () => {
    const byId = new Map(parsed.match.map((m) => [m.cust_id, m]));
    expect(byId.get(900005)).toEqual({ cust_id: 900005, finish: 2, laps: 8, best: 904487 });
    expect(byId.get(900002)?.finish).toBe(6);
    // The file's best (from the full race) wins over the fastest of the 8 laps kept here.
    const fastestKept = Math.min(...parsed.drivers[0].lap_times.filter((t) => t > 0));
    expect(fastestKept).toBe(904638);
    expect(byId.get(900001)?.best).toBe(904187);
  });

  it('keeps a file of a single race of a two-race round as its own subsession', () => {
    const r2 = parseLapChart(race2);
    expect(r2.subsessionId).toBe(90499299);
    expect(r2.match.filter((m) => m.finish !== null).sort((a, b) => a.finish! - b.finish!).map((m) => m.cust_id)).toEqual([
      910001, 910002, 910003, 910004, 910005, 910006,
    ]);
  });
});

describe('laps and flags', () => {
  it('orders laps by session time, whatever lap_position says', () => {
    // lap_position claims the slower car led; the crossing times say otherwise.
    const parsed = parseLapChart({
      subsession_id: 7,
      lapData: [
        { lap_0: lap(11, 0, 100, -1, 0, 1), lap_1: lap(22, 1, 900_100, 900_000, 0, 1) },
        { lap_0: lap(22, 0, 105, -1, 0, 2), lap_1: lap(11, 1, 900_200, 900_100, 0, 2) },
      ],
    });
    const byId = new Map(parsed.drivers.map((d) => [d.cust_id, d]));
    expect(byId.get(22)!.crossings).toEqual([105, 900_100]);
    expect(byId.get(11)!.crossings).toEqual([100, 900_200]);
  });

  it('masks flags to the known bits and counts pit-in laps', () => {
    const parsed = parseLapChart({
      subsession_id: 8,
      lapData: [
        {
          lap_0: lap(5, 0, 0, -1),
          lap_1: lap(5, 1, 1_000_000, 1_000_000, 8192 | 4),
          lap_2: lap(5, 2, 2_000_000, 1_000_000, 2),
          lap_3: lap(5, 3, 3_000_000, 1_000_000, 2 | 16384),
          lap_4: lap(5, 4, 4_000_000, 1_000_000, 0),
          lap_5: lap(5, 5, 5_000_000, 1_000_000, 2 | 64),
        },
      ],
    });
    const d = parsed.drivers[0];
    expect(d.flags).toEqual([4, 2, 2, 0, 66]);
    expect(d.flags.every((f) => (f & ~KNOWN_LAP_FLAGS) === 0)).toBe(true);
    expect(parsed.summaries[0]).toEqual({ cust_id: 5, pit_stops: 2, laps: 5 });
    expect(pitInLaps(d.flags)).toEqual([2, 5]);
  });

  it('counts a first lap that starts in the pits', () => {
    expect(countPitStops([2, 0, 0])).toBe(1);
    expect(countPitStops([2, 2, 0, 2])).toBe(2);
    expect(countPitStops([])).toBe(0);
  });

  it('keeps lap 0 and stops at the first missing lap; a driver without lap 0 starts from their first lap', () => {
    const parsed = parseLapChart({
      subsession_id: 9,
      lapData: [
        { lap_0: lap(1, 0, 50, -1), lap_1: lap(1, 1, 900_050, 900_000), lap_3: lap(1, 3, 2_700_050, 900_000) },
        { lap_1: lap(2, 1, 950_000, 900_000), lap_2: lap(2, 2, 1_850_000, 900_000) },
      ],
    });
    const byId = new Map(parsed.drivers.map((d) => [d.cust_id, d]));
    expect(byId.get(1)!.crossings).toEqual([50, 900_050]);
    expect(byId.get(1)!.lap_times).toEqual([900_000]);
    expect(byId.get(2)!.crossings).toEqual([50_000, 950_000, 1_850_000]);
    // A driver with no lap 0 row sorts after the grid.
    expect(parsed.drivers.map((d) => d.cust_id)).toEqual([1, 2]);
    // No finishing_position rows: the fastest kept lap stands in for the best.
    expect(parsed.match.find((m) => m.cust_id === 2)).toEqual({ cust_id: 2, finish: null, laps: 2, best: 900_000 });
  });

  it('stores out-of-range lap times as no time', () => {
    const parsed = parseLapChart({
      subsession_id: 10,
      lapData: [{ lap_0: lap(3, 0, 0, -1), lap_1: lap(3, 1, 5, 5), lap_2: lap(3, 2, 900_005, 900_000) }],
    });
    expect(parsed.drivers[0].lap_times).toEqual([-1, 900_000]);
  });
});
