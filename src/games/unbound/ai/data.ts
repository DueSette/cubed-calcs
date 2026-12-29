// Game data in the shapes the AI's C reads: gBattleMoves[move], gBaseStats[species], ItemId_GetHoldEffect(item),
// gSpecialMoveFlags[move].gX, gAbilityRatings[ability]... Arrays in the C are functions here: gBattleMoves(move).
// Ids are the constant names (see state.ts); flags, targets and splits are numbers, as in the C.

import {
  species as speciesData, moves as movesData, items as itemsData, trainers as trainersData, typeChart,
} from "../../cfru/data.ts";
import tablesJson from "../../../../data-source/generated/unbound-ai/tables.json" with { type: "json" };
import type { Item, Move, Species, Trainer } from "../../../data/types.ts";
import { C, RADICAL_RED, TYPE_NAMES } from "./state.ts";

interface MoveExtra {
  zPower: number;
  zEffect: number;
  maxPower: number;
  effect?: string;
  power?: number;
  type?: string;
  accuracy?: number;
  pp?: number;
  secondaryEffectChance?: number;
  target?: string;
  priority?: number;
  flags?: number;
  split?: string;
}
const tables = tablesJson as unknown as {
  moveTables: Record<string, string[]>;
  abilityTables: Record<string, string[]>;
  speciesTables: Record<string, string[]>;
  moveEffectLists: Record<string, string[]>;
  abilityRatings: Record<string, number>;
  ids: { moves: Record<string, number>; abilities: Record<string, number>; items: Record<string, number>; species: Record<string, number> };
  aliases: Record<string, string>;
  moveExtra: Record<string, MoveExtra>;
  flingTable: Record<string, [number, number]>;
};

/** An alias constant (ABILITY_EVAPORATE = ABILITY_STORMDRAIN) → the name the data uses. Write ids in the port with
 * the canonical name; use canon() only on names that come from outside (scenarios). */
export const canon = (name: string) => tables.aliases[name] ?? name;

// ---------- Numeric ids (for the few places the C compares or does arithmetic with id numbers) ----------

const byNumber = (m: Record<string, number>) => {
  const r: string[] = [];
  for (const [k, v] of Object.entries(m)) r[v] ??= k;
  return r;
};
const moveNames = byNumber(tables.ids.moves);
const speciesNames = byNumber(tables.ids.species);
const itemNames = byNumber(tables.ids.items);
const abilityNames = byNumber(tables.ids.abilities);

export const moveId = (move: string) => tables.ids.moves[move] ?? 0;
export const moveById = (id: number) => moveNames[id] ?? "MOVE_NONE";
export const speciesId = (species: string) => tables.ids.species[species] ?? 0;
export const speciesById = (id: number) => speciesNames[id] ?? "SPECIES_NONE";
export const itemId = (item: string) => tables.ids.items[item] ?? 0;
export const itemById = (id: number) => itemNames[id] ?? "ITEM_NONE";
export const abilityId = (ability: string) => tables.ids.abilities[ability] ?? 0;
export const abilityById = (id: number) => abilityNames[id] ?? "ABILITY_NONE";

// ---------- Moves ----------

/** struct BattleMove */
export interface BattleMove {
  effect: string;
  power: number;
  type: string;
  accuracy: number;
  pp: number;
  secondaryEffectChance: number;
  /** MOVE_TARGET_* bits */
  target: number;
  priority: number;
  /** FLAG_* bits (CFRU's own byte: contact, protect, magic coat, snatch, mirror move, king's rock, triage). */
  flags: number;
  z_move_power: number;
  /** SPLIT_* */
  split: number;
  /** Z_EFFECT_* */
  z_move_effect: number;
}

const typeName = (t: string) => {
  // "TYPE_FIRE" → "Fire" (Z-Move / Max Move entries come from the C table).
  if (!t.startsWith("TYPE_")) return t;
  const n = C[t];
  return typeof n === "number" && TYPE_NAMES[n] ? TYPE_NAMES[n] : t.slice(5, 6) + t.slice(6).toLowerCase();
};
const SPLITS: Record<string, number> = { Physical: C.SPLIT_PHYSICAL, Special: C.SPLIT_SPECIAL, Status: C.SPLIT_STATUS };
const flagBits = (flags: string[]) => flags.reduce((b, f) => b | (typeof C[f] === "number" ? C[f] : 0), 0);

