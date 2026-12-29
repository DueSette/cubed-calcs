// ai_util.c, first half (AIRandom … ClearMovePredictionsOnBank): KO checks, the AI's damage caches, strongest-move
// picking, the doubles "killing score", accuracy / speed / secondary-damage helpers, and CAN_SWITCH_OUT from
// include/new/ai_util.h. The second half is util_b.ts, re-exported at the bottom: other files import from here.

import {
  G, C, MAX_MON_MOVES, MAX_BATTLERS_COUNT, PARTY_SIZE, NUM_BATTLE_SIDES, BIT_FLANK, B_SIDE_OPPONENT, MOVE_FFFF,
  ABILITY, SPECIES, ITEM, SIDE, PARTNER, FOE, STAT_STAGE, setStatStage, BATTLER_ALIVE, BATTLER_SEMI_INVULNERABLE,
  IS_DOUBLE_BATTLE, IS_SINGLE_BATTLE, ABILITY_ON_OPPOSING_FIELD, GetBattlerAtPosition, gBitTable, emptyDamageCalc,
  toS8, toU8, toU16, toU32, mulU32, idiv, udivsi, STAT_STAGE_MAX,
  RADICAL_RED,
} from "./state.ts";
import type { DamageCalc, Pokemon } from "./state.ts";
import { gBattleMoves, gBaseStats, gSpecialMoveFlags, gSpecialAbilityFlags } from "./data.ts";
import {
  Random, CheckMoveLimitations, CheckMoveLimitationsFromParty, PriorityCalc, PriorityCalcMon, BracketCalc,
  SpeedCalc, SpeedCalcMon, IsTrickRoomActive, CheckContact, CheckRecoil, CanBeChoiceLocked, CalcVisualBasePower,
  AI_SpecialTypeCalc, GetMoveTypeSpecial, GetMonMoveTypeSpecial, IsOfType, IsMonOfType, AttacksThisTurn,
  AccuracyCalc, IsPlayerInControl, ViableMonCountFromBankLoadPartyRange, CountAliveMonsInBattle, GetBaseMoveTarget,
  SPLIT, IsZMove, IsAnyMaxMove, CanBeConfused, AreDefensesHigherThanOffenses, IsSpringtideStormSpDefDown,
  MoveBlockedBySubstitute, MonMoveBlockedBySubstitute, NO_MOLD_BREAKERS, IsAffectedByDisguse, CalcMoveSplit,
  CalcMoveSplitFromParty, FindMovePositionInMoveset, FindMovePositionInMonMoveset, HasRaidShields,
  GetNumRaidShieldsUp, GetDynamaxHPBoost, IsDamageHalvedDueToFullHP, MathMin, MathMax, AI_CalcDmg,
  AI_CalcPartyDmg, TryAdjustDamageForRaidBoss, GetMonIdAndSideByMon, GetMonAbility, IsDynamaxed,
  PopulateDamageCalcStructWithBaseAttackerData, PopulateDamageCalcStructWithBaseDefenderData, APPLY_STAT_MOD,
  WEATHER_HAS_EFFECT, MoveInMoveset, IsAffectedByFocusSash, IsAffectedBySturdy, IsMoldBreakerAbility,
  TakesDamageFromSandstorm, TakesDamageFromHail, GetBaseMaxHP, GetBaseCurrentHP, GetBankPartyData,
  IsMonAffectedByHazards, CalcMonStealthRockDamage, CalcSteelsurgeDamagePartyMon, CalcSpikesDamagePartyMon,
  CanFlinch, LoadPartyRange, GetMaxMove, GetAbilityLocation, ImposterWorks, GetImposterBank, CheckSoundMove,
  WillPoltergeistFail, IsRaidBattle, CheckGrounding, CheckMonGrounding, CalculatePPWithBonus,
  DoesProtectionMoveBlockMove, GetMonItemEffect, ItemEffectIgnoresSunAndRain, ReplaceWithZMoveRuntime,
  GetMaxMoveByMove, CanBeTrapped, ITEM_EFFECT, IsTrappedByAbility, IsFairyLockActive, GetSandstormDamage,
  GetHailDamage, GetNightmareDamage, GetTrapDamage, GetLeechSeedDamage, GetPoisonDamage, GetBurnDamage, GetFrostbiteDamage,
  GetCurseDamage, GetSeaOfFireDamage, GetBadDreamsDamage, GetSplintersDamage, GetBadThoughtsDamage,
  GetGMaxVineLashDamage, GetGMaxWildfireDamage, GetGMaxCannonadeDamage, GetGMaxVolcalithDamage, IsConfused,
  CanNeverMakeContact, CanMonNeverMakeContact, BankHasRainbow, GetBankMegaFormAbility, IsMoxieAbility,
  GetMegaSpecies, ShouldReplaceTypesWithCamomons,
} from "./bridge.ts";
import {
  BadIdeaToMakeContactWith, TryReplaceMoveWithZMove, HasProtectionMoveInMoveset, BadIdeaToParalyze, BadIdeaToBurn,
  BadIdeaToFreeze, BadIdeaToPoison, GoodIdeaToLowerAttack, GoodIdeaToLowerDefense, GoodIdeaToLowerSpAtk,
  GoodIdeaToLowerSpDef, GoodIdeaToLowerSpeed, GoodIdeaToLowerAccuracy, GoodIdeaToLowerEvasion, IsValidMovePrediction,
  PhysicalMoveInMoveset, SpecialMoveInMoveset, MoveEffectInMoveset, StatusMoveInMoveset,
  DamagingPriorityMoveInMovesetThatAffects, AdjustMoveLimitationFlagsForAI,
} from "./util_b.ts";
import { GetAmountToRecoverBy } from "./advanced.ts";

// FROSTBITE and OLD_CONFUSION_CHANCE are off in src/config.h; REALLY_SMART_AI is on. ABILITY_IRONBARBS and
// ABILITY_QUEENLYMAJESTY aren't defined in Unbound (their slots were reused), so their #ifdef branches are dropped.

// ---------- include/new/ai_util.h ----------

/** CAN_SWITCH_OUT(bank): not trapped and has a Pokémon left to switch to. */
export function CAN_SWITCH_OUT(bank: number): boolean {
  return !IsTrapped(bank, true)
    && ((IS_SINGLE_BATTLE() && ViableMonCountFromBankLoadPartyRange(bank) >= 2)
      || (IS_DOUBLE_BATTLE() && ViableMonCountFromBankLoadPartyRange(bank) >= 3));
}

/** BANK_RAID_BOSS (include/new/dynamax.h). */
const BANK_RAID_BOSS = () => GetBattlerAtPosition(C.B_POSITION_OPPONENT_LEFT);

// ---------- Random ----------

/** AIRandom(): a u16. The game steps its own LCG (reseeded every frame) unless it's a mock battle; here every call is
 * an independent draw from G.rng. Don't reduce its result in callers: write `G.rng.below(n, k)` / `G.rng.mod(n)`
 * for `AIRandom() % n < k` / `AIRandom() % n` so the odds stay exact (PORTING.md). */
export function AIRandom(): number {
  if (G.battleTypeFlags & C.BATTLE_TYPE_MOCK_BATTLE) return Random();
  // Not modelled: the gNewBS->ai.randSeed LCG itself.
  return G.rng.mod(65536);
}

// ---------- KO checks ----------

export function CanKillAFoe(bank: number): boolean {
  const foe = FOE(bank);
  if (!(G.absentBattlerFlags & gBitTable(foe)) && CanKnockOut(bank, foe)) return true;

  if (G.battleTypeFlags & C.BATTLE_TYPE_DOUBLE && !(G.absentBattlerFlags & gBitTable(PARTNER(foe))))
    return CanKnockOut(bank, PARTNER(foe));

  return false;
}

export function CanKnockOut(bankAtk: number, bankDef: number): boolean {
  if (!BATTLER_ALIVE(bankAtk) || !BATTLER_ALIVE(bankDef) || IsBankIncapacitated(bankAtk)) return false;

  const ai = G.newBS.ai;
  if (ai.canKnockOut[bankAtk][bankDef] === 0xff) {
    if (ai.strongestMove[bankAtk][bankDef] === MOVE_FFFF)
      ai.strongestMove[bankAtk][bankDef] = CalcStrongestMove(bankAtk, bankDef, false);

    ai.canKnockOut[bankAtk][bankDef] = MoveKnocksOutXHits(ai.strongestMove[bankAtk][bankDef], bankAtk, bankDef, 1) ? 1 : 0;

    if (ai.canKnockOut[bankAtk][bankDef]) ai.can2HKO[bankAtk][bankDef] = 1; // a 1HKO is also a 2HKO
  }

  return ai.canKnockOut[bankAtk][bankDef] !== 0;
}

export function CanKnockOutWithFasterMove(bankAtk: number, bankDef: number, defMove: string): boolean {
  const isAsleep = IsBankAsleep(bankAtk);

  if (!BATTLER_ALIVE(bankAtk) || !BATTLER_ALIVE(bankDef) || IsBankIncapacitated(bankAtk)) return false;

  const moveLimitations = toU8(CheckMoveLimitations(bankAtk, 0, AdjustMoveLimitationFlagsForAI(bankAtk)));

  for (let i = 0; i < MAX_MON_MOVES; ++i) {
    const move = GetBattleMonMove(bankAtk, i);
    if (move === "MOVE_NONE") break;
    if (isAsleep && move !== "MOVE_SNORE") continue;

    if (!(gBitTable(i) & moveLimitations)) {
      if (MoveKnocksOutXHits(move, bankAtk, bankDef, 1) && MoveWouldHitBeforeOtherMove(move, bankAtk, defMove, bankDef))
        return true;
    }
  }

  return false;
}

export function Can2HKO(bankAtk: number, bankDef: number): boolean {
  const ai = G.newBS.ai;
  if (ai.can2HKO[bankAtk][bankDef] === 0xff) {
    if (ai.strongestMove[bankAtk][bankDef] === MOVE_FFFF)
      ai.strongestMove[bankAtk][bankDef] = CalcStrongestMove(bankAtk, bankDef, false);

    ai.can2HKO[bankAtk][bankDef] = MoveKnocksOutXHits(ai.strongestMove[bankAtk][bankDef], bankAtk, bankDef, 2) ? 1 : 0;
  }

  return ai.can2HKO[bankAtk][bankDef] !== 0;
}

export function GetCan2HKO(bankAtk: number, bankDef: number): boolean {
  const isAsleep = IsBankAsleep(bankAtk);

  if (IsBankIncapacitated(bankAtk) || G.absentBattlerFlags & (gBitTable(bankAtk) | gBitTable(bankDef))) return false;

  const moveLimitations = toU8(CheckMoveLimitations(bankAtk, 0, AdjustMoveLimitationFlagsForAI(bankAtk)));

  for (let i = 0; i < MAX_MON_MOVES; ++i) {
    const move = GetBattleMonMove(bankAtk, i);
    if (move === "MOVE_NONE") break;
    if (isAsleep && move !== "MOVE_SNORE") continue;

    if (!(gBitTable(i) & moveLimitations)) {
      if (MoveKnocksOutXHits(move, bankAtk, bankDef, 2)) return true;
    }
  }

  return false;
}

/** Could bankAtk still KO bankDef if bankDef healed healAmount first (or, with dealOneHitFirst, took one hit, healed,
 * got its end-of-turn recovery and chip damage)? bankDef's HP is changed temporarily and restored. */
export function CanKnockOutAfterHealing(bankAtk: number, bankDef: number, healAmount: number, numHits: number, dealOneHitFirst: boolean): boolean {
  const isAsleep = IsBankAsleep(bankAtk);

  if (IsBankIncapacitated(bankAtk) || G.absentBattlerFlags & (gBitTable(bankAtk) | gBitTable(bankDef))) return false;

  const moveLimitations = toU8(CheckMoveLimitations(bankAtk, 0, AdjustMoveLimitationFlagsForAI(bankAtk)));
  const def = G.battleMons[bankDef];
  const backupHp = def.hp;
  healAmount = toU16(healAmount);

  if (dealOneHitFirst) {
    for (let i = 0; i < MAX_MON_MOVES; ++i) {
      const move = GetBattleMonMove(bankAtk, i);
      if (move === "MOVE_NONE") break;
      if (isAsleep && move !== "MOVE_SNORE") continue;

      if (!(gBitTable(i) & moveLimitations)) {
        const dmg = CalcFinalAIMoveDamage(move, bankAtk, bankDef, 1, null);
        if (dmg >= backupHp) {
          def.hp = backupHp;
          return true; // doesn't survive the first hit
        }

        def.hp = toU16(backupHp - dmg + healAmount);
        def.hp = toU16(def.hp + GetAmountToRecoverBy(bankDef, 0, "MOVE_PROTECT")); // end-of-turn recovery
        const secondaryEffectDamage = GetSecondaryEffectDamage(bankDef);
        if (secondaryEffectDamage >= def.hp) def.hp = 0;
        else def.hp -= secondaryEffectDamage;
        def.hp = toU16(MathMin(def.hp, def.maxHP));

        if (CalculateMoveKnocksOutXHitsFresh(move, bankAtk, bankDef, numHits)) {
          def.hp = backupHp;
          return true;
        }
      }
    }
  } else {
    def.hp = toU16(MathMin(backupHp + healAmount, def.maxHP));

    for (let i = 0; i < MAX_MON_MOVES; ++i) {
      const move = GetBattleMonMove(bankAtk, i);
      if (move === "MOVE_NONE") break;
      if (isAsleep && move !== "MOVE_SNORE") continue;

      if (!(gBitTable(i) & moveLimitations)) {
        // Fresh: the cached damage was computed at the real HP.
        if (CalculateMoveKnocksOutXHitsFresh(move, bankAtk, bankDef, numHits)) {
          def.hp = backupHp;
          return true;
        }
      }
    }
  }

  def.hp = backupHp;
  return false;
}

export function CanKnockOutWithoutMove(ignoredMove: string, bankAtk: number, bankDef: number, ignoreFutureAttacks: boolean): boolean {
  const isAsleep = IsBankAsleep(bankAtk);

  if (IsBankIncapacitated(bankAtk) || G.absentBattlerFlags & (gBitTable(bankAtk) | gBitTable(bankDef))) return false;

  const moveLimitations = toU8(CheckMoveLimitations(bankAtk, 0, AdjustMoveLimitationFlagsForAI(bankAtk)));

  for (let i = 0; i < MAX_MON_MOVES; ++i) {
    const move = GetBattleMonMove(bankAtk, i);

    // Checked before the end-of-moveset test, as in the game.
    if (move === ignoredMove || (ignoreFutureAttacks && gBattleMoves(move).effect === "EFFECT_FUTURE_SIGHT")) continue;
    if (move === "MOVE_NONE") break;
    if (isAsleep && move !== "MOVE_SNORE") continue;

    if (!(gBitTable(i) & moveLimitations)) {
      if (MoveKnocksOutXHits(move, bankAtk, bankDef, 1)) return true;
    }
  }

  return false;
}

export function CanKnockOutWithChipDamage(bankAtk: number, bankDef: number): boolean {
  if (CanKnockOut(bankAtk, bankDef)) return true;

  const strongestMove = GetStrongestMove(bankAtk, bankDef);
  return toU32(GetFinalAIMoveDamage(strongestMove, bankAtk, bankDef, 1, null) + GetSecondaryEffectDamage(bankDef))
    >= G.battleMons[bankDef].hp;
}

export function Can2HKOWithChipDamage(bankAtk: number, bankDef: number): boolean {
  if (CanKnockOut(bankAtk, bankDef)) return true;

  const strongestMove = GetStrongestMove(bankAtk, bankDef);
  return toU32(GetFinalAIMoveDamage(strongestMove, bankAtk, bankDef, 2, null) + GetSecondaryEffectDamage(bankDef))
    >= G.battleMons[bankDef].hp;
}

