// ai_switching.c: whether the AI switches out before choosing a move, and which party member it sends in.
//
// ShouldSwitch runs the switch reasons in the C's order; the first that fires records its choice like the game:
// G.battleStruct.switchoutIndex[side] = party slot (PARTY_SIZE = "pick the best mon later") and
// EmitTwoReturnValues(1, ACTION_SWITCH, 0) (recorded in G.emitted). Pivot switches (U-turn / Volt Switch) record
// G.newBS.ai.pivotTo / goodToPivot instead.
//
// The switch-in ranking (CalcMostSuitableMonToSwitchInto) scores every party member against the foes on the field
// and caches the best two per battler in G.newBS.ai.bestMonIdToSwitchInto* (scores and SWITCHING_FLAG_* bits).
//
// The active battler is G.activeBattler (gActiveBattler). Every AIRandom() is a G.rng choice, in the C's order.

import {
  AI_CalcMonDefDmg, AI_SpecialTypeCalc, AI_TypeCalc, AISaveSweeperForLaterDifficultyCheck, AnyStatGreaterThan,
  APPLY_STAT_MOD, BankSideHasTailwind, BankSideHasTwoTrainers, CalcMoveSplit, CanBeBurned, CanBeChoiceLocked,
  CanBeConfused, CanBeParalyzed, CanBePoisoned, CanBePutToSleep, CanFlinch, CanTransferItem, CheckContact,
  CheckGrounding, CheckMonGrounding, CheckMoveLimitations, CheckMoveLimitationsFromParty, DoesSleepClausePrevent,
  EmitTwoReturnValues, GetBankPartyData, GetCurrentRegionMapSectionId, GetMonAbility, GetMonEntryHazardDamage,
  GetMoveTypeSpecial, GetWishHPRecovery, HailHurts, HasMonToSwitchTo, IS_MOLD_BREAKER, IsAffectedByDisguse,
  IsAffectedByElectricTerrain, IsDynamaxed, IsHPAbsorptionAbility, IsMoldBreakerAbility, IsMonAffectedByHazards,
  IsMonDamageHalvedDueToFullHP, IsMonOfType, IsMoxieAbility, IsOfType, IsSleepClauseInEffect, IsTargetAbilityIgnored,
  IsTrappedByAbility, ITEM_EFFECT, LoadPartyRange, MathMin, MoveBlockedBySubstitute, MoveInMoveset,
  PopulateDamageCalcStructWithBaseAttackerData, PopulateDamageCalcStructWithBaseDefenderData, PriorityCalc,
  PriorityCalcMon, SandstormHurts, ShouldSwitchIfPerishSong, SpeedCalc, SpeedCalcMon, SPLIT, TypeCalc, VarGet,
  ViableMonCountFromBank, WillFaintFromEntryHazards,
} from "./bridge.ts";
import { gBattleMoves, gSpecialMoveFlags, speciesById, speciesId } from "./data.ts";
import {
  ABILITY, ABILITY_ON_OPPOSING_FIELD, BATTLER_ALIVE, BIT_FLANK, C, CHOICED_MOVE, emptyDamageCalc, emptyPokemon, FOE,
  G, GetBattlerAtPosition, GetBattlerPosition, gBitTable, idiv, IS_BEHIND_SUBSTITUTE, IS_DOUBLE_BATTLE,
  IS_SINGLE_BATTLE, IsDoubleBattle, ITEM, MAX_MON_MOVES, PARTNER, PARTY_SIZE, RADICAL_RED, SIDE, SPECIES, SPECIES_CANT_BATTLE,
  STAT_ACC, STAT_ATK, STAT_EVASION, STAT_SPATK, STAT_SPEED, STAT_STAGE, toS16, toU16, toU32, toU8, type Pokemon,
} from "./state.ts";
import {
  AdjustMoveLimitationFlagsForAI, AllMovesInMovesetWithAccuracyLessThan, AnyUsefulOffseniveStatIsRaised, Can2HKO,
  CanBeFlinched, CanHealFirstToPreventKnockOut, CanKillAFoe, CanKnockOut, CanKnockOutFromParty, CalcStrongestMove,
  DamagingMoveThaCanBreakThroughSubstituteInMoveset, FastPivotingMoveInMovesetThatAffects, GetAIAbility,
  GetBattleMonMove, GetContactDamageMonDef, GetDoubleKillingScore, GetFinalAIMoveDamage, GetHealthPercentage,
  GetMonAbilityAfterTrace, GetMonPassiveRecovery, GetPredictedAIAbility, HasProtectionMoveInMoveset,
  HealingMoveInMonMoveset, IsBankAsleep, IsPredictedToSwitch, IsStrongestMoveHPDrainingMove, IsTakingSecondaryDamage,
  IsTrapped, IsValidMovePrediction, MoveEffectInMoveset, MoveKnocksOutFromParty, MoveKnocksOutXHits,
  MoveWouldHitFirst, OffensiveSetupMoveInMoveset, OnlyBadMovesLeftInMoveset, PriorityMoveInMoveset,
  RealPhysicalMoveInMoveset, ResistsAllMoves, TryReplaceImposterAbility, WillFaintFromSecondaryDamage,
  WillTakeSignificantDamageFromEntryHazards,
} from "./util.ts";
import { GetBankFightingStyle, IsClassDamager, IsClassStall, PredictBankFightingStyle } from "./advanced.ts";
import { CalculateAIPredictions, ClearCachedAIData } from "./master.ts";

/** The "no foe to check" value some helpers take (0xFF). */
const NO_FOE = 0xff;

// ---------- Small helpers ----------

/** MON_DATA_SPECIES2: an egg reads as SPECIES_EGG. */
const species2 = (mon: Pokemon) => (mon.isEgg ? "SPECIES_EGG" : mon.species);

/** party[id] where the C may index one past the end (id == PARTY_SIZE when no mon was found).
 * Quirk: in RAM gPlayerParty directly follows gEnemyParty (FireRed: 0x0202402C + 6 * 100 = 0x02024284), so the
 * enemy party's slot 6 reads the player's first party member. */
function partyMon(party: Pokemon[], id: number): Pokemon {
  if (id < party.length) return party[id];
  if (party === G.enemyParty && id - PARTY_SIZE < PARTY_SIZE) return G.playerParty[id - PARTY_SIZE];
  // TODO(port): reading past the player's party hits unrelated RAM; modelled as an empty slot.
  return emptyPokemon();
}

/** Records a switch to `monId` (PARTY_SIZE = choose the best mon later) and answers the controller. */
function emitSwitch(monId: number): true {
  G.battleStruct.switchoutIndex[SIDE(G.activeBattler)] = monId;
  EmitTwoReturnValues(1, C.ACTION_SWITCH, 0);
  return true;
}

// ---------- ShouldSwitch ----------

/** ShouldSwitch: runs every switch reason in order; true when one of them chose to switch. */
export function ShouldSwitch(party: Pokemon[], firstId: number, lastId: number): boolean {
  const a = G.activeBattler;
  let battlerIn1: number, battlerIn2: number;

  if (IsTrapped(a, true) || G.statuses3[a] & (C.STATUS3_SKY_DROP_ATTACKER | C.STATUS3_SKY_DROP_TARGET))
    return false;

  let availableToSwitch = 0;
  if (IS_DOUBLE_BATTLE()) {
    battlerIn1 = a;
    const partnerPos = GetBattlerAtPosition(GetBattlerPosition(a) ^ BIT_FLANK);
    battlerIn2 = G.absentBattlerFlags & gBitTable(partnerPos) ? a : partnerPos;
  } else {
    battlerIn1 = a;
    battlerIn2 = a;
  }

  for (let i = firstId; i < lastId; ++i) {
    const species = species2(party[i]);
    if (SPECIES_CANT_BATTLE(species)
    || party[i].hp === 0
    || i === G.battlerPartyIndexes[battlerIn1]
    || i === G.battlerPartyIndexes[battlerIn2]
    || i === G.battleStruct.monToSwitchIntoId[battlerIn1]
    || i === G.battleStruct.monToSwitchIntoId[battlerIn2])
      continue;
    ++availableToSwitch;
  }

  if (availableToSwitch === 0) return false;
  // Radical Red: on a random quarter of its turns the AI skips every switching check (per rr-calc).
  if (RADICAL_RED() && G.rng.below(4, 1)) return false;
  if (FindMonThatAbsorbsOpponentsMove(party, firstId, lastId)) return true;
  if (PassOnWish(party, firstId, lastId)) return true;
  if (CanStopLockedMove()) return true;
  if (ShouldSwitchIfPerishSong()) return true;
  if (ShouldSwitchIfWonderGuard(party, firstId, lastId)) return true;
  if (ShouldSwitchIfOnlyBadMovesLeft(party)) return true;
  if (ShouldSwitchIfNaturalCureOrRegenerator(party)) return true;
  if (SemiInvulnerableTroll()) return true;
  if (ShouldSwitchWhenYawned()) return true;
  if (ShouldSwitchWhileAsleep(party)) return true;
  if (IsTakingAnnoyingSecondaryDamage(party)) return true;
  if (ShouldSwitchToAvoidDeath(party)) return true;
  if (ShouldSwitchWhenOffensiveStatsAreLow(party)) return true;
  if (ShouldSaveSweeperForLater(party)) return true;
  return false;
}

/** LoadBattlersAndFoes: the AI's battlers on the field and the foes it faces (an absent slot repeats the other). */
export function LoadBattlersAndFoes(): { battlerIn1: number; battlerIn2: number; foe1: number; foe2: number } {
  const a = G.activeBattler;
  let battlerIn1: number, battlerIn2: number, foe1: number, foe2: number;
  if (IS_DOUBLE_BATTLE()) {
    battlerIn1 = a;
    battlerIn2 = G.absentBattlerFlags & gBitTable(PARTNER(a)) ? a : PARTNER(a);

    if (G.absentBattlerFlags & gBitTable(FOE(a))) foe1 = foe2 = PARTNER(FOE(a));
    else if (G.absentBattlerFlags & gBitTable(PARTNER(FOE(a)))) foe1 = foe2 = FOE(a);
    else {
      foe1 = FOE(a);
      foe2 = PARTNER(FOE(a));
    }
  } else {
    battlerIn1 = a;
    battlerIn2 = a;
    foe1 = FOE(a);
    foe2 = foe1;
  }
  return { battlerIn1, battlerIn2, foe1, foe2 };
}

/** Switch now, or (for a pivoting move) remember where to pivot to. */
function ConfirmAISwitch(monId: number, willPivot: boolean): void {
  if (!willPivot) {
    G.battleStruct.switchoutIndex[SIDE(G.activeBattler)] = monId;
    EmitTwoReturnValues(1, C.ACTION_SWITCH, 0);
  } else {
    G.newBS.ai.pivotTo[G.activeBattler] = monId;
    G.newBS.ai.goodToPivot |= gBitTable(G.activeBattler);
  }
}

/** Damage the predicted move would do to `mon` on the switch in (Disguise: 1/8 max HP), plus hazards. */
function predictedDamageToMon(activeBattler: number, mon: Pokemon, foe: number, defMove: string): number {
  let predictedDmg = 0;
  const monAbility = GetMonAbility(mon);
  if (IsAffectedByDisguse(monAbility, mon.species, CalcMoveSplit(defMove, foe, activeBattler))) {
    if (monAbility === "ABILITY_DISGUISE") // Ice Face loses nothing
      predictedDmg = idiv(mon.maxHP, 8);
  } else {
    predictedDmg = defMove === "MOVE_NONE"
      ? 0
      : toU32(AI_CalcMonDefDmg(foe, activeBattler, defMove, mon, null) + GetMonEntryHazardDamage(mon, SIDE(activeBattler)));
  }
  return predictedDmg;
}

/** Is the switch-in safe against the foe's predicted move (or can it heal it off first)? */
function PredictedMoveWontDoTooMuchToMon(activeBattler: number, mon: Pokemon, foe: number, switchFlags: number): boolean {
  const defMove = IsValidMovePrediction(foe, activeBattler);

  if (switchFlags & C.SWITCHING_FLAG_FAINTS_FROM_FOE) return false; // Would just sack the new mon

  if (defMove === "MOVE_NONE" || SPLIT(defMove) === C.SPLIT_STATUS || defMove === "MOVE_PURSUIT") return true;

  // Benjamin Butterfree: a mon with no moves left just struggles on.
  if (G.battleTypeFlags & C.BATTLE_TYPE_BENJAMIN_BUTTERFREE && G.battleMons[activeBattler].moves[0] === "MOVE_NONE")
    return false;

  if (switchFlags & C.SWITCHING_FLAG_RESIST_ALL_MOVES) return true;

  if (gBattleMoves(defMove).effect === "EFFECT_SUCKER_PUNCH") return true; // Fails against a switch

  const predictedDmg = predictedDamageToMon(activeBattler, mon, foe, defMove);

  if (predictedDmg >= mon.hp) return false;
  if (predictedDmg * 2 < mon.hp) return true;

  return predictedDmg * 2 >= mon.maxHP
    && HealingMoveInMonMoveset(mon)
    && SpeedCalcMon(SIDE(activeBattler), mon) > SpeedCalc(foe);
}

/** Does the switch-in survive the foe's predicted move? */
function PredictedMoveWontKOMon(activeBattler: number, mon: Pokemon, foe: number): boolean {
  const defMove = IsValidMovePrediction(foe, activeBattler);

  if (defMove === "MOVE_NONE" || SPLIT(defMove) === C.SPLIT_STATUS) return true;
  if (gBattleMoves(defMove).effect === "EFFECT_SUCKER_PUNCH") return true;

  const predictedDmg = predictedDamageToMon(activeBattler, mon, foe, defMove);
  if (predictedDmg >= mon.hp) return false;
  return true;
}

