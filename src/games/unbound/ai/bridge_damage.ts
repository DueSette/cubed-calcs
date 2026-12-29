// Damage and type functions the AI calls, from CFRU's damage_calc.c (and util.c's GetMonType), built as if UNBOUND is
// defined. Names and parameters follow the C; see PORTING.md.
//
// How damage is bridged
// ---------------------
// The AI's damage functions (AI_CalcDmg, AI_CalcPartyDmg, AI_CalcMonDefDmg, SplintersDamageCalc) are ported line for
// line except for one step: CalculateBaseDamage, the ~850-line formula (base power, stats, items, abilities, screens
// ...). That step runs through the Unbound damage engine (src/games/unbound/engine, `calculateDamage`) with
// `formulaOnly` (no absorbing abilities, no fixed damage, no Parental Bond / Beat Up / Triple Kick totals) and the
// turn context the AI's FLAG_AI_CALC path uses (Magnitude 71, Present 40, Triple Kick 50 / Triple Axel 100, Pursuit
// doubled when the target is predicted to switch, no Helping Hand / Assurance / Revenge / Me First...).
//
// The engine returns the damage after STAB, type effectiveness and the critical hit, as 16 random rolls. The C does
// CalculateBaseDamage → STAB and types (AI_SpecialTypeCalc / TypeCalc / AI_TypeCalc on gBattleMoveDamage) → crit, and
// never rolls. So the top roll (100%) of a non-critical hit is exactly the C's gBattleMoveDamage after the type calc.
// TODO(port): for a critical hit the engine applies ×1.5 before STAB/types where the AI applies it after, so the
// result can differ by rounding (a point or two). The STAB/type step is the engine's (same rules as TypeCalc), not
// AI_SpecialTypeCalc's: an Illusion the AI hasn't seen through and GetAIAbility's predicted ability (e.g. a Mega's
// ability before it Mega Evolves) only affect the immunity check here, not the multiplier.
// The engine doesn't know Z-Moves and Max Moves: their damage reads 0 (TODO(port)).
//
// Radical Red (cfruGame "radicalred"): the engine applies its damage rules (see engine/damage.ts); here, the type calcs
// know Corrosion, Bone Zone, Mind's Eye and Draco Barrage (per rr-calc util.ts), the AI counts multi-hit moves as
// Radical Red's AI does (rr-calc trainer_ai.js), and VAR_GAME_DIFFICULTY (Unbound's own define) is taken as undefined.

import { cfruGame } from "../../cfru/data.ts";
import { calculateDamage } from "../engine/index.ts";
import type { Battle, Battler, Field, MoveContext, Side, Status, WeatherKind, WeatherSource, Terrain } from "../../../engine/battle.ts";
import type { DamageResult } from "../../../engine/damage.ts";
import {
  G, C, ABILITY, SPECIES, ITEM, SIDE, PARTNER, FOE, STAT_STAGE, STAT_STAGE_MAX, BATTLER_ALIVE, IS_DOUBLE_BATTLE,
  IS_BLANK_TYPE, TYPE_NAMES, gBitTable, idiv, STAT_DEF, STAT_SPDEF, STAT_ATK, STAT_SPATK, STAT_SPEED, STAT_ACC,
  STAT_EVASION, B_SIDE_PLAYER, emptyDamageCalc, type DamageCalc, type Pokemon,
} from "./state.ts";
import {
  gBattleMoves, gBaseStats, gSpecialMoveFlags, gTypeEffectiveness, ItemId_GetHoldEffect, ItemId_GetHoldEffectParam,
  naturalGift, speciesWeight, speciesData_,
} from "./data.ts";
import {
  ITEM_EFFECT, ITEM_QUALITY, SPLIT, NO_MOLD_BREAKERS, WEATHER_HAS_EFFECT, GetMonItemEffect, GetRecordedItemEffect,
  GetBaseCurrentHP, CheckGrounding, CheckMonGrounding, IsFloatingWithMagnetism, IsMonFloatingWithMagnetism,
  IsAffectedByPixies, IsMonAffectedByPixies, IsDamageHalvedDueToFullHP, IsMonDamageHalvedDueToFullHP,
  IsMonAffectedByHazardsByItemEffect, CheckSoundMove, IsOfType, GetIllusionPartyData, IsAffectedByFocusSash,
  IsMonAffectedByFocusSash, IsAffectedByPowder, IsAffectedByPowderByDetails, IsPlayerInControl,
  IsMoveAffectedByParentalBond, CalcMoveSplit, AttacksThisTurn, WillPoltergeistFail,
  WillSyncronoiseFailByAttackerTypesAndBank, WillSyncronoiseFailByAttackerTypesAnd2DefTypesAndItemEffect,
  WillSyncronoiseFailByAttackerTypesAnd3DefTypesAndItemEffect, IsAffectedByElectricTerrain,
  IsMonAffectedByElectricTerrain, ItemEffectIgnoresSunAndRain, GetImposterBank, ImposterWorks, IsWonderRoomActive,
  IsIonDelugeActive, IsInverseBattle, BankSideHasSafeguard, IsLaserFocused, CantScoreACrit, BankMovedBefore,
  BankMovedBeforeIgnoreSwitch,
} from "./bridge_battle.ts";
import {
  IsTargetAbilityIgnored, SpeciesHasDrillBeak, GetProperAbilityPopUpSpecies, IsAffectedBySturdy, IsAnyMaxMove,
  IsDynamaxed, IsRaidBattle, GetNextRaidShieldHP,
} from "./bridge_ability.ts";
import {
  VarGet, GetMonAbility, IsMonOfType, CanPartyMonBePoisoned, IsBerry, GetMonEntryHazardDamage, SpeedCalc,
  SpeedCalcMon, GetCamomonsTypeByMon, ShouldReplaceTypesWithCamomons, GetGenderFromSpeciesAndPersonality,
} from "./bridge_misc.ts";
import {
  GetMonAbilityAfterTrace, GetAIAbility, IsValidMovePrediction, IsPredictedToSwitch, GetContactDamage,
  GetContactDamageMonAtk, GetContactDamageMonDef,
} from "./util.ts";

/** struct DamageCalc specialFlags (local to damage_calc.c). */
const FLAG_IGNORE_TARGET = 0x2;
const FLAG_CHECKING_FROM_MENU = 0x4;
const FLAG_AI_CALC = 0x8;
const FLAG_FUTURE_SIGHT_DAMAGE = 0x10;
const FLAG_SPLINTER_DAMAGE = 0x20;

/** CRIT_MULTIPLIER (local to damage_calc.c; OLD_CRIT_DAMAGE is off). */
const CRIT_MULTIPLIER = () => 15;
const BASE_CRIT_MULTIPLIER = () => C.BASE_CRIT_MULTIPLIER;

const typeName = (id: number) => TYPE_NAMES[id] ?? "Normal";

// ---------- util.c ----------

/** GetMonType (util.c): typeId 0 or 1. */
export function GetMonType(mon: Pokemon, typeId: number): string {
  if (typeId === 0) return ShouldReplaceTypesWithCamomons() ? GetCamomonsTypeByMon(mon, 0) : gBaseStats(mon.species).type1;
  return ShouldReplaceTypesWithCamomons() ? GetCamomonsTypeByMon(mon, 1) : gBaseStats(mon.species).type2;
}

// ---------- Small helpers ----------

/** CountAliveMonsInBattle(caseId, bankAtk, bankDef) */
export function CountAliveMonsInBattle(caseId: number, bankAtk: number, bankDef: number): number {
  let retVal = 0;
  for (let i = 0; i < G.battlersCount; i++) {
    const present = !(G.absentBattlerFlags & gBitTable(i)) && BATTLER_ALIVE(i);
    if (caseId === C.BATTLE_ALIVE_EXCEPT_ACTIVE) {
      if (i !== bankAtk && present) retVal++;
    } else if (caseId === C.BATTLE_ALIVE_ATK_SIDE) {
      if (SIDE(i) === SIDE(bankAtk) && present) retVal++;
    } else if (caseId === C.BATTLE_ALIVE_DEF_SIDE) {
      if (SIDE(i) === SIDE(bankDef) && present) retVal++;
    }
  }
  return retVal;
}

function AdjustWeight(weight: number, ability: string, itemEffect: string, bank: number, checkNimble: boolean): number {
  if (ability === "ABILITY_LIGHTMETAL") weight = idiv(weight, 2);
  else if (ability === "ABILITY_HEAVYMETAL") weight *= 2;
  if (itemEffect === "HOLD_EFFECT_FLOAT_STONE") weight = idiv(weight, 2);
  if (checkNimble) {
    for (let i = 0; i < G.newBS.NimbleCounters[bank]; i++) {
      if (weight > 2200) weight -= 2200;
      else {
        weight = 1;
        break;
      }
    }
  }
  return weight;
}

/** GetActualSpeciesWeight (hectograms). TODO(port): CFRU's gAlternateSpeciesSizeTable (Mega forms' own weights) isn't
 * in the data; forms use their base form's dex weight. */
export function GetActualSpeciesWeight(species: string, ability: string, itemEffect: string, bank: number, checkNimble: boolean): number {
  return AdjustWeight(speciesWeight(species), ability, itemEffect, bank, checkNimble);
}

/** TryAdjustDamageForRaidBoss */
export function TryAdjustDamageForRaidBoss(bankDef: number, damage: number): number {
  if (bankDef === C.B_POSITION_OPPONENT_LEFT) {
    if (G.newBS.dynamaxData.raidShieldsUp) {
      if (damage >= G.battleMons[bankDef].hp) damage = G.battleMons[bankDef].hp - 1;
    } else if (IsRaidBattle()) {
      const cutOff = GetNextRaidShieldHP(bankDef);
      if (cutOff > 0 && G.battleMons[bankDef].hp - damage < cutOff) damage = G.battleMons[bankDef].hp - cutOff;
    }
  }
  return damage;
}

/** GetPsywaveDamage (general_bs_commands.c) */
function GetPsywaveDamage(level: number, randDamage: number): number {
  return Math.max(1, idiv(level * (randDamage + 50), 100));
}

// ---------- Filling struct DamageCalc ----------

