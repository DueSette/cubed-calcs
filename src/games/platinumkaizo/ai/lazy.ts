// Random numbers drawn only where they change the outcome, so the exact odds need few combinations (as in the
// Emerald Kaizo port's lazy.ts).
//
// - LoadBattlerAbility's coin flip between a species' two abilities (BattleSystem_RandNext() & 1) is kept unresolved
//   (Lazy) in calcTemp until a command compares it, and drawn only if the comparison's answer differs between the two.
// - The four moveDamageRolls (100 - Random() % 16, drawn in TrainerAI_Init) are each kept as the set of values they can
//   still have; a command that reads one splits the set by what it changes and keeps one part with its share of the 16
//   equally likely values (65536 is a multiple of 16). Platinum's script reads them only through ROLL_FOR_DAMAGE, which
//   no command of the vanilla script uses, so in practice they are never drawn.
// - Draws inside one damage estimate (Triple Axel estimated as Psywave, Bulldoze as Magnitude) are folded into one
//   choice per command, over the answers the command can give (damage.ts's Dist).
// - The rest (if_random, speed ties, tie-breaks, switching odds, Quick Claw) are single choices with exact odds.

import { G } from "./state.ts";

/** For tests: draw every lazy value in full when first read (the plain, slow way), to check the lazy odds. */
export const debugLazy = { eager: false };

export interface Lazy {
  lazy: true;
  candidates: number[];
  resolve: () => number;
}

export function lazy(candidates: number[], draw: () => number): Lazy {
  let value: number | undefined;
  return { lazy: true, candidates, resolve: () => (value ??= draw()) };
}

/** Tests calcTemp, drawing it only if the answer depends on it. */
export function testTemp(pred: (v: number) => boolean): boolean {
  const r = G.ai.calcTemp;
  if (typeof r === "number") return pred(r);
  const answers = new Set(r.candidates.map(pred));
  if (answers.size === 1 && !debugLazy.eager) return answers.has(true);
  return pred(r.resolve());
}
/** calcTemp's value (drawn if needed). */
export function tempValue(): number {
  const r = G.ai.calcTemp;
  return typeof r === "number" ? r : r.resolve();
}

export const ALL_ROLLS = (): number[] => Array.from({ length: 16 }, (_, i) => 100 - i);

/** Splits damage roll `slot` by `key` and keeps one part (weighted by its share). Returns the kept part's key. */
export function splitRoll<K>(slot: number, key: (roll: number) => K): K {
  const set = G.ai.rolls[slot];
  if (debugLazy.eager && set.length > 1) {
    const i = G.rng.choose(set.map(() => 1 / set.length));
    G.ai.rolls[slot] = [set[i]];
    return key(set[i]);
  }
  const groups = new Map<K, number[]>();
  for (const r of set) {
    const kk = key(r);
    const g = groups.get(kk);
    if (g) g.push(r);
    else groups.set(kk, [r]);
  }
  const parts = [...groups.entries()];
  if (parts.length === 1) return parts[0][0];
  const i = G.rng.choose(parts.map(([, g]) => g.length / set.length));
  G.ai.rolls[slot] = parts[i][1];
  return parts[i][0];
}

/** One choice between the answers a command can give, each with its probability (merging equal answers). */
export function chooseAnswer<T>(answers: { v: T; p: number }[]): T {
  const merged = new Map<T, number>();
  for (const a of answers) merged.set(a.v, (merged.get(a.v) ?? 0) + a.p);
  const parts = [...merged.entries()].filter(([, p]) => p > 0);
  if (parts.length === 1) return parts[0][0];
  return parts[G.rng.choose(parts.map(([, p]) => p))][0];
}
