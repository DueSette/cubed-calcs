// Shared lookups for the Unbound engine: how CFRU (Complete Fire Red Upgrade, built as Pokémon Unbound) reads
// abilities, held items, types, grounding and weather. Our own code: the rules are CFRU's, the code is not copied.
//
// Data comes from src/data/unbound.ts. Keys are CFRU's constant names (ABILITY_HUGEPOWER, MOVE_LOWKICK...), hold
// effects are written HOLD_EFFECT_X for CFRU's ITEM_EFFECT_X.

import { cfruGame, items, moves, species as allSpecies, typeChartFor } from "../../cfru/data.ts";
import type { Item, Move, Species } from "../../../data/types.ts";
import type { Battler, Field, Status } from "../../../engine/battle.ts";
import { ABILITY_TABLES, MOVE_TABLES, RR_MOLD_BREAKER_IGNORED, RR_SHEER_FORCE_MOVES, type MoveTable } from "./tables.ts";

export const NONE = "ABILITY_NONE";
export const NO_ITEM_EFFECT = "HOLD_EFFECT_NONE";

/** Integer division as the game does it (operands are never negative here). */
export const div = (a: number, b: number): number => Math.trunc(a / b);

/** gStatStageRatios: stage -6..+6 → [numerator, denominator]. */
export const STAGE_RATIOS: [number, number][] = [
  [10, 40], [10, 35], [10, 30], [10, 25], [10, 20], [10, 15],
  [10, 10],
  [15, 10], [20, 10], [25, 10], [30, 10], [35, 10], [40, 10],
];
/** APPLY_QUICK_STAT_MOD: stat × ratio of the stage (stage given as 0..12, 6 = neutral). */
export const applyStage = (stat: number, stage: number): number => {
  const s = Math.max(0, Math.min(12, stage));
  return div(stat * STAGE_RATIOS[s][0], STAGE_RATIOS[s][1]);
};
/** A battler's stage for a stat, as 0..12 (6 = neutral). */
export const stageOf = (b: Battler, s: "atk" | "def" | "spa" | "spd" | "spe" | "acc" | "eva"): number =>
  Math.max(0, Math.min(12, (b.stages?.[s] ?? 0) + 6));

// ---------- Moves ----------

export const moveOf = (id: string): Move | undefined => moves[id];

/** gSpecialMoveFlags[move].table: from the move's own flags if the data carries the table name, else our copy. */
export function inTable(moveId: string, table: MoveTable): boolean {
  const m = moves[moveId];
  if (cfruGame === "radicalred") {
    // Radical Red's data carries its ROM's move flags (FLAG_SOUND...): they replace CFRU's tables where they map.
    const flag = RR_TABLE_FLAGS[table];
    if (flag && m && dataHasRRFlags()) return m.flags.includes(flag);
    // Its own Sheer Force table (rr-calc's) for a move the data doesn't have.
    if (table === "gSheerForceBoostedMoves") return RR_SHEER_FORCE_MOVES.has(moveId);
  }
  if (m?.flags?.includes(table)) return true;
  return MOVE_TABLES[table].has(moveId);
}

/** CFRU move table → the Radical Red data's move flag for it (src/data/radicalred.ts). */
const RR_TABLE_FLAGS: Record<string, string> = {
  gSoundMoves: "FLAG_SOUND", gPunchingMoves: "FLAG_IRON_FIST_BOOST", gSheerForceBoostedMoves: "FLAG_SHEER_FORCE_BOOST",
  gDanceMoves: "FLAG_DANCE", gPowderMoves: "FLAG_POWDER", gBallBombMoves: "FLAG_BALLISTIC",
  gBitingMoves: "FLAG_STRONG_JAW_BOOST", gPulseAuraMoves: "FLAG_MEGA_LAUNCHER_BOOST",
  gHighCriticalChanceMoves: "FLAG_HIGH_CRIT", gAlwaysCriticalMoves: "FLAG_ALWAYS_CRIT",
  gTwoToFiveStrikesMoves: "FLAG_TWO_TO_FIVE_STRIKES", gTwoStrikesMoves: "FLAG_TWO_STRIKES",
  gMovesCanUnfreezeAttacker: "FLAG_THAW_USER", gSubstituteBypassMoves: "FLAG_HIT_IN_SUBSTITUTE",
  gAlwaysHitWhenMinimizedMoves: "FLAG_DMG_MINIMIZE", gIgnoreStatChangesMoves: "FLAG_STAT_STAGES_IGNORED",
  gMoldBreakerMoves: "FLAG_TARGET_ABILITY_IGNORED",
};

let rrFlagsSeen: boolean | undefined;
/** Whether the installed move data carries Radical Red's ROM flags (src/data/radicalred.ts does; tests that run RR rules
 * on Unbound's data don't). */
