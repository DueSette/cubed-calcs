// The battle helpers the Platinum AI calls (battle_lib.c, as the vanilla game the hack keeps runs them): abilities and
// held items as the battle sees them, the type chart (BattleSystem_ApplyTypeChart, BattleSystem_CalcEffectiveness,
// BattleSystem_TypeMatchupMultiplier), the damage formula (BattleSystem_CalcMoveDamage), the AI's own estimate
// (TrainerAI_CalcDamage / TrainerAI_CalcAllDamage), the variable move types, the speed comparison and the invalid-move
// check. Our own code: the rules are pret/pokeplatinum's, read and rewritten; nothing is copied. Where the planner
// (Deriohig/kaizo-battle-planner, MIT) settled a detail, its file is named.
//
// Vanilla bugs kept, each marked "Bug:" below:
// - TrainerAI_CalcDamage switches on the move's number, so in the hack Triple Axel (149, Psywave's) is estimated as
//   Psywave (level × (Random() % 11 + 5) / 10) and Bulldoze (222, Magnitude's) with a random Magnitude power (the
//   planner's docs/ai-changes.md, "Move IDs that the AI's damage estimate treats specially");
// - MoveIsOnDamagingTurn treats Fire Fang's effect as a charge move, so it never fails on Wonder Guard;
// - ApplyTypeChart only marks super / not very effective for moves with power (status moves read as neutral);
// - Gyro Ball reads battleCtx->monSpeedValues, the last speeds a speed comparison wrote (see compareSpeed).

import { modProb } from "../../../ai/rng.ts";
import { K, SCRIPT, TYPE_NORMAL, TYPE_SLOT_9, itemData, k, moveData, speciesIdOf } from "./data.ts";
import { splitRoll } from "./lazy.ts";
import { G, LEARNED_MOVES_MAX, div, partnerOf, sideOf, u16, type PartyMon, type Stats6 } from "./state.ts";

// ---------- Constants ----------

const A = (n: string) => k(`ABILITY_${n}`);
const H = (n: string) => K[`HOLD_EFFECT_${n}`] ?? -1;
const E = (n: string) => K[`BATTLE_EFFECT_${n}`] ?? -1;
const M = (n: string) => K[`MOVE_${n}`] ?? -1;
const T = (n: string) => k(`TYPE_${n}`);

export const MOVE_STATUS_SUPER_EFFECTIVE = k("MOVE_STATUS_SUPER_EFFECTIVE");
export const MOVE_STATUS_NOT_VERY_EFFECTIVE = k("MOVE_STATUS_NOT_VERY_EFFECTIVE");
export const MOVE_STATUS_INEFFECTIVE = k("MOVE_STATUS_INEFFECTIVE");
const MOVE_STATUS_LEVITATED = k("MOVE_STATUS_LEVITATED");
const MOVE_STATUS_MAGNET_RISE = k("MOVE_STATUS_MAGNET_RISE");
const MOVE_STATUS_WONDER_GUARD = k("MOVE_STATUS_WONDER_GUARD");
export const MOVE_STATUS_IMMUNE = MOVE_STATUS_INEFFECTIVE | MOVE_STATUS_WONDER_GUARD | MOVE_STATUS_LEVITATED | MOVE_STATUS_MAGNET_RISE;
const BASIC_EFFECTIVENESS = MOVE_STATUS_SUPER_EFFECTIVE | MOVE_STATUS_NOT_VERY_EFFECTIVE;

const TYPE_MULTI_IMMUNE = 0;
const TYPE_MULTI_NOT_VERY_EFF = 5;
const TYPE_MULTI_SUPER_EFF = 20;

const FIELD_RAIN = K.FIELD_CONDITION_RAINING;
const FIELD_SAND = K.FIELD_CONDITION_SANDSTORM;
const FIELD_SUN = K.FIELD_CONDITION_SUNNY;
const FIELD_HAIL = K.FIELD_CONDITION_HAILING;
const FIELD_FOG = K.FIELD_CONDITION_DEEP_FOG;
const FIELD_WEATHER = K.FIELD_CONDITION_WEATHER;
const FIELD_GRAVITY = K.FIELD_CONDITION_GRAVITY;
const FIELD_TRICK_ROOM = K.FIELD_CONDITION_TRICK_ROOM;
const FIELD_SOLAR_DOWN = FIELD_RAIN | FIELD_SAND | FIELD_HAIL | FIELD_FOG;

const BATTLE_TYPE_DOUBLES = K.BATTLE_TYPE_DOUBLES;
const BATTLE_TYPE_FRONTIER = K.BATTLE_TYPE_FRONTIER;
const CLASS_PHYSICAL = K.CLASS_PHYSICAL;
const CLASS_SPECIAL = K.CLASS_SPECIAL;
const GENDER_NONE = K.GENDER_NONE;

const MOVE_EFFECT_ABILITY_SUPPRESSED = K.MOVE_EFFECT_ABILITY_SUPPRESSED;
const MOVE_EFFECT_INGRAIN = K.MOVE_EFFECT_INGRAIN;
const MOVE_EFFECT_MIRACLE_EYE = K.MOVE_EFFECT_MIRACLE_EYE;
const MOVE_EFFECT_CHARGE = K.MOVE_EFFECT_CHARGE;
const MOVE_EFFECT_MUD_SPORT = K.MOVE_EFFECT_MUD_SPORT;
const MOVE_EFFECT_WATER_SPORT = K.MOVE_EFFECT_WATER_SPORT;
const MOVE_EFFECT_IMPRISON = K.MOVE_EFFECT_IMPRISON;
const VOLATILE_FORESIGHT = K.VOLATILE_CONDITION_FORESIGHT;
const VOLATILE_TORMENT = K.VOLATILE_CONDITION_TORMENT;
const VOLATILE_TRANSFORM = K.VOLATILE_CONDITION_TRANSFORM;
const MON_CONDITION_ANY = K.MON_CONDITION_ANY;
const MON_CONDITION_PARALYSIS = K.MON_CONDITION_PARALYSIS;
const MON_CONDITION_BURN = K.MON_CONDITION_BURN;
const SIDE_REFLECT = K.SIDE_CONDITION_REFLECT;
const SIDE_LIGHT_SCREEN = K.SIDE_CONDITION_LIGHT_SCREEN;
const SIDE_TAILWIND = K.SIDE_CONDITION_TAILWIND;
const RANGE_ADJACENT_OPPONENTS = K.RANGE_ADJACENT_OPPONENTS;
const RANGE_ALL_ADJACENT = K.RANGE_ALL_ADJACENT;

/** sStatStageBoosts (numerator, denominator), stages 0..12. */
const STAGE: [number, number][] = [
  [10, 40], [10, 35], [10, 30], [10, 25], [10, 20], [10, 15], [10, 10], [15, 10], [20, 10], [25, 10], [30, 10], [35, 10], [40, 10],
];

