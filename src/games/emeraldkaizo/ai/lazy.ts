// Random numbers drawn only where they change the outcome, so the exact odds need few combinations.
//
// - The AI's damage rolls (AI_THINKING_STRUCT->simulatedRNG[i] = 100 - Random() % 16, one per move slot, drawn in
//   BattleAI_SetupAIData) are each kept as the set of values they can still have. A command that reads one splits
//   that set by what it changes (kills or not, which move is strongest) and picks one part, with its share of the 16
//   equally likely values (65536 is a multiple of 16), so later reads of the same roll stay consistent.
// - A script result that depends on a draw (get_ability guessing between two abilities, get_how_powerful_move_is
//   reading the rolls) is kept unresolved (Lazy) until a command compares it, and drawn only if the comparison's
//   answer differs between the possible values.
// - gRandomTurnNumber (Quick Claw) is kept as the range it can still be in.

import { G } from "./state.ts";

/** For tests: draw every lazy value in full when first read (the plain, slow way), to check the lazy odds. */
export const debugLazy = { eager: false };

export interface Lazy {
  lazy: true;
  /** The values it can have. */
  candidates: number[];
  /** Draws the value (once). */
  resolve: () => number;
}

export function lazy(candidates: number[], draw: () => number): Lazy {
  let value: number | undefined;
  return { lazy: true, candidates, resolve: () => (value ??= draw()) };
}

/** Tests the AI's funcResult, drawing it only if the answer depends on it. */
export function testResult(pred: (v: number) => boolean): boolean {
  const r = G.ai.funcResult;
  if (typeof r === "number") return pred(r);
  const answers = new Set(r.candidates.map(pred));
  if (answers.size === 1 && !debugLazy.eager) return answers.has(true);
  return pred(r.resolve());
}
/** The funcResult's value (drawn if needed). */
export function resultValue(): number {
  const r = G.ai.funcResult;
  return typeof r === "number" ? r : r.resolve();
}

// ---------- Damage rolls ----------

export const ALL_ROLLS = (): number[] => Array.from({ length: 16 }, (_, i) => 100 - i);

/**
 * Splits damage roll `slot` by `key` and keeps one part (a random choice weighted by how many values each part has).
 * Returns the kept part's key.
 */
export function splitRoll<K>(slot: number, key: (roll: number) => K): K {
  const set = G.rolls[slot];
  const groups = new Map<K, number[]>();
  if (debugLazy.eager && set.length > 1) {
    // Fix the exact roll first, then answer.
    const i = G.rng.choose(set.map(() => 1 / set.length));
    G.rolls[slot] = [set[i]];
    return key(set[i]);
  }
  for (const r of set) {
    const kk = key(r);
    const g = groups.get(kk);
    if (g) g.push(r);
    else groups.set(kk, [r]);
  }
  const parts = [...groups.entries()];
  if (parts.length === 1) return parts[0][0];
  const i = G.rng.choose(parts.map(([, g]) => g.length / set.length));
  G.rolls[slot] = parts[i][1];
  return parts[i][0];
}

// ---------- gRandomTurnNumber ----------

/** gRandomTurnNumber < limit. */
export function randomTurnBelow(limit: number): boolean {
  const [lo, hi] = G.randomTurn;
  if (hi <= limit) return true;
  if (lo >= limit) return false;
  const yes = G.rng.choose([(limit - lo) / (hi - lo), (hi - limit) / (hi - lo)]) === 0;
  G.randomTurn = yes ? [lo, limit] : [limit, hi];
  return yes;
}