/** PopulateDamageCalcStructWithBaseAttackerData. Not modelled: totem boosts. */
export function PopulateDamageCalcStructWithBaseAttackerData(data: DamageCalc): void {
  const bankAtk = data.bankAtk;
  if (data.monAtk !== null) {
    const side = SIDE(bankAtk);
    const monAtk = data.monAtk;
    if (!(data.specialFlags & FLAG_FUTURE_SIGHT_DAMAGE)) {
      data.atkAbility = GetMonAbilityAfterTrace(monAtk, FOE(side));
      data.atkItemEffect = GetMonItemEffect(monAtk);
      data.atkItem = monAtk.item;
      data.atkItemQuality = ItemId_GetHoldEffectParam(monAtk.item);
      if (data.atkAbility === "ABILITY_IMPOSTER" && ImposterWorks(bankAtk, true)) {
        data.atkImposter = true;
        data.atkImposterBank = GetImposterBank(bankAtk);
        data.atkIsGrounded = CheckGrounding(data.atkImposterBank) !== 0;
      } else data.atkIsGrounded = CheckMonGrounding(monAtk) !== 0;
    }
    data.atkPartnerAbility = "ABILITY_NONE";
    data.atkHP = monAtk.hp;
    data.atkMaxHP = monAtk.maxHP;
    data.atkStatus3 = 0;
    if (data.atkImposter) {
      const imposterBank = data.atkImposterBank;
      data.atkAbility = ABILITY(imposterBank);
      data.atkSpecies = SPECIES(imposterBank);
      data.atkSpeed = SpeedCalc(imposterBank);
    } else {
      data.atkSpecies = monAtk.species;
      data.atkSpeed = SpeedCalcMon(side, monAtk);
    }
    data.atkStatus1 = monAtk.condition;
    if (data.atkStatus1 === 0 && !(data.specialFlags & FLAG_FUTURE_SIGHT_DAMAGE)) {
      if (G.sideTimers[side].tspikesAmount > 0 && data.atkIsGrounded && !IsMonOfType(monAtk, "Poison")
        && IsMonAffectedByHazardsByItemEffect(monAtk, data.atkItemEffect) && !BankSideHasSafeguard(bankAtk)
        && CanPartyMonBePoisoned(monAtk))
        data.atkStatus1 = C.STATUS1_POISON;
    }
  } else {
    data.atkSpecies = SPECIES(bankAtk);
    data.atkAbility = ABILITY(bankAtk);
    data.atkPartnerAbility = IS_DOUBLE_BATTLE() && BATTLER_ALIVE(PARTNER(bankAtk)) ? ABILITY(PARTNER(bankAtk)) : "ABILITY_NONE";
    data.atkItem = ITEM(bankAtk);
    data.atkItemEffect = ITEM_EFFECT(bankAtk);
    data.atkItemQuality = ITEM_QUALITY(bankAtk);
    data.atkHP = G.battleMons[bankAtk].hp;
    data.atkMaxHP = G.battleMons[bankAtk].maxHP;
    data.atkSpeed = SpeedCalc(bankAtk);
    data.atkStatus1 = G.battleMons[bankAtk].status1;
    data.atkStatus3 = G.statuses3[bankAtk];
    data.atkIsGrounded = CheckGrounding(bankAtk) !== 0;
  }
  data.attackerLoaded = true;
}

/** PopulateDamageCalcStructWithBaseDefenderData. Not modelled: totem boosts. */
export function PopulateDamageCalcStructWithBaseDefenderData(data: DamageCalc): void {
  const bankDef = data.bankDef;
  if (data.monDef !== null) {
    const side = SIDE(bankDef);
    const monDef = data.monDef;
    data.defAbility = GetMonAbilityAfterTrace(monDef, FOE(side));
    if (data.defAbility === "ABILITY_IMPOSTER" && ImposterWorks(bankDef, true)) {
      const imposterBank = GetImposterBank(bankDef);
      data.defImposter = true;
      data.defImposterBank = imposterBank;
      data.defAbility = ABILITY(imposterBank);
      data.defSpecies = SPECIES(imposterBank);
      data.defSpeed = SpeedCalc(imposterBank);
      data.defIsGrounded = CheckGrounding(imposterBank) !== 0;
      data.defBuff = STAT_STAGE(imposterBank, STAT_DEF);
      data.spDefBuff = STAT_STAGE(imposterBank, STAT_SPDEF);
      const m = G.battleMons[imposterBank];
      [data.defense, data.spDefense] = IsWonderRoomActive() ? [m.spDefense, m.defense] : [m.defense, m.spDefense];
      if (IsAffectedByPixies(imposterBank)) {
        if (data.defense <= data.spDefense) data.defBuff = Math.min(data.defBuff + 1, STAT_STAGE_MAX);
        else data.spDefBuff = Math.min(data.spDefBuff + 1, STAT_STAGE_MAX);
      }
    } else {
      data.defSpecies = monDef.species;
      data.defSpeed = SpeedCalcMon(side, monDef);
      data.defIsGrounded = CheckMonGrounding(monDef) !== 0;
      data.defBuff = 6;
      data.spDefBuff = 6;
      [data.defense, data.spDefense] = IsWonderRoomActive() ? [monDef.spDefense, monDef.defense] : [monDef.defense, monDef.spDefense];
      if (IsMonAffectedByPixies(monDef)) {
        if (data.defense <= data.spDefense) data.defBuff += 1;
        else data.spDefBuff += 1;
      }
    }
    data.defPartnerAbility = "ABILITY_NONE";
    data.defItemEffect = GetMonItemEffect(monDef);
    data.defItemQuality = ItemId_GetHoldEffectParam(monDef.item);
    data.defHP = monDef.hp;
    data.defMaxHP = monDef.maxHP;
    data.defStatus3 = 0;
    data.defSideStatus = G.sideStatuses[side];
    if (data.defAbility === "ABILITY_DAUNTLESSSHIELD") data.defBuff = Math.min(data.defBuff + 1, STAT_STAGE_MAX);
    if (monDef.condition === 0 && G.sideTimers[side].tspikesAmount > 0 && data.defIsGrounded
      && !IsMonOfType(monDef, "Poison") && IsMonAffectedByHazardsByItemEffect(monDef, data.defItemEffect)
      && !BankSideHasSafeguard(bankDef) && CanPartyMonBePoisoned(monDef))
      data.defStatus1 = C.STATUS1_POISON;
    else data.defStatus1 = monDef.condition;
  } else {
    data.defSpecies = SPECIES(bankDef);
    data.defAbility = ABILITY(bankDef);
    data.defPartnerAbility = IS_DOUBLE_BATTLE() && BATTLER_ALIVE(PARTNER(bankDef)) ? ABILITY(PARTNER(bankDef)) : "ABILITY_NONE";
    data.defItemEffect = ITEM_EFFECT(bankDef);
    data.defItemQuality = ITEM_QUALITY(bankDef);
    data.defHP = G.battleMons[bankDef].hp;
    data.defMaxHP = G.battleMons[bankDef].maxHP;
    data.defSpeed = SpeedCalc(bankDef);
    data.defStatus1 = G.battleMons[bankDef].status1;
    data.defStatus3 = G.statuses3[bankDef];
    data.defSideStatus = G.sideStatuses[SIDE(bankDef)];
    data.defIsGrounded = CheckGrounding(bankDef) !== 0;
    data.defBuff = STAT_STAGE(bankDef, STAT_DEF);
    data.spDefBuff = STAT_STAGE(bankDef, STAT_SPDEF);
    const m = G.battleMons[bankDef];
    [data.defense, data.spDefense] = IsWonderRoomActive() ? [m.spDefense, m.defense] : [m.defense, m.spDefense];
    // The AI is kept from "knowing" a resist berry it hasn't seen yet, below Expert (and always in the Frontier).
    // RR: VAR_GAME_DIFFICULTY is Unbound's own define, taken as undefined there (a guess), so only in the Frontier: the
    // AI sees the player's resist berry.
    if (data.defItemEffect === "HOLD_EFFECT_WEAKNESS_BERRY" && data.specialFlags & FLAG_AI_CALC
      && IsPlayerInControl(bankDef)
      && (G.battleTypeFlags & C.BATTLE_TYPE_FRONTIER
        || (cfruGame !== "radicalred" && VarGet(C.VAR_GAME_DIFFICULTY) < C.OPTIONS_EXPERT_DIFFICULTY)))
      data.defItemEffect = GetRecordedItemEffect(bankDef);
  }
  data.defenderLoaded = true;
}

// ---------- Move types ----------

/** GetMoveTypeSpecial(bankAtk, move): the move's type for this battler (Electrify, -ate abilities, Weather Ball...). */
export function GetMoveTypeSpecial(bankAtk: number, move: string): string {
  const atkAbility = ABILITY(bankAtk);
  const moveType = GetMoveTypeSpecialPreAbility(move, bankAtk, null);
  if (moveType !== null) return moveType;
  // zMoveData.viewing (the move menu) is never set while the AI thinks.
  return GetMoveTypeSpecialPostAbility(move, atkAbility, G.newBS.zMoveData.active);
}

/** GetMoveTypeSpecialPreAbility: a type set before abilities apply, or null (the C's 0xFF) if none. */
export function GetMoveTypeSpecialPreAbility(move: string, bankAtk: number, monAtk: Pokemon | null): string | null {
  const moveType = gBattleMoves(move).type;
  if (monAtk === null && G.newBS.ElectrifyTimers[bankAtk] > 0) return "Electric";
  if (gSpecialMoveFlags(move).gTypeChangeExceptionMoves) {
    return monAtk !== null ? GetMonExceptionMoveType(monAtk, move) : GetExceptionMoveType(bankAtk, move);
  }
  if (moveType === "Normal" && monAtk === null && IsIonDelugeActive()
    && !AbilityCanChangeTypeAndBoost(move, ABILITY(bankAtk), G.newBS.ElectrifyTimers[bankAtk], false))
    return "Electric";
  return null;
}

/** GetMoveTypeSpecialPostAbility */
export function GetMoveTypeSpecialPostAbility(move: string, atkAbility: string, zMoveActive: boolean): string {
  const moveType = gBattleMoves(move).type;
  const moveTypeCanBeChanged = !zMoveActive || SPLIT(move) === C.SPLIT_STATUS;
  if (moveTypeCanBeChanged) {
    if (moveType === "Normal") {
      switch (atkAbility) {
        case "ABILITY_REFRIGERATE": return "Ice";
        case "ABILITY_PIXILATE": return "Fairy";
        case "ABILITY_AERILATE": return "Flying";
        case "ABILITY_GALVANIZE": return "Electric";
      }
    }
    if (atkAbility === "ABILITY_NORMALIZE") return "Normal";
    if (atkAbility === "ABILITY_LIQUIDVOICE" && CheckSoundMove(move)) return "Water";
  }
  return moveType;
}

/** GetMonMoveTypeSpecial(mon, move) */
export function GetMonMoveTypeSpecial(mon: Pokemon, move: string): string {
  const atkAbility = GetMonAbility(mon);
  const moveType = GetMoveTypeSpecialPreAbility(move, 0, mon);
  if (moveType !== null) return moveType;
  return GetMoveTypeSpecialPostAbility(move, atkAbility, false);
}

