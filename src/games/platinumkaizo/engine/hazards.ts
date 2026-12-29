// Entry hazard damage when a Pokémon switches in, as Platinum does it. Our own code: the rules are the game's, the code
// is not copied.
//
// Spikes:       maxHP / ((5 - layers) × 2): 1/8, 1/6, 1/4; at least 1. Only grounded Pokémon (not Flying, Levitate or
//               Magnet Rise, unless Gravity or an Iron Ball grounds them).
// Stealth Rock: maxHP × Rock's effectiveness / 8 (1/32 ... 1/2), at least 1; Flying Pokémon are hit too.
// Magic Guard stops both. Toxic Spikes do no damage (they poison; a grounded Poison type takes them away).

import type { Battler, Field, Side } from "../../../engine/battle.ts";
import type { HazardDamage } from "../../../engine/hazards.ts";
import { abilityOf, div, isGrounded, TYPE_TABLE, typesOf } from "./common.ts";

export type { HazardDamage };

export function entryHazardDamage(b: Battler, side: Side, field: Field): HazardDamage {
  const out: HazardDamage = { damage: 0, parts: [] };
  if (abilityOf(b) === "MAGICGUARD") return out;
  const maxHP = b.stats.hp;
  const layers = Math.min(3, side.spikes ?? 0);
  if (layers > 0 && isGrounded(b, field)) {
    out.damage += Math.max(1, div(maxHP, (5 - layers) * 2));
    out.parts.push(layers === 1 ? "1 layer of Spikes" : `${layers} layers of Spikes`);
  }
  if (side.stealthRock) {
    const [t1, t2] = typesOf(b);
    let mul = 1;
    for (const [a, d, m] of TYPE_TABLE) {
      if (a !== "Rock") continue;
      if (d === t1) mul *= m / 10;
      if (d === t2 && t1 !== t2) mul *= m / 10;
    }
    out.damage += Math.max(1, Math.floor((maxHP * mul) / 8));
    out.parts.push("Stealth Rock");
  }
  return out;
}
