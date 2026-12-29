// ai_util.c, second half (BadIdeaToPutToSleep … DecreaseViability): "is it a good or bad idea to..." checks, move
// prediction helpers, moveset scans (*InMoveset), battle-history checks, the "only bad moves left" switch rule,
// Z-Move and Dynamax decisions, and the viability helpers. util.ts re-exports everything here; other AI files import
// these names from ./util.ts.

import {
  ABILITY, ABILITY_ON_FIELD, AI_STAT_CAN_RISE, B_SIDE_PLAYER, BATTLER_ALIVE, BATTLER_MAX_HP, BATTLER_SEMI_INVULNERABLE,
  C, CHOICED_MOVE, FOE, G, GetBattlerAtPosition, GetBattlerPosition, IS_BEHIND_SUBSTITUTE, IS_DOUBLE_BATTLE,
  IS_SINGLE_BATTLE, ITEM, IsDoubleBattle, MAX_MON_MOVES, MOVE_FFFF, MOVE_PREDICTION_SWITCH, PARTNER, PARTY_SIZE,
  SAVED_CONSUMED_ITEMS, SIDE, SPECIES, STAT_ACC, STAT_ATK, STAT_DEF, STAT_EVASION, STAT_SPATK, STAT_SPDEF, STAT_SPEED,
  STAT_STAGE, STAT_STAGE_MAX, STAT_STAGE_MIN, STAT_CAN_FALL, emptyAIScript, gBitTable, idiv, mulU32, toS16, toU16,
  toU32, toU8, type AIScript, type Pokemon, RADICAL_RED,
} from "./state.ts";
import { gBattleMoves, gSpecialMoveFlags } from "./data.ts";
import {
  AbilityPreventsLoweringStat, AbilityRaisesOneStatWhenSomeStatIsLowered, AccuracyCalc, AI_SpecialTypeCalc,
  APPLY_QUICK_STAT_MOD, AreDefensesHigherThanOffenses, CalcMoveSplit, CalcMoveSplitFromParty, CanBeBurned,
  CanBeChoiceLocked, CanBeConfused, CanBeFrozen, CanBeInfatuated, CanBeParalyzed, CanBePoisoned, CanBePutToSleep,
  CanBeTormented, CanDynamax, CanKnockOffItem, CanTransferItem, CanUseZMove, CheckContact, CheckMoveLimitations,
  CheckMoveLimitationsFromParty, CheckRecoil, CheckSoundMove, DoesProtectionMoveBlockMove, FindMovePositionInMoveset,
  GetBaseMoveTarget, GetMaxMove, GetMaxMoveByMove, GetMonAbility, GetMonItemEffect, GetMoveTypeSpecial,
  GetNumRaidShieldsUp, HasRaidShields, IsAffectedByDisguse, IsAnyMaxMove, IsBerry, IsChoiceItemEffectOrAbility,
  IsClearBodyAbility, IsDynamaxed, IsGravityActive, IsMockBattle, IsPlayerInControl, IsRaidBattle,
  IsRaidBossUsingRegularMove, IsTagBattle, IsTargetAbilityIgnored, IsTargetAbilityIgnoredNoMove, IsTrickRoomActive,
  IsTrickRoomOnLastTurn, IsTypeZCrystal, ITEM_EFFECT, LoadPartyRange, MathMin, MonCanDynamax,
  MonCanUseMaxMoveWithEffect, MoveBlockedBySubstitute, MoveIgnoresSubstitutes, MoveInMonMovesetThatCanChangeByGigantamaxing,
  MoveInMoveset, PlayerHasNoMonsLeftThatCanDynamax, PriorityCalc, SPLIT, SpeedCalc, StatsMaxed, ViableMonCountFromBank,
  WEATHER_HAS_EFFECT,
} from "./bridge.ts";
import {
  CAN_SWITCH_OUT, CalcSecondaryEffectChance, Can2HKO, CanKnockOut, ClearStrongestMoveAndCanKnockOut,
  FasterThanEntireTeam, GetAIChosenMove, GetBattleMonMove, GetFinalAIMoveDamage, GetStrongestMove,
  IsDamagingMoveUnusable, IsStatRecoilMove, IsTakingSecondaryDamage, IsTrapped, MoveKnocksOutAfterDynamax,
  MoveKnocksOutXHits, MoveWillHit, MoveWouldHitFirst, ResistsAllMoves, WallsFoe, WillBeFasterAfterSpeedDrop,
  WillFaintFromSecondaryDamage,
} from "./util.ts";
import {
  BankLikelyToUseMoveSplit, GetAmountToRecoverBy, GetBankFightingStyle, MoveSplitOnTeam, ShouldUseFakeOut,
} from "./advanced.ts";
import { GetMostSuitableMonToSwitchIntoFlags } from "./switching.ts";
import { PopulateAIScriptStructWithBaseAttackerData, PopulateAIScriptStructWithBaseDefenderData } from "./master.ts";
import { AIScript_Negatives } from "./negatives.ts";

/** BANK_RAID_BOSS (include/new/dynamax.h) */
const BANK_RAID_BOSS = () => GetBattlerAtPosition(C.B_POSITION_OPPONENT_LEFT);
/** BATTLE_STATS_NO: the stat stages run STAT_ATK .. STAT_EVASION. */
const BATTLE_STATS_NO = STAT_EVASION + 1;

/** One loop over a battler's usable moves (GetBattleMonMove until MOVE_NONE, skipping limited slots), as most
 * *InMoveset functions do. Returns true as soon as test does. */
function anyUsableMove(bank: number, check: number, test: (move: string, i: number) => boolean): boolean {
  const moveLimitations = toU8(CheckMoveLimitations(bank, 0, check));
  for (let i = 0; i < MAX_MON_MOVES; ++i) {
    const move = GetBattleMonMove(bank, i);
    if (move === "MOVE_NONE") break;
    if (!(gBitTable(i) & moveLimitations) && test(move, i)) return true;
  }
  return false;
}

/** Hydration curing the status at the end of this turn's rain. */
const hydrationCures = (defAbility: string) =>
  defAbility === "ABILITY_HYDRATION" && (G.battleWeather & C.WEATHER_RAIN_ANY) !== 0
  && G.wishFutureKnock.weatherDuration !== 1 && WEATHER_HAS_EFFECT();

const partnerHasHealer = (bankDef: number) =>
  IS_DOUBLE_BATTLE() && BATTLER_ALIVE(PARTNER(bankDef)) && ABILITY(PARTNER(bankDef)) === "ABILITY_HEALER";

const isFrontier = () => (G.battleTypeFlags & C.BATTLE_TYPE_FRONTIER) !== 0;
/** Radical Red counts the cure berries against paralysis, burn and poison in every battle (per rr-calc). */
const berriesCount = () => isFrontier() || RADICAL_RED();

// ---------- Status ideas ----------

export function BadIdeaToPutToSleep(bankDef: number, bankAtk: number): boolean {
  const defItemEffect = ITEM_EFFECT(bankDef);
  const defAbility = ABILITY(bankDef);

  // The cure-berry checks only apply in the Battle Frontier.
  return !CanBePutToSleep(bankDef, bankAtk, true)
    || (G.statuses3[bankDef] & C.STATUS3_YAWN) !== 0
    || (isFrontier() && defItemEffect === "HOLD_EFFECT_CURE_SLP")
    || (isFrontier() && defItemEffect === "HOLD_EFFECT_CURE_STATUS")
    || defAbility === "ABILITY_EARLYBIRD"
    || defAbility === "ABILITY_SHEDSKIN"
    || (defAbility === "ABILITY_SYNCHRONIZE" && CanBePutToSleep(bankAtk, bankDef, true))
    || hydrationCures(defAbility)
    || partnerHasHealer(bankDef);
}

export function BadIdeaToPoison(bankDef: number, bankAtk: number): boolean {
  const defItemEffect = ITEM_EFFECT(bankDef);
  const defAbility = ABILITY(bankDef);
  const atkAbility = ABILITY(bankAtk);

  return !CanBePoisoned(bankDef, bankAtk, true)
    || (berriesCount() && defItemEffect === "HOLD_EFFECT_CURE_PSN")
    || (berriesCount() && defItemEffect === "HOLD_EFFECT_CURE_STATUS")
    || defAbility === "ABILITY_SHEDSKIN"
    || defAbility === "ABILITY_POISONHEAL"
    // Radical Red: Magic Guard always counts against poison (per rr-calc).
    || (defAbility === "ABILITY_MAGICGUARD" && (RADICAL_RED() || (!DoubleDamageWithStatusMoveInMovesetThatAffects(bankAtk, bankDef)
      && !MoveInMoveset("MOVE_VENOSHOCK", bankAtk))))
    || defAbility === "ABILITY_QUICKFEET"
    || (defAbility === "ABILITY_SYNCHRONIZE" && CanBePoisoned(bankAtk, bankDef, true) && !GoodIdeaToPoisonSelf(bankAtk))
    || (defAbility === "ABILITY_MARVELSCALE" && PhysicalMoveInMoveset(bankAtk))
    || (defAbility === "ABILITY_NATURALCURE" && CAN_SWITCH_OUT(bankDef))
    || (defAbility === "ABILITY_TOXICBOOST" && RealPhysicalMoveInMoveset(bankDef))
    || (defAbility === "ABILITY_GUTS" && RealPhysicalMoveInMoveset(bankDef))
    // Poison Touch will do the job through contact instead.
    || (atkAbility === "ABILITY_POISONTOUCH" && ContactMovesThatAffectTargetInMoveset(bankAtk, bankDef))
    || hydrationCures(defAbility)
    || partnerHasHealer(bankDef)
    || MoveInMoveset("MOVE_FACADE", bankDef)
    || MoveInMoveset("MOVE_PSYCHOSHIFT", bankDef);
}

export function GoodIdeaToPoisonSelf(bankAtk: number): boolean {
  const atkAbility = ABILITY(bankAtk);

  return CanBePoisoned(bankAtk, bankAtk, false)
    && (atkAbility === "ABILITY_MARVELSCALE"
      || atkAbility === "ABILITY_POISONHEAL"
      || atkAbility === "ABILITY_QUICKFEET"
      || atkAbility === "ABILITY_MAGICGUARD"
      || (atkAbility === "ABILITY_TOXICBOOST" && RealPhysicalMoveInMoveset(bankAtk))
      || (atkAbility === "ABILITY_GUTS" && RealPhysicalMoveInMoveset(bankAtk))
      || MoveInMoveset("MOVE_FACADE", bankAtk)
      || MoveInMoveset("MOVE_PSYCHOSHIFT", bankAtk));
}

export function BadIdeaToParalyze(bankDef: number, bankAtk: number): boolean {
  const defItemEffect = ITEM_EFFECT(bankDef);
  const defAbility = ABILITY(bankDef);

  return !CanBeParalyzed(bankDef, bankAtk, true)
    || (berriesCount() && defItemEffect === "HOLD_EFFECT_CURE_PAR")
    || (berriesCount() && defItemEffect === "HOLD_EFFECT_CURE_STATUS")
    || defAbility === "ABILITY_SHEDSKIN"
    || defAbility === "ABILITY_QUICKFEET"
    || (defAbility === "ABILITY_SYNCHRONIZE" && CanBeParalyzed(bankAtk, bankDef, true) && !GoodIdeaToParalyzeSelf(bankAtk))
    || (defAbility === "ABILITY_MARVELSCALE" && PhysicalMoveInMoveset(bankAtk))
    || (defAbility === "ABILITY_NATURALCURE" && CAN_SWITCH_OUT(bankDef))
    || (defAbility === "ABILITY_GUTS" && RealPhysicalMoveInMoveset(bankDef))
    || hydrationCures(defAbility)
    || partnerHasHealer(bankDef)
    || MoveInMoveset("MOVE_FACADE", bankDef)
    || MoveInMoveset("MOVE_PSYCHOSHIFT", bankDef)
    || (!RADICAL_RED() && MoveInMoveset("MOVE_REST", bankDef)); // no Rest rule in Radical Red (per rr-calc)
}

export function GoodIdeaToParalyzeSelf(bankAtk: number): boolean {
  const atkAbility = ABILITY(bankAtk);

  return CanBeParalyzed(bankAtk, bankAtk, false)
    && (atkAbility === "ABILITY_MARVELSCALE"
      || atkAbility === "ABILITY_QUICKFEET"
      || (atkAbility === "ABILITY_GUTS" && RealPhysicalMoveInMoveset(bankAtk))
      || MoveInMoveset("MOVE_FACADE", bankAtk)
      || MoveInMoveset("MOVE_PSYCHOSHIFT", bankAtk));
}

export function BadIdeaToBurn(bankDef: number, bankAtk: number): boolean {
  const defItemEffect = ITEM_EFFECT(bankDef);
  const defAbility = ABILITY(bankDef);

  return !CanBeBurned(bankDef, bankAtk, true)
    || (berriesCount() && defItemEffect === "HOLD_EFFECT_CURE_BRN")
    || (berriesCount() && defItemEffect === "HOLD_EFFECT_CURE_STATUS")
    || defAbility === "ABILITY_SHEDSKIN"
    // Radical Red: Magic Guard always counts against burn (per rr-calc).
    || (defAbility === "ABILITY_MAGICGUARD" && (RADICAL_RED() || !DoubleDamageWithStatusMoveInMovesetThatAffects(bankAtk, bankDef)))
    || defAbility === "ABILITY_QUICKFEET"
    || (defAbility === "ABILITY_SYNCHRONIZE" && CanBeBurned(bankAtk, bankDef, true) && !GoodIdeaToBurnSelf(bankAtk))
    || (defAbility === "ABILITY_MARVELSCALE" && PhysicalMoveInMoveset(bankAtk))
    || (defAbility === "ABILITY_NATURALCURE" && CAN_SWITCH_OUT(bankDef))
    || (defAbility === "ABILITY_FLAREBOOST" && SpecialMoveInMoveset(bankDef))
    || (defAbility === "ABILITY_GUTS" && RealPhysicalMoveInMoveset(bankDef))
    || hydrationCures(defAbility)
    || partnerHasHealer(bankDef)
    || MoveInMoveset("MOVE_FACADE", bankDef)
    || MoveInMoveset("MOVE_PSYCHOSHIFT", bankDef);
}

