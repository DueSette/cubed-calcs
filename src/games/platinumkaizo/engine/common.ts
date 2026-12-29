// Shared lookups for the Platinum Kaizo engine: vanilla Pokémon Platinum's battle engine (pret's pokeplatinum, which
// the hack keeps but for four functions none of which touches damage or speed: see the planner's docs/ai-changes.md,
// "Overlay 16") with Platinum Kaizo's data. Our own code: the rules are the game's, the code is not copied.
//
// Every piece of game data this engine reads comes through this module (from src/data/platinumkaizo.ts), so the data
// source can be rewired here. The engine keys its rules on numbers wherever the game does (a move's battle effect id,
// its move id, an item's hold effect and parameter, a species' national dex number), so it doesn't depend on how the
// data spells its constant names; abilities are compared by name with the underscores dropped (ABILITY_SOLID_ROCK and
// ABILITY_SOLIDROCK read the same).
//
// The type chart and the hack's held-item numbers are adapted from Deriohig/kaizo-battle-planner's
// src/calc/gen4Damage.ts (MIT, © its authors), which read the item data from the hack's ROM.

import { items, meta, moves, species, type PlatinumMove } from "../../../data/platinumkaizo.ts";
import type { Item, Species } from "../../../data/types.ts";
import type { Battler, Field } from "../../../engine/battle.ts";

export { meta };

/** C integer division (operands are never negative here). */
export const div = (a: number, b: number): number => Math.trunc(a / b);
/** BattleSystem_Divide: the quotient truncated, but never 0 from a nonzero dividend. */
export const divide = (a: number, b: number): number => (a === 0 ? 0 : Math.max(1, Math.trunc(a / b)) * (a < 0 ? -1 : 1));

/** sStatStageBoosts: stage -6..+6 → [numerator, denominator]. */
export const STAT_STAGE_RATIOS: [number, number][] = [
  [10, 40], [10, 35], [10, 30], [10, 25], [10, 20], [10, 15],
  [10, 10],
  [15, 10], [20, 10], [25, 10], [30, 10], [35, 10], [40, 10],
];
export const clampStage = (s: number): number => Math.max(-6, Math.min(6, s));
/** A battler's stage for a stat, -6..+6. */
export const stageOf = (b: Battler, s: "atk" | "def" | "spa" | "spd" | "spe" | "acc" | "eva"): number => clampStage(b.stages?.[s] ?? 0);
/** stat × the ratio of a stage (-6..+6). */
export const applyStage = (stat: number, stage: number): number =>
  div(stat * STAT_STAGE_RATIOS[stage + 6][0], STAT_STAGE_RATIOS[stage + 6][1]);

/** A constant without its prefix and underscores, upper case: "ABILITY_SOLID_ROCK" → "SOLIDROCK". */
export const norm = (id: string | null | undefined): string =>
  (id ?? "").replace(/^(ABILITY|SPECIES|ITEM|MOVE)_/, "").replace(/[_\s-]/g, "").toUpperCase();

// ---------- Data ----------

/** A move as the engine reads it: the data's PlatinumMove, whose `effect` is the hack's numeric battle effect id. */
export type PkMove = PlatinumMove;
export const moveOf = (id: string): PkMove | undefined => moves[id];
export const speciesOf = (id: string): Species | undefined => species[id];
export const itemOf = (id: string | null | undefined): Item | undefined => (id ? items[id] : undefined);
export const natureStats = (): Record<string, number[]> => (meta as { natureStats: Record<string, number[]> }).natureStats;

