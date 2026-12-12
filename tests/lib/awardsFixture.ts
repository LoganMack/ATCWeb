/**
 * A full real season for the award calculations: the ATC17 golden capture (tests/golden/atc17.ts) plus a
 * made-up circuit and layout per track, so Ironman distance and corners per incident have numbers to work
 * with. Shared by the awards parity test, the Season Leaders tests and the Season Leaders CPU guard.
 */
import type { Circuit, CircuitLayout } from '../../src/lib/db/circuits';
import { toPenalty } from '../../src/lib/db/penalties';
import { buildContext, exhibitionIds, inputs, scores, season } from '../golden/atc17';

export { buildContext, exhibitionIds, inputs, scores, season };

const trackNames = [...new Set(inputs.seasonRounds.map((r) => r.track_name))];

export const circuits: Circuit[] = trackNames.map((name, i) => ({
  id: `c${i}`,
  name,
  logo_url: null,
  location: null,
}));

export const layouts: CircuitLayout[] = trackNames.map((name, i) => ({
  id: `l${i}`,
  circuit_id: `c${i}`,
  name: `${name} layout`,
  length_km: 3 + i * 0.25,
  lap_record_seconds: null,
  lap_record_holder: null,
  lap_record_date: null,
  image_url: null,
  corners: 10 + i,
  category: null,
}));

/** Every round's layout name: none, so the single layout per circuit resolves. */
export const roundLayouts = new Map<number, string | null>(
  inputs.seasonRounds.map((r) => [r.subsession_id, null]),
);

export const penalties = inputs.penalties.map(toPenalty);