export function GoodIdeaToBurnSelf(bankAtk: number): boolean {
  const atkAbility = ABILITY(bankAtk);

  return CanBeBurned(bankAtk, bankAtk, false)
    && (atkAbility === "ABILITY_QUICKFEET"
      || atkAbility === "ABILITY_HEATPROOF"
      || atkAbility === "ABILITY_MAGICGUARD"
      || (atkAbility === "ABILITY_FLAREBOOST" && SpecialMoveInMoveset(bankAtk))
      || (atkAbility === "ABILITY_GUTS" && RealPhysicalMoveInMoveset(bankAtk))
      || MoveInMoveset("MOVE_FACADE", bankAtk)
      || MoveInMoveset("MOVE_PSYCHOSHIFT", bankAtk));
}

export function GoodIdeaToFrostbiteSelf(bankAtk: number): boolean {
  const atkAbility = ABILITY(bankAtk);

  return CanBeFrozen(bankAtk, bankAtk, false)
    && (atkAbility === "ABILITY_QUICKFEET"
      || (atkAbility === "ABILITY_GUTS" && RealPhysicalMoveInMoveset(bankAtk))
      || MoveInMoveset("MOVE_FACADE", bankAtk)
      || MoveInMoveset("MOVE_PSYCHOSHIFT", bankAtk));
}

export function BadIdeaToFreeze(bankDef: number, bankAtk: number): boolean {
  const defAbility = ABILITY(bankDef);
  const defItemEffect = ITEM_EFFECT(bankDef);

  // Freezing only comes from Flinging a one-use item, so the cure berries count in every battle here.
  return !CanBeFrozen(bankDef, bankAtk, true)
    || defItemEffect === "HOLD_EFFECT_CURE_FRZ"
    || defItemEffect === "HOLD_EFFECT_CURE_STATUS"
    || (defAbility === "ABILITY_SYNCHRONIZE" && CanBeFrozen(bankAtk, bankDef, true))
    || (defAbility === "ABILITY_NATURALCURE" && CAN_SWITCH_OUT(bankDef))
    || UnfreezingMoveInMoveset(bankDef);
}

export function BadIdeaToMakeContactWith(bankAtk: number, bankDef: number): boolean {
  const atkAbility = ABILITY(bankAtk);
  let badIdea = false;

  // (Tangling Hair and Iron Barbs aren't defined in Unbound, so the C leaves their cases out.)
  switch (ABILITY(bankDef)) {
    case "ABILITY_EFFECTSPORE":
      badIdea = CanBePoisoned(bankAtk, bankDef, true) || CanBeParalyzed(bankAtk, bankDef, true)
        || CanBePutToSleep(bankAtk, bankDef, true);
      break;
    case "ABILITY_POISONPOINT":
      badIdea = CanBePoisoned(bankAtk, bankDef, true);
      break;
    case "ABILITY_STATIC":
      badIdea = CanBeParalyzed(bankAtk, bankDef, true);
      break;
    case "ABILITY_FLAMEBODY":
      badIdea = CanBeBurned(bankAtk, bankDef, true);
      break;
    case "ABILITY_CUTECHARM":
      badIdea = CanBeInfatuated(bankAtk, bankDef);
      break;
    case "ABILITY_AFTERMATH":
      badIdea = !ABILITY_ON_FIELD("ABILITY_DAMP") && atkAbility !== "ABILITY_MAGICGUARD";
      break;
    case "ABILITY_GOOEY":
      // Quirk: checks gBankAttacker's Speed, not bankAtk's.
      badIdea = STAT_CAN_FALL(G.bankAttacker, STAT_SPEED) && atkAbility !== "ABILITY_MIRRORARMOR";
      break;
    case "ABILITY_ROUGHSKIN":
      badIdea = atkAbility !== "ABILITY_MAGICGUARD";
      break;
    case "ABILITY_PICKPOCKET":
      // The target may lose its own item before the end of the turn, so its current item isn't checked.
      badIdea = atkAbility !== "ABILITY_STICKYHOLD"
        && CanTransferItem(SPECIES(bankAtk), ITEM(bankAtk))
        && CanTransferItem(SPECIES(bankDef), ITEM(bankAtk));
      break;
    case "ABILITY_MUMMY":
    case "ABILITY_WANDERINGSPIRIT":
    case "ABILITY_COTTONDOWN":
    case "ABILITY_PERISHBODY":
      return true;
  }

  if (ITEM_EFFECT(bankDef) === "HOLD_EFFECT_ROCKY_HELMET" && atkAbility !== "ABILITY_MAGICGUARD") badIdea = true;

  if (!badIdea && HasContactProtectionMoveInMoveset(bankDef)) badIdea = true;

  return badIdea;
}

// ---------- Stat raising ideas ----------

export function BadIdeaToRaiseStatAgainst(bankAtk: number, bankDef: number, checkDefAbility: boolean): boolean {
  return IsMovePredictionPhazingMove(bankDef, bankAtk)
    // The foe will put the AI to sleep after it sets up.
    || (IsMovePredictionHighAccSleepingMove(bankDef, bankAtk) && SpeedCalc(bankDef) < SpeedCalc(bankAtk))
    || HasUsedPhazingMoveThatAffects(bankDef, bankAtk)
    // Unaware would ignore the boosts.
    || (checkDefAbility && ABILITY(bankDef) === "ABILITY_UNAWARE" && !WillFaintFromSecondaryDamage(bankDef));
}

export function BadIdeaToRaiseAttackAgainst(bankAtk: number, bankDef: number, amount: number, checkPartner: boolean): boolean {
  const checkingOriginalTarget = checkPartner;

  if (BadIdeaToRaiseStatAgainst(bankAtk, bankDef, checkingOriginalTarget)
    || HasUsedMoveWithEffect(bankDef, "EFFECT_ATTACK_DOWN_2"))
    return true;

  if (checkingOriginalTarget
    && MoveInMoveset("MOVE_KINGSSHIELD", bankDef) && CheckContact(GetStrongestMove(bankAtk, bankDef), bankAtk, bankDef))
    return true;

  if (amount <= 1) {
    if (HasUsedMoveWithEffect(bankDef, "EFFECT_ATTACK_DOWN")
      || HasUsedMoveWithEffect(bankDef, "EFFECT_TICKLE")
      || HasUsedMoveWithEffect(bankDef, "EFFECT_PLAY_NICE")
      || ((G.battleMons[bankAtk].status1 & C.STATUS1_PSN_ANY) && HasUsedMoveWithEffect(bankDef, "EFFECT_VENOM_DRENCH"))
      || HasUsedMoveWithEffectHigherThanChance(bankDef, "EFFECT_ATTACK_DOWN_HIT", 75))
      return true;
  }

  // Also check the other foe, once.
  if (checkPartner && IS_DOUBLE_BATTLE() && BATTLER_ALIVE(PARTNER(bankDef)))
    return BadIdeaToRaiseAttackAgainst(bankAtk, PARTNER(bankDef), amount, false);

  return false;
}

export function BadIdeaToRaiseDefenseAgainst(bankAtk: number, bankDef: number, amount: number, checkPartner: boolean): boolean {
  const checkingOriginalTarget = checkPartner;

  if (BadIdeaToRaiseStatAgainst(bankAtk, bankDef, checkingOriginalTarget)
    || HasUsedMoveWithEffect(bankDef, "EFFECT_DEFENSE_DOWN_2"))
    return true;

  if (checkingOriginalTarget
    && MoveInMoveset("MOVE_OBSTRUCT", bankDef) && CheckContact(GetStrongestMove(bankAtk, bankDef), bankAtk, bankDef))
    return true;

  if (amount <= 1) {
    if (HasUsedMoveWithEffect(bankDef, "EFFECT_DEFENSE_DOWN")
      || HasUsedMoveWithEffect(bankDef, "EFFECT_TICKLE")
      || HasUsedMoveWithEffectHigherThanChance(bankDef, "EFFECT_DEFENSE_DOWN_HIT", 75))
      return true;
  }

  if (checkPartner && IS_DOUBLE_BATTLE() && BATTLER_ALIVE(PARTNER(bankDef)))
    return BadIdeaToRaiseDefenseAgainst(bankAtk, PARTNER(bankDef), amount, false);

  return false;
}

export function BadIdeaToRaiseSpAttackAgainst(bankAtk: number, bankDef: number, amount: number, checkPartner: boolean): boolean {
  const checkingOriginalTarget = checkPartner;

  if (BadIdeaToRaiseStatAgainst(bankAtk, bankDef, checkingOriginalTarget)
    || HasUsedMoveWithEffect(bankDef, "EFFECT_SPECIAL_ATTACK_DOWN_2"))
    return true;

  if (amount <= 1) {
    if (HasUsedMoveWithEffect(bankDef, "EFFECT_SPECIAL_ATTACK_DOWN")
      || HasUsedMoveWithEffect(bankDef, "EFFECT_PLAY_NICE")
      || ((G.battleMons[bankAtk].status1 & C.STATUS1_PSN_ANY) && HasUsedMoveWithEffect(bankDef, "EFFECT_VENOM_DRENCH"))
      || HasUsedMoveWithEffectHigherThanChance(bankDef, "EFFECT_SPECIAL_ATTACK_DOWN_HIT", 75))
      return true;
  }

  if (checkPartner && IS_DOUBLE_BATTLE() && BATTLER_ALIVE(PARTNER(bankDef)))
    return BadIdeaToRaiseSpAttackAgainst(bankAtk, PARTNER(bankDef), amount, false);

  return false;
}

export function BadIdeaToRaiseSpDefenseAgainst(bankAtk: number, bankDef: number, amount: number, checkPartner: boolean): boolean {
  const checkingOriginalTarget = checkPartner;

  if (BadIdeaToRaiseStatAgainst(bankAtk, bankDef, checkingOriginalTarget)
    || HasUsedMoveWithEffect(bankDef, "EFFECT_SPECIAL_DEFENSE_DOWN_2")
    || HasUsedMoveWithEffectHigherThanChance(bankDef, "EFFECT_SPECIAL_DEFENSE_DOWN_2_HIT", 75))
    return true;

  if (amount <= 1) {
    if (HasUsedMoveWithEffect(bankDef, "EFFECT_SPECIAL_DEFENSE_DOWN")
      || HasUsedMoveWithEffectHigherThanChance(bankDef, "EFFECT_SPECIAL_DEFENSE_DOWN_HIT", 75))
      return true;
  }

  if (checkPartner && IS_DOUBLE_BATTLE() && BATTLER_ALIVE(PARTNER(bankDef)))
    return BadIdeaToRaiseSpDefenseAgainst(bankAtk, PARTNER(bankDef), amount, false);

  return false;
}

export function BadIdeaToRaiseSpeedAgainst(bankAtk: number, bankDef: number, amount: number, checkPartner: boolean): boolean {
  const checkingOriginalTarget = checkPartner;

  if (IsTrickRoomActive() && !IsTrickRoomOnLastTurn()) return true;

  if (BadIdeaToRaiseStatAgainst(bankAtk, bankDef, checkingOriginalTarget)
    || HasUsedMoveWithEffect(bankDef, "EFFECT_SPEED_DOWN_2"))
    return true;

  if (amount <= 1) {
    if (HasUsedMoveWithEffect(bankDef, "EFFECT_SPEED_DOWN")
      || ((G.battleMons[bankAtk].status1 & C.STATUS1_PSN_ANY) && HasUsedMoveWithEffect(bankDef, "EFFECT_VENOM_DRENCH"))
      || HasUsedMoveWithEffectHigherThanChance(bankDef, "EFFECT_SPEED_DOWN_HIT", 75))
      return true;
  }

  if (checkPartner && IS_DOUBLE_BATTLE() && BATTLER_ALIVE(PARTNER(bankDef)))
    return BadIdeaToRaiseSpeedAgainst(bankAtk, PARTNER(bankDef), amount, false);

  return false;
}

export function BadIdeaToRaiseAccuracyAgainst(bankAtk: number, bankDef: number, amount: number, checkPartner: boolean): boolean {
  const checkingOriginalTarget = checkPartner;

  if (BadIdeaToRaiseStatAgainst(bankAtk, bankDef, checkingOriginalTarget)
    || HasUsedMoveWithEffect(bankDef, "EFFECT_ACCURACY_DOWN_2"))
    return true;

  if (amount <= 1) {
    if (HasUsedMoveWithEffect(bankDef, "EFFECT_ACCURACY_DOWN")
      || HasUsedMoveWithEffectHigherThanChance(bankDef, "EFFECT_ACCURACY_DOWN_HIT", 75))
      return true;
  }

  if (checkPartner && IS_DOUBLE_BATTLE() && BATTLER_ALIVE(PARTNER(bankDef)))
    return BadIdeaToRaiseAccuracyAgainst(bankAtk, PARTNER(bankDef), amount, false);

  return false;
}

