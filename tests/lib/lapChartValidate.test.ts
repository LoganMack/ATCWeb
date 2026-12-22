/**
 * The save checks (BR1.3) in their fixed order: body size, session and race number, drivers, laps, values.
 * The same checks run again in public.save_session_lap_chart (supabase/checks/lap-charts-fixtures.sql L05).
 */
import { describe, expect, it } from 'vitest';
import { validateLapChartSave } from '../../src/lib/lapCharts/validate';

const driver = (cust_id: number, laps = 3) => ({
  cust_id,
  car_number: '7',
  lap_times: Array(laps).fill(900_000),
  flags: Array(laps).fill(0),
  crossings: Array.from({ length: laps + 1 }, (_, k) => 1_000 + k * 900_000),
});

const valid = () => ({
  subsession_id: 501,
  session: 'race',
  race_number: 1,
  source_subsession_id: 501,
  record: [driver(1), driver(2)],
  summaries: [
    { cust_id: 1, pit_stops: 0, laps: 3 },
    { cust_id: 2, pit_stops: 1, laps: 3 },
  ],
});

const errorOf = (body: unknown, bytes = 1000) => {
  const result = validateLapChartSave(body, bytes);
  return result.ok ? null : result.error;
};

describe('validateLapChartSave', () => {
  it('accepts a valid record and keeps only the known fields', () => {
    const body = valid();
    (body.record[0] as Record<string, unknown>).name = 'Somebody';
    const result = validateLapChartSave(body, 1000);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.record[0]).not.toHaveProperty('name');
      expect(result.value).toMatchObject({ subsession_id: 501, session: 'race', race_number: 1 });
    }
  });

  it('(1) refuses a body over 2 MB before anything else', () => {
    expect(errorOf({ ...valid(), session: 'nope' }, 2 * 1024 * 1024 + 1)).toBe('The file is too large to save (max 2 MB)');
  });

  it('(2) refuses an unknown session, then a race number that does not fit', () => {
    expect(errorOf({ ...valid(), session: 'heat', race_number: 0, record: [] })).toBe('Unknown session');
    expect(errorOf({ ...valid(), race_number: 0 })).toBe('The race number does not fit the session');
    expect(errorOf({ ...valid(), session: 'qualifying', race_number: 1 })).toBe('The race number does not fit the session');
  });

  it('(3) refuses no drivers, 81 drivers, a bad id and a repeated id, in that order', () => {
    expect(errorOf({ ...valid(), record: [] })).toBe('No drivers');
    const many = Array.from({ length: 81 }, (_, i) => driver(i + 1, 1));
    expect(errorOf({ ...valid(), record: many })).toBe('Too many drivers (81, max 80)');
    expect(errorOf({ ...valid(), record: [driver(-1)] })).toBe('Every driver needs a positive whole cust_id');
    expect(errorOf({ ...valid(), record: [driver(1.5)] })).toBe('Every driver needs a positive whole cust_id');
    expect(errorOf({ ...valid(), record: [driver(1), driver(1)] })).toBe('A driver appears more than once');
  });

  it('(4) refuses 301 laps and arrays that do not line up', () => {
    expect(errorOf({ ...valid(), record: [driver(1, 301)] })).toBe('Too many laps (301, max 300)');
    const short = { ...driver(1), flags: [0, 0] };
    expect(errorOf({ ...valid(), record: [short] })).toBe('Lap times, flags and crossings do not line up');
    const noCrossings = { ...driver(1), crossings: [0, 1, 2] };
    expect(errorOf({ ...valid(), record: [noCrossings] })).toBe('Lap times, flags and crossings do not line up');
  });

  it('(4) refuses lap times out of range and non-whole values', () => {
    expect(errorOf({ ...valid(), record: [{ ...driver(1), lap_times: [900_000, 5, 900_000] }] })).toBe(
      'A lap time is out of range',
    );
    expect(errorOf({ ...valid(), record: [{ ...driver(1), lap_times: [900_000, 36_000_001, 900_000] }] })).toBe(
      'A lap time is out of range',
    );
    expect(errorOf({ ...valid(), record: [{ ...driver(1), lap_times: [-1, 900_000.5, 900_000] }] })).toBe(
      'A lap time is out of range',
    );
    expect(errorOf({ ...valid(), record: [{ ...driver(1), flags: [0, 'x', 0] }] })).toBe('A lap flag is not a whole number');
  });

  it('(4) refuses crossings that go backwards', () => {
    expect(errorOf({ ...valid(), record: [{ ...driver(1), crossings: [10, 900_010, 5, 1_800_010] }] })).toBe(
      'Crossing times go backwards',
    );
  });

  it('refuses numbers that are not JSON integers, as the SQL check does, and sends 1.0 on as 1', () => {
    expect(errorOf({ ...valid(), record: [{ ...driver(1), cust_id: '1' }] })).toBe(
      'Every driver needs a positive whole cust_id',
    );
    expect(errorOf({ ...valid(), record: [{ ...driver(1), lap_times: ['900000', 900_000, 900_000] }] })).toBe(
      'A lap time is out of range',
    );
    expect(errorOf({ ...valid(), record: [{ ...driver(1), flags: [0.5, 0, 0] }] })).toBe('A lap flag is not a whole number');
    expect(errorOf({ ...valid(), record: [{ ...driver(1), crossings: ['0', 1, 2, 3] }] })).toBe(
      'A crossing time is not a whole number',
    );
    expect(errorOf({ ...valid(), summaries: [{ cust_id: '1', pit_stops: 0, laps: 3 }, valid().summaries[1]] })).toBe(
      'A driver summary does not match the drivers',
    );
    // A body written with 1.0 parses to the integer 1, and what goes on to the database is plain 1.
    const text = JSON.stringify(valid()).replace('"cust_id":1,', '"cust_id":1.0,');
    expect(text).toContain('"cust_id":1.0,');
    const result = validateLapChartSave(JSON.parse(text), text.length);
    expect(result.ok).toBe(true);
    if (result.ok) expect(JSON.stringify(result.value.record[0])).toContain('"cust_id":1,');
  });

  it('refuses summaries that do not match the drivers', () => {
    expect(errorOf({ ...valid(), summaries: [{ cust_id: 1, pit_stops: 0, laps: 3 }] })).toBe(
      'One summary per driver is needed',
    );
    expect(
      errorOf({
        ...valid(),
        summaries: [
          { cust_id: 1, pit_stops: 0, laps: 3 },
          { cust_id: 9, pit_stops: 0, laps: 3 },
        ],
      }),
    ).toBe('A driver summary does not match the drivers');
  });
});
