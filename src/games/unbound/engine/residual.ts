// HP lost or gained at the end of each turn, as CFRU does it (end_turn.c: the end-turn stages; ability_battle_effects.c:
// the end-turn abilities; item_battle_effects.c: the end-turn items; general_bs_commands.c: weather damage).
// Our own code: the rules are the game's, the code is not copied.
//
// Order for one Pokémon: weather-healing/hurting abilities (Rain Dish, Dry Skin, Ice Body, Solar Power) or, when none of
// those acted, sandstorm / hail damage; Grassy Terrain; Leftovers / Black Sludge; Aqua Ring; Ingrain; Leech Seed;
// poison / bad poison / Poison Heal; burn; Curse; Sticky Barb. Each amount is a fraction of max HP, rounded down,
// at least 1. Heals only happen below max HP.
//
// Assumed: the weather and terrain last; bad poison was just inflicted (1/16, 2/16, ... from the next turn); no Heal
// Block. Not modelled: Nightmare, binding moves, Unbound's Bad Thoughts and Splinters, G-Max field damage, Sea of Fire.
//
// Radical Red (cfruGame "radicalred") is built with FROSTBITE: a frozen Pokémon is frostbitten and loses 1/16 after the
// burn step (end_turn.c's ET_Frostbite). Its Self Sufficient heals 1/16 (rr-calc's ability text; its place in the
// end-turn order is our guess: with the other end-of-turn heals, before Leftovers).

import { cfruGame } from "../../cfru/data.ts";
import type { Battler, Field } from "../../../engine/battle.ts";
import type { Residual } from "../../../engine/residual.ts";
import { div, isOfType, Scene } from "./common.ts";

export type { Residual };