export function BadIdeaToRaiseEvasionAgainst(bankAtk: number, bankDef: number, amount: number, checkPartner: boolean): boolean {
  const checkingOriginalTarget = checkPartner;

  if (BadIdeaToRaiseStatAgainst(bankAtk, bankDef, checkingOriginalTarget)
    || HasUsedMoveWithEffect(bankDef, "EFFECT_EVASION_DOWN_2"))
    return true;

  // The evasion would be ignored.
  // Quirk: Foresight / Miracle Eye are read from the attacker (the one raising evasion), and Miracle Eye's STATUS3
  // bit is tested against status2.
  if (checkingOriginalTarget
    && (ABILITY(bankDef) === "ABILITY_KEENEYE"
      || (G.battleMons[bankAtk].status2 & C.STATUS2_FORESIGHT)
      || (G.battleMons[bankAtk].status2 & C.STATUS3_MIRACLE_EYED)))
    return true;

  if (amount <= 1) {
    if (HasUsedMoveWithEffect(bankDef, "EFFECT_EVASION_DOWN")
      || HasUsedMoveWithEffectHigherThanChance(bankDef, "EFFECT_EVASION_DOWN_HIT", 75))
      return true;
  }

  if (checkPartner && IS_DOUBLE_BATTLE() && BATTLER_ALIVE(PARTNER(bankDef)))
    return BadIdeaToRaiseEvasionAgainst(bankAtk, PARTNER(bankDef), amount, false);

  return false;
}

export function GoodIdeaToRaiseAttackAgainst(bankAtk: number, bankDef: number, amount: number): boolean {
  return !BadIdeaToRaiseAttackAgainst(bankAtk, bankDef, amount, true) && RealPhysicalMoveInMoveset(bankAtk);
}

/** 0 = no, 1 = the foe is likely to attack physically, 2 = the AI has Body Press (the C returns these in a bool8). */
export function GoodIdeaToRaiseDefenseAgainst(bankAtk: number, bankDef: number, amount: number): number {
  if (!BadIdeaToRaiseDefenseAgainst(bankAtk, bankDef, amount, true)) {
    if (BankLikelyToUseMoveSplit(bankDef, GetBankFightingStyle(bankDef)) === C.SPLIT_PHYSICAL) return 1;
    else if (MoveInMoveset("MOVE_BODYPRESS", bankAtk)) return 2;
  }

  return 0;
}

export function GoodIdeaToRaiseSpAttackAgainst(bankAtk: number, bankDef: number, amount: number): boolean {
  return !BadIdeaToRaiseSpAttackAgainst(bankAtk, bankDef, amount, true) && SpecialMoveInMoveset(bankAtk);
}

export function GoodIdeaToRaiseSpDefenseAgainst(bankAtk: number, bankDef: number, amount: number): boolean {
  return !BadIdeaToRaiseSpDefenseAgainst(bankAtk, bankDef, amount, true)
    && BankLikelyToUseMoveSplit(bankDef, GetBankFightingStyle(bankDef)) === C.SPLIT_SPECIAL;
}

export function GoodIdeaToRaiseSpeedAgainst(bankAtk: number, bankDef: number, amount: number, atkSpeed: number,
  defSpeed: number): boolean {
  atkSpeed = toU16(atkSpeed);
  defSpeed = toU16(defSpeed);

  if (!BATTLER_ALIVE(bankDef)) return false;

  if (!BadIdeaToRaiseSpeedAgainst(bankAtk, bankDef, amount, true)) {
    // The semi-smart AI only looks at the current foe.
    if (toU32(G.ai.aiFlags) <= C.AI_SCRIPT_SEMI_SMART) return atkSpeed <= defSpeed;
    else return !FasterThanEntireTeam(atkSpeed, bankDef);
  }

  return false;
}

export function GoodIdeaToRaiseAccuracyAgainst(bankAtk: number, bankDef: number, amount: number): boolean {
  return !BadIdeaToRaiseAccuracyAgainst(bankAtk, bankDef, amount, true)
    && MoveInMovesetWithAccuracyLessThan(bankAtk, bankDef, 90, true);
}

export function GoodIdeaToRaiseEvasionAgainst(bankAtk: number, bankDef: number, amount: number): boolean {
  return !BadIdeaToRaiseEvasionAgainst(bankAtk, bankDef, amount, true);
}

// ---------- Stat lowering ideas ----------

/** Radical Red's GoodIdeaToLower* ability test (per rr-calc): only Clear Body (and Full Metal Body), Hyper Cutter for
 * Attack, Contrary for all; Defiant and Competitive for all but Speed and accuracy. */
const rrDropNotBlocked = (defAbility: string, stat: number) =>
  !IsClearBodyAbility(defAbility)
  && !(stat === STAT_ATK && defAbility === "ABILITY_HYPERCUTTER")
  && defAbility !== "ABILITY_CONTRARY"
  && !(stat !== STAT_SPEED && stat !== STAT_ACC && (defAbility === "ABILITY_DEFIANT" || defAbility === "ABILITY_COMPETITIVE"));

/** The foe's ability lets the drop through and doesn't punish it. */
const dropNotBlocked = (defAbility: string, stat: number) => RADICAL_RED() ? rrDropNotBlocked(defAbility, stat) :
  !IsClearBodyAbility(defAbility)
  && !AbilityPreventsLoweringStat(defAbility, stat)
  && !AbilityRaisesOneStatWhenSomeStatIsLowered(defAbility)
  && defAbility !== "ABILITY_CONTRARY";

export function GoodIdeaToLowerAttack(bankDef: number, bankAtk: number, move: string): boolean {
  // No point lowering stats of a foe that will be KOd first.
  if (!MoveWouldHitFirst(move, bankAtk, bankDef) && CanKnockOut(bankAtk, bankDef)) return false;

  // Or of one about to faint anyway.
  if (WillFaintFromSecondaryDamage(bankDef)) return false;

  const defAbility = ABILITY(bankDef);

  return STAT_STAGE(bankDef, STAT_ATK) > 4 && RealPhysicalMoveInMoveset(bankDef)
    && dropNotBlocked(defAbility, STAT_ATK);
}

export function GoodIdeaToLowerDefense(bankDef: number, bankAtk: number, move: string): boolean {
  if (!MoveWouldHitFirst(move, bankAtk, bankDef) && CanKnockOut(bankAtk, bankDef)) return false;

  const defAbility = ABILITY(bankDef);

  return STAT_STAGE(bankDef, STAT_DEF) > 4
    && PhysicalMoveInMoveset(bankAtk)
    && dropNotBlocked(defAbility, STAT_DEF);
}

export function GoodIdeaToLowerSpAtk(bankDef: number, bankAtk: number, move: string): boolean {
  if (!MoveWouldHitFirst(move, bankAtk, bankDef) && CanKnockOut(bankAtk, bankDef)) return false;

  const defAbility = ABILITY(bankDef);

  return STAT_STAGE(bankDef, STAT_SPATK) > 4 && SpecialMoveInMoveset(bankDef)
    && dropNotBlocked(defAbility, STAT_SPATK);
}

export function GoodIdeaToLowerSpDef(bankDef: number, bankAtk: number, move: string): boolean {
  if (!MoveWouldHitFirst(move, bankAtk, bankDef) && CanKnockOut(bankAtk, bankDef)) return false;

  const defAbility = ABILITY(bankDef);

  return STAT_STAGE(bankDef, STAT_SPDEF) > 4 && SpecialMoveInMoveset(bankAtk)
    && dropNotBlocked(defAbility, STAT_SPDEF);
}

export function GoodIdeaToLowerSpeed(bankDef: number, bankAtk: number, move: string, reduceBy: number): boolean {
  if (!MoveWouldHitFirst(move, bankAtk, bankDef) && CanKnockOut(bankAtk, bankDef)) return false;

  const defAbility = ABILITY(bankDef);

  return SpeedCalc(bankAtk) <= SpeedCalc(bankDef)
    && (RADICAL_RED() ? rrDropNotBlocked(defAbility, STAT_SPEED) : defAbility !== "ABILITY_CONTRARY"
      && !IsClearBodyAbility(defAbility)
      && !AbilityPreventsLoweringStat(defAbility, STAT_SPEED))
    && (!IS_DOUBLE_BATTLE() || WillBeFasterAfterSpeedDrop(bankAtk, bankDef, reduceBy));
}

export function GoodIdeaToLowerAccuracy(bankDef: number, bankAtk: number, move: string): boolean {
  if (!MoveWouldHitFirst(move, bankAtk, bankDef) && CanKnockOut(bankAtk, bankDef)) return false;

  const defAbility = ABILITY(bankDef);

  if (RADICAL_RED()) return rrDropNotBlocked(defAbility, STAT_ACC);
  return defAbility !== "ABILITY_CONTRARY"
    && !IsClearBodyAbility(defAbility)
    && !AbilityPreventsLoweringStat(defAbility, STAT_ACC);
}

export function GoodIdeaToLowerEvasion(bankDef: number, bankAtk: number, _move: string): boolean {
  const defAbility = ABILITY(bankDef);

  if (dropNotBlocked(defAbility, STAT_EVASION)) {
    if (STAT_STAGE(bankDef, STAT_EVASION) > 6) return true;

    if (MoveInMovesetWithAccuracyLessThan(bankAtk, bankDef, 90, true)) {
      // Don't spend the turn if the foe will KO soon after anyway.
      if (SpeedCalc(bankAtk) >= SpeedCalc(bankDef)) {
        if (CanKnockOut(bankDef, bankAtk)) return false;
      } else {
        if (Can2HKO(bankDef, bankAtk)) return false;
      }

      return true;
    }
  }

  return false;
}

export function GoodIdeaToSwapStatStages(bankAtk: number, bankDef: number): boolean {
  const goodToGetRidOf = toS16(CountUsefulBoostsOfBankForBank(bankDef, bankAtk) + CountUsefulDebuffsOfBankForBank(bankAtk, bankAtk));
  const badToGetRidOf = toS16(CountUsefulDebuffsOfBankForBank(bankDef, bankAtk) + CountUsefulBoostsOfBankForBank(bankAtk, bankAtk));
  return goodToGetRidOf - badToGetRidOf >= 2; // at least 2 stages of difference
}

// ---------- Move predictions ----------

/** The move bankAtk is predicted to use on bankDef, or MOVE_NONE (also when it's predicted to switch). */
export function IsValidMovePrediction(bankAtk: number, bankDef: number): string {
  if (G.newBS.ai.movePredictions[bankAtk][bankDef] === MOVE_PREDICTION_SWITCH) return "MOVE_NONE";
  else return G.newBS.ai.movePredictions[bankAtk][bankDef];
}

export function IsPredictedToSwitch(bankAtk: number, bankDef: number): boolean {
  return G.newBS.ai.movePredictions[bankAtk][bankDef] === MOVE_PREDICTION_SWITCH;
}

export function StoreMovePrediction(bankAtk: number, bankDef: number, move: string): void {
  G.newBS.ai.movePredictions[bankAtk][bankDef] = move;
}

export function StoreSwitchPrediction(bankAtk: number, bankDef: number): void {
  G.newBS.ai.movePredictions[bankAtk][bankDef] = MOVE_PREDICTION_SWITCH;
}

export function IsMovePredictionSemiInvulnerable(bankAtk: number, bankDef: number): boolean {
  const move = IsValidMovePrediction(bankAtk, bankDef);

  if (move !== "MOVE_NONE") return gBattleMoves(move).effect === "EFFECT_SEMI_INVULNERABLE";

  return false;
}

export function IsMovePredictionHealingMove(bankAtk: number, bankDef: number): boolean {
  const move = IsValidMovePrediction(bankAtk, bankDef);

  if (move !== "MOVE_NONE") {
    const effect = gBattleMoves(move).effect;
    return effect === "EFFECT_RESTORE_HP"
      || effect === "EFFECT_MORNING_SUN"
      || effect === "EFFECT_SWALLOW"
      || effect === "EFFECT_WISH";
  }

  return false;
}

export function IsPredictedToUsePursuitableMove(bankAtk: number, bankDef: number): boolean {
  const move = IsValidMovePrediction(bankAtk, bankDef);

  if (move !== "MOVE_NONE") return gBattleMoves(move).effect === "EFFECT_BATON_PASS" && move !== "MOVE_BATONPASS";

  return false;
}

export function IsMovePredictionPhazingMove(bankAtk: number, bankDef: number): boolean {
  // Outside the Frontier, assume the player knows the AI sets up and will Haze it.
  if (IsPlayerInControl(bankAtk) && !isFrontier() && HazingMoveInMoveset(bankAtk)) return true;

  const move = IsValidMovePrediction(bankAtk, bankDef);

  if (move !== "MOVE_NONE") {
    const effect = gBattleMoves(move).effect;

    if (effect === "EFFECT_ROAR") return !IsDynamaxed(bankDef); // Dynamaxed Pokémon can't be forced out

    return effect === "EFFECT_HAZE" || effect === "EFFECT_REMOVE_TARGET_STAT_CHANGES";
  }

  return false;
}

export function IsMovePredictionHPDrainingMove(bankAtk: number, bankDef: number): boolean {
  const move = IsValidMovePrediction(bankAtk, bankDef);

  if (move !== "MOVE_NONE") {
    const effect = gBattleMoves(move).effect;
    return effect === "EFFECT_ABSORB" || effect === "EFFECT_DREAM_EATER";
  }

  return false;
}

export function IsMovePredictionHighAccSleepingMove(bankAtk: number, bankDef: number): boolean {
  const move = IsValidMovePrediction(bankAtk, bankDef);

  if (move !== "MOVE_NONE") {
    const effect = gBattleMoves(move).effect;
    if (effect === "EFFECT_SLEEP" || effect === "EFFECT_YAWN")
      return MoveWillHit(move, bankAtk, bankDef) || AccuracyCalc(move, bankAtk, bankDef) >= 80;
  }

  return false;
}

/** bankAtk is the one protecting; bankDef attacks it with move. */
export function CanMovePredictionProtectAgainstMove(bankAtk: number, bankDef: number, move: string): boolean {
  const protectMove = IsValidMovePrediction(bankAtk, bankDef);

  // (The C checks move, not protectMove, against MOVE_NONE; MOVE_NONE isn't a Protect move anyway.)
  if (move !== "MOVE_NONE" && gBattleMoves(protectMove).effect === "EFFECT_PROTECT")
    return DoesProtectionMoveBlockMove(bankDef, bankAtk, move, protectMove);

  return false;
}

