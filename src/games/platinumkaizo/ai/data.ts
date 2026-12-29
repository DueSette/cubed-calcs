// What the Platinum Kaizo AI port reads: the hack's game data (src/data/platinumkaizo.ts) and the trainer AI script
// with Platinum's numeric constants, type chart and item parameters (data-source/generated/platinumkaizo-ai/script.json,
// scripts/build-platinumkaizo-ai-data.mjs). The state holds the game's numbers; this module maps the data module's
// names to them. Moves keep vanilla's numbers in the hack (Triple Axel is 149, Psywave's slot), so every id comes
// from the data module's `id` and the script's constants compare against those.

import * as D from "../../../data/platinumkaizo.ts";
import type { Item, Move, Species, Trainer } from "../../../data/types.ts";
import scriptJson from "../../../../data-source/generated/platinumkaizo-ai/script.json" with { type: "json" };

/** Vanilla item parameters by item number (res/items/data). */
export interface ItemRecord {
  holdEffect: number; param: number; fling: number; ngPower: number; ngType: number;
  hpRestore?: number; hpRestored?: number; healSleep?: number; healPoison?: number; healBurn?: number;
  healFreeze?: number; healParalysis?: number; healConfusion?: number; guardSpec?: number;
  atkStages?: number; defStages?: number; spAtkStages?: number; spDefStages?: number; speedStages?: number;
  accStages?: number;
}
export interface ScriptData {
  commit: string;
  /** The flag table: the first command of each AI flag bit's script. */
  table: number[];
  /** [op, ...args]: jumps are command indexes, tables indexes into `tables`. */
  code: (string | number)[][];
  tables: number[][];
  labels: Record<string, number>;
  constants: Record<string, number>;
  /** sTypeMatchupMultipliers: [attacking type, defending type, multiplier ×10], 0xFE / 0xFF markers included. */
  typeChart: number[][];
  items: Record<string, ItemRecord>;
}
export const SCRIPT = scriptJson as unknown as ScriptData;
export const K = SCRIPT.constants;
/** A constant that must exist. */
export function k(name: string): number {
  const v = K[name];
  if (v === undefined) throw new Error(`platinumkaizo AI: unknown constant ${name}`);
  return v;
}

type PkMove = Move & { effect: string | number; effectChance?: number; range?: number | string };
type PkItem = Item & { flingPower?: number; holdEffectParam?: number };
type PkTrainer = Omit<Trainer, "aiFlags"> & { aiFlags: number | string[]; aiFlagsValue?: number };

export const species = D.species as Record<string, Species>;
export const moves = D.moves as unknown as Record<string, PkMove>;
export const items = D.items as Record<string, PkItem>;
export const abilities = D.abilities as Record<string, { id: number; name: string }>;
export const trainers = D.trainers as unknown as Record<string, PkTrainer>;

// ---------- Ids ----------

function byId<T extends { id: number }>(rec: Record<string, T>): Map<number, string> {
  const m = new Map<number, string>();
  for (const [name, v] of Object.entries(rec)) if (!m.has(v.id)) m.set(v.id, name);
  return m;
}
const moveNames = byId(moves);
const itemNames = byId(items);

export const moveIdOf = (m: string | null | undefined): number => (m ? moves[m]?.id ?? K[m] ?? 0 : 0);
export const moveNameOf = (id: number): string => moveNames.get(id) ?? "MOVE_NONE";
export const itemIdOf = (i: string | null | undefined): number => (i ? items[i]?.id ?? K[i] ?? 0 : 0);
export const itemNameOf = (id: number): string => itemNames.get(id) ?? "ITEM_NONE";
export const abilityIdOf = (a: string | null | undefined): number => (a ? abilities[a]?.id ?? K[a] ?? 0 : 0);
export const speciesIdOf = (s: string): number => species[s]?.id ?? K[s] ?? 0;

// ---------- Types ----------

export const TYPE_NORMAL = k("TYPE_NORMAL");
export const TYPE_MYSTERY = k("TYPE_MYSTERY");
/** "Fire" → TYPE_FIRE's number ("???" → TYPE_MYSTERY). */
export function typeId(name: string | undefined): number {
  if (!name) return TYPE_MYSTERY;
  const v = K[`TYPE_${name.toUpperCase()}`];
  return v ?? TYPE_MYSTERY;
}
export function speciesTypes(s: string): [number, number] {
  const t = species[s]?.types ?? ["Normal"];
  const t1 = typeId(t[0]);
  return [t1, t[1] ? typeId(t[1]) : t1];
}
/** SPECIES_DATA_ABILITY_1 / _2 as ability numbers (0 = none). */
export function speciesAbilities(s: string): [number, number] {
  const a = species[s]?.abilities ?? [];
  return [abilityIdOf(a[0]), abilityIdOf(a[1])];
}

// ---------- Moves ----------

/** MoveTable: what the AI reads of a move, by number. */
export interface MoveInfo { power: number; type: number; class: number; effect: number; priority: number; range: number; pp: number }

