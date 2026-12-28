/**
 * Reads an iRacing lap-chart export (BR1.2) and builds the compact record, the per-driver summaries
 * (BR2.3) and the matching summary (BR1.4). Pure, so the browser and the tests share it.
 *
 * The export is laid out as a lap chart, not per driver: lapData[i].lap_k is whoever held position i+1 at
 * the end of lap k, so one row holds laps of many drivers. Every lap entry is therefore regrouped by its own
 * cust_id and lap_number. lapData[i].finishing_position, where present, is that driver's result row.
 */
import {
  KNOWN_LAP_FLAGS,
  LAP_CHART_LIMITS,
  LAP_FLAG,
  type DriverLapSummary,
  type DriverLaps,
  type MatchDriver,
  type ParsedLapChart,
} from './types';

export class LapChartParseError extends Error {
  constructor(message = 'Not an iRacing lap-chart file') {
    super(message);
    this.name = 'LapChartParseError';
  }
}

type Json = Record<string, unknown>;

interface LapEntry {
  lap: number;
  lapTime: number;
  sessionTime: number;
  flags: number;
  carNumber: string | null;
  /** lapData row index, for lap 0's file order. */
  row: number;
}

interface FinishRow {
  finish: number | null;
  start: number | null;
  laps: number | null;
  best: number | null;
}

const isObject = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const wholeNumber = (value: unknown): number | null =>
  typeof value === 'number' && Number.isInteger(value) ? value : null;

const LAP_KEY = /^lap_(\d+)$/;

/** Parses the text of a file; throws LapChartParseError for anything that is not a lap-chart export. */
export function parseLapChartText(text: string): ParsedLapChart {
  if (text.length > LAP_CHART_LIMITS.fileBytes) throw new LapChartParseError('File is over 10 MB');
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new LapChartParseError();
  }
  return parseLapChart(data);
}

/** Builds the compact record from a parsed export. */
export function parseLapChart(data: unknown): ParsedLapChart {
  if (!isObject(data)) throw new LapChartParseError();
  const subsessionId = wholeNumber(data.subsession_id);
  if (subsessionId === null || subsessionId === 0) throw new LapChartParseError();
  if (!Array.isArray(data.lapData) || data.lapData.length === 0) throw new LapChartParseError();

  const lapsByDriver = new Map<number, Map<number, LapEntry>>();
  const finishes = new Map<number, FinishRow>();
  let sawLapKey = false;

  data.lapData.forEach((row: unknown, rowIndex: number) => {
    if (!isObject(row)) return;
    for (const [key, value] of Object.entries(row)) {
      const lapKey = LAP_KEY.exec(key);
      if (!lapKey) continue;
      sawLapKey = true;
      if (!isObject(value)) continue;
      const custId = wholeNumber(value.cust_id);
      const lap = wholeNumber(value.lap_number) ?? Number(lapKey[1]);
      if (custId === null || custId <= 0 || lap < 0) continue;
      const entries = lapsByDriver.get(custId) ?? new Map<number, LapEntry>();
      if (!entries.has(lap)) {
        entries.set(lap, {
          lap,
          lapTime: wholeNumber(value.lap_time) ?? -1,
          sessionTime: wholeNumber(value.session_time) ?? -1,
          flags: wholeNumber(value.flags) ?? 0,
          carNumber: typeof value.car_number === 'string' ? value.car_number : null,
          row: rowIndex,
        });
      }
      lapsByDriver.set(custId, entries);
    }
    const fp = row.finishing_position;
    if (isObject(fp)) {
      const custId = wholeNumber(fp.cust_id);
      if (custId !== null && custId > 0 && !finishes.has(custId)) {
        const finish = wholeNumber(fp.finish_position);
        const start = wholeNumber(fp.starting_position);
        const best = wholeNumber(fp.best_lap_time);
        finishes.set(custId, {
          // iRacing's positions are 0-based; the stored results are 1-based.
          finish: finish !== null && finish >= 0 ? finish + 1 : null,
          start: start !== null && start >= 0 ? start + 1 : null,
          laps: wholeNumber(fp.laps_complete),
          best: best !== null && best > 0 ? best : null,
        });
      }
    }
  });

  if (!sawLapKey || lapsByDriver.size === 0) throw new LapChartParseError();

  const built: { laps: DriverLaps; order: number }[] = [];
  for (const [custId, entries] of lapsByDriver) {
    const record = buildDriver(custId, entries);
    if (record) built.push(record);
  }
  if (built.length === 0) throw new LapChartParseError();
  // File order: the lap 0 rows are the grid order.
  built.sort((a, b) => a.order - b.order || a.laps.cust_id - b.laps.cust_id);
  const drivers = built.map((b) => b.laps);

  const summaries: DriverLapSummary[] = drivers.map((d) => ({
    cust_id: d.cust_id,
    pit_stops: countPitStops(d.flags),
    laps: d.lap_times.length,
  }));

  const match: MatchDriver[] = drivers.map((d) => {
    const fp = finishes.get(d.cust_id);
    const fastest = fastestLap(d.lap_times);
    return {
      cust_id: d.cust_id,
      finish: fp?.finish ?? null,
      laps: fp?.laps ?? d.lap_times.length,
      best: fp ? fp.best : fastest,
    };
  });

  const lapCount = drivers.reduce((max, d) => Math.max(max, d.lap_times.length), 0);
  return { subsessionId, lapCount, drivers, summaries, match };
}