const NONE_MOVE: BattleMove = {
  effect: "EFFECT_HIT", power: 0, type: "Normal", accuracy: 0, pp: 0, secondaryEffectChance: 0, target: 0,
  priority: 0, flags: 0, z_move_power: 0, split: C.SPLIT_PHYSICAL, z_move_effect: 0,
};
/** Radical Red puts these moves on effect numbers CFRU leaves blank (EFFECT_BLANK_xxx); read them as CFRU's effect
 * for the move (Dark Hole and Sappy Seed keep theirs: no CFRU equivalent). */
const RR_BLANK_EFFECT_MOVES: Record<string, string> = {
  MOVE_EXPANDINGFORCE: "EFFECT_HIT", MOVE_GRASSYGLIDE: "EFFECT_HIT", MOVE_RISINGVOLTAGE: "EFFECT_HIT",
  MOVE_POLTERGEIST: "EFFECT_POLTERGEIST",
};
const moveCache = new Map<string, BattleMove>();
/** gBattleMoves[move]. Unknown moves read as MOVE_NONE's entry. Treat the result as read-only. */
export function gBattleMoves(move: string): BattleMove {
  let m = moveCache.get(move);
  if (m) return m;
  const d = movesData[move];
  const x = tables.moveExtra[move];
  if (d) {
    m = {
      effect: RADICAL_RED() ? (RR_BLANK_EFFECT_MOVES[move] ?? d.effect) : d.effect, power: d.power, type: d.type, accuracy: d.accuracy, pp: d.pp,
      secondaryEffectChance: d.secondaryEffectChance, target: C[d.target] ?? 0, priority: d.priority,
      flags: flagBits(d.flags), z_move_power: x?.zPower ?? 0, split: SPLITS[d.category] ?? C.SPLIT_PHYSICAL,
      z_move_effect: x?.zEffect ?? 0,
    };
  } else if (x && x.effect !== undefined) {
    m = {
      effect: x.effect, power: x.power ?? 0, type: typeName(x.type ?? "TYPE_NORMAL"), accuracy: x.accuracy ?? 0,
      pp: x.pp ?? 0, secondaryEffectChance: x.secondaryEffectChance ?? 0, target: C[x.target ?? ""] ?? 0,
      priority: x.priority ?? 0, flags: x.flags ?? 0, z_move_power: x.zPower, split: C[x.split ?? ""] ?? 0,
      z_move_effect: x.zEffect,
    };
  } else m = NONE_MOVE;
  moveCache.set(move, m);
  return m;
}
/** gDynamaxMovePowers[move] */
export const gDynamaxMovePowers = (move: string) => tables.moveExtra[move]?.maxPower ?? 0;
/** The shared Move record (name, category...) for UI-facing code; undefined for Z-Moves / Max Moves. */
export const moveData = (move: string): Move | undefined => movesData[move];

// ---------- Special move / ability / species flags ----------

function flagLookup(lists: Record<string, string[]>) {
  const sets = Object.fromEntries(Object.entries(lists).map(([k, v]) => [k, new Set(v.map(canon))]));
  const cache = new Map<string, Record<string, boolean>>();
  return (id: string): Record<string, boolean> => {
    let r = cache.get(id);
    if (!r) {
      r = {};
      for (const [k, s] of Object.entries(sets)) r[k] = s.has(id);
      cache.set(id, r);
    }
    return r;
  };
}
const cfruMoveFlags = flagLookup(tables.moveTables);
/** Radical Red: the move tables its data carries as move flags (read from the ROM by rr-calc), so its 68 new moves and
 * its own lists (e.g. which moves Sheer Force boosts) come from the game, not from CFRU's tables. */