export function endOfTurn(b: Battler, field: Field, others: (Battler | undefined)[]): Residual {
  const maxHP = b.stats.hp;
  const frac = (n: number) => Math.max(1, div(maxHP, n));
  const scene = new Scene(field, [b, ...others]);
  const ability = scene.ability(b);
  const hold = scene.holdEffect(b);
  const magicGuard = ability === "ABILITY_MAGICGUARD";
  const weatherOn = scene.weatherHasEffect;
  const umbrella = scene.umbrella(b);
  const inRain = weatherOn && scene.rain && !umbrella;
  const inSun = weatherOn && scene.sun && !umbrella;

  const fixed: { hp: number; name: string }[] = [];

  // Weather abilities; only if none of them acted does the weather itself hurt.
  let abilityActed = true;
  if (ability === "ABILITY_RAINDISH" && inRain) fixed.push({ hp: -frac(16), name: "Rain Dish recovery" });
  else if (ability === "ABILITY_DRYSKIN" && inRain) fixed.push({ hp: -frac(8), name: "Dry Skin recovery" });
  // Quirk: Dry Skin's and Solar Power's sun damage skip the Magic Guard check.
  else if (ability === "ABILITY_DRYSKIN" && inSun) fixed.push({ hp: frac(8), name: "Dry Skin damage" });
  else if (ability === "ABILITY_ICEBODY" && weatherOn && scene.hail) fixed.push({ hp: -frac(16), name: "Ice Body recovery" });
  else if (ability === "ABILITY_SOLARPOWER" && inSun) fixed.push({ hp: frac(8), name: "Solar Power damage" });
  else abilityActed = false;
  // Quirk: Pokémon in the air or vanished with Shadow Force still take weather damage; only digging or diving spares them.
  const weatherHurts =
    weatherOn && !magicGuard && ability !== "ABILITY_OVERCOAT" && hold !== "HOLD_EFFECT_SAFETY_GOGGLES" &&
    !b.underground && !b.underwater;
  if (!abilityActed && weatherHurts) {
    if (scene.hail) {
      if (!isOfType(b, "Ice") && ability !== "ABILITY_ICEBODY" && ability !== "ABILITY_SNOWCLOAK")
        fixed.push({ hp: frac(16), name: "hail damage" });
    } else if (scene.sand) {
      if (!isOfType(b, "Rock") && !isOfType(b, "Ground") && !isOfType(b, "Steel") &&
          !["ABILITY_SANDVEIL", "ABILITY_SANDRUSH", "ABILITY_SANDFORCE"].includes(ability))
        fixed.push({ hp: frac(scene.primalSand ? 8 : 16), name: scene.primalSand ? "vicious sandstorm damage" : "sandstorm damage" });
    }
  }

  if (field.terrain === "grassy" && scene.grounded(b)) fixed.push({ hp: -frac(16), name: "Grassy Terrain recovery" });
  const rr = cfruGame === "radicalred";
  if (rr && ability === "ABILITY_SELFSUFFICIENT") fixed.push({ hp: -frac(16), name: "Self Sufficient recovery" });

  // Leftovers / Black Sludge: once a turn, at the first item check with HP below max (checked again after each later
  // damage step, so one at full HP here still heals after its first end-of-turn damage).
  if (hold === "HOLD_EFFECT_LEFTOVERS" || (hold === "HOLD_EFFECT_BLACK_SLUDGE" && isOfType(b, "Poison")))
    fixed.push({ hp: -frac(16), name: `${hold === "HOLD_EFFECT_LEFTOVERS" ? "Leftovers" : "Black Sludge"} recovery` });
  else if (hold === "HOLD_EFFECT_BLACK_SLUDGE" && !magicGuard) fixed.push({ hp: frac(8), name: "Black Sludge damage" });

  const bigRoot = hold === "HOLD_EFFECT_BIG_ROOT";
  if (b.aquaRing) fixed.push({ hp: -Math.max(1, bigRoot ? div(div(maxHP, 16) * 130, 100) : div(maxHP, 16)), name: "Aqua Ring recovery" });
  if (b.rooted) fixed.push({ hp: -Math.max(1, bigRoot ? div(div(maxHP, 16) * 13, 10) : div(maxHP, 16)), name: "Ingrain recovery" });
  if (b.leechSeeded && !magicGuard) fixed.push({ hp: frac(8), name: "Leech Seed damage" });
  if (b.leechFrom) {
    // The seeder's Big Root boosts what it drains. Quirk: against Liquid Ooze it is hurt by the boosted amount too.
    const drained = bigRoot ? div(b.leechFrom.hp * 130, 100) : b.leechFrom.hp;
    fixed.push(b.leechFrom.liquidOoze
      ? { hp: Math.max(1, drained), name: "Liquid Ooze damage (Leech Seed)" }
      : { hp: -Math.max(1, drained), name: "Leech Seed recovery" });
  }

  let toxic = false;
  if (!magicGuard && (b.status === "psn" || b.status === "tox")) {
    if (ability === "ABILITY_POISONHEAL") fixed.push({ hp: -frac(8), name: "Poison Heal recovery" });
    else if (b.status === "psn") fixed.push({ hp: frac(8), name: "poison damage" });
    else toxic = true;
  }
  const after: { hp: number; name: string }[] = [];
  if (b.status === "brn" && !magicGuard) after.push({ hp: frac(ability === "ABILITY_HEATPROOF" ? 32 : 16), name: "burn damage" });
  if (rr && b.status === "frz" && !magicGuard) after.push({ hp: frac(16), name: "frostbite damage" });
  if (b.cursed && !magicGuard) after.push({ hp: frac(4), name: "Curse damage" });
  if (hold === "HOLD_EFFECT_STICKY_BARB" && !magicGuard) after.push({ hp: frac(8), name: "Sticky Barb damage" });

  const parts = [...fixed.map((f) => f.name), ...(toxic ? ["bad poison damage"] : []), ...after.map((f) => f.name)];
  return {
    parts,
    steps: (turn) => [
      ...fixed.map((f) => f.hp),
      ...(toxic ? [frac(16) * Math.min(turn, 15)] : []),
      ...after.map((f) => f.hp),
    ],
  };
}