export function IsStrongestMoveHPDrainingMove(bankAtk: number, bankDef: number): boolean {
  const moveEffect = gBattleMoves(GetStrongestMove(bankAtk, bankDef)).effect;
  return moveEffect === "EFFECT_ABSORB" || moveEffect === "EFFECT_DREAM_EATER";
}

// ---------- Moveset scans ----------

export function MoveInMovesetAndUsable(move: string, bank: number): boolean {
  const movePos = toU8(FindMovePositionInMoveset(move, bank));
  if (movePos >= MAX_MON_MOVES) return false;

  return !(gBitTable(movePos) & toU8(CheckMoveLimitations(bank, 0, 0xff)));
}

export function DamagingMoveInMoveset(bank: number): boolean {
  return anyUsableMove(bank, 0xff, (move) =>
    SPLIT(move) !== C.SPLIT_STATUS
    && gBattleMoves(move).power !== 0
    && gBattleMoves(move).effect !== "EFFECT_COUNTER"
    && gBattleMoves(move).effect !== "EFFECT_MIRROR_COAT");
}

export function PhysicalMoveInMoveset(bank: number): boolean {
  return anyUsableMove(bank, 0xff, (move) =>
    CalcMoveSplit(move, bank, bank) === C.SPLIT_PHYSICAL
    && gBattleMoves(move).power !== 0
    && gBattleMoves(move).effect !== "EFFECT_COUNTER"
    && move !== "MOVE_FAKEOUT"); // only usable on the first turn
}

/** Like PhysicalMoveInMoveset, but Foul Play and Body Press don't count (they don't use the user's Attack). */
export function RealPhysicalMoveInMoveset(bank: number): boolean {
  return anyUsableMove(bank, 0xff, (move) =>
    CalcMoveSplit(move, bank, bank) === C.SPLIT_PHYSICAL
    && gBattleMoves(move).power !== 0
    && gBattleMoves(move).effect !== "EFFECT_COUNTER"
    && move !== "MOVE_FAKEOUT"
    && move !== "MOVE_FOULPLAY"
    && move !== "MOVE_BODYPRESS"
    // Radical Red also leaves out Metal Burst and Comeuppance (per rr-calc).
    && !(RADICAL_RED() && (move === "MOVE_METALBURST" || move === "MOVE_COMEUPPANCE")));
}

export function SpecialMoveInMoveset(bank: number): boolean {
  return anyUsableMove(bank, 0xff, (move) =>
    CalcMoveSplit(move, bank, bank) === C.SPLIT_SPECIAL
    && gBattleMoves(move).power !== 0
    && gBattleMoves(move).effect !== "EFFECT_MIRROR_COAT");
}

export function MoveSplitInMoveset(bank: number, moveSplit: number): boolean {
  switch (moveSplit) {
    case C.SPLIT_PHYSICAL:
      return PhysicalMoveInMoveset(bank);
    case C.SPLIT_SPECIAL:
      return SpecialMoveInMoveset(bank);
    default:
      return !PhysicalMoveInMoveset(bank) && !SpecialMoveInMoveset(bank);
  }
}

export function PhysicalMoveInMonMoveset(mon: Pokemon, moveLimitations: number): boolean {
  moveLimitations = toU8(CheckMoveLimitationsFromParty(mon, 0, moveLimitations));
  for (let i = 0; i < MAX_MON_MOVES; ++i) {
    const move = mon.moves[i];
    if (move === "MOVE_NONE") break;

    if (!(gBitTable(i) & moveLimitations)) {
      if (CalcMoveSplitFromParty(move, mon) === C.SPLIT_PHYSICAL
        && gBattleMoves(move).power !== 0
        && gBattleMoves(move).effect !== "EFFECT_COUNTER")
        return true;
    }
  }

  return false;
}

export function SpecialMoveInMonMoveset(mon: Pokemon, moveLimitations: number): boolean {
  moveLimitations = toU8(CheckMoveLimitationsFromParty(mon, 0, moveLimitations));
  for (let i = 0; i < MAX_MON_MOVES; ++i) {
    const move = mon.moves[i];
    if (move === "MOVE_NONE") break;

    if (!(gBitTable(i) & moveLimitations)) {
      if (CalcMoveSplitFromParty(move, mon) === C.SPLIT_SPECIAL
        && gBattleMoves(move).power !== 0
        && gBattleMoves(move).effect !== "EFFECT_MIRROR_COAT")
        return true;
    }
  }

  return false;
}

export function PriorityMoveInMoveset(bank: number): boolean {
  return anyUsableMove(bank, 0xff, (move) => PriorityCalc(bank, C.ACTION_USE_MOVE, move) > 0);
}

export function DamagingPriorityMoveInMovesetThatAffects(bankAtk: number, bankDef: number): boolean {
  return anyUsableMove(bankAtk, 0xff, (move) =>
    SPLIT(move) !== C.SPLIT_STATUS
    && PriorityCalc(bankAtk, C.ACTION_USE_MOVE, move) > 0
    && !(AI_SpecialTypeCalc(move, bankAtk, bankDef) & C.MOVE_RESULT_NO_EFFECT)
    && !IsDamagingMoveUnusable(move, bankAtk, bankDef));
}

export function MagicCoatableMovesInMoveset(bank: number): boolean {
  return anyUsableMove(bank, 0xff, (move) => (gBattleMoves(move).flags & C.FLAG_MAGIC_COAT_AFFECTED) !== 0);
}

/** checkType: CHECK_REGULAR_PROTECTION | CHECK_QUICK_GUARD | CHECK_WIDE_GUARD | CHECK_CRAFTY_SHIELD | CHECK_MAT_BLOCK */
export function HasProtectionMoveInMoveset(bank: number, checkType: number): boolean {
  // (The effect is read from the base move in the slot; the switch uses GetBattleMonMove's move, a Max Move when
  // Dynamaxed.)
  return anyUsableMove(bank, 0xff, (move, i) => {
    if (gBattleMoves(G.battleMons[bank].moves[i]).effect === "EFFECT_PROTECT") {
      switch (move) {
        case "MOVE_PROTECT":
        case "MOVE_SPIKYSHIELD":
        case "MOVE_KINGSSHIELD":
        case "MOVE_BANEFULBUNKER":
        case "MOVE_OBSTRUCT":
          if (checkType & C.CHECK_REGULAR_PROTECTION) return true;
          break;
        case "MOVE_SILKTRAP": // Radical Red's Gen 9 protections (ids absent from Unbound's data)
        case "MOVE_BURNINGBULWARK":
          if (RADICAL_RED() && checkType & C.CHECK_REGULAR_PROTECTION) return true;
          break;
        case "MOVE_QUICKGUARD":
          if (checkType & C.CHECK_QUICK_GUARD) return true;
          break;
        case "MOVE_WIDEGUARD":
          if (checkType & C.CHECK_WIDE_GUARD) return true;
          break;
        case "MOVE_CRAFTYSHIELD":
          if (checkType & C.CHECK_CRAFTY_SHIELD) return true;
          break;
        case "MOVE_MATBLOCK":
          if (checkType & C.CHECK_MAT_BLOCK && G.disableStructs[bank].isFirstTurn) return true;
          break;
      }
    }
    return false;
  });
}

export function HasContactProtectionMoveInMoveset(bank: number): boolean {
  return anyUsableMove(bank, 0xff, (move) =>
    move === "MOVE_SPIKYSHIELD" || move === "MOVE_KINGSSHIELD" || move === "MOVE_BANEFULBUNKER"
    || move === "MOVE_OBSTRUCT"
    || (RADICAL_RED() && (move === "MOVE_SILKTRAP" || move === "MOVE_BURNINGBULWARK")));
}

export function MoveTypeInMoveset(bank: number, moveType: string): boolean {
  return anyUsableMove(bank, 0xff, (move) => GetMoveTypeSpecial(bank, move) === moveType);
}

export function DamagingMoveTypeInMoveset(bank: number, moveType: string): boolean {
  return anyUsableMove(bank, 0xff, (move) =>
    SPLIT(move) !== C.SPLIT_STATUS && GetMoveTypeSpecial(bank, move) === moveType);
}

export function DamagingMoveTypeInMovesetThatAffects(bankAtk: number, bankDef: number, moveType: string): boolean {
  return anyUsableMove(bankAtk, AdjustMoveLimitationFlagsForAI(bankAtk), (move) =>
    SPLIT(move) !== C.SPLIT_STATUS
    && GetMoveTypeSpecial(bankAtk, move) === moveType
    && !(AI_SpecialTypeCalc(move, bankAtk, bankDef) & C.MOVE_RESULT_NO_EFFECT)
    && !IsDamagingMoveUnusable(move, bankAtk, bankDef));
}

export function DamagingAllHitMoveTypeInMoveset(bank: number, moveType: string): boolean {
  return anyUsableMove(bank, 0xff, (move) =>
    GetMoveTypeSpecial(bank, move) === moveType
    && SPLIT(move) !== C.SPLIT_STATUS
    && (GetBaseMoveTarget(move, bank) & C.MOVE_TARGET_ALL) !== 0);
}

export function DamagingSpreadMoveInMoveset(bank: number): boolean {
  return anyUsableMove(bank, 0xff, (move) =>
    SPLIT(move) !== C.SPLIT_STATUS && (GetBaseMoveTarget(move, bank) & C.MOVE_TARGET_SPREAD) !== 0);
}

export function HasSnatchableMove(bank: number): boolean {
  return anyUsableMove(bank, 0xff, (move) => (gBattleMoves(move).flags & C.FLAG_SNATCH_AFFECTED) !== 0);
}

export function MoveEffectInMoveset(moveEffect: string, bank: number): boolean {
  return anyUsableMove(bank, 0xff, (move) => gBattleMoves(move).effect === moveEffect);
}

export function StatusMoveInMoveset(bank: number): boolean {
  return anyUsableMove(bank, 0xff, (move) => CalcMoveSplit(move, bank, bank) === C.SPLIT_STATUS);
}

export function MoveInMovesetWithAccuracyLessThan(bankAtk: number, bankDef: number, acc: number,
  ignoreStatusMoves: boolean): boolean {
  return anyUsableMove(bankAtk, 0xff, (move) => {
    if (ignoreStatusMoves && SPLIT(move) === C.SPLIT_STATUS) return false;

    // Moves that never miss
    if (gBattleMoves(move).accuracy === 0
      || GetBaseMoveTarget(move, bankAtk) & (C.MOVE_TARGET_USER | C.MOVE_TARGET_OPPONENTS_FIELD))
      return false;

    return !MoveWillHit(move, bankAtk, bankDef) && AccuracyCalc(move, bankAtk, bankDef) < acc;
  });
}

export function AllMovesInMovesetWithAccuracyLessThan(bankAtk: number, bankDef: number, acc: number,
  ignoreStatusMoves: boolean): boolean {
  const moveLimitations = toU8(CheckMoveLimitations(bankAtk, 0, 0xff));

  for (let i = 0; i < MAX_MON_MOVES; ++i) {
    const move = GetBattleMonMove(bankAtk, i);
    if (move === "MOVE_NONE") break;

    if (!(gBitTable(i) & moveLimitations)) {
      if (ignoreStatusMoves && SPLIT(move) === C.SPLIT_STATUS) continue;

      if (gBattleMoves(move).accuracy === 0
        || GetBaseMoveTarget(move, bankAtk) & (C.MOVE_TARGET_USER | C.MOVE_TARGET_OPPONENTS_FIELD))
        return false; // some move hits

      if (MoveWillHit(move, bankAtk, bankDef) || AccuracyCalc(move, bankAtk, bankDef) >= acc) return false;
    }
  }

  return true; // no move hits reliably
}

export function FlinchingMoveInMoveset(bank: number): boolean {
  return anyUsableMove(bank, 0xff, (move) => gBattleMoves(move).effect === "EFFECT_FLINCH_HIT");
}

const isHealingEffect = (effect: string) =>
  effect === "EFFECT_RESTORE_HP" || effect === "EFFECT_MORNING_SUN" || effect === "EFFECT_SWALLOW"
  || effect === "EFFECT_WISH";

export function HealingMoveInMoveset(bank: number): boolean {
  return anyUsableMove(bank, 0xff, (move) => isHealingEffect(gBattleMoves(move).effect));
}

export function HealingMoveInMonMoveset(mon: Pokemon): boolean {
  const moveLimitations = toU8(CheckMoveLimitationsFromParty(mon, 0, 0xff));

  for (let i = 0; i < MAX_MON_MOVES; ++i) {
    const move = mon.moves[i];
    if (move === "MOVE_NONE") break;

    if (!(gBitTable(i) & moveLimitations) && isHealingEffect(gBattleMoves(move).effect)) return true;
  }

  return false;
}

export function SoundMoveInMoveset(bank: number): boolean {
  return anyUsableMove(bank, 0xff, (move) => CheckSoundMove(move));
}

export function MoveThatCanHelpAttacksHitInMoveset(bank: number): boolean {
  return anyUsableMove(bank, 0xff, (move) => {
    switch (gBattleMoves(move).effect) {
      case "EFFECT_ACCURACY_UP":
      case "EFFECT_ACCURACY_UP_2":
      case "EFFECT_EVASION_DOWN":
      case "EFFECT_EVASION_DOWN_2":
        return true;
      case "EFFECT_LOCK_ON":
        if (move !== "MOVE_LASERFOCUS") return true;
        break;
    }

    switch (move) {
      case "MOVE_HONECLAWS":
      case "MOVE_COIL":
      case "MOVE_DEFOG":
        return true;
    }
    return false;
  });
}

export function DamagingMoveThaCanBreakThroughSubstituteInMoveset(bankAtk: number, bankDef: number): boolean {
  return anyUsableMove(bankAtk, 0xff, (move) =>
    SPLIT(move) !== C.SPLIT_STATUS && !MoveBlockedBySubstitute(move, bankAtk, bankDef));
}

