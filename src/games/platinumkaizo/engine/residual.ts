// HP lost or gained at the end of each turn, as Platinum does it (the battle controller's field and battler end-of-turn
// steps; battle_lib.c's turn-end ability and item checks). Our own code: the rules are the game's, the code is not copied.
//
// Order in one turn: the weather step (sandstorm / hail damage, or Rain Dish, Ice Body, Dry Skin, Solar Power), then for
// the Pokémon: Ingrain, Aqua Ring, its item (Leftovers, Black Sludge), Leech Seed, poison (Poison Heal heals instead),
// bad poison, burn, Curse, then Sticky Barb. Each amount is a fraction of max HP, rounded down, at least 1.
// Gen 4 rules: burn and poison 1/8 (a Heatproof Pokémon burns for 1/16); bad poison 1/16, 2/16 ... up to 15/16; Magic
// Guard takes no indirect damage (weather, status, Leech Seed, Curse, Black Sludge, Sticky Barb, Dry Skin, Solar Power);
// sandstorm spares Rock, Ground and Steel types and Sand Veil, hail spares Ice types, Snow Cloak and Ice Body; a Pokémon
// underground or underwater is spared. Big Root makes Ingrain, Aqua Ring and Leech Seed heal 30% more. Klutz and Embargo
// turn the item off.
//
// Assumed: the weather lasts; bad poison was just inflicted (1/16 at the end of the first turn); no Nightmare, binding
// moves, Wish or Toxic / Flame Orb (they inflict their status at the end of the turn: no HP lost that turn).
// Leech Seed's drained HP goes to the seeder (leechFrom), or hurts it with Liquid Ooze.

import type { Battler, Field } from "../../../engine/battle.ts";
import type { Residual } from "../../../engine/residual.ts";
import { abilityOf, div, H, holdOf, isOfType, weatherOf } from "./common.ts";

export type { Residual };

export function endOfTurn(b: Battler, field: Field, others: (Battler | undefined)[]): Residual {
  const maxHP = b.stats.hp;
  const frac = (n: number) => Math.max(1, div(maxHP, n));
  const weather = weatherOf(field, [b, ...others]);
  const hidden = !!(b.underground || b.underwater);
  const hold = holdOf(b);
  const ab = abilityOf(b);
  const guard = ab === "MAGICGUARD";
  const bigRoot = (hp: number) => (hold.effect === H.LEECH_BOOST ? div(hp * (100 + (hold.param || 30)), 100) : hp);

  const fixed: { hp: number; name: string }[] = [];
  // The weather step.
  if (weather === "sand" && !hidden && !guard && !isOfType(b, "Rock") && !isOfType(b, "Steel") && !isOfType(b, "Ground") && ab !== "SANDVEIL")
    fixed.push({ hp: frac(16), name: "sandstorm damage" });
  if (weather === "hail") {
    if (ab === "ICEBODY") fixed.push({ hp: -frac(16), name: "Ice Body recovery" });
    else if (!hidden && !guard && !isOfType(b, "Ice") && ab !== "SNOWCLOAK") fixed.push({ hp: frac(16), name: "hail damage" });
  }
  if (weather === "rain" && ab === "RAINDISH") fixed.push({ hp: -frac(16), name: "Rain Dish recovery" });
  if (weather === "rain" && ab === "DRYSKIN") fixed.push({ hp: -frac(8), name: "Dry Skin recovery" });
  if (weather === "sun" && ab === "DRYSKIN" && !guard) fixed.push({ hp: frac(8), name: "Dry Skin damage" });
  if (weather === "sun" && ab === "SOLARPOWER" && !guard) fixed.push({ hp: frac(8), name: "Solar Power damage" });
  // The battler's own steps.
  if (b.rooted) fixed.push({ hp: -bigRoot(frac(16)), name: "Ingrain recovery" });
  if (b.aquaRing) fixed.push({ hp: -bigRoot(frac(16)), name: "Aqua Ring recovery" });
  if (hold.effect === H.HP_RESTORE_GRADUAL) fixed.push({ hp: -frac(16), name: "Leftovers recovery" });
  if (hold.effect === H.HP_RESTORE_PSN_TYPE) {
    if (isOfType(b, "Poison")) fixed.push({ hp: -frac(16), name: "Black Sludge recovery" });
    else if (!guard) fixed.push({ hp: frac(8), name: "Black Sludge damage" });
  }
  if (b.leechSeeded && !guard) fixed.push({ hp: frac(8), name: "Leech Seed damage" });
  if (b.leechFrom)
    fixed.push(b.leechFrom.liquidOoze
      ? { hp: b.leechFrom.hp, name: "Liquid Ooze damage (Leech Seed)" }
      : { hp: -bigRoot(b.leechFrom.hp), name: "Leech Seed recovery" });
  const poisonHeal = ab === "POISONHEAL" && (b.status === "psn" || b.status === "tox");
  if (poisonHeal) fixed.push({ hp: -frac(8), name: "Poison Heal recovery" });
  else if (b.status === "psn" && !guard) fixed.push({ hp: frac(8), name: "poison damage" });
  const toxic = b.status === "tox" && !guard && !poisonHeal;
  const after: { hp: number; name: string }[] = [];
  if (b.status === "brn" && !guard) after.push({ hp: frac(ab === "HEATPROOF" ? 16 : 8), name: "burn damage" });
  if (b.cursed && !guard) after.push({ hp: frac(4), name: "Curse damage" });
  if (hold.effect === H.DMG_USER_CONTACT_XFR && !guard) after.push({ hp: frac(8), name: "Sticky Barb damage" });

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
