// What the Emerald Kaizo AI port reads: EK's game data (src/data/emeraldkaizo.ts) and the AI scripts with the game's
// numeric constants (data-source/generated/emeraldkaizo-ai/scripts.json, scripts/build-emeraldkaizo-ai-data.mjs).
// The state keeps names (MOVE_X, ABILITY_X, SPECIES_X, ITEM_X); the scripts compare numbers, so this module maps both
// ways. Our own code: the rules are the game's (pret's pokeemerald, which EK 1.1 is built on), the code is not copied.

import * as D from "../../../data/emeraldkaizo.ts";
import type { Item, Move, Species, Trainer } from "../../../data/types.ts";
import scriptsJson from "../../../../data-source/generated/emeraldkaizo-ai/scripts.json" with { type: "json" };

export interface ScriptData {
  commit: string;
  /** gBattleAI_ScriptsTable: the first command of each flag bit's script. */
  table: number[];
  /** [op, ...args]: labels are command indexes, data tables offsets in `data`. */
  code: (string | number)[][];
  data: number[];
  labels: Record<string, number>;
  constants: Record<string, number>;
  /** gTypeEffectiveness: attacking type, defending type, multiplier (×10), in the game's order. */
  typeEffectiveness: number[];
}
export const SCRIPTS = scriptsJson as unknown as ScriptData;
/** The game's #defines (moves, abilities, items, species, types, effects, hold effects, statuses...). */
export const K = SCRIPTS.constants;
const k = (name: string): number => {
  const v = K[name];
  if (v === undefined) throw new Error(`emeraldkaizo AI: unknown constant ${name}`);
  return v;
};

export const species = D.species as Record<string, Species>;
export const moves = D.moves as Record<string, Move>;
export const items = D.items as Record<string, Item>;
export const trainers = D.trainers as Record<string, Trainer>;

// ---------- Ids ----------

function byId<T extends { id: number }>(rec: Record<string, T>): Map<number, string> {
  const m = new Map<number, string>();
  for (const [name, v] of Object.entries(rec)) if (!m.has(v.id)) m.set(v.id, name);
  return m;
}
const moveNames = byId(moves);
const itemNames = byId(items);

export const moveId = (m: string): number => moves[m]?.id ?? K[m] ?? 0;
export const moveById = (id: number): string => moveNames.get(id) ?? "MOVE_NONE";
export const itemId = (i: string): number => items[i]?.id ?? K[i] ?? 0;
export const itemById = (id: number): string => itemNames.get(id) ?? "ITEM_NONE";
export const abilityId = (a: string): number => (a ? (D.abilities as Record<string, { id: number }>)[a]?.id ?? K[a] ?? 0 : 0);
export const speciesId = (s: string): number => species[s]?.id ?? K[s] ?? 0;

/** Move data, MOVE_NONE's for unknown moves (gBattleMoves[0]). */
const NO_MOVE: Move = {
  id: 0, name: "-", type: "Normal", category: "Physical", power: 0, accuracy: 0, pp: 0, priority: 0,
  effect: "EFFECT_HIT", secondaryEffectChance: 0, target: "MOVE_TARGET_SELECTED", flags: [],
};
export const gBattleMoves = (m: string): Move => moves[m] ?? moves.MOVE_NONE ?? NO_MOVE;
export const moveEffect = (m: string): number => K[gBattleMoves(m).effect] ?? 0;

/** pret's MOVE_TARGET_* bits (include/battle.h, not in the download). */
const TARGET_BITS: Record<string, number> = {
  MOVE_TARGET_SELECTED: 0, MOVE_TARGET_DEPENDS: 1, MOVE_TARGET_USER_OR_SELECTED: 2, MOVE_TARGET_RANDOM: 4,
  MOVE_TARGET_BOTH: 8, MOVE_TARGET_USER: 16, MOVE_TARGET_FOES_AND_ALLY: 32, MOVE_TARGET_OPPONENTS_FIELD: 64,
};
export const MOVE_TARGET_USER_OR_SELECTED = 2;
export const MOVE_TARGET_BOTH = 8;
export const MOVE_TARGET_USER = 16;
export const moveTarget = (m: string): number => TARGET_BITS[gBattleMoves(m).target] ?? 0;

// ---------- Types ----------

export const TYPE_MYSTERY = k("TYPE_MYSTERY");
/** "Fire" → TYPE_FIRE's number. */
export function typeId(name: string | undefined): number {
  if (!name) return TYPE_MYSTERY;
  const v = K[`TYPE_${name.toUpperCase()}`];
  return v ?? TYPE_MYSTERY;
}
export const moveType = (m: string): number => typeId(gBattleMoves(m).type);
/** gSpeciesInfo[species].types: a single-typed species has its type twice. */
export function speciesTypes(s: string): [number, number] {
  const t = species[s]?.types ?? ["Normal"];
  const t1 = typeId(t[0]);
  return [t1, t[1] ? typeId(t[1]) : t1];
}
/** gSpeciesInfo[species].abilities[0..1] (ABILITY_NONE as ""). */
export function speciesAbilities(s: string): [string, string] {
  const a = species[s]?.abilities ?? [];
  return [a[0] ?? "", a[1] ?? ""];
}

