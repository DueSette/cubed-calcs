// AIScript_Positives and AIScript_SemiSmart (CFRU src/Battle_AI/ai_positives.c): the pass that adds to a move's
// viability when its effect would help right now. Each move effect has its own rules; many effects share blocks of
// logic, which the game reaches with jumps between cases. Here that is a small state machine: `lbl` holds the case or
// shared block to run, `lbl = "X"; continue dispatch;` is the jump, and a plain `break` ends the effect switch.

import {
  C, G, MOVE_FFFF, B_SIDE_PLAYER, PARTY_SIZE, SIDE, SPECIES, ITEM, ABILITY, STAT_STAGE, BATTLER_ALIVE, BATTLER_MAX_HP,
  AI_STAT_CAN_RISE, AI_STAT_CAN_FALL, SAVED_CONSUMED_ITEMS, gBitTable, typeId, idiv, toU8, toU16, RADICAL_RED,
} from "./state.ts";
import type { AIScript } from "./state.ts";
import { gBattleMoves, gSpecialMoveFlags, gAbilityRatings, gFlingTable, gBaseStats } from "./data.ts";
import {
  IsTargetAbilityIgnored, GetMoveTypeSpecial, CalcMoveSplit, IsAnyMaxMove, MoveBlockedBySubstitute, IsTypeZCrystal,
  IsMegaZMoveBannedBattle, SpeciesHasDrillBeak, GetProperAbilityPopUpSpecies, ItemEffectIgnoresSunAndRain,
  CanBeConfused, IsOfType, IsConfused, ViableMonCountFromBank, FindMovePositionInMoveset, CanTransferItem,
  ItemId_GetHoldEffect, ITEM_QUALITY, SPLIT, AI_SpecialTypeCalc, MoveInMoveset, IsClearBodyAbility, GetBaseMoveTarget,
  PriorityCalc, IsPinchBerryItemEffect, CheckContact, CanBePoisoned, LoadPartyRange, IsMonAffectedByHazards,
  CheckMonGrounding, SpeedCalcMon, GetCamomonsTypeByMon, CanPartyMonBePoisoned, CheckGrounding, HasMonToSwitchTo,
  GetMonAbility, GetBankPartyData, IsAffectedByPowder, GetNaturePowerMove, BankHasEvaporate, IsRaidBattle,
  IsDynamaxed, CanKnockOffItem, IsAbilitySuppressed, IsBerry, IsGem, GetSecretPowerEffect, IsSpringtideStormSpDefDown,
  IsTrickRoomActive, IsGravityActive, IsFloatingWithMagnetism, GetNumRaidShieldsUp, CheckSoundMove,
  IsChoiceItemEffectOrAbility, IsMoxieAbility, AccuracyCalc, AreDefensesHigherThanOffenses,
} from "./bridge.ts";
import {
  IsValidMovePrediction, TryReplaceMoveWithZMove, GetAIAbility, GetAIMoveEffectForMaxMove, CalcSecondaryEffectChance,
  GetHealthPercentage, CanKnockOutWithoutMove, Can2HKO, CanKnockOut, MoveWouldHitFirst, MoveInMovesetAndUsable,
  GoodIdeaToRaiseAttackAgainst, GoodIdeaToRaiseDefenseAgainst, GoodIdeaToRaiseSpAttackAgainst,
  GoodIdeaToRaiseSpDefenseAgainst, GoodIdeaToRaiseSpeedAgainst, GoodIdeaToRaiseAccuracyAgainst,
  GoodIdeaToRaiseEvasionAgainst, BadIdeaToRaiseStatAgainst, RealPhysicalMoveInMoveset, SpecialMoveInMoveset,
  PhysicalMoveInMoveset, IsBankIncapacitated, HighChanceOfBeingImmobilized, PhazingMoveInMovesetThatAffects,
  IsMovePredictionPhazingMove, MoveKnocksOutXHits, MoveEffectInMoveset, DamagingMoveTypeInMovesetThatAffects,
  GoodIdeaToLowerAttack, GoodIdeaToLowerDefense, GoodIdeaToLowerSpeed, GoodIdeaToLowerSpAtk, GoodIdeaToLowerSpDef,
  GoodIdeaToLowerAccuracy, GoodIdeaToLowerEvasion, CountUsefulDebuffs, GetStrongestMove, IsStrongestMove,
  CanBeFlinched, IsUsefulToFlinchTarget, BadIdeaToPoison, BadIdeaToBurn, BadIdeaToParalyze,
  DoubleDamageWithStatusMoveInMovesetThatAffects, ResistsAllMovesAtFullHealth, OffensiveSetupMoveInMoveset,
  IsTakingSecondaryDamage, FlinchingMoveInMoveset, IsTrapped, OHKOMoveInMovesetThatAffects, GoodIdeaToPoisonSelf,
  GoodIdeaToBurnSelf, MoveSplitInMoveset, MoveTypeInMoveset, DamagingMoveTypeInMoveset, WillFaintFromSecondaryDamage,
  IsPredictedToSwitch, IsPredictedToUsePursuitableMove, RecalcStrongestMoveIgnoringMove, StatusMoveInMoveset,
  HasProtectionMoveInMoveset, DamagingMoveInMoveset, GoodIdeaToSwapStatStages, SleepMoveInMovesetWithLowAccuracy,
  MoveInMovesetWithAccuracyLessThan, GetPokemonOnSideSpeedAverage, IsMovePredictionHealingMove, HealingMoveInMoveset,
  SoundMoveInMoveset, CountBanksPositiveStatStages, CountBanksNegativeStatStages,
  MoveKnocksOutPossiblyGoesFirstWithBestAccuracy, MoveThatCanHelpAttacksHitInMoveset, WillFaintFromContactDamage,
  CanHealFirstToPreventKnockOut, StrongestMoveGoesFirst, NoUsableHazardsInMoveset, IsMovePredictionHPDrainingMove,
  MoveWouldHitBeforeOtherMove, MoveWillHit, IncreaseViability, DecreaseViability, BadIdeaToFreeze,
} from "./util.ts";
import {
  GetBankFightingStyle, IsClassSweeper, IsClassSetupSweeper, IsClassStall, IsClassTeamSupport, IsClassBatonPass,
  IsClassScreener, IsClassSupportScreener, IsClassCleric, IsClassPhazer, IsClassDoublesPhazer, IsClassEntryHazards,
  IsClassDoublesAllOutAttacker, IsClassDoublesSetupAttacker, IsClassDoublesTrickRoomSetup, IsClassDoublesTrickRoomer,
  IsClassDoublesUtility, IsClassDoublesTeamSupport, IsClassDamager, IsClassGoodToTaunt, ShouldTrap, ShouldRecover,
  ShouldProtect, ShouldPhaze, ShouldUseWishAromatherapy, ShouldSetUpScreens, ShouldUseFakeOut, ShouldPivot,
  ShouldCourtChange, MoveSplitOnTeam, IncreaseStatusViability, IncreaseStatViability, IncreaseSleepViability,
  IncreaseFreezeViability, IncreaseSubstituteViability, IncreaseEntryHazardsViability, IncreaseFakeOutViability,
  IncreasePivotViability, IncreaseViabilityForSlowKOMove, IncreaseFoeProtectionViability,
  IncreaseAllyProtectionViability, IncreaseTeamProtectionViability, IncreaseTailwindViability,
  IncreaseHelpingHandViability, IncreasePsychUpViability, IncreaseViabilityForSpeedControl,
  IncreaseDoublesDamageViability, IncreaseDoublesDamageViabilityToScore,
} from "./advanced.ts";
import { AIScript_Partner } from "./partner.ts";

/** This file's own IS_DOUBLE_BATTLE: a Double Battle that isn't down to one Pokémon against one (both foes alive,
 * or the partner alive). IS_SINGLE_BATTLE in this file is its negation. */
function IS_DOUBLE_BATTLE(data: AIScript): boolean {
  return (
    (G.battleTypeFlags & C.BATTLE_TYPE_DOUBLE) !== 0 &&
    ((BATTLER_ALIVE(data.foe1) && BATTLER_ALIVE(data.foe2)) || BATTLER_ALIVE(data.bankAtkPartner))
  );
}
const IS_SINGLE_BATTLE = (data: AIScript) => !IS_DOUBLE_BATTLE(data);

// ---------- Radical Red (per rr-calc's trainer_ai.js, which its author checked against the decompiled ROM) ----------

/** Radical Red's own table of moves that thaw the user (rr-calc's UNFREEZE_MOVES). */
const RR_UNFREEZE_MOVES = new Set([
  "MOVE_FLAMEWHEEL", "MOVE_SACREDFIRE", "MOVE_FLAREBLITZ", "MOVE_SCALD", "MOVE_SCORCHINGSANDS", "MOVE_FUSIONFLARE",
  "MOVE_STEAMERUPTION", "MOVE_BURNUP", "MOVE_PYROBALL", "MOVE_MATCHAGOTCHA",
]);

/** Whether a frozen (in Radical Red, frostbitten) attacker gets the thaw bonus for this move. */
function MoveThawsAttacker(move: string): boolean {
  return RADICAL_RED() ? RR_UNFREEZE_MOVES.has(move) : gSpecialMoveFlags(move).gMovesCanUnfreezeAttacker;
}

/** AnyUsefulStatIsRaised in Radical Red's older form (rr-calc: used for Explosion): with Stored Power or Power Trip any
 * boost counts; otherwise Attack with a physical move, Defense against a physical move or Body Press, Sp. Atk with a
 * special move, Sp. Def against a special move, and Speed, accuracy and evasion always. */
function RRAnyUsefulStatIsRaised(bank: number, foe: number): boolean {
  const up = (stat: number) => STAT_STAGE(bank, stat) > 6;
  if (MoveInMoveset("MOVE_STOREDPOWER", bank) || MoveInMoveset("MOVE_POWERTRIP", bank)) {
    for (let stat = C.STAT_STAGE_ATK; stat < C.BATTLE_STATS_NO; ++stat) if (up(stat)) return true;
    return false;
  }
  return (up(C.STAT_STAGE_ATK) && PhysicalMoveInMoveset(bank))
    || (up(C.STAT_STAGE_DEF) && (PhysicalMoveInMoveset(foe) || MoveInMoveset("MOVE_BODYPRESS", foe)))
    || (up(C.STAT_STAGE_SPATK) && SpecialMoveInMoveset(bank))
    || (up(C.STAT_STAGE_SPDEF) && SpecialMoveInMoveset(foe))
    || up(C.STAT_STAGE_SPEED) || up(C.STAT_STAGE_ACC) || up(C.STAT_STAGE_EVASION);
}

/** Heart Swap in Radical Red (CFRU's older rule, per rr-calc): none of the foe's stages lower than the user's, and at
 * least one higher. */
function RRGoodIdeaToHeartSwap(bankAtk: number, bankDef: number): boolean {
  let higher = false;
  for (let stat = C.STAT_STAGE_ATK; stat < C.BATTLE_STATS_NO; ++stat) {
    if (STAT_STAGE(bankDef, stat) < STAT_STAGE(bankAtk, stat)) return false;
    if (STAT_STAGE(bankDef, stat) > STAT_STAGE(bankAtk, stat)) higher = true;
  }
  return higher;
}

/** Whether the foe already has Salt Cure on it. Not modelled: CFRU's state has no Salt Cure, so always no. */
function IsSaltCured(_bank: number): boolean {
  return false;
}

/** The effects AIScript_SemiSmart hands over to AIScript_Positives. */
const SEMI_SMART_EFFECTS = new Set([
  "EFFECT_HIT", "EFFECT_SLEEP", "EFFECT_YAWN", "EFFECT_ABSORB", "EFFECT_DREAM_EATER", "EFFECT_POISON_HIT",
  "EFFECT_BURN_HIT", "EFFECT_FREEZE_HIT", "EFFECT_PARALYZE_HIT", "EFFECT_BAD_POISON_HIT", "EFFECT_EXPLOSION",
  "EFFECT_MIRROR_MOVE", "EFFECT_ATTACK_UP", "EFFECT_ATTACK_UP_2", "EFFECT_ATK_SPATK_UP", "EFFECT_ATK_ACC_UP",
  "EFFECT_SPEED_UP", "EFFECT_SPEED_UP_2", "EFFECT_SPECIAL_ATTACK_UP", "EFFECT_SPECIAL_ATTACK_UP_2",
  "EFFECT_MULTI_HIT", "EFFECT_TRIPLE_KICK", "EFFECT_DOUBLE_HIT", "EFFECT_FLINCH_HIT", "EFFECT_RESTORE_HP",
  "EFFECT_MORNING_SUN", "EFFECT_SWALLOW", "EFFECT_TOXIC", "EFFECT_POISON", "EFFECT_REST", "EFFECT_CONFUSE",
  "EFFECT_PARALYZE", "EFFECT_CONFUSE_HIT", "EFFECT_SUBSTITUTE", "EFFECT_LEECH_SEED", "EFFECT_SPLASH", "EFFECT_ENCORE",
  "EFFECT_PAIN_SPLIT", "EFFECT_SNORE", "EFFECT_SLEEP_TALK", "EFFECT_DESTINY_BOND", "EFFECT_NIGHTMARE",
  "EFFECT_PROTECT", "EFFECT_PERISH_SONG", "EFFECT_ROLLOUT", "EFFECT_SWAGGER", "EFFECT_FLATTER", "EFFECT_FURY_CUTTER",
  "EFFECT_ATTRACT", "EFFECT_BATON_PASS", "EFFECT_ATTACK_UP_HIT", "EFFECT_HIGHER_OFFENSES_DEFENSES_UP_HIT",
  "EFFECT_BELLY_DRUM", "EFFECT_SEMI_INVULNERABLE", "EFFECT_DEFENSE_CURL", "EFFECT_FAKE_OUT", "EFFECT_STOCKPILE",
  "EFFECT_WILL_O_WISP", "EFFECT_MEMENTO", "EFFECT_FOLLOW_ME", "EFFECT_NATURE_POWER", "EFFECT_WISH",
  "EFFECT_MAGIC_COAT", "EFFECT_BRICK_BREAK", "EFFECT_KNOCK_OFF", "EFFECT_EXTREME_EVOBOOST", "EFFECT_BULK_UP",
  "EFFECT_CALM_MIND", "EFFECT_DRAGON_DANCE", "EFFECT_RELIC_SONG", "EFFECT_DAMAGE_SET_TERRAIN", "EFFECT_PLEDGE",
  "EFFECT_FEINT", "EFFECT_POLTERGEIST", "EFFECT_REFLECT", "EFFECT_LIGHT_SCREEN",
]);

