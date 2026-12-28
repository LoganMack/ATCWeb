/** Pit stops from lap flags, and their ranking by in lap plus out lap (FR2.2 to FR2.6). */
import { describe, expect, it } from 'vitest';
import { findPitStops, rankPitStops } from '../../src/lib/lapCharts/pitStops';
import { LAP_FLAG, type DriverLaps } from '../../src/lib/lapCharts/types';

const PIT = LAP_FLAG.pitted;

/** A driver from [seconds, flags] per lap; null is a lap without a time. */
function driver(cust_id: number, laps: [number | null, number][]): DriverLaps {
  return {
    cust_id,
    car_number: String(cust_id),
    lap_times: laps.map(([s]) => (s === null ? -1 : Math.round(s * 10000))),
    flags: laps.map(([, f]) => f),
    crossings: [0, ...laps.map((_, i) => i + 1)],
  } as DriverLaps;
}
const finish = (id: number) => id;
const pairs = (flags: number[]) => findPitStops(flags).map((s) => [s.inLap, s.outLap]);

describe('findPitStops', () => {
  it('reads two pitted laps in a row as an in lap and its out lap', () => {
    expect(pairs([0, 0, PIT, PIT, 0])).toEqual([[3, 4]]);
    expect(pairs([PIT, PIT, 0, PIT, PIT])).toEqual([
      [1, 2],
      [4, 5],
    ]);
  });

  it('reads three in a row as two stops sharing the middle lap', () => {
    expect(pairs([0, PIT, PIT, PIT, 0])).toEqual([
      [2, 3],
      [3, 4],
    ]);
  });

  it('pairs off longer runs, an odd last lap with the lap before it', () => {
    expect(pairs([PIT, PIT, PIT, PIT])).toEqual([
      [1, 2],
      [3, 4],
    ]);
    expect(pairs([PIT, PIT, PIT, PIT, PIT])).toEqual([
      [1, 2],
      [3, 4],
      [4, 5],
    ]);
  });

  it('finds no stop in a single pitted lap, including the last lap, or in no laps', () => {
    expect(pairs([0, PIT, 0, PIT])).toEqual([]);
    expect(pairs([])).toEqual([]);
  });

  it('looks only at the pitted flag', () => {
    expect(pairs([PIT | LAP_FLAG.offTrack, PIT | LAP_FLAG.carContact, LAP_FLAG.tow])).toEqual([[1, 2]]);
  });
});

describe('rankPitStops', () => {
  it('ranks fastest first, with a row for each of a driver’s stops', () => {
    const rows = rankPitStops(
      [
        driver(1, [
          [90, 0],
          [100, PIT],
          [130, PIT],
          [90, 0],
          [95, PIT],
          [125, PIT],
        ]),
        driver(2, [
          [90, 0],
          [98, PIT],
          [128, PIT],
        ]),
      ],
      finish,
    );
    expect(rows.map((r) => [r.rank, r.cust_id, r.lap, r.totalMs])).toEqual([
      [1, 1, 5, 220000],
      [2, 2, 2, 226000],
      [3, 1, 2, 230000],
    ]);
    expect(rows[0]).toMatchObject({ inTime: 950000, outTime: 1250000 });
  });

  it('leaves out a stop when either lap has no time or is invalid', () => {
    const rows = rankPitStops(
      [
        driver(1, [
          [null, PIT],
          [120, PIT],
        ]),
        driver(2, [
          [100, PIT],
          [null, PIT],
        ]),
        driver(3, [
          [100, PIT | LAP_FLAG.invalid],
          [120, PIT],
        ]),
        driver(4, [
          [100, PIT],
          [120, PIT | LAP_FLAG.invalid],
        ]),
        driver(5, [
          [100, PIT],
          [120, PIT],
        ]),
      ],
      finish,
    );
    expect(rows.map((r) => r.cust_id)).toEqual([5]);
  });

  it('keeps the valid half of a three-lap run', () => {
    const rows = rankPitStops(
      [
        driver(1, [
          [null, PIT],
          [120, PIT],
          [130, PIT],
        ]),
      ],
      finish,
    );
    expect(rows.map((r) => [r.lap, r.totalMs])).toEqual([[2, 250000]]);
  });

  it('shares a rank on a tie, skips the next, and lists ties by finishing place then lap', () => {
    const stop: [number, number][] = [
      [100, PIT],
      [120, PIT],
    ];
    const rows = rankPitStops(
      [
        driver(9, [
          [101, PIT],
          [121, PIT],
        ]),
        driver(4, stop),
        driver(3, [...stop, [90, 0], ...stop]),
        driver(1, [
          [99, PIT],
          [119, PIT],
        ]),
      ],
      finish,
    );
    expect(rows.map((r) => [r.rank, r.cust_id, r.lap])).toEqual([
      [1, 1, 1],
      [2, 3, 1],
      [2, 3, 4],
      [2, 4, 1],
      [5, 9, 1],
    ]);
  });

  it('adds the stored times before rounding to milliseconds, and ties on the rounded total', () => {
    const a = driver(1, [
      [0, 0],
      [0, 0],
    ]);
    a.lap_times = [1000004, 1200004];
    a.flags = [PIT, PIT];
    const b = { ...a, cust_id: 2, lap_times: [1000010, 1200000] };
    // 2,200,008 rounds to 220,001 ms; rounding each lap first would give 220,000.
    const rows = rankPitStops([a, b], finish);
    expect(rows.map((r) => [r.rank, r.totalMs])).toEqual([
      [1, 220001],
      [1, 220001],
    ]);
  });

  it('lists a driver with no known finishing place after the others on a tie', () => {
    const stop: [number, number][] = [
      [100, PIT],
      [120, PIT],
    ];
    const rows = rankPitStops([driver(1, stop), driver(2, stop)], (id) => (id === 1 ? Infinity : 7));
    expect(rows.map((r) => r.cust_id)).toEqual([2, 1]);
  });
});