// ---------- Abilities, items, types ----------

/** Battler_Ability */
export function battlerAbility(b: number): number {
  const m = G.battleMons[b];
  if (m.moveEffectsMask & MOVE_EFFECT_ABILITY_SUPPRESSED && m.ability !== A("MULTITYPE")) return 0;
  if (G.fieldConditionsMask & FIELD_GRAVITY && m.ability === A("LEVITATE")) return 0;
  if (m.moveEffectsMask & MOVE_EFFECT_INGRAIN && m.ability === A("LEVITATE")) return 0;
  return m.ability;
}
/** Battler_HeldItem: none under Klutz or Embargo. */
export function battlerHeldItem(b: number): number {
  if (battlerAbility(b) === A("KLUTZ")) return 0;
  if (G.battleMons[b].moveEffectsData.embargoTurns) return 0;
  return G.battleMons[b].heldItem;
}
export const heldItemEffect = (b: number): number => itemData(battlerHeldItem(b)).holdEffect;
export const heldItemPower = (b: number): number => itemData(battlerHeldItem(b)).param;

/** Hold effect of a Plate → its type (Judgment, Multitype), else Normal. */
const PLATE_TYPES: [string, string][] = [
  ["FIGHTING", "FIGHTING"], ["FLYING", "FLYING"], ["POISON", "POISON"], ["GROUND", "GROUND"], ["ROCK", "ROCK"],
  ["BUG", "BUG"], ["GHOST", "GHOST"], ["STEEL", "STEEL"], ["FIRE", "FIRE"], ["WATER", "WATER"], ["GRASS", "GRASS"],
  ["ELECTRIC", "ELECTRIC"], ["PSYCHIC", "PSYCHIC"], ["ICE", "ICE"], ["DRAGON", "DRAGON"], ["DARK", "DARK"],
];
const PLATE_TYPE = new Map(PLATE_TYPES.map(([h, t]) => [H(`ARCEUS_${h}`), T(t)]));
export const plateType = (holdEffect: number): number => PLATE_TYPE.get(holdEffect) ?? TYPE_NORMAL;

/** BattleMon_Get(TYPE_1 / TYPE_2): Battler_MonType (Arceus with Multitype takes its Plate's type). */
export function battlerType(b: number, which: 1 | 2): number {
  const m = G.battleMons[b];
  if (m.speciesId === K.SPECIES_ARCEUS && m.ability === A("MULTITYPE")) return plateType(itemData(m.heldItem).holdEffect);
  return which === 1 ? m.type1 : m.type2;
}
/** MON_HAS_TYPE */
export const monHasType = (b: number, t: number): boolean => battlerType(b, 1) === t || battlerType(b, 2) === t;

export const COUNT_ALL_BATTLERS_OUR_SIDE = 0;
export const COUNT_ALIVE_BATTLERS_OUR_SIDE = 1;
export const COUNT_ALL_BATTLERS_THEIR_SIDE = 2;
export const COUNT_ALIVE_BATTLERS = 3;
export const COUNT_ALL_BATTLERS_EXCEPT_ME = 4;
/** BattleSystem_CountAbility (the modes the AI's code reaches). */
export function countAbility(mode: number, battler: number, ability: number): number {
  let n = 0;
  for (let i = 0; i < G.maxBattlers; i++) {
    const has = battlerAbility(i) === ability;
    const alive = G.battleMons[i].curHP !== 0;
    const ours = sideOf(i) === sideOf(battler);
    switch (mode) {
      case COUNT_ALL_BATTLERS_OUR_SIDE: if (ours && has) n++; break;
      case COUNT_ALIVE_BATTLERS_OUR_SIDE: if (ours && alive && has) n++; break;
      case COUNT_ALL_BATTLERS_THEIR_SIDE: if (!ours && has) n++; break;
      case COUNT_ALIVE_BATTLERS: if (has && alive) n++; break;
      case COUNT_ALL_BATTLERS_EXCEPT_ME: if (i !== battler && has) n++; break;
    }
  }
  return n;
}
/** NO_CLOUD_NINE: no living battler has Cloud Nine or Air Lock (the planner's lib/battler.ts reads it so). */
export const noCloudNine = (): boolean =>
  countAbility(COUNT_ALIVE_BATTLERS, 0, A("CLOUD_NINE")) === 0 && countAbility(COUNT_ALIVE_BATTLERS, 0, A("AIR_LOCK")) === 0;
export const weatherIs = (mask: number): boolean => (G.fieldConditionsMask & mask) !== 0;
export const WEATHER = { rain: FIELD_RAIN, sand: FIELD_SAND, sun: FIELD_SUN, hail: FIELD_HAIL, fog: FIELD_FOG };

/** Battler_IgnorableAbility (Mold Breaker's message flag isn't modelled: the AI's estimate never shows it). */
export function ignorableAbility(att: number, def: number, ability: number): boolean {
  if (battlerAbility(att) !== A("MOLD_BREAKER")) return battlerAbility(def) === ability;
  return false;
}

/** BattleSystem_CountAliveBattlers */
function countAliveBattlers(sameSide: boolean, defender: number): number {
  let n = 0;
  for (let i = 0; i < G.maxBattlers; i++) {
    if (!G.battleMons[i].curHP) continue;
    if (sameSide ? sideOf(i) === sideOf(defender) : i !== defender) n++;
  }
  return n;
}
function anyBattlerWithMoveEffect(mask: number): boolean {
  for (let i = 0; i < G.maxBattlers; i++) if (G.battleMons[i].moveEffectsMask & mask) return true;
  return false;
}

// ---------- Type chart ----------

const CHART = SCRIPT.typeChart;

/** MoveIsOnDamagingTurn: the charge moves count as not hitting yet (SYSCTL_LAST_OF_MULTI_TURN is clear when the AI
 *  thinks). Bug: Fire Fang's effect is in the list. */
const CHARGE_EFFECTS = new Set(
  ["BIDE", "CHARGE_TURN_HIGH_CRIT", "CHARGE_TURN_HIGH_CRIT_FLINCH", "CHARGE_TURN_DEF_UP", "SKIP_CHARGE_TURN_IN_SUN",
    "FLY", "DIVE", "DIG", "BOUNCE", "FLINCH_BURN_HIT"].map(E),
);
const moveIsOnDamagingTurn = (move: number): boolean => !CHARGE_EFFECTS.has(moveData(move).effect);