/** AIScript_Positives: the viability bonuses for one move of bankAtk against bankDef. Returns the score (0-255). */
export function AIScript_Positives(
  bankAtk: number, bankDef: number, originalMove: string, originalViability: number, data: AIScript,
): number {
  let i: number, j: number;
  const predictedMove = IsValidMovePrediction(bankDef, bankAtk); // what the target will likely use on the attacker
  const fightClass = GetBankFightingStyle(bankAtk);
  let viability = originalViability;

  let move = TryReplaceMoveWithZMove(bankAtk, bankDef, originalMove);

  const atkAbility = GetAIAbility(bankAtk, bankDef, move);
  let defAbility = GetAIAbility(bankDef, bankAtk, predictedMove);

  if (IsTargetAbilityIgnored(defAbility, atkAbility, move)) defAbility = "ABILITY_NONE";

  let moveEffect = gBattleMoves(move).effect;
  const moveType = GetMoveTypeSpecial(bankAtk, move);
  const moveSplit = CalcMoveSplit(move, bankAtk, bankDef);

  const TARGETING_PARTNER = () => bankDef === data.bankAtkPartner;
  if (IS_DOUBLE_BATTLE(data) && TARGETING_PARTNER())
    return AIScript_Partner(bankAtk, data.bankAtkPartner, originalMove, originalViability, data);

  if (IsAnyMaxMove(move)) moveEffect = GetAIMoveEffectForMaxMove(move, bankAtk, bankDef);

  // The C macros, over this call's locals.
  const IS_DOUBLE = () => IS_DOUBLE_BATTLE(data);
  const IS_SINGLE = () => IS_SINGLE_BATTLE(data);
  const INCREASE_VIABILITY = (x: number) => {
    viability = IncreaseViability(viability, x);
  };
  const DECREASE_VIABILITY = (x: number) => {
    viability = DecreaseViability(viability, x);
  };
  const INCREASE_STATUS_VIABILITY = (x: number) => {
    viability = IncreaseStatusViability(viability, fightClass, x, bankAtk, bankDef);
  };
  const INCREASE_STAT_VIABILITY = (stat: number, statLimit: number, viabilityBoost: number) => {
    viability = IncreaseStatViability(viability, fightClass, viabilityBoost, bankAtk, bankDef, move, stat, statLimit);
  };
  const ATTACKER_ASLEEP = () => (data.atkStatus1 & C.STATUS1_SLEEP) !== 0 && data.atkStatus1 > 1;
  const TARGET_ASLEEP = () => (data.defStatus1 & C.STATUS1_SLEEP) !== 0 && data.defStatus1 > 1;
  // The secondary stat drops are only worth chasing in singles.
  const STAT_DOWN_HIT_CHECK = () =>
    IS_SINGLE() &&
    !IsClassDamager(fightClass) &&
    CalcSecondaryEffectChance(bankAtk, move, atkAbility) >= 50 &&
    !MoveBlockedBySubstitute(move, bankAtk, bankDef);
  const speedControl = () => {
    const r = IncreaseViabilityForSpeedControl(viability, fightClass, bankAtk, bankDef);
    viability = r.originalViability;
    return r.result;
  };

  let defRet = 0; // what GoodIdeaToRaiseDefenseAgainst said: 1 = foe likely physical, 2 = has Body Press
  let lbl: string = moveEffect;
  dispatch: for (;;) {
    switch (lbl) {
      case "EFFECT_HIT":
        break;

      case "EFFECT_SLEEP":
      case "EFFECT_YAWN":
      case "AI_SLEEP_CHECKS":
        viability = IncreaseSleepViability(viability, fightClass, bankAtk, bankDef, move);
        break;

      case "EFFECT_ABSORB":
      case "EFFECT_DREAM_EATER":
      case "AI_DRAIN_HP_CHECK":
        if (ShouldRecover(bankAtk, bankDef, move)) {
          if (IsClassStall(fightClass)) INCREASE_STATUS_VIABILITY(2);
          else if (IsClassDoublesTrickRoomSetup(fightClass)) INCREASE_VIABILITY(16);
          else if (IS_SINGLE()) {
            if (!RADICAL_RED()) INCREASE_VIABILITY(3); // above the strongest move (Radical Red: only a staller, per rr-calc)
          }
          else viability = IncreaseDoublesDamageViabilityToScore(viability, fightClass, 5, bankAtk, bankDef);
        }
        break;

      case "EFFECT_PARALYZE_HIT":
        if (CalcSecondaryEffectChance(bankAtk, move, atkAbility) >= 75 && !MoveBlockedBySubstitute(move, bankAtk, bankDef)) {
          lbl = "AI_PARALYZE_CHECKS";
          continue dispatch;
        }
        break;

      case "EFFECT_BURN_HIT":
        if (CalcSecondaryEffectChance(bankAtk, move, atkAbility) >= 75 && !MoveBlockedBySubstitute(move, bankAtk, bankDef)) {
          lbl = "AI_BURN_CHECKS";
          continue dispatch;
        }
        break;

      case "EFFECT_POISON_HIT":
      case "EFFECT_BAD_POISON_HIT":
        if (CalcSecondaryEffectChance(bankAtk, move, atkAbility) >= 75 && !MoveBlockedBySubstitute(move, bankAtk, bankDef)) {
          lbl = "AI_POISON_CHECKS";
          continue dispatch;
        }
        break;

      case "EFFECT_FREEZE_HIT":
        if (CalcSecondaryEffectChance(bankAtk, move, atkAbility) >= 75 && !MoveBlockedBySubstitute(move, bankAtk, bankDef)) {
          lbl = "AI_FREEZE_CHECKS";
          continue dispatch;
        }
        break;

      case "EFFECT_EXPLOSION":
        // Only blow up if the foe is going to attack.
        if (predictedMove !== "MOVE_NONE" && gBattleMoves(predictedMove).effect !== "EFFECT_PROTECT") {
          if (data.atkItemEffect === "HOLD_EFFECT_GEM" && data.atkItemQuality === typeId(moveType)) {
            INCREASE_VIABILITY(4); // cancels the Negatives penalty
          } else if (data.atkItemEffect === "HOLD_EFFECT_CUSTAP_BERRY" && GetHealthPercentage(bankAtk) <= 25) {
            INCREASE_VIABILITY(4);
          } else if (RADICAL_RED() && CanKnockOutWithoutMove(move, bankAtk, bankDef, true)) {
            // Radical Red: when another move already KOs, only against useful boosts (per rr-calc).
            if (RRAnyUsefulStatIsRaised(bankDef, bankAtk)) INCREASE_VIABILITY(4);
          } else if (!CanKnockOutWithoutMove(move, bankAtk, bankDef, true)) {
            if (data.atkSpeed >= data.defSpeed) {
              // Faster: no need if it 2HKOs and survives the foe's next hit.
              if (Can2HKO(bankAtk, bankDef) && !CanKnockOut(bankDef, bankAtk)) break;
            } else {
              // Slower: no need if it 2HKOs and survives two hits.
              if (Can2HKO(bankAtk, bankDef) && !Can2HKO(bankDef, bankAtk)) break;
            }
            INCREASE_VIABILITY(4);
          }
        }
        break;

      case "EFFECT_MIRROR_MOVE":
        if (move === "MOVE_COPYCAT") {
          let checkLastMove = false;
          if (MoveWouldHitFirst(move, bankAtk, bankDef)) checkLastMove = true;
          else if (predictedMove === "MOVE_NONE") checkLastMove = true;
          else if (!gSpecialMoveFlags(predictedMove).gCopycatBannedMoves && !MoveInMovesetAndUsable(predictedMove, bankAtk))
            return AIScript_Positives(bankAtk, bankDef, predictedMove, originalViability, data);

          if (checkLastMove) {
            // Score the move Copycat would copy (unless the attacker already has it).
            const last = G.newBS.LastUsedMove;
            if (last !== "MOVE_NONE" && last !== MOVE_FFFF && !gSpecialMoveFlags(last).gCopycatBannedMoves &&
              !MoveInMovesetAndUsable(last, bankAtk))
              return AIScript_Positives(bankAtk, bankDef, last, originalViability, data);
          }
        } else {
          // Mirror Move
          let checkLastMove = false;
          if (MoveWouldHitFirst(move, bankAtk, bankDef)) checkLastMove = true;
          else if (predictedMove === "MOVE_NONE") checkLastMove = true;
          else if (!MoveInMovesetAndUsable(predictedMove, bankAtk))
            return AIScript_Positives(bankAtk, bankDef, predictedMove, originalViability, data);

          if (checkLastMove) {
            // Quirk: the "already has the move" check looks at the last move used by anyone (LastUsedMove), not at
            // the move Mirror Move would copy.
            if (G.battleStruct.lastTakenMoveFrom[bankAtk][bankDef] !== "MOVE_NONE" &&
              !MoveInMovesetAndUsable(G.newBS.LastUsedMove, bankAtk))
              return AIScript_Positives(bankAtk, bankDef, G.battleStruct.lastTakenMoveFrom[bankAtk][bankDef], originalViability, data);
          }
        }
        break;

      // ---------- Stat raises ----------
      case "EFFECT_ATTACK_UP":
        if (atkAbility !== "ABILITY_CONTRARY" && GoodIdeaToRaiseAttackAgainst(bankAtk, bankDef, 1)) {
          lbl = "AI_ATTACK_PLUS";
          continue dispatch;
        }
        break;
      case "EFFECT_ATTACK_UP_2":
        if (atkAbility !== "ABILITY_CONTRARY" && GoodIdeaToRaiseAttackAgainst(bankAtk, bankDef, 2)) {
          lbl = "AI_ATTACK_PLUS";
          continue dispatch;
        }
        break;
      case "AI_ATTACK_PLUS":
        INCREASE_STAT_VIABILITY(C.STAT_STAGE_ATK, 8, 2);
        break;

      case "EFFECT_DEFENSE_UP":
      case "AI_DEFENSE_PLUS_FULL":
        if (atkAbility !== "ABILITY_CONTRARY" && (defRet = Number(GoodIdeaToRaiseDefenseAgainst(bankAtk, bankDef, 1)))) {
          lbl = "AI_DEFENSE_PLUS";
          continue dispatch;
        }
        break;
      case "EFFECT_DEFENSE_UP_2":
        if (atkAbility !== "ABILITY_CONTRARY" && (defRet = Number(GoodIdeaToRaiseDefenseAgainst(bankAtk, bankDef, 2)))) {
          lbl = "AI_DEFENSE_PLUS";
          continue dispatch;
        }
        break;
      case "AI_DEFENSE_PLUS":
        // Quirk: against a physical attacker the limit is checked on the Attack stage, not Defense.
        if (defRet === 1) INCREASE_STAT_VIABILITY(C.STAT_STAGE_ATK, 10, 2);
        else INCREASE_STAT_VIABILITY(C.STAT_STAGE_DEF, 8, 1); // for Body Press
        break;

      case "EFFECT_SPECIAL_ATTACK_UP":
        // Radical Red: Growth and Work Up are this effect; they raise Attack for a physical attacker, else Sp. Atk, with
        // no Contrary check (per rr-calc).
        if (RADICAL_RED() && (move === "MOVE_GROWTH" || move === "MOVE_WORKUP")) {
          if (GoodIdeaToRaiseAttackAgainst(bankAtk, bankDef, 1)) {
            lbl = "AI_ATTACK_PLUS";
            continue dispatch;
          } else if (GoodIdeaToRaiseSpAttackAgainst(bankAtk, bankDef, 1)) {
            lbl = "AI_SP_ATTACK_PLUS";
            continue dispatch;
          }
          break;
        }
        if (atkAbility !== "ABILITY_CONTRARY" && GoodIdeaToRaiseSpAttackAgainst(bankAtk, bankDef, 1)) {
          lbl = "AI_SP_ATTACK_PLUS";
          continue dispatch;
        }
        break;
      case "EFFECT_SPECIAL_ATTACK_UP_2":
        if (atkAbility !== "ABILITY_CONTRARY" && GoodIdeaToRaiseSpAttackAgainst(bankAtk, bankDef, 2)) {
          lbl = "AI_SP_ATTACK_PLUS";
          continue dispatch;
        }
        break;
      case "AI_SP_ATTACK_PLUS":
        INCREASE_STAT_VIABILITY(C.STAT_STAGE_SPATK, 8, 2);
        break;

      case "EFFECT_SPECIAL_DEFENSE_UP":
      case "AI_SP_DEFENSE_PLUS_FULL":
        if (atkAbility !== "ABILITY_CONTRARY" && GoodIdeaToRaiseSpDefenseAgainst(bankAtk, bankDef, 1)) {
          lbl = "AI_SP_DEFENSE_PLUS";
          continue dispatch;
        }
        break;
      case "EFFECT_SPECIAL_DEFENSE_UP_2":
        if (atkAbility !== "ABILITY_CONTRARY" && GoodIdeaToRaiseSpDefenseAgainst(bankAtk, bankDef, 2)) {
          lbl = "AI_SP_DEFENSE_PLUS";
          continue dispatch;
        }
        break;
      case "AI_SP_DEFENSE_PLUS":
        INCREASE_STAT_VIABILITY(C.STAT_STAGE_SPDEF, 10, 1);
        break;

      case "EFFECT_SPEED_UP":
      case "AI_SPEED_PLUS_FULL":
        if (atkAbility !== "ABILITY_CONTRARY" && GoodIdeaToRaiseSpeedAgainst(bankAtk, bankDef, 1, data.atkSpeed, data.defSpeed)) {
          lbl = "AI_SPEED_PLUS";
          continue dispatch;
        }
        break;
      case "EFFECT_SPEED_UP_2":
        if (atkAbility !== "ABILITY_CONTRARY" && GoodIdeaToRaiseSpeedAgainst(bankAtk, bankDef, 2, data.atkSpeed, data.defSpeed)) {
          lbl = "AI_SPEED_PLUS";
          continue dispatch;
        }
        break;
      case "AI_SPEED_PLUS":
        INCREASE_STAT_VIABILITY(C.STAT_STAGE_SPEED, 8, 3);
        break;

      case "EFFECT_ACCURACY_UP":
        if (atkAbility !== "ABILITY_CONTRARY" && GoodIdeaToRaiseAccuracyAgainst(bankAtk, bankDef, 1)) {
          lbl = "AI_ACCURACY_PLUS";
          continue dispatch;
        }
        break;
      case "EFFECT_ACCURACY_UP_2":
        if (atkAbility !== "ABILITY_CONTRARY" && GoodIdeaToRaiseAccuracyAgainst(bankAtk, bankDef, 2)) {
          lbl = "AI_ACCURACY_PLUS";
          continue dispatch;
        }
        break;
      case "AI_ACCURACY_PLUS":
        INCREASE_STAT_VIABILITY(C.STAT_STAGE_ACC, C.STAT_STAGE_MAX, 2);
        break;

      case "EFFECT_EVASION_UP":
        if (RADICAL_RED()) break; // Radical Red: Double Team and Minimize get nothing (per rr-calc)
        if (move === "MOVE_ACUPRESSURE") {
          if (!TARGETING_PARTNER()) {
            // Used on itself a quarter of the time (the per-slot roll).
            if (G.ai.simulatedRNG[1] < 25 && atkAbility !== "ABILITY_CONTRARY" &&
              !BadIdeaToRaiseStatAgainst(bankAtk, bankDef, true))
              INCREASE_STAT_VIABILITY(0xfe, C.STAT_STAGE_MAX, 2); // 0xFE: any stat
          }
          break;
        } else if (atkAbility !== "ABILITY_CONTRARY" && GoodIdeaToRaiseEvasionAgainst(bankAtk, bankDef, 1)) {
          lbl = "AI_EVASION_PLUS";
          continue dispatch;
        }
        break;
      case "EFFECT_EVASION_UP_2":
      case "EFFECT_MINIMIZE":
        if (RADICAL_RED()) break;
        if (atkAbility !== "ABILITY_CONTRARY" && GoodIdeaToRaiseEvasionAgainst(bankAtk, bankDef, 2)) {
          lbl = "AI_EVASION_PLUS";
          continue dispatch;
        }
        break;
      case "AI_EVASION_PLUS":
        INCREASE_STAT_VIABILITY(C.STAT_STAGE_EVASION, C.STAT_STAGE_MAX, 4);
        break;

      case "EFFECT_ATK_SPATK_UP":
        // Radical Red: no bonus for this effect (Fickle Beam there), nor ATK_ACC_UP or DEF_SPD_UP (per rr-calc).
        if (atkAbility !== "ABILITY_CONTRARY" && !RADICAL_RED()) {
          lbl = "AI_WORK_UP";
          continue dispatch;
        }
        break;
      case "AI_WORK_UP":
        if (RealPhysicalMoveInMoveset(bankAtk) && GoodIdeaToRaiseAttackAgainst(bankAtk, bankDef, 1)) {
          lbl = "AI_ATTACK_PLUS";
          continue dispatch;
        } else if (SpecialMoveInMoveset(bankAtk) && GoodIdeaToRaiseSpAttackAgainst(bankAtk, bankDef, 1)) {
          lbl = "AI_SP_ATTACK_PLUS";
          continue dispatch;
        }
        break;

      case "EFFECT_ATK_ACC_UP":
        if (atkAbility !== "ABILITY_CONTRARY" && !RADICAL_RED()) {
          if (RealPhysicalMoveInMoveset(bankAtk) && GoodIdeaToRaiseAttackAgainst(bankAtk, bankDef, 1)) {
            lbl = "AI_ATTACK_PLUS";
            continue dispatch;
          } else if (GoodIdeaToRaiseAccuracyAgainst(bankAtk, bankDef, 1)) {
            lbl = "AI_ACCURACY_PLUS";
            continue dispatch;
          }
        }
        break;

      case "EFFECT_DEF_SPD_UP":
        if (atkAbility !== "ABILITY_CONTRARY" && !RADICAL_RED()) {
          if (GoodIdeaToRaiseSpeedAgainst(bankAtk, bankDef, 2, data.atkSpeed, data.defSpeed)) {
            // Quirk: a good idea to raise Speed scores it like an evasion boost.
            lbl = "AI_EVASION_PLUS";
            continue dispatch;
          } else if ((defRet = Number(GoodIdeaToRaiseDefenseAgainst(bankAtk, bankDef, 1)))) {
            lbl = "AI_DEFENSE_PLUS";
            continue dispatch;
          }
        }
        break;

      case "EFFECT_COSMIC_POWER":
        if (atkAbility !== "ABILITY_CONTRARY") {
          lbl = "AI_COSMIC_POWER";
          continue dispatch;
        }
        break;
      case "AI_COSMIC_POWER":
        if ((defRet = Number(GoodIdeaToRaiseDefenseAgainst(bankAtk, bankDef, 1)))) {
          lbl = "AI_DEFENSE_PLUS";
          continue dispatch;
        } else if (GoodIdeaToRaiseSpDefenseAgainst(bankAtk, bankDef, 1)) {
          lbl = "AI_SP_DEFENSE_PLUS";
          continue dispatch;
        }
        break;

      case "EFFECT_BULK_UP":
        if (atkAbility !== "ABILITY_CONTRARY") {
          const atkBoostAmount = move === "MOVE_VICTORYDANCE" ? 2 : 1;

          if (RealPhysicalMoveInMoveset(bankAtk) && GoodIdeaToRaiseAttackAgainst(bankAtk, bankDef, atkBoostAmount)) {
            lbl = "AI_ATTACK_PLUS";
            continue dispatch;
          } else if (GoodIdeaToRaiseDefenseAgainst(bankAtk, bankDef, 1))
            INCREASE_STAT_VIABILITY(C.STAT_STAGE_DEF, 8, 1);
        }
        break;

      case "EFFECT_CALM_MIND":
        if (atkAbility === "ABILITY_CONTRARY") break;

        if (move === "MOVE_GEOMANCY") {
          if (data.atkItemEffect === "HOLD_EFFECT_POWER_HERB" ||
            (IsTypeZCrystal(data.atkItem, gBattleMoves(move).type) && !IsMegaZMoveBannedBattle() &&
              !G.newBS.zMoveData.used[bankAtk]) || // Z-Geomancy
            IsBankIncapacitated(bankDef) || // fine to spend both turns
            (!CanKnockOut(bankDef, bankAtk) && HighChanceOfBeingImmobilized(bankDef))) {
            // A two-turn setup is wasted against a foe that can phaze.
            if (PhazingMoveInMovesetThatAffects(bankDef, bankAtk)) break;

            if (GoodIdeaToRaiseSpeedAgainst(bankAtk, bankDef, 2, data.atkSpeed, data.defSpeed)) {
              lbl = "AI_SPEED_PLUS";
              continue dispatch;
            } else if (GoodIdeaToRaiseSpAttackAgainst(bankAtk, bankDef, 2)) {
              lbl = "AI_SP_ATTACK_PLUS";
              continue dispatch;
            } else if (GoodIdeaToRaiseSpDefenseAgainst(bankAtk, bankDef, 2))
              INCREASE_STAT_VIABILITY(C.STAT_STAGE_SPDEF, 8, 1);
          }
          break;
        }

        if (move === "MOVE_QUIVERDANCE") {
          if (defAbility === "ABILITY_DANCER") break; // the foe would copy it

          if (GoodIdeaToRaiseSpeedAgainst(bankAtk, bankDef, 2, data.atkSpeed, data.defSpeed)) {
            lbl = "AI_SPEED_PLUS";
            continue dispatch;
          }
          // then the generic Calm Mind logic
        }

        if (GoodIdeaToRaiseSpAttackAgainst(bankAtk, bankDef, 1)) {
          lbl = "AI_SP_ATTACK_PLUS";
          continue dispatch;
        } else if (GoodIdeaToRaiseSpDefenseAgainst(bankAtk, bankDef, 1))
          INCREASE_STAT_VIABILITY(C.STAT_STAGE_SPDEF, 8, 1);
        else if (move === "MOVE_TAKEHEART") {
          lbl = "AI_REFRESH";
          continue dispatch;
        }
        break;

      case "EFFECT_DRAGON_DANCE":
        if (move === "MOVE_SHELLSMASH") {
          if (atkAbility === "ABILITY_CONTRARY") {
            lbl = "AI_COSMIC_POWER";
            continue dispatch;
          } else {
            if (GoodIdeaToRaiseSpeedAgainst(bankAtk, bankDef, 2, data.atkSpeed, data.defSpeed)) {
              lbl = "AI_SPEED_PLUS";
              continue dispatch;
            } else if (GoodIdeaToRaiseAttackAgainst(bankAtk, bankDef, 2)) {
              lbl = "AI_ATTACK_PLUS";
              continue dispatch;
            } else if (GoodIdeaToRaiseSpAttackAgainst(bankAtk, bankDef, 2)) {
              lbl = "AI_SP_ATTACK_PLUS";
              continue dispatch;
            }
          }
        } else {
          if (atkAbility === "ABILITY_CONTRARY") break;

          if (GoodIdeaToRaiseSpeedAgainst(bankAtk, bankDef, 1, data.atkSpeed, data.defSpeed)) {
            lbl = "AI_SPEED_PLUS";
            continue dispatch;
          } else if (GoodIdeaToRaiseAttackAgainst(bankAtk, bankDef, 1)) {
            lbl = "AI_ATTACK_PLUS";
            continue dispatch;
          }
        }
        break;

      case "EFFECT_EXTREME_EVOBOOST": {
        const oldViability = toU8(viability);

        if (IsMovePredictionPhazingMove(bankDef, bankAtk)) break;

        if (move === "MOVE_EXTREME_EVOBOOST") {
          for (i = C.STAT_STAGE_ATK; i <= C.STAT_STAGE_SPDEF; ++i) {
            INCREASE_STAT_VIABILITY(i, C.STAT_STAGE_MAX, 3);
            if (viability !== oldViability) break; // raised once is enough
          }
        } else if (move === "MOVE_CLANGOROUSSOUL" || move === "MOVE_NORETREAT") {
          if (move === "MOVE_CLANGOROUSSOUL") {
            if (MoveKnocksOutXHits(predictedMove, bankDef, bankAtk, 1)) break;
            else if (MoveKnocksOutXHits(predictedMove, bankDef, bankAtk, 3) &&
              !MoveKnocksOutXHits(predictedMove, bankDef, bankAtk, 2))
              break; // the HP cost would put it in KO range
          }

          if (atkAbility === "ABILITY_CONTRARY") break;

          // Score it as a boost to Attack, else Sp. Attack, else Speed.
          if (RealPhysicalMoveInMoveset(bankAtk)) {
            INCREASE_STAT_VIABILITY(C.STAT_STAGE_ATK, 8, 2);
            if (viability !== oldViability) break;
          }

          if (SpecialMoveInMoveset(bankAtk)) {
            INCREASE_STAT_VIABILITY(C.STAT_STAGE_SPATK, 8, 2);
            if (viability !== oldViability) break;
          }

          INCREASE_STAT_VIABILITY(C.STAT_STAGE_SPEED, 8, 3);
        }
        break;
      }

      case "EFFECT_DEFENSE_CURL":
        if (MoveEffectInMoveset("EFFECT_ROLLOUT", bankAtk) && !(data.atkStatus2 & C.STATUS2_DEFENSE_CURL))
          INCREASE_STAT_VIABILITY(C.STAT_STAGE_DEF, C.STAT_STAGE_MAX, 5);
        else {
          lbl = "AI_DEFENSE_PLUS_FULL";
          continue dispatch;
        }
        break;

      case "EFFECT_CHARGE":
        if (DamagingMoveTypeInMovesetThatAffects(bankAtk, bankDef, "Electric")) INCREASE_STATUS_VIABILITY(2);
        else {
          lbl = "AI_SP_DEFENSE_PLUS_FULL";
          continue dispatch;
        }
        break;

      case "EFFECT_STOCKPILE":
        if (MoveEffectInMoveset("EFFECT_SWALLOW", bankAtk) || MoveEffectInMoveset("EFFECT_SPIT_UP", bankAtk))
          INCREASE_STATUS_VIABILITY(2);
        else if (atkAbility !== "ABILITY_CONTRARY") {
          lbl = "AI_COSMIC_POWER";
          continue dispatch;
        }
        break;

      // ---------- Stat drops ----------
      case "EFFECT_ATTACK_DOWN":
      case "EFFECT_ATTACK_DOWN_2":
      case "AI_ATTACK_MINUS":
        if (GoodIdeaToLowerAttack(bankDef, bankAtk, move)) INCREASE_STATUS_VIABILITY(1);
        break;

      case "EFFECT_DEFENSE_DOWN":
      case "EFFECT_DEFENSE_DOWN_2":
      case "AI_DEFENSE_MINUS":
        if (GoodIdeaToLowerDefense(bankDef, bankAtk, move)) INCREASE_STATUS_VIABILITY(1);
        break;

      case "EFFECT_SPEED_DOWN":
        if (GoodIdeaToLowerSpeed(bankDef, bankAtk, move, 1)) INCREASE_STATUS_VIABILITY(2);
        break;

      case "EFFECT_SPEED_DOWN_2":
        if (GoodIdeaToLowerSpeed(bankDef, bankAtk, move, 2)) INCREASE_STATUS_VIABILITY(2);
        break;

      case "EFFECT_SPECIAL_ATTACK_DOWN":
      case "EFFECT_SPECIAL_ATTACK_DOWN_2":
      case "AI_SPECIAL_ATTACK_MINUS":
        if (GoodIdeaToLowerSpAtk(bankDef, bankAtk, move)) INCREASE_STATUS_VIABILITY(1);
        break;

      case "EFFECT_SPECIAL_DEFENSE_DOWN":
      case "EFFECT_SPECIAL_DEFENSE_DOWN_2":
      case "AI_SPECIAL_DEFENSE_MINUS":
        if (GoodIdeaToLowerSpDef(bankDef, bankAtk, move)) INCREASE_STATUS_VIABILITY(1);
        break;

      case "EFFECT_ACCURACY_DOWN":
      case "EFFECT_ACCURACY_DOWN_2":
      case "AI_ACCURACY_MINUS":
        if (GoodIdeaToLowerAccuracy(bankDef, bankAtk, move)) INCREASE_STATUS_VIABILITY(1);
        break;

      case "EFFECT_EVASION_DOWN":
      case "EFFECT_EVASION_DOWN_2":
      case "AI_EVASION_MINUS":
        if (GoodIdeaToLowerEvasion(bankDef, bankAtk, move)) INCREASE_STATUS_VIABILITY(2);
        break;

      case "EFFECT_PLAY_NICE":
        if (GoodIdeaToLowerAttack(bankDef, bankAtk, move) || GoodIdeaToLowerSpAtk(bankDef, bankAtk, move))
          INCREASE_STATUS_VIABILITY(1);
        break;

      case "EFFECT_VENOM_DRENCH":
        if (GoodIdeaToLowerAttack(bankDef, bankAtk, move) || GoodIdeaToLowerSpAtk(bankDef, bankAtk, move) ||
          GoodIdeaToLowerSpeed(bankDef, bankAtk, move, 1))
          INCREASE_STATUS_VIABILITY(1);
        break;

      case "EFFECT_TICKLE":
        if (GoodIdeaToLowerAttack(bankDef, bankAtk, move) || GoodIdeaToLowerDefense(bankDef, bankAtk, move))
          INCREASE_STATUS_VIABILITY(1);
        break;

      case "EFFECT_HAZE":
        if (ShouldPhaze(bankAtk, bankDef, move, fightClass)) {
          if (IsClassDoublesPhazer(fightClass)) INCREASE_VIABILITY(15);
          else if (IsClassPhazer(fightClass)) INCREASE_VIABILITY(8);
          else if (IsClassDoublesSetupAttacker(fightClass)) INCREASE_VIABILITY(12);
          else INCREASE_STATUS_VIABILITY(2);
        } else {
          if (CountUsefulDebuffs(bankAtk) > 0) INCREASE_STATUS_VIABILITY(1); // clears its own drops
        }
        break;

      case "EFFECT_ROAR":
        if (!MoveBlockedBySubstitute(move, bankAtk, bankDef) && ShouldPhaze(bankAtk, bankDef, move, fightClass)) {
          if (IsClassDoublesPhazer(fightClass)) INCREASE_VIABILITY(16);
          else if (IsClassPhazer(fightClass)) {
            // A negative-priority phaze isn't worth dying for.
            if (CanKnockOut(bankDef, bankAtk) && gBattleMoves(move).priority < 0) INCREASE_VIABILITY(1);
            else INCREASE_VIABILITY(8);
          } else INCREASE_STATUS_VIABILITY(2);
        }
        break;

      case "EFFECT_MULTI_HIT":
      case "EFFECT_TRIPLE_KICK":
      case "EFFECT_DOUBLE_HIT": {
        const strongestMoveEffect = gBattleMoves(GetStrongestMove(bankAtk, bankDef)).effect;

        // A multi-hit move breaks a Substitute (or rolls King's Rock several times).
        if (IS_SINGLE() && IsClassSweeper(fightClass) && !IsStrongestMove(move, bankAtk, bankDef) &&
          strongestMoveEffect !== "EFFECT_MULTI_HIT" && strongestMoveEffect !== "EFFECT_TRIPLE_KICK" &&
          strongestMoveEffect !== "EFFECT_DOUBLE_HIT" &&
          (MoveBlockedBySubstitute(move, bankAtk, bankDef) || data.atkItemEffect === "HOLD_EFFECT_FLINCH"))
          INCREASE_VIABILITY(3);
        else if (move === "MOVE_SCALESHOT") {
          lbl = "AI_SPEED_PLUS_FULL";
          continue dispatch;
        }
        break;
      }

      case "EFFECT_CONVERSION":
        if (move !== "MOVE_REFLECTTYPE" && !IsOfType(bankAtk, gBattleMoves(G.battleMons[bankAtk].moves[0]).type) &&
          IsClassSweeper(fightClass))
          INCREASE_STATUS_VIABILITY(1);
        break;

      case "EFFECT_FLINCH_HIT":
      case "AI_FLINCH_CHECKS":
        if (!CanBeFlinched(bankDef, bankAtk, defAbility, move)) break;
        else if (atkAbility === "ABILITY_SERENEGRACE" || data.defStatus1 & C.STATUS1_PARALYSIS ||
          data.defStatus2 & C.STATUS2_INFATUATION || IsConfused(bankDef)) {
          if (IsUsefulToFlinchTarget(bankDef)) {
            if (CalcSecondaryEffectChance(bankAtk, move, atkAbility) >= 60 || !Can2HKO(bankAtk, bankDef))
              INCREASE_STATUS_VIABILITY(3);
          }
        } else if (RADICAL_RED() && move === "MOVE_DOUBLEIRONBASH" && IsUsefulToFlinchTarget(bankDef)) {
          INCREASE_STATUS_VIABILITY(3); // Radical Red always likes Double Iron Bash's flinch (per rr-calc)
        }
        break;

      case "EFFECT_RESTORE_HP":
      case "EFFECT_MORNING_SUN":
      case "EFFECT_SWALLOW":
      case "AI_RECOVER":
        if (ShouldRecover(bankAtk, bankDef, move)) {
          lbl = "AI_RECOVER_VIABILITY_INCREASE";
          continue dispatch;
        } else if (move === "MOVE_JUNGLEHEALING" || move === "MOVE_LUNARBLESSING") {
          // Lunar Blessing is scored as a status cure, never as an evasion boost.
          lbl = "AI_REFRESH";
          continue dispatch;
        }
        break;
      case "AI_RECOVER_VIABILITY_INCREASE":
        if (IsClassStall(fightClass)) INCREASE_VIABILITY(8);
        else if (IsClassPhazer(fightClass)) INCREASE_VIABILITY(8);
        else if (IsClassDoublesTrickRoomSetup(fightClass)) INCREASE_VIABILITY(16);
        else INCREASE_STATUS_VIABILITY(3);
        break;

      case "EFFECT_TOXIC":
      case "EFFECT_POISON":
      case "AI_POISON_CHECKS":
        if (!BadIdeaToPoison(bankDef, bankAtk)) {
          // Radical Red: no Venom Drench, and Merciless is just Merciless (per rr-calc).
          if (MoveInMoveset("MOVE_VENOSHOCK", bankAtk) || MoveInMoveset("MOVE_BARBBARRAGE", bankAtk) ||
            (!RADICAL_RED() && MoveEffectInMoveset("EFFECT_VENOM_DRENCH", bankAtk)) ||
            (atkAbility === "ABILITY_MERCILESS" &&
              (RADICAL_RED() || !SpeciesHasDrillBeak(GetProperAbilityPopUpSpecies(bankAtk)))))
            INCREASE_STATUS_VIABILITY(2);
          else if ((DoubleDamageWithStatusMoveInMovesetThatAffects(bankAtk, bankDef) ||
            (IS_DOUBLE() && DoubleDamageWithStatusMoveInMovesetThatAffects(data.bankAtkPartner, bankDef))) &&
            MoveEffectInMoveset("EFFECT_WILL_O_WISP", bankAtk) && // could poison or burn:
            (!PhysicalMoveInMoveset(bankDef) || BadIdeaToBurn(bankDef, bankAtk) || defAbility === "ABILITY_FLASHFIRE"))
            INCREASE_STATUS_VIABILITY(2); // burn would be better against a physical attacker
          else INCREASE_STATUS_VIABILITY(1);
        }
        break;

      case "EFFECT_REST":
        if (ResistsAllMovesAtFullHealth(bankDef, bankAtk) && !OffensiveSetupMoveInMoveset(bankDef, bankAtk)) {
          // Safe to sleep: the foe can't hurt it much or set up meanwhile.
          if (!BATTLER_MAX_HP(bankAtk) && IsTakingSecondaryDamage(bankDef, false)) {
            lbl = "AI_RECOVER_VIABILITY_INCREASE";
            continue dispatch;
          } else {
            lbl = "AI_RECOVER";
            continue dispatch;
          }
        } else if (data.atkItemEffect === "HOLD_EFFECT_CURE_SLP" || data.atkItemEffect === "HOLD_EFFECT_CURE_STATUS" ||
          MoveEffectInMoveset("EFFECT_SLEEP_TALK", bankAtk) || MoveEffectInMoveset("EFFECT_SNORE", bankAtk) ||
          atkAbility === "ABILITY_SHEDSKIN" || atkAbility === "ABILITY_EARLYBIRD" ||
          (G.battleWeather & C.WEATHER_RAIN_ANY && G.wishFutureKnock.weatherDuration !== 1 &&
            atkAbility === "ABILITY_HYDRATION" && !ItemEffectIgnoresSunAndRain(data.atkItemEffect))) {
          lbl = "AI_RECOVER";
          continue dispatch;
        } else if (IsTakingSecondaryDamage(bankDef, false) && IsClassStall(fightClass)) {
          // Stallers heal once their status is on the foe.
          lbl = "AI_RECOVER_VIABILITY_INCREASE";
          continue dispatch;
        } else if (data.atkStatus1 !== 0 && G.rng.below(2, 1)) {
          // Random() & 1: half the time when statused.
          lbl = "AI_RECOVER";
          continue dispatch;
        }
        break;

      case "EFFECT_TRAP":
      case "AI_TRAP":
        if (RADICAL_RED() && move === "MOVE_SALTCURE") {
          // Radical Red: Salt Cure is this effect: +8 on a Water or Steel type, else +4 (per rr-calc).
          if (MoveInMoveset("MOVE_RAPIDSPIN", bankDef) || IsOfType(bankDef, "Ghost")) break;
          if (!IsSaltCured(bankDef)) INCREASE_VIABILITY(IsOfType(bankDef, "Water") || IsOfType(bankDef, "Steel") ? 8 : 4);
          break;
        }
        if (MoveInMoveset("MOVE_RAPIDSPIN", bankDef) || IsOfType(bankDef, "Ghost") || data.defStatus2 & C.STATUS2_WRAPPED) {
          break; // just an attack then
        } else if (ShouldTrap(bankAtk, bankDef, move, fightClass)) INCREASE_VIABILITY(7);
        break;

      case "EFFECT_MIST":
        if (IS_SINGLE()) {
          if (IsClassScreener(fightClass)) INCREASE_VIABILITY(6);
        } else {
          if (IsClassDoublesTeamSupport(fightClass) && ViableMonCountFromBank(bankDef) > 1) INCREASE_VIABILITY(8);
        }
        break;

      case "EFFECT_FOCUS_ENERGY":
        if (atkAbility === "ABILITY_SUPERLUCK" || atkAbility === "ABILITY_SNIPER" ||
          data.atkItemEffect === "HOLD_EFFECT_SCOPE_LENS")
          INCREASE_STATUS_VIABILITY(2);
        else INCREASE_STATUS_VIABILITY(1);
        break;

      case "EFFECT_CONFUSE":
      case "AI_CONFUSE_CHECK":
        if (CanBeConfused(bankDef, bankAtk, true) &&
          (!(G.battleTypeFlags & C.BATTLE_TYPE_FRONTIER) || data.defItemEffect !== "HOLD_EFFECT_CURE_CONFUSION") &&
          (!(G.battleTypeFlags & C.BATTLE_TYPE_FRONTIER) || data.defItemEffect !== "HOLD_EFFECT_CURE_STATUS")) {
          if (data.defStatus1 & C.STATUS1_PARALYSIS || data.defStatus2 & C.STATUS2_INFATUATION ||
            (atkAbility === "ABILITY_SERENEGRACE" && FlinchingMoveInMoveset(bankAtk)))
            INCREASE_STATUS_VIABILITY(2);
          else INCREASE_STATUS_VIABILITY(1);
        }
        break;

      case "EFFECT_REFLECT":
      case "EFFECT_LIGHT_SCREEN":
        if (move === "MOVE_AURORAVEIL" || move === "MOVE_G_MAX_RESONANCE_P" || move === "MOVE_G_MAX_RESONANCE_S") {
          if (ShouldSetUpScreens(bankAtk, bankDef, move)) {
            if (IsClassScreener(fightClass)) INCREASE_VIABILITY(8);
            else if (IsClassDoublesTeamSupport(fightClass)) INCREASE_VIABILITY(15);
            else INCREASE_STATUS_VIABILITY(2);
          }
        } else {
          if (ShouldSetUpScreens(bankAtk, bankDef, move)) {
            if (IsClassScreener(fightClass)) INCREASE_VIABILITY(RADICAL_RED() ? 15 : 7); // Radical Red +15 (per rr-calc)
            else if (IsClassDoublesTeamSupport(fightClass)) INCREASE_VIABILITY(15);
            else INCREASE_STATUS_VIABILITY(2);
          }
        }
        break;

      case "EFFECT_PARALYZE":
      case "AI_PARALYZE_CHECKS":
        if (!BadIdeaToParalyze(bankDef, bankAtk)) {
          if (speedControl()) break;
          else if ((data.defSpeed >= data.atkSpeed && idiv(data.defSpeed, 2) < data.atkSpeed) || // outspeeds once paralyzed
            DoubleDamageWithStatusMoveInMovesetThatAffects(bankAtk, bankDef) ||
            (IS_DOUBLE() && DoubleDamageWithStatusMoveInMovesetThatAffects(data.bankAtkPartner, bankDef)) ||
            FlinchingMoveInMoveset(bankAtk) || data.defStatus2 & C.STATUS2_INFATUATION || IsConfused(bankDef))
            INCREASE_STATUS_VIABILITY(2);
          else INCREASE_STATUS_VIABILITY(1);
        }
        break;

      case "EFFECT_ATTACK_DOWN_HIT":
        if (STAT_DOWN_HIT_CHECK()) {
          lbl = "AI_ATTACK_MINUS";
          continue dispatch;
        }
        break;

      case "EFFECT_DEFENSE_DOWN_HIT":
        if (STAT_DOWN_HIT_CHECK()) {
          lbl = "AI_DEFENSE_MINUS";
          continue dispatch;
        }
        break;

      case "EFFECT_SPEED_DOWN_HIT":
        if (CalcSecondaryEffectChance(bankAtk, move, atkAbility) >= 50 && !MoveBlockedBySubstitute(move, bankAtk, bankDef)) {
          lbl = "AI_SPEED_MINUS";
          continue dispatch;
        }
        break;
      case "AI_SPEED_MINUS":
        if (IS_SINGLE()) {
          // Radical Red: a speed-lowering attack gets this on half the rolls (per rr-calc).
          if (GoodIdeaToLowerSpeed(bankDef, bankAtk, move, 1) &&
            (!RADICAL_RED() || moveEffect !== "EFFECT_SPEED_DOWN_HIT" || G.rng.below(2, 1)))
            INCREASE_VIABILITY(3); // above the strongest move
        } else {
          if (!IsClearBodyAbility(defAbility) && defAbility !== "ABILITY_CONTRARY" &&
            AI_STAT_CAN_FALL(bankDef, C.STAT_STAGE_SPEED))
            speedControl();
        }
        break;

      case "EFFECT_SPECIAL_ATTACK_DOWN_HIT":
        if (STAT_DOWN_HIT_CHECK()) {
          lbl = "AI_SPECIAL_ATTACK_MINUS";
          continue dispatch;
        }
        break;

      case "EFFECT_SPECIAL_DEFENSE_DOWN_HIT":
      case "EFFECT_SPECIAL_DEFENSE_DOWN_2_HIT":
      case "AI_SP_DEF_DOWN_HIT":
        if (STAT_DOWN_HIT_CHECK()) {
          lbl = "AI_SPECIAL_DEFENSE_MINUS";
          continue dispatch;
        }
        break;

      case "EFFECT_ACCURACY_DOWN_HIT":
        if (STAT_DOWN_HIT_CHECK()) {
          lbl = "AI_ACCURACY_MINUS";
          continue dispatch;
        }
        break;

      case "EFFECT_EVASION_DOWN_HIT":
        if (STAT_DOWN_HIT_CHECK()) {
          lbl = "AI_EVASION_MINUS";
          continue dispatch;
        }
        break;

      case "EFFECT_CONFUSE_HIT":
        if (CalcSecondaryEffectChance(bankAtk, move, atkAbility) >= 75 && !MoveBlockedBySubstitute(move, bankAtk, bankDef) &&
          MoveWillHit(move, bankAtk, bankDef)) {
          lbl = "AI_CONFUSE_CHECK";
          continue dispatch;
        }
        break;

      case "EFFECT_SUBSTITUTE":
        viability = IncreaseSubstituteViability(viability, fightClass, bankAtk, bankDef);
        break;

      case "EFFECT_MIMIC":
        if (MoveWouldHitFirst(move, bankAtk, bankDef)) {
          const last = G.lastUsedMoves[bankDef];
          if (last !== "MOVE_NONE" && last !== MOVE_FFFF) {
            if (!CanKnockOut(bankDef, bankAtk) && MoveKnocksOutXHits(last, bankAtk, bankDef, 1))
              INCREASE_STATUS_VIABILITY(2);
            else if (MoveEffectInMoveset("EFFECT_IMPRISON", bankAtk)) INCREASE_STATUS_VIABILITY(1);
          }
        } else if (predictedMove !== "MOVE_NONE") {
          if (!Can2HKO(bankDef, bankAtk) && MoveKnocksOutXHits(predictedMove, bankAtk, bankDef, 1))
            INCREASE_STATUS_VIABILITY(1); // the copied move would KO
          else if (MoveEffectInMoveset("EFFECT_IMPRISON", bankAtk)) INCREASE_STATUS_VIABILITY(1);
        }
        break;

      case "EFFECT_LEECH_SEED":
        if (IsOfType(bankDef, "Grass") || data.defStatus3 & C.STATUS3_LEECHSEED || MoveInMoveset("MOVE_RAPIDSPIN", bankDef) ||
          defAbility === "ABILITY_LIQUIDOOZE" || defAbility === "ABILITY_MAGICGUARD")
          break;
        else INCREASE_STATUS_VIABILITY(3);
        break;

      case "EFFECT_SPLASH":
        if (IsTypeZCrystal(data.atkItem, gBattleMoves(move).type) && !IsMegaZMoveBannedBattle() &&
          !G.newBS.zMoveData.used[bankAtk])
          INCREASE_VIABILITY(9); // Z-Splash
        break;

      case "EFFECT_TELEPORT":
        if (G.battleTypeFlags & C.BATTLE_TYPE_TRAINER || SIDE(bankAtk) === B_SIDE_PLAYER) {
          lbl = "PIVOT_CHECK";
          continue dispatch;
        }
        break;

      case "EFFECT_DISABLE":
        if (G.disableStructs[bankDef].disableTimer1 === 0 && data.defItemEffect !== "HOLD_EFFECT_CURE_ATTRACT") {
          if (MoveWouldHitFirst(move, bankAtk, bankDef)) {
            const last = G.lastUsedMoves[bankDef];
            if (last !== "MOVE_NONE" && last !== MOVE_FFFF) {
              if (last === predictedMove) INCREASE_STATUS_VIABILITY(3);
              else if (MoveKnocksOutXHits(last, bankDef, bankAtk, 1)) INCREASE_STATUS_VIABILITY(2);
            }
          } else if (predictedMove !== "MOVE_NONE" && SPLIT(predictedMove) === C.SPLIT_STATUS)
            INCREASE_STATUS_VIABILITY(1);
        }
        break;

      case "EFFECT_ENCORE":
        if (G.disableStructs[bankDef].encoreTimer === 0 && data.defItemEffect !== "HOLD_EFFECT_CURE_ATTRACT") {
          if (MoveWouldHitFirst(move, bankAtk, bankDef)) {
            const last = G.lastUsedMoves[bankDef];
            if (last !== "MOVE_NONE" && last !== MOVE_FFFF &&
              (SPLIT(last) === C.SPLIT_STATUS || AI_SpecialTypeCalc(last, bankDef, bankAtk) & C.MOVE_RESULT_DOESNT_AFFECT_FOE))
              INCREASE_STATUS_VIABILITY(3);
          } else if (predictedMove !== "MOVE_NONE" && SPLIT(predictedMove) === C.SPLIT_STATUS)
            INCREASE_STATUS_VIABILITY(3);
        }
        break;

      case "EFFECT_PAIN_SPLIT": {
        const newHealth = toU16(idiv(G.battleMons[bankAtk].hp + G.battleMons[bankDef].hp, 2));
        const healthBenchmark = toU16(idiv(G.battleMons[bankAtk].hp * 12, 10));

        if (RADICAL_RED()) {
          // Radical Red: only a staller, when the split heals it enough (per rr-calc).
          if (newHealth > healthBenchmark && IsClassStall(fightClass)) INCREASE_STATUS_VIABILITY(2);
          break;
        }
        if (newHealth > healthBenchmark) {
          lbl = "AI_DRAIN_HP_CHECK";
          continue dispatch;
        }
        break;
      }

      case "EFFECT_SNORE":
      case "EFFECT_SLEEP_TALK":
        if (ATTACKER_ASLEEP()) INCREASE_VIABILITY(10);
        break;

      case "EFFECT_LOCK_ON":
        if (move === "MOVE_LASERFOCUS") {
          if (CanKnockOut(bankAtk, bankDef)) break; // just KO
          if (data.atkSpeed > data.defSpeed) {
            if (CanKnockOut(bankDef, bankAtk)) break; // wouldn't live to follow up
          } else {
            if (Can2HKO(bankDef, bankAtk)) break;
          }
          INCREASE_STATUS_VIABILITY(1);
        } else if (!RADICAL_RED()) { // Radical Red: only Laser Focus (per rr-calc)
          if (OHKOMoveInMovesetThatAffects(bankAtk, bankDef, data)) INCREASE_STATUS_VIABILITY(2);
        }
        break;

      case "EFFECT_SPEED_UP_1_HIT":
        if (CalcSecondaryEffectChance(bankAtk, move, atkAbility) >= 75) {
          lbl = "AI_SPEED_PLUS_FULL";
          continue dispatch;
        }
        break;

      case "EFFECT_DESTINY_BOND":
        if (MoveWouldHitFirst(move, bankAtk, bankDef)) {
          if (CanKnockOut(bankDef, bankAtk)) INCREASE_STATUS_VIABILITY(3);
        } else {
          if (Can2HKO(bankDef, bankAtk)) INCREASE_STATUS_VIABILITY(3);
        }
        break;

      case "EFFECT_SPITE": {
        const moveSlot = toU8(FindMovePositionInMoveset(predictedMove, bankDef));

        if (MoveWouldHitFirst(move, bankAtk, bankDef) && predictedMove !== "MOVE_NONE" && moveSlot < 4 &&
          G.battleMons[bankDef].pp[moveSlot] <= 4)
          INCREASE_STATUS_VIABILITY(3);
        break;
      }

      case "EFFECT_HEAL_BELL":
        if (ShouldUseWishAromatherapy(bankAtk, bankDef, move, fightClass)) INCREASE_VIABILITY(7);
        break;

      case "EFFECT_THIEF":
        if (data.atkItem === "ITEM_NONE" && data.defItem !== "ITEM_NONE" && CanTransferItem(SPECIES(bankDef), data.defItem) &&
          CanTransferItem(SPECIES(bankAtk), data.defItem) &&
          !(G.newBS.corrodedItems[SIDE(bankAtk)] & gBitTable(G.battlerPartyIndexes[bankAtk])) &&
          !MoveInMoveset("MOVE_ACROBATICS", bankAtk) && defAbility !== "ABILITY_STICKYHOLD" && IsClassSweeper(fightClass)) {
          switch (ItemId_GetHoldEffect(ITEM(bankDef))) {
            case "HOLD_EFFECT_CHOICE_BAND":
              // Quirk: MoveSplitInMoveset gets its arguments swapped (the item quality as the bank, the attacker as
              // the split).
              if (ITEM_QUALITY(bankDef) === C.QUALITY_CHOICE_SCARF || MoveSplitInMoveset(ITEM_QUALITY(bankDef), bankAtk))
                INCREASE_STATUS_VIABILITY(2);
              break;

            case "HOLD_EFFECT_TOXIC_ORB":
              if (GoodIdeaToPoisonSelf(bankAtk)) INCREASE_STATUS_VIABILITY(2);
              break;

            case "HOLD_EFFECT_FLAME_ORB":
              if (GoodIdeaToBurnSelf(bankAtk)) INCREASE_STATUS_VIABILITY(2);
              break;

            case "HOLD_EFFECT_BLACK_SLUDGE":
              if (IsOfType(bankAtk, "Poison")) INCREASE_STATUS_VIABILITY(2);
              break;

            case "HOLD_EFFECT_IRON_BALL":
              if (MoveInMoveset("MOVE_FLING", bankAtk)) INCREASE_STATUS_VIABILITY(2);
              break;

            case "HOLD_EFFECT_LAGGING_TAIL":
            case "HOLD_EFFECT_STICKY_BARB":
              break;

            default:
              INCREASE_VIABILITY(1);
          }
        }
        break;

      case "EFFECT_MEAN_LOOK":
        if (IsTrapped(bankDef, true)) break; // already trapped

        lbl = "AI_TRAP";
        continue dispatch;

      case "EFFECT_NIGHTMARE":
        if (defAbility === "ABILITY_MAGICGUARD") break;
        if (defAbility === "ABILITY_COMATOSE" || TARGET_ASLEEP()) INCREASE_STATUS_VIABILITY(3);
        break;

      case "EFFECT_CURSE":
        if (IsOfType(bankAtk, "Ghost")) {
          if (IsTrapped(bankDef, true)) INCREASE_STATUS_VIABILITY(3);
          else INCREASE_STATUS_VIABILITY(1);
          break;
        } else {
          if (atkAbility === "ABILITY_CONTRARY" || defAbility === "ABILITY_MAGICGUARD") break;
          else if (IsMovePredictionPhazingMove(bankDef, bankAtk)) break;
          else if (MoveInMoveset("MOVE_GYROBALL", bankAtk))
            INCREASE_STAT_VIABILITY(C.STAT_STAGE_ATK, C.STAT_STAGE_MAX, 4); // until Gyro Ball OHKOs
          else if (STAT_STAGE(bankAtk, C.STAT_STAGE_SPEED) < 3) break;
          else if (STAT_STAGE(bankAtk, C.STAT_STAGE_ATK) < 8) INCREASE_STAT_VIABILITY(C.STAT_STAGE_ATK, 8, 2);
          else if (STAT_STAGE(bankAtk, C.STAT_STAGE_DEF) < 8) INCREASE_STAT_VIABILITY(C.STAT_STAGE_DEF, 8, 1);
          break;
        }

      case "EFFECT_PROTECT": {
        const predictedMoveTarget = toU8(GetBaseMoveTarget(predictedMove, bankDef));
        switch (move) {
          case "MOVE_QUICKGUARD":
            if (predictedMove !== "MOVE_NONE" && PriorityCalc(bankDef, C.ACTION_USE_MOVE, predictedMove) > 0) {
              if (IS_SINGLE()) {
                move = "MOVE_PROTECT"; // scored like Protect
                lbl = "PROTECT_CHECKS";
                continue dispatch;
              } else viability = IncreaseTeamProtectionViability(viability, fightClass);
            }
            break;

          case "MOVE_WIDEGUARD":
            if (predictedMove !== "MOVE_NONE" && predictedMoveTarget & (C.MOVE_TARGET_ALL | C.MOVE_TARGET_BOTH)) {
              if (IS_SINGLE()) {
                move = "MOVE_PROTECT";
                lbl = "PROTECT_CHECKS";
                continue dispatch;
              } else viability = IncreaseTeamProtectionViability(viability, fightClass);
            } else if (IS_DOUBLE() && GetBaseMoveTarget(data.partnerMove, data.bankAtkPartner) & C.MOVE_TARGET_ALL) {
              // Shield itself from the partner's spread move.
              if (atkAbility !== "ABILITY_TELEPATHY" &&
                !(AI_SpecialTypeCalc(data.partnerMove, data.bankAtkPartner, bankAtk) & C.MOVE_RESULT_NO_EFFECT))
                viability = IncreaseAllyProtectionViability(viability, fightClass);
            }
            break;

          case "MOVE_CRAFTYSHIELD":
            if (predictedMove !== "MOVE_NONE" && SPLIT(predictedMove) === C.SPLIT_STATUS &&
              !(predictedMoveTarget & C.MOVE_TARGET_USER)) {
              if (IS_SINGLE()) {
                move = "MOVE_PROTECT";
                lbl = "PROTECT_CHECKS";
                continue dispatch;
              } else viability = IncreaseTeamProtectionViability(viability, fightClass);
            }
            break;

          case "MOVE_MATBLOCK":
            if (G.disableStructs[bankAtk].isFirstTurn && predictedMove !== "MOVE_NONE" &&
              SPLIT(predictedMove) !== C.SPLIT_STATUS && !(predictedMoveTarget & C.MOVE_TARGET_USER)) {
              if (IS_SINGLE()) {
                move = "MOVE_PROTECT";
                lbl = "PROTECT_CHECKS";
                continue dispatch;
              } else viability = IncreaseTeamProtectionViability(viability, fightClass);
            }
            break;

          case "MOVE_ENDURE":
            if (CanKnockOut(bankDef, bankAtk)) {
              if (G.battleMons[bankAtk].hp > idiv(G.battleMons[bankAtk].maxHP, 4) && // pinch berry not eaten yet
                IsPinchBerryItemEffect(data.atkItemEffect)) {
                INCREASE_STATUS_VIABILITY(3);
              } else if (G.battleMons[bankAtk].hp > 1 && CanKnockOut(bankDef, bankAtk)) {
                // Endure for Flail / Reversal / Endeavor, unless already at 1 HP.
                if (MoveEffectInMoveset("EFFECT_FLAIL", bankAtk) || MoveEffectInMoveset("EFFECT_ENDEAVOR", bankAtk))
                  INCREASE_STATUS_VIABILITY(3);
              }
            }
            break;

          case "MOVE_KINGSSHIELD":
            if (RADICAL_RED()) {
              // Radical Red: an Aegislash in Blade Forme uses it half the time it can; otherwise it's a Protect
              // (per rr-calc).
              if (atkAbility === "ABILITY_STANCECHANGE" && data.atkSpecies === "SPECIES_AEGISLASH_BLADE" &&
                !IsBankIncapacitated(bankDef) && G.rng.below(2, 1)) {
                if (IsClassStall(fightClass)) INCREASE_VIABILITY(3);
                else if (IS_DOUBLE()) INCREASE_VIABILITY(19);
                else INCREASE_STATUS_VIABILITY(3);
                break;
              }
              lbl = "PROTECT_CHECKS";
              continue dispatch;
            }
            // Aegislash's own logic.
            if (atkAbility === "ABILITY_STANCECHANGE" && !IsBankIncapacitated(bankDef)) {
              if (data.atkSpecies === "SPECIES_AEGISLASH_BLADE" ||
                (IS_DOUBLE() && G.ai.simulatedRNG[1] < 80) || // usually spammed in doubles
                IsClassStall(fightClass) ||
                (predictedMove !== "MOVE_NONE" && CheckContact(predictedMove, bankDef, bankAtk) &&
                  RealPhysicalMoveInMoveset(bankDef))) {
                if (IsClassStall(fightClass)) {
                  if (!BATTLER_MAX_HP(bankAtk) && data.atkItemEffect === "HOLD_EFFECT_LEFTOVERS") INCREASE_VIABILITY(8);
                  else if (predictedMove !== "MOVE_NONE" && CheckContact(predictedMove, bankDef, bankAtk) &&
                    RealPhysicalMoveInMoveset(bankDef))
                    INCREASE_VIABILITY(8);
                  else INCREASE_VIABILITY(3);
                } else if (IS_DOUBLE()) INCREASE_VIABILITY(19);
                else {
                  INCREASE_STATUS_VIABILITY(3);

                  if (IsClassSetupSweeper(fightClass) && Can2HKO(bankDef, bankAtk)) INCREASE_VIABILITY(3);
                }
              }
              break;
            }
            lbl = "PROTECT_CHECKS";
            continue dispatch;

          case "MOVE_BANEFULBUNKER":
            if (predictedMove !== "MOVE_NONE" && CheckContact(predictedMove, bankDef, bankAtk) &&
              CanBePoisoned(bankDef, bankAtk, true)) {
              if (IsClassStall(fightClass)) {
                INCREASE_VIABILITY(8);
                break;
              } else if (IS_DOUBLE()) {
                INCREASE_VIABILITY(19);
                break;
              }
            }
            lbl = "PROTECT_CHECKS"; // then like any Protect
            continue dispatch;

          default:
            lbl = "PROTECT_CHECKS";
            continue dispatch;
        }
        break;
      }
      case "PROTECT_CHECKS": {
        const shouldProtect = ShouldProtect(bankAtk, bankDef, move);

        if (shouldProtect === C.USE_PROTECT || shouldProtect === C.PROTECT_FROM_FOES)
          viability = IncreaseFoeProtectionViability(viability, fightClass, bankAtk, bankDef);
        else if (shouldProtect === C.PROTECT_FROM_ALLIES) viability = IncreaseAllyProtectionViability(viability, fightClass);
        break;
      }

      case "EFFECT_SPIKES": {
        const atkParty = LoadPartyRange(bankAtk).party;
        const defParty = LoadPartyRange(bankDef).party;
        const foeIndex1 = G.battlerPartyIndexes[data.foe1];
        const foeIndex2 = G.battlerPartyIndexes[data.foe2];

        switch (move) {
          case "MOVE_STICKYWEB":
            // Worth it if some benched foe that Sticky Web hits outspeeds some Pokémon of the attacker's team.
            stickyWeb: for (i = 0; i < PARTY_SIZE; ++i) {
              if (atkParty[i].hp > 0 && atkParty[i].species !== "SPECIES_NONE" && !atkParty[i].isEgg) {
                for (j = 0; j < PARTY_SIZE; ++j) {
                  if (defParty[j].hp > 0 && defParty[j].species !== "SPECIES_NONE" && !defParty[j].isEgg &&
                    IsMonAffectedByHazards(defParty[j]) && j !== foeIndex1 && j !== foeIndex2 &&
                    CheckMonGrounding(defParty[j]) === C.GROUNDED &&
                    SpeedCalcMon(SIDE(bankAtk), atkParty[i]) < SpeedCalcMon(SIDE(bankDef), defParty[j])) {
                    viability = IncreaseEntryHazardsViability(viability, fightClass, bankAtk, bankDef, move);
                    break stickyWeb;
                  }
                }
              }
            }
            break;

          case "MOVE_STEALTHROCK":
          case "MOVE_G_MAX_STONESURGE_P":
          case "MOVE_G_MAX_STONESURGE_S":
          case "MOVE_G_MAX_STEELSURGE_P":
          case "MOVE_G_MAX_STEELSURGE_S":
            for (i = 0; i < PARTY_SIZE; ++i) {
              if (defParty[i].species !== "SPECIES_NONE" && !defParty[i].isEgg && defParty[i].hp > 0 &&
                IsMonAffectedByHazards(defParty[i]) && i !== foeIndex1 && i !== foeIndex2) {
                viability = IncreaseEntryHazardsViability(viability, fightClass, bankAtk, bankDef, move);
                break; // one benched victim is enough
              }
            }
            break;

          case "MOVE_TOXICSPIKES":
            for (i = 0; i < PARTY_SIZE; ++i) {
              if (defParty[i].species !== "SPECIES_NONE" && !defParty[i].isEgg && defParty[i].hp > 0 &&
                IsMonAffectedByHazards(defParty[i]) && i !== foeIndex1 && i !== foeIndex2 &&
                CheckMonGrounding(defParty[i]) === C.GROUNDED) {
                const type1 = G.battleTypeFlags & C.BATTLE_TYPE_CAMOMONS
                  ? GetCamomonsTypeByMon(defParty[i], 0) : gBaseStats(defParty[i].species).type1;
                const type2 = G.battleTypeFlags & C.BATTLE_TYPE_CAMOMONS
                  ? GetCamomonsTypeByMon(defParty[i], 1) : gBaseStats(defParty[i].species).type2;
                if (type1 === "Poison" || type2 === "Poison") break; // it would just absorb them

                if (CanPartyMonBePoisoned(defParty[i])) {
                  viability = IncreaseEntryHazardsViability(viability, fightClass, bankAtk, bankDef, move);
                  break;
                }
              }
            }
            break;

          default: // Spikes
            for (i = 0; i < PARTY_SIZE; ++i) {
              if (defParty[i].species !== "SPECIES_NONE" && !defParty[i].isEgg && defParty[i].hp > 0 &&
                IsMonAffectedByHazards(defParty[i]) && i !== foeIndex1 && i !== foeIndex2 &&
                CheckMonGrounding(defParty[i]) === C.GROUNDED) {
                viability = IncreaseEntryHazardsViability(viability, fightClass, bankAtk, bankDef, move);
                break;
              }
            }
            break;
        }
        break;
      }

      case "EFFECT_FORESIGHT":
        if (move === "MOVE_MIRACLEEYE") {
          if (STAT_STAGE(bankDef, C.STAT_STAGE_EVASION) > 6 ||
            (IsOfType(bankDef, "Dark") && DamagingMoveTypeInMoveset(bankAtk, "Psychic")))
            INCREASE_STATUS_VIABILITY(2);
          break;
        } else {
          if (atkAbility === "ABILITY_SCRAPPY") break;
          else if (STAT_STAGE(bankDef, C.STAT_STAGE_EVASION) > 6 ||
            (IsOfType(bankDef, "Ghost") &&
              (DamagingMoveTypeInMoveset(bankAtk, "Normal") || DamagingMoveTypeInMoveset(bankAtk, "Fighting"))))
            INCREASE_STATUS_VIABILITY(2);
          break;
        }

      case "EFFECT_PERISH_SONG":
        if (IsTrapped(bankDef, true)) INCREASE_STATUS_VIABILITY(3);
        break;

      case "EFFECT_SANDSTORM":
        if (IsClassDoublesSetupAttacker(fightClass) && IsTypeZCrystal(data.atkItem, gBattleMoves(move).type) &&
          !G.newBS.zMoveData.used[bankAtk] && // the Z-Move raises Speed
          !IsMegaZMoveBannedBattle() && atkAbility !== "ABILITY_CONTRARY")
          viability = IncreaseTailwindViability(viability, fightClass, bankAtk, bankDef);
        else if (IsClassDoublesSetupAttacker(fightClass) && atkAbility === "ABILITY_SANDRUSH")
          viability = IncreaseTailwindViability(viability, fightClass, bankAtk, bankDef);
        else if (atkAbility === "ABILITY_SANDVEIL" || atkAbility === "ABILITY_SANDRUSH" ||
          atkAbility === "ABILITY_SANDFORCE" || atkAbility === "ABILITY_OVERCOAT" ||
          atkAbility === "ABILITY_MAGICGUARD" || data.atkItemEffect === "HOLD_EFFECT_SAFETY_GOGGLES" ||
          IsOfType(bankAtk, "Rock") || IsOfType(bankAtk, "Steel") || IsOfType(bankAtk, "Ground") ||
          MoveInMoveset("MOVE_SHOREUP", bankAtk) || MoveInMoveset("MOVE_WEATHERBALL", bankAtk) ||
          data.atkItemEffect === "HOLD_EFFECT_SMOOTH_ROCK") {
          if (IsClassDoublesTeamSupport(fightClass)) INCREASE_VIABILITY(17);
          else INCREASE_STATUS_VIABILITY(2);
        }
        break;

      case "EFFECT_ROLLOUT":
        if (IsClassSweeper(fightClass) && data.atkStatus2 & C.STATUS2_DEFENSE_CURL) INCREASE_VIABILITY(8);
        break;

      case "EFFECT_SWAGGER":
        if (MoveInMoveset("MOVE_FOULPLAY", bankAtk) || MoveEffectInMoveset("EFFECT_PSYCH_UP", bankAtk)) // incl. Spectral Thief
          INCREASE_STATUS_VIABILITY(2);
        else {
          lbl = "AI_CONFUSE_CHECK";
          continue dispatch;
        }
        break;

      case "EFFECT_FLATTER":
        if (MoveEffectInMoveset("EFFECT_PSYCH_UP", bankAtk)) INCREASE_STATUS_VIABILITY(2);
        else {
          lbl = "AI_CONFUSE_CHECK";
          continue dispatch;
        }
        break;

      case "EFFECT_FURY_CUTTER":
        if (IS_SINGLE() && IsClassSweeper(fightClass) && data.atkItemEffect === "HOLD_EFFECT_METRONOME") INCREASE_VIABILITY(3);
        break;

      case "EFFECT_ATTRACT":
        // Pointless if the foe faints from residual damage before it can be immobilised.
        if (IS_SINGLE() && WillFaintFromSecondaryDamage(bankDef) && !MoveWouldHitFirst(move, bankAtk, bankDef)) break;

        if (data.defStatus1 & C.STATUS1_ANY || IsConfused(bankDef) || IsTrapped(bankDef, true))
          INCREASE_STATUS_VIABILITY(2);
        else INCREASE_STATUS_VIABILITY(1);
        break;

      case "EFFECT_SAFEGUARD":
        if (IS_SINGLE()) {
          if (IsClassTeamSupport(fightClass) && (G.terrainType !== C.MISTY_TERRAIN || !CheckGrounding(bankAtk)))
            INCREASE_STATUS_VIABILITY(1);
        } else {
          if (IsClassDoublesTeamSupport(fightClass) && ViableMonCountFromBank(bankDef) > 1) INCREASE_VIABILITY(8);
        }
        break;

      case "EFFECT_BATON_PASS":
        switch (move) {
          case "MOVE_UTURN":
          case "MOVE_VOLTSWITCH":
          case "MOVE_FLIPTURN":
          case "MOVE_PARTINGSHOT":
            lbl = "PIVOT_CHECK";
            continue dispatch;

          case "MOVE_BATONPASS":
            if (IsClassBatonPass(fightClass)) INCREASE_VIABILITY(3);
            break;

          case "MOVE_SHEDTAIL": // Radical Red: +3 with someone to pass to (per rr-calc)
            if (RADICAL_RED() && HasMonToSwitchTo(bankAtk)) INCREASE_VIABILITY(3);
            break;
        }
        break;
      case "PIVOT_CHECK":
        if (IS_SINGLE()) {
          const shouldPivot = ShouldPivot(bankAtk, bankDef, move, fightClass);
          if (shouldPivot === C.PIVOT || shouldPivot === C.PIVOT_IMMEDIATELY)
            viability = IncreasePivotViability(viability, fightClass, bankAtk, bankDef, shouldPivot);
          else if (shouldPivot === C.DONT_PIVOT) {
            if (IsStrongestMove(move, bankAtk, bankDef)) RecalcStrongestMoveIgnoringMove(bankAtk, bankDef, move);
            DECREASE_VIABILITY(9); // still above any score-10 move
          } else if (G.wishFutureKnock.wishCounter[bankAtk] > 0 &&
            ShouldUseWishAromatherapy(bankAtk, bankDef, "MOVE_WISH", fightClass)) {
            INCREASE_VIABILITY(7);
          }
        } else {
          if (HasMonToSwitchTo(bankAtk)) {
            if (GetMonAbility(GetBankPartyData(bankAtk)) === "ABILITY_INTIMIDATE" && MoveSplitOnTeam(bankDef, C.SPLIT_PHYSICAL)) {
              if (IsClassDoublesUtility(fightClass)) INCREASE_VIABILITY(16);
              else if (IsClassDoublesAllOutAttacker(fightClass)) INCREASE_VIABILITY(18);
            }
            // Radical Red: Teleport under Trick Room +9 (per rr-calc).
            if (RADICAL_RED() && move === "MOVE_TELEPORT" && IsTrickRoomActive()) INCREASE_VIABILITY(9);
          }
        }
        // Radical Red: a Zero Form Palafin always wants to switch out with these effects, +18 (per rr-calc).
        if (RADICAL_RED() && data.atkSpecies === "SPECIES_PALAFIN" &&
          (moveEffect === "EFFECT_BATON_PASS" || moveEffect === "EFFECT_TELEPORT"))
          INCREASE_VIABILITY(18);
        break;

      case "EFFECT_PURSUIT":
        if (IsClassSweeper(fightClass)) {
          if (IsPredictedToSwitch(bankDef, bankAtk)) INCREASE_VIABILITY(3);
          else if (IsPredictedToUsePursuitableMove(bankDef, bankAtk) && !MoveWouldHitFirst(move, bankAtk, bankDef))
            INCREASE_VIABILITY(3); // catches a faster U-turn
        }
        break;

      case "EFFECT_RAPID_SPIN":
        if (G.sideStatuses[SIDE(bankAtk)] & C.SIDE_STATUS_SPIKES) {
          if ((IS_SINGLE() && ViableMonCountFromBank(bankAtk) >= 2) || (IS_DOUBLE() && ViableMonCountFromBank(bankAtk) >= 3)) {
            if (IS_DOUBLE()) viability = IncreaseHelpingHandViability(viability, fightClass);
            else INCREASE_STATUS_VIABILITY(3);
            break;
          }
        }

        // No hazards worth clearing.
        if (move === "MOVE_DEFOG") {
          if (G.sideStatuses[SIDE(bankDef)] &
            (C.SIDE_STATUS_REFLECT | C.SIDE_STATUS_LIGHTSCREEN | C.SIDE_STATUS_SAFEGUARD | C.SIDE_STATUS_MIST) ||
            G.newBS.AuroraVeilTimers[SIDE(bankDef)] !== 0) {
            if (IS_DOUBLE()) viability = IncreaseHelpingHandViability(viability, fightClass);
            else INCREASE_STATUS_VIABILITY(3);
          } else if (!(G.sideStatuses[SIDE(bankDef)] & C.SIDE_STATUS_SPIKES)) { // keep its own hazards
            if (IS_DOUBLE()) {
              // Don't clear the hazards the partner is about to set.
              if (gBattleMoves(data.partnerMove).effect === "EFFECT_SPIKES" &&
                !MoveWouldHitBeforeOtherMove(move, bankAtk, data.partnerMove, data.bankAtkPartner))
                break;
            }

            lbl = "AI_EVASION_MINUS"; // otherwise for the evasion drop
            continue dispatch;
          }
        } else {
          // Rapid Spin
          if (!(AI_SpecialTypeCalc(move, bankAtk, bankDef) & C.MOVE_RESULT_DOESNT_AFFECT_FOE)) {
            if (data.atkStatus3 & C.STATUS3_LEECHSEED || data.atkStatus2 & C.STATUS2_WRAPPED) INCREASE_STATUS_VIABILITY(3);
          }
        }
        break;

      case "EFFECT_RAIN_DANCE":
        if (IsClassDoublesSetupAttacker(fightClass) && IsTypeZCrystal(data.atkItem, gBattleMoves(move).type) &&
          !G.newBS.zMoveData.used[bankAtk] && !IsMegaZMoveBannedBattle() && atkAbility !== "ABILITY_CONTRARY")
          viability = IncreaseTailwindViability(viability, fightClass, bankAtk, bankDef);
        else if (IsClassDoublesSetupAttacker(fightClass) && atkAbility === "ABILITY_SWIFTSWIM")
          viability = IncreaseTailwindViability(viability, fightClass, bankAtk, bankDef);
        else if (!ItemEffectIgnoresSunAndRain(data.atkItemEffect) &&
          (atkAbility === "ABILITY_SWIFTSWIM" || atkAbility === "ABILITY_FORECAST" || atkAbility === "ABILITY_HYDRATION" ||
            atkAbility === "ABILITY_RAINDISH" || atkAbility === "ABILITY_DRYSKIN" ||
            MoveEffectInMoveset("EFFECT_THUNDER", bankAtk) || // incl. Hurricane
            MoveEffectInMoveset("EFFECT_MORNING_SUN", bankDef) || MoveInMoveset("MOVE_WEATHERBALL", bankAtk) ||
            MoveTypeInMoveset(bankAtk, "Water") || MoveTypeInMoveset(bankDef, "Fire") ||
            data.atkItemEffect === "HOLD_EFFECT_DAMP_ROCK")) {
          if (IsClassDoublesTeamSupport(fightClass)) INCREASE_VIABILITY(17);
          else INCREASE_STATUS_VIABILITY(2);
        }
        break;

      case "EFFECT_SUNNY_DAY":
        if (IsClassDoublesSetupAttacker(fightClass) && IsTypeZCrystal(data.atkItem, gBattleMoves(move).type) &&
          !G.newBS.zMoveData.used[bankAtk] && !IsMegaZMoveBannedBattle() && atkAbility !== "ABILITY_CONTRARY")
          viability = IncreaseTailwindViability(viability, fightClass, bankAtk, bankDef);
        else if (IsClassDoublesSetupAttacker(fightClass) && atkAbility === "ABILITY_CHLOROPHYLL")
          viability = IncreaseTailwindViability(viability, fightClass, bankAtk, bankDef);
        else if (!ItemEffectIgnoresSunAndRain(data.atkItemEffect) &&
          (atkAbility === "ABILITY_CHLOROPHYLL" || atkAbility === "ABILITY_FLOWERGIFT" ||
            atkAbility === "ABILITY_FORECAST" || atkAbility === "ABILITY_LEAFGUARD" ||
            atkAbility === "ABILITY_SOLARPOWER" || atkAbility === "ABILITY_HARVEST" ||
            MoveEffectInMoveset("EFFECT_SOLARBEAM", bankAtk) || MoveEffectInMoveset("EFFECT_MORNING_SUN", bankAtk) ||
            MoveEffectInMoveset("EFFECT_THUNDER", bankDef) || MoveInMoveset("MOVE_WEATHERBALL", bankAtk) ||
            MoveInMoveset("MOVE_GROWTH", bankAtk) || MoveTypeInMoveset(bankAtk, "Fire") ||
            MoveTypeInMoveset(bankDef, "Water") || data.atkItemEffect === "HOLD_EFFECT_HEAT_ROCK")) {
          if (IsClassDoublesTeamSupport(fightClass)) INCREASE_VIABILITY(17);
          else INCREASE_STATUS_VIABILITY(2);
        }
        break;

      case "EFFECT_ATTACK_UP_HIT":
        if (atkAbility !== "ABILITY_CONTRARY") {
          if (move === "MOVE_FELLSTINGER") {
            if (AI_STAT_CAN_RISE(bankAtk, C.STAT_STAGE_ATK) && MoveKnocksOutXHits(move, bankAtk, bankDef, 1)) {
              if (IS_SINGLE()) {
                if (MoveWouldHitFirst(move, bankAtk, bankDef)) INCREASE_VIABILITY(9);
                else INCREASE_VIABILITY(3);
              } else {
                viability = IncreaseDoublesDamageViabilityToScore(viability, fightClass, 6, bankAtk, bankDef);
              }
            }
            break;
          } else if (CalcSecondaryEffectChance(bankAtk, move, atkAbility) >= 75 && GoodIdeaToRaiseAttackAgainst(bankAtk, bankDef, 1)) {
            lbl = "AI_ATTACK_PLUS";
            continue dispatch;
          }
        }
        break;

      case "EFFECT_HIGHER_OFFENSES_DEFENSES_UP_HIT":
        if (atkAbility !== "ABILITY_CONTRARY" && CalcSecondaryEffectChance(bankAtk, move, atkAbility) >= 75) {
          lbl = AreDefensesHigherThanOffenses(bankAtk) ? "AI_COSMIC_POWER" : "AI_WORK_UP";
          continue dispatch;
        }
        break;

      case "EFFECT_BELLY_DRUM":
        if (atkAbility !== "ABILITY_CONTRARY" && RealPhysicalMoveInMoveset(bankAtk)) {
          if (BadIdeaToRaiseStatAgainst(bankAtk, bankDef, true)) break;

          if (IsTypeZCrystal(data.atkItem, gBattleMoves(move).type) && !IsMegaZMoveBannedBattle())
            INCREASE_STAT_VIABILITY(C.STAT_STAGE_ATK, C.STAT_STAGE_MAX, 5);
          else INCREASE_STAT_VIABILITY(C.STAT_STAGE_ATK, 8, 2);
        }
        break;

      case "EFFECT_PSYCH_UP":
        if (move !== "MOVE_SPECTRALTHIEF") {
          viability = IncreasePsychUpViability(viability, fightClass, bankAtk, bankDef);
        } else if (atkAbility !== "ABILITY_CONTRARY") {
          // Spectral Thief: worth it against a +2 in anything (stops set-ups).
          let hasHigherStat = false;

          for (i = C.STAT_STAGE_ATK; i < C.BATTLE_STATS_NO; ++i) {
            if (STAT_STAGE(bankDef, i) >= 6 + 2) {
              hasHigherStat = true;
              break;
            }
          }

          if (hasHigherStat) {
            if (IsClassDamager(fightClass)) INCREASE_STAT_VIABILITY(0xff, C.STAT_STAGE_MAX, 3); // like a top setup move
            else INCREASE_VIABILITY(3);
          }
        }
        break;

      case "EFFECT_SEMI_INVULNERABLE":
        if (IS_SINGLE() && IsClassSweeper(fightClass)) {
          if (MoveWouldHitFirst(move, bankAtk, bankDef)) {
            if (gBattleMoves(predictedMove).effect === "EFFECT_EXPLOSION" || gBattleMoves(predictedMove).effect === "EFFECT_PROTECT")
              INCREASE_VIABILITY(3);
          } else if (gBattleMoves(predictedMove).effect === "EFFECT_SEMI_INVULNERABLE" &&
            !(data.defStatus3 & C.STATUS3_SEMI_INVULNERABLE))
            INCREASE_VIABILITY(3);
        }
        break;

      case "EFFECT_FAKE_OUT":
        if (move === "MOVE_FAKEOUT" && ShouldUseFakeOut(bankAtk, bankDef, defAbility)) {
          viability = IncreaseFakeOutViability(viability, fightClass, bankAtk, bankDef, move);
        }
        break;

      case "EFFECT_HAIL":
        if (MoveInMovesetAndUsable("MOVE_AURORAVEIL", bankAtk)) {
          if (IsClassScreener(fightClass)) {
            INCREASE_VIABILITY(8);
            break;
          } else if (IsClassDoublesTeamSupport(fightClass)) {
            INCREASE_VIABILITY(17);
            break;
          }
        } else if (IsClassDoublesSetupAttacker(fightClass) && IsTypeZCrystal(data.atkItem, gBattleMoves(move).type) &&
          !G.newBS.zMoveData.used[bankAtk] && !IsMegaZMoveBannedBattle() && atkAbility !== "ABILITY_CONTRARY")
          viability = IncreaseTailwindViability(viability, fightClass, bankAtk, bankDef);
        else if (IsClassDoublesSetupAttacker(fightClass) && atkAbility === "ABILITY_SLUSHRUSH")
          viability = IncreaseTailwindViability(viability, fightClass, bankAtk, bankDef);
        else if (atkAbility === "ABILITY_SNOWCLOAK" || atkAbility === "ABILITY_ICEBODY" ||
          atkAbility === "ABILITY_FORECAST" || atkAbility === "ABILITY_SLUSHRUSH" || atkAbility === "ABILITY_MAGICGUARD" ||
          atkAbility === "ABILITY_OVERCOAT" || MoveInMoveset("MOVE_BLIZZARD", bankAtk) ||
          MoveInMoveset("MOVE_AURORAVEIL", bankAtk) || MoveInMoveset("MOVE_WEATHERBALL", bankAtk) ||
          MoveEffectInMoveset("EFFECT_MORNING_SUN", bankDef) || data.atkItemEffect === "HOLD_EFFECT_ICY_ROCK") {
          if (IsClassDoublesTeamSupport(fightClass)) INCREASE_VIABILITY(17);
          else INCREASE_STATUS_VIABILITY(2);
        }
        break;

      case "EFFECT_TORMENT":
        if (IsChoiceItemEffectOrAbility(data.defItemEffect, defAbility)) INCREASE_STATUS_VIABILITY(2);
        else INCREASE_STATUS_VIABILITY(0);
        break;

      case "EFFECT_WILL_O_WISP":
      case "AI_BURN_CHECKS":
        if (!BadIdeaToBurn(bankDef, bankAtk)) {
          if ((IsClassDoublesUtility(fightClass) || IsClassDoublesTeamSupport(fightClass)) && PhysicalMoveInMoveset(bankDef)) {
            if (IsClassDoublesUtility(fightClass)) INCREASE_VIABILITY(11);
            else INCREASE_VIABILITY(11);
          } else if (CalcMoveSplit(predictedMove, bankDef, bankAtk) === C.SPLIT_PHYSICAL &&
            MoveKnocksOutXHits(predictedMove, bankDef, bankAtk, 1))
            INCREASE_STATUS_VIABILITY(3); // burn the physical move that would KO
          else if (DoubleDamageWithStatusMoveInMovesetThatAffects(bankAtk, bankDef) ||
            (IS_DOUBLE() && DoubleDamageWithStatusMoveInMovesetThatAffects(data.bankAtkPartner, bankDef)) ||
            MoveInMoveset("MOVE_INFERNALPARADE", bankAtk) || PhysicalMoveInMoveset(bankDef))
            INCREASE_STATUS_VIABILITY(2);
          else INCREASE_STATUS_VIABILITY(1);
        }
        break;

      case "EFFECT_MEMENTO":
        if (move === "MOVE_MEMENTO" && !RADICAL_RED()) DECREASE_VIABILITY(5); // Radical Red: no change (per rr-calc)
        break;

      case "EFFECT_FOLLOW_ME":
        if (IS_DOUBLE() && move !== "MOVE_SPOTLIGHT" && !IsBankIncapacitated(bankDef) &&
          (move !== "MOVE_RAGEPOWDER" || IsAffectedByPowder(bankDef)) && BATTLER_ALIVE(data.bankAtkPartner)) {
          const predictedMoveOnPartner = IsValidMovePrediction(bankDef, data.bankAtkPartner);

          if (SPLIT(predictedMoveOnPartner) !== C.SPLIT_STATUS) {
            if (IsClassDoublesUtility(fightClass)) INCREASE_VIABILITY(16);
            else INCREASE_STATUS_VIABILITY(3);
          }
        }
        break;

      case "EFFECT_NATURE_POWER":
        return AIScript_Positives(bankAtk, bankDef, GetNaturePowerMove(), originalViability, data);

      case "EFFECT_TAUNT":
        // A sleeping foe: Taunt as late as possible before it wakes.
        if (data.defStatus1 & C.STATUS1_SLEEP && !MoveEffectInMoveset("EFFECT_SLEEP_TALK", bankDef) &&
          !WillFaintFromSecondaryDamage(bankAtk)) {
          if (data.atkSpeed <= data.defSpeed) {
            if (data.defStatus1 > 2) break;
          } else {
            if (data.defStatus1 > 1) break;
          }
        }

        if (RADICAL_RED()) {
          // Radical Red: +8 against any foe with a status move, and no Choice-item check (per rr-calc).
          if (StatusMoveInMoveset(bankDef)) INCREASE_VIABILITY(8);
        } else if (IsChoiceItemEffectOrAbility(data.defItemEffect, data.defAbility) &&
          G.battleStruct.choicedMove[bankDef] === "MOVE_NONE") {
          break; // not against an unlocked choice user (reads the unignored ability from data)
        }

        if (SPLIT(predictedMove) === C.SPLIT_STATUS || IsClassGoodToTaunt(GetBankFightingStyle(bankDef)))
          INCREASE_STATUS_VIABILITY(3);
        else if (IsClassDoublesUtility(fightClass) && HasProtectionMoveInMoveset(bankDef, C.CHECK_QUICK_GUARD | C.CHECK_WIDE_GUARD))
          INCREASE_VIABILITY(15);
        else if (IsClassDoublesTeamSupport(fightClass) && HasProtectionMoveInMoveset(bankDef, C.CHECK_QUICK_GUARD | C.CHECK_WIDE_GUARD))
          INCREASE_VIABILITY(13);
        else if (IsClassDoublesTrickRoomer(fightClass) && MoveInMoveset("MOVE_TRICKROOM", bankDef)) INCREASE_VIABILITY(13);
        else if (StatusMoveInMoveset(bankDef)) INCREASE_STATUS_VIABILITY(2);
        break;

      case "EFFECT_TRICK": // and Bestow
        switch (data.atkItemEffect) {
          case "HOLD_EFFECT_CHOICE_BAND":
            // Quirk: MoveSplitInMoveset gets its arguments swapped (the item quality as the bank, the target as the
            // split).
            if (data.atkItemQuality === C.QUALITY_CHOICE_SCARF || !MoveSplitInMoveset(data.atkItemQuality, bankDef))
              INCREASE_STATUS_VIABILITY(2);
            break;

          case "HOLD_EFFECT_TOXIC_ORB":
            if (!GoodIdeaToPoisonSelf(bankAtk) && !BadIdeaToPoison(bankDef, bankAtk)) INCREASE_STATUS_VIABILITY(2);
            break;

          case "HOLD_EFFECT_FLAME_ORB":
            if (!GoodIdeaToBurnSelf(bankAtk) && !BadIdeaToBurn(bankDef, bankAtk)) INCREASE_STATUS_VIABILITY(2);
            break;

          case "HOLD_EFFECT_BLACK_SLUDGE":
            if (!IsOfType(bankDef, "Poison")) INCREASE_STATUS_VIABILITY(3);
            break;

          case "HOLD_EFFECT_IRON_BALL":
            if (!MoveInMoveset("MOVE_FLING", bankDef) || CheckGrounding(bankDef) !== C.GROUNDED) INCREASE_STATUS_VIABILITY(2);
            break;

          case "HOLD_EFFECT_LAGGING_TAIL":
          case "HOLD_EFFECT_STICKY_BARB":
            INCREASE_STATUS_VIABILITY(3);
            break;

          case "HOLD_EFFECT_UTILITY_UMBRELLA":
            if (atkAbility !== "ABILITY_SOLARPOWER" && atkAbility !== "ABILITY_DRYSKIN") {
              switch (defAbility) {
                case "ABILITY_SWIFTSWIM":
                  if (G.battleWeather & C.WEATHER_RAIN_ANY) INCREASE_STATUS_VIABILITY(3); // slow it down
                  break;
                case "ABILITY_CHLOROPHYLL":
                case "ABILITY_FLOWERGIFT":
                  if (G.battleWeather & C.WEATHER_SUN_ANY) INCREASE_STATUS_VIABILITY(3);
                  break;
                case "ABILITY_STORMDRAIN": // ABILITY_EVAPORATE shares the id
                  if (BankHasEvaporate(bankDef)) INCREASE_STATUS_VIABILITY(2); // stop it absorbing the rain
                  break;
              }
            }
            break;

          case "HOLD_EFFECT_EJECT_BUTTON":
            // A Dynamaxed foe would be forced out next turn.
            if (!IsRaidBattle() && IsDynamaxed(bankDef) && G.newBS.dynamaxData.timer[bankDef] > 1 &&
              (DamagingMoveInMoveset(bankAtk) ||
                (IS_DOUBLE() && BATTLER_ALIVE(data.bankAtkPartner) && DamagingMoveInMoveset(data.bankAtkPartner))))
              INCREASE_STATUS_VIABILITY(2);
            break;

          case "HOLD_EFFECT_ASSAULT_VEST": // only reachable with Klutz
            if (IsClassStall(GetBankFightingStyle(bankDef)) && StatusMoveInMoveset(bankDef)) INCREASE_STATUS_VIABILITY(2);
            break;

          default:
            if (move !== "MOVE_BESTOW" && data.atkItem === "ITEM_NONE") {
              switch (data.defItemEffect) {
                case "HOLD_EFFECT_CHOICE_BAND":
                  break;

                case "HOLD_EFFECT_TOXIC_ORB":
                  if (GoodIdeaToPoisonSelf(bankAtk)) INCREASE_STATUS_VIABILITY(2);
                  break;

                case "HOLD_EFFECT_FLAME_ORB":
                  if (GoodIdeaToBurnSelf(bankAtk)) INCREASE_STATUS_VIABILITY(2);
                  break;

                case "HOLD_EFFECT_BLACK_SLUDGE":
                  if (IsOfType(bankAtk, "Poison")) INCREASE_STATUS_VIABILITY(3);
                  break;

                case "HOLD_EFFECT_IRON_BALL":
                  if (MoveInMoveset("MOVE_FLING", bankAtk)) INCREASE_STATUS_VIABILITY(2);
                  break;

                case "HOLD_EFFECT_LAGGING_TAIL":
                case "HOLD_EFFECT_STICKY_BARB":
                  break;

                default:
                  INCREASE_STATUS_VIABILITY(1);
              }
            }
        }
        break;

      case "EFFECT_ROLE_PLAY":
        break;

      case "EFFECT_WISH":
        if (ShouldUseWishAromatherapy(bankAtk, bankDef, move, fightClass)) INCREASE_VIABILITY(8);
        else {
          lbl = "AI_RECOVER";
          continue dispatch;
        }
        break;

      case "EFFECT_INGRAIN": // and Aqua Ring
        if (data.atkItemEffect === "HOLD_EFFECT_BIG_ROOT") INCREASE_STATUS_VIABILITY(2);
        else INCREASE_STATUS_VIABILITY(1);
        break;

      case "EFFECT_SUPERPOWER":
        if (atkAbility !== "ABILITY_CONTRARY") {
          if (data.atkItemEffect === "HOLD_EFFECT_EJECT_PACK") {
            lbl = "PIVOT_CHECK";
            continue dispatch;
          }
        } else {
          if ((move === "MOVE_HAMMERARM" || move === "MOVE_ICEHAMMER") &&
            GoodIdeaToRaiseSpeedAgainst(bankAtk, bankDef, 1, data.atkSpeed, data.defSpeed)) {
            lbl = "AI_SPEED_PLUS";
            continue dispatch;
          } else if (move === "MOVE_SUPERPOWER" && GoodIdeaToRaiseAttackAgainst(bankAtk, bankDef, 1)) {
            lbl = "AI_ATTACK_PLUS";
            continue dispatch;
          }
        }
        break;

      case "EFFECT_OVERHEAT":
        if (atkAbility === "ABILITY_CONTRARY" && GoodIdeaToRaiseSpAttackAgainst(bankAtk, bankDef, 2)) {
          lbl = "AI_SP_ATTACK_PLUS";
          continue dispatch;
        }
        break;

      case "EFFECT_MAGIC_COAT":
        if (SPLIT(predictedMove) === C.SPLIT_STATUS &&
          GetBaseMoveTarget(predictedMove, bankDef) & (C.MOVE_TARGET_SELECTED | C.MOVE_TARGET_OPPONENTS_FIELD | C.MOVE_TARGET_BOTH))
          INCREASE_STATUS_VIABILITY(3);
        break;

      case "EFFECT_RECYCLE":
        // A consumed item to get back, and empty hands.
        if (SAVED_CONSUMED_ITEMS(bankAtk) !== "ITEM_NONE" && data.atkItem === "ITEM_NONE") INCREASE_STATUS_VIABILITY(1);
        break;

      case "EFFECT_BRICK_BREAK":
        if (IsRaidBattle() && SIDE(bankAtk) === B_SIDE_PLAYER && GetNumRaidShieldsUp() >= 2 &&
          !MoveBlockedBySubstitute(move, bankAtk, bankDef) &&
          !(AI_SpecialTypeCalc(move, bankAtk, bankDef) & C.MOVE_RESULT_DOESNT_AFFECT_FOE)) {
          INCREASE_VIABILITY(18); // breaks two raid shields
        } else if (G.sideStatuses[SIDE(bankDef)] & (C.SIDE_STATUS_REFLECT | C.SIDE_STATUS_LIGHTSCREEN) ||
          G.newBS.AuroraVeilTimers[SIDE(bankDef)] > 0) {
          if (IsClassSweeper(fightClass)) INCREASE_VIABILITY(3);
          else INCREASE_STATUS_VIABILITY(2);
        }
        break;

      case "EFFECT_KNOCK_OFF":
        switch (data.defItemEffect) {
          case "HOLD_EFFECT_IRON_BALL":
          case "HOLD_EFFECT_LAGGING_TAIL":
          case "HOLD_EFFECT_STICKY_BARB":
            break;

          default:
            if (CanKnockOffItem(bankDef) && !MoveEffectInMoveset("EFFECT_POLTERGEIST", bankAtk)) {
              if (move === "MOVE_CORROSIVEGAS") {
                INCREASE_STATUS_VIABILITY(2);
              } else {
                if (!CanKnockOutWithoutMove(move, bankAtk, bankDef, true)) INCREASE_VIABILITY(3);
              }
            }
        }
        break;

      case "EFFECT_SKILL_SWAP":
        switch (move) {
          case "MOVE_WORRYSEED":
          case "MOVE_GASTROACID":
          case "MOVE_SIMPLEBEAM":
            if (gAbilityRatings(defAbility) >= 5) INCREASE_STATUS_VIABILITY(2);
            break;

          case "MOVE_ENTRAINMENT":
            if (gAbilityRatings(defAbility) >= 5 || gAbilityRatings(atkAbility) <= 0) {
              if (defAbility !== atkAbility && !IsAbilitySuppressed(bankDef)) INCREASE_STATUS_VIABILITY(2);
            }
            break;

          case "MOVE_SKILLSWAP":
            if (gAbilityRatings(defAbility) > gAbilityRatings(atkAbility)) INCREASE_STATUS_VIABILITY(1);
            break;
        }
        break;

      case "EFFECT_IMPRISON":
        if (MoveInMoveset(predictedMove, bankAtk)) INCREASE_STATUS_VIABILITY(3);
        else INCREASE_STATUS_VIABILITY(1);
        break;

      case "EFFECT_REFRESH":
      case "AI_REFRESH":
        if (move === "MOVE_PSYCHOSHIFT") {
          // Score the status it would pass on. (FROSTBITE is off in Unbound, so freeze isn't one of them; Radical Red
          // has FROSTBITE, so frostbite is.)
          if (data.atkStatus1 & C.STATUS1_PSN_ANY) lbl = "AI_POISON_CHECKS";
          else if (data.atkStatus1 & C.STATUS1_BURN) lbl = "AI_BURN_CHECKS";
          else if (data.atkStatus1 & C.STATUS1_PARALYSIS) lbl = "AI_PARALYZE_CHECKS";
          else if (RADICAL_RED() && data.atkStatus1 & C.STATUS1_FREEZE) lbl = "AI_FREEZE_CHECKS";
          else if (ATTACKER_ASLEEP()) lbl = "AI_SLEEP_CHECKS";
          else break;
          continue dispatch;
        } else {
          if (data.atkStatus1 & C.STATUS1_ANY) INCREASE_STATUS_VIABILITY(3);
        }
        break;

      case "EFFECT_GRUDGE":
        break;

      case "EFFECT_SNATCH":
        if (gBattleMoves(predictedMove).flags & C.FLAG_SNATCH_AFFECTED) INCREASE_STATUS_VIABILITY(3);
        break;

      case "EFFECT_SECRET_POWER": {
        if (CalcSecondaryEffectChance(bankAtk, move, atkAbility) < 60 || MoveBlockedBySubstitute(move, bankAtk, bankDef)) break;

        const secretPowerEffect = toU8(GetSecretPowerEffect() & ~(C.MOVE_EFFECT_AFFECTS_USER | C.MOVE_EFFECT_CERTAIN));
        switch (secretPowerEffect) {
          case C.MOVE_EFFECT_SLEEP: lbl = "AI_SLEEP_CHECKS"; continue dispatch;
          case C.MOVE_EFFECT_POISON: lbl = "AI_POISON_CHECKS"; continue dispatch;
          case C.MOVE_EFFECT_BURN: lbl = "AI_BURN_CHECKS"; continue dispatch;
          case C.MOVE_EFFECT_FREEZE: lbl = "AI_FREEZE_CHECKS"; continue dispatch;
          case C.MOVE_EFFECT_PARALYSIS: lbl = "AI_PARALYZE_CHECKS"; continue dispatch;
          case C.MOVE_EFFECT_CONFUSION: lbl = "AI_CONFUSE_CHECK"; continue dispatch;
          case C.MOVE_EFFECT_FLINCH: lbl = "AI_FLINCH_CHECKS"; continue dispatch;
          case C.MOVE_EFFECT_ATK_MINUS_1: lbl = "AI_ATTACK_MINUS"; continue dispatch;
          case C.MOVE_EFFECT_DEF_MINUS_1: lbl = "AI_DEFENSE_MINUS"; continue dispatch;
          case C.MOVE_EFFECT_SPD_MINUS_1: lbl = "AI_SPEED_MINUS"; continue dispatch;
          case C.MOVE_EFFECT_SP_ATK_MINUS_1: lbl = "AI_SPECIAL_ATTACK_MINUS"; continue dispatch;
          case C.MOVE_EFFECT_SP_DEF_MINUS_1: lbl = "AI_SPECIAL_DEFENSE_MINUS"; continue dispatch;
          case C.MOVE_EFFECT_ACC_MINUS_1: lbl = "AI_ACCURACY_MINUS"; continue dispatch;
          case C.MOVE_EFFECT_EVS_MINUS_1: lbl = "AI_EVASION_MINUS"; continue dispatch;
          case C.MOVE_EFFECT_ALL_STATS_UP: lbl = "AI_OMNIBOOST"; continue dispatch;
        }
        break;
      }
      case "AI_OMNIBOOST": {
        if (atkAbility === "ABILITY_CONTRARY") break;

        // Score it as a boost to Attack, else Sp. Attack, else Speed. The 7 limit means nothing with stat 0xFE,
        // hence the explicit stage checks.
        const oldViability = toU8(viability);
        if (RealPhysicalMoveInMoveset(bankAtk) && STAT_STAGE(bankAtk, C.STAT_STAGE_ATK) < 7 &&
          GoodIdeaToRaiseAttackAgainst(bankAtk, bankDef, 1)) {
          INCREASE_STAT_VIABILITY(0xfe, 7, 3);
          if (viability !== oldViability) break;
        }

        if (SpecialMoveInMoveset(bankAtk) && STAT_STAGE(bankAtk, C.STAT_STAGE_SPATK) < 7 &&
          GoodIdeaToRaiseSpAttackAgainst(bankAtk, bankDef, 1)) {
          INCREASE_STAT_VIABILITY(0xfe, 7, 3);
          if (viability !== oldViability) break;
        }

        if (STAT_STAGE(bankAtk, C.STAT_STAGE_SPEED) < 7 &&
          GoodIdeaToRaiseSpeedAgainst(bankAtk, bankDef, 1, data.atkSpeed, data.defSpeed))
          INCREASE_STAT_VIABILITY(0xfe, 7, 3);
        break;
      }

      case "EFFECT_SPRINGTIDE_STORM":
        lbl = IsSpringtideStormSpDefDown(bankAtk) ? "AI_SP_DEF_DOWN_HIT" : "AI_OMNIBOOST";
        continue dispatch;

      case "EFFECT_MUD_SPORT":
        if (DamagingMoveTypeInMoveset(bankDef, "Electric") && !DamagingMoveTypeInMoveset(bankAtk, "Electric"))
          INCREASE_STATUS_VIABILITY(1);
        break;

      case "EFFECT_WATER_SPORT":
        if (DamagingMoveTypeInMoveset(bankDef, "Fire") && !DamagingMoveTypeInMoveset(bankAtk, "Fire"))
          INCREASE_STATUS_VIABILITY(1);
        break;

      case "EFFECT_STAT_SWAP_SPLIT":
        switch (move) {
          case "MOVE_GUARDSWAP": // strict comparisons, so two AIs can't swap back and forth forever
            if (STAT_STAGE(bankDef, C.STAT_STAGE_DEF) > STAT_STAGE(bankAtk, C.STAT_STAGE_DEF) &&
              STAT_STAGE(bankDef, C.STAT_STAGE_SPDEF) >= STAT_STAGE(bankAtk, C.STAT_STAGE_SPDEF))
              INCREASE_STATUS_VIABILITY(1);
            else if (STAT_STAGE(bankDef, C.STAT_STAGE_SPDEF) > STAT_STAGE(bankAtk, C.STAT_STAGE_SPDEF) &&
              STAT_STAGE(bankDef, C.STAT_STAGE_DEF) >= STAT_STAGE(bankAtk, C.STAT_STAGE_DEF))
              INCREASE_STATUS_VIABILITY(1);
            break;

          case "MOVE_POWERSWAP":
            if (STAT_STAGE(bankDef, C.STAT_STAGE_ATK) > STAT_STAGE(bankAtk, C.STAT_STAGE_ATK) &&
              STAT_STAGE(bankDef, C.STAT_STAGE_SPATK) >= STAT_STAGE(bankAtk, C.STAT_STAGE_SPATK))
              INCREASE_STATUS_VIABILITY(1);
            else if (STAT_STAGE(bankDef, C.STAT_STAGE_SPATK) > STAT_STAGE(bankAtk, C.STAT_STAGE_SPATK) &&
              STAT_STAGE(bankDef, C.STAT_STAGE_ATK) >= STAT_STAGE(bankAtk, C.STAT_STAGE_ATK))
              INCREASE_STATUS_VIABILITY(1);
            break;

          case "MOVE_POWERTRICK":
            if (!(data.atkStatus3 & C.STATUS3_POWER_TRICK)) {
              if (data.atkDefense > data.atkAttack && RealPhysicalMoveInMoveset(bankAtk)) INCREASE_STATUS_VIABILITY(2);
              break;
            }
            break;

          case "MOVE_POWERSHIFT":
            if (IsClassDamager(fightClass) &&
              ((data.atkDefense > data.atkAttack && RealPhysicalMoveInMoveset(bankAtk)) ||
                (data.atkSpDef > data.atkSpAtk && SpecialMoveInMoveset(bankAtk))))
              INCREASE_STATUS_VIABILITY(2);
            break;

          case "MOVE_HEARTSWAP":
            if (RADICAL_RED()) { // CFRU's older rule (per rr-calc)
              if (RRGoodIdeaToHeartSwap(bankAtk, bankDef)) INCREASE_STATUS_VIABILITY(1);
            } else if (GoodIdeaToSwapStatStages(bankAtk, bankDef)) INCREASE_STATUS_VIABILITY(2);
            break;

          case "MOVE_SPEEDSWAP":
            if (data.defSpeed > data.atkSpeed) INCREASE_STATUS_VIABILITY(3);
            break;

          case "MOVE_GUARDSPLIT": {
            const newDefense = toU16(idiv(data.atkDefense + data.defDefense, 2));
            const newSpDef = toU16(idiv(data.atkSpDef + data.defSpDef, 2));

            if ((newDefense > data.atkDefense && newSpDef >= data.atkSpDef) ||
              (newSpDef > data.atkSpDef && newDefense >= data.atkDefense))
              INCREASE_STATUS_VIABILITY(1);
            break;
          }

          case "MOVE_POWERSPLIT": {
            const newAttack = toU16(idiv(data.atkAttack + data.defAttack, 2));
            const newSpAtk = toU16(idiv(data.atkSpAtk + data.defSpAtk, 2));

            if ((newAttack > data.atkAttack && newSpAtk >= data.atkSpAtk) ||
              (newSpAtk > data.atkSpAtk && newAttack >= data.atkAttack))
              INCREASE_STATUS_VIABILITY(1);
            break;
          }
        }
        break;

      case "EFFECT_EAT_BERRY":
        switch (move) {
          case "MOVE_BUGBITE":
          case "MOVE_PLUCK":
            if (data.defStatus2 & C.STATUS2_SUBSTITUTE || defAbility === "ABILITY_STICKYHOLD") break;
            else if (IsBerry(data.defItem)) INCREASE_VIABILITY(3);
            break;

          case "MOVE_INCINERATE":
            if (data.defStatus2 & C.STATUS2_SUBSTITUTE || defAbility === "ABILITY_STICKYHOLD") break;
            else if (IsBerry(data.defItem) || IsGem(data.defItem)) INCREASE_VIABILITY(3);
            break;
        }
        break;

      case "EFFECT_SMACK_DOWN":
        // Radical Red: only on half the rolls (per rr-calc).
        if (CheckGrounding(bankDef) !== C.GROUNDED && (!RADICAL_RED() || G.rng.below(2, 1))) INCREASE_VIABILITY(3);
        break;

      case "EFFECT_REMOVE_TARGET_STAT_CHANGES":
        if (!MoveBlockedBySubstitute(move, bankAtk, bankDef) && ShouldPhaze(bankAtk, bankDef, move, fightClass)) {
          if (IsClassDoublesPhazer(fightClass)) INCREASE_VIABILITY(16);
          else if (IsClassPhazer(fightClass)) INCREASE_VIABILITY(8);
          else if (IsClassDoublesSetupAttacker(fightClass)) INCREASE_VIABILITY(12);
          else INCREASE_STATUS_VIABILITY(2);
        }
        break;

      case "EFFECT_RELIC_SONG":
        // Change Meloetta's form when the other form would hit harder.
        if (data.atkSpecies === "SPECIES_MELOETTA" && data.defDefense < data.defSpDef) INCREASE_VIABILITY(3);
        else if (data.atkSpecies === "SPECIES_MELOETTA_PIROUETTE" && data.defSpDef < data.defDefense) INCREASE_VIABILITY(3);
        break;

      case "EFFECT_SET_TERRAIN":
        if (data.atkStatus3 & C.STATUS3_YAWN && CheckGrounding(bankAtk)) {
          switch (move) {
            case "MOVE_ELECTRICTERRAIN":
            case "MOVE_MISTYTERRAIN":
            case "MOVE_MAX_LIGHTNING_P":
            case "MOVE_MAX_LIGHTNING_S":
            case "MOVE_MAX_STARFALL_P":
            case "MOVE_MAX_STARFALL_S":
              // Stops its own Yawn: very important.
              viability = IncreaseFakeOutViability(viability, fightClass, bankAtk, bankDef, move);
              break;
          }
        }

        if (IS_DOUBLE()) {
          if (IsClassDoublesSetupAttacker(fightClass)) INCREASE_VIABILITY(17);
          else if (IsClassDoublesTeamSupport(fightClass) && BATTLER_ALIVE(data.bankAtkPartner) &&
            MoveInMovesetAndUsable("MOVE_EXPANDINGFORCE", data.bankAtkPartner))
            INCREASE_VIABILITY(15);
          else if (IsClassDoublesUtility(fightClass) && BATTLER_ALIVE(data.bankAtkPartner) &&
            MoveInMovesetAndUsable("MOVE_EXPANDINGFORCE", data.bankAtkPartner))
            INCREASE_VIABILITY(15);
          else INCREASE_STATUS_VIABILITY(2);
        } else INCREASE_STATUS_VIABILITY(2);
        break;

      case "EFFECT_PLEDGE":
        if (IS_DOUBLE()) {
          if (MoveEffectInMoveset("EFFECT_PLEDGE", data.bankAtkPartner)) INCREASE_VIABILITY(RADICAL_RED() ? 20 : 3); // RR +20
        }
        break;

      case "EFFECT_FIELD_EFFECTS":
        switch (move) {
          case "MOVE_TRICKROOM":
            if (!IsTrickRoomActive() && GetPokemonOnSideSpeedAverage(bankAtk) < GetPokemonOnSideSpeedAverage(bankDef)) {
              if (IsClassDoublesTrickRoomer(fightClass)) INCREASE_VIABILITY(19);
              else INCREASE_STATUS_VIABILITY(3);
            }
            break;

          case "MOVE_MAGICROOM":
            INCREASE_STATUS_VIABILITY(1);
            break;

          case "MOVE_WONDERROOM":
            if ((RealPhysicalMoveInMoveset(bankDef) && data.atkDefense < data.atkSpDef) ||
              (SpecialMoveInMoveset(bankDef) && data.atkSpDef < data.atkDefense))
              INCREASE_STATUS_VIABILITY(2);
            break;

          case "MOVE_GRAVITY":
          case "MOVE_G_MAX_GRAVITAS_P":
          case "MOVE_G_MAX_GRAVITAS_S":
            if (!IsGravityActive()) {
              if (SleepMoveInMovesetWithLowAccuracy(bankAtk, bankDef)) // e.g. for Hypnosis
                viability = IncreaseSleepViability(viability, fightClass, bankAtk, bankDef, move);
              else if (atkAbility !== "ABILITY_LEVITATE" && !IsFloatingWithMagnetism(bankAtk)) {
                if (MoveInMovesetWithAccuracyLessThan(bankAtk, bankDef, 90, false)) INCREASE_STATUS_VIABILITY(2);
                else INCREASE_STATUS_VIABILITY(1);
              }
            } else if (!RADICAL_RED()) { // Radical Red: nothing once Gravity is up (per rr-calc)
              if (atkAbility === "ABILITY_LEVITATE" || IsFloatingWithMagnetism(bankAtk)) INCREASE_STATUS_VIABILITY(2); // undo it
            }
            break;

          case "MOVE_IONDELUGE":
            if ((atkAbility === "ABILITY_VOLTABSORB" || atkAbility === "ABILITY_MOTORDRIVE" ||
              atkAbility === "ABILITY_LIGHTNINGROD") && GetMoveTypeSpecial(bankDef, predictedMove) === "Normal")
              INCREASE_STATUS_VIABILITY(2);
            break;

          case "MOVE_COURTCHANGE":
            // Only swap if nothing bad comes back.
            if (SIDE(bankAtk) !== SIDE(bankDef) && ShouldCourtChange(bankAtk, bankDef) && !ShouldCourtChange(bankDef, bankAtk))
              INCREASE_STATUS_VIABILITY(2);
            break;
        }
        break;

      case "EFFECT_FLING":
        if (!MoveBlockedBySubstitute(move, bankAtk, bankDef)) {
          const effect = toU8(gFlingTable(data.atkItem).effect);

          switch (effect) {
            case C.MOVE_EFFECT_BURN: lbl = "AI_BURN_CHECKS"; continue dispatch;
            case C.MOVE_EFFECT_FLINCH: lbl = "AI_FLINCH_CHECKS"; continue dispatch;
            case C.MOVE_EFFECT_PARALYSIS: lbl = "AI_PARALYZE_CHECKS"; continue dispatch;
            case C.MOVE_EFFECT_POISON:
            case C.MOVE_EFFECT_TOXIC: lbl = "AI_POISON_CHECKS"; continue dispatch;
            case C.MOVE_EFFECT_FREEZE: lbl = "AI_FREEZE_CHECKS"; continue dispatch;
          }
        }
        break;
      case "AI_FREEZE_CHECKS":
        if (!RADICAL_RED()) {
          viability = IncreaseFreezeViability(viability, fightClass, bankAtk, bankDef); // FROSTBITE is off in Unbound
          break;
        }
        // Radical Red is built with FROSTBITE: scored like a burn, against special attackers.
        if (!BadIdeaToFreeze(bankDef, bankAtk)) {
          if ((IsClassDoublesUtility(fightClass) || IsClassDoublesTeamSupport(fightClass)) && SpecialMoveInMoveset(bankDef))
            INCREASE_VIABILITY(11);
          else if (CalcMoveSplit(predictedMove, bankDef, bankAtk) === C.SPLIT_SPECIAL &&
            MoveKnocksOutXHits(predictedMove, bankDef, bankAtk, 1))
            INCREASE_STATUS_VIABILITY(3);
          else if (DoubleDamageWithStatusMoveInMovesetThatAffects(bankAtk, bankDef) ||
            (IS_DOUBLE() && DoubleDamageWithStatusMoveInMovesetThatAffects(data.bankAtkPartner, bankDef)) ||
            MoveInMoveset("MOVE_BITTERMALICE", bankAtk) || SpecialMoveInMoveset(bankDef))
            INCREASE_STATUS_VIABILITY(2);
          else INCREASE_STATUS_VIABILITY(1);
        }
        break;

      case "EFFECT_FEINT":
        if (gBattleMoves(predictedMove).effect === "EFFECT_PROTECT") INCREASE_VIABILITY(3);
        break;

      case "EFFECT_ATTACK_BLOCKERS":
        switch (move) {
          case "MOVE_EMBARGO":
            if (data.defItemEffect !== "HOLD_EFFECT_NONE") INCREASE_STATUS_VIABILITY(1);
            break;

          case "MOVE_POWDER":
            if (SPLIT(predictedMove) !== C.SPLIT_STATUS && GetMoveTypeSpecial(bankDef, predictedMove) === "Fire")
              INCREASE_STATUS_VIABILITY(3);
            break;

          case "MOVE_TELEKINESIS":
            if (MoveInMovesetWithAccuracyLessThan(bankAtk, bankDef, 90, false)) INCREASE_STATUS_VIABILITY(1);
            break;

          case "MOVE_THROATCHOP":
            if (MoveWouldHitFirst(move, bankAtk, bankDef) && CheckSoundMove(predictedMove)) INCREASE_STATUS_VIABILITY(3);
            else if (IS_DOUBLE()) viability = IncreaseDoublesDamageViabilityToScore(viability, fightClass, 5, bankAtk, bankDef);
            else if (IsClassSweeper(fightClass) && SoundMoveInMoveset(bankDef)) INCREASE_VIABILITY(3);
            break;

          default: // Heal Block
            if (MoveWouldHitFirst(move, bankAtk, bankDef) && IsMovePredictionHealingMove(bankDef, bankAtk))
              INCREASE_STATUS_VIABILITY(3); // stops the heal
            else if (HealingMoveInMoveset(bankDef) || data.defItemEffect === "HOLD_EFFECT_LEFTOVERS" ||
              (data.defItemEffect === "HOLD_EFFECT_BLACK_SLUDGE" && IsOfType(bankDef, "Poison")))
              INCREASE_STATUS_VIABILITY(2);
        }
        break;

      case "EFFECT_TYPE_CHANGES":
        switch (move) {
          case "MOVE_SOAK":
            if (IsClassSweeper(fightClass) && (DamagingMoveTypeInMoveset(bankAtk, "Electric") || DamagingMoveTypeInMoveset(bankAtk, "Grass")))
              INCREASE_STATUS_VIABILITY(2);
            break;

          case "MOVE_TRICKORTREAT":
          case "MOVE_FORESTSCURSE":
            if (defAbility === "ABILITY_WONDERGUARD") INCREASE_STATUS_VIABILITY(2);
            break;
        }
        break;

      case "EFFECT_TOPSY_TURVY_ELECTRIFY":
        if (move === "MOVE_ELECTRIFY") {
          if (GetMoveTypeSpecial(bankDef, predictedMove) === "Normal" &&
            (atkAbility === "ABILITY_VOLTABSORB" || atkAbility === "ABILITY_MOTORDRIVE" || atkAbility === "ABILITY_LIGHTNINGROD")) {
            INCREASE_STATUS_VIABILITY(3);
          }
        } else {
          // Topsy-Turvy
          const targetPositiveStages = toU8(CountBanksPositiveStatStages(bankDef));
          const targetNegativeStages = toU8(CountBanksNegativeStatStages(bankDef));

          if (targetPositiveStages > targetNegativeStages) INCREASE_STATUS_VIABILITY(1);
        }
        break;

      case "EFFECT_FAIRY_LOCK_HAPPY_HOUR":
        switch (move) {
          case "MOVE_FAIRYLOCK":
            if (!IsTrapped(bankDef, true)) {
              if (ShouldTrap(bankAtk, bankDef, move, fightClass)) INCREASE_VIABILITY(7);
            }
            break;

          case "MOVE_CELEBRATE":
          case "MOVE_HOLDHANDS":
          case "MOVE_HAPPYHOUR":
            if (!G.newBS.zMoveData.used[bankAtk] && IsTypeZCrystal(data.atkItem, gBattleMoves(move).type) &&
              !IsMegaZMoveBannedBattle() && !IsMovePredictionPhazingMove(bankDef, bankAtk))
              INCREASE_VIABILITY(9); // the Z-Move's boost
            break;
        }
        break;

      case "EFFECT_INSTRUCT_AFTER_YOU_QUASH":
        if (IS_DOUBLE()) {
          if (move === "MOVE_QUASH") {
            if (!MoveWouldHitFirst(data.partnerMove, data.bankAtkPartner, bankDef)) {
              if (IsClassDoublesTeamSupport(fightClass)) INCREASE_VIABILITY(7);
              else INCREASE_STATUS_VIABILITY(1);
            }
          }
        }
        break;

      case "EFFECT_TEAM_EFFECTS":
        switch (move) {
          case "MOVE_TAILWIND":
            viability = IncreaseTailwindViability(viability, fightClass, bankAtk, bankDef);
            break;

          case "MOVE_LUCKYCHANT":
            if (IS_SINGLE()) INCREASE_STATUS_VIABILITY(1);
            else {
              if (IsClassDoublesTeamSupport(fightClass) && ViableMonCountFromBank(bankDef) > 1) INCREASE_VIABILITY(8);
            }
            break;

          case "MOVE_MAGNETRISE":
            if (CheckGrounding(bankAtk) === C.GROUNDED && DamagingMoveTypeInMoveset(bankDef, "Ground") &&
              !(AI_SpecialTypeCalc("MOVE_EARTHQUAKE", bankDef, bankAtk) &
                (C.MOVE_RESULT_DOESNT_AFFECT_FOE | C.MOVE_RESULT_NOT_VERY_EFFECTIVE))) {
              if (MoveWouldHitFirst(move, bankAtk, bankDef) && GetMoveTypeSpecial(bankDef, predictedMove) === "Ground") {
                INCREASE_STATUS_VIABILITY(3); // the foe's move fails
                break;
              } else {
                if (GetMoveTypeSpecial(bankDef, predictedMove) === "Ground") INCREASE_STATUS_VIABILITY(2);
                else INCREASE_STATUS_VIABILITY(1);
                break;
              }
            }
            break;
        }
        break;

      case "EFFECT_CAMOUFLAGE":
        if (MoveWouldHitFirst(move, bankAtk, bankDef) && moveSplit !== C.SPLIT_STATUS &&
          !(AI_SpecialTypeCalc(predictedMove, bankDef, bankAtk) & C.MOVE_RESULT_DOESNT_AFFECT_FOE))
          INCREASE_STATUS_VIABILITY(1);
        break;

      case "EFFECT_FLAMEBURST":
        if (IS_DOUBLE()) {
          if (BATTLER_ALIVE(data.bankDefPartner) && GetHealthPercentage(data.bankDefPartner) < 12 &&
            ABILITY(data.bankDefPartner) !== "ABILITY_MAGICGUARD" && !IsOfType(data.bankDefPartner, "Fire"))
            viability = IncreaseDoublesDamageViabilityToScore(viability, fightClass, 10, bankAtk, bankDef);
        }
        break;

      case "EFFECT_LAST_RESORT":
        // Radical Red gives Sky Drop this effect; scored as Sky Drop (per rr-calc).
        if (RADICAL_RED() && move === "MOVE_SKYDROP") {
          lbl = "EFFECT_SKY_DROP";
          continue dispatch;
        }
        break;

      case "EFFECT_SKY_DROP":
        if (IS_SINGLE()) {
          if (IsClassSweeper(fightClass) && IsTakingSecondaryDamage(bankDef, false)) INCREASE_VIABILITY(3);
        } else {
          if (IsTakingSecondaryDamage(bankDef, false))
            viability = IncreaseDoublesDamageViabilityToScore(viability, fightClass, 5, bankAtk, bankDef);
        }
        break;
    }
    break;
  }

  if (moveSplit !== C.SPLIT_STATUS)
    viability = DamageMoveViabilityIncrease(bankAtk, bankDef, move, viability, fightClass, predictedMove, atkAbility, defAbility, data);

  // A frozen attacker likes moves that thaw it. (FROSTBITE is off in Unbound. Radical Red has FROSTBITE, which would
  // compile this out, but per rr-calc its AI keeps the bonus, with its own move table.)
  if (data.atkStatus1 & C.STATUS1_FREEZE && MoveThawsAttacker(move)) {
    if (G.battleTypeFlags & C.BATTLE_TYPE_DOUBLE) INCREASE_VIABILITY(20); // the real doubles flag here
    else INCREASE_VIABILITY(10);
  }

  return toU8(Math.min(viability, 255));
}