/** The move's battle effect id in the hack (the data's `effect`, a number; a numeric string is read too). */
export function effectOf(m: PkMove): number {
  const e = m.effect;
  if (typeof e === "number") return e;
  if (typeof e === "string" && /^\d+$/.test(e)) return Number(e);
  return 0;
}
/** The move's id number (vanilla Platinum's move ids: the hack keeps them, renaming some moves). */
export const moveNum = (m: PkMove): number => m.id;
/** The side-effect chance (the data's `effectChance`, or `secondaryEffectChance`). */
export function effectChanceOf(m: PkMove): number {
  return m.effectChance ?? m.secondaryEffectChance ?? 0;
}
export function categoryOf(m: PkMove): "physical" | "special" | "status" {
  const c = String(m.category).toLowerCase();
  return c.startsWith("phys") ? "physical" : c.startsWith("spec") ? "special" : "status";
}
/** The move's range, in pokeplatinum's terms: RANGE_ADJACENT_OPPONENTS (both foes), RANGE_ALL_ADJACENT (everyone but
 *  the user) or something else. Reads the game's names, Showdown's and pret's Gen 3 ones. */
export function rangeOf(m: PkMove): "adjacentOpponents" | "allAdjacent" | "other" {
  const t = String(m.target ?? "");
  if (t === "3" || /ADJACENT_OPPONENTS|allAdjacentFoes|MOVE_TARGET_BOTH/i.test(t)) return "adjacentOpponents";
  if (t === "4" || /ALL_ADJACENT$|^allAdjacent$|FOES_AND_ALLY/i.test(t)) return "allAdjacent";
  return "other";
}

// ---------- Types ----------

/** The Gen 4 types in their game order (TYPE_NORMAL = 0 ... TYPE_DARK = 17); 9 is TYPE_MYSTERY ("???"). */
export const TYPES = [
  "Normal", "Fighting", "Flying", "Poison", "Ground", "Rock", "Bug", "Ghost", "Steel",
  "Mystery", "Fire", "Water", "Grass", "Electric", "Psychic", "Ice", "Dragon", "Dark",
] as const;
/** A type name as the engine spells it ("FIRE", "fire", "Fire" → "Fire"; "???" → "Mystery"). */
export function typeName(t: string | undefined): string {
  if (!t) return "Normal";
  if (t === "???" || /^mystery$/i.test(t)) return "Mystery";
  const s = t.replace(/^TYPE_/, "");
  return s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();
}
export const typeNum = (t: string): number => TYPES.indexOf(typeName(t) as (typeof TYPES)[number]);

/** sTypeMatchupMultipliers (battle_lib.c), in its row order: [attacking, defending, multiplier ×10]. The rows after
 *  the 0xFE marker (Normal / Fighting → Ghost) are skipped with Foresight or Scrappy. Adapted from the planner's
 *  gen4Damage.ts `CHART`. */
const CHART_NUM: [number, number, number][] = [
  [0, 5, 5], [0, 8, 5], [10, 10, 5], [10, 11, 5], [10, 12, 20], [10, 15, 20], [10, 6, 20], [10, 5, 5],
  [10, 16, 5], [10, 8, 20], [11, 10, 20], [11, 11, 5], [11, 12, 5], [11, 4, 20], [11, 5, 20], [11, 16, 5],
  [13, 11, 20], [13, 13, 5], [13, 12, 5], [13, 4, 0], [13, 2, 20], [13, 16, 5], [12, 10, 5], [12, 11, 20],
  [12, 12, 5], [12, 3, 5], [12, 4, 20], [12, 2, 5], [12, 6, 5], [12, 5, 20], [12, 16, 5], [12, 8, 5],
  [15, 11, 5], [15, 12, 20], [15, 15, 5], [15, 4, 20], [15, 2, 20], [15, 16, 20], [15, 8, 5], [15, 10, 5],
  [1, 0, 20], [1, 15, 20], [1, 3, 5], [1, 2, 5], [1, 14, 5], [1, 6, 5], [1, 5, 20], [1, 17, 20],
  [1, 8, 20], [3, 12, 20], [3, 3, 5], [3, 4, 5], [3, 5, 5], [3, 7, 5], [3, 8, 0], [4, 10, 20],
  [4, 13, 20], [4, 12, 5], [4, 3, 20], [4, 2, 0], [4, 6, 5], [4, 5, 20], [4, 8, 20], [2, 13, 5],
  [2, 12, 20], [2, 1, 20], [2, 6, 20], [2, 5, 5], [2, 8, 5], [14, 1, 20], [14, 3, 20], [14, 14, 5],
  [14, 17, 0], [14, 8, 5], [6, 10, 5], [6, 12, 20], [6, 1, 5], [6, 3, 5], [6, 2, 5], [6, 14, 20],
  [6, 7, 5], [6, 17, 20], [6, 8, 5], [5, 10, 20], [5, 15, 20], [5, 1, 5], [5, 4, 5], [5, 2, 20],
  [5, 6, 20], [5, 8, 5], [7, 0, 0], [7, 14, 20], [7, 17, 5], [7, 8, 5], [7, 7, 20], [16, 16, 20],
  [16, 8, 5], [17, 1, 5], [17, 14, 20], [17, 7, 20], [17, 17, 5], [17, 8, 5], [8, 10, 5], [8, 11, 5],
  [8, 13, 5], [8, 15, 20], [8, 5, 20], [8, 8, 5],
  [0xfe, 0xfe, 0],
  [0, 7, 0], [1, 7, 0],
];
export const TYPE_TABLE: [string, string, number][] = CHART_NUM.map(([a, d, m]) =>
  a === 0xfe ? ["Foresight", "Foresight", 0] : [TYPES[a], TYPES[d], m]);