function AbilityCanChangeTypeAndBoost(move: string, atkAbility: string, electrifyTimer: number, zMoveActive: boolean): boolean {
  const moveType = gBattleMoves(move).type;
  const moveTypeCanBeChanged = !zMoveActive || SPLIT(move) === C.SPLIT_STATUS;
  if (electrifyTimer > 0 || IsAnyMaxMove(move) || gSpecialMoveFlags(move).gTypeChangeExceptionMoves) return false;
  if (moveType === "Normal" && moveTypeCanBeChanged) {
    switch (atkAbility) {
      case "ABILITY_REFRIGERATE":
      case "ABILITY_PIXILATE":
      case "ABILITY_AERILATE":
      case "ABILITY_GALVANIZE":
        return true;
    }
  }
  return atkAbility === "ABILITY_NORMALIZE" && moveTypeCanBeChanged;
}

const isSilvally = (species: string) => species.startsWith("SPECIES_SILVALLY");

function weatherBallType(effect: string, fallback: string): string {
  const w = G.battleWeather;
  if (w & C.WEATHER_RAIN_ANY && !ItemEffectIgnoresSunAndRain(effect) && WEATHER_HAS_EFFECT()) return "Water";
  if (w & C.WEATHER_SANDSTORM_ANY && WEATHER_HAS_EFFECT()) return "Rock";
  if (w & C.WEATHER_SUN_ANY && !ItemEffectIgnoresSunAndRain(effect) && WEATHER_HAS_EFFECT()) return "Fire";
  if (w & C.WEATHER_HAIL_ANY && WEATHER_HAS_EFFECT()) return "Ice";
  return fallback;
}

function terrainPulseType(): string {
  switch (G.terrainType) {
    case C.ELECTRIC_TERRAIN: return "Electric";
    case C.GRASSY_TERRAIN: return "Grass";
    case C.MISTY_TERRAIN: return "Fairy";
    case C.PSYCHIC_TERRAIN: return "Psychic";
    default: return "Normal";
  }
}

function hiddenPowerType(ivs: { hp: number; atk: number; def: number; spe: number; spa: number; spd: number }): string {
  let t = (ivs.hp & 1) | ((ivs.atk & 1) << 1) | ((ivs.def & 1) << 2) | ((ivs.spe & 1) << 3) | ((ivs.spa & 1) << 4) | ((ivs.spd & 1) << 5);
  t = idiv(15 * t, 63) + 1;
  if (t >= 9) t++; // skips TYPE_MYSTERY
  return typeName(t);
}

/** GetExceptionMoveType(bankAtk, move): moves whose type depends on something (Hidden Power, Weather Ball...). */
export function GetExceptionMoveType(bankAtk: number, move: string): string {
  let moveType = gBattleMoves(move).type;
  const m = G.battleMons[bankAtk];
  const item = ITEM(bankAtk);
  const effect = ITEM_EFFECT(bankAtk);
  const quality = ITEM_QUALITY(bankAtk);
  switch (move) {
    case "MOVE_HIDDENPOWER":
      moveType = hiddenPowerType({ hp: m.hpIV, atk: m.attackIV, def: m.defenseIV, spe: m.speedIV, spa: m.spAttackIV, spd: m.spDefenseIV });
      break;
    case "MOVE_WEATHERBALL":
      moveType = weatherBallType(effect, moveType);
      break;
    case "MOVE_NATURALGIFT":
      moveType = GetNaturalGiftMoveType(item);
      break;
    case "MOVE_JUDGMENT":
      moveType = effect === "HOLD_EFFECT_PLATE" ? typeName(quality) : "Normal";
      break;
    case "MOVE_MULTIATTACK":
      moveType = effect === "HOLD_EFFECT_MEMORY" && isSilvally(SPECIES(bankAtk)) ? typeName(quality) : "Normal";
      break;
    case "MOVE_TECHNOBLAST":
      moveType = effect === "HOLD_EFFECT_DRIVE" ? typeName(quality) : "Normal";
      break;
    case "MOVE_REVELATIONDANCE": {
      const ok = (t: string) => t !== "Mystery" && t !== "Roostless";
      // gNewBS->DancerInProgress is never set while the AI thinks.
      if (ok(m.type1)) moveType = m.type1;
      else if (ok(m.type2)) moveType = m.type2;
      else if (ok(m.type3) && m.type3 !== "Blank") moveType = m.type3;
      else moveType = "Mystery";
      break;
    }
    case "MOVE_AURAWHEEL":
      if (SPECIES(bankAtk) === "SPECIES_MORPEKO_HANGRY") moveType = "Dark";
      break;
    case "MOVE_TERRAINPULSE":
      if (IsAffectedByElectricTerrain(bankAtk)) moveType = terrainPulseType();
      break;
  }
  if (moveType === "Normal" && IsIonDelugeActive()) moveType = "Electric";
  return moveType;
}

/** GetMonExceptionMoveType(mon, move) */
export function GetMonExceptionMoveType(mon: Pokemon, move: string): string {
  let moveType = gBattleMoves(move).type;
  const ability = GetMonAbility(mon);
  const item = mon.item;
  let effect = ItemId_GetHoldEffect(item);
  const quality = ItemId_GetHoldEffectParam(item);
  if (ability === "ABILITY_KLUTZ") effect = "HOLD_EFFECT_NONE";
  switch (move) {
    case "MOVE_HIDDENPOWER":
      moveType = CalcMonHiddenPowerType(mon);
      break;
    case "MOVE_WEATHERBALL":
      moveType = weatherBallType(effect, moveType); // gMain.inBattle is always true here
      break;
    case "MOVE_NATURALGIFT":
      moveType = GetNaturalGiftMoveType(item);
      break;
    case "MOVE_JUDGMENT":
      moveType = effect === "HOLD_EFFECT_PLATE" && ability !== "ABILITY_KLUTZ" ? typeName(quality) : "Normal";
      break;
    case "MOVE_MULTIATTACK":
      moveType = effect === "HOLD_EFFECT_MEMORY" && ability !== "ABILITY_KLUTZ" && isSilvally(mon.species) ? typeName(quality) : "Normal";
      break;
    case "MOVE_TECHNOBLAST":
      moveType = effect === "HOLD_EFFECT_DRIVE" && ability !== "ABILITY_KLUTZ" ? typeName(quality) : "Normal";
      break;
    case "MOVE_REVELATIONDANCE":
      moveType = GetMonType(mon, 0);
      break;
    case "MOVE_AURAWHEEL":
      moveType = mon.species === "SPECIES_MORPEKO_HANGRY" ? "Dark" : "Electric";
      break;
    case "MOVE_TERRAINPULSE":
      if (IsMonAffectedByElectricTerrain(mon)) moveType = terrainPulseType();
      break;
  }
  return moveType;
}

/** CalcMonHiddenPowerType */
export function CalcMonHiddenPowerType(mon: Pokemon): string {
  return hiddenPowerType({ hp: mon.hpIV, atk: mon.attackIV, def: mon.defenseIV, spe: mon.speedIV, spa: mon.spAttackIV, spd: mon.spDefenseIV });
}

/** GetNaturalGiftMoveType: Normal for anything not in the table. */
export function GetNaturalGiftMoveType(item: string): string {
  if (IsBerry(item)) {
    const g = naturalGift(item);
    if (g) return g.type;
  }
  return "Normal";
}

// ---------- Type calcs ----------

/** ModulateDmgByType: one defending type; changes gBattleMoveDamage and the result flags. */
function ModulateDmgByType(multiplier: number, move: string, moveType: string, defType: string, bankDef: number,
  atkAbility: string, flags: { v: number }, monDef: Pokemon | null): void {
  const checkMonDef = monDef !== null;
  if (cfruGame === "radicalred" && rrTypeOverride(multiplier, move, moveType, defType, atkAbility)) return;
  if (IsInverseBattle()) {
    if (multiplier === C.TYPE_MUL_NO_EFFECT || multiplier === C.TYPE_MUL_NOT_EFFECTIVE) multiplier = C.TYPE_MUL_SUPER_EFFECTIVE;
    else if (multiplier === C.TYPE_MUL_SUPER_EFFECTIVE) multiplier = C.TYPE_MUL_NOT_EFFECTIVE;
  }
  if (!checkMonDef && multiplier === C.TYPE_MUL_NO_EFFECT) {
    if (defType === "Ghost" && (moveType === "Normal" || moveType === "Fighting")
      && (G.battleMons[bankDef].status2 & C.STATUS2_FORESIGHT || atkAbility === "ABILITY_SCRAPPY"))
      return;
    if (moveType === "Psychic" && defType === "Dark" && G.statuses3[bankDef] & C.STATUS3_MIRACLE_EYED) return;
  } else if (checkMonDef) {
    if (atkAbility === "ABILITY_SCRAPPY" && defType === "Ghost" && (moveType === "Normal" || moveType === "Fighting")) return;
  }
  if (move === "MOVE_FREEZEDRY" && defType === "Water") multiplier = C.TYPE_MUL_SUPER_EFFECTIVE;
  // Quirk: for a party mon, bankDef is the slot it would go into, so a tar-covered battler there counts.
  if (moveType === "Fire" && G.newBS.tarShotBits & gBitTable(bankDef)) multiplier = C.TYPE_MUL_SUPER_EFFECTIVE;
  if (defType === "Flying" && multiplier === C.TYPE_MUL_SUPER_EFFECTIVE && G.battleWeather & C.WEATHER_AIR_CURRENT_PRIMAL
    && move !== "MOVE_STEALTHROCK" && WEATHER_HAS_EFFECT())
    multiplier = C.TYPE_MUL_NORMAL;

  let skipFlagChange = false;
  if (checkMonDef) {
    if (multiplier === C.TYPE_MUL_NO_EFFECT && GetMonItemEffect(monDef!) === "HOLD_EFFECT_RING_TARGET") multiplier = C.TYPE_MUL_NORMAL;
    else if (multiplier === C.TYPE_MUL_NO_EFFECT && moveType === "Ground") {
      if (move === "MOVE_THOUSANDARROWS") multiplier = C.TYPE_MUL_NORMAL;
      else if (CheckMonGrounding(monDef!)) multiplier = C.TYPE_MUL_NORMAL; // gMain.inBattle is always true here
    }
  } else {
    if (multiplier === C.TYPE_MUL_NO_EFFECT && ITEM_EFFECT(bankDef) === "HOLD_EFFECT_RING_TARGET") multiplier = C.TYPE_MUL_NORMAL;
    else if (multiplier === C.TYPE_MUL_NO_EFFECT && moveType === "Ground") {
      if (CheckGrounding(bankDef)) multiplier = C.TYPE_MUL_NORMAL;
      else if (move === "MOVE_THOUSANDARROWS") {
        multiplier = C.TYPE_MUL_NORMAL;
        if (defType === "Flying") {
          if (flags.v & C.MOVE_RESULT_SUPER_EFFECTIVE) {
            flags.v &= ~C.MOVE_RESULT_SUPER_EFFECTIVE;
            multiplier = C.TYPE_MUL_NOT_EFFECTIVE;
            skipFlagChange = true;
          } else if (flags.v & C.MOVE_RESULT_NOT_VERY_EFFECTIVE) {
            flags.v &= ~C.MOVE_RESULT_NOT_VERY_EFFECTIVE;
            multiplier = C.TYPE_MUL_SUPER_EFFECTIVE;
            skipFlagChange = true;
          }
        }
      }
    }
  }

  if (!skipFlagChange) {
    if (multiplier === C.TYPE_MUL_NO_EFFECT) {
      flags.v |= C.MOVE_RESULT_DOESNT_AFFECT_FOE;
      flags.v &= ~(C.MOVE_RESULT_NOT_VERY_EFFECTIVE | C.MOVE_RESULT_SUPER_EFFECTIVE);
    } else if (multiplier === C.TYPE_MUL_NOT_EFFECTIVE) {
      if (SPLIT(move) !== C.SPLIT_STATUS && !(flags.v & C.MOVE_RESULT_NO_EFFECT)) {
        if (flags.v & C.MOVE_RESULT_SUPER_EFFECTIVE) flags.v &= ~C.MOVE_RESULT_SUPER_EFFECTIVE;
        else flags.v |= C.MOVE_RESULT_NOT_VERY_EFFECTIVE;
      }
    } else if (multiplier === C.TYPE_MUL_SUPER_EFFECTIVE) {
      if (SPLIT(move) !== C.SPLIT_STATUS && !(flags.v & C.MOVE_RESULT_NO_EFFECT)) {
        if (flags.v & C.MOVE_RESULT_NOT_VERY_EFFECTIVE) flags.v &= ~C.MOVE_RESULT_NOT_VERY_EFFECTIVE;
        else flags.v |= C.MOVE_RESULT_SUPER_EFFECTIVE;
      }
    }
  }
  if (multiplier !== C.TYPE_MUL_NO_DATA && multiplier !== C.TYPE_MUL_NORMAL) {
    if (multiplier === C.TYPE_MUL_NO_EFFECT) multiplier = 0;
    G.battleMoveDamage = Math.max(1, idiv(G.battleMoveDamage * multiplier, 10));
  }
}

