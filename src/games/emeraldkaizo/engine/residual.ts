// HP lost or gained at the end of each turn, as Emerald does it (battle_util.c: DoFieldEndTurnEffects,
// DoBattlerEndTurnEffects, AbilityBattleEffects(ABILITYEFFECT_ENDTURN), ItemBattleEffects(ITEMEFFECT_NORMAL);
// battle_script_commands.c: Cmd_weatherdamage). Our own code: the rules are the game's, the code is not copied.
//
// Order in one turn: sandstorm / hail (with the field effects), then for the Pokémon: Ingrain, its ability (Rain Dish),
// its item (Leftovers), Leech Seed, poison, bad poison, burn, Curse. Each amount is a fraction of max HP, rounded down,
// at least 1; heals only happen below max HP.
// Gen 3 rules: burn and poison take 1/8; bad poison 1/16, 2/16 ... up to 15/16; no Magic Guard, Overcoat or Black Sludge;
// sandstorm spares Rock, Ground and Steel types and Sand Veil, hail spares Ice types only; a Pokémon underground or
// underwater (Dig, Dive) is spared, one in the air (Fly, Bounce) is not.
//
// Assumed: the weather lasts; bad poison was just inflicted (1/16 at the end of the first turn); no Nightmare,
// binding moves or Wish. Leech Seed's drained HP goes to the seeder (leechFrom), or hurts it with Liquid Ooze.

import type { Battler, Field } from "../../../engine/battle.ts";
import type { Residual } from "../../../engine/residual.ts";
import { div, holdOf, isOfType, weatherOf } from "./common.ts";

export type { Residual };

export function endOfTurn(b: Battler, field: Field, others: (Battler | undefined)[]): Residual {
  const maxHP = b.stats.hp;
  const frac = (n: number) => Math.max(1, div(maxHP, n));
  const weather = weatherOf(field, [b, ...others]);
  const hidden = !!(b.underground || b.underwater);
  const hold = holdOf(b).effect;

  const fixed: { hp: number; name: string }[] = [];
  // Cmd_weatherdamage
  if (!hidden) {
    if (weather === "sand" && !isOfType(b, "Rock") && !isOfType(b, "Steel") && !isOfType(b, "Ground") && b.ability !== "ABILITY_SAND_VEIL")
      fixed.push({ hp: frac(16), name: "sandstorm damage" });
    if (weather === "hail" && !isOfType(b, "Ice")) fixed.push({ hp: frac(16), name: "hail damage" });
  }
  if (b.rooted) fixed.push({ hp: -frac(16), name: "Ingrain recovery" });
  if (b.ability === "ABILITY_RAIN_DISH" && weather === "rain") fixed.push({ hp: -frac(16), name: "Rain Dish recovery" });
  if (hold === "HOLD_EFFECT_LEFTOVERS") fixed.push({ hp: -frac(16), name: "Leftovers recovery" });
  if (b.leechSeeded) fixed.push({ hp: frac(8), name: "Leech Seed damage" });
  if (b.leechFrom)
    fixed.push(b.leechFrom.liquidOoze
      ? { hp: b.leechFrom.hp, name: "Liquid Ooze damage (Leech Seed)" }
      : { hp: -b.leechFrom.hp, name: "Leech Seed recovery" });
  if (b.status === "psn") fixed.push({ hp: frac(8), name: "poison damage" });
  const toxic = b.status === "tox";
  const after: { hp: number; name: string }[] = [];
  if (b.status === "brn") after.push({ hp: frac(8), name: "burn damage" });
  if (b.cursed) after.push({ hp: frac(4), name: "Curse damage" });

  const parts = [...fixed.map((f) => f.name), ...(toxic ? ["bad poison damage"] : []), ...after.map((f) => f.name)];
  return {
    parts,
    steps: (turn) => [
      ...fixed.map((f) => f.hp),
      // The counter goes up before the damage, so turn 1 already takes 1/16 (at least 1 before the multiplier).
      ...(toxic ? [frac(16) * Math.min(turn, 15)] : []),
      ...after.map((f) => f.hp),
    ],
  };
}
