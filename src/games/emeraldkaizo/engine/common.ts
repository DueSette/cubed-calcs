// Shared lookups for the Emerald Kaizo engine: vanilla Pokémon Emerald's battle engine (pret's pokeemerald, which EK 1.1
// is built on) with EK's data. Our own code: the rules are the game's, the code is not copied.
//
// Every piece of game data this engine reads comes through this module (from src/data/emeraldkaizo.ts), so the data
// source can be rewired here. Keys are pret's constant names (SPECIES_MR_MIME, MOVE_DOUBLE_EDGE, ABILITY_SWIFT_SWIM,
// HOLD_EFFECT_CHOICE_BAND, EFFECT_DOUBLE_EDGE...).

import { items, meta, moves, species } from "../../../data/emeraldkaizo.ts";
import type { Item, Move, Species } from "../../../data/types.ts";
import type { Battler, Field } from "../../../engine/battle.ts";

export { meta };

/** C integer division (operands are never negative here). */
export const div = (a: number, b: number): number => Math.trunc(a / b);

/** gStatStageRatios: stage -6..+6 → [numerator, denominator] (battle_main.c). */
export const STAT_STAGE_RATIOS: [number, number][] = [
  [10, 40], [10, 35], [10, 30], [10, 25], [10, 20], [10, 15],
  [10, 10],
  [15, 10], [20, 10], [25, 10], [30, 10], [35, 10], [40, 10],
];
/** A battler's stage for a stat as the game stores it, 0..12 (6 = neutral). */
export const stageOf = (b: Battler, s: "atk" | "def" | "spa" | "spd" | "spe" | "acc" | "eva"): number =>
  Math.max(0, Math.min(12, (b.stages?.[s] ?? 0) + 6));
/** APPLY_STAT_MOD (pokemon.c): stat × ratio of the stage (0..12). */
export const applyStage = (stat: number, stage: number): number =>
  div(stat * STAT_STAGE_RATIOS[stage][0], STAT_STAGE_RATIOS[stage][1]);

// ---------- Data ----------

export const moveOf = (id: string): Move | undefined => moves[id];
export const speciesOf = (id: string): Species | undefined => species[id];
export const natureStats = (): Record<string, number[]> => (meta as { natureStats: Record<string, number[]> }).natureStats;

// ---------- Types ----------

/** The Gen 3 types in their game order (TYPE_NORMAL = 0 ... TYPE_DARK = 17); 9 is TYPE_MYSTERY ("???"). */
export const TYPES = [
  "Normal", "Fighting", "Flying", "Poison", "Ground", "Rock", "Bug", "Ghost", "Steel",
  "Mystery", "Fire", "Water", "Grass", "Electric", "Psychic", "Ice", "Dragon", "Dark",
] as const;
const typeNum = (t: string): number => TYPES.indexOf(t as (typeof TYPES)[number]);
/** IS_TYPE_PHYSICAL: the types before TYPE_MYSTERY are physical, the ones after it special (Mystery is neither). */
export const isPhysicalType = (t: string): boolean => { const n = typeNum(t); return n >= 0 && n < 9; };
export const isSpecialType = (t: string): boolean => typeNum(t) > 9;

/** gTypeEffectiveness (battle_main.c), in table order: [attacking, defending, multiplier in tenths]. The order matters:
 *  each matching entry is applied to the damage in turn, rounding down each time. The entries after the Foresight
 *  marker (Normal / Fighting → Ghost) are skipped when the target is identified by Foresight / Odor Sleuth. */