/** Is checkMove one of the KOing moves (going first if checkGoingFirst) with the best accuracy (then priority,
 * Pursuit, contact) that bankAtk has? */
export function MoveKnocksOutPossiblyGoesFirstWithBestAccuracy(checkMove: string, bankAtk: number, bankDef: number, checkGoingFirst: boolean): boolean {
  if (RADICAL_RED()) return rrMoveKnocksOutPossiblyGoesFirstWithBestAccuracy(checkMove, bankAtk, bankDef, checkGoingFirst);
  let bestAcc = 0;
  let bestPriority = 0;
  let perfectMoves = 0;
  let goodMoves = 0;
  let bestMovePursuit = false;
  const moveLimitations = toU8(CheckMoveLimitations(bankAtk, 0, AdjustMoveLimitationFlagsForAI(bankAtk)));
  const badIdeaToMakeContact = BadIdeaToMakeContactWith(bankAtk, bankDef);
  const defCantSwitch = !CAN_SWITCH_OUT(bankDef);
  const playerIsAttacker = ShouldUseHumanLikelyMove(bankAtk, bankDef);
  // An AI battler counts as having switched before.
  const playerHasSwitchedBefore = !IsPlayerInControl(bankDef) || G.newBS.ai.playerSwitchedCount !== 0;
  let goodMoveThatDoesntMakeContact = false;
  let hasNonMultiHitMove = false;
  let perfectMoveThatDoesntMakeContact = false;

  for (let i = 0; i < MAX_MON_MOVES; ++i) {
    let currMove = GetBattleMonMove(bankAtk, i);
    if (currMove === "MOVE_NONE") break;

    currMove = TryReplaceMoveWithZMove(bankAtk, bankDef, currMove);

    if (!(gBitTable(i) & moveLimitations)) {
      if (MoveKnocksOutXHits(currMove, bankAtk, bankDef, 1)
        && (!checkGoingFirst
          || (MoveWouldHitFirst(currMove, bankAtk, bankDef) && gBattleMoves(currMove).effect !== "EFFECT_FUTURE_SIGHT"))) {
        const isEffectivePursuit = IsEffectivePursuit(currMove, defCantSwitch, playerHasSwitchedBefore);

        if (!playerIsAttacker && MoveWillHit(currMove, bankAtk, bankDef)) {
          // A sure hit (No Guard...): one of the best moves.
          perfectMoves |= gBitTable(i);
          perfectMoveThatDoesntMakeContact = !CheckContact(currMove, bankAtk, bankDef) || perfectMoveThatDoesntMakeContact;
          bestMovePursuit ||= isEffectivePursuit;
        } else if (perfectMoves === 0) {
          // A human player treats a sure hit like any 100%-accurate move.
          const currAcc = toU16(playerIsAttacker && MoveWillHit(currMove, bankAtk, bankDef) ? 100 : CalcAIAccuracy(currMove, bankAtk, bankDef));
          const currPriority = toS8(PriorityCalc(bankAtk, C.ACTION_USE_MOVE, currMove));

          const replaceAllMoves = () => {
            bestAcc = currAcc;
            bestPriority = currPriority;
            goodMoves = gBitTable(i);
            goodMoveThatDoesntMakeContact = !CheckContact(currMove, bankAtk, bankDef);
            hasNonMultiHitMove = gBattleMoves(currMove).effect !== "EFFECT_MULTI_HIT";
            bestMovePursuit = isEffectivePursuit;
          };

          if (goodMoves === 0 || (currAcc > bestAcc && bestAcc < 100)) {
            replaceAllMoves();
          } else if (currAcc === bestAcc || currAcc >= 100) {
            if (isEffectivePursuit || PriorityCalc(bankAtk, C.ACTION_USE_MOVE, currMove) > bestPriority) {
              if (isEffectivePursuit) {
                bestMovePursuit = true;
                replaceAllMoves();
              } else if (!bestMovePursuit) {
                // Pursuit stays the pick even against a higher-priority move.
                replaceAllMoves();
              }
            } else {
              goodMoves |= gBitTable(i);
              goodMoveThatDoesntMakeContact = !CheckContact(currMove, bankAtk, bankDef) || goodMoveThatDoesntMakeContact;
              hasNonMultiHitMove ||= gBattleMoves(currMove).effect !== "EFFECT_MULTI_HIT";
              bestMovePursuit = isEffectivePursuit;
            }
          }
        }
      }
    }
  }

  const moveIsContact = CheckContact(checkMove, bankAtk, bankDef);
  const movesToCheck = toU8(perfectMoves === 0 ? goodMoves : perfectMoves);
  const hasMoveThatDoesntMakeContact = perfectMoves === 0 ? goodMoveThatDoesntMakeContact : perfectMoveThatDoesntMakeContact;

  for (let i = 0; i < MAX_MON_MOVES; ++i) {
    // Compared against the original moveset (before any Z-Move replacement).
    if (movesToCheck & gBitTable(i) && G.battleMons[bankAtk].moves[i] === checkMove) {
      if (badIdeaToMakeContact && moveIsContact) {
        if (hasMoveThatDoesntMakeContact) continue;
        if (gBattleMoves(checkMove).effect === "EFFECT_MULTI_HIT" && hasNonMultiHitMove) continue;
      }
      return true;
    }
  }

  return false;
}

/** Radical Red's PriorityMoveInMoveset (per rr-calc): the highest priority level among the side's usable moves,
 * Extreme Speed 2, a Triage draining move 3, a +1 move (or a Blazing Soul Fire / Gale Wings Flying move at full HP) 1. */
function rrPriorityMoveInMoveset(bank: number): number {
  let best = 0;
  const moveLimitations = toU8(CheckMoveLimitations(bank, 0, 0xff));
  const fullHP = G.battleMons[bank].hp === G.battleMons[bank].maxHP;
  const ability = ABILITY(bank);
  for (let i = 0; i < MAX_MON_MOVES; ++i) {
    const move = GetBattleMonMove(bank, i);
    if (move === "MOVE_NONE") break;
    if (gBitTable(i) & moveLimitations) continue;
    const data = gBattleMoves(move);
    let p = 0;
    if (move === "MOVE_EXTREMESPEED") p = 2;
    else if (ability === "ABILITY_TRIAGE" && data.effect === "EFFECT_ABSORB") p = 3;
    else if (data.priority === 1 || (fullHP && ((ability === "ABILITY_BLAZINGSOUL" && data.type === "Fire")
      || (ability === "ABILITY_GALEWINGS" && data.type === "Flying")))) p = 1;
    best = Math.max(best, p);
  }
  return best;
}

/** Radical Red's older MoveKnocksOutPossiblyGoesFirstWithBestAccuracy (per rr-calc): the KOing moves with the best
 * accuracy; on a tie the new move joins them when its priority is no higher than the last one's, or when a plain
 * priority-0 move would already go first and its priority is below the foe's best priority; no Pursuit, contact or
 * multi-hit rules, and a human-like attacker isn't treated apart. */
function rrMoveKnocksOutPossiblyGoesFirstWithBestAccuracy(checkMove: string, bankAtk: number, bankDef: number, checkGoingFirst: boolean): boolean {
  const moveLimitations = toU8(CheckMoveLimitations(bankAtk, 0, AdjustMoveLimitationFlagsForAI(bankAtk)));
  let best = 0;
  let bestAcc = 0;
  let last = "MOVE_NONE";
  for (let i = 0; i < MAX_MON_MOVES; ++i) {
    let currMove = GetBattleMonMove(bankAtk, i);
    if (currMove === "MOVE_NONE") break;
    currMove = TryReplaceMoveWithZMove(bankAtk, bankDef, currMove);
    if (gBitTable(i) & moveLimitations) continue;
    let acc = toU16(CalcAIAccuracy(currMove, bankAtk, bankDef));
    if (acc === 0xffff) acc = 100;
    if (checkGoingFirst && !MoveWouldHitFirst(currMove, bankAtk, bankDef)) continue;
    if (!MoveKnocksOutXHits(currMove, bankAtk, bankDef, 1)) continue;
    if ((MoveWillHit(currMove, bankAtk, bankDef) && bestAcc <= 99) || acc > bestAcc) {
      best = gBitTable(i);
      bestAcc = acc;
      last = currMove;
    } else if (acc === bestAcc) {
      const mine = toS8(PriorityCalc(bankAtk, C.ACTION_USE_MOVE, currMove));
      if (mine <= toS8(PriorityCalc(bankAtk, C.ACTION_USE_MOVE, last))
        || (MoveWouldHitBeforeOtherMove("MOVE_TACKLE", bankAtk, IsValidMovePrediction(bankDef, bankAtk), bankDef)
          && mine < rrPriorityMoveInMoveset(bankDef)))
        best |= gBitTable(i);
      else best = gBitTable(i);
      last = currMove;
    }
  }
  for (let i = 0; i < MAX_MON_MOVES; ++i)
    if (best & gBitTable(i) && G.battleMons[bankAtk].moves[i] === checkMove) return true;
  return false;
}

export function HasMoveThatGoesFirstAndKnocksOut(bankAtk: number, bankDef: number): boolean {
  const moveLimitations = toU8(CheckMoveLimitations(bankAtk, 0, AdjustMoveLimitationFlagsForAI(bankAtk)));

  for (let i = 0; i < MAX_MON_MOVES; ++i) {
    const currMove = GetBattleMonMove(bankAtk, i);
    if (currMove === "MOVE_NONE") break;
    // Z-Moves aren't considered here (the game leaves the replacement commented out).

    if (!(gBitTable(i) & moveLimitations)) {
      if (MoveKnocksOutXHits(currMove, bankAtk, bankDef, 1) && MoveWouldHitFirst(currMove, bankAtk, bankDef)) return true;
    }
  }

  return false;
}

/** Is move bankAtk's weakest contact move among those with rising accuracy (used to hit a partner lightly)? */
export function IsWeakestContactMoveWithBestAccuracy(move: string, bankAtk: number, bankDef: number): boolean {
  let bestMoveIndex = 0xff;
  let bestAcc = 0;
  let bestDmg = 0xffffffff;
  const moveLimitations = toU8(CheckMoveLimitations(bankAtk, 0, AdjustMoveLimitationFlagsForAI(bankAtk)));

  const damageData = emptyDamageCalc();
  damageData.bankAtk = bankAtk;
  damageData.bankDef = bankDef;
  PopulateDamageCalcStructWithBaseAttackerData(damageData);
  PopulateDamageCalcStructWithBaseDefenderData(damageData);

  for (let i = 0; i < MAX_MON_MOVES; ++i) {
    const currMove = GetBattleMonMove(bankAtk, i);
    if (currMove === "MOVE_NONE") break;

    const moveEffect = gBattleMoves(currMove).effect;

    if (!(gBitTable(i) & moveLimitations)
      && CheckContact(currMove, bankAtk, bankDef)
      && moveEffect !== "EFFECT_RECHARGE"
      && moveEffect !== "EFFECT_COUNTER"
      && moveEffect !== "EFFECT_MIRROR_COAT"
      && moveEffect !== "EFFECT_BURN_UP"
      && moveEffect !== "EFFECT_FAKE_OUT"
      && moveEffect !== "EFFECT_SOLARBEAM"
      && moveEffect !== "EFFECT_SEMI_INVULNERABLE"
      && moveEffect !== "EFFECT_SKY_ATTACK"
      && moveEffect !== "EFFECT_RAZOR_WIND"
      && moveEffect !== "EFFECT_SKULL_BASH"
      && moveEffect !== "EFFECT_FUTURE_SIGHT"
      && moveEffect !== "EFFECT_0HKO") {
      const currAcc = toU16(MoveWillHit(currMove, bankAtk, bankDef) ? 101 : AccuracyCalc(currMove, bankAtk, bankDef));
      const dmg = GetFinalAIMoveDamage(currMove, bankAtk, bankDef, 1, damageData);

      if (dmg < bestDmg && currAcc > bestAcc) {
        bestAcc = currAcc;
        bestDmg = dmg;
        bestMoveIndex = i;
      }
    }
  }

  if (bestMoveIndex === 0xff) return false;
  return G.battleMons[bankAtk].moves[bestMoveIndex] === move;
}

/** Should the pick imitate a human player's choice (player attacking, or the foe can't escape anyway)? */
function ShouldUseHumanLikelyMove(bankAtk: number, bankDef: number): boolean {
  return IsPlayerInControl(bankAtk)
    || IsTrapped(bankDef, true)
    || ViableMonCountFromBankLoadPartyRange(bankDef) <= 1;
}

function CalcStrongestMoveGoesFirst(bankAtk: number, bankDef: number): string {
  let bestDmg = 0;
  let bestMove = "MOVE_NONE";
  const moveLimitations = toU8(CheckMoveLimitations(bankAtk, 0, AdjustMoveLimitationFlagsForAI(bankAtk)));
  const badIdeaToMakeContact = BadIdeaToMakeContactWith(bankAtk, bankDef);
  const takesRecoilDamage = ABILITY(bankAtk) !== "ABILITY_MAGICGUARD";
  const defCantSwitch = !CAN_SWITCH_OUT(bankDef);
  const playerHasSwitchedBefore = !IsPlayerInControl(bankDef) || G.newBS.ai.playerSwitchedCount !== 0;
  const playerIsAttacker = ShouldUseHumanLikelyMove(bankAtk, bankDef);
  const atkAbility = ABILITY(bankAtk);

  const damageData = emptyDamageCalc();
  damageData.bankAtk = bankAtk;
  damageData.bankDef = bankDef;
  PopulateDamageCalcStructWithBaseAttackerData(damageData);
  PopulateDamageCalcStructWithBaseDefenderData(damageData);

  for (let i = 0; i < MAX_MON_MOVES; ++i) {
    let currMove = GetBattleMonMove(bankAtk, i);
    if (currMove === "MOVE_NONE") break;

    currMove = TryReplaceMoveWithZMove(bankAtk, bankDef, currMove);

    if (AttacksThisTurn(bankAtk, currMove) === 1) continue; // charges first

    if (gBitTable(i) & moveLimitations) continue;

    const currDmg = GetFinalAIMoveDamage(currMove, bankAtk, bankDef, 1, damageData);

    if (!MoveWouldHitFirst(currMove, bankAtk, bankDef) || gBattleMoves(currMove).effect === "EFFECT_FUTURE_SIGHT") continue;

    if (currDmg > bestDmg) {
      bestDmg = currDmg;
      bestMove = currMove;
    } else if (currDmg === bestDmg) {
      // Quirk: the priorities are stored in u8s, so a negative priority compares as a big number (beats 0).
      const currPriority = toU8(PriorityCalc(bankAtk, C.ACTION_USE_MOVE, currMove));
      const bestPriority = toU8(PriorityCalc(bankAtk, C.ACTION_USE_MOVE, bestMove));

      if (currPriority > bestPriority) {
        bestMove = currMove;
      } else if (currPriority === bestPriority) {
        if (IsEffectivePursuit(currMove, defCantSwitch, playerHasSwitchedBefore)) {
          bestMove = currMove;
          continue;
        } else if (IsEffectivePursuit(bestMove, defCantSwitch, playerHasSwitchedBefore)) {
          continue;
        }

        const bestAcc = toU16(MoveWillHit(bestMove, bankAtk, bankDef) ? 100 : CalcAIAccuracy(bestMove, bankAtk, bankDef));
        const currAcc = toU16(MoveWillHit(currMove, bankAtk, bankDef) ? 100 : CalcAIAccuracy(currMove, bankAtk, bankDef));

        if (currAcc < bestAcc) continue;
        else if (currAcc > bestAcc && bestAcc < 100) {
          bestMove = currMove;
          continue;
        }

        if (!CanBeChoiceLocked(bankAtk)) {
          if (badIdeaToMakeContact) {
            const bestMoveContact = CheckContact(bestMove, bankAtk, bankDef);
            const currMoveContact = CheckContact(currMove, bankAtk, bankDef);

            if (bestMoveContact && !currMoveContact) {
              bestMove = currMove;
              continue;
            } else if (!bestMoveContact && currMoveContact) {
              continue;
            } else if (bestMoveContact && currMoveContact) {
              const bestMoveMultiHit = gBattleMoves(bestMove).effect === "EFFECT_MULTI_HIT";
              const currMoveMultiHit = gBattleMoves(currMove).effect === "EFFECT_MULTI_HIT";

              if (bestMoveMultiHit && !currMoveMultiHit) {
                bestMove = currMove;
                continue;
              } else if (!bestMoveMultiHit && currMoveMultiHit) {
                continue;
              }
            }
          }

          if (takesRecoilDamage) {
            const bestMoveRecoil = CheckRecoil(bestMove);
            const currMoveRecoil = CheckRecoil(currMove);

            if (bestMoveRecoil && !currMoveRecoil) {
              bestMove = currMove;
              continue;
            } else if (!bestMoveRecoil && currMoveRecoil) {
              continue;
            }
          }

          if (atkAbility !== "ABILITY_CONTRARY") {
            const bestMoveStatRecoil = IsStatRecoilMove(bestMove);
            const currMoveStatRecoil = IsStatRecoilMove(currMove);

            if (bestMoveStatRecoil && !currMoveStatRecoil) {
              bestMove = currMove;
              continue;
            } else if (!bestMoveStatRecoil && currMoveStatRecoil) {
              continue;
            }
          }

          if (playerIsAttacker) bestMove = PickMoveHumanLikelyToChoose(currMove, bestMove, bankAtk, bankDef);
          else if (G.rng.below(2, 1)) bestMove = currMove; // AIRandom() & 1
        } else if (currAcc === bestAcc || currAcc >= 100) {
          // Will be choice locked: the higher base power pays off over several turns.
          if (CalcVisualBasePower(bankAtk, 0, currMove, true) > CalcVisualBasePower(bankAtk, 0, bestMove, true))
            bestMove = currMove;
        }
      }
    }
  }

  return bestMove;
}