export function ContactMovesThatAffectTargetInMoveset(bankAtk: number, bankDef: number): boolean {
  // Quirk: the type check runs with the banks swapped (bankDef attacking bankAtk).
  return anyUsableMove(bankAtk, 0xff, (move) =>
    CheckContact(move, bankAtk, bankDef) && !(AI_SpecialTypeCalc(move, bankDef, bankAtk) & C.MOVE_RESULT_NO_EFFECT));
}

export function UnfreezingMoveInMoveset(bank: number): boolean {
  return anyUsableMove(bank, 0xff, (move) => gSpecialMoveFlags(move).gMovesCanUnfreezeAttacker);
}

export function SleepMoveInMovesetWithLowAccuracy(bankAtk: number, bankDef: number): boolean {
  return anyUsableMove(bankAtk, 0xff, (move) =>
    gBattleMoves(move).effect === "EFFECT_SLEEP"
    && !MoveWillHit(move, bankAtk, bankDef) && AccuracyCalc(move, bankAtk, bankDef) < 85);
}

/** A damaging pivot move (Volt Switch...) that can't hit the foe doesn't count. */
const pivotDoesntAffect = (move: string, bankAtk: number, bankDef: number) =>
  SPLIT(move) !== C.SPLIT_STATUS
  && ((AI_SpecialTypeCalc(move, bankAtk, bankDef) & C.MOVE_RESULT_NO_EFFECT) !== 0
    || IsDamagingMoveUnusable(move, bankAtk, bankDef));

export function PivotingMoveInMovesetThatAffects(bankAtk: number, bankDef: number): boolean {
  return anyUsableMove(bankAtk, 0xff, (move) => {
    // Baton Pass passes stats; it isn't counted as pivoting.
    if (move !== "MOVE_BATONPASS"
      && (gBattleMoves(move).effect === "EFFECT_BATON_PASS" || gBattleMoves(move).effect === "EFFECT_TELEPORT")) {
      if (pivotDoesntAffect(move, bankAtk, bankDef)) return false;
      return true;
    }
    return false;
  });
}

export function FastPivotingMoveInMovesetThatAffects(bankAtk: number, bankDef: number): boolean {
  return anyUsableMove(bankAtk, 0xff, (move) => {
    if (move !== "MOVE_BATONPASS" && gBattleMoves(move).effect === "EFFECT_BATON_PASS") {
      if (pivotDoesntAffect(move, bankAtk, bankDef)) return false;
      if (MoveWouldHitFirst(move, bankAtk, bankDef)) return true;
    }
    return false;
  });
}

export function MultiHitMoveWithSplitInMovesetThatAffects(bankAtk: number, bankDef: number, split: number): boolean {
  return anyUsableMove(bankAtk, 0xff, (move) =>
    gBattleMoves(move).effect === "EFFECT_MULTI_HIT"
    && CalcMoveSplit(move, bankAtk, bankDef) === split
    && !(AI_SpecialTypeCalc(move, bankAtk, bankDef) & C.MOVE_RESULT_NO_EFFECT)
    && !IsDamagingMoveUnusable(move, bankAtk, bankDef));
}

export function OHKOMoveInMovesetThatAffects(bankAtk: number, bankDef: number, aiScriptData: AIScript): boolean {
  if (IsDynamaxed(bankDef)) return false;

  // Usable when the negative checks leave its score untouched.
  return anyUsableMove(bankAtk, 0xff, (move) =>
    gBattleMoves(move).effect === "EFFECT_0HKO"
    && toU8(AIScript_Negatives(bankAtk, bankDef, move, 100, aiScriptData)) >= 100);
}

export function OffensiveSetupMoveInMoveset(bankAtk: number, bankDef: number): boolean {
  // Quirk: the "move affects the target" step returns TRUE when the move IS unusable (a missing negation), so the
  // damaging setup moves only count when IsDamagingMoveUnusable says they can't be used.
  const checkAffects = (move: string) =>
    !(AI_SpecialTypeCalc(move, bankAtk, bankDef) & C.MOVE_RESULT_NO_EFFECT)
    && IsDamagingMoveUnusable(move, bankAtk, bankDef);

  const likelySecondaryBoost = (move: string) => {
    if (CalcSecondaryEffectChance(bankAtk, move, ABILITY(bankAtk)) < 50) return false; // too unlikely
    return checkAffects(move);
  };

  return anyUsableMove(bankAtk, 0xff, (move) => {
    switch (gBattleMoves(move).effect) {
      case "EFFECT_ATTACK_UP":
      case "EFFECT_SPECIAL_ATTACK_UP":
      case "EFFECT_EVASION_UP":
      case "EFFECT_ATTACK_UP_2":
      case "EFFECT_SPEED_UP_2":
      case "EFFECT_SPECIAL_ATTACK_UP_2":
      case "EFFECT_EVASION_UP_2":
      case "EFFECT_ATK_SPATK_UP":
      case "EFFECT_ATK_ACC_UP":
      case "EFFECT_BULK_UP":
      case "EFFECT_CALM_MIND":
      case "EFFECT_DRAGON_DANCE":
      case "EFFECT_BELLY_DRUM":
        return true;

      case "EFFECT_HIGHER_OFFENSES_DEFENSES_UP_HIT":
        if (AreDefensesHigherThanOffenses(bankAtk)) return false; // boosts the defenses instead
        return likelySecondaryBoost(move); // (the C falls through to the next group)
      case "EFFECT_ATTACK_UP_HIT":
      case "EFFECT_SPECIAL_ATTACK_UP_HIT":
      case "EFFECT_SPECIAL_DEFENSE_DOWN_HIT":
      case "EFFECT_SPECIAL_DEFENSE_DOWN_2_HIT":
      case "EFFECT_DEFENSE_DOWN_HIT":
      case "EFFECT_SPRINGTIDE_STORM": // both effects
        return likelySecondaryBoost(move);

      case "EFFECT_SUPERPOWER":
      case "EFFECT_OVERHEAT":
        if (ABILITY(bankAtk) === "ABILITY_CONTRARY") return checkAffects(move);
        break;
    }
    return false;
  });
}

export function HazingMoveInMoveset(bank: number): boolean {
  return anyUsableMove(bank, 0xff, (move) =>
    gBattleMoves(move).effect === "EFFECT_HAZE" || gBattleMoves(move).effect === "EFFECT_REMOVE_TARGET_STAT_CHANGES");
}

function IsUsablePhazingMove(move: string, bankAtk: number, bankDef: number): boolean {
  const effect = gBattleMoves(move).effect;

  // (For Roar, IsDamagingMoveUnusable is just the Soundproof check.)
  if (effect === "EFFECT_ROAR" && !IsDynamaxed(bankDef) && !IsDamagingMoveUnusable(move, bankAtk, bankDef)) return true;

  if (effect === "EFFECT_HAZE" || move === "MOVE_TOPSYTURVY") return true;

  if (effect === "EFFECT_REMOVE_TARGET_STAT_CHANGES"
    && !(AI_SpecialTypeCalc(move, bankAtk, bankDef) & C.MOVE_RESULT_NO_EFFECT)
    && !IsDamagingMoveUnusable(move, bankAtk, bankDef))
    return true;

  return false;
}

export function PhazingMoveInMovesetThatAffects(bankAtk: number, bankDef: number): boolean {
  return anyUsableMove(bankAtk, 0xff, (move) => IsUsablePhazingMove(move, bankAtk, bankDef));
}

export function HazardClearingMoveInMovesetThatAffects(bankAtk: number, bankDef: number): boolean {
  // EFFECT_RAPID_SPIN includes Defog.
  return anyUsableMove(bankAtk, 0xff, (move) =>
    gBattleMoves(move).effect === "EFFECT_RAPID_SPIN"
    && !(AI_SpecialTypeCalc(move, bankAtk, bankDef) & C.MOVE_RESULT_NO_EFFECT)
    && (SPLIT(move) === C.SPLIT_STATUS || !IsDamagingMoveUnusable(move, bankAtk, bankDef)));
}

/** Radical Red's own list for DoubleDamageWithStatusMoveInMovesetThatAffects (per rr-calc). */
const RR_DOUBLE_DAMAGE_ON_STATUS = new Set(["MOVE_BITTERMALICE", "MOVE_INFERNALPARADE", "MOVE_HEX", "MOVE_VENOSHOCK"]);

export function DoubleDamageWithStatusMoveInMovesetThatAffects(bankAtk: number, bankDef: number): boolean {
  return anyUsableMove(bankAtk, 0xff, (move) =>
    (RADICAL_RED() ? RR_DOUBLE_DAMAGE_ON_STATUS.has(move) : gSpecialMoveFlags(move).gDoubleDamageOnStatus)
    && !(AI_SpecialTypeCalc(move, bankAtk, bankDef) & C.MOVE_RESULT_NO_EFFECT)
    && !IsDamagingMoveUnusable(move, bankAtk, bankDef));
}

// ---------- Battle history ----------

export function HasUsedMove(bank: number, move: string): boolean {
  for (let i = 0; i < MAX_MON_MOVES; ++i) {
    const used = G.battleHistory.usedMoves[bank][i];
    if (used === "MOVE_NONE") break; // the list has no gaps
    if (used === move) return true;
  }

  return false;
}

export function HasUsedMoveWithEffect(bank: number, effect: string): boolean {
  for (let i = 0; i < MAX_MON_MOVES; ++i) {
    const used = G.battleHistory.usedMoves[bank][i];
    if (used === "MOVE_NONE") break;
    if (gBattleMoves(used).effect === effect) return true;
  }

  return false;
}

export function HasUsedMoveWithEffectHigherThanChance(bank: number, effect: string, chance: number): boolean {
  for (let i = 0; i < MAX_MON_MOVES; ++i) {
    const used = G.battleHistory.usedMoves[bank][i];
    if (used === "MOVE_NONE") break;
    if (gBattleMoves(used).effect === effect && CalcSecondaryEffectChance(bank, used, ABILITY(bank)) >= chance)
      return true;
  }

  return false;
}

export function HasUsedPhazingMoveThatAffects(bankAtk: number, bankDef: number): boolean {
  if (!BATTLER_ALIVE(bankAtk) || !BATTLER_ALIVE(bankDef)) return false;

  for (let i = 0; i < MAX_MON_MOVES; ++i) {
    const move = G.battleHistory.usedMoves[bankAtk][i];
    if (move === "MOVE_NONE") break;

    if (!MoveInMovesetAndUsable(move, bankAtk)) continue;

    if (IsUsablePhazingMove(move, bankAtk, bankDef)) return true;
  }

  return false;
}

export function NoUsableHazardsInMoveset(bankAtk: number, bankDef: number, aiScriptData: AIScript): boolean {
  for (let i = 0; i < MAX_MON_MOVES; ++i) {
    const move = G.battleHistory.usedMoves[bankAtk][i];
    if (move === "MOVE_NONE") break;

    if (!MoveInMovesetAndUsable(move, bankAtk)) continue;

    const effect = gBattleMoves(move).effect;

    if (effect === "EFFECT_SPIKES" && toU8(AIScript_Negatives(bankAtk, bankDef, move, 100, aiScriptData)) >= 100)
      return false; // a hazard move can still be used
  }

  // Quirk: returns FALSE at the end too, so the function always says "there are usable hazards".
  return false;
}

// ---------- Only bad moves left ----------

/** The AI is choice-locked, can Dynamax, and some Max Move would then be usable. */
export function ShouldAIFreeChoiceLockWithDynamax(bankAtk: number, bankDef: number): boolean {
  if (CanDynamax(bankAtk)
    && CanBeChoiceLocked(bankAtk)
    && CHOICED_MOVE(bankAtk) !== "MOVE_NONE" && CHOICED_MOVE(bankAtk) !== MOVE_FFFF) {
    const moveLimitations = toU8(CheckMoveLimitations(bankAtk, 0, C.MOVE_LIMITATION_ZEROMOVE | C.MOVE_LIMITATION_PP));
    const aiScriptData = emptyAIScript();
    PopulateAIScriptStructWithBaseAttackerData(aiScriptData, bankAtk);
    PopulateAIScriptStructWithBaseDefenderData(aiScriptData, bankDef);
    for (let i = 0; i < MAX_MON_MOVES; ++i) {
      const move = GetMaxMove(bankAtk, i);
      if (move === "MOVE_NONE") break;

      if (!(gBitTable(i) & moveLimitations)) {
        if (toU8(AIScript_Negatives(bankAtk, bankDef, move, 100, aiScriptData)) >= 100) return true;
      }
    }
  }

  return false;
}

/** Marks the AI to Dynamax this battler to break its choice lock (two places in CalcOnlyBadMovesLeftInMoveset). */
function planDynamaxToFreeChoiceLock(bankAtk: number, bankDef: number): void {
  G.newBS.ai.dynamaxMonId[SIDE(bankAtk)] = G.battlerPartyIndexes[bankAtk];
  G.newBS.ai.shouldFreeChoiceLockWithDynamax[bankAtk][bankDef] = true;
}