export function dataHasRRFlags(): boolean {
  rrFlagsSeen ??= Object.values(moves).some((m) => m.flags?.includes("FLAG_SLICING"));
  return rrFlagsSeen;
}

/** A Radical Red move flag CFRU has no table for (FLAG_SLICING, FLAG_KICK, FLAG_BONE, FLAG_WIND): from the move's
 * data when it has it, else from our list (rr-calc's). */
export function rrMoveFlag(moveId: string, flag: string, fallback: ReadonlySet<string>): boolean {
  const m = moves[moveId];
  return m && dataHasRRFlags() ? m.flags.includes(flag) : fallback.has(moveId);
}

/** CheckSoundMove */
export const isSoundMove = (moveId: string) => inTable(moveId, "gSoundMoves");

// ---------- Types ----------

/** CFRU's type numbers (include/pokemon.h). 0x12 is unused there; we read it as Fairy too, in case the data
 * numbers types like the newer decomps. */
const CFRU_TYPES: Record<number, string> = {
  0: "Normal", 1: "Fighting", 2: "Flying", 3: "Poison", 4: "Ground", 5: "Rock", 6: "Bug", 7: "Ghost", 8: "Steel",
  9: "Mystery", 10: "Fire", 11: "Water", 12: "Grass", 13: "Electric", 14: "Psychic", 15: "Ice", 16: "Dragon",
  17: "Dark", 18: "Fairy", 23: "Fairy",
};
export const typeFromNumber = (n: unknown): string | undefined =>
  typeof n === "string" ? n : typeof n === "number" ? CFRU_TYPES[n] : undefined;

/** A battler's three type slots. The third is "Blank" (TYPE_BLANK) unless set; Blank never matches anything. */
export function typesOf(b: Battler): [string, string, string] {
  const t = b.types?.length ? b.types : (allSpecies[b.species]?.types ?? ["Normal"]);
  return [t[0], t[1] ?? t[0], b.type3 ?? "Blank"];
}
export const isOfType = (b: Battler, type: string): boolean => typesOf(b).includes(type);

/** gTypeEffectiveness[attacking][defending] in CFRU's tenths: 0 = no data (normal), 1 = no effect, 5, 10, 20. */
export function typeMul(atkType: string, defType: string): number {
  const m = typeChartFor(false)[atkType]?.[defType];
  if (m === undefined || m === 1) return 0;
  if (m === 0) return 1;
  if (m === 0.5) return 5;
  if (m === 2) return 20;
  return Math.round(m * 10);
}

// ---------- Species ----------

export const speciesOf = (id: string): Species | undefined => allSpecies[id];
export const dexNum = (id: string): number => allSpecies[id]?.dexNum ?? 0;

// ---------- Items ----------

export interface Hold {
  /** HOLD_EFFECT_X, normalised to CFRU's names (see below). */
  effect: string;
  /** ITEM_QUALITY: the item's hold-effect parameter. */
  quality: number;
  /** For plates, type boosters, gems, memories, drives and resist berries: the type the parameter names. */
  type?: string;
  /** Choice items (one hold effect in CFRU): 0 Band, 1 Specs, 2 Scarf. */
  choice?: 0 | 1 | 2;
  /** Focus Sash is Focus Band with a flag (mystery2) in CFRU. */
  sash?: boolean;
}

const TYPE_POWER_NAMES: Record<string, string> = {
  HOLD_EFFECT_BUG_POWER: "Bug", HOLD_EFFECT_STEEL_POWER: "Steel", HOLD_EFFECT_GROUND_POWER: "Ground",
  HOLD_EFFECT_ROCK_POWER: "Rock", HOLD_EFFECT_GRASS_POWER: "Grass", HOLD_EFFECT_DARK_POWER: "Dark",
  HOLD_EFFECT_FIGHTING_POWER: "Fighting", HOLD_EFFECT_ELECTRIC_POWER: "Electric", HOLD_EFFECT_WATER_POWER: "Water",
  HOLD_EFFECT_FLYING_POWER: "Flying", HOLD_EFFECT_POISON_POWER: "Poison", HOLD_EFFECT_ICE_POWER: "Ice",
  HOLD_EFFECT_GHOST_POWER: "Ghost", HOLD_EFFECT_PSYCHIC_POWER: "Psychic", HOLD_EFFECT_FIRE_POWER: "Fire",
  HOLD_EFFECT_DRAGON_POWER: "Dragon", HOLD_EFFECT_NORMAL_POWER: "Normal", HOLD_EFFECT_FAIRY_POWER: "Fairy",
};
const TYPED_EFFECTS = new Set([
  "HOLD_EFFECT_PLATE", "HOLD_EFFECT_TYPE_BOOSTERS", "HOLD_EFFECT_GEM", "HOLD_EFFECT_MEMORY", "HOLD_EFFECT_DRIVE",
  "HOLD_EFFECT_WEAKNESS_BERRY", "HOLD_EFFECT_Z_CRYSTAL",
]);