export const TYPE_TABLE: [string, string, number][] = [
  ["Normal", "Rock", 5], ["Normal", "Steel", 5],
  ["Fire", "Fire", 5], ["Fire", "Water", 5], ["Fire", "Grass", 20], ["Fire", "Ice", 20], ["Fire", "Bug", 20],
  ["Fire", "Rock", 5], ["Fire", "Dragon", 5], ["Fire", "Steel", 20],
  ["Water", "Fire", 20], ["Water", "Water", 5], ["Water", "Grass", 5], ["Water", "Ground", 20], ["Water", "Rock", 20],
  ["Water", "Dragon", 5],
  ["Electric", "Water", 20], ["Electric", "Electric", 5], ["Electric", "Grass", 5], ["Electric", "Ground", 0],
  ["Electric", "Flying", 20], ["Electric", "Dragon", 5],
  ["Grass", "Fire", 5], ["Grass", "Water", 20], ["Grass", "Grass", 5], ["Grass", "Poison", 5], ["Grass", "Ground", 20],
  ["Grass", "Flying", 5], ["Grass", "Bug", 5], ["Grass", "Rock", 20], ["Grass", "Dragon", 5], ["Grass", "Steel", 5],
  ["Ice", "Water", 5], ["Ice", "Grass", 20], ["Ice", "Ice", 5], ["Ice", "Ground", 20], ["Ice", "Flying", 20],
  ["Ice", "Dragon", 20], ["Ice", "Steel", 5], ["Ice", "Fire", 5],
  ["Fighting", "Normal", 20], ["Fighting", "Ice", 20], ["Fighting", "Poison", 5], ["Fighting", "Flying", 5],
  ["Fighting", "Psychic", 5], ["Fighting", "Bug", 5], ["Fighting", "Rock", 20], ["Fighting", "Dark", 20],
  ["Fighting", "Steel", 20],
  ["Poison", "Grass", 20], ["Poison", "Poison", 5], ["Poison", "Ground", 5], ["Poison", "Rock", 5],
  ["Poison", "Ghost", 5], ["Poison", "Steel", 0],
  ["Ground", "Fire", 20], ["Ground", "Electric", 20], ["Ground", "Grass", 5], ["Ground", "Poison", 20],
  ["Ground", "Flying", 0], ["Ground", "Bug", 5], ["Ground", "Rock", 20], ["Ground", "Steel", 20],
  ["Flying", "Electric", 5], ["Flying", "Grass", 20], ["Flying", "Fighting", 20], ["Flying", "Bug", 20],
  ["Flying", "Rock", 5], ["Flying", "Steel", 5],
  ["Psychic", "Fighting", 20], ["Psychic", "Poison", 20], ["Psychic", "Psychic", 5], ["Psychic", "Dark", 0],
  ["Psychic", "Steel", 5],
  ["Bug", "Fire", 5], ["Bug", "Grass", 20], ["Bug", "Fighting", 5], ["Bug", "Poison", 5], ["Bug", "Flying", 5],
  ["Bug", "Psychic", 20], ["Bug", "Ghost", 5], ["Bug", "Dark", 20], ["Bug", "Steel", 5],
  ["Rock", "Fire", 20], ["Rock", "Ice", 20], ["Rock", "Fighting", 5], ["Rock", "Ground", 5], ["Rock", "Flying", 20],
  ["Rock", "Bug", 20], ["Rock", "Steel", 5],
  ["Ghost", "Normal", 0], ["Ghost", "Psychic", 20], ["Ghost", "Dark", 5], ["Ghost", "Steel", 5], ["Ghost", "Ghost", 20],
  ["Dragon", "Dragon", 20], ["Dragon", "Steel", 5],
  ["Dark", "Fighting", 5], ["Dark", "Psychic", 20], ["Dark", "Ghost", 20], ["Dark", "Dark", 5], ["Dark", "Steel", 5],
  ["Steel", "Fire", 5], ["Steel", "Water", 5], ["Steel", "Electric", 5], ["Steel", "Ice", 20], ["Steel", "Rock", 20],
  ["Steel", "Steel", 5],
  ["Foresight", "Foresight", 0],
  ["Normal", "Ghost", 0], ["Fighting", "Ghost", 0],
];

/** A battler's two type slots (gBattleMons[].types; a single-typed Pokémon has the same type twice). */
export function typesOf(b: Battler): [string, string] {
  const t = b.types?.length ? b.types : (species[b.species]?.types ?? ["Normal"]);
  return [t[0], t[1] ?? t[0]];
}
/** IS_BATTLER_OF_TYPE */
export const isOfType = (b: Battler, type: string): boolean => typesOf(b).includes(type);

/** The table entries that apply to `moveType` against `b`, in the order the game applies them (each [defending type,
 *  multiplier]). Without Foresight, the Ghost immunities at the end are applied; with it the loop stops at the marker. */