function basicTypeMulApplies(def: number, entry: number[]): boolean {
  const itemEffect = heldItemEffect(def);
  const m = G.battleMons[def];
  let ok = true;
  if ((itemEffect === H("SPEED_DOWN_GROUNDED") || m.moveEffectsMask & MOVE_EFFECT_INGRAIN) && entry[1] === T("FLYING") && entry[2] === TYPE_MULTI_IMMUNE) ok = false;
  // turnFlags.roosting: never set when the AI thinks (the turn hasn't started).
  if (G.fieldConditionsMask & FIELD_GRAVITY && entry[1] === T("FLYING") && entry[2] === TYPE_MULTI_IMMUNE) ok = false;
  if (m.moveEffectsMask & MOVE_EFFECT_MIRACLE_EYE && entry[1] === T("DARK") && entry[2] === TYPE_MULTI_IMMUNE) ok = false;
  return ok;
}
function applyTypeMultiplier(mul: number, damage: number, update: boolean, flags: { v: number }, ignoreTypes: boolean): number {
  if (!ignoreTypes && damage) damage = divide(damage * mul, 10);
  if (mul === TYPE_MULTI_IMMUNE) {
    flags.v |= MOVE_STATUS_INEFFECTIVE;
    flags.v &= ~(MOVE_STATUS_NOT_VERY_EFFECTIVE | MOVE_STATUS_SUPER_EFFECTIVE);
  } else if (mul === TYPE_MULTI_NOT_VERY_EFF && update) {
    if (flags.v & MOVE_STATUS_SUPER_EFFECTIVE) flags.v &= ~MOVE_STATUS_SUPER_EFFECTIVE;
    else flags.v |= MOVE_STATUS_NOT_VERY_EFFECTIVE;
  } else if (mul === TYPE_MULTI_SUPER_EFF && update) {
    if (flags.v & MOVE_STATUS_NOT_VERY_EFFECTIVE) flags.v &= ~MOVE_STATUS_NOT_VERY_EFFECTIVE;
    else flags.v |= MOVE_STATUS_SUPER_EFFECTIVE;
  }
  return damage;
}

/** BattleSystem_Divide: rounds toward zero but never to 0 from a non-zero value. */
export function divide(dividend: number, divisor: number): number {
  if (dividend === 0) return 0;
  const sign = dividend < 0 ? -1 : 1;
  const q = div(dividend, divisor);
  return q === 0 ? sign : q;
}

/**
 * BattleSystem_ApplyTypeChart. `inType` 0 (TYPE_NORMAL) means the move's own type. `ignoreTypes` is
 * SYSCTL_IGNORE_TYPE_CHECKS (set by the AI's estimate for fixed-damage moves). Returns the damage; `flags` gets the
 * MOVE_STATUS_* bits.
 */
export function applyTypeChart(move: number, inType: number, att: number, def: number, damage: number, flags: { v: number }, ignoreTypes = false): number {
  if (move === M("STRUGGLE")) return damage;
  const attItemEffect = heldItemEffect(att);
  const attItemPower = heldItemPower(att);
  const defItemEffect = heldItemEffect(def);
  const md = moveData(move);
  const moveType = battlerAbility(att) === A("NORMALIZE") ? TYPE_NORMAL : inType ? inType : md.type;
  const movePower = md.power;
  if (!ignoreTypes && monHasType(att, moveType)) {
    damage = battlerAbility(att) === A("ADAPTABILITY") ? damage * 2 : div(damage * 15, 10);
  }
  const dm = G.battleMons[def];
  if (ignorableAbility(att, def, A("LEVITATE")) && moveType === T("GROUND") && defItemEffect !== H("SPEED_DOWN_GROUNDED")) {
    flags.v |= MOVE_STATUS_LEVITATED;
  } else if (dm.moveEffectsData.magnetRiseTurns && !(dm.moveEffectsMask & MOVE_EFFECT_INGRAIN) && moveType === T("GROUND")
    && defItemEffect !== H("SPEED_DOWN_GROUNDED")) {
    flags.v |= MOVE_STATUS_MAGNET_RISE;
  } else {
    const t1 = battlerType(def, 1);
    const t2 = battlerType(def, 2);
    for (const entry of CHART) {
      if (entry[0] === 0xff) break;
      if (entry[0] === 0xfe) {
        if (dm.statusVolatile & VOLATILE_FORESIGHT || battlerAbility(att) === A("SCRAPPY")) break;
        continue;
      }
      if (entry[0] !== moveType) continue;
      if (entry[1] === t1 && basicTypeMulApplies(def, entry)) damage = applyTypeMultiplier(entry[2], damage, movePower !== 0, flags, ignoreTypes);
      if (entry[1] === t2 && t1 !== t2 && basicTypeMulApplies(def, entry)) damage = applyTypeMultiplier(entry[2], damage, movePower !== 0, flags, ignoreTypes);
    }
  }
  if (ignorableAbility(att, def, A("WONDER_GUARD")) && moveIsOnDamagingTurn(move)
    && (!(flags.v & MOVE_STATUS_SUPER_EFFECTIVE) || (flags.v & BASIC_EFFECTIVENESS) === BASIC_EFFECTIVENESS) && movePower) {
    flags.v |= MOVE_STATUS_WONDER_GUARD;
  } else if (!ignoreTypes) {
    // SYSCTL_IGNORE_IMMUNITIES is never set when the AI thinks.
    if (flags.v & MOVE_STATUS_SUPER_EFFECTIVE && movePower) {
      if (ignorableAbility(att, def, A("FILTER")) || ignorableAbility(att, def, A("SOLID_ROCK"))) damage = divide(damage * 3, 4);
      if (attItemEffect === H("POWER_UP_SE")) damage = div(damage * (100 + attItemPower), 100);
    }
    if (flags.v & MOVE_STATUS_NOT_VERY_EFFECTIVE && movePower && battlerAbility(att) === A("TINTED_LENS")) damage *= 2;
  } else {
    flags.v &= ~BASIC_EFFECTIVENESS;
  }
  return damage;
}