/** The item's hold effect and parameter, whatever the item is (no Klutz / Embargo / Magic Room check). Also reads
 * the names the Inclement data uses (RESIST_BERRY, CHOICE_SPECS, FOCUS_SASH, GEMS, LEEK, POWER_ITEM, X_POWER). */
export function holdOfItem(itemId: string | null | undefined): Hold {
  if (!itemId) return { effect: NO_ITEM_EFFECT, quality: 0 };
  const it: Item | undefined = items[itemId];
  let effect = it?.holdEffect ?? NO_ITEM_EFFECT;
  const quality = typeof it?.holdEffectParam === "number" ? it.holdEffectParam : 0;
  const hold: Hold = { effect, quality };
  switch (effect) {
    case "HOLD_EFFECT_RESIST_BERRY":
      effect = "HOLD_EFFECT_WEAKNESS_BERRY";
      break;
    case "HOLD_EFFECT_CHOICE_SPECS":
      effect = "HOLD_EFFECT_CHOICE_BAND";
      hold.choice = 1;
      break;
    case "HOLD_EFFECT_CHOICE_SCARF":
      effect = "HOLD_EFFECT_CHOICE_BAND";
      hold.choice = 2;
      break;
    case "HOLD_EFFECT_FOCUS_SASH":
      effect = "HOLD_EFFECT_FOCUS_BAND";
      hold.sash = true;
      break;
    case "HOLD_EFFECT_GEMS":
      effect = "HOLD_EFFECT_GEM";
      break;
    case "HOLD_EFFECT_LEEK":
      effect = "HOLD_EFFECT_STICK";
      break;
    case "HOLD_EFFECT_POWER_ITEM":
      effect = "HOLD_EFFECT_MACHO_BRACE";
      break;
  }
  if (TYPE_POWER_NAMES[effect]) {
    hold.type = TYPE_POWER_NAMES[effect];
    effect = "HOLD_EFFECT_TYPE_BOOSTERS";
  }
  hold.effect = effect;
  if (effect === "HOLD_EFFECT_CHOICE_BAND" && hold.choice === undefined) {
    hold.choice = itemId === "ITEM_CHOICE_SPECS" ? 1 : itemId === "ITEM_CHOICE_SCARF" ? 2 : quality === 1 || quality === 2 ? quality : 0;
  }
  if (effect === "HOLD_EFFECT_FOCUS_BAND" && itemId === "ITEM_FOCUS_SASH") hold.sash = true;
  if (TYPED_EFFECTS.has(effect) && hold.type === undefined) {
    hold.type = typeFromNumber(it?.holdEffectParam);
    if (hold.type === undefined && typeof it?.secondaryId === "number") hold.type = typeFromNumber(it.secondaryId);
  }
  return hold;
}

export const isBerry = (itemId: string | null | undefined): boolean => {
  if (!itemId) return false;
  const p = items[itemId]?.pocket ?? "";
  return /BERR/i.test(p) || itemId.endsWith("_BERRY");
};

// ---------- The battle as one move sees it ----------

/** Who is on the field and how their abilities and items read, at one moment (one move, or the end of a turn). */
export class Scene {
  readonly field: Field;
  readonly alive: Battler[];
  private readonly ng: boolean;
  private readonly moldBreaking: boolean;
  private readonly moldBreaker?: Battler;

  /** `battlers`: everyone on the field (the attacker first when a move is being used). */
  constructor(field: Field, battlers: (Battler | undefined)[], attacker?: Battler, moveId?: string) {
    this.field = field;
    this.alive = battlers.filter((b): b is Battler => !!b && b.hp > 0);
    // Neutralizing Gas sets everyone else's ability to none while it is out (except the banned ones).
    this.ng = this.alive.some((b) => !b.gastroAcid && b.ability === "ABILITY_NEUTRALIZINGGAS");
    // Mold Breaker (or a move that acts like it) blanks the breakable abilities of everyone but the user for the move.
    this.moldBreaker = attacker;
    this.moldBreaking = !!attacker && !!moveId && (this.ability(attacker, true) === "ABILITY_MOLDBREAKER" || inTable(moveId, "gMoldBreakerMoves"));
  }

  /** ABILITY(bank): the ability as the battle code reads it. */
  ability(b: Battler, ignoreMoldBreaker = false): string {
    if (b.gastroAcid) return NONE;
    if (this.ng && !ABILITY_TABLES.gNeutralizingGasBannedAbilities.has(b.ability)) return NONE;
    if (!ignoreMoldBreaker && this.moldBreaking && b !== this.moldBreaker &&
        (ABILITY_TABLES.gMoldBreakerIgnoredAbilities.has(b.ability) ||
         (cfruGame === "radicalred" && RR_MOLD_BREAKER_IGNORED.has(b.ability)))) return NONE;
    return b.ability;
  }