/** Of two equally good moves, the one a human player would more likely click. */
function PickMoveHumanLikelyToChoose(move1: string, move2: string, playerBank: number, aiBank: number): string {
  const ability = ABILITY(playerBank);

  // A useful secondary effect with a good chance.
  if (MoveHasUsefulSecondaryEffectToKOWith(move1) && CalcSecondaryEffectChance(playerBank, move1, ability) >= 50) {
    // Quirk: the second test looks at move1 again (always false here), so move1 wins only when move2 has no
    // useful secondary effect at all.
    if (!MoveHasUsefulSecondaryEffectToKOWith(move2) || CalcSecondaryEffectChance(playerBank, move1, ability) < 50)
      return move1;
  } else if (MoveHasUsefulSecondaryEffectToKOWith(move2) && CalcSecondaryEffectChance(playerBank, move2, ability) >= 50) {
    return move2;
  }

  // The move the player last landed on the AI.
  const lastLandedMove = G.lastLandedMoves[aiBank];
  if (move1 === lastLandedMove) return move1;
  else if (move2 === lastLandedMove) return move2;

  // Super effective beats not.
  const effectiveness1 = toU8(AI_SpecialTypeCalc(move1, playerBank, aiBank));
  const effectiveness2 = toU8(AI_SpecialTypeCalc(move2, playerBank, aiBank));

  if (effectiveness1 & C.MOVE_RESULT_SUPER_EFFECTIVE) {
    if (!(effectiveness2 & C.MOVE_RESULT_SUPER_EFFECTIVE)) return move1;
  } else if (effectiveness2 & C.MOVE_RESULT_SUPER_EFFECTIVE) {
    return move2;
  }

  // Not very effective loses.
  if (effectiveness1 & C.MOVE_RESULT_NOT_VERY_EFFECTIVE) {
    if (!(effectiveness2 & C.MOVE_RESULT_NOT_VERY_EFFECTIVE)) return move2;
  } else if (effectiveness2 & C.MOVE_RESULT_NOT_VERY_EFFECTIVE) {
    return move1;
  }

  // STAB.
  const typeMove1 = GetMoveTypeSpecial(playerBank, move1);
  const typeMove2 = GetMoveTypeSpecial(playerBank, move2);
  if (IsOfType(playerBank, typeMove1)) {
    if (!IsOfType(playerBank, typeMove2)) return move1;
  } else if (IsOfType(playerBank, typeMove2)) {
    return move2;
  }

  // Higher displayed base power.
  const power1 = toU16(CalcVisualBasePower(playerBank, aiBank, move1, false));
  const power2 = toU16(CalcVisualBasePower(playerBank, aiBank, move2, false));
  if (power1 > power2) return move1;
  else if (power2 > power1) return move2;

  // A coin flip.
  if (G.rng.below(2, 1)) return move1; // AIRandom() & 1
  return move2;
}

export function StrongestMoveGoesFirst(currentMove: string, bankAtk: number, bankDef: number): boolean {
  const ai = G.newBS.ai;
  if (ai.strongestMoveGoesFirst[bankAtk][bankDef] === MOVE_FFFF)
    ai.strongestMoveGoesFirst[bankAtk][bankDef] = CalcStrongestMoveGoesFirst(bankAtk, bankDef);

  return ai.strongestMoveGoesFirst[bankAtk][bankDef] === currentMove;
}

export function CanKnockOutFromParty(monAtk: Pokemon, bankDef: number, damageData: DamageCalc | null): boolean {
  const isAsleep = (monAtk.condition & C.STATUS_SLEEP) !== 0;
  const imposter = damageData !== null && damageData.atkImposter;

  if (G.absentBattlerFlags & gBitTable(bankDef)) return false;

  const moveLimitations = toU8(CheckMoveLimitationsFromParty(monAtk, 0, 0xff));

  for (let i = 0; i < MAX_MON_MOVES; ++i) {
    const move = imposter ? GetBattleMonMove(damageData!.atkImposterBank, i) : monAtk.moves[i];
    if (move === "MOVE_NONE") break;
    if (isAsleep && move !== "MOVE_SNORE") continue;

    if (!(gBitTable(i) & moveLimitations)) {
      if (MoveKnocksOutFromParty(move, monAtk, bankDef, damageData)) return true;
    }
  }

  return false;
}

// ---------- Doubles killing score ----------

// Score per target for a move: +4 for hitting a foe, +2 more for a KO (-2 back if it has Destiny Bond), +1 if it's
// the strongest move, -3 for hitting the partner; weak hits count less when two foes are left.

/** Fills bestMoveScores (indexed by battler: bankDef, bankDefPartner, bankAtkPartner) with the scores of bankAtk's
 * best spread/single-target move and returns that move (the C's `u16* bestMove` out-parameter). */
export function UpdateBestDoubleKillingMoveScore(bankAtk: number, bankDef: number, bankAtkPartner: number, bankDefPartner: number, bestMoveScores: number[]): { bestMove: string } {
  const moveScores: number[][] = Array.from({ length: MAX_MON_MOVES }, () => Array(MAX_BATTLERS_COUNT).fill(0));
  const turnedToZMove: string[] = Array(MAX_MON_MOVES).fill("MOVE_NONE");
  const addScore = (i: number, bank: number, amount: number) => {
    moveScores[i][bank] = toS8(moveScores[i][bank] + amount);
  };

  let partnerMove = "MOVE_NONE";
  const partnerTarget = toU16(G.battleStruct.moveTarget[bankAtkPartner]);
  if (G.chosenMovesByBanks[bankAtkPartner] !== "MOVE_NONE") partnerMove = GetAIChosenMove(bankAtkPartner, partnerTarget);

  const moveLimitations = toU8(CheckMoveLimitations(bankAtk, 0, 0xff));

  const foes = [bankDef, bankDefPartner];
  const foeAlive = [BATTLER_ALIVE(bankDef), BATTLER_ALIVE(bankDefPartner)];
  const partnerHandling = [false, false];
  const foesAlive = toU8(CountAliveMonsInBattle(C.BATTLE_ALIVE_DEF_SIDE, bankAtk, bankDef));

  // 75% of the time the AI minds a foe's Wide Guard this turn.
  // The game rolls first; we roll only when a foe has Wide Guard, since the roll matters only then (same odds, far
  // fewer combinations to enumerate).
  let foeHasWideGuard = false;
  for (let j = 0; j < foes.length; ++j) {
    if (foeAlive[j] && HasProtectionMoveInMoveset(foes[j], C.CHECK_WIDE_GUARD) && !IsBankIncapacitated(foes[j])) {
      foeHasWideGuard = true;
      break;
    }
  }
  if (foeHasWideGuard) foeHasWideGuard = G.rng.below(100, 75);

  // Foes the partner is already going to KO don't count.
  let partnerHitsBothFoes = false;
  const partnerWillAttack = !IsBankIncapacitated(bankAtkPartner) && partnerMove !== "MOVE_NONE";
  const partnerWillUseDamagingMove = partnerWillAttack && SPLIT(partnerMove) !== C.SPLIT_STATUS;
  const half = G.battlersCount >> 1;

  if (partnerWillAttack && foesAlive >= 2) {
    partnerHitsBothFoes = partnerMove !== "MOVE_NONE" && (GetBaseMoveTarget(partnerMove, bankAtkPartner) & C.MOVE_TARGET_SPREAD) !== 0;

    if (!partnerHitsBothFoes) {
      if (partnerTarget !== bankAtkPartner && MoveKnocksOutXHits(partnerMove, bankAtkPartner, partnerTarget, 1)) {
        for (let j = 0; j < half; ++j) if (partnerTarget === foes[j]) partnerHandling[j] = true;
      }
    } else {
      for (let j = 0; j < half; ++j) {
        if (MoveKnocksOutXHits(partnerMove, bankAtkPartner, foes[j], 1)) partnerHandling[j] = true;
      }

      if (partnerHandling[0] && partnerHandling[1] && PriorityCalc(bankAtkPartner, C.ACTION_USE_MOVE, partnerMove) <= 0) {
        // A slow partner might not get there first: keep bankDef as a single target.
        const partnerSpeed = SpeedCalc(bankAtkPartner);
        if (partnerSpeed < SpeedCalc(foes[0]) || partnerSpeed < SpeedCalc(foes[1])) partnerHandling[0] = false;
      }
    }
  }

  const damageDatas: DamageCalc[] = [emptyDamageCalc(), emptyDamageCalc()];
  for (let j = 0; j < half; ++j) {
    if (foeAlive[j] && !partnerHandling[j]) {
      const damageData = damageDatas[j];
      damageData.bankAtk = bankAtk;
      damageData.bankDef = foes[j];
      PopulateDamageCalcStructWithBaseAttackerData(damageData);
      PopulateDamageCalcStructWithBaseDefenderData(damageData);
    }
  }

  for (let i = 0; i < MAX_MON_MOVES; ++i) {
    let move = GetBattleMonMove(bankAtk, i);
    if (move === "MOVE_NONE") break;
    if (SPLIT(move) === C.SPLIT_STATUS) continue;

    move = TryReplaceMoveWithZMove(bankAtk, bankDef, move);
    if (IsZMove(move) || IsAnyMaxMove(move)) turnedToZMove[i] = move;

    if (gBitTable(i) & moveLimitations) continue;

    const moveTarget = toU8(GetBaseMoveTarget(move, bankAtk));
    if (foeHasWideGuard && moveTarget & C.MOVE_TARGET_SPREAD) continue; // treat the spread move as useless

    for (let j = 0; j < half; ++j) {
      const currTarget = foes[j];

      // Only a spread move reaches the second foe.
      if (!(foeAlive[j] && (j === 0 || moveTarget & C.MOVE_TARGET_SPREAD) && !partnerHandling[j])) continue;

      const dmg = GetFinalAIMoveDamage(move, bankAtk, currTarget, 1, damageDatas[j]);
      if (dmg <= 0) continue;

      addScore(i, currTarget, C.DOUBLES_INCREASE_HIT_FOE);

      // Super Fang after the partner already hit the same target is worth less.
      if (gBattleMoves(move).effect === "EFFECT_SUPER_FANG"
        && partnerWillUseDamagingMove
        && (partnerTarget === currTarget || partnerHitsBothFoes)
        && MoveWouldHitBeforeOtherMove(partnerMove, bankAtkPartner, move, bankAtk))
        addScore(i, currTarget, -2);

      if (MoveKnocksOutXHits(move, bankAtk, currTarget, 1)) {
        addScore(i, currTarget, C.DOUBLES_INCREASE_KO_FOE);
        if (G.battleMons[currTarget].status2 & C.STATUS2_DESTINY_BOND) addScore(i, currTarget, -C.DOUBLES_DECREASE_DESTINY_BOND);
      } else if (IsStrongestMove(move, bankAtk, currTarget)) {
        addScore(i, currTarget, C.DOUBLES_INCREASE_STRONGEST_MOVE);
      } else {
        // Effects that are worth it even when the hit is weak.
        const calc = () => CalcSecondaryEffectChance(bankAtk, move, ABILITY(bankAtk)) >= 50;
        const spDefCheck = () => calc() && GoodIdeaToLowerSpDef(currTarget, bankAtk, move);
        let usefulEffect: boolean;
        switch (gBattleMoves(move).effect) {
          case "EFFECT_FLINCH_HIT":
            usefulEffect = MoveWouldHitFirst(move, bankAtk, currTarget);
            break;
          case "EFFECT_PARALYZE_HIT":
            usefulEffect = calc() && !BadIdeaToParalyze(currTarget, bankAtk);
            break;
          case "EFFECT_BURN_HIT":
            usefulEffect = calc() && !BadIdeaToBurn(currTarget, bankAtk);
            break;
          case "EFFECT_FREEZE_HIT":
            usefulEffect = calc() && !BadIdeaToFreeze(currTarget, bankAtk);
            break;
          case "EFFECT_POISON_HIT":
          case "EFFECT_BAD_POISON_HIT":
            usefulEffect = calc() && !BadIdeaToPoison(currTarget, bankAtk);
            break;
          case "EFFECT_ATTACK_DOWN_HIT":
            usefulEffect = calc() && GoodIdeaToLowerAttack(currTarget, bankAtk, move);
            break;
          case "EFFECT_DEFENSE_DOWN_HIT":
            usefulEffect = calc() && GoodIdeaToLowerDefense(currTarget, bankAtk, move);
            break;
          case "EFFECT_SPECIAL_ATTACK_DOWN_HIT":
            usefulEffect = calc() && GoodIdeaToLowerSpAtk(currTarget, bankAtk, move);
            break;
          case "EFFECT_SPECIAL_DEFENSE_DOWN_HIT":
          case "EFFECT_SPECIAL_DEFENSE_DOWN_2_HIT":
            usefulEffect = spDefCheck();
            break;
          case "EFFECT_SPEED_DOWN_HIT":
            usefulEffect = calc() && GoodIdeaToLowerSpeed(currTarget, bankAtk, move, 1);
            break;
          case "EFFECT_ACCURACY_DOWN_HIT":
            usefulEffect = calc() && GoodIdeaToLowerAccuracy(currTarget, bankAtk, move);
            break;
          case "EFFECT_EVASION_DOWN_HIT":
            usefulEffect = calc() && GoodIdeaToLowerEvasion(currTarget, bankAtk, move);
            break;
          case "EFFECT_CONFUSE_HIT":
            usefulEffect = calc() && CanBeConfused(currTarget, bankAtk, true);
            break;
          case "EFFECT_HIGHER_OFFENSES_DEFENSES_UP_HIT":
            // Defensive boosts alone don't count.
            usefulEffect = !AreDefensesHigherThanOffenses(bankAtk) && calc();
            break;
          case "EFFECT_SPEED_UP_1_HIT":
          case "EFFECT_ATTACK_UP_HIT":
          case "EFFECT_SPECIAL_ATTACK_UP_HIT":
            usefulEffect = calc();
            break;
          case "EFFECT_SPRINGTIDE_STORM":
            usefulEffect = IsSpringtideStormSpDefDown(bankAtk) ? spDefCheck() : calc();
            break;
          default:
            usefulEffect = false;
        }

        // With one foe left the strongest-move check decides.
        if (!usefulEffect && foesAlive >= 2) {
          if (dmg < idiv(G.battleMons[currTarget].maxHP, 4)) addScore(i, currTarget, -(C.DOUBLES_INCREASE_HIT_FOE - 1));
          else if (dmg < idiv(G.battleMons[currTarget].maxHP, 3)) addScore(i, currTarget, -(C.DOUBLES_INCREASE_HIT_FOE - 2));
        }
      }
    }

    if (moveTarget & C.MOVE_TARGET_ALL && RangeMoveCanHurtPartner(move, bankAtk, bankAtkPartner)) {
      const status1 = toU8(G.battleMons[bankAtkPartner].status1);
      if ((status1 & C.STATUS1_SLEEP) <= 1 // partner will be awake to act
        && (RADICAL_RED() || !(status1 & C.STATUS1_FREEZE)) // FROSTBITE (Radical Red): a frostbitten partner acts
        && !G.disableStructs[bankAtkPartner].truantCounter) {
        if (partnerMove !== "MOVE_NONE") {
          const moveEffect = gBattleMoves(partnerMove).effect;

          if (moveEffect === "EFFECT_PROTECT"
            && partnerMove !== "MOVE_QUICKGUARD"
            && partnerMove !== "MOVE_CRAFTYSHIELD"
            && (partnerMove !== "MOVE_MATBLOCK" || G.disableStructs[bankAtkPartner].isFirstTurn)) {
            // The partner protects itself: the spread move is fine.
          } else if (moveEffect === "EFFECT_SEMI_INVULNERABLE" && !MoveWouldHitFirst(move, bankAtk, bankAtkPartner)) {
            // The partner will be out of reach.
          } else {
            addScore(i, bankAtkPartner, -C.DOUBLES_DECREASE_HIT_PARTNER);
          }
        } else if (!HasProtectionMoveInMoveset(bankAtkPartner, C.CHECK_WIDE_GUARD | C.CHECK_MAT_BLOCK)
          || (gBattleMoves(G.lastResultingMoves[bankAtkPartner]).effect === "EFFECT_PROTECT" && G.disableStructs[bankAtkPartner].protectUses >= 1)) {
          // Can't protect, or would be relying on a second Protect in a row.
          addScore(i, bankAtkPartner, -C.DOUBLES_DECREASE_HIT_PARTNER);
        }
      } else {
        addScore(i, bankAtkPartner, -C.DOUBLES_DECREASE_HIT_PARTNER);
      }
    }
  }

  let bestIndex = 0;
  for (let i = 1; i < MAX_MON_MOVES; ++i) {
    const currScore = toS8(moveScores[i][bankDef] + moveScores[i][bankDefPartner] + moveScores[i][bankAtkPartner]);
    const bestScore = toS8(moveScores[bestIndex][bankDef] + moveScores[bestIndex][bankDefPartner] + moveScores[bestIndex][bankAtkPartner]);

    if (currScore > bestScore) {
      bestIndex = i;
    } else if (currScore === bestScore) {
      // On a tie, prefer a move that hits both foes over one that also hits the partner.
      const thisMove = G.battleMons[bankAtk].moves[i];
      const currentBestRange = toU8(GetBaseMoveTarget(G.battleMons[bankAtk].moves[bestIndex], bankAtk));
      const checkBestRange = toU8(GetBaseMoveTarget(thisMove, bankAtk));

      if (currentBestRange & C.MOVE_TARGET_ALL
        && !(checkBestRange & C.MOVE_TARGET_ALL)
        && checkBestRange & C.MOVE_TARGET_BOTH
        && RangeMoveCanHurtPartner(G.battleMons[bankAtk].moves[bestIndex], bankAtk, bankAtkPartner))
        bestIndex = i;
    }
  }

  bestMoveScores[bankDef] = moveScores[bestIndex][bankDef];
  bestMoveScores[bankDefPartner] = moveScores[bestIndex][bankDefPartner];
  bestMoveScores[bankAtkPartner] = moveScores[bestIndex][bankAtkPartner];

  let bestMove = G.battleMons[bankAtk].moves[bestIndex];
  if (turnedToZMove[bestIndex] !== "MOVE_NONE") bestMove = turnedToZMove[bestIndex];
  return { bestMove };
}

