/**
 * The Pace Analysis race-by-race chart (pace-numbers-awards FR6.9, BR6.10, C8): a small static SVG drawn on
 * the server. This builds its geometry; the fragment only prints it. One point per counted race on the x
 * axis; Qualifying (gold diamonds, points only), Best lap (pink triangles) and Average lap (blue circles).
 * The y axis is fixed at 95% to 100% so every driver's chart reads on the same scale; a value under 95% sits
 * on the floor line. The fragment draws it twice: 560 units across for phones and 1000 for wide screens, so it
 * fills the expanded row without its text growing.
 */
import type { PaceMeasure, RacePace } from './results/paceAnalysis';

export const PACE_CHART_WIDTH = 560;
export const PACE_CHART_WIDE_WIDTH = 1000;
export const PACE_CHART_HEIGHT = 140;
export const PACE_CHART_Y_MIN = 95;
export const PACE_CHART_Y_MAX = 100;
const PAD = { left: 36, right: 10, top: 8, bottom: 22 };

export type PaceMarker = 'diamond' | 'triangle' | 'circle';

export interface PaceChartPoint {
  x: number;
  y: number;
  value: number;
}

export interface PaceChartSeries {
  measure: PaceMeasure;
  label: string;
  /** A Tailwind text colour; the SVG draws in currentColor. */
  colorClass: string;
  marker: PaceMarker;
  points: PaceChartPoint[];
  /** The line through the points, broken where a race has no value; null for points-only series. */
  path: string | null;
}

export interface PaceChart {
  width: number;
  height: number;
  yMin: number;
  yMax: number;
  ariaLabel: string;
  xLabels: { x: number; label: string }[];
  yTicks: { y: number; label: string }[];
  series: PaceChartSeries[];
}

const SERIES: { measure: PaceMeasure; label: string; colorClass: string; marker: PaceMarker; line: boolean }[] = [
  { measure: 'qualifying', label: 'Qualifying', colorClass: 'text-brand-gold', marker: 'diamond', line: false },
  { measure: 'bestLap', label: 'Best lap', colorClass: 'text-brand-pink', marker: 'triangle', line: true },
  { measure: 'averageLap', label: 'Average lap', colorClass: 'text-brand-primary', marker: 'circle', line: true },
];

const valueOf = (race: RacePace, measure: PaceMeasure): number | null =>
  measure === 'qualifying' ? race.qualifyingPct : measure === 'bestLap' ? race.bestLapPct : race.averageLapPct;

const round1 = (n: number) => Math.round(n * 10) / 10;

/** "R3" for a round's only race, "R3-2" for its second race. */
export function paceRaceLabel(race: RacePace, racesInRound: number): string {
  return racesInRound > 1 ? `R${race.sample.roundNumber}-${race.sample.raceNumber}` : `R${race.sample.roundNumber}`;
}

export function buildPaceChart(races: RacePace[], driverName: string, width = PACE_CHART_WIDTH): PaceChart {
  const yMax = PACE_CHART_Y_MAX;
  const yMin = PACE_CHART_Y_MIN;
  const plotWidth = width - PAD.left - PAD.right;
  const plotHeight = PACE_CHART_HEIGHT - PAD.top - PAD.bottom;
  const xAt = (index: number) =>
    round1(PAD.left + (races.length <= 1 ? plotWidth / 2 : (plotWidth * index) / (races.length - 1)));
  const clamp = (value: number) => Math.min(yMax, Math.max(yMin, value));
  const yAt = (value: number) => round1(PAD.top + ((yMax - clamp(value)) / (yMax - yMin)) * plotHeight);

  const perRound = new Map<number, number>();
  for (const r of races) perRound.set(r.sample.subsessionId, (perRound.get(r.sample.subsessionId) ?? 0) + 1);

  const series = SERIES.map((s) => {
    const points: PaceChartPoint[] = [];
    const segments: string[] = [];
    let open = false;
    races.forEach((race, index) => {
      const value = valueOf(race, s.measure);
      if (value === null) {
        open = false;
        return;
      }
      const point = { x: xAt(index), y: yAt(value), value };
      points.push(point);
      segments.push(`${open ? 'L' : 'M'}${point.x} ${point.y}`);
      open = true;
    });
    return {
      measure: s.measure,
      label: s.label,
      colorClass: s.colorClass,
      marker: s.marker,
      points,
      path: s.line && points.length > 1 ? segments.join(' ') : null,
    };
  });

  const yTicks: { y: number; label: string }[] = [];
  for (let v = yMax; v >= yMin; v -= 1) yTicks.push({ y: yAt(v), label: `${v}%` });

  return {
    width,
    height: PACE_CHART_HEIGHT,
    yMin,
    yMax,
    ariaLabel: `Pace by race for ${driverName}; details in the table below`,
    xLabels: races.map((race, index) => ({
      x: xAt(index),
      label: paceRaceLabel(race, perRound.get(race.sample.subsessionId) ?? 1),
    })),
    yTicks,
    series,
  };
}

/** The SVG path of one marker centred on a point. */
export function paceMarkerPath(marker: PaceMarker, x: number, y: number): string {
  const r = 3.5;
  if (marker === 'diamond') return `M${x} ${y - r} L${x + r} ${y} L${x} ${y + r} L${x - r} ${y} Z`;
  if (marker === 'triangle') return `M${x} ${y - r} L${x + r} ${y + r} L${x - r} ${y + r} Z`;
  return `M${x - r} ${y} A${r} ${r} 0 1 0 ${x + r} ${y} A${r} ${r} 0 1 0 ${x - r} ${y} Z`;
}