export function CalcOnlyBadMovesLeftInMoveset(bankAtk: number, bankDef: number): boolean {
  let numDamageMoves = 0;

  // The basic AI doesn't switch for this reason.
  if (toU32(G.ai.aiFlags) === C.AI_SCRIPT_CHECK_BAD_MOVE) return false;

  const moveLimitations = toU8(CheckMoveLimitations(bankAtk, 0, 0xff));
  const aiScriptData = emptyAIScript();
  PopulateAIScriptStructWithBaseAttackerData(aiScriptData, bankAtk);
  PopulateAIScriptStructWithBaseDefenderData(aiScriptData, bankDef);
  for (let i = 0; i < MAX_MON_MOVES; ++i) {
    const move = GetBattleMonMove(bankAtk, i);
    if (move === "MOVE_NONE") break;

    if (!(gBitTable(i) & moveLimitations)) {
      const viability = toU8(AIScript_Negatives(bankAtk, bankDef, move, 100, aiScriptData));
      if (viability >= 100) {
        if (SPLIT(move) === C.SPLIT_STATUS) return false; // a good status move

        // Knock Off is worth it even for little damage.
        if (gBattleMoves(move).effect === "EFFECT_KNOCK_OFF" && CanKnockOffItem(bankDef)) return false;

        ++numDamageMoves;
      }
    }
  }

  // In singles, a Pokémon with Protect usually stalls with it.
  if (IsDoubleBattle() || !MoveEffectInMoveset("EFFECT_PROTECT", bankAtk)) {
    if (numDamageMoves === 0) {
      // Stay behind the Substitute while the foe takes passive damage.
      if (IS_BEHIND_SUBSTITUTE(bankAtk)
        && !DamagingMoveThaCanBreakThroughSubstituteInMoveset(bankDef, bankAtk)
        && IsTakingSecondaryDamage(bankDef, false))
        return false;

      if (ShouldAIFreeChoiceLockWithDynamax(bankAtk, bankDef)) {
        planDynamaxToFreeChoiceLock(bankAtk, bankDef);
        return false;
      }

      return true; // really no moves left
    } else if (IS_BEHIND_SUBSTITUTE(bankAtk) && !DamagingMoveThaCanBreakThroughSubstituteInMoveset(bankDef, bankAtk)) {
      return false; // safely behind a Substitute
    } else if (!PivotingMoveInMovesetThatAffects(bankAtk, bankDef) // U-turn / Volt Switch switch by themselves
      && (ABILITY(bankDef) === "ABILITY_MAGICGUARD" || !(G.battleMons[bankDef].status2 & C.STATUS2_WRAPPED))
      // Don't let a trapped foe escape Perish Song.
      && (!IsTrapped(bankDef, true) || !(G.statuses3[bankDef] & C.STATUS3_PERISH_SONG)
        || G.disableStructs[bankDef].perishSongTimer === 0)) {
      // For attackers with weak moves and setup moves: switch out rather than chip away. The usable damaging move
      // is assumed to be the strongest one.
      const move = GetStrongestMove(bankAtk, bankDef);
      const dmg = toU32(GetFinalAIMoveDamage(move, bankAtk, bankDef, 1, null));

      if (dmg < G.battleMons[bankDef].hp) {
        const leftoversRecovery = toU16(GetAmountToRecoverBy(bankDef, bankAtk, "MOVE_PROTECT"));
        if (leftoversRecovery !== 0 || HealingMoveInMoveset(bankDef)) {
          // Can still 2-3HKO through the recovery.
          if (mulU32(dmg, 3) >= toU32(G.battleMons[bankDef].hp + leftoversRecovery * 2)) return false;
        } else {
          if (mulU32(dmg, 3) >= G.battleMons[bankDef].hp) return false; // can 3HKO
        }

        if (ShouldAIFreeChoiceLockWithDynamax(bankAtk, bankDef)) {
          planDynamaxToFreeChoiceLock(bankAtk, bankDef);
          return false;
        }

        const backupActiveBattler = G.activeBattler;
        G.activeBattler = bankAtk;
        const switchFlags = toU8(GetMostSuitableMonToSwitchIntoFlags());
        G.activeBattler = backupActiveBattler;

        if (switchFlags === 0) {
          return false; // the replacement is no better
        } else if (switchFlags & (C.SWITCHING_FLAG_KO_FOE | C.SWITCHING_FLAG_CAN_2HKO)) {
          // the replacement has the advantage
        } else if (switchFlags & C.SWITCHING_FLAG_RESIST_ALL_MOVES) {
          // (gActiveBattler has been restored here, as in the C.)
          if (ResistsAllMoves(bankDef, G.activeBattler)) return false; // the current mon resists everything too
        } else if (switchFlags & C.SWITCHING_FLAG_WALLS_FOE) {
          if (WallsFoe(bankDef, bankAtk)) return false; // the current mon walls the foe too
        }

        return true;
      }

      return false; // can KO
    }
  }

  return false;
}

export function OnlyBadMovesLeftInMoveset(bankAtk: number, bankDef: number): boolean {
  if (G.newBS.ai.onlyBadMovesLeft[bankAtk][bankDef] === 0xff)
    G.newBS.ai.onlyBadMovesLeft[bankAtk][bankDef] = CalcOnlyBadMovesLeftInMoveset(bankAtk, bankDef) ? 1 : 0;

  return G.newBS.ai.onlyBadMovesLeft[bankAtk][bankDef] !== 0;
}

// ---------- Z-Moves and Max Moves ----------

export function TryReplaceMoveWithZMove(bankAtk: number, bankDef: number, move: string): string {
  if (IsAnyMaxMove(move)) return move;

  if (!G.newBS.zMoveData.used[bankAtk] && SPLIT(move) !== C.SPLIT_STATUS && ShouldAIUseZMove(bankAtk, bankDef, move)) {
    const moveIndex = toU8(FindMovePositionInMoveset(move, bankAtk));
    if (moveIndex < MAX_MON_MOVES) {
      const zMove = CanUseZMove(bankAtk, moveIndex, move);
      if (zMove !== "MOVE_NONE") {
        G.newBS.ai.zMoveHelper = move; // the base move, for the damage calcs
        move = zMove;
      }
    }
  } else if (IsDynamaxed(bankAtk) || (!G.newBS.dynamaxData.used[bankAtk] && ShouldAIDynamax(bankAtk))) {
    if (IsRaidBattle() && bankAtk === BANK_RAID_BOSS() && IsRaidBossUsingRegularMove(bankAtk, move)) return move;

    const maxMove = GetMaxMoveByMove(bankAtk, move);
    if (maxMove !== "MOVE_NONE") {
      G.newBS.ai.zMoveHelper = move;
      move = maxMove;
    }
  }

  return move;
}

// EFFECT_ATTACK_UP.. and EFFECT_ATTACK_DOWN.. in id order (the C adds an offset to the first one).
const RAISE_STAT_EFFECTS = [
  "EFFECT_ATTACK_UP", "EFFECT_DEFENSE_UP", "EFFECT_SPEED_UP", "EFFECT_SPECIAL_ATTACK_UP", "EFFECT_SPECIAL_DEFENSE_UP",
];
const LOWER_STAT_EFFECTS = [
  "EFFECT_ATTACK_DOWN", "EFFECT_DEFENSE_DOWN", "EFFECT_SPEED_DOWN", "EFFECT_SPECIAL_ATTACK_DOWN",
  "EFFECT_SPECIAL_DEFENSE_DOWN",
];

/** The regular move effect the AI scores a Max Move as ("EFFECT_HIT", the C's 0, when the side effect is useless). */
export function GetAIMoveEffectForMaxMove(move: string, bankAtk: number, bankDef: number): string {
  const maxEffect = toU8(gBattleMoves(move).z_move_effect);
  let moveEffect = "EFFECT_HIT";

  if (move === "MOVE_MAX_GUARD") return "EFFECT_PROTECT";

  switch (maxEffect) {
    case C.MAX_EFFECT_RAISE_TEAM_ATTACK:
    case C.MAX_EFFECT_RAISE_TEAM_DEFENSE:
    case C.MAX_EFFECT_RAISE_TEAM_SPEED:
    case C.MAX_EFFECT_RAISE_TEAM_SP_ATK:
    case C.MAX_EFFECT_RAISE_TEAM_SP_DEF: {
      const offset = maxEffect - C.MAX_EFFECT_RAISE_TEAM_ATTACK;
      if (STAT_STAGE(bankAtk, offset + 1) < STAT_STAGE_MAX
        || (IS_DOUBLE_BATTLE() && BATTLER_ALIVE(PARTNER(bankAtk)) && STAT_STAGE(PARTNER(bankAtk), offset + 1) < STAT_STAGE_MAX))
        moveEffect = RAISE_STAT_EFFECTS[offset];
      break;
    }

    case C.MAX_EFFECT_LOWER_ATTACK:
    case C.MAX_EFFECT_LOWER_DEFENSE:
    case C.MAX_EFFECT_LOWER_SPEED:
    case C.MAX_EFFECT_LOWER_SP_ATK:
    case C.MAX_EFFECT_LOWER_SP_DEF: {
      const offset = maxEffect - C.MAX_EFFECT_LOWER_ATTACK;
      if (STAT_STAGE(bankDef, offset + 1) > STAT_STAGE_MIN) moveEffect = LOWER_STAT_EFFECTS[offset];
      break;
    }

    case C.MAX_EFFECT_SUN:
      if (!(G.battleWeather & (C.WEATHER_SUN_ANY | C.WEATHER_PRIMAL_ANY | C.WEATHER_CIRCUS))) moveEffect = "EFFECT_SUNNY_DAY";
      break;
    case C.MAX_EFFECT_RAIN:
      if (!(G.battleWeather & (C.WEATHER_RAIN_ANY | C.WEATHER_PRIMAL_ANY | C.WEATHER_CIRCUS))) moveEffect = "EFFECT_RAIN_DANCE";
      break;
    case C.MAX_EFFECT_SANDSTORM:
      if (!(G.battleWeather & (C.WEATHER_SANDSTORM_ANY | C.WEATHER_PRIMAL_ANY | C.WEATHER_CIRCUS))) moveEffect = "EFFECT_SANDSTORM";
      break;
    case C.MAX_EFFECT_HAIL:
      if (!(G.battleWeather & (C.WEATHER_HAIL_ANY | C.WEATHER_PRIMAL_ANY | C.WEATHER_CIRCUS))) moveEffect = "EFFECT_HAIL";
      break;

    case C.MAX_EFFECT_ELECTRIC_TERRAIN:
    case C.MAX_EFFECT_GRASSY_TERRAIN:
    case C.MAX_EFFECT_MISTY_TERRAIN:
    case C.MAX_EFFECT_PSYCHIC_TERRAIN:
      if (!((G.battleTypeFlags & C.BATTLE_TYPE_BATTLE_CIRCUS) && (G.battleCircusFlags & C.BATTLE_CIRCUS_TERRAIN))
        && G.terrainType !== maxEffect - C.MAX_EFFECT_ELECTRIC_TERRAIN + 1)
        moveEffect = "EFFECT_SET_TERRAIN";
      break;

    // The C has no AI for these yet.
    case C.MAX_EFFECT_VINE_LASH:
    case C.MAX_EFFECT_WILDFIRE:
    case C.MAX_EFFECT_CANNONADE:
    case C.MAX_EFFECT_EFFECT_SPORE_FOES:
    case C.MAX_EFFECT_POISON_PARALYZE_FOES:
      break;

    case C.MAX_EFFECT_PARALYZE_FOES:
      if (CanBeParalyzed(bankDef, bankAtk, true)) moveEffect = "EFFECT_PARALYZE";
      break;
    case C.MAX_EFFECT_POISON_FOES:
      if (CanBePoisoned(bankDef, bankAtk, true)) moveEffect = "EFFECT_POISON";
      break;
    case C.MAX_EFFECT_CONFUSE_FOES_PAY_DAY:
    case C.MAX_EFFECT_CONFUSE_FOES:
      if (CanBeConfused(bankDef, bankAtk, true)) moveEffect = "EFFECT_CONFUSE";
      break;

    case C.MAX_EFFECT_CRIT_PLUS:
      if (!(G.battleMons[bankAtk].status2 & C.STATUS2_FOCUS_ENERGY)) moveEffect = "EFFECT_FOCUS_ENERGY";
      break;

    case C.MAX_EFFECT_MEAN_LOOK:
      if (!IsTrapped(bankDef, true)) moveEffect = "EFFECT_MEAN_LOOK";
      break;

    case C.MAX_EFFECT_AURORA_VEIL:
      if (G.newBS.AuroraVeilTimers[SIDE(bankAtk)] === 0) moveEffect = "EFFECT_REFLECT";
      break;

    case C.MAX_EFFECT_INFATUATE_FOES:
      if (CanBeInfatuated(bankDef, bankAtk)) moveEffect = "EFFECT_ATTRACT";
      break;

    case C.MAX_EFFECT_RECYCLE_BERRIES:
      if (SAVED_CONSUMED_ITEMS(bankAtk) !== "ITEM_NONE"
        && IsBerry(SAVED_CONSUMED_ITEMS(bankAtk))
        && ITEM(bankAtk) === "ITEM_NONE")
        moveEffect = "EFFECT_RECYCLE";
      break;

    case C.MAX_EFFECT_STEALTH_ROCK:
      if (G.sideTimers[SIDE(bankDef)].srAmount === 0) moveEffect = "EFFECT_SPIKES";
      break;
    case C.MAX_EFFECT_STEELSURGE:
      if (G.sideTimers[SIDE(bankDef)].steelsurge === 0) moveEffect = "EFFECT_SPIKES";
      break;

    case C.MAX_EFFECT_DEFOG:
      if (G.sideStatuses[SIDE(bankDef)] & (C.SIDE_STATUS_REFLECT | C.SIDE_STATUS_LIGHTSCREEN | C.SIDE_STATUS_SAFEGUARD | C.SIDE_STATUS_MIST)
        || G.newBS.AuroraVeilTimers[SIDE(bankDef)] !== 0
        || G.sideStatuses[SIDE(bankAtk)] & C.SIDE_STATUS_SPIKES
        || !(G.sideStatuses[SIDE(bankDef)] & C.SIDE_STATUS_SPIKES))
        moveEffect = "EFFECT_RAPID_SPIN";
      break;

    case C.MAX_EFFECT_HEAL_TEAM:
      moveEffect = "EFFECT_RESTORE_HP";
      break;

    case C.MAX_EFFECT_SPITE:
      moveEffect = "EFFECT_SPITE";
      break;

    case C.MAX_EFFECT_GRAVITY:
      if (!IsGravityActive()) moveEffect = "EFFECT_FIELD_EFFECTS";
      break;

    case C.MAX_EFFECT_VOLCAITH_FOES:
      break;

    case C.MAX_EFFECT_SANDBLAST_FOES:
    case C.MAX_EFFECT_FIRE_SPIN_FOES:
      moveEffect = "EFFECT_TRAP";
      break;

    case C.MAX_EFFECT_YAWN_FOE:
      // Not CanBeYawned: the target should actually fall asleep.
      if (CanBePutToSleep(bankDef, bankAtk, true) && !(G.statuses3[bankDef] & C.STATUS3_YAWN)) moveEffect = "EFFECT_YAWN";
      break;

    case C.MAX_EFFECT_LOWER_EVASIVENESS_FOES:
      if (STAT_STAGE(bankDef, STAT_EVASION) > STAT_STAGE_MIN) moveEffect = "EFFECT_EVASION_DOWN";
      break;

    case C.MAX_EFFECT_AROMATHERAPY:
      if (PartyMemberStatused(bankAtk, false)) moveEffect = "EFFECT_HEAL_BELL";
      break;

    case C.MAX_EFFECT_TORMENT_FOES:
      if (CanBeTormented(bankDef)) moveEffect = "EFFECT_TORMENT";
      break;

    case C.MAX_EFFECT_LOWER_SPEED_2_FOES:
      if (STAT_STAGE(bankDef, STAT_SPEED) > STAT_STAGE_MIN) moveEffect = "EFFECT_SPEED_DOWN_2";
      break;
  }

  return moveEffect;
}