const RR_FLAG_TABLES: [string, string][] = [
  ["FLAG_SOUND", "gSoundMoves"], ["FLAG_IRON_FIST_BOOST", "gPunchingMoves"],
  ["FLAG_SHEER_FORCE_BOOST", "gSheerForceBoostedMoves"], ["FLAG_DANCE", "gDanceMoves"], ["FLAG_POWDER", "gPowderMoves"],
  ["FLAG_BALLISTIC", "gBallBombMoves"], ["FLAG_STRONG_JAW_BOOST", "gBitingMoves"],
  ["FLAG_MEGA_LAUNCHER_BOOST", "gPulseAuraMoves"], ["FLAG_HIGH_CRIT", "gHighCriticalChanceMoves"],
  ["FLAG_ALWAYS_CRIT", "gAlwaysCriticalMoves"], ["FLAG_TWO_TO_FIVE_STRIKES", "gTwoToFiveStrikesMoves"],
  ["FLAG_TWO_STRIKES", "gTwoStrikesMoves"], ["FLAG_THAW_USER", "gMovesCanUnfreezeAttacker"],
  ["FLAG_HIT_IN_SUBSTITUTE", "gSubstituteBypassMoves"], ["FLAG_DMG_MINIMIZE", "gAlwaysHitWhenMinimizedMoves"],
  ["FLAG_STAT_STAGES_IGNORED", "gIgnoreStatChangesMoves"], ["FLAG_TARGET_ABILITY_IGNORED", "gMoldBreakerMoves"],
];
let rrFlagsSeen: boolean | undefined;
/** Whether the installed move data carries Radical Red's ROM flags (tests that run RR rules on Unbound's data don't). */
function dataHasRRFlags(): boolean {
  rrFlagsSeen ??= Object.values(movesData).some((m) => m.flags?.includes("FLAG_SLICING"));
  return rrFlagsSeen;
}
const rrMoveFlagCache = new Map<string, Record<string, boolean>>();
/** gSpecialMoveFlags[move].gPowderMoves etc. (the C list names). */
export function gSpecialMoveFlags(move: string): Record<string, boolean> {
  const base = cfruMoveFlags(move);
  if (!RADICAL_RED()) return base;
  const d = movesData[move];
  if (!d || !dataHasRRFlags()) return base; // Z-Moves and Max Moves keep CFRU's lists
  let r = rrMoveFlagCache.get(move);
  if (!r) {
    r = { ...base };
    for (const [flag, table] of RR_FLAG_TABLES) r[table] = d.flags.includes(flag);
    rrMoveFlagCache.set(move, r);
  }
  return r;
}
/** gSpecialAbilityFlags[ability].gMoldBreakerIgnoredAbilities etc. */
export const gSpecialAbilityFlags = flagLookup(tables.abilityTables);
/** gSpecialSpeciesFlags[species].telekinesisBan etc. */
export const gSpecialSpeciesFlags = flagLookup(tables.speciesTables);

/** The u8 move-effect lists ending in 0xFF that CheckTableForMovesEffect walks. */
export const gSetStatusMoveEffects: readonly string[] = tables.moveEffectLists.gSetStatusMoveEffects ?? [];
export const gStatLoweringMoveEffects: readonly string[] = tables.moveEffectLists.gStatLoweringMoveEffects ?? [];
export const gConfusionMoveEffects: readonly string[] = tables.moveEffectLists.gConfusionMoveEffects ?? [];
export const gMoveEffectsThatIgnoreWeaknessResistance: readonly string[] =
  tables.moveEffectLists.gMoveEffectsThatIgnoreWeaknessResistance ?? [];

/** gAbilityRatings[ability] (s8; unlisted abilities are 0). */
export const gAbilityRatings = (ability: string) => tables.abilityRatings[canon(ability)] ?? 0;

// ---------- Species ----------

/** struct BaseStats (the fields battle logic reads). */
export interface BaseStats {
  baseHP: number;
  baseAttack: number;
  baseDefense: number;
  baseSpeed: number;
  baseSpAttack: number;
  baseSpDefense: number;
  type1: string;
  type2: string;
  /** u8: 0 always male, 254 always female, 255 genderless, else the female threshold (PERCENT_FEMALE). */
  genderRatio: number;
  growthRate: number;
  ability1: string;
  ability2: string;
  hiddenAbility: string;
}

/** PERCENT_FEMALE: min(254, percent * 255 / 100), stored in a u8 (truncated). */
export const genderRatioByte = (pctFemale: number | null) =>
  pctFemale === null ? 0xff : Math.min(254, Math.trunc((pctFemale * 255) / 100));