export function GetDoubleKillingScore(move: string, bankAtk: number, bankDef: number): number {
  const ai = G.newBS.ai;
  if (gBattleMoves(G.chosenMovesByBanks[PARTNER(bankAtk)]).effect === "EFFECT_PROTECT"
    && GetBaseMoveTarget(move, bankAtk) & C.MOVE_TARGET_ALL
    && !G.newBS.recalculatedBestDoublesKillingScores[bankAtk]) {
    // The partner protects from the spread move: recalculate.
    G.newBS.recalculatedBestDoublesKillingScores[bankAtk] = 1;
    ai.bestDoublesKillingMoves[bankAtk][bankDef] = UpdateBestDoubleKillingMoveScore(
      bankAtk, bankDef, PARTNER(bankAtk), PARTNER(bankDef), ai.bestDoublesKillingScores[bankAtk][bankDef]).bestMove;
  }

  if (move === ai.bestDoublesKillingMoves[bankAtk][bankDef]) {
    const scores = ai.bestDoublesKillingScores[bankAtk][bankDef];
    // Quirk: the function returns a u8, so a negative total wraps to a big score.
    return toU8(scores[bankDef] + scores[PARTNER(bankDef)] + scores[PARTNER(bankAtk)]);
  }

  return 0;
}

/** Recalculates bankAtk's killing score against bankDef (and its partner). */
function RemoveDoublesKillingScore(bankAtk: number, bankDef: number): void {
  const ai = G.newBS.ai;
  ai.bestDoublesKillingMoves[bankAtk][bankDef] = UpdateBestDoubleKillingMoveScore(
    bankAtk, bankDef, PARTNER(bankAtk), PARTNER(bankDef), ai.bestDoublesKillingScores[bankAtk][bankDef]).bestMove;
}

/** If bankAtk will KO bankDef, the partner's killing scores are recalculated without that foe. Always returns false
 * (as in the game). */
export function TryRemovePartnerDoublesKillingScore(bankAtk: number, bankDef: number, chosenMove: string, doSpeedCalc: boolean): boolean {
  const partner = PARTNER(bankAtk);

  if (IS_DOUBLE_BATTLE() && BATTLER_ALIVE(bankDef) && BATTLER_ALIVE(partner)) {
    const partnerKillingMove = G.newBS.ai.bestDoublesKillingMoves[partner][bankDef];

    if (((!doSpeedCalc && !(bankAtk & BIT_FLANK)) || (doSpeedCalc && SpeedCalc(bankAtk) >= SpeedCalc(partner)))
      && !IsBankIncapacitated(bankAtk)
      && SIDE(bankAtk) !== SIDE(bankDef)
      && (CountAliveMonsInBattle(C.BATTLE_ALIVE_DEF_SIDE, bankAtk, bankDef) >= 2
        || MoveWouldHitFirst(chosenMove, bankAtk, bankDef)
        || !MoveWouldHitFirst(partnerKillingMove, partner, bankDef))
      && MoveKnocksOutXHits(chosenMove, bankAtk, bankDef, 1)) {
      RemoveDoublesKillingScore(partner, bankDef);
      RemoveDoublesKillingScore(partner, PARTNER(bankDef));
    }
  }

  return false;
}

export function TryRemovePartnerDoublesKillingScoreComplete(bankAtk: number, bankDef: number, chosenMove: string, moveTarget: number, doSpeedCalc: boolean): void {
  // TryRemovePartnerDoublesKillingScore always returns false, so the spread case always runs too.
  if (!TryRemovePartnerDoublesKillingScore(bankAtk, bankDef, chosenMove, doSpeedCalc)) {
    if (moveTarget & C.MOVE_TARGET_SPREAD) TryRemovePartnerDoublesKillingScore(bankAtk, PARTNER(bankDef), chosenMove, doSpeedCalc);
  }
}

export function RangeMoveCanHurtPartner(move: string, bankAtk: number, bankAtkPartner: number): boolean {
  return BATTLER_ALIVE(bankAtkPartner)
    && ABILITY(bankAtkPartner) !== "ABILITY_TELEPATHY"
    && !(BATTLER_SEMI_INVULNERABLE(bankAtkPartner) && MoveWouldHitFirst(move, bankAtk, bankAtkPartner))
    && !(AI_SpecialTypeCalc(move, bankAtk, bankAtkPartner) & C.MOVE_RESULT_NO_EFFECT);
}

// ---------- Damage and its caches ----------

function CalculateMoveKnocksOutXHits(move: string, bankAtk: number, bankDef: number, numHits: number): boolean {
  return GetFinalAIMoveDamage(move, bankAtk, bankDef, numHits, null) >= G.battleMons[bankDef].hp;
}

function CalculateMoveKnocksOutXHitsFresh(move: string, bankAtk: number, bankDef: number, numHits: number): boolean {
  return CalcFinalAIMoveDamage(move, bankAtk, bankDef, numHits, null) >= G.battleMons[bankDef].hp;
}

export function MoveKnocksOutXHits(move: string, bankAtk: number, bankDef: number, numHits: number): boolean {
  const species = SPECIES(bankDef);
  const ability = ABILITY(bankDef);
  numHits = toU8(numHits);

  // A Substitute, Disguise or Ice Face takes a hit first.
  if (MoveBlockedBySubstitute(move, bankAtk, bankDef)
    || (NO_MOLD_BREAKERS(ABILITY(bankAtk), move) && IsAffectedByDisguse(ability, species, CalcMoveSplit(move, bankAtk, bankDef)))) {
    if (numHits > 0) numHits -= 1;
  }

  if (AttacksThisTurn(bankAtk, move) === 1) { // a turn to charge
    if (numHits > 0) numHits -= 1;
  }

  if (gBattleMoves(move).effect === "EFFECT_EXPLOSION") {
    if (numHits > 0) numHits = 1; // only once
  } else if (gBattleMoves(move).effect === "EFFECT_RECHARGE") {
    if (numHits > 0) numHits -= 1;
  }

  if (HasRaidShields(bankDef)) {
    const shieldsUp = toU8(GetNumRaidShieldsUp());
    if (shieldsUp >= numHits) numHits = 0;
    else numHits -= shieldsUp;
  }

  const ai = G.newBS.ai;
  switch (numHits) {
    case 0:
      return false;
    case 1: {
      if (gBattleMoves(move).effect === "EFFECT_FUTURE_SIGHT") return false; // really three turns
      const movePos = FindMovePositionInMoveset(move, bankAtk);
      if (movePos >= MAX_MON_MOVES) break;
      if (ai.moveKnocksOut1Hit[bankAtk][bankDef][movePos] !== 0xff) return ai.moveKnocksOut1Hit[bankAtk][bankDef][movePos] !== 0;
      const ret = CalculateMoveKnocksOutXHits(move, bankAtk, bankDef, 1);
      ai.moveKnocksOut1Hit[bankAtk][bankDef][movePos] = ret ? 1 : 0;
      return ret;
    }
    case 2: {
      if (gBattleMoves(move).effect === "EFFECT_FUTURE_SIGHT") return false;
      const movePos = FindMovePositionInMoveset(move, bankAtk);
      if (movePos >= MAX_MON_MOVES) break;
      if (ai.moveKnocksOut2Hits[bankAtk][bankDef][movePos] !== 0xff) return ai.moveKnocksOut2Hits[bankAtk][bankDef][movePos] !== 0;
      const ret = CalculateMoveKnocksOutXHits(move, bankAtk, bankDef, 2);
      ai.moveKnocksOut2Hits[bankAtk][bankDef][movePos] = ret ? 1 : 0;
      return ret;
    }
  }

  return CalculateMoveKnocksOutXHits(move, bankAtk, bankDef, numHits);
}

export function MoveKnocksOutFromParty(move: string, monAtk: Pokemon, bankDef: number, damageData: DamageCalc | null): boolean {
  const atkAbility = damageData !== null ? damageData.atkAbility : GetMonAbilityAfterTrace(monAtk, bankDef);
  const defAbility = ABILITY(bankDef);
  const species = SPECIES(bankDef);
  const noMoldBreakers = NO_MOLD_BREAKERS(atkAbility, move);

  if (MonMoveBlockedBySubstitute(move, monAtk, bankDef)
    || (noMoldBreakers && IsAffectedByDisguse(defAbility, species, CalcMoveSplitFromParty(move, monAtk))))
    return false;

  return GetFinalAIMoveDamageFromParty(move, monAtk, bankDef, damageData) >= G.battleMons[bankDef].hp;
}

/** Would move still KO bankDef if bankDef Dynamaxed (HP and max HP scaled for the calc, then restored)? */
export function MoveKnocksOutAfterDynamax(move: string, bankAtk: number, bankDef: number): boolean {
  const movePos = FindMovePositionInMoveset(move, bankAtk);
  // 0xFF (not calculated) doesn't count as "doesn't KO".
  if (movePos < MAX_MON_MOVES && G.newBS.ai.moveKnocksOut1Hit[bankAtk][bankDef][movePos] === 0) return false;

  const def = G.battleMons[bankDef];
  const backupHP = def.hp;
  const backupMaxHP = def.maxHP;
  def.hp = toU16(def.hp * GetDynamaxHPBoost(bankDef));
  def.maxHP = toU16(def.maxHP * GetDynamaxHPBoost(bankDef));
  G.newBS.dynamaxData.timer[bankDef] += 1;

  const ret = CalculateMoveKnocksOutXHits(move, bankAtk, bankDef, 1);

  G.newBS.dynamaxData.timer[bankDef] -= 1;
  def.maxHP = backupMaxHP;
  def.hp = backupHP;

  return ret;
}

/** The damage over numHits turns: the first hit, the later hits (doubled if the first was halved by Multiscale &
 * co.), and the end-of-turn chip damage between them. */
function AdjustFinalAIDamageForNumHits(dmg: number, move: string, bankDef: number, atkAbility: string, defAbility: string, numHits: number): number {
  const firstTurnDmg = toU32(dmg);
  const endTurnDmg = mulU32(GetSecondaryEffectDamage(bankDef), numHits - 1);
  numHits = toU8(numHits - 1);

  if (IsDamageHalvedDueToFullHP(bankDef, defAbility, move, atkAbility)) dmg = mulU32(dmg, 2);

  return toU32(firstTurnDmg + mulU32(dmg, numHits) + endTurnDmg);
}