/** RR, per rr-calc util.ts getMoveEffectiveness: whether this type step is neutral (no change, no flags) — Corrosion's
 *  Poison moves on Steel, Bone Zone's bone moves through an immunity, Mind's Eye's Normal / Fighting moves on Ghost,
 *  Draco Barrage on Fairy. */
function rrTypeOverride(multiplier: number, move: string, moveType: string, defType: string, atkAbility: string): boolean {
  if (move === "MOVE_DRACOBARRAGE" && defType === "Fairy") return true;
  if (multiplier !== C.TYPE_MUL_NO_EFFECT) return false;
  return (atkAbility === "ABILITY_CORROSION" && moveType === "Poison" && defType === "Steel")
    || (atkAbility === "ABILITY_MINDSEYE" && defType === "Ghost" && (moveType === "Normal" || moveType === "Fighting"))
    || rrBoneZone(atkAbility, move);
}

const RR_BONE_MOVES = new Set(["MOVE_BONECLUB", "MOVE_BONERUSH", "MOVE_BONEMERANG", "MOVE_SHADOWBONE"]);
/** RR: Bone Zone with a bone move (rr-calc's isBone list) ignores immunities, Levitate and Air Balloon included. */
const rrBoneZone = (atkAbility: string, move: string) =>
  cfruGame === "radicalred" && atkAbility === "ABILITY_BONEZONE" && RR_BONE_MOVES.has(move);

function TypeDamageModificationByDefTypes(atkAbility: string, bankDef: number, move: string, moveType: string,
  flags: { v: number }, defType1: string, defType2: string, defType3: string, monDef: Pokemon | null): void {
  for (;;) {
    const m1 = gTypeEffectiveness(moveType, defType1);
    const m2 = gTypeEffectiveness(moveType, defType2);
    const m3 = gTypeEffectiveness(moveType, defType3);
    ModulateDmgByType(m1, move, moveType, defType1, bankDef, atkAbility, flags, monDef);
    if (defType1 !== defType2) ModulateDmgByType(m2, move, moveType, defType2, bankDef, atkAbility, flags, monDef);
    if (defType3 !== defType1 && defType3 !== defType2) ModulateDmgByType(m3, move, moveType, defType3, bankDef, atkAbility, flags, monDef);
    if (move === "MOVE_FLYINGPRESS" && moveType !== "Flying") {
      moveType = "Flying";
      continue;
    }
    break;
  }
}

/** TypeDamageModification(atkAbility, bankDef, move, moveType, &flags): returns the new flags. */
export function TypeDamageModification(atkAbility: string, bankDef: number, move: string, moveType: string, flags: number): number {
  const f = { v: flags };
  const m = G.battleMons[bankDef];
  TypeDamageModificationByDefTypes(atkAbility, bankDef, move, moveType, f, m.type1, m.type2, m.type3, null);
  return f.v;
}

/** TypeDamageModificationPartyMon(atkAbility, monDef, move, moveType, &flags): returns the new flags. */
export function TypeDamageModificationPartyMon(atkAbility: string, monDef: Pokemon, move: string, moveType: string, flags: number): number {
  const f = { v: flags };
  const defType1 = GetMonType(monDef, 0);
  const defType2 = GetMonType(monDef, 1);
  for (;;) {
    const m1 = gTypeEffectiveness(moveType, defType1);
    const m2 = gTypeEffectiveness(moveType, defType2);
    ModulateDmgByType(m1, move, moveType, defType1, 0, atkAbility, f, monDef);
    if (defType1 !== defType2) ModulateDmgByType(m2, move, moveType, defType2, 0, atkAbility, f, monDef);
    if (move === "MOVE_FLYINGPRESS" && moveType !== "Flying") {
      moveType = "Flying";
      continue;
    }
    break;
  }
  return f.v;
}

function applyStab(atkTypes: string[], moveType: string, atkAbility: string): void {
  if (atkTypes.includes(moveType) || atkAbility === "ABILITY_PROTEAN") {
    if (atkAbility === "ABILITY_ADAPTABILITY") G.battleMoveDamage *= 2;
    else G.battleMoveDamage = idiv(G.battleMoveDamage * 15, 10);
  }
}

/** TypeCalc(move, bankAtk, bankDef, monAtk): result flags; applies STAB and effectiveness to gBattleMoveDamage. */
export function TypeCalc(move: string, bankAtk: number, bankDef: number, monAtk: Pokemon | null): number {
  if (move === "MOVE_STRUGGLE") return 0;
  let defAbility = ABILITY(bankDef);
  const defEffect = ITEM_EFFECT(bankDef);
  let atkAbility: string, atkType1: string, atkType2: string, atkType3: string, moveType: string;
  const flags = { v: 0 };

  if (monAtk !== null) {
    atkAbility = GetMonAbilityAfterTrace(monAtk, bankDef);
    if (atkAbility === "ABILITY_IMPOSTER" && ImposterWorks(bankAtk, true)) {
      const imposterBank = GetImposterBank(bankAtk);
      atkAbility = ABILITY(imposterBank);
      atkType1 = G.battleMons[imposterBank].type1;
      atkType2 = G.battleMons[imposterBank].type2;
      atkType3 = G.battleMons[imposterBank].type3;
      moveType = GetMoveTypeSpecial(imposterBank, move);
    } else {
      atkType1 = GetMonType(monAtk, 0);
      atkType2 = GetMonType(monAtk, 1);
      atkType3 = "Blank";
      moveType = GetMonMoveTypeSpecial(monAtk, move);
    }
  } else {
    atkAbility = ABILITY(bankAtk);
    atkType1 = G.battleMons[bankAtk].type1;
    atkType2 = G.battleMons[bankAtk].type2;
    atkType3 = G.battleMons[bankAtk].type3;
    moveType = GetMoveTypeSpecial(bankAtk, move);
  }

  if (IsTargetAbilityIgnored(defAbility, atkAbility, move)) defAbility = "ABILITY_NONE";
  applyStab([atkType1, atkType2, atkType3], moveType, atkAbility);

  if (moveType === "Ground" && !CheckGrounding(bankDef)
    && ((defAbility === "ABILITY_LEVITATE" && NO_MOLD_BREAKERS(atkAbility, move)) || defEffect === "HOLD_EFFECT_AIR_BALLOON"
      || G.statuses3[bankDef] & (C.STATUS3_LEVITATING | C.STATUS3_TELEKINESIS) || IsFloatingWithMagnetism(bankDef))
    && move !== "MOVE_THOUSANDARROWS" && !rrBoneZone(atkAbility, move)) {
    flags.v |= C.MOVE_RESULT_MISSED | C.MOVE_RESULT_DOESNT_AFFECT_FOE;
  } else if (gSpecialMoveFlags(move).gPowderMoves && !IsAffectedByPowder(bankDef)) {
    flags.v |= C.MOVE_RESULT_MISSED | C.MOVE_RESULT_DOESNT_AFFECT_FOE;
  } else if ((gBattleMoves(move).effect === "EFFECT_SKY_DROP" && IsOfType(bankDef, "Flying"))
    || (move === "MOVE_SYNCHRONOISE" && WillSyncronoiseFailByAttackerTypesAndBank(atkType1, atkType2, atkType3, bankDef))) {
    flags.v |= C.MOVE_RESULT_DOESNT_AFFECT_FOE;
  } else {
    flags.v = TypeDamageModification(atkAbility, bankDef, move, moveType, flags.v);
  }

  if (defAbility === "ABILITY_WONDERGUARD" && NO_MOLD_BREAKERS(atkAbility, move) && !(flags.v & C.MOVE_RESULT_MISSED)
    && AttacksThisTurn(bankAtk, move) === 2 && wonderGuardPasses(flags.v)
    && gBattleMoves(move).power && SPLIT(move) !== C.SPLIT_STATUS)
    flags.v |= C.MOVE_RESULT_MISSED;
  return flags.v;
}

const wonderGuardPasses = (flags: number) =>
  !(flags & C.MOVE_RESULT_SUPER_EFFECTIVE)
  || (flags & (C.MOVE_RESULT_SUPER_EFFECTIVE | C.MOVE_RESULT_NOT_VERY_EFFECTIVE)) === (C.MOVE_RESULT_SUPER_EFFECTIVE | C.MOVE_RESULT_NOT_VERY_EFFECTIVE);