/** BattleSystem_CalcEffectiveness (for a party Pokémon, or against one): the MOVE_STATUS_* bits only. */
export function calcEffectiveness(move: number, inType: number, attAbility: number, defAbility: number, defItemEffect: number, t1: number, t2: number): number {
  let flags = 0;
  if (move === M("STRUGGLE")) return 0;
  const moveType = attAbility === A("NORMALIZE") ? TYPE_NORMAL : inType ? inType : moveData(move).type;
  const noOverride = (entry: number[]) =>
    !((defItemEffect === H("SPEED_DOWN_GROUNDED") || G.fieldConditionsMask & FIELD_GRAVITY) && entry[1] === T("FLYING") && entry[2] === TYPE_MULTI_IMMUNE);
  const upd = (mul: number) => {
    if (mul === TYPE_MULTI_IMMUNE) {
      flags |= MOVE_STATUS_INEFFECTIVE;
      flags &= ~BASIC_EFFECTIVENESS;
    } else if (mul === TYPE_MULTI_NOT_VERY_EFF) {
      if (flags & MOVE_STATUS_SUPER_EFFECTIVE) flags &= ~MOVE_STATUS_SUPER_EFFECTIVE;
      else flags |= MOVE_STATUS_NOT_VERY_EFFECTIVE;
    } else if (mul === TYPE_MULTI_SUPER_EFF) {
      if (flags & MOVE_STATUS_NOT_VERY_EFFECTIVE) flags &= ~MOVE_STATUS_NOT_VERY_EFFECTIVE;
      else flags |= MOVE_STATUS_SUPER_EFFECTIVE;
    }
  };
  if (attAbility !== A("MOLD_BREAKER") && defAbility === A("LEVITATE") && moveType === T("GROUND")
    && !(G.fieldConditionsMask & FIELD_GRAVITY) && defItemEffect !== H("SPEED_DOWN_GROUNDED")) {
    flags |= MOVE_STATUS_INEFFECTIVE;
  } else {
    for (const entry of CHART) {
      if (entry[0] === 0xff) break;
      if (entry[0] === 0xfe) {
        if (attAbility === A("SCRAPPY")) break;
        continue;
      }
      if (entry[0] !== moveType) continue;
      if (entry[1] === t1 && noOverride(entry)) upd(entry[2]);
      if (entry[1] === t2 && t1 !== t2 && noOverride(entry)) upd(entry[2]);
    }
  }
  if (attAbility !== A("MOLD_BREAKER") && defAbility === A("WONDER_GUARD") && moveIsOnDamagingTurn(move)
    && (!(flags & MOVE_STATUS_SUPER_EFFECTIVE) || (flags & BASIC_EFFECTIVENESS) === BASIC_EFFECTIVENESS)) {
    flags |= MOVE_STATUS_INEFFECTIVE;
  }
  return flags;
}

/** BattleSystem_TypeMatchupMultiplier: 40 × each matching entry / 10 (the whole table, Foresight's part too). */
export function typeMatchupMultiplier(atk: number, d1: number, d2: number): number {
  let mul = 40;
  for (const e of CHART) {
    if (e[0] === 0xff) break;
    if (e[0] !== atk) continue;
    if (e[1] === d1) mul = div(mul * e[2], 10);
    if (e[1] === d2 && d1 !== d2) mul = div(mul * e[2], 10);
  }
  return mul;
}

// ---------- Variable move types ----------

function hiddenPowerType(iv: Stats6): number {
  let t = (iv.hp & 1) | ((iv.atk & 1) << 1) | ((iv.def & 1) << 2) | ((iv.spe & 1) << 3) | ((iv.spa & 1) << 4) | ((iv.spd & 1) << 5);
  t = div(t * 15, 63) + 1;
  if (t >= TYPE_SLOT_9) t++; // TYPE_MYSTERY; TYPE_FAIRY in Renegade Platinum (the same number)
  return t;
}
/** Weather Ball's type: with no usable weather the C leaves it unassigned; we read that as Normal (the move's own). */
function weatherBallType(): number {
  let t = TYPE_NORMAL;
  if (noCloudNine() && G.fieldConditionsMask & FIELD_WEATHER) {
    if (weatherIs(FIELD_RAIN)) t = T("WATER");
    if (weatherIs(FIELD_SAND)) t = T("ROCK");
    if (weatherIs(FIELD_SUN)) t = T("FIRE");
    if (weatherIs(FIELD_HAIL)) t = T("ICE");
  }
  return t;
}
/** TrainerAI_MoveType: the type of a variable-type move, else Normal (which ApplyTypeChart reads as the move's own). */
export function aiMoveType(b: number, move: number): number {
  switch (move) {
    case M("NATURAL_GIFT"): return itemData(battlerHeldItem(b)).ngType;
    case M("JUDGMENT"): return plateType(heldItemEffect(b));
    case M("HIDDEN_POWER"): return hiddenPowerType(G.battleMons[b].ivs);
    case M("WEATHER_BALL"): return weatherBallType();
    default: return TYPE_NORMAL;
  }
}
/** Move_CalcVariableType: the same for a party Pokémon (its own item, no Klutz / Embargo check). */
export function partyMoveType(mon: PartyMon, move: number): number {
  switch (move) {
    case M("NATURAL_GIFT"): return itemData(mon.heldItem).ngType;
    case M("JUDGMENT"): return plateType(itemData(mon.heldItem).holdEffect);
    case M("HIDDEN_POWER"): return hiddenPowerType(mon.ivs);
    case M("WEATHER_BALL"): return weatherBallType();
    default: return TYPE_NORMAL;
  }
}

// ---------- The damage formula ----------

const TYPE_BOOSTING: [number, number][] = [
  ...["BUG", "STEEL", "GROUND", "ROCK", "GRASS", "DARK", "FIGHT:FIGHTING", "ELECTRIC", "WATER", "FLYING", "POISON", "ICE",
    "GHOST", "PSYCHIC", "FIRE", "DRAGON", "NORMAL"].map((s): [number, number] => {
    const [h, t] = s.split(":");
    return [H(`STRENGTHEN_${h}`), T(t ?? h)];
  }),
  ...PLATE_TYPES.map(([h, t]): [number, number] => [H(`ARCEUS_${h}`), T(t)]),
];
const PUNCHING = new Set(
  ["ICE_PUNCH", "FIRE_PUNCH", "THUNDER_PUNCH", "MACH_PUNCH", "FOCUS_PUNCH", "DIZZY_PUNCH", "DYNAMIC_PUNCH", "HAMMER_ARM",
    "MEGA_PUNCH", "COMET_PUNCH", "METEOR_MASH", "SHADOW_PUNCH", "DRAIN_PUNCH", "BULLET_PUNCH", "SKY_UPPERCUT"].map(M),
);
const SP = (n: string) => K[`SPECIES_${n}`] ?? -1;

const clampStage = (s: number): number => Math.max(-6, Math.min(6, s));

/**
 * BattleSystem_CalcMoveDamage with criticalMul 1 (the AI's and the post-KO switch's use): the damage before the type
 * chart, STAB and the random roll. `inPower` 0 means the move's power, `inType` 0 its type.
 */