// ---------- Party and stat checks ----------

/** HP percentage, truncated (the C returns it as a u8). */
export function GetHealthPercentage(bank: number): number {
  return toU8(idiv(G.battleMons[bank].hp * 100, G.battleMons[bank].maxHP));
}

export function TeamFullyHealedMinusBank(bank: number): boolean {
  const { party, firstId, lastId } = LoadPartyRange(bank);

  for (let i = firstId; i < lastId; ++i) {
    if (party[i].species === "SPECIES_NONE" || party[i].isEgg || i === G.battlerPartyIndexes[bank]) continue;

    if (party[i].hp > 0 && party[i].hp < party[i].maxHP) return false;
  }

  return true;
}

export function AnyStatIsRaised(bank: number): boolean {
  for (let statId = STAT_ATK; statId < BATTLE_STATS_NO; ++statId) {
    if (STAT_STAGE(bank, statId) > 6) return true;
  }

  return false;
}

/** Sum of bankWithBuffs's boosts (or drops, as a positive count) that matter to bankToGetBuffs's moveset. */
function CountUsefulStatChanges(bankWithBuffs: number, bankToGetBuffs: number, debuff: boolean): number {
  let buffs = 0;
  const storedPowerInMoveset = !debuff
    && (MoveInMovesetAndUsable("MOVE_STOREDPOWER", bankToGetBuffs) || MoveInMovesetAndUsable("MOVE_POWERTRIP", bankToGetBuffs));

  for (let statId = STAT_ATK; statId < BATTLE_STATS_NO; ++statId) {
    const statVal = STAT_STAGE(bankWithBuffs, statId) - 6;
    const cond = debuff ? statVal < 0 : statVal > 0;

    if (cond) {
      let add = false;

      if (storedPowerInMoveset) add = true;
      else {
        switch (statId) {
          case STAT_ATK:
            if (RealPhysicalMoveInMoveset(bankToGetBuffs)) add = true;
            break;
          case STAT_DEF:
            if (MoveSplitOnTeam(FOE(bankToGetBuffs), C.SPLIT_PHYSICAL) || MoveInMoveset("MOVE_BODYPRESS", bankToGetBuffs))
              add = true;
            break;
          case STAT_SPATK:
            if (SpecialMoveInMoveset(bankToGetBuffs)) add = true;
            break;
          case STAT_SPDEF:
            if (MoveSplitOnTeam(FOE(bankToGetBuffs), C.SPLIT_SPECIAL)) add = true;
            break;
          case STAT_SPEED:
          case STAT_ACC:
          case STAT_EVASION:
            add = true;
        }
      }

      if (add) buffs = toU8(buffs + (debuff ? -statVal : statVal));
    }
  }

  return buffs;
}

export function CountUsefulBoosts(bank: number): number {
  return CountUsefulStatChanges(bank, bank, false);
}

export function CountUsefulDebuffs(bank: number): number {
  return CountUsefulStatChanges(bank, bank, true);
}

export function CountUsefulBoostsOfBankForBank(bankWithBuffs: number, bankToGetBuffs: number): number {
  return CountUsefulStatChanges(bankWithBuffs, bankToGetBuffs, false);
}

export function CountUsefulDebuffsOfBankForBank(bankWithDefuffs: number, bankToGetDebuffs: number): number {
  return CountUsefulStatChanges(bankWithDefuffs, bankToGetDebuffs, true);
}

/** Radical Red's older AnyUsefulStatIsRaised (per rr-calc): with Stored Power / Power Trip any boost; else Attack with a
 * physical move, Defense when the foe has a physical move or Body Press, Sp. Atk with a special move, Sp. Def when the
 * foe has a special move, Speed, accuracy and evasion. */
function rrAnyUsefulStatIsRaised(bank: number): boolean {
  const foe = FOE(bank);
  const up = (stat: number) => STAT_STAGE(bank, stat) > 6;
  if (MoveInMoveset("MOVE_STOREDPOWER", bank) || MoveInMoveset("MOVE_POWERTRIP", bank)) {
    for (let stat = STAT_ATK; stat < BATTLE_STATS_NO; ++stat) if (up(stat)) return true;
    return false;
  }
  return (up(STAT_ATK) && PhysicalMoveInMoveset(bank))
    || (up(STAT_DEF) && (PhysicalMoveInMoveset(foe) || MoveInMoveset("MOVE_BODYPRESS", foe)))
    || (up(STAT_SPATK) && SpecialMoveInMoveset(bank))
    || (up(STAT_SPDEF) && SpecialMoveInMoveset(foe))
    || up(STAT_SPEED) || up(STAT_ACC) || up(STAT_EVASION);
}

export function AnyUsefulStatIsRaised(bank: number): boolean {
  if (RADICAL_RED()) return rrAnyUsefulStatIsRaised(bank);
  if (CountUsefulBoosts(bank) > 0) return true;

  // Flash Fire activated
  if (G.resourceFlags[bank] & 1 && DamagingMoveTypeInMoveset(bank, "Fire")) return true;

  if (G.newBS.UnburdenBoosts & gBitTable(bank) && ITEM(bank) === "ITEM_NONE") return true;

  return false;
}

export function AnyUsefulOffseniveStatIsRaised(bank: number): boolean {
  if (STAT_STAGE(bank, STAT_ATK) > 6 && RealPhysicalMoveInMoveset(bank)) return true;

  // Radical Red doesn't count Defense with Body Press (per rr-calc).
  if (!RADICAL_RED() && STAT_STAGE(bank, STAT_DEF) > 6 && MoveInMoveset("MOVE_BODYPRESS", bank)) return true;

  if (STAT_STAGE(bank, STAT_SPATK) > 6 && SpecialMoveInMoveset(bank)) return true;

  if (STAT_STAGE(bank, STAT_SPEED) > 6) return true;

  if (G.resourceFlags[bank] & 1 && DamagingMoveTypeInMoveset(bank, "Fire")) return true;

  if (G.newBS.UnburdenBoosts & gBitTable(bank) && ITEM(bank) === "ITEM_NONE") return true;

  return false;
}

export function PartyMemberStatused(bank: number, checkSoundproof: boolean): boolean {
  const party = SIDE(bank) === B_SIDE_PLAYER ? G.playerParty : G.enemyParty;

  for (let i = 0; i < PARTY_SIZE; ++i) {
    if (checkSoundproof && GetMonAbility(party[i]) === "ABILITY_SOUNDPROOF") continue;

    if (party[i].condition !== C.STATUS1_NONE) return true;
  }

  return false;
}

// ---------- Z-Move decision ----------

export function ShouldAIUseZMove(bankAtk: number, bankDef: number, move: string): boolean {
  const movePos = toU8(FindMovePositionInMoveset(move, bankAtk));
  if (movePos >= MAX_MON_MOVES) return CalcShouldAIUseZMove(bankAtk, bankDef, move); // not cached

  return ShouldAIUseZMoveByMoveAndMovePos(bankAtk, bankDef, move, movePos);
}

export function ShouldAIUseZMoveByMoveAndMovePos(bankAtk: number, bankDef: number, move: string, movePos: number): boolean {
  const cache = G.newBS.ai.shouldUseZMove[bankAtk][bankDef];
  if (cache[movePos] !== 0xff) return cache[movePos] !== 0;

  cache[movePos] = CalcShouldAIUseZMove(bankAtk, bankDef, move) ? 1 : 0;
  return cache[movePos] !== 0;
}

export function ClearShouldAIUseZMoveByMoveAndMovePos(bankAtk: number, bankDef: number, movePos: number): void {
  G.newBS.ai.shouldUseZMove[bankAtk][bankDef][movePos] = 0xff;
}

export function CalcShouldAIUseZMove(bankAtk: number, bankDef: number, move: string): boolean {
  if (IS_DOUBLE_BATTLE() && bankDef === PARTNER(bankAtk)) return false; // not on the partner

  if (G.newBS.zMoveData.used[bankAtk]) return false; // one per battle

  const zMove = CanUseZMove(bankAtk, 0xff, move);
  const defMovePrediction = IsValidMovePrediction(bankDef, bankAtk);

  if (zMove !== "MOVE_NONE") {
    if (zMove !== MOVE_FFFF) {
      // Damaging Z-Move
      const atkAbility = ABILITY(bankAtk);
      let defAbility = ABILITY(bankDef);
      const defSpecies = SPECIES(bankDef);

      if (IsTargetAbilityIgnoredNoMove(defAbility, atkAbility)) defAbility = "ABILITY_NONE";

      // A real Fake Out beats Breakneck Blitz.
      if (move === "MOVE_FAKEOUT" && ShouldUseFakeOut(bankAtk, bankDef, defAbility)) return false;

      if (IsTargetAbilityIgnored(defAbility, atkAbility, zMove)) defAbility = "ABILITY_NONE"; // now with the Z-Move

      // Not into a Substitute, or one the foe will put up first.
      if (MoveBlockedBySubstitute(zMove, bankAtk, bankDef)
        || (defMovePrediction === "MOVE_SUBSTITUTE"
          && !MoveWouldHitFirst(zMove, bankAtk, bankDef)
          && !MoveIgnoresSubstitutes(zMove, atkAbility)))
        return false;

      // Not to break a Disguise.
      if (IsAffectedByDisguse(defAbility, defSpecies, CalcMoveSplit(zMove, bankAtk, bankDef))) return false;

      // Not into a Protect.
      if (defMovePrediction === "MOVE_PROTECT" || defMovePrediction === "MOVE_KINGSSHIELD"
        || defMovePrediction === "MOVE_SPIKYSHIELD" || defMovePrediction === "MOVE_OBSTRUCT"
        || (RADICAL_RED() && defMovePrediction === "MOVE_SILKTRAP") // Radical Red adds Silk Trap (per rr-calc)
        || (IsDynamaxed(bankDef) && SPLIT(defMovePrediction) === C.SPLIT_STATUS))
        return false;

      // A raid partner (player's side) against a boss with shields up.
      if (IsRaidBattle() && HasRaidShields(bankDef) && SIDE(bankAtk) === B_SIDE_PLAYER) {
        if (GetNumRaidShieldsUp() <= 2 && G.newBS.dynamaxData.stormLevel < 3) return false;

        const bankAtkPartner = toU16(PARTNER(bankAtk));
        const partnerMove = GetAIChosenMove(bankAtkPartner, bankDef);

        // Only if the partner breaks the shield first.
        if (SPLIT(partnerMove) === C.SPLIT_STATUS
          || MoveWouldHitFirst(partnerMove, bankAtkPartner, bankAtk)
          || (G.chosenMovesByBanks[bankAtkPartner] !== "MOVE_NONE" && G.battleStruct.moveTarget[bankAtkPartner] !== bankDef))
          return false;
      }

      // Charge / recharge moves always become Z-Moves.
      switch (gBattleMoves(move).effect) {
        case "EFFECT_RECHARGE":
        case "EFFECT_SEMI_INVULNERABLE":
        case "EFFECT_SKY_ATTACK":
        case "EFFECT_SKULL_BASH":
        case "EFFECT_SOLARBEAM":
        case "EFFECT_SKY_DROP":
          return true;
      }

      // Keep the base move if it KOs reliably without drawbacks and the foe has more Pokémon.
      if (gBattleMoves(move).effect !== "EFFECT_OVERHEAT"
        && (!IsStatRecoilMove(move) || atkAbility === "ABILITY_CONTRARY")
        && (atkAbility === "ABILITY_MAGICGUARD" || !CheckRecoil(move))
        && MoveKnocksOutXHits(move, bankAtk, bankDef, 1)
        && (MoveWillHit(move, bankAtk, bankDef) || AccuracyCalc(move, bankAtk, bankDef) >= 90)
        && ViableMonCountFromBank(bankDef) >= 2)
        return false;

      // Normalium Z: save it for Z-Happy Hour / Celebrate / Hold Hands (+1 to all stats).
      if (IsTypeZCrystal(ITEM(bankAtk), "Normal") && MoveEffectInMoveset("EFFECT_FAIRY_LOCK_HAPPY_HOUR", bankAtk))
        return false;

      if (move === "MOVE_SPECTRALTHIEF" && AnyUsefulStatIsRaised(bankDef)) return false; // steal the stats instead

      return true;
    } else {
      // Status move
      const zEffect = gBattleMoves(move).z_move_effect;

      switch (zEffect) {
        case C.Z_EFFECT_NONE:
          return false;
        case C.Z_EFFECT_RESET_STATS:
          for (let i = STAT_ATK; i < BATTLE_STATS_NO; ++i) {
            // Quirk: the second test was meant for Special Attack but checks Attack again, so a lowered Attack is
            // only reset if the user has both physical and special moves, and Special Attack is always counted.
            if (i === STAT_ATK && !RealPhysicalMoveInMoveset(bankAtk)) continue;
            else if (i === STAT_ATK && !SpecialMoveInMoveset(bankAtk)) continue;

            if (STAT_STAGE(bankAtk, i) < 6) return true;
          }
          break;
        case C.Z_EFFECT_ALL_STATS_UP_1:
          if (!StatsMaxed(bankAtk)) return true;
          break;
        case C.Z_EFFECT_BOOST_CRITS:
          if (!(G.battleMons[bankAtk].status2 & C.STATUS2_FOCUS_ENERGY)) return true;
          break;
        case C.Z_EFFECT_FOLLOW_ME:
          if (IS_DOUBLE_BATTLE()) return true;
          break;
        case C.Z_EFFECT_ATK_UP_1:
        case C.Z_EFFECT_ATK_UP_2:
        case C.Z_EFFECT_ATK_UP_3:
          if (AI_STAT_CAN_RISE(bankAtk, STAT_ATK) && RealPhysicalMoveInMoveset(bankAtk)) return true;
          break;
        case C.Z_EFFECT_DEF_UP_1:
        case C.Z_EFFECT_DEF_UP_2:
        case C.Z_EFFECT_DEF_UP_3:
          if (AI_STAT_CAN_RISE(bankAtk, STAT_DEF)) return true;
          break;
        case C.Z_EFFECT_SPATK_UP_1:
        case C.Z_EFFECT_SPATK_UP_2:
        case C.Z_EFFECT_SPATK_UP_3:
          if (AI_STAT_CAN_RISE(bankAtk, STAT_SPATK) && SpecialMoveInMoveset(bankAtk)) return true;
          break;
        case C.Z_EFFECT_SPDEF_UP_1:
        case C.Z_EFFECT_SPDEF_UP_2:
        case C.Z_EFFECT_SPDEF_UP_3:
          if (AI_STAT_CAN_RISE(bankAtk, STAT_SPDEF)) return true;
          break;
        case C.Z_EFFECT_SPD_UP_1:
        case C.Z_EFFECT_SPD_UP_2:
        case C.Z_EFFECT_SPD_UP_3:
          if (AI_STAT_CAN_RISE(bankAtk, STAT_SPEED)) return true;
          break;
        case C.Z_EFFECT_ACC_UP_1:
        case C.Z_EFFECT_ACC_UP_2:
        case C.Z_EFFECT_ACC_UP_3:
          if (AI_STAT_CAN_RISE(bankAtk, STAT_ACC) && MoveInMovesetWithAccuracyLessThan(bankAtk, bankDef, 90, false))
            return true;
          break;
        case C.Z_EFFECT_EVSN_UP_1:
        case C.Z_EFFECT_EVSN_UP_2:
        case C.Z_EFFECT_EVSN_UP_3:
          if (AI_STAT_CAN_RISE(bankAtk, STAT_EVASION)) return true;
          break;
        case C.Z_EFFECT_RECOVER_HP:
          if (!BATTLER_MAX_HP(bankAtk) || IS_DOUBLE_BATTLE()) return true;
          else {
            if (gBattleMoves(move).effect === "EFFECT_BELLY_DRUM") return true; // heal before Belly Drum

            // The foe may hit first and lower the HP.
            if (defMovePrediction !== "MOVE_NONE") {
              if (!MoveWouldHitFirst(move, bankAtk, bankDef)) return true;
            }
            // Otherwise the AI moves first at full HP: don't waste it.
          }
          break;
        default: // heal the replacement (Z-Memento, Z-Parting Shot)
          return true;
      }
    }
  }

  return false;
}