/** Would the foe faint from the contact damage of hitting `mon` with its predicted move? */
function PredictedMoveKOsSelfDueToContact(activeBattler: number, mon: Pokemon, foe: number): boolean {
  const defMove = IsValidMovePrediction(foe, activeBattler);
  if (CheckContact(defMove, foe, activeBattler)) {
    const contactDamage = toU32(GetContactDamageMonDef(foe, mon));
    return contactDamage >= G.battleMons[foe].hp;
  }
  return false;
}

// ---------- The switch reasons ----------

function ShouldSwitchIfOnlyBadMovesLeft(party: Pokemon[]): boolean {
  const a = G.activeBattler;
  const { foe1, foe2 } = LoadBattlersAndFoes();

  if (G.newBS.ai.switchingCooldown[a]) return false;

  if (IS_DOUBLE_BATTLE()) {
    if (G.battleMons[a].status2 & C.STATUS2_DESTINY_BOND) return false;

    if ((!BATTLER_ALIVE(foe1) || OnlyBadMovesLeftInMoveset(a, foe1))
    && (!BATTLER_ALIVE(foe2) || OnlyBadMovesLeftInMoveset(a, foe2)))
      return emitSwitch(PARTY_SIZE);
  } else {
    const foePredictedMove = IsValidMovePrediction(foe1, a);

    if (G.battleMons[a].status2 & C.STATUS2_DESTINY_BOND
    && MoveKnocksOutXHits(foePredictedMove, foe1, a, 1)
    && MoveWouldHitFirst(foePredictedMove, foe1, a))
      return false; // Let the foe walk into the Destiny Bond

    if (OnlyBadMovesLeftInMoveset(a, foe1)) {
      const goodFlags = C.SWITCHING_FLAG_OUTSPEEDS | C.SWITCHING_FLAG_WALLS_FOE | C.SWITCHING_FLAG_RESIST_ALL_MOVES;

      const bestMon = GetMostSuitableMonToSwitchIntoByParty(party);
      const switchFlags = GetMostSuitableMonToSwitchIntoFlags();

      if (switchFlags & goodFlags
      && PredictedMoveWontDoTooMuchToMon(a, partyMon(party, bestMon), foe1, switchFlags))
        return emitSwitch(PARTY_SIZE);

      const secondBestMon = GetSecondMostSuitableMonToSwitchIntoByParty(party);
      const secondBestSwitchFlags = GetSecondMostSuitableMonToSwitchIntoFlags();

      if (secondBestMon !== PARTY_SIZE
      && secondBestSwitchFlags & goodFlags
      && PredictedMoveWontDoTooMuchToMon(a, party[secondBestMon], foe1, secondBestSwitchFlags))
        return emitSwitch(secondBestMon);

      // Choice locked: looser requirements.
      if (G.battleStruct.choicedMove[a] !== "MOVE_NONE" && CanBeChoiceLocked(a)) {
        if (!(switchFlags & C.SWITCHING_FLAG_FAINTS_FROM_FOE)
        && PredictedMoveWontDoTooMuchToMon(a, partyMon(party, bestMon), foe1, switchFlags))
          return emitSwitch(PARTY_SIZE);

        // Quirk: checks the best mon (with the second best's flags) but switches to the second best.
        if (!(secondBestSwitchFlags & C.SWITCHING_FLAG_FAINTS_FROM_FOE)
        && PredictedMoveWontDoTooMuchToMon(a, partyMon(party, bestMon), foe1, secondBestSwitchFlags))
          return emitSwitch(secondBestMon);
      }
    }
  }

  return false;
}

/** Whether to send in `mon` (which has one of the absorbing abilities) to take the predicted move. Rules:
 * a mon already used for an absorb switch only goes in again 25% of the time (75% after a recent switch); never
 * when it'd faint to hazards; in singles, an HP-absorbing mon at full HP only goes in if the move would hurt. */
function TypeAbosorbingSwitchAbilityCheck(mon: Pokemon, monId: number, predictedMove: string,
  absorbingTypeAbility1: string, absorbingTypeAbility2: string, absorbingTypeAbility3: string): boolean {
  const a = G.activeBattler;
  const side = SIDE(a);

  if (G.newBS.ai.didTypeAbsorbSwitchToMonBefore[side] & gBitTable(monId)) {
    const noSwitchChance = G.newBS.ai.switchingCooldown[a] ? 75 : 25;
    if (G.rng.below(100, noSwitchChance)) return false;
  }

  let monAbility = GetMonAbilityAfterTrace(mon, FOE(a));
  monAbility = TryReplaceImposterAbility(monAbility, a);

  if (monAbility === absorbingTypeAbility1 || monAbility === absorbingTypeAbility2 || monAbility === absorbingTypeAbility3) {
    if (!WillFaintFromEntryHazards(mon, side)) {
      const foe = FOE(a);

      if (IS_SINGLE_BATTLE()
      && IsHPAbsorptionAbility(monAbility)
      && mon.hp === mon.maxHP
      && GetMonEntryHazardDamage(mon, side) === 0) {
        if (G.newBS.ai.switchingCooldown[a]) return false; // No pointless double switch

        const dmg = toU32(GetFinalAIMoveDamage(predictedMove, foe, a, 2, null));
        if (dmg < G.battleMons[a].hp) return false; // The mon out takes the hits fine
      }

      if (IsHPAbsorptionAbility(GetMonAbility(GetBankPartyData(a))))
        G.newBS.ai.didTypeAbsorbSwitchToMonBefore[side] |= gBitTable(G.battlerPartyIndexes[a]);

      G.newBS.ai.didTypeAbsorbSwitchToMonBefore[side] |= gBitTable(monId);
      G.newBS.ai.typeAbsorbSwitchingCooldown[a] = 2;
      G.battleStruct.switchoutIndex[side] = monId;
      EmitTwoReturnValues(1, C.ACTION_SWITCH, 0);
      return true;
    }
  }

  return false;
}

function FindMonThatAbsorbsOpponentsMove(party: Pokemon[], firstId: number, lastId: number): boolean {
  const a = G.activeBattler;
  const lb = LoadBattlersAndFoes();
  const { battlerIn1, battlerIn2, foe2 } = lb;
  let foe1 = lb.foe1;
  let absorbingTypeAbility1: string, absorbingTypeAbility2: string, absorbingTypeAbility3: string;

  let predictedMove1 = IsValidMovePrediction(foe1, a);
  const predictedMove2 = IsValidMovePrediction(foe2, a);

  if (G.newBS.ai.typeAbsorbSwitchingCooldown[a]) return false;

  if (STAT_STAGE(a, STAT_EVASION) >= 6 + 3) return false;

  if ((predictedMove1 === "MOVE_NONE" && predictedMove2 === "MOVE_NONE")
  || (SPLIT(predictedMove1) === C.SPLIT_STATUS && SPLIT(predictedMove2) === C.SPLIT_STATUS))
    return false;

  if (IS_SINGLE_BATTLE()) {
    const foeClass = PredictBankFightingStyle(foe1);

    if (!IsClassDamager(foeClass)) { // The foe is stalling
      if (G.newBS.ai.switchingCooldown[a]) return false;
      if (G.rng.below(2, 1)) return false; // Only half the time
    }

    if (!MoveWouldHitFirst(predictedMove1, foe1, a)) { // AI moves first
      if (CanKnockOut(a, foe1)) return false;
    } else {
      if (!CanKnockOut(foe1, a)
      && CanKnockOut(a, foe1)
      && AnyStatGreaterThan(a, 6 + 0))
        return false;
    }

    if (!CanKnockOut(foe1, a) && AnyStatGreaterThan(a, 6 + 1)) return false;

    if (IS_BEHIND_SUBSTITUTE(a) && !DamagingMoveThaCanBreakThroughSubstituteInMoveset(foe1, a)) return false;

    // The player didn't do what was predicted last turn either.
    if (!G.disableStructs[a].isFirstTurn
    && !G.disableStructs[foe1].isFirstTurn
    && G.newBS.ai.previousMovePredictions[foe1][a] === predictedMove1
    && G.lastUsedMoves[foe1] !== predictedMove1)
      return false;
  } else {
    if (G.newBS.ai.switchingCooldown[a]) return false;

    const bestMove1 = G.newBS.ai.bestDoublesKillingMoves[a][foe1];
    const bestMove2 = G.newBS.ai.bestDoublesKillingMoves[a][foe2];
    if (GetDoubleKillingScore(bestMove1, a, foe1) >= C.BEST_DOUBLES_KO_SCORE - 2
    || GetDoubleKillingScore(bestMove2, a, foe2) >= C.BEST_DOUBLES_KO_SCORE - 2)
      return false;

    if (AnyStatGreaterThan(a, 6 + 1)
    && (GetDoubleKillingScore(bestMove1, a, foe1) >= idiv(C.BEST_DOUBLES_KO_SCORE, 2)
     || GetDoubleKillingScore(bestMove2, a, foe2) >= idiv(C.BEST_DOUBLES_KO_SCORE, 2)))
      return false;
  }

  // Pick which foe's move to absorb.
  if (predictedMove1 !== "MOVE_NONE" && SPLIT(predictedMove1) !== C.SPLIT_STATUS) {
    if (IS_DOUBLE_BATTLE()
    && predictedMove2 !== "MOVE_NONE" && SPLIT(predictedMove2) !== C.SPLIT_STATUS
    && G.rng.below(2, 1)) {
      foe1 = foe2;
      predictedMove1 = predictedMove2;
    }
  } else {
    foe1 = foe2;
    predictedMove1 = predictedMove2;
  }

  const moveType = GetMoveTypeSpecial(foe1, predictedMove1);
  if (IS_MOLD_BREAKER(ABILITY(foe1), predictedMove1)) return false;

  switch (moveType) {
    case "Fire":
      absorbingTypeAbility1 = absorbingTypeAbility2 = absorbingTypeAbility3 = "ABILITY_FLASHFIRE";
      if (RADICAL_RED()) absorbingTypeAbility2 = "ABILITY_WELLBAKEDBODY"; // per rr-calc
      break;
    case "Electric":
      absorbingTypeAbility1 = "ABILITY_VOLTABSORB";
      absorbingTypeAbility2 = "ABILITY_LIGHTNINGROD";
      absorbingTypeAbility3 = "ABILITY_MOTORDRIVE";
      break;
    case "Water":
      absorbingTypeAbility1 = "ABILITY_WATERABSORB";
      absorbingTypeAbility2 = "ABILITY_DRYSKIN";
      absorbingTypeAbility3 = "ABILITY_STORMDRAIN";
      break;
    case "Grass":
      absorbingTypeAbility1 = absorbingTypeAbility2 = absorbingTypeAbility3 = "ABILITY_SAPSIPPER";
      break;
    case "Ground":
      // Radical Red: Earth Eater takes Ground moves (per rr-calc).
      if (!RADICAL_RED()) return false;
      absorbingTypeAbility1 = absorbingTypeAbility2 = absorbingTypeAbility3 = "ABILITY_EARTHEATER";
      break;
    default:
      return false;
  }

  const atkAbility = GetPredictedAIAbility(a, foe1);
  if (atkAbility === absorbingTypeAbility1 || atkAbility === absorbingTypeAbility2 || atkAbility === absorbingTypeAbility3)
    return false; // Already absorbs it

  const bestMonId = GetMostSuitableMonToSwitchIntoByParty(party);
  if (bestMonId !== G.battleStruct.monToSwitchIntoId[battlerIn1]
  && bestMonId !== G.battleStruct.monToSwitchIntoId[battlerIn2]
  && TypeAbosorbingSwitchAbilityCheck(partyMon(party, bestMonId), bestMonId, predictedMove1,
    absorbingTypeAbility1, absorbingTypeAbility2, absorbingTypeAbility3))
    return true;

  const secondBestMonId = GetSecondMostSuitableMonToSwitchIntoByParty(party);
  if (secondBestMonId !== PARTY_SIZE
  && secondBestMonId !== G.battleStruct.monToSwitchIntoId[battlerIn1]
  && secondBestMonId !== G.battleStruct.monToSwitchIntoId[battlerIn2]
  && TypeAbosorbingSwitchAbilityCheck(party[secondBestMonId], secondBestMonId, predictedMove1,
    absorbingTypeAbility1, absorbingTypeAbility2, absorbingTypeAbility3))
    return true;

  for (let i = firstId; i < lastId; ++i) {
    const species = party[i].species;
    if (party[i].hp === 0
    || species === "SPECIES_NONE"
    || party[i].isEgg
    || i === bestMonId
    || i === secondBestMonId
    || i === G.battlerPartyIndexes[battlerIn1]
    || i === G.battlerPartyIndexes[battlerIn2]
    || i === G.battleStruct.monToSwitchIntoId[battlerIn1]
    || i === G.battleStruct.monToSwitchIntoId[battlerIn2])
      continue;

    if (TypeAbosorbingSwitchAbilityCheck(party[i], i, predictedMove1, absorbingTypeAbility1, absorbingTypeAbility2,
      absorbingTypeAbility3))
      return true;
  }

  return false;
}