/** A battler's two type slots (a single-typed Pokémon has the same type twice). */
export function typesOf(b: Battler): [string, string] {
  const t = b.types?.length ? b.types : (speciesOf(b.species)?.types ?? ["Normal"]);
  return [typeName(t[0]), typeName(t[1] ?? t[0])];
}
export const isOfType = (b: Battler, type: string): boolean => typesOf(b).includes(typeName(type));

/** The species' national dex number (forms share their base species'), or by its constant's name. */
export function speciesIs(b: Battler, dexNum: number, name: string): boolean {
  const sp = speciesOf(b.species);
  if (sp?.dexNum === dexNum) return true;
  const n = norm(b.species);
  return n === name || norm(sp?.baseSpecies) === name;
}

// ---------- Abilities ----------

/** The battler's ability as norm() spells it ("NONE" under Gastro Acid). */
export const abilityOf = (b: Battler): string => (b.gastroAcid ? "NONE" : norm(b.ability));
export const hasAbility = (b: Battler | undefined, ab: string): boolean => !!b && abilityOf(b) === ab;
/** Battler_IgnorableAbility: the defender has it and the attacker has no Mold Breaker. */
export const ignorable = (attacker: Battler, defender: Battler, ab: string): boolean =>
  abilityOf(attacker) !== "MOLDBREAKER" && abilityOf(defender) === ab;

// ---------- Items ----------

/** Hold effects (generated/item_hold_effects.txt: the line number less one is the value), the ones read here. */
export const H = {
  NONE: 0, GIRATINA_BOOST: 2, DIALGA_BOOST: 3, PALKIA_BOOST: 4,
  WEAKEN_SE_FIRE: 19, WEAKEN_SE_STEEL: 34, WEAKEN_NORMAL: 35,
  EVS_UP_SPEED_DOWN: 50, SOMETIMES_PRIORITY: 52, CHOICE_ATK: 55, LATI_SPECIAL: 60, CLAMPERL_SPATK: 61,
  CLAMPERL_SPDEF: 62, MAYBE_ENDURE: 65, CRITRATE_UP: 67, HP_RESTORE_GRADUAL: 69, PIKA_SPATK_UP: 71,
  HP_RESTORE_ON_DMG: 88, CHANSEY_CRITRATE_UP: 89, DITTO_DEF_UP: 90, CUBONE_ATK_UP: 91, FARFETCHD_CRITRATE_UP: 92,
  POWER_UP_PHYS: 94, POWER_UP_SPEC: 95, POWER_UP_SE: 96, HP_DRAIN_ON_ATK: 98, PSN_USER: 100, BRN_USER: 101,
  DITTO_SPEED_UP: 102, ENDURE: 103, BOOST_REPEATED: 105, SPEED_DOWN_GROUNDED: 106, PRIORITY_DOWN: 107,
  HP_RESTORE_PSN_TYPE: 109, CHOICE_SPEED: 115, DMG_USER_CONTACT_XFR: 116,
  LVLUP_ATK_EV_UP: 117, LVLUP_HP_EV_UP: 122, LEECH_BOOST: 124, CHOICE_SPATK: 125,
  ARCEUS_FIRE: 126, ARCEUS_STEEL: 141,
} as const;