/** AI_TypeCalc(move, bankAtk, bankDef, monDef): a party mon (monDef) going into slot bankDef. */
export function AI_TypeCalc(move: string, bankAtk: number, bankDef: number, monDef: Pokemon): number {
  if (move === "MOVE_STRUGGLE") return 0;
  let flags = 0;
  let defAbility = GetMonAbilityAfterTrace(monDef, bankAtk);
  // Quirk: the "item effect" here is the item's hold-effect parameter, not its effect.
  const defEffect = String(ItemId_GetHoldEffectParam(monDef.item));
  let defType1 = GetMonType(monDef, 0);
  let defType2 = GetMonType(monDef, 1);
  let defType3 = "Blank";
  const atkAbility = ABILITY(bankAtk);
  const a = G.battleMons[bankAtk];
  const moveType = GetMoveTypeSpecial(bankAtk, move);

  if (defAbility === "ABILITY_IMPOSTER" && ImposterWorks(bankDef, true)) {
    const imposterBank = GetImposterBank(bankDef);
    defAbility = ABILITY(imposterBank);
    defType1 = G.battleMons[imposterBank].type1;
    defType2 = G.battleMons[imposterBank].type2;
    defType3 = G.battleMons[imposterBank].type3;
  }
  if (IsTargetAbilityIgnored(defAbility, atkAbility, move)) defAbility = "ABILITY_NONE";
  applyStab([a.type1, a.type2, a.type3], moveType, atkAbility);

  if (moveType === "Ground" && !CheckMonGrounding(monDef)
    && ((defAbility === "ABILITY_LEVITATE" && NO_MOLD_BREAKERS(atkAbility, move))
      || (defEffect === "HOLD_EFFECT_AIR_BALLOON" && defAbility !== "ABILITY_KLUTZ") || IsMonFloatingWithMagnetism(monDef))
    && move !== "MOVE_THOUSANDARROWS" && !rrBoneZone(atkAbility, move)) {
    flags = C.MOVE_RESULT_MISSED | C.MOVE_RESULT_DOESNT_AFFECT_FOE;
  } else if (gSpecialMoveFlags(move).gPowderMoves && !IsAffectedByPowderByDetails(defType1, defType2, "0xFF", defAbility, defEffect)) {
    flags |= C.MOVE_RESULT_MISSED | C.MOVE_RESULT_DOESNT_AFFECT_FOE;
  } else if ((gBattleMoves(move).effect === "EFFECT_SKY_DROP" && (defType1 === "Flying" || defType2 === "Flying"))
    || (move === "MOVE_SYNCHRONOISE" && WillSyncronoiseFailByAttackerTypesAnd2DefTypesAndItemEffect(a.type1, a.type2, a.type3, defType1, defType2, defEffect))) {
    flags |= C.MOVE_RESULT_DOESNT_AFFECT_FOE;
  } else {
    const f = { v: flags };
    TypeDamageModificationByDefTypes(atkAbility, bankDef, move, moveType, f, defType1, defType2, defType3, monDef);
    flags = f.v;
  }
  if (defAbility === "ABILITY_WONDERGUARD" && wonderGuardPasses(flags) && gBattleMoves(move).power)
    flags |= C.MOVE_RESULT_DOESNT_AFFECT_FOE;
  return flags;
}

/** AI_SpecialTypeCalc(move, bankAtk, bankDef): TypeCalc as the AI sees it (Mega Evolution, Protean, Illusion). */
export function AI_SpecialTypeCalc(move: string, bankAtk: number, bankDef: number): number {
  if (move === "MOVE_STRUGGLE") return 0;
  const atkAbility = GetAIAbility(bankAtk, bankDef, move);
  let defAbility = GetAIAbility(bankDef, bankAtk, IsValidMovePrediction(bankDef, bankAtk));
  const defEffect = ITEM_EFFECT(bankDef);
  const flags = { v: 0 };
  let atkType1 = G.battleMons[bankAtk].type1;
  let atkType2 = G.battleMons[bankAtk].type2;
  let atkType3 = G.battleMons[bankAtk].type3;
  const moveType = GetMoveTypeSpecial(bankAtk, move);
  if (atkAbility === "ABILITY_PROTEAN") atkType1 = atkType2 = atkType3 = moveType;

  let defType1: string, defType2: string;
  if (G.statuses3[bankDef] & C.STATUS3_ILLUSION && G.disableStructs[bankDef].isFirstTurn) {
    const illusionMon = GetIllusionPartyData(bankDef);
    const fakeSpecies = illusionMon.species;
    defAbility = GetMonAbility(illusionMon);
    defType1 = gBaseStats(fakeSpecies).type1;
    defType2 = gBaseStats(fakeSpecies).type2;
  } else {
    defType1 = G.battleMons[bankDef].type1;
    defType2 = G.battleMons[bankDef].type2;
  }
  const defType3 = G.battleMons[bankDef].type3;

  if (IsTargetAbilityIgnored(defAbility, atkAbility, move)) defAbility = "ABILITY_NONE";
  applyStab([atkType1, atkType2, atkType3], moveType, atkAbility);

  if (moveType === "Ground" && !CheckGrounding(bankDef)
    && ((defAbility === "ABILITY_LEVITATE" && NO_MOLD_BREAKERS(atkAbility, move)) || defEffect === "HOLD_EFFECT_AIR_BALLOON"
      || G.statuses3[bankDef] & (C.STATUS3_LEVITATING | C.STATUS3_TELEKINESIS) || IsFloatingWithMagnetism(bankDef))
    && move !== "MOVE_THOUSANDARROWS" && !rrBoneZone(atkAbility, move)) {
    flags.v |= C.MOVE_RESULT_MISSED | C.MOVE_RESULT_DOESNT_AFFECT_FOE;
  } else if (gSpecialMoveFlags(move).gPowderMoves && !IsAffectedByPowderByDetails(defType1, defType2, defType3, defAbility, defEffect)) {
    flags.v |= C.MOVE_RESULT_MISSED | C.MOVE_RESULT_DOESNT_AFFECT_FOE;
  } else if ((gBattleMoves(move).effect === "EFFECT_SKY_DROP" && (defType1 === "Flying" || defType2 === "Flying" || defType3 === "Flying"))
    || (move === "MOVE_SYNCHRONOISE" && WillSyncronoiseFailByAttackerTypesAnd3DefTypesAndItemEffect(atkType1, atkType2, atkType3, defType1, defType2, defType3, defEffect))) {
    flags.v |= C.MOVE_RESULT_DOESNT_AFFECT_FOE;
  } else {
    TypeDamageModificationByDefTypes(atkAbility, bankDef, move, moveType, flags, defType1, defType2, defType3, null);
  }

  if (defAbility === "ABILITY_WONDERGUARD" && NO_MOLD_BREAKERS(atkAbility, move) && !(flags.v & C.MOVE_RESULT_MISSED)
    && AttacksThisTurn(bankAtk, move) === 2 && wonderGuardPasses(flags.v) && gBattleMoves(move).power
    && SPLIT(move) !== C.SPLIT_STATUS)
    flags.v |= C.MOVE_RESULT_MISSED;

  if (flags.v & C.MOVE_RESULT_NO_EFFECT) G.battleMoveDamage = 0;
  return flags.v;
}

// ---------- The engine adapter (CalculateBaseDamage) ----------

function engineStatus(status1: number): Status {
  if (status1 & C.STATUS1_SLEEP) return "slp";
  if (status1 & C.STATUS1_TOXIC_POISON) return "tox";
  if (status1 & C.STATUS1_POISON) return "psn";
  if (status1 & C.STATUS1_BURN) return "brn";
  if (status1 & C.STATUS1_FREEZE) return "frz";
  if (status1 & C.STATUS1_PARALYSIS) return "par";
  return "none";
}

const engineGender = (species: string, personality: number) => {
  const g = GetGenderFromSpeciesAndPersonality(species, personality);
  return g === C.MON_GENDERLESS ? "N" : g === C.MON_FEMALE ? "F" : "M";
};

/** gBattleMons[b] and the volatile state the formula reads, as the engine's Battler. */
function engineBattler(b: number, status1: number, itemOverride?: string | null): Battler {
  const m = G.battleMons[b];
  const s2 = m.status2, s3 = G.statuses3[b], nb = G.newBS;
  const st = (s: number) => STAT_STAGE(b, s) - 6;
  return {
    species: m.species,
    level: m.level,
    stats: { hp: m.maxHP, atk: m.attack, def: m.defense, spa: m.spAttack, spd: m.spDefense, spe: m.speed },
    hp: m.hp,
    ability: m.ability,
    item: itemOverride !== undefined ? itemOverride : m.item === "ITEM_NONE" ? null : m.item,
    status: engineStatus(status1),
    stages: { atk: st(STAT_ATK), def: st(STAT_DEF), spe: st(STAT_SPEED), spa: st(STAT_SPATK), spd: st(STAT_SPDEF), acc: st(STAT_ACC), eva: st(STAT_EVASION) },
    types: [m.type1, m.type2],
    ...(!IS_BLANK_TYPE(m.type3) ? { type3: m.type3 } : {}),
    gender: engineGender(m.species, m.personality),
    ivs: { hp: m.hpIV, atk: m.attackIV, def: m.defenseIV, spe: m.speedIV, spa: m.spAttackIV, spd: m.spDefenseIV },
    friendship: m.friendship,
    flashFire: !!(G.resourceFlags[b] & C.RESOURCE_FLAG_FLASH_FIRE),
    charged: !!(s3 & C.STATUS3_CHARGED_UP),
    defenseCurl: !!(s2 & C.STATUS2_DEFENSE_CURL),
    minimized: !!(s3 & C.STATUS3_MINIMIZED),
    underground: !!(s3 & C.STATUS3_UNDERGROUND),
    underwater: !!(s3 & C.STATUS3_UNDERWATER),
    onAir: !!(s3 & C.STATUS3_IN_AIR),
    rooted: !!(s3 & C.STATUS3_ROOTED),
    smackedDown: !!(s3 & C.STATUS3_SMACKED_DOWN),
    magnetRise: !!(s3 & C.STATUS3_LEVITATING) || nb.MagnetRiseTimers[b] > 0,
    telekinesis: !!(s3 & C.STATUS3_TELEKINESIS),
    embargo: nb.EmbargoTimers[b] > 0,
    gastroAcid: !!(s3 & C.STATUS3_ABILITY_SUPPRESS),
    foresight: !!(s2 & C.STATUS2_FORESIGHT),
    miracleEye: !!(s3 & C.STATUS3_MIRACLE_EYED),
    tarShot: !!(nb.tarShotBits & gBitTable(b)),
    transformed: !!(s2 & C.STATUS2_TRANSFORMED),
    unburden: !!(nb.UnburdenBoosts & gBitTable(b)),
    slowStartActive: nb.SlowStartTimers[b] > 0,
    stockpile: G.disableStructs[b].stockpileCounter,
    justSwitchedIn: G.disableStructs[b].isFirstTurn === 2,
    focusEnergy: !!(s2 & C.STATUS2_FOCUS_ENERGY),
    laserFocus: IsLaserFocused(b),
    electrified: nb.ElectrifyTimers[b] > 0,
  };
}