function SwitchToBestResistMonHelper(willPivot: boolean, party: Pokemon[], monId: number, switchFlags: number, foe: number): boolean {
  if (monId >= PARTY_SIZE) return false;

  if (switchFlags & C.SWITCHING_FLAG_RESIST_ALL_MOVES
  || (foe !== NO_FOE
   && PredictedMoveKOsSelfDueToContact(G.activeBattler, party[monId], foe)
   && PredictedMoveWontKOMon(G.activeBattler, party[monId], foe))) {
    ConfirmAISwitch(monId, willPivot);
    return true;
  }
  return false;
}

function SwitchToBestResistMon(party: Pokemon[], willPivot: boolean, foe: number): boolean {
  const bestMonId = GetMostSuitableMonToSwitchIntoByParty(party);
  let switchFlags = GetMostSuitableMonToSwitchIntoFlags();
  if (SwitchToBestResistMonHelper(willPivot, party, bestMonId, switchFlags, foe)) return true;

  const secondBestMonId = GetSecondMostSuitableMonToSwitchIntoByParty(party);
  switchFlags = GetSecondMostSuitableMonToSwitchIntoFlags();
  if (SwitchToBestResistMonHelper(willPivot, party, secondBestMonId, switchFlags, foe)) return true;

  const side = SIDE(G.activeBattler);
  const { battlerIn1, battlerIn2 } = LoadBattlersAndFoes();

  // Quirk: the whole party (not firstId..lastId), with no HP / egg check; non-candidates have flags 0 though.
  for (let i = 0; i < PARTY_SIZE; ++i) {
    if (i === bestMonId
    || i === secondBestMonId
    || i === G.battlerPartyIndexes[battlerIn1]
    || i === G.battlerPartyIndexes[battlerIn2]
    || i === G.battleStruct.monToSwitchIntoId[battlerIn1]
    || i === G.battleStruct.monToSwitchIntoId[battlerIn2])
      continue;

    if (SwitchToBestResistMonHelper(willPivot, party, i, G.newBS.ai.monIdToSwitchIntoFlags[side][i], foe)) return true;
  }

  return false;
}

function ShouldSwitchIfNaturalCureOrRegenerator(party: Pokemon[]): boolean {
  const a = G.activeBattler;
  const { foe1, foe2 } = LoadBattlersAndFoes();
  const mon = G.battleMons[a];
  let proceed = false;

  switch (ABILITY(a)) {
    case "ABILITY_NATURALCURE":
      if (WillTakeSignificantDamageFromEntryHazards(a, 4)) return false;

      // Poisoned again on the way back in by Toxic Spikes?
      if (G.sideTimers[SIDE(a)].tspikesAmount > 0
      && mon.status1 & C.STATUS_PSN_ANY
      && IsMonAffectedByHazards(GetBankPartyData(a))
      && !IsOfType(a, "Poison")
      && CheckGrounding(a)) {
        const bestMonId = GetMostSuitableMonToSwitchIntoByParty(party);
        const best = partyMon(party, bestMonId);
        if (!IsMonOfType(best, "Poison") || !CheckMonGrounding(best)) return false; // Can't absorb them
      }

      // FROSTBITE (Radical Red): a frostbitten Pokémon isn't stuck, so only sleep counts at any HP.
      if (mon.status1 & (C.STATUS1_SLEEP | (RADICAL_RED() ? 0 : C.STATUS1_FREEZE))) proceed = true;
      else if (mon.status1 && mon.hp >= idiv(mon.maxHP, 2) && !IsDynamaxed(a)) proceed = true;
      else return false;
      break;

    case "ABILITY_REGENERATOR": {
      if (mon.hp > idiv(mon.maxHP, 2) || IsDynamaxed(a)) return false;
      if (WillTakeSignificantDamageFromEntryHazards(a, 3)) return false;

      const foe1MovePrediction = IsValidMovePrediction(foe1, a);
      const foe2MovePrediction = IsValidMovePrediction(foe2, a);

      if ((BATTLER_ALIVE(foe1) && foe1MovePrediction !== "MOVE_NONE" && MoveKnocksOutXHits(foe1MovePrediction, foe1, a, 1))
      || (IsDoubleBattle() && BATTLER_ALIVE(foe2) && foe2MovePrediction !== "MOVE_NONE"
       && MoveKnocksOutXHits(foe2MovePrediction, foe2, a, 1))) {
        if (BATTLER_ALIVE(foe1)) {
          const aiMovePrediction = IsValidMovePrediction(a, foe1);
          if (aiMovePrediction !== "MOVE_NONE" && MoveWouldHitFirst(aiMovePrediction, a, foe1)
          && MoveKnocksOutXHits(aiMovePrediction, a, foe1, 1))
            return false; // KO the foe first instead
          proceed = true;
        } else if (IsDoubleBattle() && BATTLER_ALIVE(foe2)) {
          const aiMovePrediction = IsValidMovePrediction(a, foe2);
          if (aiMovePrediction !== "MOVE_NONE" && MoveWouldHitFirst(aiMovePrediction, a, foe2)
          && MoveKnocksOutXHits(aiMovePrediction, a, foe2, 1))
            return false;
          proceed = true;
        }
      }
      if (!proceed) return false;
      break;
    }

    default:
      return false;
  }

  if (SwitchToBestResistMon(party, false, NO_FOE)) return true;

  const mostSuitableMon = partyMon(party, GetMostSuitableMonToSwitchIntoByParty(party));
  if (IS_SINGLE_BATTLE() && !PredictedMoveWontDoTooMuchToMon(a, mostSuitableMon, foe1, GetMostSuitableMonToSwitchIntoFlags())) {
    if (PredictedMoveWontKOMon(a, mostSuitableMon, foe1)) {
      if (G.rng.below(2, 1)) return false; // Only half the time
    } else return false; // Don't sack the best mon
  }

  return emitSwitch(PARTY_SIZE);
}

function PassOnWishSwitchingCheck(party: Pokemon[], monId: number): boolean {
  const mon = partyMon(party, monId);
  if (mon.hp < idiv(mon.maxHP, 2)
  && !WillFaintFromEntryHazards(mon, SIDE(G.activeBattler))
  && (IS_DOUBLE_BATTLE() || PredictedMoveWontKOMon(G.activeBattler, mon, FOE(G.activeBattler))))
    return emitSwitch(monId);
  return false;
}

function PassOnWish(party: Pokemon[], firstId: number, lastId: number): boolean {
  const a = G.activeBattler;
  const { battlerIn1, battlerIn2, foe1: opposingBattler1, foe2: opposingBattler2 } = LoadBattlersAndFoes();

  if (G.wishFutureKnock.wishCounter[a]) {
    // Low on HP but safe (or can protect): keep the wish for itself.
    if (G.battleMons[a].hp < idiv(G.battleMons[a].maxHP, 2)
    && ((!CanKnockOut(opposingBattler1, a) && !(IS_DOUBLE_BATTLE() && CanKnockOut(opposingBattler2, a)))
     || HasProtectionMoveInMoveset(a, C.CHECK_REGULAR_PROTECTION | C.CHECK_MAT_BLOCK)))
      return false;

    const bestMonId = GetMostSuitableMonToSwitchIntoByParty(party);
    if (bestMonId !== G.battleStruct.monToSwitchIntoId[battlerIn1]
    && bestMonId !== G.battleStruct.monToSwitchIntoId[battlerIn2]
    && PassOnWishSwitchingCheck(party, bestMonId))
      return true;

    const secondBestMonId = GetSecondMostSuitableMonToSwitchIntoByParty(party);
    if (secondBestMonId !== PARTY_SIZE
    && secondBestMonId !== G.battleStruct.monToSwitchIntoId[battlerIn1]
    && secondBestMonId !== G.battleStruct.monToSwitchIntoId[battlerIn2]
    && PassOnWishSwitchingCheck(party, secondBestMonId))
      return true;

    for (let i = firstId; i < lastId; ++i) {
      if (party[i].hp === 0
      || party[i].species === "SPECIES_NONE"
      || party[i].isEgg
      || i === G.battlerPartyIndexes[battlerIn1]
      || i === G.battlerPartyIndexes[battlerIn2]
      || i === G.battleStruct.monToSwitchIntoId[battlerIn1]
      || i === G.battleStruct.monToSwitchIntoId[battlerIn2]
      || i === bestMonId
      || i === secondBestMonId)
        continue;

      if (PassOnWishSwitchingCheck(party, i)) return true;
    }
  }

  return false;
}

/** Switch to something the semi-invulnerable foe's move (Fly, Dig...) won't affect. */
function SemiInvulnerableTroll(): boolean {
  const a = G.activeBattler;
  const opposingBattler1 = FOE(a);
  const opposingBattler2 = IS_DOUBLE_BATTLE() ? PARTNER(opposingBattler1) : opposingBattler1;

  if (IS_DOUBLE_BATTLE()) {
    if (!(G.statuses3[opposingBattler1] & C.STATUS3_SEMI_INVULNERABLE)
    && !(G.statuses3[opposingBattler2] & C.STATUS3_SEMI_INVULNERABLE))
      return false;
    // (REALLY_SMART_AI: no ViableMonCountFromBank check.)
  } else if (!(G.statuses3[opposingBattler1] & C.STATUS3_SEMI_INVULNERABLE)) return false;

  if (IsDynamaxed(a) && G.newBS.dynamaxData.timer[a] > 1) return false;

  if (RunAllSemiInvulnerableLockedMoveCalcs(opposingBattler1, opposingBattler2, false)) return true;
  return false;
}

function GetBestPartyNumberForSemiInvulnerableLockedMoveCalcs(opposingBattler1: number, opposingBattler2: number,
  checkLockedMoves: boolean): number {
  const option1 = TheCalcForSemiInvulnerableTroll(opposingBattler1, C.MOVE_RESULT_DOESNT_AFFECT_FOE, checkLockedMoves);
  if (option1 !== PARTY_SIZE) return option1;

  if (IS_DOUBLE_BATTLE()) {
    const option2 = TheCalcForSemiInvulnerableTroll(opposingBattler2, C.MOVE_RESULT_DOESNT_AFFECT_FOE, checkLockedMoves);
    if (option2 !== PARTY_SIZE) return option2;
  }

  const option3 = TheCalcForSemiInvulnerableTroll(opposingBattler1, C.MOVE_RESULT_NOT_VERY_EFFECTIVE, checkLockedMoves);
  if (option3 !== PARTY_SIZE) return option3;

  if (IS_DOUBLE_BATTLE()) {
    const option4 = TheCalcForSemiInvulnerableTroll(opposingBattler2, C.MOVE_RESULT_NOT_VERY_EFFECTIVE, checkLockedMoves);
    if (option4 !== PARTY_SIZE) return option4;
  }

  return PARTY_SIZE;
}

/** Quirk: records and emits the switch when it finds a mon but always returns false, so ShouldSwitch goes on to the
 * next reasons (which may overwrite the choice) and, if none fires, reports "no switch" with the switch emitted. */
function RunAllSemiInvulnerableLockedMoveCalcs(opposingBattler1: number, opposingBattler2: number, checkLockedMoves: boolean): boolean {
  const option = GetBestPartyNumberForSemiInvulnerableLockedMoveCalcs(opposingBattler1, opposingBattler2, checkLockedMoves);
  if (option !== PARTY_SIZE) emitSwitch(option);
  return false;
}

function TheCalcForSemiInvulnerableTroll(bankAtk: number, flags: number, checkLockedMoves: boolean): number {
  const a = G.activeBattler;
  let battlerIn1: number, battlerIn2: number;

  if (IS_DOUBLE_BATTLE()) {
    battlerIn1 = a;
    battlerIn2 = G.absentBattlerFlags & gBitTable(PARTNER(a)) ? a : PARTNER(a);
  } else {
    battlerIn1 = a;
    battlerIn2 = a;
  }

  const { party, firstId, lastId } = LoadPartyRange(a);

  if (((G.statuses3[bankAtk] & C.STATUS3_SEMI_INVULNERABLE) || (checkLockedMoves && G.lockedMoves[bankAtk] !== "MOVE_NONE"))
  && G.battleStruct.moveTarget[bankAtk] === a) {
    const newFlags = AI_SpecialTypeCalc(G.lockedMoves[bankAtk], bankAtk, a);
    if (BATTLER_ALIVE(a)) { // Not an end-of-turn replacement
      if (newFlags & flags) return PARTY_SIZE; // Already resists it
    }

    for (let i = firstId; i < lastId; ++i) {
      if (party[i].hp === 0
      || party[i].species === "SPECIES_NONE"
      || party[i].isEgg
      || i === G.battlerPartyIndexes[battlerIn1]
      || i === G.battlerPartyIndexes[battlerIn2]
      || i === G.battleStruct.monToSwitchIntoId[battlerIn1]
      || i === G.battleStruct.monToSwitchIntoId[battlerIn2])
        continue;

      if (AI_TypeCalc(G.lockedMoves[bankAtk], bankAtk, a, party[i]) & flags) return i;
    }
  }

  return PARTY_SIZE;
}

/** Switch to something the foe's locked move (Outrage, Rollout...) won't affect. Same quirk as SemiInvulnerableTroll:
 * never returns true. */
function CanStopLockedMove(): boolean {
  const a = G.activeBattler;
  const opposingBattler1 = FOE(a);
  const opposingBattler2 = IS_DOUBLE_BATTLE() ? PARTNER(opposingBattler1) : opposingBattler1;
  const lockedDamaging = (b: number) =>
    G.lockedMoves[b] !== "MOVE_NONE" && SPLIT(G.lockedMoves[b]) !== C.SPLIT_STATUS;

  if (IS_DOUBLE_BATTLE()) {
    if (!lockedDamaging(opposingBattler1) && !lockedDamaging(opposingBattler2)) return false;
  } else if (!lockedDamaging(opposingBattler1)) return false;

  if (IsDynamaxed(a) && G.newBS.dynamaxData.timer[a] > 1) return false;

  if (RunAllSemiInvulnerableLockedMoveCalcs(opposingBattler1, opposingBattler2, true)) return true;
  return false;
}