export function calcMoveDamage(move: number, sideConditions: number, fieldConditions: number, inPower: number, inType: number, att: number, def: number): number {
  const am = G.battleMons[att];
  const dm = G.battleMons[def];
  const md = moveData(move);
  let attackStat = am.attack;
  let defenseStat = dm.defense;
  let spAttackStat = am.spAttack;
  let spDefenseStat = dm.spDefense;
  let attackStage = am.statBoosts[1] - 6;
  let defenseStage = dm.statBoosts[2] - 6;
  let spAttackStage = am.statBoosts[4] - 6;
  let spDefenseStage = dm.statBoosts[5] - 6;
  const level = am.level;
  const aAbility = battlerAbility(att);
  const aItem = itemData(battlerHeldItem(att));
  const dItem = itemData(battlerHeldItem(def));
  let movePower = u16(inPower === 0 ? md.power : inPower);
  const moveType = aAbility === A("NORMALIZE") ? TYPE_NORMAL : inType === TYPE_NORMAL ? md.type : inType & 0x3f;
  // battleCtx->powerMul is 10 outside a move's execution.
  if (am.moveEffectsMask & MOVE_EFFECT_CHARGE && moveType === T("ELECTRIC")) movePower = u16(movePower * 2);
  // turnFlags.helpingHand: never set when the AI thinks.
  if (aAbility === A("TECHNICIAN") && move !== M("STRUGGLE") && movePower <= 60) movePower = u16(div(movePower * 15, 10));
  const moveClass = md.class;
  if (aAbility === A("HUGE_POWER") || aAbility === A("PURE_POWER")) attackStat = u16(attackStat * 2);
  if (aAbility === A("SLOW_START") && G.totalTurns - am.moveEffectsData.slowStartTurnNumber < 5) attackStat = div(attackStat, 2);
  for (const [he, t] of TYPE_BOOSTING) {
    if (aItem.holdEffect === he && moveType === t) {
      movePower = u16(div(movePower * (100 + aItem.param), 100));
      break;
    }
  }
  if (aItem.holdEffect === H("CHOICE_ATK")) attackStat = u16(div(attackStat * 150, 100));
  if (aItem.holdEffect === H("CHOICE_SPATK")) spAttackStat = u16(div(spAttackStat * 150, 100));
  const frontier = (G.battleType & BATTLE_TYPE_FRONTIER) !== 0;
  if (aItem.holdEffect === H("LATI_SPECIAL") && !frontier && (am.speciesId === SP("LATIOS") || am.speciesId === SP("LATIAS"))) spAttackStat = u16(div(spAttackStat * 150, 100));
  if (dItem.holdEffect === H("LATI_SPECIAL") && !frontier && (dm.speciesId === SP("LATIOS") || dm.speciesId === SP("LATIAS"))) spDefenseStat = u16(div(spDefenseStat * 150, 100));
  if (aItem.holdEffect === H("CLAMPERL_SPATK") && am.speciesId === SP("CLAMPERL")) spAttackStat = u16(spAttackStat * 2);
  if (dItem.holdEffect === H("CLAMPERL_SPDEF") && dm.speciesId === SP("CLAMPERL")) spDefenseStat = u16(spDefenseStat * 2);
  if (aItem.holdEffect === H("PIKA_SPATK_UP") && am.speciesId === SP("PIKACHU")) movePower = u16(movePower * 2);
  if (dItem.holdEffect === H("DITTO_DEF_UP") && dm.speciesId === SP("DITTO")) defenseStat = u16(defenseStat * 2);
  if (aItem.holdEffect === H("CUBONE_ATK_UP") && (am.speciesId === SP("CUBONE") || am.speciesId === SP("MAROWAK"))) attackStat = u16(attackStat * 2);
  if (aItem.holdEffect === H("DIALGA_BOOST") && (moveType === T("DRAGON") || moveType === T("STEEL")) && am.speciesId === SP("DIALGA")) movePower = u16(div(movePower * (100 + aItem.param), 100));
  if (aItem.holdEffect === H("PALKIA_BOOST") && (moveType === T("DRAGON") || moveType === T("WATER")) && am.speciesId === SP("PALKIA")) movePower = u16(div(movePower * (100 + aItem.param), 100));
  if (aItem.holdEffect === H("GIRATINA_BOOST") && (moveType === T("DRAGON") || moveType === T("GHOST")) && !(am.statusVolatile & VOLATILE_TRANSFORM) && am.speciesId === SP("GIRATINA")) movePower = u16(div(movePower * (100 + aItem.param), 100));
  if (aItem.holdEffect === H("POWER_UP_PHYS") && moveClass === CLASS_PHYSICAL) movePower = u16(div(movePower * (100 + aItem.param), 100));
  if (aItem.holdEffect === H("POWER_UP_SPEC") && moveClass === CLASS_SPECIAL) movePower = u16(div(movePower * (100 + aItem.param), 100));
  if (ignorableAbility(att, def, A("THICK_FAT")) && (moveType === T("FIRE") || moveType === T("ICE"))) movePower = div(movePower, 2);
  if (aAbility === A("HUSTLE")) attackStat = u16(div(attackStat * 150, 100));
  if (aAbility === A("GUTS") && am.status) attackStat = u16(div(attackStat * 150, 100));
  if (ignorableAbility(att, def, A("MARVEL_SCALE")) && dm.status) defenseStat = u16(div(defenseStat * 150, 100));
  if (aAbility === A("PLUS") && countAbility(COUNT_ALIVE_BATTLERS_OUR_SIDE, att, A("MINUS"))) spAttackStat = u16(div(spAttackStat * 150, 100));
  if (aAbility === A("MINUS") && countAbility(COUNT_ALIVE_BATTLERS_OUR_SIDE, att, A("PLUS"))) spAttackStat = u16(div(spAttackStat * 150, 100));
  if (moveType === T("ELECTRIC") && anyBattlerWithMoveEffect(MOVE_EFFECT_MUD_SPORT)) movePower = div(movePower, 2);
  if (moveType === T("FIRE") && anyBattlerWithMoveEffect(MOVE_EFFECT_WATER_SPORT)) movePower = div(movePower, 2);
  const pinch = am.curHP <= div(am.maxHP, 3);
  if (moveType === T("GRASS") && aAbility === A("OVERGROW") && pinch) movePower = u16(div(movePower * 150, 100));
  if (moveType === T("FIRE") && aAbility === A("BLAZE") && pinch) movePower = u16(div(movePower * 150, 100));
  if (moveType === T("WATER") && aAbility === A("TORRENT") && pinch) movePower = u16(div(movePower * 150, 100));
  if (moveType === T("BUG") && aAbility === A("SWARM") && pinch) movePower = u16(div(movePower * 150, 100));
  if (moveType === T("FIRE") && ignorableAbility(att, def, A("HEATPROOF"))) movePower = div(movePower, 2);
  if (moveType === T("FIRE") && ignorableAbility(att, def, A("DRY_SKIN"))) movePower = u16(div(movePower * 125, 100));
  if (aAbility === A("SIMPLE")) {
    attackStage = clampStage(attackStage * 2);
    spAttackStage = clampStage(spAttackStage * 2);
  }
  if (ignorableAbility(att, def, A("SIMPLE"))) {
    defenseStage = clampStage(defenseStage * 2);
    spDefenseStage = clampStage(spDefenseStage * 2);
  }
  if (ignorableAbility(att, def, A("UNAWARE"))) {
    attackStage = 0;
    spAttackStage = 0;
  }
  if (aAbility === A("UNAWARE")) {
    defenseStage = 0;
    spDefenseStage = 0;
  }
  attackStage += 6;
  defenseStage += 6;
  spAttackStage += 6;
  spDefenseStage += 6;
  if (aAbility === A("RIVALRY") && am.gender === dm.gender && am.gender !== GENDER_NONE && dm.gender !== GENDER_NONE) movePower = u16(div(movePower * 125, 100));
  if (aAbility === A("RIVALRY") && am.gender !== dm.gender && am.gender !== GENDER_NONE && dm.gender !== GENDER_NONE) movePower = u16(div(movePower * 75, 100));
  if (PUNCHING.has(move) && aAbility === A("IRON_FIST")) movePower = u16(div(movePower * 12, 10));
  if (noCloudNine()) {
    if (fieldConditions & FIELD_SUN && aAbility === A("SOLAR_POWER")) spAttackStat = u16(div(spAttackStat * 15, 10));
    if (fieldConditions & FIELD_SAND && (dm.type1 === T("ROCK") || dm.type2 === T("ROCK"))) spDefenseStat = u16(div(spDefenseStat * 15, 10));
    if (fieldConditions & FIELD_SUN && countAbility(COUNT_ALIVE_BATTLERS_OUR_SIDE, att, A("FLOWER_GIFT"))) attackStat = u16(div(attackStat * 15, 10));
    if (fieldConditions & FIELD_SUN && aAbility !== A("MOLD_BREAKER") && countAbility(COUNT_ALIVE_BATTLERS_OUR_SIDE, def, A("FLOWER_GIFT"))) spDefenseStat = u16(div(spDefenseStat * 15, 10));
  }
  if (md.effect === E("FAINT_SELF_HALVE_TARGET_DEFENSE")) defenseStat = div(defenseStat, 2);
  const doubles = (G.battleType & BATTLE_TYPE_DOUBLES) !== 0;
  let damage = 0;
  if (moveClass === CLASS_PHYSICAL) {
    damage = div(attackStat * STAGE[attackStage][0], STAGE[attackStage][1]);
    damage *= movePower;
    damage *= div(level * 2, 5) + 2;
    const divisor = div(defenseStat * STAGE[defenseStage][0], STAGE[defenseStage][1]);
    damage = div(damage, divisor || 1);
    damage = div(damage, 50);
    if (am.status & MON_CONDITION_BURN && aAbility !== A("GUTS")) damage = div(damage, 2);
    if (sideConditions & SIDE_REFLECT && md.effect !== E("REMOVE_SCREENS")) {
      damage = doubles && countAliveBattlers(true, def) === 2 ? div(damage * 2, 3) : div(damage, 2);
    }
  } else if (moveClass === CLASS_SPECIAL) {
    damage = div(spAttackStat * STAGE[spAttackStage][0], STAGE[spAttackStage][1]);
    damage *= movePower;
    damage *= div(level * 2, 5) + 2;
    const divisor = div(spDefenseStat * STAGE[spDefenseStage][0], STAGE[spDefenseStage][1]);
    damage = div(damage, divisor || 1);
    damage = div(damage, 50);
    if (sideConditions & SIDE_LIGHT_SCREEN && md.effect !== E("REMOVE_SCREENS")) {
      damage = doubles && countAliveBattlers(true, def) === 2 ? div(damage * 2, 3) : div(damage, 2);
    }
  }
  if (doubles && md.range === RANGE_ADJACENT_OPPONENTS && countAliveBattlers(true, def) === 2) damage = div(damage * 3, 4);
  if (doubles && md.range === RANGE_ALL_ADJACENT && countAliveBattlers(false, def) >= 2) damage = div(damage * 3, 4);
  if (noCloudNine()) {
    if (fieldConditions & FIELD_RAIN) {
      if (moveType === T("FIRE")) damage = div(damage, 2);
      else if (moveType === T("WATER")) damage = div(damage * 15, 10);
    }
    if (fieldConditions & FIELD_SOLAR_DOWN && move === M("SOLAR_BEAM")) damage = div(damage, 2);
    if (fieldConditions & FIELD_SUN) {
      if (moveType === T("FIRE")) damage = div(damage * 15, 10);
      else if (moveType === T("WATER")) damage = div(damage, 2);
    }
  }
  if (am.moveEffectsData.flashFire && moveType === T("FIRE")) damage = div(damage * 15, 10);
  return damage + 2;
}