/** A party mon (struct Pokemon) as the engine's Battler: no stat stages, no volatile state. */
function engineMon(mon: Pokemon, ability: string, status1: number, itemOverride?: string | null): Battler {
  const t1 = GetMonType(mon, 0), t2 = GetMonType(mon, 1);
  return {
    species: mon.species,
    level: mon.level,
    stats: { hp: mon.maxHP, atk: mon.attack, def: mon.defense, spa: mon.spAttack, spd: mon.spDefense, spe: mon.speed },
    hp: mon.hp,
    ability,
    item: itemOverride !== undefined ? itemOverride : mon.item === "ITEM_NONE" ? null : mon.item,
    status: engineStatus(status1),
    types: [t1, t2],
    gender: engineGender(mon.species, mon.personality),
    ivs: { hp: mon.hpIV, atk: mon.attackIV, def: mon.defenseIV, spe: mon.speedIV, spa: mon.spAttackIV, spd: mon.spDefenseIV },
    friendship: mon.friendship,
  };
}

function engineSide(side: number): Side {
  const s = G.sideStatuses[side], nb = G.newBS;
  return {
    reflect: !!(s & C.SIDE_STATUS_REFLECT),
    lightScreen: !!(s & C.SIDE_STATUS_LIGHTSCREEN),
    auroraVeil: nb.AuroraVeilTimers[side] > 0,
    tailwind: nb.TailwindTimers[side] > 0,
    luckyChant: nb.LuckyChantTimers[side] > 0,
    safeguard: !!(s & C.SIDE_STATUS_SAFEGUARD),
    mist: !!(s & C.SIDE_STATUS_MIST),
  };
}

function engineField(): Field {
  const w = G.battleWeather, nb = G.newBS;
  let weather: WeatherKind = "none";
  let weatherSource: WeatherSource = "move";
  const src = (permanent: number, primal: number): WeatherSource => (w & primal ? "primal" : w & permanent ? "ability" : "move");
  if (w & C.WEATHER_RAIN_ANY) [weather, weatherSource] = ["rain", src(C.WEATHER_RAIN_PERMANENT, C.WEATHER_RAIN_PRIMAL)];
  else if (w & C.WEATHER_SUN_ANY) [weather, weatherSource] = ["sun", src(C.WEATHER_SUN_PERMANENT, C.WEATHER_SUN_PRIMAL)];
  else if (w & C.WEATHER_SANDSTORM_ANY) [weather, weatherSource] = ["sand", src(C.WEATHER_SANDSTORM_PERMANENT, C.WEATHER_SANDSTORM_PRIMAL)];
  else if (w & C.WEATHER_HAIL_ANY) [weather, weatherSource] = ["hail", src(C.WEATHER_HAIL_PERMANENT, 0)];
  else if (w & C.WEATHER_AIR_CURRENT_PRIMAL) [weather, weatherSource] = ["strongWinds", "primal"];
  const terrain: Terrain = G.terrainType === C.ELECTRIC_TERRAIN ? "electric" : G.terrainType === C.GRASSY_TERRAIN ? "grassy"
    : G.terrainType === C.MISTY_TERRAIN ? "misty" : G.terrainType === C.PSYCHIC_TERRAIN ? "psychic" : "none";
  return {
    weather, weatherSource, terrain,
    gravity: nb.GravityTimer > 0,
    trickRoom: nb.TrickRoomTimer > 0,
    magicRoom: nb.MagicRoomTimer > 0,
    wonderRoom: nb.WonderRoomTimer > 0,
    ionDeluge: nb.IonDelugeTimer > 0,
    doubles: IS_DOUBLE_BATTLE(),
    inverse: IsInverseBattle(),
    fog: !!(w & C.WEATHER_FOG_ANY),
    waterSport: nb.WaterSportTimer > 0,
    mudSport: nb.MudSportTimer > 0,
  };
}

/** The turn context of CalculateBaseDamage's FLAG_AI_CALC path. */
function engineContext(data: DamageCalc): MoveContext {
  const bankAtk = data.bankAtk, bankDef = data.bankDef;
  const useMonAtk = data.monAtk !== null, useMonDef = data.monDef !== null;
  const nb = G.newBS;
  return {
    formulaOnly: true,
    isCrit: G.critMultiplier > BASE_CRIT_MULTIPLIER(),
    movesLast: !useMonAtk && !useMonDef && BankMovedBefore(bankDef, bankAtk), // Payback
    movesFirst: BankMovedBeforeIgnoreSwitch(bankAtk, bankDef), // Bolt Beak, Fishious Rend
    targetSwitchingOut: !useMonAtk && !useMonDef && IsPredictedToSwitch(bankDef, bankAtk), // Pursuit
    allyFaintedLastTurn: nb.RetaliateCounters[SIDE(bankAtk)] !== 0,
    lastMoveFailed: !useMonAtk && nb.StompingTantrumTimers[bankAtk] !== 0,
    statFellThisTurn: nb.statFellThisRound[bankAtk] !== 0,
    sameMoveTurns: nb.EchoedVoiceCounter !== 0 ? nb.EchoedVoiceDamageScale + 1 : 0,
    furyCutterCount: useMonAtk ? 1 : G.disableStructs[bankAtk].furyCutterCounter + 1,
    // Rollout / Ice Ball, Magnitude (71), Present (40), Triple Kick (50 / 100), Beat Up: the engine's defaults are the
    // AI's. Helping Hand, Me First, Assurance, Revenge / Avalanche are skipped by the AI calc.
  };
}

const engineCache = new WeakMap<object, Map<string, DamageResult>>();

/** CalculateBaseDamage(data) followed by the STAB / type step and the crit (see the notes at the top): the C's
 * gBattleMoveDamage * gCritMultiplier / 10 after the type calc. Fills data like the C (attacker / defender data,
 * moveSplit, moveType, resultFlags). */
function CalculateBaseDamageThroughEngine(data: DamageCalc): number {
  const bankAtk = data.bankAtk, bankDef = data.bankDef, move = data.move;
  if (!data.attackerLoaded) PopulateDamageCalcStructWithBaseAttackerData(data);
  if (!data.defenderLoaded) PopulateDamageCalcStructWithBaseDefenderData(data);
  data.moveSplit = CalcMoveSplit(move, bankAtk, bankDef);
  data.moveType = data.monAtk !== null ? GetMonMoveTypeSpecial(data.monAtk, move) : GetMoveTypeSpecial(bankAtk, move);

  const atkAbility = data.atkAbility;
  const attacker = data.monAtk !== null
    ? engineMon(data.monAtk, atkAbility, data.atkStatus1)
    : engineBattler(bankAtk, data.atkStatus1);
  // A resist berry the AI isn't allowed to know about is left off the defender.
  const hideBerry = data.monDef === null && ITEM_EFFECT(bankDef) === "HOLD_EFFECT_WEAKNESS_BERRY"
    && data.defItemEffect !== "HOLD_EFFECT_WEAKNESS_BERRY";
  const defender = data.monDef !== null
    ? engineMon(data.monDef, data.defAbility, data.defStatus1)
    : engineBattler(bankDef, data.defStatus1, hideBerry ? null : undefined);
  const battle: Battle = {
    field: engineField(),
    attacker,
    defender,
    attackerSide: engineSide(SIDE(bankAtk)),
    defenderSide: engineSide(SIDE(bankDef)),
  };
  if (IS_DOUBLE_BATTLE()) {
    if (data.monAtk === null && BATTLER_ALIVE(PARTNER(bankAtk))) battle.attackerAlly = engineBattler(PARTNER(bankAtk), G.battleMons[PARTNER(bankAtk)].status1);
    if (data.monDef === null && BATTLER_ALIVE(PARTNER(bankDef))) battle.defenderAlly = engineBattler(PARTNER(bankDef), G.battleMons[PARTNER(bankDef)].status1);
  }
  const ctx = engineContext(data);

  let cache = engineCache.get(G);
  if (!cache) engineCache.set(G, (cache = new Map()));
  const key = JSON.stringify([move, battle, ctx]);
  let res = cache.get(key);
  if (!res) {
    res = calculateDamage(battle, move, ctx);
    cache.set(key, res);
  }
  if (!res.rolls.length) return 0;
  return Math.min(0x7fffffff, res.rolls[res.rolls.length - 1]);
}

// ---------- AI damage ----------

/** CalcPossibleCritChance: 0 = no crit, 1 = always, 2 = 50%. */
function CalcPossibleCritChance(bankAtk: number, bankDef: number, move: string, monAtk: Pokemon | null, monDef: Pokemon | null): number {
  let atkAbility: string, atkEffect: string, atkSpecies: string, atkAbilitySpecies: string, atkStatus2: number;
  let defAbility: string, defStatus1: number;
  if (monAtk !== null) {
    atkAbility = GetMonAbilityAfterTrace(monAtk, bankDef);
    atkSpecies = atkAbilitySpecies = monAtk.species;
    atkEffect = GetMonItemEffect(monAtk);
    atkStatus2 = 0;
  } else {
    atkAbility = ABILITY(bankAtk);
    atkEffect = ITEM_EFFECT(bankAtk);
    atkSpecies = G.battleMons[bankAtk].species;
    atkAbilitySpecies = GetProperAbilityPopUpSpecies(bankAtk);
    atkStatus2 = G.battleMons[bankAtk].status2;
  }
  if (monDef !== null) {
    defAbility = GetMonAbilityAfterTrace(monDef, bankAtk);
    defStatus1 = monDef.condition;
  } else {
    defAbility = ABILITY(bankDef);
    defStatus1 = G.battleMons[bankDef].status1;
  }
  if (IsTargetAbilityIgnored(defAbility, atkAbility, move)) defAbility = "ABILITY_NONE";

  if (defAbility === "ABILITY_BATTLEARMOR" || defAbility === "ABILITY_SHELLARMOR" || CantScoreACrit(bankAtk, monAtk)
    || G.battleTypeFlags & (C.BATTLE_TYPE_OLD_MAN | C.BATTLE_TYPE_OAK_TUTORIAL) || G.newBS.LuckyChantTimers[SIDE(bankDef)])
    return 0;
  // ABILITY_DRILLBEAK is ABILITY_MERCILESS's slot: the ability acts as Drill Beak on the species that have it.
  if ((IsLaserFocused(bankAtk) && monAtk === null)
    || (atkAbility === "ABILITY_MERCILESS" && !SpeciesHasDrillBeak(atkAbilitySpecies) && defStatus1 & C.STATUS_PSN_ANY)
    || (atkAbility === "ABILITY_MERCILESS" && SpeciesHasDrillBeak(atkAbilitySpecies) && gSpecialMoveFlags(move).gDrillMoves)
    || gSpecialMoveFlags(move).gAlwaysCriticalMoves)
    return 1;
  const dex = gBaseStatsDex(atkSpecies);
  const critChance = 2 * Number((atkStatus2 & C.STATUS2_FOCUS_ENERGY) !== 0)
    + G.newBS.chiStrikeCritBoosts[bankAtk]
    + Number(gSpecialMoveFlags(move).gHighCriticalChanceMoves)
    + Number(atkEffect === "HOLD_EFFECT_SCOPE_LENS")
    + Number(atkAbility === "ABILITY_SUPERLUCK")
    + 2 * Number(atkEffect === "HOLD_EFFECT_LUCKY_PUNCH" && dex === 113)
    + 2 * Number(atkEffect === "HOLD_EFFECT_STICK" && dex === 83)
    + 2 * Number(move === "MOVE_10000000_VOLT_THUNDERBOLT");
  // CRIT_CHANCE_GEN_6 isn't set; the default branch is the same as Gen 6's.
  if (critChance >= 3) return 1;
  if (critChance >= 2) return 2;
  return 0;
}