function ShouldSwitchWhenYawned(): boolean {
  const a = G.activeBattler;
  let itemEffect: string;

  if (G.statuses3[a] & C.STATUS3_YAWN
  && ABILITY(a) !== "ABILITY_NATURALCURE"
  && (itemEffect = ITEM_EFFECT(a)) !== "HOLD_EFFECT_CURE_SLP"
  && itemEffect !== "HOLD_EFFECT_CURE_STATUS"
  && (!IsDynamaxed(a) || G.rng.below(2, 1)) // Half the time when Dynamaxed
  && G.battleMons[a].hp > idiv(G.battleMons[a].maxHP, 4)
  && CanBePutToSleep(a, a, false)) {
    const { foe1, foe2 } = LoadBattlersAndFoes();

    // Last foe and it can be KO'd.
    if (ViableMonCountFromBank(foe1) <= 1) {
      if (BATTLER_ALIVE(foe1)) {
        if (CanKnockOut(a, foe1)) return false;
      }
      if (BATTLER_ALIVE(foe2)) {
        if (CanKnockOut(a, foe2)) return false;
      }
    }

    // A foe is trapped and taking damage.
    const activeSide = SIDE(a);
    for (let i = 0; i < G.battlersCount; ++i) {
      if (SIDE(i) !== activeSide) {
        if (IsTrapped(i, true) && IsTakingSecondaryDamage(i, true)) return false;
      }
    }

    if (STAT_STAGE(a, STAT_EVASION) >= 6 + 3
    && !ABILITY_ON_OPPOSING_FIELD(a, "ABILITY_UNAWARE")
    && !ABILITY_ON_OPPOSING_FIELD(a, "ABILITY_KEENEYE"))
      return false;

    // Can fight through the sleep.
    const ability = ABILITY(a);
    if (ability === "ABILITY_EARLYBIRD"
    || ability === "ABILITY_SHEDSKIN"
    || MoveEffectInMoveset("EFFECT_SNORE", a)
    || MoveEffectInMoveset("EFFECT_SLEEP_TALK", a)
    || (MoveInMoveset("MOVE_ELECTRICTERRAIN", a) && IsAffectedByElectricTerrain(a))
    || (MoveInMoveset("MOVE_MISTYTERRAIN", a) && CheckGrounding(a)))
      return false;

    if (IS_SINGLE_BATTLE()) {
      const foePrediction = IsValidMovePrediction(foe1, a);

      if (!IsPredictedToSwitch(foe1, a)
      && gBattleMoves(foePrediction).effect !== "EFFECT_PROTECT"
      && (gBattleMoves(foePrediction).effect !== "EFFECT_SEMI_INVULNERABLE" || !MoveWouldHitFirst(foePrediction, foe1, a))) {
        // (foe2 == foe1 in singles.)
        if (!MoveWouldHitFirst(foePrediction, foe2, a)) { // AI moves first
          if (CanKnockOut(a, foe1)) return false;
        } else {
          if (!CanKnockOut(foe1, a) && CanKnockOut(a, foe1)) return false;
        }
      }
    } else {
      const bestMove1 = G.newBS.ai.bestDoublesKillingMoves[a][foe1];
      const bestMove2 = G.newBS.ai.bestDoublesKillingMoves[a][foe2];
      if (GetDoubleKillingScore(bestMove1, a, foe1) >= C.BEST_DOUBLES_KO_SCORE
      || GetDoubleKillingScore(bestMove2, a, foe2) >= C.BEST_DOUBLES_KO_SCORE)
        return false;
    }

    if (IsSleepClauseInEffect(a) && !DoesSleepClausePrevent(a)) {
      // Only switch to a mon that outspeeds and KOs, or the player keeps Yawning to force switches.
      const switchFlags = GetMostSuitableMonToSwitchIntoFlags();
      const wantedFlags = C.SWITCHING_FLAG_KO_FOE | C.SWITCHING_FLAG_OUTSPEEDS;
      if ((switchFlags & wantedFlags) !== wantedFlags) return false;
    }

    return emitSwitch(PARTY_SIZE);
  }

  return false;
}

function ShouldSwitchWhileAsleep(party: Pokemon[]): boolean {
  const a = G.activeBattler;
  if (G.newBS.ai.switchingCooldown[a]) return false;

  if (IsBankAsleep(a)
  && G.rng.below(2, 1) // Half the time
  && (!IsDynamaxed(a)
   || (G.battleMons[a].status1 & C.STATUS1_SLEEP) > G.newBS.dynamaxData.timer[a])) { // Wakes up after the Dynamax ends
    const ability = ABILITY(a);

    if (STAT_STAGE(a, STAT_ATK) >= 8
    || STAT_STAGE(a, STAT_SPATK) >= 8
    || STAT_STAGE(a, STAT_SPEED) >= 8
    || STAT_STAGE(a, STAT_EVASION) >= 9) {
      if (G.rng.below(2, 1)) return false; // Boosted: switch less often
    }

    if (ability === "ABILITY_SHEDSKIN"
    || ability === "ABILITY_EARLYBIRD"
    || (ability === "ABILITY_HYDRATION" && G.battleWeather & C.WEATHER_RAIN_ANY && G.wishFutureKnock.weatherDuration !== 1)
    || (IS_DOUBLE_BATTLE() && BATTLER_ALIVE(PARTNER(a)) && ABILITY(PARTNER(a)) === "ABILITY_HEALER")
    || MoveEffectInMoveset("EFFECT_SLEEP_TALK", a)
    || MoveEffectInMoveset("EFFECT_SNORE", a)
    || MoveEffectInMoveset("EFFECT_REST", a)
    || (IsClassStall(GetBankFightingStyle(a)) && IsTrapped(FOE(a), true)))
      return false;

    if (IS_SINGLE_BATTLE()) {
      const bestMonId = GetMostSuitableMonToSwitchIntoByParty(party);
      const switchFlags = GetMostSuitableMonToSwitchIntoFlags();
      const best = partyMon(party, bestMonId);

      // Quirk: compares the whole status word with 1, not just the sleep counter.
      if (best.condition & C.STATUS1_SLEEP && best.condition > 1) return false;

      if (!PredictedMoveWontDoTooMuchToMon(a, best, FOE(a), switchFlags)) return false;
    }

    return emitSwitch(PARTY_SIZE);
  }

  return false;
}

function AnnoyingSecondaryDamageSwitchCheck(monId: number, switchFlags: number, party: Pokemon[], urgent: boolean): boolean {
  const a = G.activeBattler;
  let foe = FOE(a);
  let goodToSwitch = false;

  if (monId >= PARTY_SIZE) return false;

  if (urgent) goodToSwitch = true;
  else if (switchFlags & C.SWITCHING_FLAG_OUTSPEEDS
  && ((switchFlags & C.SWITCHING_FLAG_KO_FOE)
   || (switchFlags & C.SWITCHING_FLAG_CAN_2HKO && !(switchFlags & C.SWITCHING_FLAG_FAINTS_FROM_FOE)))
  && (IS_DOUBLE_BATTLE() || PredictedMoveWontDoTooMuchToMon(a, party[monId], foe, switchFlags)))
    goodToSwitch = true;
  else if (switchFlags & (C.SWITCHING_FLAG_RESIST_ALL_MOVES | C.SWITCHING_FLAG_WALLS_FOE))
    goodToSwitch = true;
  else {
    // The new mon may die coming in: only worth it if this one can still 2HKO later.
    if (BATTLER_ALIVE(foe) && Can2HKO(a, foe)) goodToSwitch = true;

    if (IS_DOUBLE_BATTLE()) {
      foe = PARTNER(foe);
      if (BATTLER_ALIVE(foe) && Can2HKO(a, foe)) goodToSwitch = true;
    }
  }

  if (goodToSwitch) return emitSwitch(monId);
  return false;
}

function IsTakingAnnoyingSecondaryDamage(party: Pokemon[]): boolean {
  const a = G.activeBattler;
  const ability = GetPredictedAIAbility(a, FOE(a));
  const mon = G.battleMons[a];

  if (ability !== "ABILITY_MAGICGUARD"
  && !CanKillAFoe(a)
  && !IsDynamaxed(a)
  && toU32(G.ai.aiFlags) > C.AI_SCRIPT_CHECK_BAD_MOVE) {
    let trySwitch = false;
    let urgent = false;

    if (G.statuses3[a] & C.STATUS3_LEECHSEED && G.rng.below(4, 1) // 25% when seeded
    && !AnyUsefulOffseniveStatIsRaised(a)
    && !(IS_SINGLE_BATTLE() && CanKnockOut(a, FOE(a)))) {
      trySwitch = true;
    } else if (((mon.status1 & C.STATUS1_SLEEP) > 1 && mon.status2 & C.STATUS2_NIGHTMARE)
    || (mon.status2 & C.STATUS2_CURSED)
    || ((mon.status1 & C.STATUS1_TOXIC_COUNTER) > 0x600 && ability !== "ABILITY_POISONHEAL")
    || (mon.status1 & C.STATUS1_PSN_ANY && ability !== "ABILITY_POISONHEAL"
     && GetMonAbility(GetBankPartyData(a)) === "ABILITY_POISONHEAL")) { // Lost its Poison Heal
      trySwitch = true;
      urgent = true;
    }

    if (trySwitch && !WillTakeSignificantDamageFromEntryHazards(a, 4)) {
      if (AnnoyingSecondaryDamageSwitchCheck(GetMostSuitableMonToSwitchIntoByParty(party),
        GetMostSuitableMonToSwitchIntoFlags(), party, urgent)
      || AnnoyingSecondaryDamageSwitchCheck(GetSecondMostSuitableMonToSwitchIntoByParty(party),
        GetSecondMostSuitableMonToSwitchIntoFlags(), party, urgent))
        return true;
    }
  }

  return false;
}

function ShouldSwitchToAvoidDeathHelper(party: Pokemon[], bankDef: number, defMove: string, monId: number, switchFlags: number): boolean {
  const a = G.activeBattler;
  if (monId >= PARTY_SIZE) return false;

  const mon = party[monId];

  if (
    // A: the move won't affect it, and it outspeeds or walls.
    ((switchFlags & (C.SWITCHING_FLAG_OUTSPEEDS | C.SWITCHING_FLAG_WALLS_FOE | C.SWITCHING_FLAG_RESIST_ALL_MOVES))
     && (AI_TypeCalc(defMove, bankDef, a, mon) & C.MOVE_RESULT_NO_EFFECT))
    // B: walls (or outspeeds and KOs) and takes the hit fine.
    || (!(G.battleTypeFlags & C.BATTLE_TYPE_BENJAMIN_BUTTERFREE)
     && ((switchFlags & (C.SWITCHING_FLAG_WALLS_FOE | C.SWITCHING_FLAG_RESIST_ALL_MOVES))
      || (switchFlags & C.SWITCHING_FLAG_KO_FOE && switchFlags & C.SWITCHING_FLAG_OUTSPEEDS))
     && PredictedMoveWontDoTooMuchToMon(a, mon, bankDef, switchFlags))
    // C: the foe faints from contact damage and the new mon survives.
    || (PredictedMoveKOsSelfDueToContact(a, mon, bankDef) && PredictedMoveWontKOMon(a, mon, bankDef))
  )
    return emitSwitch(monId);

  return false;
}

function ShouldSwitchToAvoidDeath(party: Pokemon[]): boolean {
  const a = G.activeBattler;
  if (G.newBS.ai.switchingCooldown[a]) return false;

  if (G.battleMons[a].status2 & C.STATUS2_DESTINY_BOND) return false;

  if (IS_SINGLE_BATTLE() && toU32(G.ai.aiFlags) > C.AI_SCRIPT_CHECK_BAD_MOVE) {
    const bankDef = FOE(a);
    const atkMove = IsValidMovePrediction(a, bankDef);
    const defMove = IsValidMovePrediction(bankDef, a);

    if (G.battleMons[a].status1 & C.STATUS1_PARALYSIS && G.battleMons[a].hp < idiv(G.battleMons[a].maxHP, 3)) {
      const ability = ABILITY(a);
      if (ability !== "ABILITY_QUICKFEET" && ability !== "ABILITY_NATURALCURE") return false;
    }

    // Radical Red: Phoenix Down stays in while its revive is unused (per rr-calc). Not modelled: whether it was
    // used already; like rr-calc, it is taken as unused.
    if (RADICAL_RED() && ABILITY(a) === "ABILITY_PHOENIXDOWN") return false;

    // Aegislash should King's Shield instead.
    if ((SPECIES(a) === "SPECIES_AEGISLASH" || SPECIES(a) === "SPECIES_AEGISLASH_BLADE")
    && G.disableStructs[a].protectUses === 0
    && defMove !== "MOVE_NONE"
    && CheckContact(defMove, bankDef, a)
    && RealPhysicalMoveInMoveset(bankDef)
    && ABILITY(a) === "ABILITY_STANCECHANGE"
    && MoveInMoveset("MOVE_KINGSSHIELD", a))
      return false;

    if (defMove !== "MOVE_NONE"
    && (atkMove === "MOVE_NONE" || !MoveWouldHitFirst(atkMove, a, bankDef))
    && (!IS_BEHIND_SUBSTITUTE(a) || !MoveBlockedBySubstitute(defMove, bankDef, a))
    && MoveKnocksOutXHits(defMove, bankDef, a, 1)
    && !WillTakeSignificantDamageFromEntryHazards(a, 3)
    && (GetHealthPercentage(a) > 20 || GetMostSuitableMonToSwitchIntoScore() >= C.SWITCHING_SCORE_MAX)) {
      const bestMonId = GetMostSuitableMonToSwitchIntoByParty(party);
      const secondBestMonId = GetSecondMostSuitableMonToSwitchIntoByParty(party);
      if (ShouldSwitchToAvoidDeathHelper(party, bankDef, defMove, bestMonId, GetMostSuitableMonToSwitchIntoFlags())
      || ShouldSwitchToAvoidDeathHelper(party, bankDef, defMove, secondBestMonId, GetSecondMostSuitableMonToSwitchIntoFlags()))
        return true;

      const side = SIDE(a);
      const { battlerIn1, battlerIn2 } = LoadBattlersAndFoes();

      for (let i = 0; i < PARTY_SIZE; ++i) {
        const species = species2(party[i]);
        if (SPECIES_CANT_BATTLE(species)
        || party[i].hp === 0
        || i === bestMonId
        || i === secondBestMonId
        || i === G.battlerPartyIndexes[battlerIn1]
        || i === G.battlerPartyIndexes[battlerIn2]
        || i === G.battleStruct.monToSwitchIntoId[battlerIn1]
        || i === G.battleStruct.monToSwitchIntoId[battlerIn2])
          continue;

        if (ShouldSwitchToAvoidDeathHelper(party, bankDef, defMove, i, G.newBS.ai.monIdToSwitchIntoFlags[side][i]))
          return true;
      }
    }
  }

  return false;
}