  /** ABILITY_ON_FIELD: an alive battler has it. */
  onField(ability: string): boolean {
    return this.alive.some((b) => this.ability(b) === ability);
  }

  /** WEATHER_HAS_EFFECT: no Cloud Nine (or Air Lock, which CFRU merges into it) on the field. */
  get weatherHasEffect(): boolean {
    return !this.alive.some((b) => this.ability(b) === "ABILITY_CLOUDNINE");
  }

  /** ITEM_EFFECT(bank): nothing under Klutz, Embargo or Magic Room. */
  hold(b: Battler): Hold {
    if (this.ability(b) === "ABILITY_KLUTZ" || b.embargo || this.field.magicRoom) return { effect: NO_ITEM_EFFECT, quality: 0 };
    return holdOfItem(b.item);
  }
  holdEffect(b: Battler): string {
    return this.hold(b).effect;
  }

  // gBattleWeather bits
  get rain() { return this.field.weather === "rain"; }
  get sun() { return this.field.weather === "sun"; }
  get sand() { return this.field.weather === "sand"; }
  get hail() { return this.field.weather === "hail"; }
  get strongWinds() { return this.field.weather === "strongWinds"; }
  get fog() { return !!this.field.fog; }
  get primalRain() { return this.rain && this.field.weatherSource === "primal"; }
  get primalSun() { return this.sun && this.field.weatherSource === "primal"; }
  get primalSand() { return this.sand && this.field.weatherSource === "primal"; }
  /** WEATHER_ANY: any weather at all (fog and strong winds included). */
  get anyWeather() { return this.field.weather !== "none" || this.fog; }

  /** ItemEffectIgnoresSunAndRain */
  umbrella(b: Battler): boolean {
    return this.holdEffect(b) === "HOLD_EFFECT_UTILITY_UMBRELLA";
  }

  /** IsFloatingWithMagnetism: only in Unbound's "Magnet Rise battles", which we don't model. */
  floatingWithMagnetism(_b: Battler): boolean {
    return false;
  }

  /** CheckGrounding */
  grounded(b: Battler): boolean {
    // Quirk: a Pokémon underground or underwater counts as in the air, like one in the sky.
    if (b.underground || b.underwater || b.onAir) return false;
    if (this.field.gravity || this.holdEffect(b) === "HOLD_EFFECT_IRON_BALL" || b.smackedDown || b.rooted) return true;
    if (b.magnetRise || b.telekinesis) return false;
    if (this.holdEffect(b) === "HOLD_EFFECT_AIR_BALLOON") return false;
    if (this.ability(b) === "ABILITY_LEVITATE") return false;
    if (this.floatingWithMagnetism(b)) return false;
    if (isOfType(b, "Flying")) return false;
    return true;
  }

  /** IsAffectedByElectricTerrain (also used for Terrain Pulse's type) */
  touchesTerrain(b: Battler): boolean {
    return this.grounded(b) || this.floatingWithMagnetism(b);
  }
}

export const hasStatus = (s: Status) => s !== "none";
export const isPoisoned = (s: Status) => s === "psn" || s === "tox";

/** CanTransferItem: whether the item can leave this species (Knock Off's boost, Fling). */
export function canTransferItem(speciesId: string, itemId: string | null): boolean {
  if (!itemId) return false;
  if (/^ITEM_.*_MAIL$/.test(itemId)) return false;
  const h = holdOfItem(itemId);
  const dex = dexNum(speciesId);
  const sp = speciesOf(speciesId);
  switch (h.effect) {
    case "HOLD_EFFECT_Z_CRYSTAL":
      return false;
    case "HOLD_EFFECT_GRISEOUS_ORB":
      return dex !== 487;
    case "HOLD_EFFECT_PLATE":
      return dex !== 493;
    case "HOLD_EFFECT_MEMORY":
      return dex !== 773;
    case "HOLD_EFFECT_DRIVE":
      return dex !== 649;
    case "HOLD_EFFECT_RUSTED_SWORD":
      return dex !== 888;
    case "HOLD_EFFECT_RUSTED_SHIELD":
      return dex !== 889;
    case "HOLD_EFFECT_MEGA_STONE": {
      // Not from a Pokémon that mega evolves with it, nor from a Mega.
      if (sp?.megas && itemId in sp.megas) return false;
      if (/_MEGA(_|$)/.test(speciesId) || /^Mega/.test(sp?.form ?? "")) return false;
      return true;
    }
    case "HOLD_EFFECT_PRIMAL_ORB":
      // Not from Kyogre / Groudon (or their primal forms).
      return !(dex === 382 || dex === 383);
  }
  return true;
}