const CLASS: Record<string, number> = { Physical: k("CLASS_PHYSICAL"), Special: k("CLASS_SPECIAL"), Status: k("CLASS_STATUS") };
/** Showdown-style targets → Platinum's RANGE_* bits, for data that names targets that way. */
const SHOWDOWN_RANGE: Record<string, string> = {
  normal: "RANGE_SINGLE_TARGET", any: "RANGE_SINGLE_TARGET", adjacentFoe: "RANGE_SINGLE_TARGET",
  randomNormal: "RANGE_RANDOM_OPPONENT", allAdjacentFoes: "RANGE_ADJACENT_OPPONENTS", allAdjacent: "RANGE_ALL_ADJACENT",
  self: "RANGE_USER", allySide: "RANGE_USER_SIDE", all: "RANGE_FIELD", foeSide: "RANGE_OPPONENT_SIDE",
  adjacentAlly: "RANGE_ALLY", adjacentAllyOrSelf: "RANGE_USER_OR_ALLY", scripted: "RANGE_SINGLE_TARGET_SPECIAL",
  allies: "RANGE_USER_SIDE",
};
function rangeOf(m: PkMove): number {
  const r = m.range ?? m.target;
  if (typeof r === "number") return r;
  if (!r) return 0;
  if (K[r] !== undefined) return K[r];
  if (K[`RANGE_${r}`] !== undefined) return K[`RANGE_${r}`];
  const sd = SHOWDOWN_RANGE[r];
  return sd ? K[sd] ?? 0 : 0;
}
function effectOf(m: PkMove): number {
  const e = m.effect;
  if (typeof e === "number") return e;
  if (!e) return 0;
  return K[e] ?? K[`BATTLE_${e}`] ?? K[`BATTLE_EFFECT_${e}`] ?? 0;
}

const NO_MOVE: MoveInfo = { power: 0, type: TYPE_NORMAL, class: CLASS.Physical, effect: 0, priority: 0, range: 0, pp: 0 };
const moveCache = new Map<number, MoveInfo>();
/** MOVE_DATA(move); MOVE_NONE's (all zero) for an unknown number. */
export function moveData(id: number): MoveInfo {
  let mi = moveCache.get(id);
  if (mi) return mi;
  const name = moveNames.get(id);
  const m = name ? moves[name] : undefined;
  mi = m
    ? { power: m.power ?? 0, type: typeId(m.type), class: CLASS[m.category] ?? 0, effect: effectOf(m), priority: m.priority ?? 0, range: rangeOf(m), pp: m.pp ?? 0 }
    : NO_MOVE;
  moveCache.set(id, mi);
  return mi;
}

// ---------- Items ----------

/** The item parameters the AI and its damage estimate read (BattleSystem_GetItemData). */
export interface ItemInfo extends ItemRecord {}
const EMPTY_ITEM: ItemInfo = { holdEffect: 0, param: 0, fling: 0, ngPower: 0, ngType: 0 };
const itemCache = new Map<number, ItemInfo>();
const PLATE_EFFECTS = new Set(Object.entries(K).filter(([n]) => n.startsWith("HOLD_EFFECT_ARCEUS_")).map(([, v]) => v));
const isPlateEffect = (he: number): boolean => PLATE_EFFECTS.has(he);
/**
 * An item's parameters: the hack's from the data module where it has them (hold effect, its parameter, Natural Gift,
 * Fling power), else vanilla Platinum's item data. Platinum Kaizo's Plates boost by 50% (the planner's
 * docs/data-discrepancies.md: power 50 in the hack's item data, 20 in vanilla's).
 */
export function itemData(id: number): ItemInfo {
  if (!id) return EMPTY_ITEM;
  let info = itemCache.get(id);
  if (info) return info;
  const base = SCRIPT.items[String(id)] ?? EMPTY_ITEM;
  const name = itemNames.get(id);
  const it = name ? items[name] : undefined;
  info = { ...base };
  if (it) {
    if (it.holdEffect !== undefined) info.holdEffect = K[it.holdEffect] ?? info.holdEffect;
    if (typeof it.holdEffectParam === "number") info.param = it.holdEffectParam;
    if (it.naturalGift) {
      info.ngPower = it.naturalGift.power;
      info.ngType = typeId(it.naturalGift.type);
    }
    if (typeof it.flingPower === "number") info.fling = it.flingPower;
  }
  if (isPlateEffect(info.holdEffect)) info.param = 50;
  itemCache.set(id, info);
  return info;
}

// ---------- Trainers ----------

/** The flag names of Platinum's AI mask, bit 0 up (PKCalc's TRAINER_AI_FLAGS_PK names them this way too). */
const FLAG_NAMES = [
  "BASIC", "EVAL_ATTACK", "EXPERT", "SETUP_FIRST_TURN", "RISKY", "PRIORITIZE_EXTREMES", "BATON_PASS", "TAG_STRATEGY",
  "CHECK_HP", "WEATHER", "HARRASSMENT",
];
/** The trainer's aiMask (a number in the data; flag names are read too). */
export function trainerAiFlags(name: string): number {
  const t = trainers[name];
  if (!t) return 0;
  if (typeof t.aiFlagsValue === "number") return t.aiFlagsValue >>> 0;
  if (typeof t.aiFlags === "number") return t.aiFlags >>> 0;
  let f = 0;
  for (const n of t.aiFlags ?? []) {
    const key = n.toUpperCase().replace(/^AI_FLAG_/, "").replace(/HARASSMENT$/, "HARRASSMENT");
    const bit = FLAG_NAMES.indexOf(key);
    if (bit >= 0) f |= 1 << bit;
    else if (K[n] !== undefined) f |= K[n];
  }
  return f >>> 0;
}
export const trainerItems = (name: string): number[] =>
  (trainers[name]?.items ?? []).map((i) => itemIdOf(i)).filter((i) => i !== 0).slice(0, 4);

// ---------- Natures ----------

const NATURES = [
  "Hardy", "Lonely", "Brave", "Adamant", "Naughty", "Bold", "Docile", "Relaxed", "Impish", "Lax", "Timid", "Hasty",
  "Serious", "Jolly", "Naive", "Modest", "Mild", "Quiet", "Bashful", "Rash", "Calm", "Gentle", "Sassy", "Careful",
  "Quirky",
];
/** +1 / -1 / 0 for atk, def, spe, spa, spd (nature n raises n/5 and lowers n%5). */
export function natureMods(nature: string | null | undefined): number[] {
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