export function CalcFinalAIMoveDamage(move: string, bankAtk: number, bankDef: number, numHits: number, damageData: DamageCalc | null): number {
  if (move === "MOVE_NONE" || numHits === 0 || gBattleMoves(move).power === 0) return 0;

  if (SPLIT(move) !== C.SPLIT_STATUS && IsDamagingMoveUnusable(move, bankAtk, bankDef)) return 0;

  // Radical Red fills its damage numbers before it predicts moves (per rr-calc), so Sucker Punch (which needs a
  // prediction) counts as 0, and so do the player's Counter, Mirror Coat and Metal Burst.
  if (RADICAL_RED() && (gBattleMoves(move).effect === "EFFECT_SUCKER_PUNCH"
    || (IsPlayerInControl(bankAtk) && (gBattleMoves(move).effect === "EFFECT_COUNTER" || gBattleMoves(move).effect === "EFFECT_MIRROR_COAT"))))
    return 0;

  switch (gBattleMoves(move).effect) {
    case "EFFECT_0HKO":
      // The AI would use it; a player only if it's a sure hit (otherwise "some damage").
      if (!IsPlayerInControl(bankAtk) || MoveWillHit(move, bankAtk, bankDef)) return G.battleMons[bankDef].hp;
      return 1;

    case "EFFECT_COUNTER": // and Metal Burst
    case "EFFECT_MIRROR_COAT":
      return toU16(MathMin(CalcPredictedDamageForCounterMoves(move, bankAtk, bankDef), G.battleMons[bankDef].hp));
  }

  let dmg = toU32(AI_CalcDmg(bankAtk, bankDef, move, damageData));
  dmg = toU32(TryAdjustDamageForRaidBoss(bankDef, dmg));
  if (dmg >= G.battleMons[bankDef].hp) return G.battleMons[bankDef].hp;

  if (numHits >= 2) {
    // The damage calc has filled damageData's abilities by now.
    const atkAbility = damageData !== null ? damageData.atkAbility : ABILITY(bankAtk);
    const defAbility = damageData !== null ? damageData.defAbility : ABILITY(bankDef);
    dmg = AdjustFinalAIDamageForNumHits(dmg, move, bankDef, atkAbility, defAbility, numHits);
  } else {
    dmg = mulU32(dmg, numHits);
  }

  return toU16(Math.min(dmg, G.battleMons[bankDef].hp));
}

export function GetFinalAIMoveDamage(move: string, bankAtk: number, bankDef: number, numHits: number, damageData: DamageCalc | null): number {
  const movePos = FindMovePositionInMoveset(move, bankAtk);
  if (movePos < MAX_MON_MOVES) {
    const cache = G.newBS.ai.damageByMove[bankAtk][bankDef];
    let damage: number;

    if (cache[movePos] !== 0xffffffff) damage = cache[movePos];
    else damage = cache[movePos] = CalcFinalAIMoveDamage(move, bankAtk, bankDef, 1, damageData);

    if (numHits >= 2) damage = AdjustFinalAIDamageForNumHits(damage, move, bankDef, ABILITY(bankAtk), ABILITY(bankDef), numHits);
    else damage = mulU32(damage, numHits);

    return Math.min(damage, G.battleMons[bankDef].hp);
  }

  return CalcFinalAIMoveDamage(move, bankAtk, bankDef, numHits, damageData);
}

function CalcFinalAIMoveDamageFromParty(move: string, monAtk: Pokemon, bankDef: number, damageData: DamageCalc | null): number {
  if (move === "MOVE_NONE" || SPLIT(move) === C.SPLIT_STATUS || gBattleMoves(move).power === 0) return 0;

  if (IsDamagingMoveUnusableByMon(move, monAtk, bankDef)) return 0;

  switch (gBattleMoves(move).effect) {
    case "EFFECT_0HKO":
      // An AI attacker wouldn't aim it at its own side's mons; a player would if it's sure to hit.
      if (IsPlayerInControl(bankDef) || MonMoveWillHit(move, monAtk, bankDef)) return G.battleMons[bankDef].hp;
      return 1;
  }

  let dmg = toU32(AI_CalcPartyDmg(FOE(bankDef), bankDef, move, monAtk, damageData));
  dmg = toU32(TryAdjustDamageForRaidBoss(bankDef, dmg));
  return toU16(MathMin(dmg, G.battleMons[bankDef].maxHP));
}

const MON_DAMAGE_ENTRIES = NUM_BATTLE_SIDES * PARTY_SIZE * MAX_BATTLERS_COUNT * MAX_MON_MOVES;
const MON_MAX_DAMAGE_ENTRIES = NUM_BATTLE_SIDES * PARTY_SIZE * MAX_BATTLERS_COUNT;

/** Writes gNewBS->ai.monDamageByMove[side][monId][bankDef][movePos] the way the C's flat u32 array does. */
function setMonDamageByMoveFlat(side: number, monId: number, bankDef: number, movePos: number, value: number): void {
  const ai = G.newBS.ai;
  let index = ((side * PARTY_SIZE + monId) * MAX_BATTLERS_COUNT + bankDef) * MAX_MON_MOVES + movePos;
  if (index < MON_DAMAGE_ENTRIES) {
    const pos = index % MAX_MON_MOVES;
    index = (index - pos) / MAX_MON_MOVES;
    const def = index % MAX_BATTLERS_COUNT;
    index = (index - def) / MAX_BATTLERS_COUNT;
    const mon = index % PARTY_SIZE;
    ai.monDamageByMove[(index - mon) / PARTY_SIZE][mon][def][pos] = value;
  } else if (index < MON_DAMAGE_ENTRIES + MON_MAX_DAMAGE_ENTRIES) {
    // monMaxDamage follows monDamageByMove in gNewBS->ai.
    index -= MON_DAMAGE_ENTRIES;
    const def = index % MAX_BATTLERS_COUNT;
    index = (index - def) / MAX_BATTLERS_COUNT;
    const mon = index % PARTY_SIZE;
    ai.monMaxDamage[(index - mon) / PARTY_SIZE][mon][def] = value;
  }
  // TODO(port): further out of bounds (a mon in neither party: side/monId 0xFF) the C corrupts unrelated memory;
  // the write is dropped here.
}

export function GetFinalAIMoveDamageFromParty(move: string, monAtk: Pokemon, bankDef: number, damageData: DamageCalc | null): number {
  const ai = G.newBS.ai;
  let finalDamage: number;
  const { monId, side } = GetMonIdAndSideByMon(monAtk);
  const movePos = FindMovePositionInMonMoveset(move, monAtk);

  if (monId < PARTY_SIZE
    && side < NUM_BATTLE_SIDES
    && movePos < MAX_MON_MOVES
    && ai.monDamageByMove[side][monId][bankDef][movePos] !== 0xffffffff) {
    finalDamage = ai.monDamageByMove[side][monId][bankDef][movePos];
  } else {
    finalDamage = CalcFinalAIMoveDamageFromParty(move, monAtk, bankDef, damageData);
    // Quirk: the game caches even when movePos is MAX_MON_MOVES (a move the mon doesn't know, e.g. an Imposter's),
    // which writes into the next entry of the array ([bankDef + 1][0]).
    setMonDamageByMoveFlat(side, monId, bankDef, movePos, finalDamage);

    if (side < NUM_BATTLE_SIDES && monId < PARTY_SIZE && finalDamage > ai.monMaxDamage[side][monId][bankDef])
      ai.monMaxDamage[side][monId][bankDef] = finalDamage;
  }

  return toU16(finalDamage);
}

/** What Counter / Mirror Coat / Metal Burst would return, from the foe's strongest (or predicted) move. */
function CalcPredictedDamageForCounterMoves(move: string, bankAtk: number, bankDef: number): number {
  let predictedMove: string;
  let predictedDamage = 0;

  if (AI_SpecialTypeCalc(move, bankAtk, bankDef) & C.MOVE_RESULT_NO_EFFECT) return 0;

  // Only a cached strongest move: computing it here could loop forever if both sides have a counter move.
  if (G.newBS.ai.strongestMove[bankDef][bankAtk] !== MOVE_FFFF) predictedMove = GetStrongestMove(bankDef, bankAtk);
  else predictedMove = IsValidMovePrediction(bankDef, bankAtk);

  const predictedMoveEffect = gBattleMoves(predictedMove).effect;

  if (predictedMove !== "MOVE_NONE"
    && SPLIT(predictedMove) !== C.SPLIT_STATUS
    && predictedMoveEffect !== "EFFECT_COUNTER"
    && predictedMoveEffect !== "EFFECT_MIRROR_COAT"
    && predictedMoveEffect !== "EFFECT_FUTURE_SIGHT"
    && AttacksThisTurn(bankDef, predictedMove) === 2
    && !MoveBlockedBySubstitute(predictedMove, bankDef, bankAtk)) {
    predictedDamage = GetFinalAIMoveDamage(predictedMove, bankDef, bankAtk, 1, null);

    switch (move) {
      case "MOVE_COUNTER":
        predictedDamage = CalcMoveSplit(predictedMove, bankDef, bankAtk) === C.SPLIT_PHYSICAL ? mulU32(predictedDamage, 2) : 0;
        break;
      case "MOVE_MIRRORCOAT":
        predictedDamage = CalcMoveSplit(predictedMove, bankDef, bankAtk) === C.SPLIT_SPECIAL ? mulU32(predictedDamage, 2) : 0;
        break;
      default: // Metal Burst
        predictedDamage = udivsi(mulU32(predictedDamage, 3), 2);
    }

    if (ABILITY(bankAtk) === "ABILITY_PARENTALBOND") predictedDamage = mulU32(predictedDamage, 2);
  }

  return predictedDamage;
}

function ClearDamageByMove(bankAtk: number, bankDef: number, movePos: number): void {
  G.newBS.ai.damageByMove[bankAtk][bankDef][movePos] = 0xffffffff;
}

/** The move doing the most damage to bankDef (ties broken by Pursuit, priority, accuracy, contact, recoil, stat
 * drops, then a human-like or random pick). Fills damageByMove / moveKnocksOut1Hit on the way. */
function CalcStrongestMoveIgnoringMove(bankAtk: number, bankDef: number, onlySpreadMoves: boolean, ignoreMove: string): string {
  const defHP = G.battleMons[bankDef].hp;
  if (defHP === 0) return "MOVE_NONE";

  let predictedDamage = 0;
  let strongestMove = G.battleMons[bankAtk].moves[0];
  let highestDamage = 0;
  let bestMoveAcc = 0;
  const badIdeaToMakeContact = BadIdeaToMakeContactWith(bankAtk, bankDef);
  const takesRecoilDamage = ABILITY(bankAtk) !== "ABILITY_MAGICGUARD";
  const defCantSwitch = !CAN_SWITCH_OUT(bankDef);
  const playerHasSwitchedBefore = !IsPlayerInControl(bankDef) || G.newBS.ai.playerSwitchedCount !== 0;
  const playerIsAttacker = ShouldUseHumanLikelyMove(bankAtk, bankDef);
  const atkAbility = ABILITY(bankAtk);
  const damageData = emptyDamageCalc();
  const moveLimitations = toU8(CheckMoveLimitations(bankAtk, 0, AdjustMoveLimitationFlagsForAI(bankAtk)));

  damageData.bankAtk = bankAtk;
  damageData.bankDef = bankDef;
  PopulateDamageCalcStructWithBaseAttackerData(damageData);
  PopulateDamageCalcStructWithBaseDefenderData(damageData);

  for (let i = 0; i < MAX_MON_MOVES; ++i) {
    let move = G.battleMons[bankAtk].moves[i];
    if (move === "MOVE_NONE") break;
    if (move === ignoreMove) continue;

    move = TryReplaceMoveWithZMove(bankAtk, bankDef, move);

    if (gBitTable(i) & moveLimitations) continue;

    if (gBattleMoves(move).power === 0
      || (onlySpreadMoves && !(GetBaseMoveTarget(move, bankAtk) & C.MOVE_TARGET_SPREAD)))
      continue;

    const moveEffect = gBattleMoves(move).effect;

    if (moveEffect === "EFFECT_0HKO") {
      // Only a sure hit is worth the risk.
      if (G.battleMons[bankAtk].level < G.battleMons[bankDef].level
        || (move === "MOVE_SHEERCOLD" && IsOfType(bankDef, "Ice"))
        || ABILITY(bankDef) === "ABILITY_STURDY"
        || (IsDynamaxed(bankDef) && !HasRaidShields(bankDef))
        || !MoveWillHit(move, bankAtk, bankDef))
        continue;
    }

    predictedDamage = CalcFinalAIMoveDamage(move, bankAtk, bankDef, 1, damageData);

    if (predictedDamage > highestDamage) {
      strongestMove = move;
      highestDamage = predictedDamage;
      bestMoveAcc = 0; // not calculated
    } else if (predictedDamage === highestDamage
      && moveEffect !== "EFFECT_COUNTER"
      && moveEffect !== "EFFECT_MIRROR_COAT"
      && moveEffect !== "EFFECT_FUTURE_SIGHT"
      && !IsEffectivePursuit(strongestMove, defCantSwitch, playerHasSwitchedBefore)) {
      // Quirk: the priorities are u8s, so a negative-priority move compares as higher than a normal one.
      let thisPriority = 0;
      let bestPriority = 0;

      if (IsEffectivePursuit(move, defCantSwitch, playerHasSwitchedBefore)) {
        strongestMove = move;
        bestMoveAcc = 0;
      } else if (gBattleMoves(strongestMove).effect === "EFFECT_FUTURE_SIGHT"
        || ((thisPriority = toU8(PriorityCalc(bankAtk, C.ACTION_USE_MOVE, move)))
          > (bestPriority = toU8(PriorityCalc(bankAtk, C.ACTION_USE_MOVE, strongestMove)))
          && gBattleMoves(move).effect !== "EFFECT_FUTURE_SIGHT")) {
        strongestMove = move;
        bestMoveAcc = 0;
      } else if (thisPriority === bestPriority) {
        const currAcc = toU16(MoveWillHit(move, bankAtk, bankDef) ? 100 : CalcAIAccuracy(move, bankAtk, bankDef));

        if (bestMoveAcc === 0)
          bestMoveAcc = toU16(MoveWillHit(strongestMove, bankAtk, bankDef) ? 100 : CalcAIAccuracy(strongestMove, bankAtk, bankDef));

        if (currAcc > bestMoveAcc && bestMoveAcc < 100) {
          strongestMove = move;
          bestMoveAcc = currAcc;
        } else if (currAcc === bestMoveAcc || currAcc >= 100) {
          // Quirk: the `continue`s below skip this move's damageByMove / moveKnocksOut1Hit cache writes.
          if (!CanBeChoiceLocked(bankAtk)) {
            if (badIdeaToMakeContact) {
              const strongestMoveContact = CheckContact(strongestMove, bankAtk, bankDef);
              const currMoveContact = CheckContact(move, bankAtk, bankDef);

              if (strongestMoveContact && !currMoveContact) {
                strongestMove = move;
                continue;
              } else if (!strongestMoveContact && currMoveContact) {
                continue;
              } else if (strongestMoveContact && currMoveContact) {
                const strongestMoveMultiHit = gBattleMoves(strongestMove).effect === "EFFECT_MULTI_HIT";
                const currMoveMultiHit = gBattleMoves(move).effect === "EFFECT_MULTI_HIT";

                if (strongestMoveMultiHit && !currMoveMultiHit) {
                  strongestMove = move;
                  continue;
                } else if (!strongestMoveMultiHit && currMoveMultiHit) {
                  continue;
                }
              }
            }

            if (takesRecoilDamage) {
              const strongestMoveRecoil = CheckRecoil(strongestMove);
              const currMoveRecoil = CheckRecoil(move);

              if (strongestMoveRecoil && !currMoveRecoil) {
                strongestMove = move;
                continue;
              } else if (!strongestMoveRecoil && currMoveRecoil) {
                continue;
              }
            }

            if (atkAbility !== "ABILITY_CONTRARY") {
              const strongestMoveStatRecoil = IsStatRecoilMove(strongestMove);
              const currMoveStatRecoil = IsStatRecoilMove(move);

              if (strongestMoveStatRecoil && !currMoveStatRecoil) {
                strongestMove = move;
                continue;
              } else if (!strongestMoveStatRecoil && currMoveStatRecoil) {
                continue;
              }
            }

            if (playerIsAttacker) strongestMove = PickMoveHumanLikelyToChoose(move, strongestMove, bankAtk, bankDef);
            else if (G.rng.below(2, 1)) strongestMove = move; // AIRandom() & 1
          } else {
            // Locked in: the higher base power pays off over several turns.
            if (CalcVisualBasePower(bankAtk, 0, move, true) > CalcVisualBasePower(bankAtk, 0, strongestMove, true))
              strongestMove = move;
          }
        }
      }
    }

    G.newBS.ai.damageByMove[bankAtk][bankDef][i] = predictedDamage;
    G.newBS.ai.moveKnocksOut1Hit[bankAtk][bankDef][i] = predictedDamage >= defHP ? 1 : 0;
  }

  return strongestMove;
}