const NONE_STATS: BaseStats = {
  baseHP: 0, baseAttack: 0, baseDefense: 0, baseSpeed: 0, baseSpAttack: 0, baseSpDefense: 0, type1: "Normal",
  type2: "Normal", genderRatio: 0xff, growthRate: 0, ability1: "ABILITY_NONE", ability2: "ABILITY_NONE",
  hiddenAbility: "ABILITY_NONE",
};
const statsCache = new Map<string, BaseStats>();
/** gBaseStats[species]. Unknown species read as SPECIES_NONE (all zero). */
export function gBaseStats(species: string): BaseStats {
  let b = statsCache.get(species);
  if (b) return b;
  const s = speciesData[species];
  if (!s) b = NONE_STATS;
  else {
    const bs = s.baseStats;
    b = {
      baseHP: bs.hp, baseAttack: bs.atk, baseDefense: bs.def, baseSpeed: bs.spe, baseSpAttack: bs.spa,
      baseSpDefense: bs.spd, type1: s.types[0], type2: s.types[1] ?? s.types[0],
      genderRatio: genderRatioByte(s.genderRatio), growthRate: C[s.growthRate] ?? 0,
      ability1: s.abilities[0] ?? "ABILITY_NONE", ability2: s.abilities[1] ?? "ABILITY_NONE",
      hiddenAbility: s.abilities[2] ?? "ABILITY_NONE",
    };
  }
  statsCache.set(species, b);
  return b;
}
/** The shared Species record (megas, forms, weight, baseSpecies...). */
export const speciesData_ = (species: string): Species | undefined => speciesData[species];
/** Mega Stone (or orb) → species for a base species; {} if it has none. */
export const megasOf = (species: string): Record<string, string> => speciesData[species]?.megas ?? {};
/** Weight in hectograms (gPokedexEntries via the data). */
export const speciesWeight = (species: string) => speciesData[species]?.weight ?? 0;

// ---------- Items ----------

/** ItemId_GetHoldEffect: "HOLD_EFFECT_X" (CFRU's ITEM_EFFECT_X), "HOLD_EFFECT_NONE" if none. */
export const ItemId_GetHoldEffect = (item: string) => itemsData[item]?.holdEffect ?? "HOLD_EFFECT_NONE";
/** ItemId_GetHoldEffectParam. As in the game's item table: type-boosting items, plates, gems and resist berries hold
 * a type id here; choice items 0/1/2 (Band/Specs/Scarf); Focus Sash is HOLD_EFFECT_FOCUS_BAND with 100 (tell it
 * apart by item); Sitrus Berry 30 (the battle code hardcodes 1/4). */
export const ItemId_GetHoldEffectParam = (item: string) => itemsData[item]?.holdEffectParam ?? 0;
/** ItemId_GetSecondaryId: a type id for plates, memories, drives, gems... */
export const ItemId_GetSecondaryId = (item: string) => itemsData[item]?.secondaryId ?? 0;
/** ItemId_GetPocket / GetPocketByItemId: POCKET_* number. */
export const ItemId_GetPocket = (item: string) => {
  const p = itemsData[item]?.pocket;
  return p ? (C[p] ?? 0) : 0;
};
export const itemData = (item: string): Item | undefined => itemsData[item];

/** gFlingTable[item]: { power, effect: MOVE_EFFECT_* }; unlisted items are {0, 0} (the C treats 0 as 30 BP). */
export const gFlingTable = (item: string) => {
  const f = tables.flingTable[item];
  // Snowball's Fling freeze is UNBOUND-only (item_tables.c): Radical Red's Snowball has no effect.
  if (RADICAL_RED() && item === "ITEM_SNOWBALL") return { power: f?.[0] ?? 0, effect: 0 };
  return { power: f?.[0] ?? 0, effect: f?.[1] ?? 0 };
};

/** gNaturalGiftTable entry for a berry, or undefined. */
export const naturalGift = (item: string) => itemsData[item]?.naturalGift;