/** sTypeBoostingItems (battle_lib.c): hold effect → the type it strengthens (17 type boosters, then the 16 Plates). */
export const TYPE_BOOST: Record<number, string> = {
  57: "Bug", 68: "Steel", 72: "Ground", 73: "Rock", 74: "Grass", 75: "Dark", 76: "Fighting", 77: "Electric",
  78: "Water", 79: "Flying", 80: "Poison", 81: "Ice", 82: "Ghost", 83: "Psychic", 84: "Fire", 85: "Dragon",
  86: "Normal", 126: "Fire", 127: "Water", 128: "Electric", 129: "Grass", 130: "Ice", 131: "Fighting",
  132: "Poison", 133: "Ground", 134: "Flying", 135: "Psychic", 136: "Bug", 137: "Rock", 138: "Ghost",
  139: "Dragon", 140: "Dark", 141: "Steel",
};
/** The Plates' hold effects (Judgment's type). */
export const isPlate = (effect: number): boolean => effect >= H.ARCEUS_FIRE && effect <= H.ARCEUS_STEEL;
/** The resist berries (Occa ... Babiri, hold effects 19-34) and the type each halves. */
export const RESIST_BERRY: Record<number, string> = {
  19: "Fire", 20: "Water", 21: "Electric", 22: "Grass", 23: "Ice", 24: "Fighting", 25: "Poison", 26: "Ground",
  27: "Flying", 28: "Psychic", 29: "Bug", 30: "Rock", 31: "Ghost", 32: "Dragon", 33: "Dark", 34: "Steel",
};

/** The held items whose hold effect the engine reads, by Gen 4 item number: [hold effect, parameter]. The hack's
 *  values where the planner read them from the ROM (gen4Damage.ts `ITEMS`, docs/engine-model.md: the Plates' 50 where
 *  vanilla has 20, King's Rock 11...), vanilla Platinum's elsewhere. */
const ITEM_HOLD: Record<number, [number, number]> = {
  112: [2, 20], 135: [3, 20], 136: [4, 20], // Griseous, Adamant, Lustrous Orb
  215: [50, 0], 217: [52, 20], 220: [55, 0], 225: [60, 0], 226: [61, 0], 227: [62, 0], 230: [65, 10],
  232: [67, 0], 234: [69, 16], 236: [71, 0], 253: [88, 8], 256: [89, 0], 257: [90, 0], 258: [91, 0], 259: [92, 0],
  266: [94, 10], 267: [95, 10], 268: [96, 20], 270: [98, 30], 272: [100, 0], 273: [101, 0], 274: [102, 0],
  275: [103, 0], 277: [105, 10], 278: [106, 0], 279: [107, 0], 281: [109, 16], 287: [115, 0], 288: [116, 8],
  289: [117, 0], 290: [118, 0], 291: [119, 0], 292: [120, 0], 293: [121, 0], 294: [122, 0], 296: [124, 30],
  297: [125, 0], 326: [67, 0],
  // Type boosters and incenses (+20%).
  222: [57, 20], 233: [68, 20], 237: [72, 20], 238: [73, 20], 239: [74, 20], 240: [75, 20], 241: [76, 20],
  242: [77, 20], 243: [78, 20], 244: [79, 20], 245: [80, 20], 246: [81, 20], 247: [82, 20], 248: [83, 20],
  249: [84, 20], 250: [85, 20], 251: [86, 20], 254: [78, 20], 314: [83, 20], 315: [73, 20], 317: [78, 20],
  318: [74, 20],
};
for (let i = 0; i < 17; i++) ITEM_HOLD[184 + i] = [19 + i, 0]; // Occa ... Chilan
for (let i = 0; i < 16; i++) ITEM_HOLD[298 + i] = [126 + i, 50]; // the Plates: 50 in the hack (vanilla 20)