export function typeSteps(moveType: string, b: Battler): number[] {
  const [t1, t2] = typesOf(b);
  const out: number[] = [];
  for (const [a, d, m] of TYPE_TABLE) {
    if (a === "Foresight") { if (b.foresight) break; continue; }
    if (a !== moveType) continue;
    if (d === t1) out.push(m);
    if (d === t2 && t1 !== t2) out.push(m);
  }
  return out;
}

// ---------- Items ----------

/** sHoldEffectToType (pokemon.c): the type-boosting hold effects. */
export const TYPE_POWER: Record<string, string> = {
  HOLD_EFFECT_BUG_POWER: "Bug", HOLD_EFFECT_STEEL_POWER: "Steel", HOLD_EFFECT_GROUND_POWER: "Ground",
  HOLD_EFFECT_ROCK_POWER: "Rock", HOLD_EFFECT_GRASS_POWER: "Grass", HOLD_EFFECT_DARK_POWER: "Dark",
  HOLD_EFFECT_FIGHTING_POWER: "Fighting", HOLD_EFFECT_ELECTRIC_POWER: "Electric", HOLD_EFFECT_WATER_POWER: "Water",
  HOLD_EFFECT_FLYING_POWER: "Flying", HOLD_EFFECT_POISON_POWER: "Poison", HOLD_EFFECT_ICE_POWER: "Ice",
  HOLD_EFFECT_GHOST_POWER: "Ghost", HOLD_EFFECT_PSYCHIC_POWER: "Psychic", HOLD_EFFECT_FIRE_POWER: "Fire",
  HOLD_EFFECT_DRAGON_POWER: "Dragon", HOLD_EFFECT_NORMAL_POWER: "Normal",
};

export interface Hold { effect: string; param: number }
const NO_HOLD: Hold = { effect: "HOLD_EFFECT_NONE", param: 0 };

/** GetItemHoldEffect / GetItemHoldEffectParam. Gen 3 has no Klutz, Embargo or Magic Room: an item always works. */
export function holdOf(b: Battler): Hold {
  if (!b.item) return NO_HOLD;
  const it: Item | undefined = items[b.item];
  if (!it) return NO_HOLD;
  return { effect: it.holdEffect ?? "HOLD_EFFECT_NONE", param: typeof it.holdEffectParam === "number" ? it.holdEffectParam : 0 };
}
export const holdParamOf = (itemId: string | null): number => {
  const p = itemId ? items[itemId]?.holdEffectParam : undefined;
  return typeof p === "number" ? p : 0;
};

// ---------- Field ----------

/** The battlers the game loops over (gBattlersCount): everyone given, fainted or not. */
export const present = (xs: (Battler | undefined)[]): Battler[] => xs.filter((b): b is Battler => !!b);

/** WEATHER_HAS_EFFECT: no Cloud Nine or Air Lock among the battlers with HP left. (WEATHER_HAS_EFFECT2, used in the
 *  damage formula, doesn't check HP; the battlers we're given are on the field, so the two read the same here.) */
export function weatherHasEffect(battlers: (Battler | undefined)[]): boolean {
  return !present(battlers).some((b) => b.ability === "ABILITY_CLOUD_NINE" || b.ability === "ABILITY_AIR_LOCK");
}

/** gBattleWeather as the formula reads it: rain, sun, sand or hail (nothing else exists in Gen 3). */
export function weatherOf(field: Field, battlers: (Battler | undefined)[]): "none" | "rain" | "sun" | "sand" | "hail" {
  const w = field.weather;
  if (w !== "rain" && w !== "sun" && w !== "sand" && w !== "hail") return "none";
  return weatherHasEffect(battlers) ? w : "none";
}

/** The player's badges (a count: EK's gyms come in order, so N badges = badges 1..N). Set it only on the player's
 *  Pokémon: the game gives badge boosts to the player's side only (ShouldGetStatBadgeBoost). Not part of Battler, so
 *  it's read off the object when present. */
export const badgesOf = (b: Battler): number => {
  const n = (b as Battler & { badges?: number }).badges;
  return typeof n === "number" ? n : 0;
};