/** National dex number of a species (SpeciesToNationalPokedexNum). */
const gBaseStatsDex = (species: string) => speciesData_(species)?.dexNum ?? 0;

function rollCrit(bankAtk: number, bankDef: number, move: string, monAtk: Pokemon | null, monDef: Pokemon | null): void {
  const chance = CalcPossibleCritChance(bankAtk, bankDef, move, monAtk, monDef);
  // AIRandom() % chance == 0, as one yes/no choice.
  G.critMultiplier = chance !== 0 && G.rng.below(chance, 1) ? CRIT_MULTIPLIER() : BASE_CRIT_MULTIPLIER();
}

/** Radical Red's AI hit tables (rr-calc trainer_ai.js TWO_TO_FIVE_HIT_MOVES / TWO_HIT_MOVES), as CFRU ids. */
const RR_AI_TWO_TO_FIVE = new Set(["MOVE_ARMTHRUST", "MOVE_BARRAGE", "MOVE_BONERUSH", "MOVE_BULLETSEED", "MOVE_COMETPUNCH",
  "MOVE_DOUBLESLAP", "MOVE_FURYATTACK", "MOVE_FURYSWIPES", "MOVE_ICICLESPEAR", "MOVE_PINMISSILE", "MOVE_ROCKBLAST",
  "MOVE_SCALESHOT", "MOVE_SPIKECANNON", "MOVE_TAILSLAP", "MOVE_WATERSHURIKEN", "MOVE_SURGINGSTRIKES", "MOVE_BEATUP",
  "MOVE_TRIPLEDIVE"]);
const RR_AI_TWO_HITS = new Set(["MOVE_BONEMERANG", "MOVE_DOUBLEHIT", "MOVE_DOUBLEIRONBASH", "MOVE_DOUBLEKICK",
  "MOVE_DRAGONDARTS", "MOVE_DUALCHOP", "MOVE_DUALWINGBEAT", "MOVE_GEARGRIND", "MOVE_TWINEEDLE", "MOVE_TWINBEAM",
  "MOVE_TACHYONCUTTER"]);

function GetNumHitsBasedOnMove(move: string, atkAbility: string, atkSpecies: string): number {
  // RR's (older) AI: 2-5 hit moves count as 2 (5 with Skill Link), two-hit moves as 2, Triple Kick and Triple Axel as
  // six times their first hit (the engine's estimate for them is the first hit's power), anything else as 1.
  if (cfruGame === "radicalred") {
    if (RR_AI_TWO_TO_FIVE.has(move)) return atkAbility === "ABILITY_SKILLLINK" ? 5 : 2;
    if (RR_AI_TWO_HITS.has(move)) return 2;
    if (gBattleMoves(move).effect === "EFFECT_TRIPLE_KICK") return 6;
    return 1;
  }
  let numHits = 1;
  if (move === "MOVE_SURGINGSTRIKES" || (move === "MOVE_WATERSHURIKEN" && atkSpecies === "SPECIES_ASHGRENINJA")) numHits = 3;
  else if (gSpecialMoveFlags(move).gTwoToFiveStrikesMoves) numHits = atkAbility === "ABILITY_SKILLLINK" ? 5 : 3;
  else if (gSpecialMoveFlags(move).gTwoStrikesMoves) numHits = 2;
  return numHits;
}

function GetAIParentalBondMultiplierForMove(move: string, bankAtk: number, numHits: number, ability: string): number {
  let multiplier = 0;
  if (numHits <= 1 && ability === "ABILITY_PARENTALBOND" && IsMoveAffectedByParentalBond(move, bankAtk)) {
    multiplier = move === "MOVE_ASSURANCE" ? 150 : 125; // OLD_PARENTAL_BOND_DAMAGE isn't set
  }
  return multiplier;
}

function AdjustNumHitsForContactDamage(numHits: number, currHP: number, contactDamage: number): number {
  if (contactDamage > 0) {
    let possibleHits = 0;
    do {
      possibleHits += 1;
      currHP -= contactDamage;
    } while (currHP > 0 && possibleHits < numHits);
    if (possibleHits < numHits) numHits = possibleHits;
  }
  return numHits;
}

/** AI_CalcDmg(bankAtk, bankDef, move, damageData): the damage the AI expects (93% roll). damageData may be null
 * (the C's NULL); a given struct is filled in like the C does. */
export function AI_CalcDmg(bankAtk: number, bankDef: number, move: string, damageData: DamageCalc | null): number {
  let damage = 0;
  const resultFlags = AI_SpecialTypeCalc(move, bankAtk, bankDef);
  const effect = gBattleMoves(move).effect;
  if (effect !== "EFFECT_PAIN_SPLIT" && resultFlags & C.MOVE_RESULT_NO_EFFECT) return 0;

  if (damageData === null) damageData = emptyDamageCalc();
  damageData.bankAtk = bankAtk;
  damageData.bankDef = bankDef;
  damageData.move = move;
  damageData.specialFlags |= FLAG_AI_CALC;
  // Quirk: read before the struct is filled, so it's only set if the caller filled the attacker data already.
  const parentalBond = damageData.atkAbility === "ABILITY_PARENTALBOND";

  switch (effect) {
    case "EFFECT_SUPER_FANG":
      damage = idiv(GetBaseCurrentHP(bankDef), 2);
      if (parentalBond) damage += idiv(GetBaseCurrentHP(bankDef), 4);
      return damage;
    case "EFFECT_DRAGON_RAGE":
      return 40 * (parentalBond ? 2 : 1);
    case "EFFECT_SONICBOOM":
      return 20 * (parentalBond ? 2 : 1);
    case "EFFECT_LEVEL_DAMAGE":
      return G.battleMons[bankAtk].level * (parentalBond ? 2 : 1);
    case "EFFECT_PSYWAVE":
      return GetPsywaveDamage(G.battleMons[bankAtk].level, 50) * (parentalBond ? 2 : 1);
    case "EFFECT_MEMENTO":
      if (move === "MOVE_FINALGAMBIT") return G.battleMons[bankAtk].hp;
      return 0;
    case "EFFECT_ENDEAVOR":
      // Quirk: u32 in the C, so "<= 0" only catches 0 (a negative difference wraps to a huge number).
      damage = (GetBaseCurrentHP(bankDef) - GetBaseCurrentHP(bankAtk)) >>> 0;
      if (damage <= 0) return 0;
      return damage;
    case "EFFECT_PAIN_SPLIT": {
      const finalHp = idiv(GetBaseCurrentHP(bankAtk) + GetBaseCurrentHP(bankDef), 2) & 0xffff;
      if (finalHp >= GetBaseCurrentHP(bankDef)) return 0;
      return GetBaseCurrentHP(bankDef) - finalHp;
    }
  }
  if (SPLIT(move) === C.SPLIT_STATUS) return 0;

  G.battleScripting.dmgMultiplier = 1;
  rollCrit(bankAtk, bankDef, move, null, null);
  damageData.resultFlags = resultFlags;
  damage = CalculateBaseDamageThroughEngine(damageData);
  G.battleMoveDamage = damage;
  G.critMultiplier = BASE_CRIT_MULTIPLIER();

  damage = idiv(damage * 93, 100);
  return finishAIDamage(damage, move, bankAtk, bankDef, damageData, () =>
    GetContactDamage(move, bankAtk, bankDef), G.battleMons[bankAtk].hp, (d) => {
    if (gBattleMoves(move).effect === "EFFECT_FALSE_SWIPE"
      || (IsAffectedBySturdy(damageData!.defAbility, bankDef) && NO_MOLD_BREAKERS(damageData!.atkAbility, move))
      || IsAffectedByFocusSash(bankDef))
      d = Math.min(d, G.battleMons[bankDef].hp - 1);
    return d;
  }, () => IsDamageHalvedDueToFullHP(bankDef, damageData!.defAbility, move, damageData!.atkAbility), true);
}

/** The common end of the three AI damage functions: hits, Parental Bond, and the survive checks. */
function finishAIDamage(damage: number, move: string, bankAtk: number, _bankDef: number, data: DamageCalc,
  contactDamage: () => number, atkHP: number, singleHitCap: (d: number) => number, halvedAtFullHP: () => boolean,
  atLeastTwo: boolean): number {
  let numHits = GetNumHitsBasedOnMove(move, data.atkAbility, data.atkSpecies);
  const multiplier = GetAIParentalBondMultiplierForMove(move, bankAtk, numHits, data.atkAbility);
  if (multiplier !== 0) return idiv(damage * multiplier, 100);
  if (atLeastTwo ? numHits >= 2 : numHits > 1) numHits = AdjustNumHitsForContactDamage(numHits, atkHP, contactDamage());
  if (numHits <= 1) damage = singleHitCap(damage);
  else if (halvedAtFullHP()) damage = damage + damage * 2 * (numHits - 1);
  else damage *= numHits;
  return damage;
}

/** AI_CalcPartyDmg(bankAtk, bankDef, move, monAtk, damageData): a party mon attacking from slot bankAtk (96% roll).
 * Quirk: the fixed-damage cases read damageData before the NULL check, as the C does; pass a struct. */