/** Gen 4 item numbers by name (generated/items.txt), for the items above, when the data doesn't give the number. */
const ITEM_NUMBERS: Record<string, number> = {
  GRISEOUSORB: 112, ADAMANTORB: 135, LUSTROUSORB: 136, MACHOBRACE: 215, QUICKCLAW: 217, CHOICEBAND: 220,
  SOULDEW: 225, DEEPSEATOOTH: 226, DEEPSEASCALE: 227, FOCUSBAND: 230, SCOPELENS: 232, LEFTOVERS: 234,
  LIGHTBALL: 236, SHELLBELL: 253, LUCKYPUNCH: 256, METALPOWDER: 257, THICKCLUB: 258, STICK: 259, LEEK: 259,
  MUSCLEBAND: 266, WISEGLASSES: 267, EXPERTBELT: 268, LIFEORB: 270, TOXICORB: 272, FLAMEORB: 273,
  QUICKPOWDER: 274, FOCUSSASH: 275, METRONOME: 277, IRONBALL: 278, LAGGINGTAIL: 279, BLACKSLUDGE: 281,
  CHOICESCARF: 287, STICKYBARB: 288, POWERBRACER: 289, POWERBELT: 290, POWERLENS: 291, POWERBAND: 292,
  POWERANKLET: 293, POWERWEIGHT: 294, BIGROOT: 296, CHOICESPECS: 297, RAZORCLAW: 326,
  SILVERPOWDER: 222, METALCOAT: 233, SOFTSAND: 237, HARDSTONE: 238, MIRACLESEED: 239, BLACKGLASSES: 240,
  BLACKBELT: 241, MAGNET: 242, MYSTICWATER: 243, SHARPBEAK: 244, POISONBARB: 245, NEVERMELTICE: 246,
  SPELLTAG: 247, TWISTEDSPOON: 248, CHARCOAL: 249, DRAGONFANG: 250, SILKSCARF: 251, SEAINCENSE: 254,
  ODDINCENSE: 314, ROCKINCENSE: 315, WAVEINCENSE: 317, ROSEINCENSE: 318,
  OCCABERRY: 184, PASSHOBERRY: 185, WACANBERRY: 186, RINDOBERRY: 187, YACHEBERRY: 188, CHOPLEBERRY: 189,
  KEBIABERRY: 190, SHUCABERRY: 191, COBABERRY: 192, PAYAPABERRY: 193, TANGABERRY: 194, CHARTIBERRY: 195,
  KASIBBERRY: 196, HABANBERRY: 197, COLBURBERRY: 198, BABIRIBERRY: 199, CHILANBERRY: 200,
  FLAMEPLATE: 298, SPLASHPLATE: 299, ZAPPLATE: 300, MEADOWPLATE: 301, ICICLEPLATE: 302, FISTPLATE: 303,
  TOXICPLATE: 304, EARTHPLATE: 305, SKYPLATE: 306, MINDPLATE: 307, INSECTPLATE: 308, STONEPLATE: 309,
  SPOOKYPLATE: 310, DRACOPLATE: 311, DREADPLATE: 312, IRONPLATE: 313,
};

/** The item's Gen 4 number: the data's `id`, else by its name. */
export function itemNum(itemId: string | null | undefined): number {
  if (!itemId) return 0;
  const it = itemOf(itemId);
  if (it && typeof it.id === "number" && it.id > 0) return it.id;
  return ITEM_NUMBERS[norm(itemId)] ?? 0;
}

export interface Hold { effect: number; param: number }
const NO_HOLD: Hold = { effect: H.NONE, param: 0 };