export function CalcStrongestMove(bankAtk: number, bankDef: number, onlySpreadMoves: boolean): string {
  return CalcStrongestMoveIgnoringMove(bankAtk, bankDef, onlySpreadMoves, "MOVE_NONE");
}

export function RecalcStrongestMoveIgnoringMove(bankAtk: number, bankDef: number, ignoreMove: string): void {
  G.newBS.ai.strongestMove[bankAtk][bankDef] = CalcStrongestMoveIgnoringMove(bankAtk, bankDef, false, ignoreMove);
}

export function IsStrongestMove(currentMove: string, bankAtk: number, bankDef: number): boolean {
  return GetStrongestMove(bankAtk, bankDef) === currentMove;
}

export function GetStrongestMove(bankAtk: number, bankDef: number): string {
  const ai = G.newBS.ai;
  if (ai.strongestMove[bankAtk][bankDef] === MOVE_FFFF)
    ai.strongestMove[bankAtk][bankDef] = CalcStrongestMove(bankAtk, bankDef, false);

  return ai.strongestMove[bankAtk][bankDef];
}

export function ClearStrongestMoveAndCanKnockOut(bankAtk: number, bankDef: number): void {
  G.newBS.ai.strongestMove[bankAtk][bankDef] = MOVE_FFFF;
  G.newBS.ai.canKnockOut[bankAtk][bankDef] = 0xff;
  G.newBS.ai.can2HKO[bankAtk][bankDef] = 0xff;
}

/** Does every usable move of bankAtk do less than a third of bankDef's current HP? */
export function ResistsAllMoves(bankAtk: number, bankDef: number): boolean {
  const moveLimitations = toU8(CheckMoveLimitations(bankAtk, 0, 0xff));
  const hp = G.battleMons[bankDef].hp;

  for (let i = 0; i < MAX_MON_MOVES; ++i) {
    const move = GetBattleMonMove(bankAtk, i);
    if (move === "MOVE_NONE") break;

    if (!(gBitTable(i) & moveLimitations)) {
      // Assumes the damage is cached already, so no DamageCalc is passed.
      const dmg = GetFinalAIMoveDamage(move, bankAtk, bankDef, 1, null);
      if (dmg >= idiv(hp, 3)) return false;
    }
  }

  return true;
}

export function ResistsAllMovesAtFullHealth(bankAtk: number, bankDef: number): boolean {
  const def = G.battleMons[bankDef];
  const backupHealth = def.hp;
  def.hp = def.maxHP;

  const ret = ResistsAllMoves(bankAtk, bankDef);

  def.hp = backupHealth;
  return ret;
}

/** Is bankDef's matching defense higher than bankAtk's boosted attacking stat for each split bankAtk has? */
export function WallsFoe(bankAtk: number, bankDef: number): boolean {
  const atk = G.battleMons[bankAtk];
  const attack = APPLY_STAT_MOD(atk.attack, atk, C.STAT_STAGE_ATK);
  const spAttack = APPLY_STAT_MOD(atk.spAttack, atk, C.STAT_STAGE_SPATK);
  let cantWall = false;

  if (PhysicalMoveInMoveset(bankAtk) && G.battleMons[bankDef].defense <= attack) cantWall = true;
  else if (SpecialMoveInMoveset(bankAtk) && G.battleMons[bankDef].spDefense <= spAttack) cantWall = true;

  return !cantWall;
}

export function ForceSpecificDamageRecalculation(bankAtk: number, bankDef: number, movePos: number): void {
  ClearStrongestMoveAndCanKnockOut(bankAtk, bankDef);
  ClearDamageByMove(bankAtk, bankDef, movePos);

  if (IS_DOUBLE_BATTLE()) {
    const bankDefPartner = PARTNER(bankDef);
    ClearStrongestMoveAndCanKnockOut(bankAtk, bankDefPartner);
    ClearDamageByMove(bankAtk, bankDefPartner, movePos);
    RemoveDoublesKillingScore(bankAtk, bankDef);
    RemoveDoublesKillingScore(bankAtk, bankDefPartner);
  }
}

export function ForceCompleteDamageRecalculation(bankAtk: number): void {
  const foe1 = FOE(bankAtk);
  const foe2 = PARTNER(foe1);
  const isDoubles = IS_DOUBLE_BATTLE();

  ClearStrongestMoveAndCanKnockOut(bankAtk, foe1);
  if (isDoubles) ClearStrongestMoveAndCanKnockOut(bankAtk, foe2);

  for (let i = 0; i < MAX_MON_MOVES; ++i) {
    ClearDamageByMove(bankAtk, foe1, i);
    if (isDoubles) ClearDamageByMove(bankAtk, foe2, i);
  }

  if (isDoubles) {
    RemoveDoublesKillingScore(bankAtk, foe1);
    RemoveDoublesKillingScore(bankAtk, foe2);
  }
}

// ---------- Accuracy and turn order ----------

/** Is bankDef out of reach of move (Fly, Dig, Dive, Sky Drop, Shadow Force...)? */
function MoveCantHitTarget(move: string, bankDef: number): boolean {
  const status3 = G.statuses3[bankDef];
  const flags = gSpecialMoveFlags(move);
  return (status3 & (C.STATUS3_IN_AIR | C.STATUS3_SKY_DROP_ATTACKER | C.STATUS3_SKY_DROP_TARGET) && !flags.gIgnoreInAirMoves)
    || (status3 & C.STATUS3_UNDERGROUND && !flags.gIgnoreUndergoundMoves)
    || (status3 & C.STATUS3_UNDERWATER && !flags.gIgnoreUnderwaterMoves)
    || (status3 & C.STATUS3_DISAPPEARED) !== 0;
}

function MoveAlwaysHitsTarget(move: string, bankDef: number): boolean {
  const status3 = G.statuses3[bankDef];
  const flags = gSpecialMoveFlags(move);
  return (flags.gAlwaysHitWhenMinimizedMoves && (status3 & C.STATUS3_MINIMIZED) !== 0)
    || ((status3 & C.STATUS3_TELEKINESIS) !== 0 && gBattleMoves(move).effect !== "EFFECT_0HKO")
    || gBattleMoves(move).accuracy === 0
    || ((G.battleWeather & C.WEATHER_RAIN_ANY) !== 0 && flags.gAlwaysHitInRainMoves && WEATHER_HAS_EFFECT())
    || IsZMove(move)
    || IsAnyMaxMove(move);
}

export function MoveWillHit(move: string, bankAtk: number, bankDef: number): boolean {
  if (ABILITY(bankAtk) === "ABILITY_NOGUARD" || ABILITY(bankDef) === "ABILITY_NOGUARD"
    || (G.statuses3[bankDef] & C.STATUS3_ALWAYS_HITS && G.disableStructs[bankDef].bankWithSureHit === bankAtk))
    return true;

  if (MoveCantHitTarget(move, bankDef)) return false;

  return MoveAlwaysHitsTarget(move, bankDef) || (move === "MOVE_TOXIC" && IsOfType(bankAtk, "Poison"));
}

export function MonMoveWillHit(move: string, monAtk: Pokemon, bankDef: number): boolean {
  if (GetMonAbility(monAtk) === "ABILITY_NOGUARD" || ABILITY(bankDef) === "ABILITY_NOGUARD") return true;

  if (MoveCantHitTarget(move, bankDef)) return false;

  return MoveAlwaysHitsTarget(move, bankDef) || (move === "MOVE_TOXIC" && IsMonOfType(monAtk, "Poison"));
}

/** Would move go before bankDef's predicted move? */
export function MoveWouldHitFirst(move: string, bankAtk: number, bankDef: number): boolean {
  const defMovePrediction = IsValidMovePrediction(bankDef, bankAtk);
  return MoveWouldHitBeforeOtherMove(move, bankAtk, defMovePrediction, bankDef);
}

export function MoveWouldHitBeforeOtherMove(moveAtk: string, bankAtk: number, moveDef: string, bankDef: number): boolean {
  if (moveDef === "MOVE_NONE") {
    if (PriorityCalc(bankAtk, C.ACTION_USE_MOVE, moveAtk) > 0) return true;
  } else {
    const atkPriority = toS8(PriorityCalc(bankAtk, C.ACTION_USE_MOVE, moveAtk));
    const defPriority = toS8(PriorityCalc(bankDef, C.ACTION_USE_MOVE, moveDef));

    if (atkPriority > defPriority) return true;
    // Radical Red goes on to the brackets and speeds when the other move has the higher priority (per rr-calc).
    else if (defPriority > atkPriority && !RADICAL_RED()) return false;
  }

  // The AI knows when its Quick Claw activates.
  if (BracketCalc(bankAtk, C.ACTION_USE_MOVE, moveAtk) > BracketCalc(bankDef, C.ACTION_USE_MOVE, moveDef)) return true;

  let bankAtkSpeed = toU32(SpeedCalc(bankAtk));
  let bankDefSpeed = toU32(SpeedCalc(bankDef));
  if (IsTrickRoomActive()) {
    const temp = bankDefSpeed;
    bankDefSpeed = bankAtkSpeed;
    bankAtkSpeed = temp;
  }

  return bankAtkSpeed > bankDefSpeed;
}

/** Pursuit is worth picking only if the foe can switch and the player has switched before. */
function IsEffectivePursuit(move: string, defCantSwitch: boolean, playerHasSwitchedBefore: boolean): boolean {
  return move === "MOVE_PURSUIT" && !defCantSwitch && playerHasSwitchedBefore;
}

export function IsUsefulToFlinchTarget(bankDef: number): boolean {
  if (IsDynamaxed(bankDef)) return false;

  if (IsBankAsleep(bankDef) && !MoveInMoveset("MOVE_SLEEPTALK", bankDef) && !MoveInMoveset("MOVE_SNORE", bankDef))
    return false;

  // Only seen on the recalculation after a player switched or used an item against Fake Out.
  if (G.chosenActionByBank[bankDef] === C.ACTION_SWITCH || G.chosenActionByBank[bankDef] === C.ACTION_USE_ITEM) return false;

  return true;
}

/** Asleep and not waking up this turn (REALLY_SMART_AI reads the sleep counter). */
export function IsBankAsleep(bank: number): boolean {
  const status1 = G.battleMons[bank].status1;
  return (status1 & C.STATUS1_SLEEP) !== 0 && status1 > 1;
}

export function IsBankIncapacitated(bank: number): boolean {
  if (IsBankAsleep(bank)) return true;

  // FROSTBITE (Radical Red): the freeze bit is frostbite, which doesn't stop it acting (per rr-calc too).
  if (!RADICAL_RED() && G.battleMons[bank].status1 & C.STATUS1_FREEZE) return true;

  if (G.battleMons[bank].status2 & C.STATUS2_RECHARGE
    || (ABILITY(bank) === "ABILITY_TRUANT" && G.disableStructs[bank].truantCounter !== 0))
    return true;

  return false;
}

export function EnduresAHitFromFullHealth(bankDef: number, defAbility: string, atkAbility: string): boolean {
  return IsAffectedByFocusSash(bankDef) || (IsAffectedBySturdy(defAbility, bankDef) && !IsMoldBreakerAbility(atkAbility));
}

export function WillFaintFromWeatherSoon(bank: number): boolean {
  if (TakesDamageFromSandstorm(bank) || TakesDamageFromHail(bank))
    return G.battleMons[bank].hp <= idiv(GetBaseMaxHP(bank), 16);

  return false;
}

/** Would switching bank in cost it at least 1/healthFraction of its max HP (or faint it) to hazards? */
export function WillTakeSignificantDamageFromEntryHazards(bank: number, healthFraction: number): boolean {
  let dmg = 0;
  let mon: Pokemon;

  // Quirk: only looked at when the SIDE_STATUS_SPIKES bit is set.
  if (G.sideStatuses[SIDE(bank)] & C.SIDE_STATUS_SPIKES
    && GetMonAbility(mon = GetBankPartyData(bank)) !== "ABILITY_MAGICGUARD"
    && IsMonAffectedByHazards(mon)) {
    mon = GetBankPartyData(bank);
    const timers = G.sideTimers[SIDE(bank)];

    if (timers.srAmount > 0) dmg += CalcMonStealthRockDamage(mon);
    if (timers.steelsurge > 0) dmg += CalcSteelsurgeDamagePartyMon(mon);
    if (timers.spikesAmount > 0) dmg += CalcSpikesDamagePartyMon(mon, SIDE(bank));
    dmg = toU32(dmg);

    if (dmg >= GetBaseCurrentHP(bank)) return true;
    if (dmg >= idiv(GetBaseMaxHP(bank), toU8(healthFraction))) return true;
  }

  return false;
}

export function CanBeFlinched(bankDef: number, bankAtk: number, defAbility: string, move: string): boolean {
  if (!CanFlinch(bankDef, defAbility)) return false;
  if (defAbility === "ABILITY_SHIELDDUST") return false; // flinching is a secondary effect
  if (!MoveWouldHitFirst(move, bankAtk, bankDef)) return false;
  return !MoveBlockedBySubstitute(move, bankAtk, bankDef);
}

/** Is the current weather one the partner sets (by ability or move)? */
export function IsCurrentWeatherPartnersWeather(partner: number, partnerAbility: string): boolean {
  if (IS_SINGLE_BATTLE()) return false;

  if (G.battleWeather & C.WEATHER_SUN_ANY)
    return partnerAbility === "ABILITY_DROUGHT" || MoveEffectInMoveset("EFFECT_SUNNY_DAY", partner);
  else if (G.battleWeather & C.WEATHER_RAIN_ANY)
    return partnerAbility === "ABILITY_DRIZZLE" || MoveEffectInMoveset("EFFECT_RAIN_DANCE", partner);
  else if (G.battleWeather & C.WEATHER_SANDSTORM_ANY)
    return partnerAbility === "ABILITY_SANDSTREAM" || MoveEffectInMoveset("EFFECT_SANDSTORM", partner);
  else if (G.battleWeather & C.WEATHER_HAIL_ANY)
    return partnerAbility === "ABILITY_SNOWWARNING" || MoveEffectInMoveset("EFFECT_HAIL", partner);

  return false;
}

export function CountBanksPositiveStatStages(bank: number): number {
  let positiveStages = 0;
  for (let i = C.STAT_STAGE_ATK; i < C.BATTLE_STATS_NO; ++i) if (STAT_STAGE(bank, i) > 6) ++positiveStages;
  return positiveStages;
}

export function CountBanksNegativeStatStages(bank: number): number {
  let negativeStages = 0;
  for (let i = C.STAT_STAGE_ATK; i < C.BATTLE_STATS_NO; ++i) if (STAT_STAGE(bank, i) < 6) ++negativeStages;
  return negativeStages;
}

// ---------- Speed ----------