/**
 * One driver's laps from lap 0 up to the first missing lap. A driver with no lap 0 entry starts from their
 * first lap's crossing minus its lap time when both are known, otherwise from their first entry.
 */
function buildDriver(custId: number, entries: Map<number, LapEntry>): { laps: DriverLaps; order: number } | null {
  const first = entries.get(0) ?? null;
  let startCrossing: number;
  let order: number;
  let next: number;
  let carNumber: string | null;
  if (first) {
    startCrossing = first.sessionTime;
    order = first.row;
    next = 1;
    carNumber = first.carNumber;
  } else {
    const lap1 = entries.get(1);
    if (!lap1) return null;
    startCrossing = lap1.lapTime > 0 && lap1.sessionTime >= lap1.lapTime ? lap1.sessionTime - lap1.lapTime : lap1.sessionTime;
    order = Number.MAX_SAFE_INTEGER;
    next = 1;
    carNumber = lap1.carNumber;
  }
  const lapTimes: number[] = [];
  const crossings: number[] = [Math.max(0, startCrossing)];
  const flags: number[] = [];
  for (let lap = next; lap <= LAP_CHART_LIMITS.maxLaps + 1; lap++) {
    const entry = entries.get(lap);
    if (!entry || entry.sessionTime < crossings[crossings.length - 1]) break;
    lapTimes.push(normaliseLapTime(entry.lapTime));
    crossings.push(entry.sessionTime);
    flags.push(entry.flags & KNOWN_LAP_FLAGS);
    carNumber ??= entry.carNumber;
  }
  return { laps: { cust_id: custId, car_number: carNumber, lap_times: lapTimes, crossings, flags }, order };
}

/** Out-of-range times are stored as "no time", so the record always passes BR1.3's range check. */
function normaliseLapTime(time: number): number {
  return time >= LAP_CHART_LIMITS.minLapTime && time <= LAP_CHART_LIMITS.maxLapTime ? time : -1;
}

function fastestLap(times: number[]): number | null {
  let best: number | null = null;
  for (const t of times) if (t > 0 && (best === null || t < best)) best = t;
  return best;
}

/** Pit-in laps: a lap flagged pitted whose previous lap was not (BR2.3). */
export function countPitStops(flags: number[]): number {
  let stops = 0;
  flags.forEach((f, i) => {
    const pitted = (f & LAP_FLAG.pitted) !== 0;
    const before = i > 0 && (flags[i - 1] & LAP_FLAG.pitted) !== 0;
    if (pitted && !before) stops++;
  });
  return stops;
}

/** The pit-in lap numbers (1-based), for pit markers. */
export function pitInLaps(flags: number[]): number[] {
  const laps: number[] = [];
  flags.forEach((f, i) => {
    if ((f & LAP_FLAG.pitted) !== 0 && !(i > 0 && (flags[i - 1] & LAP_FLAG.pitted) !== 0)) laps.push(i + 1);
  });
  return laps;
}