export function AI_CalcPartyDmg(bankAtk: number, bankDef: number, move: string, monAtk: Pokemon, damageData: DamageCalc | null): number {
  let damage: number;
  const resultFlags = TypeCalc(move, bankAtk, bankDef, monAtk);
  const effect = gBattleMoves(move).effect;
  if (effect !== "EFFECT_PAIN_SPLIT" && (SPLIT(move) === C.SPLIT_STATUS || resultFlags & C.MOVE_RESULT_NO_EFFECT)) return 0;
  const pb = () => damageData?.atkAbility === "ABILITY_PARENTALBOND";

  switch (effect) {
    case "EFFECT_SUPER_FANG":
      damage = idiv(GetBaseCurrentHP(bankDef), 2);
      if (pb()) damage += idiv(GetBaseCurrentHP(bankDef), 4);
      return damage;
    case "EFFECT_DRAGON_RAGE":
      return pb() ? 80 : 40;
    case "EFFECT_SONICBOOM":
      return pb() ? 40 : 20;
    case "EFFECT_LEVEL_DAMAGE":
      return monAtk.level * (pb() ? 2 : 1);
    case "EFFECT_PSYWAVE":
      return GetPsywaveDamage(monAtk.level, 50) * (pb() ? 2 : 1);
    case "EFFECT_MEMENTO":
      if (move === "MOVE_FINALGAMBIT") return monAtk.hp;
      return 0;
    case "EFFECT_ENDEAVOR":
      if (G.battleMons[bankDef].hp <= monAtk.hp) return 0;
      return G.battleMons[bankDef].hp - monAtk.hp;
    case "EFFECT_PAIN_SPLIT": {
      const finalHp = Math.max(1, idiv(monAtk.hp + G.battleMons[bankDef].hp, 2)) & 0xffff;
      if (finalHp >= G.battleMons[bankDef].hp) return 0;
      return G.battleMons[bankDef].hp - finalHp;
    }
  }
  if (SPLIT(move) === C.SPLIT_STATUS) return 0;

  G.battleScripting.dmgMultiplier = 1;
  rollCrit(bankAtk, bankDef, move, monAtk, null);
  if (damageData === null) damageData = emptyDamageCalc();
  damageData.bankAtk = bankAtk;
  damageData.bankDef = bankDef;
  damageData.move = move;
  damageData.monAtk = monAtk;
  damageData.specialFlags |= FLAG_AI_CALC;
  damageData.resultFlags = resultFlags;
  damage = CalculateBaseDamageThroughEngine(damageData);
  G.battleMoveDamage = damage;
  G.critMultiplier = BASE_CRIT_MULTIPLIER();

  damage = idiv(damage * 96, 100);
  const data = damageData;
  return finishAIDamage(damage, move, bankAtk, bankDef, data, () => GetContactDamageMonAtk(monAtk, bankDef), monAtk.hp, (d) => {
    if (gBattleMoves(move).effect === "EFFECT_FALSE_SWIPE"
      || (IsAffectedBySturdy(data.defAbility, bankDef) && NO_MOLD_BREAKERS(data.atkAbility, move))
      || IsAffectedByFocusSash(bankDef))
      d = Math.min(d, G.battleMons[bankDef].hp - 1);
    return d;
  }, () => IsDamageHalvedDueToFullHP(bankDef, data.defAbility, move, data.atkAbility), false);
}

/** AI_CalcMonDefDmg(bankAtk, bankDef, move, monDef, damageData): against a party mon going into slot bankDef (96%).
 * Quirk: the fixed-damage cases read damageData before the NULL check, as the C does; pass a struct. */
export function AI_CalcMonDefDmg(bankAtk: number, bankDef: number, move: string, monDef: Pokemon, damageData: DamageCalc | null): number {
  let damage: number;
  const effect = gBattleMoves(move).effect;
  if (effect !== "EFFECT_PAIN_SPLIT"
    && (SPLIT(move) === C.SPLIT_STATUS || AI_TypeCalc(move, bankAtk, bankDef, monDef) & C.MOVE_RESULT_NO_EFFECT))
    return 0;
  const pb = () => damageData?.atkAbility === "ABILITY_PARENTALBOND";

  switch (effect) {
    case "EFFECT_SUPER_FANG":
      damage = idiv(monDef.hp, 2);
      if (pb()) damage += idiv(monDef.hp, 4);
      return damage;
    case "EFFECT_DRAGON_RAGE":
      return pb() ? 80 : 40;
    case "EFFECT_SONICBOOM":
      return pb() ? 40 : 20;
    case "EFFECT_LEVEL_DAMAGE":
      return G.battleMons[bankAtk].level * (pb() ? 2 : 1);
    case "EFFECT_PSYWAVE":
      return GetPsywaveDamage(G.battleMons[bankAtk].level, 50) * (pb() ? 2 : 1);
    case "EFFECT_MEMENTO":
      if (move === "MOVE_FINALGAMBIT") return G.battleMons[bankAtk].hp;
      return 0;
    case "EFFECT_ENDEAVOR":
      if (monDef.hp <= G.battleMons[bankAtk].hp) return 0;
      return monDef.hp - G.battleMons[bankAtk].hp;
    case "EFFECT_PAIN_SPLIT": {
      const finalHp = Math.max(1, idiv(G.battleMons[bankAtk].hp + monDef.hp, 2)) & 0xffff;
      if (finalHp >= monDef.hp) return 0;
      return monDef.hp - finalHp;
    }
    case "EFFECT_BURN_UP":
      if (!IsOfType(bankAtk, "Fire")) return 0;
      break;
    case "EFFECT_POLTERGEIST":
      if (WillPoltergeistFail(monDef.item, GetMonAbilityAfterTrace(monDef, bankAtk))) return 0;
      break;
  }

  G.battleScripting.dmgMultiplier = 1;
  rollCrit(bankAtk, bankDef, move, null, monDef);
  if (damageData === null) damageData = emptyDamageCalc();
  damageData.bankAtk = bankAtk;
  damageData.bankDef = bankDef;
  damageData.move = move;
  damageData.monDef = monDef;
  damageData.specialFlags |= FLAG_AI_CALC;
  damage = CalculateBaseDamageThroughEngine(damageData);
  G.battleMoveDamage = damage;
  G.critMultiplier = BASE_CRIT_MULTIPLIER();

  damage = idiv(damage * 96, 100);
  const data = damageData;
  return finishAIDamage(damage, move, bankAtk, bankDef, data, () => GetContactDamageMonDef(bankAtk, monDef), G.battleMons[bankAtk].hp, (d) => {
    if (gBattleMoves(move).effect === "EFFECT_FALSE_SWIPE") d = Math.min(d, monDef.hp - 1);
    else if (GetMonEntryHazardDamage(monDef, SIDE(bankDef)) === 0) {
      if ((monDef.hp === monDef.maxHP && data.defAbility === "ABILITY_STURDY" && NO_MOLD_BREAKERS(data.atkAbility, move))
        || IsMonAffectedByFocusSash(monDef))
        d = Math.min(d, monDef.hp - 1);
    }
    return d;
  }, () => IsMonDamageHalvedDueToFullHP(monDef, data.defAbility, move, data.atkAbility), false);
}

/** SplintersDamageCalc(bankAtk, bankDef, move): the end-of-turn damage of Stone Axe / Ceaseless Edge splinters.
 * TODO(port): the C ignores the user's ability and item when it has left the field (FLAG_FUTURE_SIGHT_DAMAGE) and
 * rolls no crit; the engine call uses the party mon's ability and item. */
export function SplintersDamageCalc(bankAtk: number, bankDef: number, move: string): number {
  const data = emptyDamageCalc();
  data.bankAtk = bankAtk;
  data.bankDef = bankDef;
  data.move = move;
  data.specialFlags |= FLAG_FUTURE_SIGHT_DAMAGE | FLAG_SPLINTER_DAMAGE;
  const monIdAttacker = G.newBS.splinterAttackerMonId[bankDef];
  const onField = (b: number) => BATTLER_ALIVE(b) && G.battlerPartyIndexes[b] === monIdAttacker;
  if (!(onField(bankAtk) || (IS_DOUBLE_BATTLE() && onField(PARTNER(bankAtk))))) {
    data.monAtk = (SIDE(bankAtk) === B_SIDE_PLAYER ? G.playerParty : G.enemyParty)[monIdAttacker];
  } else data.bankAtk = onField(bankAtk) ? bankAtk : PARTNER(bankAtk);
  const saved = G.critMultiplier;
  G.critMultiplier = BASE_CRIT_MULTIPLIER();
  G.battleMoveDamage = CalculateBaseDamageThroughEngine(data);
  G.critMultiplier = saved;
  return G.battleMoveDamage;
}

/** CalcVisualBasePower(bankAtk, bankDef, move, ignoreDef): the move's power as the menu shows it.
 * TODO(port): GetBasePower / AdjustBasePower come from the engine's power (its turn context is the AI calc's, not the
 * menu's), then the Solar Beam / Dynamax Cannon adjustments are applied as in the C. */
export function CalcVisualBasePower(bankAtk: number, bankDef: number, move: string, ignoreDef: boolean): number {
  const data = emptyDamageCalc();
  data.bankAtk = bankAtk;
  data.bankDef = bankDef;
  data.move = move;
  data.specialFlags = FLAG_CHECKING_FROM_MENU | (ignoreDef ? FLAG_IGNORE_TARGET : 0);
  PopulateDamageCalcStructWithBaseAttackerData(data);
  data.moveSplit = CalcMoveSplit(move, bankAtk, bankDef);
  data.moveType = GetMoveTypeSpecial(bankAtk, move);
  if (!ignoreDef) PopulateDamageCalcStructWithBaseDefenderData(data);

  const battle: Battle = {
    field: engineField(),
    attacker: engineBattler(bankAtk, data.atkStatus1),
    defender: engineBattler(bankDef, G.battleMons[bankDef].status1),
    attackerSide: engineSide(SIDE(bankAtk)),
    defenderSide: engineSide(SIDE(bankDef)),
  };
  const res = calculateDamage(battle, move, { ...engineContext(data), isCrit: false });
  let power = res.basePower || gBattleMoves(move).power;
  switch (move) {
    case "MOVE_SOLARBEAM":
    case "MOVE_SOLARBLADE":
      if (G.battleWeather & (C.WEATHER_RAIN_ANY | C.WEATHER_SANDSTORM_ANY | C.WEATHER_HAIL_ANY | C.WEATHER_FOG_ANY | C.WEATHER_AIR_CURRENT_PRIMAL)
        && WEATHER_HAS_EFFECT() && !ItemEffectIgnoresSunAndRain(data.atkItemEffect))
        power = idiv(power, 2);
      break;
    case "MOVE_DYNAMAXCANNON":
    case "MOVE_BEHEMOTHBLADE":
    case "MOVE_BEHEMOTHBASH":
      if (IsDynamaxed(bankDef)) power *= 2;
      break;
  }
  return power & 0xffff;
}