export function GetPokemonOnSideSpeedAverage(bank: number): number {
  let speed1 = 0;
  let speed2 = 0;
  let numBattlersAlive = 0;

  if (BATTLER_ALIVE(bank)) {
    speed1 = toU16(SpeedCalc(bank));
    ++numBattlersAlive;
  }

  if (IS_DOUBLE_BATTLE() && BATTLER_ALIVE(PARTNER(bank))) {
    speed2 = toU16(SpeedCalc(PARTNER(bank)));
    ++numBattlersAlive;
  }

  // TODO(port): with nobody alive the C divides by zero (undefined on the GBA); 0 here.
  if (numBattlersAlive === 0) return 0;
  return toU16(idiv(speed1 + speed2, numBattlersAlive));
}

export function GetTeamMaxSpeed(bank: number): number {
  const { party } = LoadPartyRange(bank);
  const side = SIDE(bank);
  let maxSpeed = 0;

  for (let i = 0; i < PARTY_SIZE; ++i) {
    if (party[i].species === "SPECIES_NONE" || party[i].isEgg) continue;

    const thisSpeed = toU32(i === G.battlerPartyIndexes[bank] ? SpeedCalc(bank) : SpeedCalcMon(side, party[i]));
    if (thisSpeed > maxSpeed) maxSpeed = thisSpeed;
  }

  return Math.min(maxSpeed, 0xffff);
}

export function FasterThanEntireTeam(atkSpeed: number, opposingBank: number): boolean {
  return toU16(atkSpeed) > GetTeamMaxSpeed(opposingBank);
}

/** Would bankAtk outspeed (or tie) bankDef after bankDef's Speed drops by reduceBy stages? (Stage restored.) */
export function WillBeFasterAfterSpeedDrop(bankAtk: number, bankDef: number, reduceBy: number): boolean {
  const oldSpeedStage = STAT_STAGE(bankDef, C.STAT_STAGE_SPEED);
  reduceBy = toU8(reduceBy);

  if (ABILITY(bankDef) === "ABILITY_SIMPLE") reduceBy = toU8(reduceBy * 2);

  if (reduceBy > STAT_STAGE(bankDef, C.STAT_STAGE_SPEED)) setStatStage(bankDef, C.STAT_STAGE_SPEED, 0);
  else setStatStage(bankDef, C.STAT_STAGE_SPEED, STAT_STAGE(bankDef, C.STAT_STAGE_SPEED) - reduceBy);

  const faster = SpeedCalc(bankAtk) <= SpeedCalc(bankDef);
  setStatStage(bankDef, C.STAT_STAGE_SPEED, oldSpeedStage);
  return faster;
}

/** Would bankAtk outspeed (or tie) bankDef after using its Speed-raising move? (Stage restored.) */
export function WillBeFasterAfterMoveSpeedBuff(bankAtk: number, bankDef: number, move: string): boolean {
  let increaseBy = 1;
  const oldSpeedStage = STAT_STAGE(bankAtk, C.STAT_STAGE_SPEED);
  const moveEffect = gBattleMoves(move).effect;

  if (moveEffect === "EFFECT_SPEED_UP_2" || move === "MOVE_SHELLSMASH" || move === "MOVE_GEOMANCY")
    increaseBy = 2;
  else if (moveEffect === "EFFECT_PSYCH_UP" && move !== "MOVE_SPECTRALTHIEF")
    increaseBy = toS8(Math.max(0, STAT_STAGE(bankDef, C.STAT_STAGE_SPEED) - STAT_STAGE(bankAtk, C.STAT_STAGE_SPEED)));

  if (ABILITY(bankAtk) === "ABILITY_SIMPLE") increaseBy = toS8(increaseBy * 2);

  setStatStage(bankAtk, C.STAT_STAGE_SPEED, toU8(Math.min(increaseBy + STAT_STAGE(bankAtk, C.STAT_STAGE_SPEED), STAT_STAGE_MAX)));

  const faster = SpeedCalc(bankAtk) >= SpeedCalc(bankDef);
  setStatStage(bankAtk, C.STAT_STAGE_SPEED, oldSpeedStage);
  return faster;
}

// ---------- Moves and abilities as the AI sees them ----------

/** The move in slot i (its Max Move while Dynamaxed; the base move is kept in gNewBS->ai.zMoveHelper). */
export function GetBattleMonMove(bank: number, i: number): string {
  if (i >= MAX_MON_MOVES) return "MOVE_NONE";

  let move = G.battleMons[bank].moves[i]; // REALLY_SMART_AI: the real moveset

  if (IsDynamaxed(bank)) {
    G.newBS.ai.zMoveHelper = move;
    move = GetMaxMove(bank, i);
  }

  return move;
}

/** bankAtk's ability, or its pre-Mega ability when it's only temporarily Mega Evolved for the calcs and wouldn't Mega
 * Evolve before using move. */
export function GetAIAbility(bankAtk: number, bankDef: number, move: string): string {
  let ability = ABILITY(bankAtk);

  // No damage calcs here: AI_SpecialTypeCalc calls this from inside the damage calc.
  if (ability !== "ABILITY_NONE"
    && G.newBS.ai.backupAbilities[bankAtk] !== "ABILITY_NONE"
    && ShouldAIDelayMegaEvolution(bankAtk, bankDef, move, true, false))
    ability = G.newBS.ai.backupAbilities[bankAtk];

  return ability;
}

export function GetPredictedAIAbility(bankAtk: number, bankDef: number): string {
  const predictedUserMove = IsValidMovePrediction(bankAtk, bankDef);
  if (predictedUserMove !== "MOVE_NONE") return GetAIAbility(bankAtk, bankDef, predictedUserMove);
  return ABILITY(bankAtk);
}

/** A party mon's ability once it's out: Trace copies the foe's ability in singles. */
export function GetMonAbilityAfterTrace(mon: Pokemon, foe: number): string {
  let ability = GetMonAbility(mon);

  if (IS_SINGLE_BATTLE() && ability === "ABILITY_TRACE") {
    const foeAbility = GetAbilityLocation(foe).value;
    if (!gSpecialAbilityFlags(foeAbility).gTraceBannedAbilities) ability = foeAbility;
  }

  return ability;
}

/** monBank is the battler the switched-in mon will become. */
export function TryReplaceImposterAbility(ability: string, monBank: number): string {
  if (ability === "ABILITY_IMPOSTER" && ImposterWorks(monBank, true)) return ABILITY(GetImposterBank(monBank));
  return ability;
}

/** Failure conditions the damage calc needs that IsUnusableMove doesn't cover (absorbing abilities, Fake Out after
 * the first turn, Poltergeist, OHKO immunity, Sucker Punch, primal weather, Psychic Terrain...). */
export function IsDamagingMoveUnusable(move: string, bankAtk: number, bankDef: number): boolean {
  if (NO_MOLD_BREAKERS(ABILITY(bankAtk), move)) {
    switch (ABILITY(bankDef)) {
      case "ABILITY_VOLTABSORB":
      case "ABILITY_MOTORDRIVE":
      case "ABILITY_LIGHTNINGROD":
        if (GetMoveTypeSpecial(bankAtk, move) === "Electric") return true;
        break;
      case "ABILITY_WATERABSORB":
      case "ABILITY_DRYSKIN":
      case "ABILITY_STORMDRAIN":
        if (GetMoveTypeSpecial(bankAtk, move) === "Water") return true;
        break;
      case "ABILITY_FLASHFIRE":
        if (GetMoveTypeSpecial(bankAtk, move) === "Fire") return true;
        break;
      case "ABILITY_SAPSIPPER":
        if (GetMoveTypeSpecial(bankAtk, move) === "Grass") return true;
        break;
      case "ABILITY_SOUNDPROOF":
        if (CheckSoundMove(move)) return true;
        break;
      case "ABILITY_BULLETPROOF":
        if (gSpecialMoveFlags(move).gBallBombMoves) return true;
        break;
      case "ABILITY_DAZZLING":
        if (PriorityCalc(bankAtk, C.ACTION_USE_MOVE, move) > 0) return true;
        break;
    }
  }

  switch (gBattleMoves(move).effect) {
    case "EFFECT_FAKE_OUT":
      if (!G.disableStructs[bankAtk].isFirstTurn) return true;
      break;
    case "EFFECT_BURN_UP":
      if (!IsOfType(bankAtk, "Fire")) return true;
      break;
    case "EFFECT_POLTERGEIST":
      if (WillPoltergeistFail(ITEM(bankDef), ABILITY(bankDef))) return true;
      break;
    case "EFFECT_0HKO":
      if (G.battleMons[bankAtk].level < G.battleMons[bankDef].level) return true;
      if (move === "MOVE_SHEERCOLD" && IsOfType(bankDef, "Ice")) return true;
      if (IsDynamaxed(bankDef) && !HasRaidShields(bankDef)) return true;
      if (NO_MOLD_BREAKERS(ABILITY(bankAtk), move) && ABILITY(bankDef) === "ABILITY_STURDY") return true;
      break;
    case "EFFECT_SUCKER_PUNCH":
      if (!IsSuckerPunchOkayToUseThisRound(move, bankAtk, bankDef)) return true;
      break;
  }

  if (IsDynamaxed(bankDef) && gSpecialMoveFlags(move).gDynamaxBannedMoves) return true;

  if (IsRaidBattle()) {
    if (bankAtk === BANK_RAID_BOSS() && gSpecialMoveFlags(move).gRaidBattleBannedRaidMonMoves) return true;
  }

  if ((G.battleWeather & C.WEATHER_SUN_PRIMAL && GetMoveTypeSpecial(bankAtk, move) === "Water")
    || (G.battleWeather & C.WEATHER_RAIN_PRIMAL && GetMoveTypeSpecial(bankAtk, move) === "Fire")) {
    if (WEATHER_HAS_EFFECT()) return true;
  }

  switch (G.terrainType) {
    case C.PSYCHIC_TERRAIN:
      if (CheckGrounding(bankDef) === C.GROUNDED && PriorityCalc(bankAtk, C.ACTION_USE_MOVE, move) > 0) return true;
      break;
  }

  return false;
}

export function IsDamagingMoveUnusableByMon(move: string, monAtk: Pokemon, bankDef: number): boolean {
  if (NO_MOLD_BREAKERS(GetMonAbilityAfterTrace(monAtk, bankDef), move)) {
    switch (ABILITY(bankDef)) {
      case "ABILITY_VOLTABSORB":
      case "ABILITY_MOTORDRIVE":
      case "ABILITY_LIGHTNINGROD":
        if (GetMonMoveTypeSpecial(monAtk, move) === "Electric") return true;
        break;
      case "ABILITY_WATERABSORB":
      case "ABILITY_DRYSKIN":
      case "ABILITY_STORMDRAIN":
        if (GetMonMoveTypeSpecial(monAtk, move) === "Water") return true;
        break;
      case "ABILITY_FLASHFIRE":
        if (GetMonMoveTypeSpecial(monAtk, move) === "Fire") return true;
        break;
      case "ABILITY_SAPSIPPER":
        if (GetMonMoveTypeSpecial(monAtk, move) === "Grass") return true;
        break;
      case "ABILITY_SOUNDPROOF":
        if (CheckSoundMove(move)) return true;
        break;
      case "ABILITY_BULLETPROOF":
        if (gSpecialMoveFlags(move).gBallBombMoves) return true;
        break;
      case "ABILITY_DAZZLING":
        if (PriorityCalcMon(monAtk, move) > 0) return true;
        break;
    }
  }

  switch (gBattleMoves(move).effect) {
    case "EFFECT_BURN_UP":
      if (!IsMonOfType(monAtk, "Fire")) return true;
      break;
    case "EFFECT_POLTERGEIST":
      if (WillPoltergeistFail(ITEM(bankDef), ABILITY(bankDef))) return true;
      break;
    case "EFFECT_0HKO":
      if (monAtk.level < G.battleMons[bankDef].level) return true;
      if (move === "MOVE_SHEERCOLD" && IsOfType(bankDef, "Ice")) return true;
      break;
    case "EFFECT_COUNTER": // and Metal Burst
    case "EFFECT_MIRROR_COAT":
      return true;
  }

  if (IsDynamaxed(bankDef) && gSpecialMoveFlags(move).gDynamaxBannedMoves) return true;

  // Quirk: the game skips the Cloud Nine / Air Lock check here (a TODO in CFRU).
  if ((G.battleWeather & C.WEATHER_SUN_PRIMAL && GetMonMoveTypeSpecial(monAtk, move) === "Water")
    || (G.battleWeather & C.WEATHER_RAIN_PRIMAL && GetMonMoveTypeSpecial(monAtk, move) === "Fire"))
    return true;

  switch (G.terrainType) {
    case C.PSYCHIC_TERRAIN:
      if (CheckGrounding(bankDef) === C.GROUNDED && PriorityCalcMon(monAtk, move) > 0) return true;
      break;
  }

  return false;
}

/** Superpower / Close Combat / Overheat-style moves that lower the user's stats. */
export function IsStatRecoilMove(move: string): boolean {
  switch (gBattleMoves(move).effect) {
    case "EFFECT_SUPERPOWER":
    case "EFFECT_OVERHEAT":
      return true;
    default:
      return false;
  }
}

/** Effects a human player would like to get alongside a KO (stat boosts, draining). */
function MoveHasUsefulSecondaryEffectToKOWith(move: string): boolean {
  switch (gBattleMoves(move).effect) {
    case "EFFECT_ATTACK_UP_HIT":
    case "EFFECT_DEFENSE_UP_HIT":
    case "EFFECT_DEFENSE_UP_2_HIT":
    case "EFFECT_SPECIAL_ATTACK_UP_HIT":
    case "EFFECT_SPEED_UP_1_HIT":
    case "EFFECT_HIGHER_OFFENSES_DEFENSES_UP_HIT":
    case "EFFECT_ABSORB":
    case "EFFECT_DREAM_EATER":
      return true;
    default:
      return false;
  }
}

export function IsSuckerPunchOkayToUseThisRound(move: string, bankAtk: number, bankDef: number): boolean {
  const movePos = FindMovePositionInMoveset(move, bankAtk);

  // A smart AI whose Sucker Punch is revealed can be baited by status or faster priority moves: then it only uses
  // it on the turns that were randomly marked okay (suckerPunchOkay).
  if ((G.ai.aiFlags >>> 0) > C.AI_SCRIPT_SEMI_SMART
    && movePos < MAX_MON_MOVES
    && SIDE(bankAtk) === B_SIDE_OPPONENT
    && G.battleMons[bankAtk].pp[movePos] < CalculatePPWithBonus(move, G.battleMons[bankAtk].ppBonuses, movePos)
    && (StatusMoveInMoveset(bankDef)
      || (DamagingPriorityMoveInMovesetThatAffects(bankDef, bankAtk) && SpeedCalc(bankDef) > SpeedCalc(bankAtk)))) {
    if (!G.newBS.ai.suckerPunchOkay[bankAtk]) return false;
  }

  const predictedMove = IsValidMovePrediction(bankDef, bankAtk);
  if (predictedMove === "MOVE_NONE" // probably switching
    || SPLIT(predictedMove) === C.SPLIT_STATUS
    || !MoveWouldHitFirst(move, bankAtk, bankDef))
    return false;

  return true;
}