/** The bonus every damaging move can get: going for a KO, the desperate fast move, the strongest move. */
function DamageMoveViabilityIncrease(
  bankAtk: number, bankDef: number, move: string, viability: number, fightClass: number, predictedMove: string,
  atkAbility: string, defAbility: string, data: AIScript,
): number {
  const INCREASE_VIABILITY = (x: number) => {
    viability = IncreaseViability(viability, x);
  };
  const PRIORITY_MOVE_BUT_NORMALLY_SLOWER = () =>
    PriorityCalc(bankAtk, C.ACTION_USE_MOVE, move) > 0 && data.atkSpeed < data.defSpeed;

  if (IS_SINGLE_BATTLE(data)) {
    let strongestMoveCheck = false;

    if (!IsPredictedToSwitch(bankDef, bankAtk) && // no rushing a KO on a foe that's leaving
      MoveKnocksOutPossiblyGoesFirstWithBestAccuracy(move, bankAtk, bankDef, true) &&
      (AccuracyCalc(move, bankAtk, bankDef) >= 70 || // a shaky KO: maybe raise accuracy first,
        !MoveThatCanHelpAttacksHitInMoveset(bankAtk) || // if it can,
        CanKnockOut(bankDef, bankAtk))) { // and it isn't going to die anyway
      // Not into a Sucker Punch KO, unless a damager or it moves first anyway.
      if (gBattleMoves(predictedMove).effect !== "EFFECT_SUCKER_PUNCH" || IsClassDamager(fightClass) ||
        (PriorityCalc(bankAtk, C.ACTION_USE_MOVE, move) > 0 && data.atkSpeed > data.defSpeed)) {
        // Not into Destiny Bond, unless the foe can KO it anyway.
        if (!(data.defStatus2 & C.STATUS2_DESTINY_BOND) || CanKnockOut(bankDef, bankAtk)) INCREASE_VIABILITY(9);
      }
    } else if (!IsPredictedToSwitch(bankDef, bankAtk) && !MoveEffectInMoveset("EFFECT_PROTECT", bankAtk) &&
      !MoveWouldHitFirst(move, bankAtk, bankDef) &&
      MoveKnocksOutPossiblyGoesFirstWithBestAccuracy(move, bankAtk, bankDef, false) &&
      ((!WillFaintFromSecondaryDamage(bankDef) && !WillFaintFromContactDamage(bankDef, bankAtk, predictedMove)) ||
        IsMovePredictionHealingMove(bankDef, bankAtk) || IsMoxieAbility(atkAbility))) {
      viability = IncreaseViabilityForSlowKOMove(viability, fightClass, bankAtk, bankDef); // the most accurate KO
    } else if (!(G.battleTypeFlags & C.BATTLE_TYPE_BENJAMIN_BUTTERFREE) &&
      // A "desperate" fast move, not twice in a row unless the per-slot roll allows it (more likely after an attack).
      (!G.newBS.ai.usingDesperateMove[bankAtk] ||
        G.ai.simulatedRNG[3] <
          (G.lastPrintedMoves[bankDef] !== "MOVE_NONE" && SPLIT(G.lastPrintedMoves[bankDef]) === C.SPLIT_STATUS ? 25 : 75)) &&
      !MoveEffectInMoveset("EFFECT_PROTECT", bankAtk) &&
      !((IsTakingSecondaryDamage(bankDef, false) || HighChanceOfBeingImmobilized(bankDef)) &&
        CanHealFirstToPreventKnockOut(bankAtk, bankDef)) && // could stall it out instead
      MoveKnocksOutXHits(predictedMove, bankDef, bankAtk, 1) && // the foe can KO it
      StrongestMoveGoesFirst(move, bankAtk, bankDef) &&
      (!IsClassEntryHazards(fightClass) || G.ai.simulatedRNG[3] & 1 || NoUsableHazardsInMoveset(bankAtk, bankDef, data)) &&
      (!IsClassPhazer(fightClass) || PRIORITY_MOVE_BUT_NORMALLY_SLOWER()) &&
      (!IsClassStall(fightClass) || PRIORITY_MOVE_BUT_NORMALLY_SLOWER()) &&
      !(G.newBS.ai.goodToPivot & gBitTable(bankAtk)) &&
      (!MoveInMovesetAndUsable("MOVE_FAKEOUT", bankAtk) || !ShouldUseFakeOut(bankAtk, bankDef, defAbility))) {
      if (gBattleMoves(predictedMove).effect !== "EFFECT_SUCKER_PUNCH" || IsClassDamager(fightClass) ||
        (PriorityCalc(bankAtk, C.ACTION_USE_MOVE, move) > 0 && data.atkSpeed > data.defSpeed)) {
        INCREASE_VIABILITY(9);
      } else if (IsStrongestMove(move, bankAtk, bankDef)) strongestMoveCheck = true;
    } else if (IsStrongestMove(move, bankAtk, bankDef)) strongestMoveCheck = true;

    if (strongestMoveCheck) {
      // Slower and the foe dies to residual damage anyway: let it, and do something else.
      const wouldHitFirst = MoveWouldHitFirst(move, bankAtk, bankDef);

      if (wouldHitFirst || !WillFaintFromSecondaryDamage(bankDef) || IsMovePredictionHealingMove(bankDef, bankAtk) ||
        IsMoxieAbility(atkAbility)) {
        if (!(data.defStatus2 & C.STATUS2_DESTINY_BOND) || CanKnockOut(bankDef, bankAtk) || !wouldHitFirst) {
          // An untouched score and a slower KO the foe won't heal out of: rank it with the class's main job.
          if (viability === 100 && MoveKnocksOutXHits(move, bankAtk, bankDef, 1) &&
            !IsMovePredictionHPDrainingMove(bankDef, bankAtk) && !IsMovePredictionHealingMove(bankDef, bankAtk)) {
            if (IsClassCleric(fightClass)) INCREASE_VIABILITY(5);
            else if (IsClassSupportScreener(fightClass)) INCREASE_VIABILITY(6);
            else if (IsClassBatonPass(fightClass)) INCREASE_VIABILITY(6);
            else if (IsClassPhazer(fightClass)) INCREASE_VIABILITY(8);
            else if (IsClassStall(fightClass)) INCREASE_VIABILITY(8);
            else if (IsClassEntryHazards(fightClass)) INCREASE_VIABILITY(4);
            else INCREASE_VIABILITY(2);
          } else INCREASE_VIABILITY(2);
        }
      }
    }
  } else {
    viability = IncreaseDoublesDamageViability(viability, fightClass, bankAtk, bankDef, move);
  }

  return viability;
}