// ---------- Dynamax decision ----------

// Which mon to Dynamax ranks: Weakness Policy, choice item / ability, a weather/terrain ability its Max Moves would
// trigger, then just having attacks; a Gigantamax move adds one; ties go to the higher attacking stat.

export function MonCanTriggerWeatherAbilityWithMaxMove(mon: Pokemon): boolean {
  if (WEATHER_HAS_EFFECT()) {
    switch (GetMonAbility(mon)) {
      case "ABILITY_SWIFTSWIM":
      case "ABILITY_RAINDISH":
      case "ABILITY_DRYSKIN":
        return MonCanUseMaxMoveWithEffect(mon, C.MAX_EFFECT_RAIN);
      case "ABILITY_CHLOROPHYLL":
      case "ABILITY_SOLARPOWER":
      case "ABILITY_FLOWERGIFT":
        return MonCanUseMaxMoveWithEffect(mon, C.MAX_EFFECT_SUN);
      case "ABILITY_SANDRUSH":
      case "ABILITY_SANDFORCE":
        return MonCanUseMaxMoveWithEffect(mon, C.MAX_EFFECT_SANDSTORM);
      case "ABILITY_SLUSHRUSH":
      case "ABILITY_ICEBODY":
      case "ABILITY_ICEFACE":
        return MonCanUseMaxMoveWithEffect(mon, C.MAX_EFFECT_HAIL);
      case "ABILITY_SURGESURFER":
        return MonCanUseMaxMoveWithEffect(mon, C.MAX_EFFECT_ELECTRIC_TERRAIN);
    }
  }

  return false;
}

export function CalcAIDynamaxMon(bank: number): void {
  let bestMonId = 0xff;

  if (G.battleTypeFlags & C.BATTLE_TYPE_DYNAMAX && !G.newBS.dynamaxData.used[bank]) {
    let battlerIn1: number, battlerIn2: number;

    const { party } = LoadPartyRange(bank);
    if (IS_SINGLE_BATTLE()) battlerIn1 = battlerIn2 = bank;
    else {
      if (G.absentBattlerFlags & gBitTable(bank)) battlerIn1 = battlerIn2 = PARTNER(bank);
      else if (G.absentBattlerFlags & gBitTable(PARTNER(bank))) battlerIn1 = battlerIn2 = bank;
      else {
        battlerIn1 = bank;
        battlerIn2 = PARTNER(bank);
      }
    }

    let bestMonScore = 0;
    // Quirk: the best stat is kept in a u8, so stats above 255 are compared after truncation.
    let bestStatAmount = 0;
    // The whole party at once, even in Multi Battles.
    for (let i = 0; i < PARTY_SIZE; ++i) {
      const mon = party[i];
      let itemEffect: string, ability: string;
      let attack: number, spAttack: number;

      if (mon.species === "SPECIES_NONE" || mon.hp === 0 || mon.isEgg || !MonCanDynamax(mon)) continue;

      let updateScore = 0;
      let bestMonStat = 0;
      if (G.battlerPartyIndexes[battlerIn1] === i || G.battlerPartyIndexes[battlerIn2] === i) {
        const checkBank = G.battlerPartyIndexes[battlerIn1] === i ? battlerIn1 : battlerIn2;

        itemEffect = ITEM_EFFECT(checkBank);
        ability = ABILITY(checkBank);
        attack = G.battleMons[checkBank].attack;
        spAttack = G.battleMons[checkBank].spAttack;
        attack = APPLY_QUICK_STAT_MOD(attack, STAT_STAGE(checkBank, STAT_ATK));
        spAttack = APPLY_QUICK_STAT_MOD(spAttack, STAT_STAGE(checkBank, STAT_SPATK));
      } else {
        itemEffect = GetMonItemEffect(mon);
        ability = GetMonAbility(mon);
        attack = mon.attack;
        spAttack = mon.spAttack;
      }

      const limits = C.MOVE_LIMITATION_ZEROMOVE | C.MOVE_LIMITATION_PP;
      if (PhysicalMoveInMonMoveset(mon, limits)) {
        if (SpecialMoveInMonMoveset(mon, limits) && spAttack > attack) bestMonStat = spAttack;
        else bestMonStat = attack;
      } else if (SpecialMoveInMonMoveset(mon, limits)) bestMonStat = spAttack;

      if (itemEffect === "HOLD_EFFECT_WEAKNESS_POLICY") updateScore = 4;
      else if (IsChoiceItemEffectOrAbility(itemEffect, ability)) updateScore = 3;
      else if (MonCanTriggerWeatherAbilityWithMaxMove(mon)) updateScore = 2;
      // Has an attack and won't likely be forced out by its item.
      else if (bestMonStat > 0 && itemEffect !== "HOLD_EFFECT_EJECT_BUTTON" && itemEffect !== "HOLD_EFFECT_EJECT_PACK")
        updateScore = 1;

      if (MoveInMonMovesetThatCanChangeByGigantamaxing(mon)) ++updateScore;

      if (updateScore >= bestMonScore) {
        if (updateScore === bestMonScore && bestMonStat <= bestStatAmount) continue;

        if (bestMonStat > 0) {
          bestMonId = i;
          bestMonScore = updateScore;
          bestStatAmount = toU8(bestMonStat);
        }
      }
    }
  }

  G.newBS.ai.dynamaxMonId[SIDE(bank)] = bestMonId;
}

export function CalcShouldAIDynamax(bankAtk: number, bankDef: number): void {
  G.newBS.ai.dynamaxPotential[bankAtk][bankDef] = false;

  if (bankAtk !== bankDef && CanDynamax(bankAtk)) {
    const partnerBank = PARTNER(bankAtk);

    if (BATTLER_SEMI_INVULNERABLE(bankAtk)) return; // can't Dynamax out of view

    if (IS_DOUBLE_BATTLE() && BATTLER_ALIVE(partnerBank) && G.newBS.dynamaxData.toBeUsed[partnerBank]) return;

    if (IS_DOUBLE_BATTLE() && bankDef === PARTNER(bankAtk)) return;

    if (IsRaidBattle() && bankAtk === BANK_RAID_BOSS()) return; // always Dynamaxed

    if (!IsMockBattle() && SIDE(bankAtk) === B_SIDE_PLAYER) {
      if (IsTagBattle()) {
        if (GetBattlerPosition(bankAtk) === C.B_POSITION_PLAYER_LEFT) return; // never predict the player Dynamaxing
        // In a raid, give the player the first three turns to Dynamax.
        else if (IsRaidBattle() && G.battleResults.battleTurnCounter <= 3 && !PlayerHasNoMonsLeftThatCanDynamax()) return;
      } else return; // the player is in control
    }

    if (G.newBS.ai.dynamaxMonId[SIDE(bankAtk)] === G.battlerPartyIndexes[bankAtk]) {
      // Smart AI or partners only
      if (toU32(G.ai.aiFlags) > C.AI_SCRIPT_CHECK_BAD_MOVE || SIDE(bankAtk) === B_SIDE_PLAYER) {
        let predictedMove = IsValidMovePrediction(bankAtk, bankDef);
        if (predictedMove !== "MOVE_NONE"
          && MoveWouldHitFirst(predictedMove, bankAtk, bankDef)
          && MoveKnocksOutXHits(predictedMove, bankAtk, bankDef, 1))
          return; // just KO normally

        // Another Pokémon could Dynamax instead.
        if ((IS_SINGLE_BATTLE() && ViableMonCountFromBank(bankAtk) > 1)
          || (IS_DOUBLE_BATTLE() && ViableMonCountFromBank(bankAtk) > 2)) {
          predictedMove = IsValidMovePrediction(bankDef, bankAtk);
          if (predictedMove !== "MOVE_NONE"
            && MoveWouldHitFirst(predictedMove, bankDef, bankAtk)
            && MoveKnocksOutAfterDynamax(predictedMove, bankDef, bankAtk))
            return; // the foe would KO anyway
        }

        OnlyBadMovesLeftInMoveset(bankAtk, bankDef); // fills shouldFreeChoiceLockWithDynamax

        if (CanBeChoiceLocked(bankAtk) && !G.newBS.ai.shouldFreeChoiceLockWithDynamax[bankAtk][bankDef])
          return; // good moves remain: save Dynamax
      }

      G.newBS.ai.dynamaxPotential[bankAtk][bankDef] = true;
      ClearStrongestMoveAndCanKnockOut(bankAtk, bankDef); // every move is now a Max Move
    }
  }
}

export function ShouldAIDynamax(bankAtk: number): boolean {
  const foe1 = FOE(bankAtk);

  if (BATTLER_ALIVE(foe1) && G.newBS.ai.dynamaxPotential[bankAtk][foe1]) return true;

  return IS_DOUBLE_BATTLE() && BATTLER_ALIVE(PARTNER(foe1)) && G.newBS.ai.dynamaxPotential[bankAtk][PARTNER(foe1)];
}

/** The move-limitation checks for the AI: a battler about to Dynamax ignores everything but PP and Taunt. */
export function AdjustMoveLimitationFlagsForAI(bankAtk: number): number {
  if (ShouldAIDynamax(bankAtk)) return C.MOVE_LIMITATION_ZEROMOVE | C.MOVE_LIMITATION_PP | C.MOVE_LIMITATION_TAUNT;

  return 0xff;
}

// ---------- Viability ----------

/** INCREASE_VIABILITY(x): viability = IncreaseViability(viability, x). Capped at 255 (s16). */
export function IncreaseViability(viability: number, amount: number): number {
  return toS16(MathMin(viability + toU8(amount), 255));
}

/** DECREASE_VIABILITY(x): viability = DecreaseViability(viability, x). Doubled in doubles; floored at 0. */
export function DecreaseViability(viability: number, amount: number): number {
  amount = toU16(amount);
  if (IS_DOUBLE_BATTLE()) amount = toU16(amount * 2);

  if (amount > viability) return 0;
  return toS16(viability - amount);
}
