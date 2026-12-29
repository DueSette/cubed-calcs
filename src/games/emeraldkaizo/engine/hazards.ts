// Entry hazard damage when a Pokémon switches in, as Emerald does it (Cmd_switchineffects, battle_script_commands.c).
// Our own code: the rules are the game's, the code is not copied.
//
// Gen 3 has Spikes only (no Stealth Rock, Toxic Spikes or Sticky Web): maxHP / ((5 - layers) × 2), at least 1, for a
// Pokémon that isn't Flying-type and doesn't have Levitate. No item or ability other than Levitate stops it.

import type { Battler, Field, Side } from "../../../engine/battle.ts";
import type { HazardDamage } from "../../../engine/hazards.ts";
import { div, isOfType } from "./common.ts";

export type { HazardDamage };

export function entryHazardDamage(b: Battler, side: Side, _field: Field): HazardDamage {
  const out: HazardDamage = { damage: 0, parts: [] };
  const layers = Math.min(3, side.spikes ?? 0);
  if (layers > 0 && !isOfType(b, "Flying") && b.ability !== "ABILITY_LEVITATE") {
    out.damage += Math.max(1, div(b.stats.hp, (5 - layers) * 2));
    out.parts.push(layers === 1 ? "1 layer of Spikes" : `${layers} layers of Spikes`);
  }
  return out;
}