// ---------- The AI's estimate ----------

/** A damage value with its probability (the AI's estimate can draw a random number). */
export type Dist = { v: number; p: number }[];

/** sWeightToPower (include/data/battle/weight_to_power.h; the planner's lib/damage.ts lists it): [limit, power]. */
const WEIGHT_TO_POWER: [number, number][] = [[100, 20], [250, 40], [500, 60], [1000, 80], [2000, 100]];
/** Magnitude's power by Random() % 100: [below, power]. */
const MAGNITUDE: [number, number][] = [[5, 10], [15, 30], [35, 50], [65, 70], [85, 90], [95, 110], [100, 150]];
const magnitudeDist = (() => {
  let lo = 0;
  return MAGNITUDE.map(([hi, power]) => {
    let p = 0;
    for (let j = lo; j < hi; j++) p += modProb(100, j);
    lo = hi;
    return { v: power, p };
  });
})();

/** sNoDamageCalcMoveEffects / sAltPowerMoveEffects: whether the AI estimates this move's damage at all. */
const NO_CALC = new Set(
  ["FAINT_SELF_HALVE_TARGET_DEFENSE", "RECOVER_DAMAGE_SLEEP", "CHARGE_TURN_HIGH_CRIT", "CHARGE_TURN_HIGH_CRIT_FLINCH",
    "RECHARGE_AFTER", "CHARGE_TURN_DEF_UP", "SKIP_CHARGE_TURN_IN_SUN", "SPIT_UP", "HIT_LAST_FAIL_IF_HIT",
    "LOWER_OWN_ATK_AND_DEF", "DECREASE_POWER_WITH_LESS_USER_HP", "HIT_FIRST_IF_TARGET_ATTACKING", "RECOIL_HALF"].map(E),
);
const ALT_POWER = new Set(
  ["RANDOM_POWER_BASED_ON_IVS", "POWER_BASED_ON_LOW_SPEED", "NATURAL_GIFT", "JUDGMENT", "40_DAMAGE_FLAT",
    "LEVEL_DAMAGE_FLAT", "RANDOM_DAMAGE_1_TO_150_LEVEL", "POWER_BASED_ON_FRIENDSHIP", "POWER_BASED_ON_LOW_FRIENDSHIP",
    "20_DAMAGE_FLAT", "INCREASE_POWER_WITH_WEIGHT"].map(E),
);
/** The test FlagMoveDamageScore / IfCurrentMoveKills / CheckIfHighestDamageWithPartner make on the considered move. */
export function aiEstimatesDamage(move: number): boolean {
  const md = moveData(move);
  return ALT_POWER.has(md.effect) || (md.power > 1 && !NO_CALC.has(md.effect));
}
/** TrainerAI_CalcAllDamage's per-slot test (it also skips MOVE_NONE). */
export const calcAllCounts = (move: number): boolean => {
  const md = moveData(move);
  return ALT_POWER.has(md.effect) || (move !== 0 && !NO_CALC.has(md.effect) && md.power > 1);
};