/** u8 species: the C stores SPECIES() in a u8 here. */
const speciesU8 = (species: string) => speciesById(speciesId(species) & 0xff);

function ShouldSwitchIfWonderGuard(party: Pokemon[], firstId: number, lastId: number): boolean {
  const a = G.activeBattler;
  const opposingBattler = FOE(a);

  if (IS_DOUBLE_BATTLE()) return false;
  if (ABILITY(opposingBattler) !== "ABILITY_WONDERGUARD") return false;
  if (WillFaintFromSecondaryDamage(opposingBattler)) return false;

  // Does the mon out already have a way to hurt (or wear down) the Wonder Guard mon?
  const bankAtk = a;
  const bankDef = opposingBattler;
  const moveLimitations = CheckMoveLimitations(bankAtk, 0, AdjustMoveLimitationFlagsForAI(bankAtk));
  const psnCheck = () => CanBePoisoned(bankDef, bankAtk, true);
  const brnCheck = () => CanBeBurned(bankDef, bankAtk, true);

  for (let i = 0; i < MAX_MON_MOVES; ++i) {
    const move = GetBattleMonMove(a, i);
    if (move === "MOVE_NONE") break;

    if (gBitTable(i) & moveLimitations) continue;

    if (gSpecialMoveFlags(move).gMoldBreakerMoves) return false;

    if (SPLIT(move) !== C.SPLIT_STATUS) {
      const atkAbility = GetAIAbility(bankAtk, bankDef, move);
      if (IsMoldBreakerAbility(atkAbility)) return false;

      const moveFlags = AI_SpecialTypeCalc(move, bankAtk, bankDef);
      if (moveFlags & C.MOVE_RESULT_SUPER_EFFECTIVE) return false;
    } else if (!MoveBlockedBySubstitute(move, bankAtk, bankDef)) {
      switch (gBattleMoves(move).effect) {
        case "EFFECT_SLEEP":
        case "EFFECT_YAWN":
          if (CanBePutToSleep(bankDef, bankAtk, true)) return false; // The sleep must stick
          break;
        case "EFFECT_ROAR":
          if (HasMonToSwitchTo(bankDef)) return false;
          break;
        case "EFFECT_TOXIC":
        case "EFFECT_POISON":
          if (psnCheck()) return false;
          break;
        case "EFFECT_WILL_O_WISP":
          if (brnCheck()) return false;
          break;
        case "EFFECT_CONFUSE":
        case "EFFECT_SWAGGER":
        case "EFFECT_FLATTER":
          if (CanBeConfused(bankDef, bankAtk, true)) return false;
          break;
        case "EFFECT_PARALYZE":
          if (CanBeParalyzed(bankDef, bankAtk, true)) return false;
          break;
        case "EFFECT_LEECH_SEED":
          if (!IsOfType(bankDef, "Grass")) return false;
          break;
        case "EFFECT_NIGHTMARE":
          if (G.battleMons[bankDef].status1 & C.STATUS_SLEEP) return false;
          break;
        case "EFFECT_CURSE":
          if (IsOfType(bankAtk, "Ghost")) return false;
          break;
        case "EFFECT_SPIKES":
          switch (move) {
            case "MOVE_STEALTHROCK":
              if (G.sideTimers[SIDE(bankDef)].srAmount === 0) return false;
              break;
            case "MOVE_TOXICSPIKES":
              if (G.sideTimers[SIDE(bankDef)].tspikesAmount < 2) return false;
              break;
            case "MOVE_STICKYWEB":
              if (G.sideTimers[SIDE(bankDef)].stickyWeb === 0) return false;
              break;
            default: // Spikes
              if (G.sideTimers[SIDE(bankDef)].spikesAmount < 3) return false;
              break;
          }
          break;
        case "EFFECT_PERISH_SONG":
          if (!(G.statuses3[bankDef] & C.STATUS3_PERISH_SONG)) return false;
          break;
        case "EFFECT_SANDSTORM":
          if (SandstormHurts(bankDef)) return false;
          break;
        case "EFFECT_HAIL":
          if (HailHurts(bankDef)) return false;
          break;
        case "EFFECT_BATON_PASS":
        case "EFFECT_TELEPORT":
          return false;
        case "EFFECT_MEMENTO":
          if (SPLIT(move) === C.SPLIT_STATUS) return false;
          break;
        case "EFFECT_TRICK":
          if (move === "MOVE_TRICK") {
            // Quirk: the species are kept in u8 variables (truncated) before the item checks.
            const atkSpecies = speciesU8(SPECIES(bankAtk));
            const defSpecies = speciesU8(SPECIES(bankDef));

            if (CanTransferItem(atkSpecies, ITEM(bankAtk))
            && CanTransferItem(atkSpecies, ITEM(bankDef))
            && CanTransferItem(defSpecies, ITEM(bankAtk))
            && CanTransferItem(defSpecies, ITEM(bankDef))
            && !(G.newBS.corrodedItems[SIDE(bankAtk)] & gBitTable(G.battlerPartyIndexes[bankAtk]))
            && !(G.newBS.corrodedItems[SIDE(bankDef)] & gBitTable(G.battlerPartyIndexes[bankDef]))) {
              switch (ITEM_EFFECT(bankAtk)) {
                case "HOLD_EFFECT_TOXIC_ORB":
                  if (psnCheck()) return false;
                  break;
                case "HOLD_EFFECT_FLAME_ORB":
                  if (brnCheck()) return false;
                  break;
                case "HOLD_EFFECT_BLACK_SLUDGE":
                  if (!IsOfType(bankDef, "Poison")) return false;
                  break;
                case "HOLD_EFFECT_STICKY_BARB":
                  return false;
              }
            }
          }
          break;
        case "EFFECT_WISH":
          if (G.wishFutureKnock.wishCounter[bankAtk] === 0) return false;
          break;
        case "EFFECT_SKILL_SWAP":
          if (move !== "MOVE_SKILLSWAP") return false;
          break;
        case "EFFECT_TYPE_CHANGES":
          switch (move) {
            case "MOVE_TRICKORTREAT":
              if (!IsOfType(bankDef, "Ghost")) return false;
              break;
            case "MOVE_FORESTSCURSE":
              if (!IsOfType(bankDef, "Grass")) return false;
              break;
          }
          break;
        case "EFFECT_TEAM_EFFECTS":
          switch (move) {
            case "MOVE_TAILWIND":
              if (BankSideHasTailwind(bankAtk)) return false;
              break;
            case "MOVE_LUCKYCHANT":
              if (G.newBS.LuckyChantTimers[SIDE(bankAtk)] === 0) return false;
              break;
          }
          break;
      }
    }
  }

  const battlerIn1 = a;

  // Find a party member with a super-effective move.
  for (let i = firstId; i < lastId; ++i) {
    if (party[i].hp === 0
    || party[i].species === "SPECIES_NONE"
    || party[i].isEgg
    || i === G.battlerPartyIndexes[battlerIn1]
    || i === G.battleStruct.monToSwitchIntoId[battlerIn1])
      continue;

    for (let j = 0; j < MAX_MON_MOVES; j++) {
      const move = party[i].moves[j];
      if (move === "MOVE_NONE" || SPLIT(move) === C.SPLIT_STATUS) continue;

      const moveFlags = toU8(TypeCalc(move, a, opposingBattler, party[i]));
      if (moveFlags & C.MOVE_RESULT_SUPER_EFFECTIVE) return emitSwitch(i);
    }
  }

  return false;
}

function ShouldSwitchWhenOffensiveStatsAreLow(party: Pokemon[]): boolean {
  const a = G.activeBattler;
  if (G.newBS.ai.switchingCooldown[a]) return false;

  const fightingClass = GetBankFightingStyle(a);
  const minStage = C.OFFENSIVE_STAT_MIN_NUM;

  if (!IsDynamaxed(a)
  && IsClassDamager(fightingClass)
  && (STAT_STAGE(a, STAT_ATK) <= minStage
   || STAT_STAGE(a, STAT_SPATK) <= minStage
   || STAT_STAGE(a, STAT_ACC) <= minStage)) {
    const moveLimitations = CheckMoveLimitations(a, 0, 0xff);
    const { foe1, foe2 } = LoadBattlersAndFoes();

    if (IsValidMovePrediction(a, foe1) === "MOVE_HEARTSWAP") return false; // Will trade the drops away
    else if (IS_DOUBLE_BATTLE() && IsValidMovePrediction(a, foe2) === "MOVE_HEARTSWAP") return false;

    let hasPhysicalMove = false, hasSpecialMove = false;
    for (let i = 0; i < MAX_MON_MOVES; ++i) {
      const move = GetBattleMonMove(a, i);
      if (move === "MOVE_NONE") break;

      if (!(gBitTable(i) & moveLimitations) && gBattleMoves(move).power !== 0) {
        const split = CalcMoveSplit(move, a, foe1);
        if (split === C.SPLIT_PHYSICAL) {
          if (gBattleMoves(move).effect !== "EFFECT_COUNTER" && move !== "MOVE_BODYPRESS" && move !== "MOVE_FOULPLAY")
            hasPhysicalMove = true;
        } else if (split === C.SPLIT_SPECIAL) {
          if (gBattleMoves(move).effect !== "EFFECT_MIRROR_COAT") hasSpecialMove = true;
        }
      }
    }

    let cleared: boolean;
    if (STAT_STAGE(a, STAT_ATK) <= minStage && hasPhysicalMove && !hasSpecialMove) cleared = true;
    else if (STAT_STAGE(a, STAT_SPATK) <= minStage && hasSpecialMove && !hasPhysicalMove) cleared = true;
    else if (STAT_STAGE(a, STAT_ATK) <= minStage && STAT_STAGE(a, STAT_SPATK) <= minStage
    && hasPhysicalMove && hasSpecialMove) cleared = true;
    else if (STAT_STAGE(a, STAT_ACC) <= minStage
    && AllMovesInMovesetWithAccuracyLessThan(a, foe1, 70, true)
    && (!IS_DOUBLE_BATTLE() || AllMovesInMovesetWithAccuracyLessThan(a, foe2, 70, true))
    && !IsClassStall(fightingClass)) cleared = true;
    else cleared = false;
    if (!cleared) return false;

    const willPivot = !IS_DOUBLE_BATTLE() && FastPivotingMoveInMovesetThatAffects(a, foe1);

    if ((!CanKnockOut(foe1, a) && !(IS_DOUBLE_BATTLE() && CanKnockOut(foe2, a)))
    || STAT_STAGE(a, STAT_ACC) <= minStage) {
      const bestMonId = GetMostSuitableMonToSwitchIntoByParty(party);
      const switchFlags = GetMostSuitableMonToSwitchIntoFlags();

      if (switchFlags & (C.SWITCHING_FLAG_WALLS_FOE | C.SWITCHING_FLAG_RESIST_ALL_MOVES)
      || (IS_SINGLE_BATTLE() && switchFlags & C.SWITCHING_FLAG_OUTSPEEDS
       && PredictedMoveWontDoTooMuchToMon(a, partyMon(party, bestMonId), foe1, switchFlags))) {
        ConfirmAISwitch(bestMonId, willPivot);
        return true;
      }
    }
  }

  return false;
}

function ShouldSaveSweeperForLaterHelper(party: Pokemon[], bestMonId: number, switchFlags: number, foe: number, willPivot: boolean): boolean {
  if (bestMonId >= PARTY_SIZE) return false;

  const a = G.activeBattler;
  const wantedFlags = C.SWITCHING_FLAG_OUTSPEEDS | C.SWITCHING_FLAG_KO_FOE;
  const mon = party[bestMonId];

  if ((wantedFlags === (switchFlags & wantedFlags) && PredictedMoveWontDoTooMuchToMon(a, mon, foe, switchFlags))
  || (PredictedMoveKOsSelfDueToContact(a, mon, foe) && PredictedMoveWontKOMon(a, mon, foe))) {
    ConfirmAISwitch(bestMonId, willPivot);
    return true;
  }
  return false;
}