// ---------- Items ----------

export const holdEffectOf = (item: string): number => {
  const he = items[item]?.holdEffect;
  return he ? K[he] ?? 0 : 0;
};
export const holdEffectParamOf = (item: string): number => items[item]?.holdEffectParam ?? 0;
/** GetItemHoldEffect(id): by item number. */
export const holdEffectById = (id: number): number => holdEffectOf(itemById(id));

/**
 * gItemEffectTable entries for the items a trainer can use (bytes 0-5 are flags, 6 on the HP amount), used when the
 * data has no effect bytes for an item. As in vanilla item_effects.h.
 */
const FALLBACK_EFFECTS: Record<string, number[]> = (() => {
  const HEAL = k("ITEM4_HEAL_HP");
  const ALL = k("ITEM3_STATUS_ALL");
  const hp = (n: number) => [0, 0, 0, 0, HEAL, 0, n];
  return {
    ITEM_POTION: hp(20), ITEM_SUPER_POTION: hp(50), ITEM_HYPER_POTION: hp(200), ITEM_MAX_POTION: hp(255),
    ITEM_FULL_RESTORE: [0, 0, 0, ALL, HEAL, 0, 255], ITEM_FRESH_WATER: hp(50), ITEM_SODA_POP: hp(60),
    ITEM_LEMONADE: hp(80), ITEM_MOOMOO_MILK: hp(100), ITEM_ENERGY_POWDER: hp(50), ITEM_ENERGY_ROOT: hp(200),
    ITEM_BERRY_JUICE: hp(20),
    ITEM_FULL_HEAL: [0, 0, 0, ALL, 0, 0], ITEM_ANTIDOTE: [0, 0, 0, k("ITEM3_POISON"), 0, 0],
    ITEM_BURN_HEAL: [0, 0, 0, k("ITEM3_BURN"), 0, 0], ITEM_ICE_HEAL: [0, 0, 0, k("ITEM3_FREEZE"), 0, 0],
    ITEM_AWAKENING: [0, 0, 0, k("ITEM3_SLEEP"), 0, 0], ITEM_PARALYZE_HEAL: [0, 0, 0, k("ITEM3_PARALYSIS"), 0, 0],
    ITEM_X_ATTACK: [1, 0, 0, 0, 0, 0], ITEM_X_DEFEND: [0, 0x10, 0, 0, 0, 0], ITEM_X_SPEED: [0, 1, 0, 0, 0, 0],
    ITEM_X_ACCURACY: [0, 0, 0x10, 0, 0, 0], ITEM_X_SPECIAL: [0, 0, 1, 0, 0, 0], ITEM_DIRE_HIT: [0x20, 0, 0, 0, 0, 0],
    ITEM_GUARD_SPEC: [0, 0, 0, k("ITEM3_GUARD_SPEC"), 0, 0],
  };
})();
/** gItemEffectTable[item - ITEM_POTION], or null when the item has none. */
export function itemEffects(item: string): number[] | null {
  const own = items[item]?.effect;
  if (own && own.length) return own;
  return FALLBACK_EFFECTS[item] ?? null;
}

// ---------- Trainers ----------

/** The trainer's aiFlags as the game stores them (a u32). */
export function trainerAiFlags(name: string): number {
  const t = trainers[name] as (Trainer & { aiFlagsValue?: number }) | undefined;
  if (!t) return 0;
  if (typeof t.aiFlagsValue === "number") return t.aiFlagsValue >>> 0;
  let f = 0;
  for (const n of t.aiFlags ?? []) f |= K[n] ?? 0;
  return f >>> 0;
}
export const trainerItems = (name: string): string[] => (trainers[name]?.items ?? []).slice(0, 4);

// ---------- Natures ----------

const NATURES = [
  "Hardy", "Lonely", "Brave", "Adamant", "Naughty", "Bold", "Docile", "Relaxed", "Impish", "Lax", "Timid", "Hasty",
  "Serious", "Jolly", "Naive", "Modest", "Mild", "Quiet", "Bashful", "Rash", "Calm", "Gentle", "Sassy", "Careful",
  "Quirky",
];
/** gNatureStatTable: +1 / -1 / 0 for atk, def, spe, spa, spd (nature n raises n/5 and lowers n%5). */
export function natureMods(nature: string): number[] {
  const n = NATURES.findIndex((x) => x.toLowerCase() === (nature ?? "").toLowerCase());
  const out = [0, 0, 0, 0, 0];
  if (n < 0) return out;
  const up = Math.floor(n / 5);
  const down = n % 5;
  if (up !== down) {
    out[up] = 1;
    out[down] = -1;
  }
  return out;
}