/** The speed BattleSystem_CompareBattlerSpeed computes for a battler (also what it stores in monSpeedValues). */
export function effectiveSpeed(b: number): number {
  const m = G.battleMons[b];
  const ability = battlerAbility(b);
  const itemEffect = heldItemEffect(b);
  let stage = m.statBoosts[3];
  if (ability === A("SIMPLE")) stage = Math.max(0, Math.min(12, 6 + (stage - 6) * 2));
  let speed = div(m.speed * STAGE[stage][0], STAGE[stage][1]);
  if (noCloudNine() && ((ability === A("SWIFT_SWIM") && weatherIs(FIELD_RAIN)) || (ability === A("CHLOROPHYLL") && weatherIs(FIELD_SUN)))) speed *= 2;
  // sSpeedHalvingItemEffects: read from the raw held item (no Klutz / Embargo check).
  const raw = itemData(m.heldItem).holdEffect;
  if ([H("EVS_UP_SPEED_DOWN"), H("SPEED_DOWN_GROUNDED"), H("LVLUP_HP_EV_UP"), H("LVLUP_ATK_EV_UP"), H("LVLUP_DEF_EV_UP"),
    H("LVLUP_SPEED_EV_UP"), H("LVLUP_SPATK_EV_UP"), H("LVLUP_SPDEF_EV_UP")].includes(raw)) speed = div(speed, 2);
  if (itemEffect === H("CHOICE_SPEED")) speed = div(speed * 15, 10);
  if (itemEffect === H("DITTO_SPEED_UP") && m.speciesId === SP("DITTO")) speed *= 2;
  if (ability === A("QUICK_FEET") && m.status & MON_CONDITION_ANY) speed = div(speed * 15, 10);
  else if (m.status & MON_CONDITION_PARALYSIS) speed = div(speed, 4);
  if (ability === A("SLOW_START") && G.totalTurns - m.moveEffectsData.slowStartTurnNumber < 5) speed = div(speed, 2);
  if (ability === A("UNBURDEN") && m.moveEffectsData.canUnburden && m.heldItem === 0) speed *= 2;
  if (G.sideConditionsMask[sideOf(b)] & SIDE_TAILWIND) speed *= 2;
  return speed >>> 0;
}

/**
 * TrainerAI_CalcDamage: the AI's damage estimate for `move` used by `attacker` on the AI's defender, as a distribution
 * (a single value unless the move's number draws a random one). `variance` is the roll (100 = max damage).
 */
export function aiCalcDamage(move: number, heldItem: number, ivs: Stats6, attacker: number, ability: number, embargo: number, variance: number): Dist {
  const def = G.ai.defender;
  const am = G.battleMons[attacker];
  let power = 0;
  let type = 0;
  let fixed: Dist | null = null;
  switch (move) {
    case M("NATURAL_GIFT"):
      if (ability !== A("KLUTZ") && embargo === 0) {
        power = itemData(heldItem).ngPower;
        type = power ? itemData(heldItem).ngType : TYPE_NORMAL;
      }
      break;
    case M("JUDGMENT"):
      if (ability !== A("KLUTZ") && embargo === 0) type = plateType(itemData(heldItem).holdEffect);
      break;
    case M("HIDDEN_POWER"): {
      const p = ((ivs.hp & 2) >> 1) | (ivs.atk & 2) | ((ivs.def & 2) << 1) | ((ivs.spe & 2) << 2) | ((ivs.spa & 2) << 3) | ((ivs.spd & 2) << 4);
      power = div(p * 40, 63) + 30;
      type = hiddenPowerType(ivs);
      break;
    }
    case M("GYRO_BALL"): {
      // Bug (kept): monSpeedValues are the last speeds a comparison wrote; before any this run, the current speeds.
      const ds = G.monSpeedValues[def] >= 0 ? G.monSpeedValues[def] : effectiveSpeed(def);
      const as = G.monSpeedValues[attacker] >= 0 ? G.monSpeedValues[attacker] : effectiveSpeed(attacker);
      power = Math.min(150, 1 + div(25 * ds, as || 1));
      type = TYPE_NORMAL;
      break;
    }
    case M("DRAGON_RAGE"): fixed = [{ v: 40, p: 1 }]; break;
    case M("SEISMIC_TOSS"):
    case M("NIGHT_SHADE"): fixed = [{ v: am.level, p: 1 }]; break;
    case M("PSYWAVE"):
      // Bug: by move number, so the hack's Triple Axel (149) is estimated as Psywave, one draw per estimate.
      fixed = Array.from({ length: 11 }, (_, r) => ({ v: div(am.level * (r + 5), 10), p: modProb(11, r) }));
      break;
    case M("RETURN"): power = div(am.friendship * 10, 25); type = TYPE_NORMAL; break;
    case M("FRUSTRATION"): power = div((255 - am.friendship) * 10, 25); type = TYPE_NORMAL; break;
    case M("SONIC_BOOM"): fixed = [{ v: 20, p: 1 }]; break;
    case M("LOW_KICK"):
    case M("GRASS_KNOT"): {
      const w = G.battleMons[def].weight;
      power = WEIGHT_TO_POWER.find(([lim]) => lim >= w)?.[1] ?? 120;
      break;
    }
    default: break;
  }
  const finish = (damage: number, ignoreTypes: boolean): number => {
    const flags = { v: 0 };
    damage = applyTypeChart(move, type, attacker, def, damage, flags, ignoreTypes);
    return flags.v & MOVE_STATUS_IMMUNE ? 0 : divide(damage * variance, 100);
  };
  const side = G.sideConditionsMask[sideOf(def)];
  if (move === M("MAGNITUDE")) {
    // Bug: by move number, so the hack's Bulldoze (222) gets a random Magnitude power, one draw per estimate.
    return magnitudeDist.map(({ v, p }) => ({ v: finish(calcMoveDamage(move, side, G.fieldConditionsMask, v, TYPE_NORMAL, attacker, def), false), p }));
  }
  if (fixed) return fixed.map(({ v, p }) => (v === 0
    ? { v: finish(calcMoveDamage(move, side, G.fieldConditionsMask, power, type, attacker, def), false), p }
    : { v: finish(v, true), p }));
  return [{ v: finish(calcMoveDamage(move, side, G.fieldConditionsMask, power, type, attacker, def), false), p: 1 }];
}

/** Joint distribution of several independent estimates. */
export function joint(dists: Dist[]): { vals: number[]; p: number }[] {
  let out: { vals: number[]; p: number }[] = [{ vals: [], p: 1 }];
  for (const d of dists) {
    const next: { vals: number[]; p: number }[] = [];
    for (const o of out) for (const x of d) next.push({ vals: [...o.vals, x.v], p: o.p * x.p });
    out = next;
  }
  return out;
}

