/**
 * CPU guard for the homepage Season Leaders card (NFR1, BR9.3): on a full real season (ATC17, every round
 * and race) the card's pure work, from the season context to the serialised data block, stays well inside
 * the Worker's 10 ms limit, which the rest of the homepage fragment shares. Pure; no network.
 */
import { describe, expect, it } from 'vitest';
import type { SupabaseEnv } from '../../src/lib/db/client';
import { buildSeasonLeadersPayload } from '../../src/lib/home/seasonLeadersPayload';
import { safeJson } from '../../src/lib/security';
import { buildOverallSeasonStandings } from '../../src/lib/results/standings';
import { computeSeasonLeaders, extendedStatsByClass } from '../../src/lib/results/seasonLeaders';
import * as atc17 from './awardsFixture';

const env = { url: 'https://db.example.test', anonKey: 'anon' } as SupabaseEnv;
const LIMIT_MS = 5;

// Skipped on CI by the owner's decision (2026-12-09): a GitHub runner timed this at 8.66 ms against about
// 2.3 ms locally, so runner speed swamps the measurement. The 5 ms limit still holds on developer machines.
describe('Season Leaders CPU guard', () => {
  it.skipIf(Boolean(process.env.CI))(`computes and serialises a full season in under ${LIMIT_MS} ms (best of 10 after 5 warm-ups)`, async () => {
    const context = atc17.buildContext();
    const refs = {
      season: atc17.season,
      drivers: atc17.inputs.drivers,
      classes: atc17.inputs.classes,
      excludedIds: atc17.exhibitionIds,
    };
    expect(context.overallScores.length).toBeGreaterThan(400);

    // The standings are timed outside: the Standings card's own path already builds them for the fragment.
    const overallStandings = buildOverallSeasonStandings({
      season: atc17.season,
      drivers: atc17.inputs.drivers,
      exhibitionIds: atc17.exhibitionIds,
      rulesets: atc17.inputs.rulesets,
      overallContext: context,
    });
    // A fresh context per run (built outside the timer), so per-context lookup caches start cold, as they
    // do on a real request.
    const run = async (context = atc17.buildContext()) => {
      const extendedStats = await extendedStatsByClass(
        env,
        refs,
        context,
        atc17.circuits,
        atc17.layouts,
        atc17.roundLayouts,
      );
      const lists = computeSeasonLeaders({
        context,
        drivers: refs.drivers,
        classes: refs.classes,
        overallStandings,
        extendedStats,
        priorVeterans: new Set(),
        excludedRoundIds: refs.excludedIds,
        circuits: atc17.circuits,
        layouts: atc17.layouts,
        roundLayouts: atc17.roundLayouts,
      });
      safeJson(buildSeasonLeadersPayload(lists, refs.drivers, new Map(), ['Alpha', 'Gamma', 'Delta']));
    };
    // As in the past-results guard: warm the JIT up, then compare the settled cost.
    for (let i = 0; i < 5; i += 1) await run();
    const timings: number[] = [];
    for (let i = 0; i < 10; i += 1) {
      const fresh = atc17.buildContext();
      const start = performance.now();
      await run(fresh);
      timings.push(performance.now() - start);
    }
    // About 2 ms locally for a complete season, the most the card ever covers.
    expect(Math.min(...timings)).toBeLessThan(LIMIT_MS);
  });
});