function ShouldSaveChoiceSweeper(monId: number, switchFlags: number, party: Pokemon[]): boolean {
  if (monId >= PARTY_SIZE) return false;

  const wantedFlags = C.SWITCHING_FLAG_OUTSPEEDS | C.SWITCHING_FLAG_KO_FOE;

  if (switchFlags & C.SWITCHING_FLAG_FAINTS_FROM_FOE) {
    // Sack it: it couldn't outspeed and KO anyway.
    if (!(switchFlags & wantedFlags)) return emitSwitch(monId);
  } else if (PredictedMoveWontDoTooMuchToMon(G.activeBattler, party[monId], FOE(G.activeBattler), switchFlags))
    return emitSwitch(monId);

  return false;
}

/** A damager that can't KO now (or will be Faked Out) switches to a mon that can, to come back later. */
function ShouldSaveSweeperForLater(party: Pokemon[]): boolean {
  const a = G.activeBattler;
  if (G.newBS.ai.switchingCooldown[a]) return false;

  let ability: string;
  const foe = FOE(a);
  const foeMovePrediction = IsValidMovePrediction(foe, a);
  let randVal = 0;

  if (IS_SINGLE_BATTLE()
  && toU32(G.ai.aiFlags) > C.AI_SCRIPT_CHECK_BAD_MOVE
  // Radical Red isn't built with UNBOUND (no difficulty check) and has FROSTBITE (no frozen check).
  && (RADICAL_RED() || AISaveSweeperForLaterDifficultyCheck())
  && !IsDynamaxed(a)
  && (RADICAL_RED() || !(G.battleMons[a].status1 & C.STATUS1_FREEZE))
  && (!(G.battleMons[a].status1 & C.STATUS1_PARALYSIS)
   || ((ability = ABILITY(a)) === "ABILITY_QUICKFEET" || ability === "ABILITY_GUTS"))
  && IsClassDamager(GetBankFightingStyle(a))
  && (
    // A: can't KO right now
    !CanKnockOut(a, foe)
    // B: could KO, but Fake Out will flinch it for a lot of damage first
    || (foeMovePrediction === "MOVE_FAKEOUT"
     && CanBeFlinched(a, foe,
       IsTargetAbilityIgnored(ABILITY(a), ABILITY(foe), foeMovePrediction) ? "ABILITY_NONE" : ABILITY(a),
       foeMovePrediction)
     && toU32(GetFinalAIMoveDamage(foeMovePrediction, foe, a, 1, null)) >= idiv(G.battleMons[a].maxHP, 2))
  )
  && (!IS_BEHIND_SUBSTITUTE(a) || DamagingMoveThaCanBreakThroughSubstituteInMoveset(foe, a))
  && !WillTakeSignificantDamageFromEntryHazards(a, 4)
  && !(IsTrapped(foe, true) && IsTakingSecondaryDamage(foe, true))
  && (
    // A: the foe will KO it and healing doesn't help
    (CanKnockOut(foe, a) && !CanHealFirstToPreventKnockOut(a, foe))
    // B: no reason to stay in
    || (!AnyUsefulOffseniveStatIsRaised(a)
     && STAT_STAGE(a, STAT_EVASION) < 6 + 3
     && !(IsTakingSecondaryDamage(foe, true) && IsTrapped(foe, true))
     && !OffensiveSetupMoveInMoveset(a, foe)
     && (
       // B1: the new mon can KO
       (GetMostSuitableMonToSwitchIntoFlags() & C.SWITCHING_FLAG_KO_FOE) !== 0
       // B2: half the time (bit 0); if it can 2HKO, only when bit 1 is also set
       || (((randVal = G.rng.mod(4)) & 1) !== 0
        && (!Can2HKO(a, foe) || (randVal & 2) !== 0)
        && !ResistsAllMoves(foe, a)
        && !IsStrongestMoveHPDrainingMove(a, foe))
     ))
  )) {
    const movePrediction = IsValidMovePrediction(a, foe);
    if ((movePrediction === "MOVE_FAKEOUT" && CanFlinch(foe, ABILITY(foe)))
    || gBattleMoves(movePrediction).effect === "EFFECT_PROTECT")
      return false; // Use the move first, then switch

    const willPivot = FastPivotingMoveInMovesetThatAffects(a, foe);

    if (CanKnockOut(foe, a)) {
      // Destiny Bond active (or about to be): stay and take the foe down.
      if (MoveWouldHitFirst(movePrediction, a, foe)) {
        if (gBattleMoves(movePrediction).effect === "EFFECT_DESTINY_BOND") return false;
      } else {
        if (G.battleMons[a].status2 & C.STATUS2_DESTINY_BOND) return false;
      }

      const bestMonId = GetMostSuitableMonToSwitchIntoByParty(party);
      const switchFlags = GetMostSuitableMonToSwitchIntoFlags();
      if (ShouldSaveSweeperForLaterHelper(party, bestMonId, switchFlags, foe, willPivot)) return true;

      const secondBestMonId = GetSecondMostSuitableMonToSwitchIntoByParty(party);
      const secondBestSwitchFlags = GetSecondMostSuitableMonToSwitchIntoFlags();
      if (ShouldSaveSweeperForLaterHelper(party, secondBestMonId, secondBestSwitchFlags, foe, willPivot)) return true;

      // Worth breaking a Choice lock?
      if (CHOICED_MOVE(a) !== "MOVE_NONE" && CanBeChoiceLocked(a)) {
        const backupChoiceMove = CHOICED_MOVE(a);
        G.battleStruct.choicedMove[a] = "MOVE_NONE";
        const strongestMove = CalcStrongestMove(a, foe, false);
        G.battleStruct.choicedMove[a] = backupChoiceMove;

        if (toU32(GetFinalAIMoveDamage(strongestMove, a, foe, 1, null)) >= G.battleMons[foe].hp
        && MoveWouldHitFirst(strongestMove, a, foe)) {
          if (ShouldSaveChoiceSweeper(bestMonId, switchFlags, party)
          || ShouldSaveChoiceSweeper(secondBestMonId, secondBestSwitchFlags, party))
            return true;
        }
      }
    }

    if (SwitchToBestResistMon(party, willPivot, foe)) return true;
  }

  return false;
}

// ---------- The best mon to switch into ----------

/** GetMostSuitableMonToSwitchInto: the best party slot for the active battler (PARTY_SIZE if none). */
export function GetMostSuitableMonToSwitchInto(): number {
  const { party } = LoadPartyRange(G.activeBattler);
  return GetMostSuitableMonToSwitchIntoByParty(party);
}

/** The best switch-in, skipping one already picked for the partner. */
export function GetMostSuitableMonToSwitchIntoByParty(party: Pokemon[]): number {
  const a = G.activeBattler;
  const { battlerIn1, battlerIn2 } = LoadBattlersAndFoes();

  CalcMostSuitableMonSwitchIfNecessary();
  const option1 = G.newBS.ai.bestMonIdToSwitchInto[a][0];
  const option2 = G.newBS.ai.bestMonIdToSwitchInto[a][1];

  if (option1 === PARTY_SIZE || partyMon(party, option1).hp === 0) {
    // Quirk: recalculates, but still answers with the stale option1 / option2 read above.
    CalcMostSuitableMonToSwitchInto();
    G.newBS.ai.calculatedAISwitchings[a] = 1;
    if (!BankSideHasTwoTrainers(a)) G.newBS.ai.calculatedAISwitchings[PARTNER(a)] = 1;
  }

  if (option1 === G.battleStruct.monToSwitchIntoId[battlerIn1]
  || option1 === G.battleStruct.monToSwitchIntoId[battlerIn2])
    return option2;

  return option1;
}

export function GetSecondMostSuitableMonToSwitchInto(): number {
  const { party } = LoadPartyRange(G.activeBattler);
  return GetSecondMostSuitableMonToSwitchIntoByParty(party);
}

export function GetSecondMostSuitableMonToSwitchIntoByParty(party: Pokemon[]): number {
  const a = G.activeBattler;
  const { battlerIn1, battlerIn2 } = LoadBattlersAndFoes();

  CalcMostSuitableMonSwitchIfNecessary();
  const option2 = G.newBS.ai.bestMonIdToSwitchInto[a][1];

  if (option2 === PARTY_SIZE
  || option2 === G.battleStruct.monToSwitchIntoId[battlerIn1]
  || option2 === G.battleStruct.monToSwitchIntoId[battlerIn2]
  || partyMon(party, option2).hp === 0)
    return PARTY_SIZE;

  return option2;
}

export function GetMostSuitableMonToSwitchIntoScore(): number {
  const a = G.activeBattler;
  const { battlerIn1, battlerIn2 } = LoadBattlersAndFoes();

  CalcMostSuitableMonSwitchIfNecessary();
  const option1 = G.newBS.ai.bestMonIdToSwitchInto[a][0];

  if (option1 === G.battleStruct.monToSwitchIntoId[battlerIn1]
  || option1 === G.battleStruct.monToSwitchIntoId[battlerIn2])
    return G.newBS.ai.bestMonIdToSwitchIntoScores[a][1];

  return G.newBS.ai.bestMonIdToSwitchIntoScores[a][0];
}

export function GetMostSuitableMonToSwitchIntoFlags(): number {
  const a = G.activeBattler;
  const { battlerIn1, battlerIn2 } = LoadBattlersAndFoes();

  CalcMostSuitableMonSwitchIfNecessary();
  const option1 = G.newBS.ai.bestMonIdToSwitchInto[a][0];

  if (option1 === G.battleStruct.monToSwitchIntoId[battlerIn1]
  || option1 === G.battleStruct.monToSwitchIntoId[battlerIn2])
    return G.newBS.ai.bestMonIdToSwitchIntoFlags[a][1];

  return G.newBS.ai.bestMonIdToSwitchIntoFlags[a][0];
}

export function GetSecondMostSuitableMonToSwitchIntoFlags(): number {
  const a = G.activeBattler;
  const { battlerIn1, battlerIn2 } = LoadBattlersAndFoes();

  CalcMostSuitableMonSwitchIfNecessary();
  const option2 = G.newBS.ai.bestMonIdToSwitchInto[a][1];

  if (option2 === G.battleStruct.monToSwitchIntoId[battlerIn1]
  || option2 === G.battleStruct.monToSwitchIntoId[battlerIn2])
    return 0;

  return G.newBS.ai.bestMonIdToSwitchIntoFlags[a][1];
}

/** Runs the ranking once per battler (and its partner, when one trainer controls both) until the cache is reset. */
function CalcMostSuitableMonSwitchIfNecessary(): void {
  const a = G.activeBattler;
  if (!G.newBS.ai.calculatedAISwitchings[a] && BATTLER_ALIVE(a)) {
    CalcMostSuitableMonToSwitchInto();
    G.newBS.ai.calculatedAISwitchings[a] = 1;
    if (!BankSideHasTwoTrainers(a)) G.newBS.ai.calculatedAISwitchings[PARTNER(a)] = 1;
  }
}

/** Adds a move to a usable-moves list: priority moves go to the front, the others to the back. */
function addMoveSorted(moves: string[], isPriority: boolean[], numUsableMoves: number, move: string, priority: boolean): number {
  if (priority) {
    for (let m = numUsableMoves; m > 0; --m) {
      moves[m] = moves[m - 1];
      isPriority[m] = isPriority[m - 1];
    }
    moves[0] = move;
    isPriority[0] = true;
  } else {
    isPriority[numUsableMoves] = false;
    moves[numUsableMoves] = move;
  }
  return numUsableMoves + 1;
}

/**
 * CalcMostSuitableMonToSwitchInto: scores every party member that could come in and caches the best two.
 * Per foe on the field: +14 outspeeds, +31 KOs (+8 more for a sure revenge kill: Moxie-like / trapping ability,
 * a priority KO, Fell Stinger / Pursuit KO), else +2 if it can 2HKO; then defensively: KO'd by a foe move (−39 if
 * slower, −15 if faster but can't KO), −1 if a move 2HKOs it, +17 if no move does even normal damage (resists
 * all), else +2 if its defenses beat the foe's attacking stats (walls). A hazard remover / Toxic Spikes absorber
 * replaces a best mon that neither resists everything nor outspeeds-and-KOs.
 */