/**
 * TrainerAI_CalcAllDamage: the estimate for each of `moves` (0 for one the AI doesn't estimate), as a joint
 * distribution. With `varyDamage` each slot's moveDamageRoll is read (and fixed: lazy.ts's splitRoll).
 */
export function aiCalcAllDamage(attacker: number, moves: number[], heldItem: number, ivs: Stats6, ability: number, embargo: number, varyDamage: boolean): { vals: number[]; p: number }[] {
  const dists: Dist[] = [];
  for (let i = 0; i < LEARNED_MOVES_MAX; i++) {
    const mv = moves[i] ?? 0;
    if (!calcAllCounts(mv)) {
      dists.push([{ v: 0, p: 1 }]);
      continue;
    }
    const roll = varyDamage ? splitRoll(i, (r) => r) : 100;
    dists.push(aiCalcDamage(mv, heldItem, ivs, attacker, ability, embargo, roll));
  }
  return joint(dists);
}

// ---------- Speed ----------

const quickClawPasses = (b: number, param: number): boolean => {
  // speedRand[b] % (100 / param) == 0: this turn's draw, made once per battler.
  const cached = G.quickClaw[b];
  if (cached !== undefined) return cached;
  const mod = div(100, param || 100) || 1;
  const pass = G.rng.chance(modProb(mod, 0));
  G.quickClaw[b] = pass;
  return pass;
};

/** Draws each Quick Claw holder's check for the turn up front (speedRand is one draw per battler per turn), so that
 *  every speed comparison of the turn sees the same answer. */
export function predrawQuickClaw(): void {
  for (let b = 0; b < G.maxBattlers; b++) {
    if (G.battleMons[b].curHP && heldItemEffect(b) === H("SOMETIMES_PRIORITY")) quickClawPasses(b, heldItemPower(b));
  }
}

/**
 * BattleSystem_CompareBattlerSpeed with ignoreQuickClaw TRUE (the AI's use): COMPARE_SPEED_FASTER (0), SLOWER (1) or
 * TIE (2: a tie that drew Random() & 1). Priority isn't read (no move is selected), Quick Claw and Custap still are.
 * Writes monSpeedValues.
 */
export function compareSpeed(b1: number, b2: number): number {
  const m1 = G.battleMons[b1];
  const m2 = G.battleMons[b2];
  if (m1.curHP === 0 && m2.curHP) return 1;
  if (m1.curHP && m2.curHP === 0) return 0;
  const a1 = battlerAbility(b1);
  const a2 = battlerAbility(b2);
  const s1 = effectiveSpeed(b1);
  const s2 = effectiveSpeed(b2);
  const flags = (b: number, ab: number) => {
    const he = heldItemEffect(b);
    let param = heldItemPower(b);
    let qc = false;
    if (he === H("SOMETIMES_PRIORITY")) qc = quickClawPasses(b, param);
    if (he === H("PINCH_PRIORITY")) {
      if (ab === A("GLUTTONY")) param = div(param, 2);
      if (G.battleMons[b].curHP <= div(G.battleMons[b].maxHP, param || 1)) qc = true;
    }
    return { qc, lag: he === H("PRIORITY_DOWN") };
  };
  const f1 = flags(b1, a1);
  const f2 = flags(b2, a2);
  G.monSpeedValues[b1] = s1;
  G.monSpeedValues[b2] = s2;
  const tie = () => (G.rng.chance(0.5) ? 2 : 0);
  if (f1.qc && f2.qc) return s1 < s2 ? 1 : s1 === s2 ? tie() : 0;
  if (!f1.qc && f2.qc) return 1;
  if (f1.qc && !f2.qc) return 0;
  if (f1.lag && f2.lag) return s1 > s2 ? 1 : s1 === s2 ? tie() : 0;
  if (f1.lag && !f2.lag) return 1;
  if (!f1.lag && f2.lag) return 0;
  const stall = A("STALL");
  if (a1 === stall && a2 === stall) return s1 > s2 ? 1 : s1 === s2 ? tie() : 0;
  if (a1 === stall) return 1;
  if (a2 === stall) return 0;
  if (G.fieldConditionsMask & FIELD_TRICK_ROOM) return s1 === s2 ? tie() : s1 > s2 ? 1 : 0;
  return s1 === s2 ? tie() : s1 < s2 ? 1 : 0;
}

// ---------- Invalid moves ----------

const GRAVITY_MOVES = new Set(["FLY", "BOUNCE", "JUMP_KICK", "HI_JUMP_KICK", "SPLASH", "MAGNET_RISE"].map(M));
const HEAL_BLOCK_MOVES = new Set(
  ["RECOVER", "SOFTBOILED", "REST", "MILK_DRINK", "MORNING_SUN", "SYNTHESIS", "MOONLIGHT", "SWALLOW", "HEAL_ORDER",
    "SLACK_OFF", "ROOST", "LUNAR_DANCE", "HEALING_WISH", "WISH"].map(M),
);
function imprisoned(b: number, move: number): boolean {
  let r = false;
  for (let i = 0; i < G.maxBattlers; i++) {
    if (sideOf(i) !== sideOf(b) && G.battleMons[i].moveEffectsMask & MOVE_EFFECT_IMPRISON && G.battleMons[i].moves.includes(move)) r = true;
  }
  return r;
}
/** BattleSystem_CheckInvalidMoves with CHECK_INVALID_ALL: a bit per unusable slot. */
export function checkInvalidMoves(b: number): number {
  const m = G.battleMons[b];
  const e = m.moveEffectsData;
  const itemEffect = heldItemEffect(b);
  let invalid = 0;
  for (let i = 0; i < LEARNED_MOVES_MAX; i++) {
    const mv = m.moves[i];
    if (mv === 0) invalid |= 1 << i;
    if (m.ppCur[i] === 0) invalid |= 1 << i;
    if (mv === e.disabledMove) invalid |= 1 << i;
    if (mv === G.movePrevByBattler[b] && m.statusVolatile & VOLATILE_TORMENT) invalid |= 1 << i;
    if (e.tauntedTurns && moveData(mv).power === 0) invalid |= 1 << i;
    if (imprisoned(b, mv)) invalid |= 1 << i;
    if (G.fieldConditionsMask & FIELD_GRAVITY && GRAVITY_MOVES.has(mv)) invalid |= 1 << i;
    if (e.healBlockTurns && HEAL_BLOCK_MOVES.has(mv)) invalid |= 1 << i;
    if (e.encoredMove && e.encoredMove !== mv) invalid |= 1 << i;
    if (itemEffect === H("CHOICE_ATK") || itemEffect === H("CHOICE_SPEED") || itemEffect === H("CHOICE_SPATK")) {
      if (!m.moves.includes(e.choiceLockedMove)) e.choiceLockedMove = 0;
      else if (e.choiceLockedMove && e.choiceLockedMove !== mv) invalid |= 1 << i;
    }
  }
  return invalid;
}

export { partnerOf, speciesIdOf };