// Vanilla FireRed's usable-item effect bytes (gItemEffectTable: bytes 0-5 = ITEM0..ITEM5 bits, then parameters) for
// the items a trainer can use in battle. The ROM holds this table; CFRU doesn't. Used when the item data has none.
const HEAL = (hp: number) => [0, 0, 0, 0, C.ITEM4_HEAL_HP, 0, hp];
const CURE = (bits: number) => [0, 0, 0, bits, 0, 0];
const ITEM_EFFECTS: Record<string, number[]> = {
  ITEM_POTION: HEAL(20),
  ITEM_SUPER_POTION: HEAL(50),
  ITEM_HYPER_POTION: HEAL(200),
  ITEM_MAX_POTION: HEAL(255),
  ITEM_FULL_RESTORE: [0, 0, 0, C.ITEM3_STATUS_ALL, C.ITEM4_HEAL_HP, 0, 255],
  ITEM_FRESH_WATER: HEAL(50),
  ITEM_SODA_POP: HEAL(60),
  ITEM_LEMONADE: HEAL(80),
  ITEM_MOOMOO_MILK: HEAL(100),
  ITEM_ENERGY_POWDER: HEAL(50),
  ITEM_ENERGY_ROOT: HEAL(200),
  ITEM_BERRY_JUICE: HEAL(20),
  ITEM_ANTIDOTE: CURE(C.ITEM3_POISON),
  ITEM_BURN_HEAL: CURE(C.ITEM3_BURN),
  ITEM_ICE_HEAL: CURE(C.ITEM3_FREEZE),
  ITEM_AWAKENING: CURE(C.ITEM3_SLEEP),
  ITEM_PARALYZE_HEAL: CURE(C.ITEM3_PARALYSIS),
  ITEM_FULL_HEAL: CURE(C.ITEM3_STATUS_ALL),
  ITEM_HEAL_POWDER: CURE(C.ITEM3_STATUS_ALL),
  ITEM_LAVA_COOKIE: CURE(C.ITEM3_STATUS_ALL),
  ITEM_X_ATTACK: [1, 0, 0, 0, 0, 0],
  ITEM_X_DEFEND: [0, 0x10, 0, 0, 0, 0],
  ITEM_X_SPEED: [0, 1, 0, 0, 0, 0],
  ITEM_X_ACCURACY: [0, 0, 0x10, 0, 0, 0],
  ITEM_X_SPECIAL: [0, 0, 1, 0, 0, 0],
  ITEM_GUARD_SPEC: [0, 0, 0, C.ITEM3_MIST, 0, 0],
  ITEM_DIRE_HIT: [0x20, 0, 0, 0, 0, 0],
};
/** gItemEffectTable[item - ITEM_POTION]: the effect bytes of a usable item, or null (the C's NULL entry). */
export const gItemEffectTable = (item: string): readonly number[] | null =>
  itemsData[item]?.effect ?? ITEM_EFFECTS[item] ?? null;

// ---------- Types ----------

/** gTypeEffectiveness[atkType][defType]: TYPE_MUL_NO_EFFECT (1), TYPE_MUL_NOT_EFFECTIVE (5) or
 * TYPE_MUL_SUPER_EFFECTIVE (20); neutral pairs aren't in the game's table and read TYPE_MUL_NO_DATA (0), as do the
 * types outside the chart (Roostless, Blank). */
export function gTypeEffectiveness(atkType: string, defType: string): number {
  const m = typeChart[atkType]?.[defType];
  if (m === undefined || m === 1) return C.TYPE_MUL_NO_DATA;
  if (m === 0) return C.TYPE_MUL_NO_EFFECT;
  return Math.round(m * 10);
}

// ---------- Trainers ----------

/** struct Trainer (the fields the AI reads). */
export interface TrainerStruct {
  aiFlags: number;
  /** 4 entries, "ITEM_NONE" when empty. */
  items: string[];
  doubleBattle: boolean;
  partySize: number;
}
const NO_TRAINER: TrainerStruct = { aiFlags: 0, items: ["ITEM_NONE", "ITEM_NONE", "ITEM_NONE", "ITEM_NONE"], doubleBattle: false, partySize: 0 };
/** gTrainers[trainer] by the data's trainer key ("" = none). */
export function gTrainers(trainer: string): TrainerStruct {
  const t = trainersData[trainer];
  if (!t) return NO_TRAINER;
  const items = [...t.items, "ITEM_NONE", "ITEM_NONE", "ITEM_NONE", "ITEM_NONE"].slice(0, 4);
  return {
    aiFlags: t.aiFlags.reduce((f, n) => (f | (C[n] ?? 0)) >>> 0, 0),
    items,
    doubleBattle: t.double,
    partySize: t.party.length,
  };
}
export const trainerData = (trainer: string): Trainer | undefined => trainersData[trainer];

// ---------- Stat stages ----------

/** gStatStageRatios[stage] = [numerator, denominator] (stage 0..12, 6 = neutral). */
export const gStatStageRatios: readonly (readonly [number, number])[] = [
  [10, 40], [10, 35], [10, 30], [10, 25], [10, 20], [10, 15], [10, 10], [15, 10], [20, 10], [25, 10], [30, 10],
  [35, 10], [40, 10],
];