export function CalcMostSuitableMonToSwitchInto(): number {
  const a = G.activeBattler;
  let bestMonId: number, secondBestMonId: number;
  let lastValidMon = PARTY_SIZE;
  let secondLastValidMon = PARTY_SIZE;
  const scores: number[] = Array(PARTY_SIZE).fill(0); // s16
  const flags: number[] = Array(PARTY_SIZE).fill(0); // u8
  const canNegateToxicSpikes: boolean[] = Array(PARTY_SIZE).fill(false);
  const canRemoveHazards: boolean[] = Array(PARTY_SIZE).fill(false);

  if (G.battleStruct.monToSwitchIntoId[a] !== PARTY_SIZE) return G.battleStruct.monToSwitchIntoId[a];

  const { battlerIn1, battlerIn2, foe1, foe2 } = LoadBattlersAndFoes();
  const { party, firstId, lastId } = LoadPartyRange(a);

  let count = 0;
  for (let i = firstId; i < lastId; ++i) {
    if (party[i].species !== "SPECIES_NONE"
    && !party[i].isEgg
    && party[i].hp > 0
    && G.battlerPartyIndexes[battlerIn1] !== i
    && G.battlerPartyIndexes[battlerIn2] !== i
    && i !== G.battleStruct.monToSwitchIntoId[battlerIn1]
    && i !== G.battleStruct.monToSwitchIntoId[battlerIn2])
      ++count;
  }

  if (count === 0) {
    ResetBestMonToSwitchInto(a);
    return PARTY_SIZE;
  }

  bestMonId = PARTY_SIZE;
  secondBestMonId = PARTY_SIZE;
  const smartAI = () => toU32(G.ai.aiFlags) > C.AI_SCRIPT_CHECK_BAD_MOVE;

  for (let i = firstId; i < lastId; ++i) {
    const consideredMon = party[i];

    if (!(consideredMon.species !== "SPECIES_NONE"
    && consideredMon.hp > 0
    && !consideredMon.isEgg
    // (FROSTBITE in Radical Red: frostbite doesn't count.)
    && (!(consideredMon.condition & (C.STATUS1_SLEEP | (RADICAL_RED() ? 0 : C.STATUS1_FREEZE))) || consideredMon.condition === 1) // Awake, or waking up
    && i !== G.battlerPartyIndexes[battlerIn1]
    && i !== G.battlerPartyIndexes[battlerIn2]
    && i !== G.battleStruct.monToSwitchIntoId[battlerIn1]
    && i !== G.battleStruct.monToSwitchIntoId[battlerIn2]))
      continue;

    const foes = [foe1, foe2];
    const moveLimitations = CheckMoveLimitationsFromParty(consideredMon, 0, 0xff);
    let ability = GetMonAbilityAfterTrace(consideredMon, foe1);
    ability = TryReplaceImposterAbility(ability, a);
    const speed = toU32(SpeedCalcMon(SIDE(a), consideredMon));
    const isOneFoeOnField = IS_SINGLE_BATTLE() || ViableMonCountFromBank(foe1) === 1;
    secondLastValidMon = lastValidMon;
    lastValidMon = i;
    canNegateToxicSpikes[i] = IsMonOfType(consideredMon, "Poison") && !!CheckMonGrounding(consideredMon);

    if (WillFaintFromEntryHazards(consideredMon, SIDE(a))) continue;

    const damageData = emptyDamageCalc();
    damageData.bankAtk = a;
    damageData.monAtk = consideredMon;
    PopulateDamageCalcStructWithBaseAttackerData(damageData);
    const passiveRecovery = GetMonPassiveRecovery(consideredMon, a) | 0; // s32
    const wishRecovery = toU16(GetWishHPRecovery(a, false));

    let skipToNextMon = false;
    for (let j = 0; j < idiv(G.battlersCount, 2); ++j) {
      const foe = foes[j];

      if (!(BATTLER_ALIVE(foe) && (j === 0 || foes[0] !== foes[j]))) continue; // Each foe once

      let typeEffectiveness = 0;
      let isWeakToMove = false;
      let faintsFromMove = false;
      let isNormalEffectiveness = 0; // How many foe moves do normal damage

      damageData.bankDef = foe;
      PopulateDamageCalcStructWithBaseDefenderData(damageData);

      // Speed
      if (speed >= SpeedCalc(foe)) {
        scores[i] += C.SWITCHING_INCREASE_OUTSPEEDS;
        flags[i] |= C.SWITCHING_FLAG_OUTSPEEDS;
      }

      // Offense
      if (CanKnockOutFromParty(consideredMon, foe, damageData)) {
        scores[i] += C.SWITCHING_INCREASE_KO_FOE;
        flags[i] |= C.SWITCHING_FLAG_KO_FOE;

        if (IsMoxieAbility(ability) || IsTrappedByAbility(foe, ability)) {
          scores[i] += C.SWITCHING_INCREASE_REVENGE_KILL;
          flags[i] |= C.SWITCHING_FLAG_REVENGE_KILL;
        } else {
          let numUsableMoves = 0;
          const moves: string[] = [];
          const isPriority: boolean[] = [];

          for (let k = 0; k < MAX_MON_MOVES; ++k) {
            let move: string, movePriority: number;
            if (gBitTable(k) & moveLimitations) continue;

            if (damageData.atkImposter) {
              move = GetBattleMonMove(damageData.atkImposterBank, k);
              movePriority = PriorityCalc(damageData.atkImposterBank, C.ACTION_USE_MOVE, move);
            } else {
              move = consideredMon.moves[k];
              movePriority = PriorityCalcMon(consideredMon, move);
            }

            numUsableMoves = addMoveSorted(moves, isPriority, numUsableMoves, move, movePriority > 0);
          }

          for (let k = 0; k < numUsableMoves; ++k) {
            const move = moves[k];

            if (gBattleMoves(move).effect === "EFFECT_RAPID_SPIN" // Also Defog
            && G.sideStatuses[SIDE(a)] & C.SIDE_STATUS_SPIKES) {
              if (IS_SINGLE_BATTLE()) canRemoveHazards[i] = ViableMonCountFromBank(a) >= 2;
              else canRemoveHazards[i] = ViableMonCountFromBank(a) >= 3;
            }

            if (SPLIT(move) !== C.SPLIT_STATUS
            && isPriority[k]
            && MoveKnocksOutFromParty(move, consideredMon, foe, damageData)) { // Priority KO
              scores[i] += C.SWITCHING_INCREASE_REVENGE_KILL;
              flags[i] |= C.SWITCHING_FLAG_REVENGE_KILL;

              if (!(flags[i] & C.SWITCHING_FLAG_OUTSPEEDS)) { // Counts as outspeeding
                scores[i] += C.SWITCHING_INCREASE_OUTSPEEDS;
                flags[i] |= C.SWITCHING_FLAG_OUTSPEEDS;
              }
              break;
            } else if (move === "MOVE_FELLSTINGER" || move === "MOVE_PURSUIT") {
              if (MoveKnocksOutFromParty(move, consideredMon, foe, damageData)) {
                scores[i] += C.SWITCHING_INCREASE_REVENGE_KILL;
                flags[i] |= C.SWITCHING_FLAG_REVENGE_KILL;
                break;
              }
            }
          }
        }
      } else {
        let hasUsableMove = false;

        for (let k = 0; k < MAX_MON_MOVES; ++k) {
          if (gBitTable(k) & moveLimitations) continue;

          const move = damageData.atkImposter ? GetBattleMonMove(damageData.atkImposterBank, k) : consideredMon.moves[k];

          hasUsableMove = true;

          if (gBattleMoves(move).effect === "EFFECT_RAPID_SPIN"
          && G.sideStatuses[SIDE(a)] & C.SIDE_STATUS_SPIKES) {
            if (!IS_DOUBLE_BATTLE()) canRemoveHazards[i] = ViableMonCountFromBank(a) >= 2;
            else canRemoveHazards[i] = ViableMonCountFromBank(a) >= 3;
          }

          if (move !== "MOVE_NONE"
          && SPLIT(move) !== C.SPLIT_STATUS
          && G.newBS.ai.monMaxDamage[SIDE(a)][i][foe] >= idiv(G.battleMons[foe].hp, 2)) { // 2HKO
            scores[i] += C.SWITCHING_INCREASE_CAN_2HKO;
            flags[i] |= C.SWITCHING_FLAG_CAN_2HKO;
            break;
          }
        }

        if (!hasUsableMove) {
          scores[i] = -1; // Bad idea
          skipToNextMon = true;
          break;
        }
      }

      // Defense
      const moves: string[] = [];
      const isPriority: boolean[] = [];
      let numUsableMoves = 0;
      let physMoveInMoveset = false;
      let specMoveInMoveset = false;
      const foeMoveLimitations = CheckMoveLimitations(foe, 0, 0xff);
      const foeDamageData = emptyDamageCalc();
      foeDamageData.bankAtk = foe;
      foeDamageData.bankDef = a; // For the side
      foeDamageData.monDef = consideredMon;
      PopulateDamageCalcStructWithBaseAttackerData(foeDamageData);
      PopulateDamageCalcStructWithBaseDefenderData(foeDamageData);

      let hpOnSwitchIn = consideredMon.hp - GetMonEntryHazardDamage(consideredMon, SIDE(a));
      if (hpOnSwitchIn < 0) hpOnSwitchIn = 0;
      foeDamageData.defHP = hpOnSwitchIn;

      for (let k = 0; k < MAX_MON_MOVES; ++k) {
        const move = GetBattleMonMove(foe, k);
        if (move === "MOVE_NONE") break;

        if (G.battleMons[foe].status2 & C.STATUS2_MULTIPLETURNS
        && MoveInMoveset(G.lockedMoves[foe], foe)
        && move !== G.lockedMoves[foe])
          continue; // Only the locked move

        if (!(gBitTable(k) & foeMoveLimitations)) {
          const split = CalcMoveSplit(move, foe, foe);
          if (split === C.SPLIT_PHYSICAL) physMoveInMoveset = true;
          else if (split === C.SPLIT_SPECIAL) specMoveInMoveset = true;
          else continue; // Status move

          numUsableMoves = addMoveSorted(moves, isPriority, numUsableMoves, move,
            PriorityCalc(foe, C.ACTION_USE_MOVE, move) > 0);
        }
      }

      for (let k = 0; k < numUsableMoves; ++k) {
        const move = moves[k];

        if (isOneFoeOnField && smartAI()) { // Damage calcs: smart trainers only
          let firstHitDmg: number, otherHitsDmg: number;
          firstHitDmg = otherHitsDmg = toU32(AI_CalcMonDefDmg(foe, a, move, consideredMon, foeDamageData));

          if (IsAffectedByDisguse(foeDamageData.defAbility, foeDamageData.defSpecies, foeDamageData.moveSplit)) {
            if (foeDamageData.defAbility === "ABILITY_DISGUISE") firstHitDmg = idiv(foeDamageData.defMaxHP, 8);
            else firstHitDmg = 0; // Ice Face
          } else if (firstHitDmg >= toU16(hpOnSwitchIn)) {
            faintsFromMove = true;

            // Slower to a priority KO: not really outspeeding.
            if (flags[i] & C.SWITCHING_FLAG_OUTSPEEDS
            && isPriority[k]
            && (G.terrainType !== C.PSYCHIC_TERRAIN || !CheckMonGrounding(consideredMon)))
              flags[i] &= ~C.SWITCHING_FLAG_OUTSPEEDS & 0xff;
            // Quirk: this can also strip an "outspeeds" that came from the mon's own priority KO (see above).

            break; // Priority moves come first, so one hit is enough
          }

          if (IsMonDamageHalvedDueToFullHP(consideredMon, foeDamageData.defAbility, move, foeDamageData.atkAbility))
            otherHitsDmg = toU32(otherHitsDmg * 2); // Multiscale only halves the first hit

          const adjustedHP = MathMin(hpOnSwitchIn + wishRecovery, consideredMon.maxHP) | 0; // With Wish, up to max HP
          if (adjustedHP + passiveRecovery <= ((firstHitDmg + otherHitsDmg) | 0)) {
            isWeakToMove = true; // 2HKO
          } else if (adjustedHP + passiveRecovery * 2 <= ((firstHitDmg + otherHitsDmg * 2) | 0)) {
            ++isNormalEffectiveness; // 3HKO
          }
        } else { // Type matchups only (doubles, or regular trainers)
          typeEffectiveness = toU8(AI_TypeCalc(move, foe, a, consideredMon));

          if (typeEffectiveness & C.MOVE_RESULT_SUPER_EFFECTIVE) {
            isWeakToMove = true;
            break;
          } else if (typeEffectiveness === 0) ++isNormalEffectiveness;
        }
      }

      let weakToMoveDecrement = false;
      if (faintsFromMove) {
        if (IS_DOUBLE_BATTLE()) weakToMoveDecrement = true;
        else if (!(flags[i] & C.SWITCHING_FLAG_OUTSPEEDS)) { // Slower
          flags[i] |= C.SWITCHING_FLAG_FAINTS_FROM_FOE;
          if (scores[i] >= C.SWITCHING_DECREASE_FAINTS_FROM_FOE) scores[i] -= C.SWITCHING_DECREASE_FAINTS_FROM_FOE;
          else scores[i] = 0;
        } else if (!(flags[i] & C.SWITCHING_FLAG_KO_FOE)) { // Faster but can't KO
          if (scores[i] >= C.SWITCHING_DECREASE_FAINTS_FROM_FOE_BUT_OUTSPEEDS)
            scores[i] -= C.SWITCHING_DECREASE_FAINTS_FROM_FOE_BUT_OUTSPEEDS;
          else scores[i] = 0;
        } else weakToMoveDecrement = true; // Faster and KOs
      } else if (isWeakToMove) weakToMoveDecrement = true;
      else if (!isNormalEffectiveness) { // Resists everything
        scores[i] += C.SWITCHING_INCREASE_RESIST_ALL_MOVES;
        flags[i] |= C.SWITCHING_FLAG_RESIST_ALL_MOVES;
      } else {
        let cantWall = false;
        const attack = APPLY_STAT_MOD(G.battleMons[foe].attack, G.battleMons[foe], STAT_ATK);
        const spAttack = APPLY_STAT_MOD(G.battleMons[foe].spAttack, G.battleMons[foe], STAT_SPATK);

        if (physMoveInMoveset && consideredMon.defense <= attack) cantWall = true;
        else if (specMoveInMoveset && consideredMon.spDefense <= spAttack) cantWall = true;

        if (!cantWall) {
          scores[i] += C.SWITCHING_INCREASE_WALLS_FOE;
          flags[i] |= C.SWITCHING_FLAG_WALLS_FOE;
        }
      }

      if (weakToMoveDecrement) {
        if (scores[i] >= C.SWITCHING_DECREASE_WEAK_TO_MOVE) scores[i] -= C.SWITCHING_DECREASE_WEAK_TO_MOVE;
        else scores[i] = 0;
      }
      scores[i] = toS16(scores[i]);
    }

    if (skipToNextMon) continue;

    const neitherFaints = (other: number) =>
      !(flags[other] & C.SWITCHING_FLAG_FAINTS_FROM_FOE) && !(flags[i] & C.SWITCHING_FLAG_FAINTS_FROM_FOE);

    if (scores[i] >= C.SWITCHING_SCORE_MAX * (isOneFoeOnField ? 1 : 2) && canRemoveHazards[i]) { // Perfect
      secondBestMonId = bestMonId;
      bestMonId = i;
    } else if (bestMonId === PARTY_SIZE
    || scores[i] > scores[bestMonId]
    || (scores[i] === scores[bestMonId]
     && flags[bestMonId] & C.SWITCHING_FLAG_FAINTS_FROM_FOE
     && !(flags[i] & C.SWITCHING_FLAG_FAINTS_FROM_FOE))
    || (scores[i] === scores[bestMonId] && neitherFaints(bestMonId) && G.rng.below(100, 50))) { // Coin flip on ties
      secondBestMonId = bestMonId;
      bestMonId = i;
    } else if (secondBestMonId === PARTY_SIZE
    || scores[i] > scores[secondBestMonId]
    || (scores[i] === scores[secondBestMonId]
     && flags[secondBestMonId] & C.SWITCHING_FLAG_FAINTS_FROM_FOE
     && !(flags[i] & C.SWITCHING_FLAG_FAINTS_FROM_FOE))
    || (scores[i] === scores[secondBestMonId] && neitherFaints(secondBestMonId) && G.rng.below(100, 50)))
      secondBestMonId = i;
  }

  const side = SIDE(a);
  for (let k = 0; k < PARTY_SIZE; ++k) {
    G.newBS.ai.monIdToSwitchIntoScores[side][k] = scores[k];
    G.newBS.ai.monIdToSwitchIntoFlags[side][k] = flags[k];
  }

  const ai = G.newBS.ai;
  // TODO(port): scores[PARTY_SIZE] / flags[PARTY_SIZE] (no second best) read past the C's stack arrays; modelled as 0.
  const scoreOf = (id: number) => scores[id] ?? 0;
  const flagsOf = (id: number) => flags[id] ?? 0;

  if (bestMonId !== PARTY_SIZE) {
    if (!(flags[bestMonId] & C.SWITCHING_FLAG_RESIST_ALL_MOVES)
    && (flags[bestMonId] & (C.SWITCHING_FLAG_KO_FOE | C.SWITCHING_FLAG_OUTSPEEDS)) !== (C.SWITCHING_FLAG_KO_FOE | C.SWITCHING_FLAG_OUTSPEEDS)) {
      const tSpikesActive = G.sideTimers[SIDE(a)].tspikesAmount > 0;
      for (let i = firstId; i < lastId; ++i) {
        if ((canRemoveHazards[i] && !(flags[i] & C.SWITCHING_FLAG_FAINTS_FROM_FOE)) || (tSpikesActive && canNegateToxicSpikes[i])) {
          // Quirk: these CAN_REMOVE_HAZARDS score/flag writes are overwritten right below (the score stored ends
          // up being the mon's own score).
          if (IS_DOUBLE_BATTLE()) {
            ai.bestMonIdToSwitchIntoScores[a][0] = C.SWITCHING_INCREASE_CAN_REMOVE_HAZARDS * 2;
            ai.bestMonIdToSwitchIntoFlags[a][0] = C.SWITCHING_FLAG_CAN_REMOVE_HAZARDS;
            if (!BankSideHasTwoTrainers(a)) {
              ai.bestMonIdToSwitchIntoScores[PARTNER(a)][0] = C.SWITCHING_INCREASE_CAN_REMOVE_HAZARDS * 2;
              ai.bestMonIdToSwitchIntoFlags[PARTNER(a)][0] = C.SWITCHING_FLAG_CAN_REMOVE_HAZARDS;
            }
          } else {
            ai.bestMonIdToSwitchIntoScores[a][0] = C.SWITCHING_INCREASE_CAN_REMOVE_HAZARDS;
            ai.bestMonIdToSwitchIntoFlags[a][0] = C.SWITCHING_FLAG_CAN_REMOVE_HAZARDS;
          }

          ai.bestMonIdToSwitchInto[a][0] = i;
          if (!BankSideHasTwoTrainers(a)) ai.bestMonIdToSwitchInto[PARTNER(a)][0] = i;

          secondBestMonId = bestMonId;
          bestMonId = i;
          break;
        }
      }
    }

    ai.bestMonIdToSwitchInto[a][0] = bestMonId;
    ai.bestMonIdToSwitchInto[a][1] = secondBestMonId;
    ai.bestMonIdToSwitchIntoScores[a][0] = scoreOf(bestMonId);
    ai.bestMonIdToSwitchIntoScores[a][1] = scoreOf(secondBestMonId);
    ai.bestMonIdToSwitchIntoFlags[a][0] = flagsOf(bestMonId);
    ai.bestMonIdToSwitchIntoFlags[a][1] = flagsOf(secondBestMonId);

    if (IS_DOUBLE_BATTLE() && !BankSideHasTwoTrainers(a)) {
      const p = PARTNER(a);
      ai.bestMonIdToSwitchInto[p][0] = bestMonId;
      ai.bestMonIdToSwitchInto[p][1] = secondBestMonId;
      ai.bestMonIdToSwitchIntoScores[p][0] = scoreOf(bestMonId);
      ai.bestMonIdToSwitchIntoScores[p][1] = scoreOf(secondBestMonId);
      ai.bestMonIdToSwitchIntoFlags[p][0] = flagsOf(bestMonId);
      ai.bestMonIdToSwitchIntoFlags[p][1] = flagsOf(secondBestMonId);
    }

    return bestMonId;
  }

  // Nothing ranked: fall back to the last mons checked.
  ai.bestMonIdToSwitchIntoScores[a][0] = 0;
  ai.bestMonIdToSwitchIntoFlags[a][0] = 0;
  ai.bestMonIdToSwitchInto[a][0] = lastValidMon;
  ai.bestMonIdToSwitchIntoScores[a][1] = 0;
  ai.bestMonIdToSwitchIntoFlags[a][1] = 0;
  ai.bestMonIdToSwitchInto[a][1] = secondLastValidMon;

  if (!BankSideHasTwoTrainers(a)) {
    const p = PARTNER(a);
    ai.bestMonIdToSwitchIntoScores[p][0] = 0;
    ai.bestMonIdToSwitchIntoFlags[p][0] = 0;
    ai.bestMonIdToSwitchInto[p][0] = lastValidMon;
    ai.bestMonIdToSwitchIntoScores[p][1] = 0;
    ai.bestMonIdToSwitchIntoFlags[p][1] = 0;
    ai.bestMonIdToSwitchInto[p][1] = secondLastValidMon;
  }

  return lastValidMon; // Still PARTY_SIZE only if every candidate is asleep / frozen
}