/** The item's hold effect and parameter, whoever holds it (the speed-halving items read this: no Klutz check). */
export function rawHoldOf(itemId: string | null | undefined): Hold {
  if (!itemId) return NO_HOLD;
  const known = ITEM_HOLD[itemNum(itemId)];
  if (known) return { effect: known[0], param: known[1] };
  // Not one the engine knows by number: the data's hold effect, when it gives one as a number.
  const it = itemOf(itemId) as (Item & { holdEffect?: unknown }) | undefined;
  const param = typeof it?.holdEffectParam === "number" ? it.holdEffectParam : 0;
  if (it && typeof it.holdEffect === "number") return { effect: it.holdEffect, param };
  if (it && typeof it.holdEffect === "string") {
    const effect = (H as Record<string, number>)[it.holdEffect.replace(/^HOLD_EFFECT_/, "")];
    if (effect !== undefined) return { effect, param };
  }
  return NO_HOLD;
}
/** Battler_HeldItemEffect / Battler_HeldItemPower: nothing under Klutz or Embargo. */
export function holdOf(b: Battler): Hold {
  if (!b.item || b.embargo || abilityOf(b) === "KLUTZ") return NO_HOLD;
  return rawHoldOf(b.item);
}

/** ITEM_PARAM_FLING_POWER: the data's `flingPower` when it has one, else vanilla Platinum's for the items listed
 *  (by hold effect); undefined when unknown. */
export function flingPowerOf(itemId: string | null | undefined): number | undefined {
  if (!itemId) return undefined;
  const it = itemOf(itemId) as (Item & { flingPower?: number }) | undefined;
  if (typeof it?.flingPower === "number") return it.flingPower;
  const n = itemNum(itemId);
  if (n >= 149 && n <= 212) return 10; // berries
  if (n >= 298 && n <= 313) return 90; // Plates
  const byNum: Record<number, number> = {
    278: 130, 238: 100, 226: 90, 258: 90, 245: 70, 250: 70, 289: 70, 290: 70, 291: 70, 292: 70, 293: 70, 294: 70,
    215: 60, 135: 60, 136: 60, 284: 60, 285: 60, 217: 80, 326: 80, 288: 80, 244: 50, 256: 40, 282: 40,
    220: 10, 287: 10, 297: 10, 230: 10, 275: 10, 234: 10, 268: 10, 266: 10, 267: 10, 251: 10, 296: 10,
    270: 30, 281: 30, 232: 30, 253: 30, 236: 30, 272: 30, 273: 30, 249: 30, 241: 30, 240: 30, 242: 30, 243: 30,
    246: 30, 247: 30, 248: 30, 222: 30, 233: 30, 237: 30, 239: 30, 227: 30, 225: 30, 257: 10, 274: 10, 277: 30,
    279: 10, 112: 60, 259: 60,
  };
  return byNum[n];
}

// ---------- Field ----------

/** The battlers given (fainted or not). */
export const present = (xs: (Battler | undefined)[]): Battler[] => xs.filter((b): b is Battler => !!b);

/** NO_CLOUD_NINE: no Cloud Nine or Air Lock among the battlers on the field. */
export function weatherHasEffect(battlers: (Battler | undefined)[]): boolean {
  return !present(battlers).some((b) => hasAbility(b, "CLOUDNINE") || hasAbility(b, "AIRLOCK"));
}

export type Weather = "none" | "rain" | "sun" | "sand" | "hail";
/** The weather as the formulas read it: rain, sun, sand or hail (none under Cloud Nine / Air Lock). */
export function weatherOf(field: Field, battlers: (Battler | undefined)[]): Weather {
  const w = field.weather;
  if (w !== "rain" && w !== "sun" && w !== "sand" && w !== "hail") return "none";
  return weatherHasEffect(battlers) ? w : "none";
}
/** Deep fog (a Platinum weather: FIELD_CONDITION_DEEP_FOG), when it counts. */
export const fogOf = (field: Field, battlers: (Battler | undefined)[]): boolean => !!field.fog && weatherHasEffect(battlers);

/** BattlerIsGrounded: hit by Ground moves and Spikes. */
export function isGrounded(b: Battler, field: Field): boolean {
  if (field.gravity || holdOf(b).effect === H.SPEED_DOWN_GROUNDED) return true;
  return abilityOf(b) !== "LEVITATE" && !b.magnetRise && !isOfType(b, "Flying");
}