/** Can bankAtk heal (or protect) first and then survive foe's attacks? */
export function CanHealFirstToPreventKnockOut(bankAtk: number, foe: number): boolean {
  const moveLimitations = toU8(CheckMoveLimitations(bankAtk, 0, 0xff));
  const foePrediction = IsValidMovePrediction(foe, bankAtk);

  for (let i = 0; i < MAX_MON_MOVES; ++i) {
    const move = GetBattleMonMove(bankAtk, i);
    if (move === "MOVE_NONE") break;

    if (!(gBitTable(i) & moveLimitations)) {
      const effect = gBattleMoves(move).effect;
      if (effect === "EFFECT_RESTORE_HP"
        || effect === "EFFECT_MORNING_SUN"
        || effect === "EFFECT_ABSORB"
        || effect === "EFFECT_DREAM_EATER"
        || (effect === "EFFECT_PROTECT" && DoesProtectionMoveBlockMove(foe, bankAtk, foePrediction, move))) {
        const healAmount = toU32(GetAmountToRecoverBy(bankAtk, foe, move));
        if (MoveWouldHitFirst(move, bankAtk, foe) && !CanKnockOutAfterHealing(foe, bankAtk, healAmount, 1, false)) return true;
      }
    }
  }

  return false;
}

/** End-of-turn HP change of a party mon from its item, ability, weather and Grassy Terrain (negative = damage). */
export function GetMonPassiveRecovery(mon: Pokemon, _bank: number): number {
  let amountToRecover = 0;
  const ability = GetMonAbility(mon);
  const itemEffect = GetMonItemEffect(mon);
  const maxHp = toU16(mon.maxHP);

  if (itemEffect === "HOLD_EFFECT_LEFTOVERS") {
    amountToRecover += MathMax(1, idiv(maxHp, 16));
  } else if (itemEffect === "HOLD_EFFECT_BLACK_SLUDGE") {
    if (IsMonOfType(mon, "Poison")) amountToRecover += MathMax(1, idiv(maxHp, 16));
    else amountToRecover -= MathMax(1, idiv(maxHp, 8));
  }

  if (G.battleWeather & C.WEATHER_RAIN_ANY && WEATHER_HAS_EFFECT() && !ItemEffectIgnoresSunAndRain(itemEffect)) {
    if (ability === "ABILITY_RAINDISH") amountToRecover += MathMax(1, idiv(maxHp, 16));
    else if (ability === "ABILITY_DRYSKIN") amountToRecover += MathMax(1, idiv(maxHp, 8));
  }

  if (G.battleWeather & C.WEATHER_SUN_ANY && WEATHER_HAS_EFFECT()) {
    if (ability === "ABILITY_SOLARPOWER" || ability === "ABILITY_DRYSKIN") amountToRecover -= MathMax(1, idiv(maxHp, 8));
  }

  if (G.battleWeather & C.WEATHER_HAIL_ANY && WEATHER_HAS_EFFECT()) {
    if (ability === "ABILITY_ICEBODY") amountToRecover += MathMax(1, idiv(maxHp, 16));
  }

  if (ability === "ABILITY_POISONHEAL" && mon.condition & C.STATUS1_PSN_ANY) amountToRecover += MathMax(1, idiv(maxHp, 8));

  if (G.terrainType === C.GRASSY_TERRAIN && CheckMonGrounding(mon) === C.GROUNDED) amountToRecover += MathMax(1, idiv(maxHp, 16));

  return amountToRecover | 0;
}

/** The move bankAtk has chosen this turn (as a Z-Move / Max Move if it'll be one), else its predicted move. */
export function GetAIChosenMove(bankAtk: number, bankDef: number): string {
  let move = G.chosenMovesByBanks[bankAtk];
  if (move === "MOVE_NONE") {
    move = IsValidMovePrediction(bankAtk, bankDef);
  } else if (G.newBS.zMoveData.toBeUsed[bankAtk]) {
    move = ReplaceWithZMoveRuntime(bankAtk, move);
  } else if (IsDynamaxed(bankAtk) || G.newBS.dynamaxData.toBeUsed[bankAtk]) {
    const maxMove = GetMaxMoveByMove(bankAtk, move);
    if (maxMove !== "MOVE_NONE") move = maxMove;
  }

  return move;
}

export function IsTrapped(bank: number, switching: boolean): boolean {
  if (!CanBeTrapped(bank)
    || (!switching && ABILITY(bank) === "ABILITY_RUNAWAY")
    || (!switching && ITEM_EFFECT(bank) === "HOLD_EFFECT_CAN_ALWAYS_RUN"))
    return false;

  if (G.battleMons[bank].status2 & (C.STATUS2_ESCAPE_PREVENTION | C.STATUS2_WRAPPED)
    || G.statuses3[bank] & C.STATUS3_ROOTED
    || (ABILITY_ON_OPPOSING_FIELD(bank, "ABILITY_SHADOWTAG") && IsTrappedByAbility(bank, "ABILITY_SHADOWTAG"))
    || (ABILITY_ON_OPPOSING_FIELD(bank, "ABILITY_ARENATRAP") && IsTrappedByAbility(bank, "ABILITY_ARENATRAP"))
    || (ABILITY_ON_OPPOSING_FIELD(bank, "ABILITY_MAGNETPULL") && IsTrappedByAbility(bank, "ABILITY_MAGNETPULL"))
    || IsFairyLockActive())
    return true;

  return false;
}

// ---------- Chip damage ----------

/** End-of-turn damage bank will take (weather, statuses, traps, Leech Seed, Curse, G-Max effects...). */
function CalcSecondaryEffectDamage(bank: number): number {
  let damage = 0;
  const ability = ABILITY(bank);

  if (ability !== "ABILITY_MAGICGUARD") {
    if (G.wishFutureKnock.weatherDuration !== 1) damage += GetSandstormDamage(bank) + GetHailDamage(bank); // weather isn't ending

    if ((G.battleMons[bank].status1 & C.STATUS1_SLEEP) !== 1) damage += GetNightmareDamage(bank); // not waking up

    damage += GetTrapDamage(bank)
      + GetLeechSeedDamage(bank)
      + GetPoisonDamage(bank, true)
      + GetBurnDamage(bank)
      + (RADICAL_RED() ? GetFrostbiteDamage(bank) : 0) // FROSTBITE is on in Radical Red
      + GetCurseDamage(bank)
      + GetSeaOfFireDamage(bank)
      + GetBadDreamsDamage(bank)
      + GetSplintersDamage(bank)
      + GetBadThoughtsDamage(bank)
      + GetGMaxVineLashDamage(bank)
      + GetGMaxWildfireDamage(bank)
      + GetGMaxCannonadeDamage(bank)
      + GetGMaxVolcalithDamage(bank);
  }

  return toU32(damage);
}

export function GetSecondaryEffectDamage(bank: number): number {
  const cache = G.newBS.ai.secondaryEffectDamage;
  if (cache[bank] !== 0xffffffff) return cache[bank];

  cache[bank] = CalcSecondaryEffectDamage(bank);
  return cache[bank];
}

export function IsTakingSecondaryDamage(bank: number, checkConfusion: boolean): boolean {
  return GetSecondaryEffectDamage(bank) > 0 || (checkConfusion && IsConfused(bank));
}

export function WillFaintFromSecondaryDamage(bank: number): boolean {
  if (G.statuses3[bank] & C.STATUS3_PERISH_SONG && G.disableStructs[bank].perishSongTimer === 0) return true;

  // Quirk: the HP after healing is kept in a u8, so anything above 255 wraps around.
  const hp = toU8(MathMin(G.battleMons[bank].hp + GetAmountToRecoverBy(bank, 0, "MOVE_PROTECT"), G.battleMons[bank].maxHP));

  return GetSecondaryEffectDamage(bank) >= hp;
}

/** Rough Skin (Iron Barbs is a clone of it) and Rocky Helmet. */
function GetContactDamageByDefAbilityItemEffect(defAbility: string, defItemEffect: string, baseMaxHP: number): number {
  let dmg = 0;
  baseMaxHP = toU16(baseMaxHP);

  if (defAbility === "ABILITY_ROUGHSKIN") dmg += udivsi(baseMaxHP, 8);
  if (defItemEffect === "HOLD_EFFECT_ROCKY_HELMET") dmg += udivsi(baseMaxHP, 6);

  return dmg;
}

export function GetContactDamage(move: string, bankAtk: number, bankDef: number): number {
  if (MoveBlockedBySubstitute(move, bankAtk, bankDef)) return 0;
  if (CanNeverMakeContact(bankAtk) || ABILITY(bankAtk) === "ABILITY_MAGICGUARD") return 0;
  return GetContactDamageByDefAbilityItemEffect(ABILITY(bankDef), ITEM_EFFECT(bankDef), GetBaseMaxHP(bankAtk));
}

export function GetContactDamageMonAtk(monAtk: Pokemon, bankDef: number): number {
  if (CanMonNeverMakeContact(monAtk) || GetMonAbilityAfterTrace(monAtk, bankDef) === "ABILITY_MAGICGUARD") return 0;
  return GetContactDamageByDefAbilityItemEffect(ABILITY(bankDef), ITEM_EFFECT(bankDef), monAtk.maxHP);
}

export function GetContactDamageMonDef(bankAtk: number, monDef: Pokemon): number {
  if (CanNeverMakeContact(bankAtk) || ABILITY(bankAtk) === "ABILITY_MAGICGUARD") return 0;
  return GetContactDamageByDefAbilityItemEffect(GetMonAbilityAfterTrace(monDef, bankAtk), GetMonItemEffect(monDef), GetBaseMaxHP(bankAtk));
}

export function WillFaintFromContactDamage(bankAtk: number, bankDef: number, move: string): boolean {
  return GetContactDamage(move, bankAtk, bankDef) >= G.battleMons[bankAtk].hp;
}

/** At most a 50% chance to act (paralysis, freeze, infatuation, confusion stack up). */
export function HighChanceOfBeingImmobilized(bank: number): boolean {
  let odds = 100;

  if (G.battleMons[bank].status1 & C.STATUS1_PARALYSIS) odds = idiv(odds * 75, 100);
  else if (!RADICAL_RED() && G.battleMons[bank].status1 & C.STATUS1_FREEZE) odds = idiv(odds * 20, 100); // not with FROSTBITE

  if (G.battleMons[bank].status2 & C.STATUS2_INFATUATION) odds = idiv(odds * 50, 100);

  // Quirk: confusion counts only with more than 1 turn left on its counter.
  if ((G.battleMons[bank].status2 & C.STATUS2_CONFUSION) > 1) odds = idiv(odds * 67, 100);

  return odds <= 50;
}

/** The move's secondary-effect chance after Sheer Force, Serene Grace and Rainbow (flinch chances don't stack). */
export function CalcSecondaryEffectChance(bank: number, move: string, ability: string): number {
  if (ability === "ABILITY_SHEERFORCE" && gSpecialMoveFlags(move).gSheerForceBoostedMoves) return 0;

  let chance = toU16(gBattleMoves(move).secondaryEffectChance);

  if (gSpecialMoveFlags(move).gFlinchChanceMoves) {
    if (ability === "ABILITY_SERENEGRACE" || BankHasRainbow(bank)) chance = toU16(chance * 2);
  } else {
    if (ability === "ABILITY_SERENEGRACE") chance = toU16(chance * 2);
    if (BankHasRainbow(bank)) chance = toU16(chance * 2);
  }

  // FROSTBITE (Radical Red): hail doubles the chance to inflict frostbite.
  if (RADICAL_RED() && G.battleWeather & C.WEATHER_HAIL_ANY && WEATHER_HAS_EFFECT()
    && (move === "MOVE_ICEFANG" || gBattleMoves(move).effect === "EFFECT_FREEZE_HIT"))
    chance = toU16(chance * 2);

  return chance;
}

/** AccuracyCalc with the AI's nudges: recharge moves 49, rampage / Rollout -1, Final Gambit -5. */
export function CalcAIAccuracy(move: string, bankAtk: number, bankDef: number): number {
  let acc = toU16(AccuracyCalc(move, bankAtk, bankDef));
  const effect = gBattleMoves(move).effect;

  if (effect === "EFFECT_RECHARGE") acc = 49; // just above OHKO moves
  else if (effect === "EFFECT_RAMPAGE" || effect === "EFFECT_ROLLOUT") acc = toU16(acc - 1);
  else if (move === "MOVE_FINALGAMBIT") acc = toU16(acc - 5);

  return acc;
}

// ---------- Mega Evolution ----------

/** Should bankAtk use move before Mega Evolving (Speed Boost / Moody Protect turns, Moxie KOs, Sturdy)? With
 * optimizeAndLookAtMegaPotential it's true for a battler that can't Mega Evolve at all. */
export function ShouldAIDelayMegaEvolution(bankAtk: number, bankDef: number, move: string, optimizeAndLookAtMegaPotential: boolean, runDamageCalcs: boolean): boolean {
  let atkAbility: string;
  let megaAbility: string;

  if (optimizeAndLookAtMegaPotential && G.newBS.ai.megaPotential[bankAtk] === null) return true;

  if (G.newBS.ai.backupAbilities[bankAtk] !== "ABILITY_NONE") {
    // Already temporarily Mega Evolved for the calcs.
    atkAbility = G.newBS.ai.backupAbilities[bankAtk];
    megaAbility = ABILITY(bankAtk);
  } else {
    atkAbility = ABILITY(bankAtk);
    megaAbility = GetBankMegaFormAbility(bankAtk, bankDef);
  }

  if (BATTLER_SEMI_INVULNERABLE(bankAtk)) return true;

  if (atkAbility === megaAbility || megaAbility === "ABILITY_NONE") return false;

  switch (atkAbility) {
    case "ABILITY_SPEEDBOOST":
    case "ABILITY_MOODY":
      switch (move) {
        case "MOVE_PROTECT":
        case "MOVE_DETECT":
        case "MOVE_SPIKYSHIELD":
        case "MOVE_KINGSSHIELD":
        case "MOVE_BANEFULBUNKER":
        case "MOVE_OBSTRUCT":
          return true; // get the boost from a Protect turn first
      }
      break;
  }

  if (runDamageCalcs) {
    // KO first in the base form to trigger Moxie / keep Speed Boost.
    if ((IsMoxieAbility(atkAbility) || atkAbility === "ABILITY_SPEEDBOOST")
      && MoveWouldHitFirst(move, bankAtk, bankDef)
      && CalculateMoveKnocksOutXHitsFresh(move, bankAtk, bankDef, 1))
      return true;

    // Keep Sturdy when the foe would KO the Mega form first.
    if (IsAffectedBySturdy(atkAbility, bankAtk)
      && !MoveWouldHitFirst(move, bankAtk, bankDef)
      && MoveKnocksOutXHits(IsValidMovePrediction(bankDef, bankAtk), bankDef, bankAtk, 1))
      return true;
  }

  return false;
}

export function ShouldPredictBankToMegaEvolve(bank: number): boolean {
  if (!IsPlayerInControl(bank)) return true; // the AI always does

  if (SPECIES(bank) === "SPECIES_NECROZMA_DUSK_MANE" || SPECIES(bank) === "SPECIES_NECROZMA_DAWN_WINGS") return false;

  if (!(G.ai.aiFlags & C.AI_SCRIPT_CHECK_GOOD_MOVE)) return false;

  // A player who didn't Mega Evolve on the first turn probably won't yet.
  if (!G.disableStructs[bank].isFirstTurn) return false;

  const megaSpecies = GetMegaSpecies(SPECIES(bank), ITEM(bank), G.battleMons[bank].moves);
  if (megaSpecies !== "SPECIES_NONE" && !ShouldReplaceTypesWithCamomons()) {
    // A type change could be used to bait the AI.
    if (gBaseStats(megaSpecies).type1 !== G.battleMons[bank].type1 || gBaseStats(megaSpecies).type2 !== G.battleMons[bank].type2)
      return false;
  }

  return true;
}

export function ClearMovePredictionsOnBank(bank: number): void {
  for (let i = 0; i < G.battlersCount; ++i) G.newBS.ai.movePredictions[i][bank] = "MOVE_NONE";
}

export * from "./util_b.ts";