function ResetBestMonToSwitchIntoData(bank: number): void {
  const ai = G.newBS.ai;
  ai.bestMonIdToSwitchIntoScores[bank][0] = 0;
  ai.bestMonIdToSwitchIntoFlags[bank][0] = 0;
  ai.bestMonIdToSwitchInto[bank][0] = PARTY_SIZE;
  ai.bestMonIdToSwitchIntoScores[bank][1] = 0;
  ai.bestMonIdToSwitchIntoFlags[bank][1] = 0;
  ai.bestMonIdToSwitchInto[bank][1] = PARTY_SIZE;
  ai.monIdToSwitchIntoScores[SIDE(bank)].fill(0);
  ai.monIdToSwitchIntoFlags[SIDE(bank)].fill(0);
}

export function ResetBestMonToSwitchInto(bank: number): void {
  ResetBestMonToSwitchIntoData(bank);
  if (!BankSideHasTwoTrainers(bank)) ResetBestMonToSwitchIntoData(PARTNER(bank));
}

/** The second best becomes the best (after the best was sent in). */
function RemoveBestMonToSwitchIntoData(bank: number): void {
  const ai = G.newBS.ai;
  ai.bestMonIdToSwitchIntoScores[bank][0] = ai.bestMonIdToSwitchIntoScores[bank][1];
  ai.bestMonIdToSwitchIntoFlags[bank][0] = ai.bestMonIdToSwitchIntoFlags[bank][1];
  ai.bestMonIdToSwitchInto[bank][0] = ai.bestMonIdToSwitchInto[bank][1];

  ai.bestMonIdToSwitchIntoScores[bank][1] = 0;
  ai.bestMonIdToSwitchIntoFlags[bank][1] = 0;
  ai.bestMonIdToSwitchInto[bank][1] = PARTY_SIZE;
}

export function RemoveBestMonToSwitchInto(bank: number): void {
  RemoveBestMonToSwitchIntoData(bank);
  if (!BankSideHasTwoTrainers(bank)) RemoveBestMonToSwitchIntoData(PARTNER(bank));
}

// ---------- Shift switching (after the player's mon faints) ----------

function IsGoodIdeaToDoShiftSwitch(aiBank: number, playerBank: number): boolean {
  const switchFlags = GetMostSuitableMonToSwitchIntoFlags();

  if (!WillTakeSignificantDamageFromEntryHazards(aiBank, 2)) {
    if (OnlyBadMovesLeftInMoveset(aiBank, playerBank)) return true;

    if (!CanKnockOut(aiBank, playerBank)) {
      if (switchFlags & C.SWITCHING_FLAG_KO_FOE && switchFlags & (C.SWITCHING_FLAG_OUTSPEEDS | C.SWITCHING_FLAG_RESIST_ALL_MOVES))
        return true;
    }

    if (!Can2HKO(aiBank, playerBank)) {
      // Quirk: tests SWITCHING_INCREASE_CAN_2HKO (2, the RESIST_ALL_MOVES bit) instead of SWITCHING_FLAG_CAN_2HKO.
      if (switchFlags & C.SWITCHING_INCREASE_CAN_2HKO
      && switchFlags & C.SWITCHING_FLAG_OUTSPEEDS
      && !(switchFlags & C.SWITCHING_FLAG_FAINTS_FROM_FOE))
        return true;
    }

    if (SpeedCalc(aiBank) < SpeedCalc(playerBank)
    && CanKnockOut(playerBank, aiBank)
    && !PriorityMoveInMoveset(aiBank)) {
      if (switchFlags & C.SWITCHING_FLAG_KO_FOE
      && switchFlags & (C.SWITCHING_FLAG_OUTSPEEDS | C.SWITCHING_FLAG_RESIST_ALL_MOVES | C.SWITCHING_FLAG_WALLS_FOE))
        return true;

      if (switchFlags & C.SWITCHING_FLAG_RESIST_ALL_MOVES) return true;

      // Quirk: same constant mix-up as above.
      if (switchFlags & C.SWITCHING_INCREASE_CAN_2HKO
      && switchFlags & C.SWITCHING_FLAG_OUTSPEEDS
      && !(switchFlags & C.SWITCHING_FLAG_FAINTS_FROM_FOE))
        return true;
    }
  }

  return false;
}

/**
 * ShouldDoAIShiftSwitch: in Shift (Hard+) / Semi-Shift (Expert) battle style, after the player's mon faints, does
 * the AI switch its lead too? The C is a battle-script callback that sets gBattlescriptCurrInstr; here it returns
 * true when the AI shift-switches (the script continues), false otherwise (it also sets a 3-turn switching cooldown
 * when it decided not to). Sets G.activeBattler to the opponent's left battler like the C.
 */
export function ShouldDoAIShiftSwitch(): boolean {
  // Radical Red doesn't define VAR_GAME_DIFFICULTY, which compiles the whole check out: never a shift switch.
  if (RADICAL_RED()) return false;
  // TODO(port): MAPSEC_SS_MARINE isn't in C and GetCurrentRegionMapSectionId reads 0, so the S.S. Marine rule
  // never fires.
  const onSSMarine = C.MAPSEC_SS_MARINE !== undefined && GetCurrentRegionMapSectionId() === C.MAPSEC_SS_MARINE;
  if (G.battleTypeFlags & C.BATTLE_TYPE_TRAINER
  && !IS_DOUBLE_BATTLE()
  && BATTLER_ALIVE(GetBattlerAtPosition(C.B_POSITION_OPPONENT_LEFT))
  && G.bankFainted !== GetBattlerAtPosition(C.B_POSITION_OPPONENT_LEFT)
  && ((G.battleScripting.battleStyle === C.OPTIONS_BATTLE_STYLE_SHIFT && VarGet(C.VAR_GAME_DIFFICULTY) >= C.OPTIONS_HARD_DIFFICULTY)
   || (G.battleScripting.battleStyle === C.OPTIONS_BATTLE_STYLE_SEMI_SHIFT && VarGet(C.VAR_GAME_DIFFICULTY) >= C.OPTIONS_EXPERT_DIFFICULTY)
   || onSSMarine)) {
    G.activeBattler = GetBattlerAtPosition(C.B_POSITION_OPPONENT_LEFT);
    const foe = GetBattlerAtPosition(C.B_POSITION_PLAYER_LEFT);

    CalculateAIPredictions();
    if (IsGoodIdeaToDoShiftSwitch(G.activeBattler, foe)) {
      ClearCachedAIData();
      return true;
    }
    G.newBS.ai.switchingCooldown[G.activeBattler] = 3;
  }

  return false;
}