/** AIScript_SemiSmart: for trainers without AI_SCRIPT_CHECK_GOOD_MOVE. Most effects get the full Positives pass;
 * the rest only the damaging-move bonus. */
export function AIScript_SemiSmart(
  bankAtk: number, bankDef: number, originalMove: string, originalViability: number, data: AIScript,
): number {
  if (!(G.ai.aiFlags & C.AI_SCRIPT_CHECK_GOOD_MOVE)) {
    const move = TryReplaceMoveWithZMove(bankAtk, bankDef, originalMove);
    let viability = originalViability;

    if (IS_DOUBLE_BATTLE(data) && bankDef === data.bankAtkPartner)
      return AIScript_Partner(bankAtk, data.bankAtkPartner, originalMove, originalViability, data);

    if (SEMI_SMART_EFFECTS.has(gBattleMoves(move).effect))
      return AIScript_Positives(bankAtk, bankDef, originalMove, originalViability, data);

    if (SPLIT(move) !== C.SPLIT_STATUS) {
      viability = DamageMoveViabilityIncrease(bankAtk, bankDef, move, viability, GetBankFightingStyle(bankAtk),
        IsValidMovePrediction(bankDef, bankAtk), GetAIAbility(bankAtk, bankDef, move),
        GetAIAbility(bankDef, bankAtk, IsValidMovePrediction(bankDef, bankAtk)), data);
    }

    // FROSTBITE is off in Unbound; Radical Red keeps it too (see AIScript_Positives).
    if (data.atkStatus1 & C.STATUS1_FREEZE && MoveThawsAttacker(move)) {
      if (G.battleTypeFlags & C.BATTLE_TYPE_DOUBLE) viability = IncreaseViability(viability, 20);
      else viability = IncreaseViability(viability, 10);
    }

    return toU8(viability);
  }

  return originalViability; // smart trainers don't use this pass
}
