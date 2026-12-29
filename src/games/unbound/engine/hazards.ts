// Entry hazard damage when a Pokémon switches in, as CFRU does it (switching.c: the switch-in effects, CalcSpikesDamage,
// CalcStealthRockDamage, CalcSteelsurgeDamage). Our own code: the rules are the game's, the code is not copied.
//
// Order: Spikes, Stealth Rock, Steelsurge. Magic Guard and Heavy-Duty Boots stop all three.
// Spikes:       maxHP / ((5 - layers) * 2), at least 1, grounded Pokémon only.
// Stealth Rock: 40 run through the Rock type chart for all three of its types (each step at least 1), then
//               5 / 10 / 20 / 40 / 80 / 160 / 320 → maxHP / 64, 32, 16, 8, 4, 2, 1 (at least 1). Flying Pokémon are hit;
//               Delta Stream's winds don't soften it.
// Steelsurge:   the same with Steel (worked out as Iron Head, so the winds do apply — they never matter for Steel).
// Toxic Spikes and Sticky Web do no damage.
//
// Not modelled: Unbound's Shadow Shield battles, which spare a Pokémon at full HP.

import { cfruGame } from "../../cfru/data.ts";
import type { Battler, Field, Side } from "../../../engine/battle.ts";
import type { HazardDamage } from "../../../engine/hazards.ts";
import { div, Scene, typeMul, typesOf } from "./common.ts";

export type { HazardDamage };

/** The 40-point probe run through each of the target's types, as the game does for Stealth Rock. */
function probe(b: Battler, field: Field, type: string, scene: Scene, windsApply: boolean): number {
  let dmg = 40;
  const [t1, t2, t3] = typesOf(b);
  const step = (defType: string) => {
    let mul = typeMul(type, defType);
    if (field.inverse) {
      if (mul === 1 || mul === 5) mul = 20;
      else if (mul === 20) mul = 5;
    }
    if (windsApply && defType === "Flying" && mul === 20 && scene.strongWinds && scene.weatherHasEffect) mul = 10;
    if (mul !== 0 && mul !== 10) dmg = Math.max(1, div(dmg * (mul === 1 ? 0 : mul), 10));
  };
  step(t1);
  if (t2 !== t1) step(t2);
  if (t3 !== "Blank" && t3 !== t1 && t3 !== t2) step(t3);
  return dmg;
}

const DIVISORS: Record<number, number> = { 5: 64, 10: 32, 20: 16, 40: 8, 80: 4, 160: 2, 320: 1 };

export function entryHazardDamage(b: Battler, side: Side, field: Field): HazardDamage {
  const out: HazardDamage = { damage: 0, parts: [] };
  const scene = new Scene(field, [b]);
  const maxHP = b.stats.hp;
  if (scene.ability(b) === "ABILITY_MAGICGUARD" || scene.holdEffect(b) === "HOLD_EFFECT_HEAVY_DUTY_BOOTS") return out;

  const layers = Math.min(3, side.spikes ?? 0);
  if (layers > 0 && scene.grounded(b)) {
    out.damage += Math.max(1, div(maxHP, (5 - layers) * 2));
    out.parts.push(layers === 1 ? "1 layer of Spikes" : `${layers} layers of Spikes`);
  }
  // RR: Mountaineer is immune to Stealth Rock (rr-calc's ability text: "Immune to Rock attacks and Stealth Rocks").
  if (side.stealthRock && !(cfruGame === "radicalred" && scene.ability(b) === "ABILITY_MOUNTAINEER")) {
    // Quirk: an unlisted result (e.g. an immunity) leaves the divisor at 1, i.e. its whole max HP.
    out.damage += Math.max(1, div(maxHP, DIVISORS[probe(b, field, "Rock", scene, false)] ?? 1));
    out.parts.push("Stealth Rock");
  }
  if (side.steelsurge) {
    out.damage += Math.max(1, div(maxHP, DIVISORS[probe(b, field, "Steel", scene, true)] ?? 1));
    out.parts.push("Steelsurge");
  }
  return out;
}
