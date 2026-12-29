// ai_advanced.c: fighting classes (what role a Pokémon plays, guessed from its moveset) and the helpers the score
// passes use to decide when to protect, recover, set up, pivot, phaze... plus the Increase*Viability functions that
// add class-dependent bonuses to a move's score.
//
// The C passes scores as `s16*`; here every Increase*Viability function takes the score and returns the new one.
// IncreaseViabilityForSpeedControl also returns a flag, so it returns `{ result, originalViability }`.

import {
  C, G, ABILITY, BATTLER_ALIVE, BATTLER_SEMI_INVULNERABLE, FOE, IS_BEHIND_SUBSTITUTE, MAX_MON_MOVES, MOVE_FFFF,
  PARTNER, PARTY_SIZE, SIDE, STAT_STAGE, STAT_STAGE_MAX, B_SIDE_PLAYER, gBitTable, idiv, toS8, toU8, toU16,
  toU32, RADICAL_RED,
} from "./state.ts";
import { gBattleMoves, gItemEffectTable } from "./data.ts";
import {
  AccuracyCalc, AffectedByRain, AffectedBySun, AI_SpecialTypeCalc, BankSideHasTwoTrainers, CalcMoveSplit,
  CalcMoveSplitFromParty, CalcStrengthSapHealAmount, CanBeBurned, CanBeChoiceLocked, CanBePoisoned, CheckGrounding,
  GetBaseCurrentHP, GetBaseMaxHP, GetBaseMoveTarget, GetMaxMove, GetMonAbility, GetNextRaidShieldHP,
  GetRaidBattleRepeatedAttackChance, HasMonToSwitchTo, HasRaidShields, IsAffectedByFocusSash, IsAffectedBySturdy,
  IsChoiceItemEffectOrAbility, IsDamageHalvedDueToFullHP, IsDynamaxed, IsHealBlocked, IsMoxieAbility, IsOfType,
  IsPlusMinusAbility, IsRaidBattle, IsTrickRoomActive, ITEM_EFFECT, LoadPartyRange, MathMax, MathMin,
  MoveBlockedBySubstitute, MoveInMoveset, SpeedCalc, SPLIT, StatsMaxed, ViableMonCountFromBank,
  ViableMonCountFromBankLoadPartyRange, WEATHER_HAS_EFFECT,
} from "./bridge.ts";
import {
  AnyUsefulOffseniveStatIsRaised, AnyUsefulStatIsRaised, BadIdeaToFreeze, BadIdeaToPutToSleep, Can2HKO,
  CanBeFlinched, CanKnockOut, CanKnockOutAfterHealing, CanKnockOutWithChipDamage, CanKnockOutWithoutMove,
  CanMovePredictionProtectAgainstMove, EnduresAHitFromFullHealth, GetAIChosenMove, GetDoubleKillingScore,
  GetFinalAIMoveDamage, GetSecondaryEffectDamage, GetStrongestMove, GoodIdeaToSwapStatStages, HasProtectionMoveInMoveset,
  HasUsedMoveWithEffect, HealingMoveInMoveset, IncreaseViability, IsBankIncapacitated, IsDamagingMoveUnusable,
  IsMovePredictionHealingMove, IsMovePredictionSemiInvulnerable, IsPredictedToSwitch, IsTakingSecondaryDamage,
  IsTrapped, IsUsefulToFlinchTarget, IsValidMovePrediction, MoveEffectInMoveset, MoveInMovesetAndUsable,
  MoveKnocksOutXHits, MoveWouldHitFirst, MultiHitMoveWithSplitInMovesetThatAffects, PhysicalMoveInMoveset,
  RealPhysicalMoveInMoveset, ShouldAIDynamax, SpecialMoveInMoveset, WillBeFasterAfterMoveSpeedBuff,
  WillFaintFromSecondaryDamage, WillTakeSignificantDamageFromEntryHazards, PriorityMoveInMoveset,
} from "./util.ts";
import { GetMostSuitableMonToSwitchIntoFlags } from "./switching.ts";
import { GetAI_ItemType } from "./master.ts";

// ---------- Fighting classes (an enum local to ai_advanced.c) ----------

export const FIGHT_CLASS_NONE = 0;
export const FIGHT_CLASS_SWEEPER_KILL = 1;
export const FIGHT_CLASS_SWEEPER_SETUP_STATS = 2;
export const FIGHT_CLASS_SWEEPER_SETUP_STATUS = 3;
export const FIGHT_CLASS_SWEEPER_SETUP_SCREENS = 4;
export const FIGHT_CLASS_STALL = 5;
export const FIGHT_CLASS_TEAM_SUPPORT_BATON_PASS = 6;
export const FIGHT_CLASS_TEAM_SUPPORT_CLERIC = 7;
export const FIGHT_CLASS_TEAM_SUPPORT_SCREENS = 8;
export const FIGHT_CLASS_TEAM_SUPPORT_PHAZING = 9;
export const FIGHT_CLASS_ENTRY_HAZARDS = 10;
// Doubles-only classes
export const FIGHT_CLASS_DOUBLES_ALL_OUT_ATTACKER = 11;
export const FIGHT_CLASS_DOUBLES_SETUP_ATTACKER = 12;
export const FIGHT_CLASS_DOUBLES_TRICK_ROOM_ATTACKER = 13;
export const FIGHT_CLASS_DOUBLES_TRICK_ROOM_SETUP = 14;
export const FIGHT_CLASS_DOUBLES_UTILITY = 15;
export const FIGHT_CLASS_DOUBLES_PHAZING = 16;
export const FIGHT_CLASS_DOUBLES_TEAM_SUPPORT = 17;
/** Same as DOUBLES_TEAM_SUPPORT, except partners don't Helping Hand it. */
export const FIGHT_CLASS_DOUBLES_TOTAL_TEAM_SUPPORT = 18;
export const NUM_FIGHT_CLASSES = 19;

/** gDoublesDamageViabilityMapping[class - FIGHT_CLASS_DOUBLES_ALL_OUT_ATTACKER][doublesKillingScore]: the score bonus
 * a damaging move gets in doubles, per doubles class, for each of the 13 levels (0..BEST_DOUBLES_KO_SCORE) of the
 * doubles killing score. Index 0 is unused (0). */
export const gDoublesDamageViabilityMapping: readonly (readonly number[])[] = [
  /* ALL_OUT_ATTACKER */ [0, 9, 9, 9, 9, 10, 11, 11, 13, 14, 16, 17, 19],
  /* SETUP_ATTACKER */ [0, 4, 4, 4, 4, 9, 11, 11, 12, 13, 15, 16, 19],
  /* TRICK_ROOM_ATTACKER */ [0, 3, 3, 3, 3, 9, 10, 10, 11, 14, 15, 16, 18],
  /* TRICK_ROOM_SETUP */ [0, 1, 1, 1, 1, 1, 2, 2, 3, 4, 5, 6, 18],
  /* UTILITY */ [0, 1, 1, 1, 1, 1, 1, 1, 2, 3, 8, 9, 18],
  /* PHAZING */ [0, 4, 4, 4, 4, 4, 4, 4, 5, 6, 7, 8, 18],
  /* TEAM_SUPPORT */ [0, 2, 2, 2, 2, 2, 2, 2, 2, 2, 7, 9, 16],
  /* TOTAL_TEAM_SUPPORT */ [0, 2, 2, 2, 2, 2, 2, 2, 2, 2, 7, 9, 16],
];

/** A row of gDoublesDamageViabilityMapping. */
function doublesDamageViability(fightClass: number, score: number): number {
  // TODO(port): with a singles class the C indexes before the start of the table (reads unrelated memory); the
  // callers only get here in doubles, so a missing row/column reads 0.
  return gDoublesDamageViabilityMapping[fightClass - FIGHT_CLASS_DOUBLES_ALL_OUT_ATTACKER]?.[score] ?? 0;
}

// ai_advanced.c redefines IS_DOUBLE_BATTLE: a double battle only counts while there are two foes or a partner alive
// (relative to bankAtk). IS_SINGLE_BATTLE expands through it.
function IS_DOUBLE_BATTLE(bankAtk: number): boolean {
  return (G.battleTypeFlags & C.BATTLE_TYPE_DOUBLE) !== 0
    && ((BATTLER_ALIVE(FOE(bankAtk)) && BATTLER_ALIVE(PARTNER(FOE(bankAtk)))) || BATTLER_ALIVE(PARTNER(bankAtk)));
}
const IS_SINGLE_BATTLE = (bankAtk: number) => !IS_DOUBLE_BATTLE(bankAtk);

const BANK_RAID_BOSS = C.B_POSITION_OPPONENT_LEFT;

/** STAT_STAGE for the stat values that aren't real stats (0xFE "all", 0xFF Spectral Thief, or a score passed as a stat
 * by IncreasePsychUpViability): the C reads past the end of statStages there. */
function statStageAny(bank: number, stat: number): number {
  // TODO(port): out-of-range reads of gBattleMons[bank].statStages read unrelated RAM in the game; treated as 0.
  return G.battleMons[bank].statStages[stat - 1] ?? 0;
}

/** gSideStatuses[bank]: a few places index the side array with a battler id. */
function sideStatusesByBank(bank: number): number {
  // Quirk: the C uses the battler id as the side index. Banks 0 and 1 happen to be right; banks 2 and 3 read past the
  // two-entry array. TODO(port): the game reads the bytes after gSideStatuses there; treated as 0 (no screens).
  return G.sideStatuses[bank] ?? 0;
}

/** The final `*originalViability = MathMin(viability, 255)` (MathMin works on u32, so a negative score becomes 255). */
const capViability = (viability: number) => MathMin(toU32(viability), 255);

// ---------- Class tests ----------

export function IsClassSweeper(fightClass: number): boolean {
  return fightClass === FIGHT_CLASS_SWEEPER_KILL
    || fightClass === FIGHT_CLASS_SWEEPER_SETUP_STATS
    || fightClass === FIGHT_CLASS_SWEEPER_SETUP_STATUS;
}

export function IsClassKillerSweeper(fightClass: number): boolean {
  return fightClass === FIGHT_CLASS_SWEEPER_KILL;
}

export function IsClassSetupSweeper(fightClass: number): boolean {
  return fightClass === FIGHT_CLASS_SWEEPER_SETUP_STATS;
}

export function IsClassStatusSweeper(fightClass: number): boolean {
  return fightClass === FIGHT_CLASS_SWEEPER_SETUP_STATUS;
}

export function IsClassStall(fightClass: number): boolean {
  return fightClass === FIGHT_CLASS_STALL;
}

export function IsClassTeamSupport(fightClass: number): boolean {
  return fightClass === FIGHT_CLASS_TEAM_SUPPORT_BATON_PASS
    || fightClass === FIGHT_CLASS_TEAM_SUPPORT_CLERIC
    || fightClass === FIGHT_CLASS_TEAM_SUPPORT_SCREENS
    || fightClass === FIGHT_CLASS_TEAM_SUPPORT_PHAZING;
}

export function IsClassBatonPass(fightClass: number): boolean {
  return fightClass === FIGHT_CLASS_TEAM_SUPPORT_BATON_PASS;
}

export function IsClassScreener(fightClass: number): boolean {
  return fightClass === FIGHT_CLASS_TEAM_SUPPORT_SCREENS || fightClass === FIGHT_CLASS_SWEEPER_SETUP_SCREENS;
}

export function IsClassSupportScreener(fightClass: number): boolean {
  return IsClassScreener(fightClass) && IsClassTeamSupport(fightClass);
}

export function IsClassCleric(fightClass: number): boolean {
  return fightClass === FIGHT_CLASS_TEAM_SUPPORT_CLERIC;
}

export function IsClassDoublesPhazer(fightClass: number): boolean {
  return fightClass === FIGHT_CLASS_DOUBLES_PHAZING;
}

export function IsClassPhazer(fightClass: number): boolean {
  return fightClass === FIGHT_CLASS_TEAM_SUPPORT_PHAZING || IsClassDoublesPhazer(fightClass);
}

export function IsClassEntryHazards(fightClass: number): boolean {
  return fightClass === FIGHT_CLASS_ENTRY_HAZARDS;
}

export function IsClassDoublesAllOutAttacker(fightClass: number): boolean {
  return fightClass === FIGHT_CLASS_DOUBLES_ALL_OUT_ATTACKER;
}

export function IsClassDoublesSetupAttacker(fightClass: number): boolean {
  return fightClass === FIGHT_CLASS_DOUBLES_SETUP_ATTACKER;
}

export function IsClassDoublesTrickRoomSetup(fightClass: number): boolean {
  return fightClass === FIGHT_CLASS_DOUBLES_TRICK_ROOM_SETUP;
}

export function IsClassDoublesTrickRoomer(fightClass: number): boolean {
  return fightClass === FIGHT_CLASS_DOUBLES_TRICK_ROOM_ATTACKER || fightClass === FIGHT_CLASS_DOUBLES_TRICK_ROOM_SETUP;
}

export function IsClassDoublesUtility(fightClass: number): boolean {
  return fightClass === FIGHT_CLASS_DOUBLES_UTILITY;
}

export function IsClassDoublesTeamSupport(fightClass: number): boolean {
  return fightClass === FIGHT_CLASS_DOUBLES_TEAM_SUPPORT || fightClass === FIGHT_CLASS_DOUBLES_TOTAL_TEAM_SUPPORT;
}

export function IsClassDoublesTotalTeamSupport(fightClass: number): boolean {
  return fightClass === FIGHT_CLASS_DOUBLES_TOTAL_TEAM_SUPPORT;
}

export function IsClassDoublesSpecific(fightClass: number): boolean {
  return fightClass === FIGHT_CLASS_DOUBLES_ALL_OUT_ATTACKER
    || fightClass === FIGHT_CLASS_DOUBLES_SETUP_ATTACKER
    || fightClass === FIGHT_CLASS_DOUBLES_TRICK_ROOM_ATTACKER
    || fightClass === FIGHT_CLASS_DOUBLES_TRICK_ROOM_SETUP
    || fightClass === FIGHT_CLASS_DOUBLES_UTILITY
    || fightClass === FIGHT_CLASS_DOUBLES_PHAZING
    || fightClass === FIGHT_CLASS_DOUBLES_TEAM_SUPPORT
    || fightClass === FIGHT_CLASS_DOUBLES_TOTAL_TEAM_SUPPORT;
}

export function IsClassDoublesAttacker(fightClass: number): boolean {
  return fightClass === FIGHT_CLASS_DOUBLES_ALL_OUT_ATTACKER
    || fightClass === FIGHT_CLASS_DOUBLES_TRICK_ROOM_ATTACKER
    || fightClass === FIGHT_CLASS_DOUBLES_SETUP_ATTACKER;
}

export function IsClassDamager(fightClass: number): boolean {
  return IsClassSweeper(fightClass) || IsClassDoublesAttacker(fightClass)
    || fightClass === FIGHT_CLASS_SWEEPER_SETUP_SCREENS;
}

export function IsClassGoodToTaunt(fightClass: number): boolean {
  return fightClass === FIGHT_CLASS_STALL
    || fightClass === FIGHT_CLASS_SWEEPER_SETUP_SCREENS
    || fightClass === FIGHT_CLASS_TEAM_SUPPORT_BATON_PASS
    || fightClass === FIGHT_CLASS_TEAM_SUPPORT_CLERIC
    || fightClass === FIGHT_CLASS_TEAM_SUPPORT_SCREENS
    || fightClass === FIGHT_CLASS_ENTRY_HAZARDS
    || fightClass === FIGHT_CLASS_DOUBLES_TRICK_ROOM_SETUP
    || fightClass === FIGHT_CLASS_DOUBLES_UTILITY
    || fightClass === FIGHT_CLASS_DOUBLES_TEAM_SUPPORT
    || fightClass === FIGHT_CLASS_DOUBLES_TOTAL_TEAM_SUPPORT;
}

// ---------- Fighting class prediction ----------

/** The battler's class, cached in gNewBS->ai.fightingStyle. */
export function GetBankFightingStyle(bank: number): number {
  if (G.newBS.ai.fightingStyle[bank] === 0xff) G.newBS.ai.fightingStyle[bank] = PredictBankFightingStyle(bank);
  return G.newBS.ai.fightingStyle[bank];
}

export function PredictBankFightingStyle(bank: number): number {
  const ability = ABILITY(bank);
  const itemEffect = ITEM_EFFECT(bank);

  if (IsDynamaxed(bank)) {
    const isRaidBoss = IsRaidBattle() && bank === BANK_RAID_BOSS;
    const moves: string[] = ["MOVE_NONE", "MOVE_NONE", "MOVE_NONE", "MOVE_NONE"];
    for (let i = 0; i < MAX_MON_MOVES; ++i) {
      // A Raid boss keeps its status moves (it can't use Max Guard).
      if (isRaidBoss && SPLIT(G.battleMons[bank].moves[i]) === C.SPLIT_STATUS) moves[i] = G.battleMons[bank].moves[i];
      else moves[i] = GetMaxMove(bank, i);
    }
    return PredictFightingStyle(moves, ability, itemEffect, bank);
  }

  return PredictFightingStyle(G.battleMons[bank].moves, ability, itemEffect, bank);
}

/**
 * Guesses a class from a moveset. bank is 0xFF when there is no battler (party spreads in build_pokemon.c, not used
 * here). With 0xFF, SIDE(bank) is our `bank & 1` (the C reads gBattlerPositions out of range) and FOE(bank) is 0.
 */
export function PredictFightingStyle(moves: readonly string[], ability: string, itemEffect: string, bank: number): number {
  let fightClass = FIGHT_CLASS_NONE;
  let attackMoveNum = 0;
  let entryHazardNum = 0;
  let reflectionNum = 0;
  let statusMoveNum = 0;
  let boostingMove = false;
  let healingMove = false;
  let auroraVeil = false;
  let phazingMove = false;

  let isSingleBattle: boolean;
  if (bank === 0xff) isSingleBattle = (G.battleTypeFlags & C.BATTLE_TYPE_DOUBLE) === 0;
  else isSingleBattle = !IS_DOUBLE_BATTLE(bank);

  if (isSingleBattle) {
    let leechSeed = false;
    let protectionMove = false;

    for (let i = 0; i < MAX_MON_MOVES; ++i) {
      const move = moves[i];
      const moveEffect = gBattleMoves(move).effect;

      if (move === "MOVE_NONE") continue;

      // Baton Pass makes a Baton Passer only with a teammate to pass to; otherwise it is classified by its effect.
      let checkEffect = true;
      if (move === "MOVE_BATONPASS") {
        if (bank !== 0xff) {
          if (ViableMonCountFromBankLoadPartyRange(bank) > 1) {
            fightClass = FIGHT_CLASS_TEAM_SUPPORT_BATON_PASS;
            checkEffect = false;
          }
        } else {
          fightClass = FIGHT_CLASS_TEAM_SUPPORT_BATON_PASS;
          checkEffect = false;
        }
      }

      if (checkEffect) {
        switch (moveEffect) {
          case "EFFECT_ROAR":
            phazingMove = true; // maybe only there to break set-ups
            break;
          case "EFFECT_HAZE":
          case "EFFECT_REMOVE_TARGET_STAT_CHANGES":
            fightClass = FIGHT_CLASS_TEAM_SUPPORT_PHAZING;
            break;
          case "EFFECT_WISH":
          case "EFFECT_HEAL_BELL":
            fightClass = FIGHT_CLASS_TEAM_SUPPORT_CLERIC;
            break;
          case "EFFECT_REFLECT":
            if (move === "MOVE_AURORAVEIL") {
              // Counts as two screens when Aurora Veil isn't already up (hail isn't checked).
              if (!G.newBS.AuroraVeilTimers[SIDE(bank)]) auroraVeil = true;
            } else ++reflectionNum;
            break;
          case "EFFECT_LIGHT_SCREEN":
            ++reflectionNum;
            break;
          case "EFFECT_LEECH_SEED":
            leechSeed = true;
            break;
          case "EFFECT_PROTECT":
            protectionMove = true;
            break;
          case "EFFECT_TRAP":
          case "EFFECT_MEAN_LOOK":
            fightClass = FIGHT_CLASS_STALL;
            break;
          default:
            if (IsChoiceItemEffectOrAbility(itemEffect, ability) || itemEffect === "HOLD_EFFECT_ASSAULT_VEST")
              fightClass = FIGHT_CLASS_SWEEPER_KILL;
            else if (moveEffect === "EFFECT_RESTORE_HP" || moveEffect === "EFFECT_MORNING_SUN"
              || moveEffect === "EFFECT_SWALLOW")
              healingMove = true;
        }
      }

      if (fightClass !== FIGHT_CLASS_NONE) break;

      if (SPLIT(move) !== C.SPLIT_STATUS) ++attackMoveNum;

      // Radical Red's boosting list (per rr-calc): no ATK_SPATK_UP, ATK_ACC_UP or DEF_SPD_UP, but ATTACK_UP_HIT
      // (Power-Up Punch, Meteor Mash...) counts.
      if (RADICAL_RED() && (moveEffect === "EFFECT_ATK_SPATK_UP" || moveEffect === "EFFECT_ATK_ACC_UP"
        || moveEffect === "EFFECT_DEF_SPD_UP")) {
        if (SPLIT(move) === C.SPLIT_STATUS) ++statusMoveNum;
        continue;
      }
      if (RADICAL_RED() && moveEffect === "EFFECT_ATTACK_UP_HIT") {
        boostingMove = true;
        continue;
      }

      switch (moveEffect) {
        case "EFFECT_ATTACK_UP":
        case "EFFECT_DEFENSE_UP":
        case "EFFECT_SPEED_UP":
        case "EFFECT_SPECIAL_ATTACK_UP":
        case "EFFECT_SPECIAL_DEFENSE_UP":
        case "EFFECT_ACCURACY_UP":
        case "EFFECT_EVASION_UP":
        case "EFFECT_ATK_SPATK_UP":
        case "EFFECT_ATK_ACC_UP":
        case "EFFECT_DEF_SPD_UP":
        case "EFFECT_ATTACK_UP_2":
        case "EFFECT_DEFENSE_UP_2":
        case "EFFECT_SPEED_UP_2":
        case "EFFECT_SPECIAL_ATTACK_UP_2":
        case "EFFECT_SPECIAL_DEFENSE_UP_2":
        case "EFFECT_ACCURACY_UP_2":
        case "EFFECT_EVASION_UP_2":
        case "EFFECT_COSMIC_POWER":
        case "EFFECT_DRAGON_DANCE":
        case "EFFECT_CALM_MIND":
        case "EFFECT_BULK_UP":
          boostingMove = true;
          break;
        case "EFFECT_SPIKES": {
          // Hazards already fully set don't count.
          const foeTimers = G.sideTimers[SIDE(FOE(bank))];
          switch (move) {
            case "MOVE_STEALTHROCK":
              if (foeTimers.srAmount === 0) ++entryHazardNum;
              break;
            case "MOVE_TOXICSPIKES":
              if (foeTimers.tspikesAmount < 2) ++entryHazardNum;
              break;
            case "MOVE_STICKYWEB":
              if (!foeTimers.stickyWeb) ++entryHazardNum;
              break;
            default: // Spikes
              if (foeTimers.spikesAmount < 3) ++entryHazardNum;
              break;
          }
          break;
        }
        default:
          if (SPLIT(move) === C.SPLIT_STATUS) ++statusMoveNum;
      }
    }

    if (fightClass === FIGHT_CLASS_NONE) {
      if (RADICAL_RED() && (reflectionNum >= 1 || auroraVeil)) {
        // Radical Red: any screen makes a support screener (per rr-calc).
        fightClass = FIGHT_CLASS_TEAM_SUPPORT_SCREENS;
      } else if (reflectionNum >= 2 || auroraVeil) {
        fightClass = attackMoveNum >= 2 ? FIGHT_CLASS_SWEEPER_SETUP_SCREENS : FIGHT_CLASS_TEAM_SUPPORT_SCREENS;
      } else if (entryHazardNum >= 1) {
        fightClass = phazingMove ? FIGHT_CLASS_TEAM_SUPPORT_PHAZING : FIGHT_CLASS_ENTRY_HAZARDS;
      } else if (attackMoveNum >= 3) {
        if (boostingMove) fightClass = FIGHT_CLASS_SWEEPER_SETUP_STATS;
        else if (statusMoveNum > 0) fightClass = FIGHT_CLASS_SWEEPER_SETUP_STATUS;
        else if (phazingMove) fightClass = FIGHT_CLASS_SWEEPER_SETUP_STATUS;
        else fightClass = FIGHT_CLASS_SWEEPER_KILL;
      } else if (leechSeed && protectionMove) fightClass = FIGHT_CLASS_STALL;
      else if (attackMoveNum >= 2 && (boostingMove || statusMoveNum > 0 || phazingMove)) {
        if (boostingMove) fightClass = FIGHT_CLASS_SWEEPER_SETUP_STATS;
        else if (statusMoveNum > 0 || phazingMove) fightClass = FIGHT_CLASS_SWEEPER_SETUP_STATUS;
      } else if (healingMove) fightClass = FIGHT_CLASS_STALL;
      else fightClass = FIGHT_CLASS_STALL; // the default
    }
  } else {
    // Doubles
    let hasTrickRoom = false;
    let hasPhazing = false;
    let hasRedirection = false;
    let hasTeamSupport = false;
    let hasPivot = false;
    let hasPersonalProtect = false;
    let hasFakeOut = false;
    let numOffensiveBoostingMoves = 0;

    for (let i = 0; i < MAX_MON_MOVES; ++i) {
      const move = moves[i];
      const moveEffect = gBattleMoves(move).effect;

      if (move === "MOVE_NONE") continue;

      if (move === "MOVE_TRICKROOM") hasTrickRoom = true;
      else {
        switch (moveEffect) {
          case "EFFECT_ATTACK_UP":
          case "EFFECT_SPEED_UP":
          case "EFFECT_SPECIAL_ATTACK_UP":
          case "EFFECT_ACCURACY_UP":
          case "EFFECT_ATTACK_UP_2":
          case "EFFECT_SPEED_UP_2":
          case "EFFECT_SPECIAL_ATTACK_UP_2":
          case "EFFECT_ACCURACY_UP_2":
          case "EFFECT_DRAGON_DANCE":
          case "EFFECT_CALM_MIND":
          case "EFFECT_BULK_UP":
          case "EFFECT_ATK_ACC_UP":
            ++numOffensiveBoostingMoves;
            break;
          case "EFFECT_ATK_SPATK_UP":
            // Rototiller and Gear Up only count when they would boost the user itself.
            if (move === "MOVE_ROTOTILLER") {
              if (bank === 0xff || !IsOfType(bank, "Grass") || !CheckGrounding(bank)) break;
            } else if (move === "MOVE_GEARUP") {
              if (!IsPlusMinusAbility(ability)) break;
            }
            ++numOffensiveBoostingMoves;
            break;
          case "EFFECT_ROAR":
          case "EFFECT_HAZE":
          case "EFFECT_REMOVE_TARGET_STAT_CHANGES":
            hasPhazing = true;
            break;
          case "EFFECT_FOLLOW_ME":
            hasRedirection = true;
            break;
          case "EFFECT_REFLECT":
          case "EFFECT_LIGHT_SCREEN":
          case "EFFECT_HEAL_BELL":
          case "EFFECT_SAFEGUARD":
          case "EFFECT_MIST":
            hasTeamSupport = true;
            break;
          case "EFFECT_TEAM_EFFECTS":
            if (move !== "MOVE_MAGNETRISE") hasTeamSupport = true;
            break;
          case "EFFECT_BATON_PASS":
            if (move !== "MOVE_BATONPASS") hasPivot = true; // U-turn, Volt Switch...
            break;
          case "EFFECT_SUPERPOWER":
            if (itemEffect === "HOLD_EFFECT_EJECT_PACK" && move !== "MOVE_HYPERSPACEHOLE") hasPivot = true;
            break;
          case "EFFECT_FAKE_OUT":
            if (move === "MOVE_FAKEOUT") hasFakeOut = true;
            break;
          case "EFFECT_PROTECT":
            // Team protections (Quick Guard, Wide Guard, Crafty Shield, Mat Block) and Endure don't count.
            if (move === "MOVE_QUICKGUARD" || move === "MOVE_WIDEGUARD" || move === "MOVE_CRAFTYSHIELD") {
              // nothing
            } else if (move === "MOVE_MATBLOCK") {
              // nothing
            } else if (move !== "MOVE_ENDURE") hasPersonalProtect = true;
            break;
        }
      }

      if (fightClass !== FIGHT_CLASS_NONE) break;

      // Nuzzle and Fake Out are there for their side effects.
      if (SPLIT(move) !== C.SPLIT_STATUS && move !== "MOVE_NUZZLE" && move !== "MOVE_FAKEOUT") ++attackMoveNum;
    }

    if (fightClass === FIGHT_CLASS_NONE) {
      const trickRoomItem = itemEffect === "HOLD_EFFECT_ROOM_SERVICE" || itemEffect === "HOLD_EFFECT_IRON_BALL"
        || itemEffect === "HOLD_EFFECT_MACHO_BRACE";
      if (hasTrickRoom) {
        fightClass = attackMoveNum <= 1 ? FIGHT_CLASS_DOUBLES_TRICK_ROOM_SETUP : FIGHT_CLASS_DOUBLES_TRICK_ROOM_ATTACKER;
      } else if (hasRedirection || (ability === "ABILITY_INTIMIDATE" && hasFakeOut) || (hasFakeOut && hasPivot)) {
        fightClass = FIGHT_CLASS_DOUBLES_UTILITY;
      } else if (hasPhazing) {
        if (attackMoveNum === 3 || (attackMoveNum === 2 && hasPersonalProtect))
          fightClass = FIGHT_CLASS_DOUBLES_SETUP_ATTACKER;
        else fightClass = FIGHT_CLASS_DOUBLES_PHAZING;
      } else if (attackMoveNum >= MAX_MON_MOVES || (attackMoveNum === 3 && hasPersonalProtect)) {
        fightClass = trickRoomItem ? FIGHT_CLASS_DOUBLES_TRICK_ROOM_ATTACKER : FIGHT_CLASS_DOUBLES_ALL_OUT_ATTACKER;
      } else if (attackMoveNum + numOffensiveBoostingMoves >= 3
        || (attackMoveNum + numOffensiveBoostingMoves === 2 && hasPersonalProtect)) {
        fightClass = trickRoomItem ? FIGHT_CLASS_DOUBLES_TRICK_ROOM_ATTACKER : FIGHT_CLASS_DOUBLES_SETUP_ATTACKER;
      } else if (hasTeamSupport) {
        fightClass = attackMoveNum <= 1 ? FIGHT_CLASS_DOUBLES_TOTAL_TEAM_SUPPORT : FIGHT_CLASS_DOUBLES_TEAM_SUPPORT;
      } else {
        fightClass = FIGHT_CLASS_DOUBLES_UTILITY; // the default
      }
    }
  }

  return fightClass;
}

// ---------- Doubles target tie-breaks ----------

/** On a score tie between targets: go for the move that KOs more foes? */
export function ShouldPrioritizeKOingFoesDoubles(bank: number): boolean {
  if (SIDE(bank) === B_SIDE_PLAYER) return true; // AI partners always go for KOs
  if (toU32(G.ai.aiFlags) <= C.AI_SCRIPT_CHECK_BAD_MOVE) return true;
  if (IsClassDoublesAttacker(GetBankFightingStyle(bank))) return true;
  return false;
}

/** On a score tie between targets: go for the higher damage percentage? */
export function ShouldPrioritizeMostDamageDoubles(bank: number): boolean {
  if (SIDE(bank) === B_SIDE_PLAYER) return true;
  if (toU32(G.ai.aiFlags) <= C.AI_SCRIPT_SEMI_SMART) return true;
  if (IsClassDoublesAttacker(GetBankFightingStyle(bank))) return G.rng.below(4, 1); // AIRandom() % 4 == 0
  return false;
}

/** On a score tie where both targets take over half their HP: go for the more dangerous one? */
export function ShouldPrioritizeDangerousTarget(bank: number): boolean {
  if (SIDE(bank) === B_SIDE_PLAYER) return true;
  if (toU32(G.ai.aiFlags) <= C.AI_SCRIPT_SEMI_SMART) return false;
  if (IsClassDoublesAttacker(GetBankFightingStyle(bank))) return true;
  return false;
}

// ---------- Should* helpers ----------

export function ShouldTrap(bankAtk: number, bankDef: number, move: string, fightClass: number): boolean {
  if (WillFaintFromSecondaryDamage(bankAtk)) return false;

  if (IsClassStall(fightClass)) {
    if (!HasMonToSwitchTo(bankDef)) return false;

    if (MoveWouldHitFirst(move, bankAtk, bankDef)) {
      if (!CanKnockOut(bankDef, bankAtk)) return true;
    } else if (!CanKnockOut(bankDef, bankAtk) && !Can2HKO(bankDef, bankAtk)) return true;
  }

  return false;
}

/** How much HP the move (or MOVE_FFFF: an item) would restore; u16. */
export function GetAmountToRecoverBy(bankAtk: number, bankDef: number, move: string): number {
  if (move === MOVE_FFFF) // item: assume a full heal
    return toU16(G.battleMons[bankAtk].maxHP - G.battleMons[bankAtk].hp);

  if (IsHealBlocked(bankAtk)) return 0;

  let amountToRecover = 0;
  const curHp = toU16(GetBaseCurrentHP(bankAtk));
  const maxHp = toU16(GetBaseMaxHP(bankAtk));

  switch (gBattleMoves(move).effect) {
    case "EFFECT_RESTORE_HP":
      if (move === "MOVE_LIFEDEW" || move === "MOVE_JUNGLEHEALING") amountToRecover = MathMax(1, idiv(maxHp, 4));
      else amountToRecover = MathMax(1, idiv(maxHp, 2));
      break;

    case "EFFECT_MORNING_SUN":
      if (G.battleWeather === 0 || G.battleWeather & C.WEATHER_AIR_CURRENT_PRIMAL || !WEATHER_HAS_EFFECT()) {
        amountToRecover = MathMax(1, idiv(maxHp, 2));
        break;
      }
      if (move === "MOVE_SHOREUP") {
        if (G.battleWeather & C.WEATHER_SANDSTORM_ANY) amountToRecover = maxHp;
        else amountToRecover = MathMax(1, idiv(maxHp, 2));
      } else if (G.battleWeather & C.WEATHER_SUN_ANY) {
        if (AffectedBySun(bankAtk)) amountToRecover = maxHp;
        else amountToRecover = MathMax(1, idiv(maxHp, 2));
      } else if (G.battleWeather !== 0) amountToRecover = MathMax(1, idiv(maxHp, 4));
      else amountToRecover = MathMax(1, idiv(maxHp, 2));
      break;

    case "EFFECT_SWALLOW":
      switch (G.disableStructs[bankAtk].stockpileCounter) {
        case 1:
          amountToRecover = MathMax(1, idiv(maxHp, 4));
          break;
        case 2:
          amountToRecover = MathMax(1, idiv(maxHp, 2));
          break;
        case 3:
          amountToRecover = maxHp;
          break;
      }
      break;

    case "EFFECT_REST":
      amountToRecover = maxHp;
      break;

    case "EFFECT_DREAM_EATER":
    case "EFFECT_ABSORB": {
      // Dream Eater fails unless the target sleeps.
      if (gBattleMoves(move).effect === "EFFECT_DREAM_EATER" && ABILITY(bankDef) !== "ABILITY_COMATOSE"
        && !(G.battleMons[bankDef].status1 & C.STATUS1_SLEEP))
        break;
      if (move === "MOVE_STRENGTHSAP") {
        amountToRecover = toU16(CalcStrengthSapHealAmount(bankAtk, bankDef) * -1);
      } else {
        const predictedDmg = toU16(GetFinalAIMoveDamage(move, bankAtk, bankDef, 1, null));
        // The AI's own estimate: 75% for Oblivion Wing / Draining Kiss, 50% otherwise (unlike the battle engine,
        // where every draining move heals 75%; see PORTING.md).
        if (move === "MOVE_OBLIVIONWING" || move === "MOVE_DRAININGKISS")
          amountToRecover = toU16(MathMax(1, idiv(75 * predictedDmg, 100)));
        else amountToRecover = toU16(MathMax(1, idiv(predictedDmg, 2)));
        // Quirk: Big Root replaces the estimate with 130% of the damage instead of boosting it.
        if (ITEM_EFFECT(bankAtk) === "HOLD_EFFECT_BIG_ROOT") amountToRecover = toU16(idiv(13 * predictedDmg, 10));
      }
      break;
    }

    case "EFFECT_PAIN_SPLIT": {
      const finalHp = toU16(MathMax(1, idiv(curHp + GetBaseCurrentHP(bankDef), 2)));
      if (finalHp > curHp) amountToRecover = finalHp - curHp;
      break;
    }

    case "EFFECT_PROTECT": {
      // Protecting stalls a turn: count the end-of-turn healing.
      const ability = ABILITY(bankAtk);
      const itemEffect = ITEM_EFFECT(bankAtk);

      // Quirk: Ingrain and Aqua Ring only count when holding Big Root.
      if (G.statuses3[bankAtk] & C.STATUS3_ROOTED) {
        const hp = MathMax(1, idiv(maxHp, 16));
        if (itemEffect === "HOLD_EFFECT_BIG_ROOT") amountToRecover = toU16(amountToRecover + idiv(130 * hp, 100));
      }
      if (G.statuses3[bankAtk] & C.STATUS3_AQUA_RING) {
        const hp = MathMax(1, idiv(maxHp, 16));
        if (itemEffect === "HOLD_EFFECT_BIG_ROOT") amountToRecover = toU16(amountToRecover + idiv(130 * hp, 100));
      }

      for (let i = 0; i < G.battlersCount; ++i) {
        if (G.statuses3[i] & C.STATUS3_LEECHSEED && ABILITY(i) !== "ABILITY_MAGICGUARD"
          && (G.statuses3[i] & C.STATUS3_LEECHSEED_BATTLER) === bankAtk)
          amountToRecover = toU16(amountToRecover + MathMax(1, idiv(GetBaseMaxHP(i), 8)));
      }

      if (itemEffect === "HOLD_EFFECT_LEFTOVERS"
        || (itemEffect === "HOLD_EFFECT_BLACK_SLUDGE" && IsOfType(bankAtk, "Poison")))
        amountToRecover = toU16(amountToRecover + MathMax(1, idiv(maxHp, 16)));

      if (G.wishFutureKnock.wishCounter[bankAtk] > 0)
        amountToRecover = toU16(amountToRecover + MathMax(1, idiv(maxHp, 2)));

      if (G.battleWeather & C.WEATHER_RAIN_ANY && WEATHER_HAS_EFFECT() && AffectedByRain(bankAtk)) {
        if (ability === "ABILITY_RAINDISH") amountToRecover = toU16(amountToRecover + MathMax(1, idiv(maxHp, 16)));
        else if (ability === "ABILITY_DRYSKIN") amountToRecover = toU16(amountToRecover + MathMax(1, idiv(maxHp, 8)));
      }

      if (G.battleWeather & C.WEATHER_HAIL_ANY && WEATHER_HAS_EFFECT()) {
        if (ability === "ABILITY_ICEBODY") amountToRecover = toU16(amountToRecover + MathMax(1, idiv(maxHp, 16)));
      }

      if (G.battleMons[bankAtk].status1 & C.STATUS1_PSN_ANY) {
        if (ability === "ABILITY_POISONHEAL") amountToRecover = toU16(amountToRecover + MathMax(1, idiv(maxHp, 8)));
      }

      if (G.terrainType === C.GRASSY_TERRAIN && CheckGrounding(bankAtk) === C.GROUNDED)
        amountToRecover = toU16(amountToRecover + MathMax(1, idiv(maxHp, 16)));

      if (GetSecondaryEffectDamage(bankAtk) >= amountToRecover) amountToRecover = 0; // nets no HP
      break;
    }
  }

  // At most max HP - 1 (MathMin on u32).
  return toU16(MathMin(amountToRecover, toU32(G.battleMons[bankAtk].maxHP - 1)));
}

/** Is healing now worth it? move may be MOVE_FFFF (using an item). */
export function ShouldRecover(bankAtk: number, bankDef: number, move: string): boolean {
  const healAmount = GetAmountToRecoverBy(bankAtk, bankDef, move);

  if (move === MOVE_FFFF || MoveWouldHitFirst(move, bankAtk, bankDef)) {
    // Healing first
    if (CanKnockOut(bankDef, bankAtk) && !CanKnockOutAfterHealing(bankDef, bankAtk, healAmount, 1, false)) return true;

    if (Can2HKO(bankDef, bankAtk)
      && !IsBankIncapacitated(bankDef)
      && healAmount > G.battleMons[bankAtk].hp // gets back more than the foe would deal
      && (G.ai.simulatedRNG[1] & 1) === 0) // half the time
      return true;
  } else if (!CanKnockOut(bankDef, bankAtk)) {
    // The foe hits first but can't KO
    if (!IsBankIncapacitated(bankDef)
      && Can2HKO(bankDef, bankAtk)
      && !CanKnockOutAfterHealing(bankDef, bankAtk, healAmount, 1, true))
      return true;
  }

  return false;
}

function BankHoldingUsefulItemToProtectFor(bank: number): boolean {
  const ability = ABILITY(bank);
  const itemEffect = ITEM_EFFECT(bank);

  if (itemEffect === "HOLD_EFFECT_TOXIC_ORB"
    && CanBePoisoned(bank, bank, false)
    && (ability === "ABILITY_POISONHEAL" || ability === "ABILITY_TOXICBOOST" || ability === "ABILITY_QUICKFEET"
      || ability === "ABILITY_MAGICGUARD" || MoveInMoveset("MOVE_FACADE", bank)))
    return true;

  if (itemEffect === "HOLD_EFFECT_FLAME_ORB"
    && CanBeBurned(bank, bank, false)
    && (ability === "ABILITY_GUTS" || ability === "ABILITY_FLAREBOOST" || ability === "ABILITY_MAGICGUARD"
      || MoveInMoveset("MOVE_FACADE", bank)))
    return true;

  return false;
}

function BankHasAbilityUsefulToProtectFor(bankAtk: number, bankDef: number): boolean {
  switch (ABILITY(bankAtk)) {
    case "ABILITY_MOODY":
      if (!StatsMaxed(bankAtk)) return true;
      break;
    case "ABILITY_SPEEDBOOST":
      if (SpeedCalc(bankAtk) <= SpeedCalc(bankDef) && STAT_STAGE(bankAtk, C.STAT_STAGE_SPEED) < STAT_STAGE_MAX)
        return true;
      break;
  }
  return false;
}

/** Returns a ProtectQueries value: C.DONT_PROTECT, C.USE_PROTECT, C.USE_STATUS_THEN_PROTECT, C.PROTECT_FROM_ALLIES,
 * C.PROTECT_FROM_FOES. */
export function ShouldProtect(bankAtk: number, bankDef: number, move: string): number {
  const predictedMove = IsValidMovePrediction(bankDef, bankAtk);
  const predictedMoveEffect = gBattleMoves(predictedMove).effect;
  const defAbility = ABILITY(bankDef);
  const isAtkDynamaxed = IsDynamaxed(bankAtk);

  // Fainting after protecting anyway (unless the foe would get a Moxie-like boost from the KO)
  if (WillFaintFromSecondaryDamage(bankAtk) && !IsMoxieAbility(defAbility)) return C.DONT_PROTECT;

  if (IsBankIncapacitated(bankDef)) return C.DONT_PROTECT;

  if ((!isAtkDynamaxed && BankHoldingUsefulItemToProtectFor(bankAtk))
    || (!isAtkDynamaxed && BankHasAbilityUsefulToProtectFor(bankAtk, bankDef))
    || (!isAtkDynamaxed && WillFaintFromSecondaryDamage(bankDef))
    || (!isAtkDynamaxed && IsTrapped(bankDef, true) && IsTakingSecondaryDamage(bankDef, false))
    || (IsDynamaxed(bankDef) && (!IsRaidBattle() || bankDef !== BANK_RAID_BOSS) && !IsDynamaxed(bankAtk)
      && !ShouldAIDynamax(bankAtk) && SPLIT(predictedMove) !== C.SPLIT_STATUS)
    || predictedMoveEffect === "EFFECT_EXPLOSION"
    || (predictedMoveEffect === "EFFECT_SEMI_INVULNERABLE" && BATTLER_SEMI_INVULNERABLE(bankDef)
      && gBattleMoves(predictedMove).flags & C.FLAG_PROTECT_AFFECTED))
    return C.USE_PROTECT;

  // The foe is about to fall asleep and this is the AI's last Pokémon: stall the KO.
  if (G.statuses3[bankDef] & C.STATUS3_YAWN
    && !CanKnockOut(bankAtk, bankDef)
    && CanKnockOut(bankDef, bankAtk)
    && ViableMonCountFromBank(bankAtk) === 1)
    return C.USE_PROTECT;

  if (IS_SINGLE_BATTLE(bankAtk)) {
    const healAmount = GetAmountToRecoverBy(bankAtk, bankDef, move);

    if (CanKnockOut(bankDef, bankAtk)) {
      if (!isAtkDynamaxed && !CanKnockOutAfterHealing(bankDef, bankAtk, healAmount, 1, false)) return C.USE_PROTECT;
      else if (!isAtkDynamaxed && IsTakingSecondaryDamage(bankDef, false)) return C.USE_PROTECT;
      else return C.USE_STATUS_THEN_PROTECT;
    } else if (Can2HKO(bankDef, bankAtk)) {
      if (!isAtkDynamaxed && !CanKnockOutAfterHealing(bankDef, bankAtk, healAmount, 2, false)) return C.USE_PROTECT;
      else if (!isAtkDynamaxed && IsTakingSecondaryDamage(bankDef, false)) return C.USE_PROTECT;
      else return C.USE_STATUS_THEN_PROTECT;
    }
  } else {
    const partner = PARTNER(bankAtk);

    if (BATTLER_ALIVE(partner)) {
      const partnerMove = GetAIChosenMove(partner, bankDef);

      if (ABILITY(bankAtk) !== "ABILITY_TELEPATHY") {
        // The partner is using a move that hits the whole field, this mon included
        if (partnerMove !== "MOVE_NONE"
          && !isAtkDynamaxed
          && ABILITY(bankAtk) !== "ABILITY_TELEPATHY"
          && GetBaseMoveTarget(partnerMove, partner) & C.MOVE_TARGET_ALL
          && !(AI_SpecialTypeCalc(partnerMove, partner, bankAtk) & C.MOVE_RESULT_NO_EFFECT)
          && !IsDamagingMoveUnusable(partnerMove, partner, bankAtk))
          return C.PROTECT_FROM_ALLIES;
      }

      if (!isAtkDynamaxed && GetDoubleKillingScore(partnerMove, partner, bankDef) >= C.BEST_DOUBLES_KO_SCORE - 1)
        return C.PROTECT_FROM_FOES; // the partner has it covered
    }
    // Radical Red (per rr-calc): half the time once the two aren't both on their first turn out, if it didn't protect
    // last turn.
    if (RADICAL_RED() && !(G.disableStructs[bankAtk].isFirstTurn && G.disableStructs[bankDef].isFirstTurn)
      && G.disableStructs[bankAtk].protectUses === 0 && G.rng.below(2, 1))
      return C.PROTECT_FROM_FOES;
    // FLAG_HOOPA_SOS_BATTLE isn't defined in Unbound's build, so the Hoopa SOS rule is compiled out.
  }

  return C.DONT_PROTECT;
}

export function ShouldPhaze(bankAtk: number, bankDef: number, move: string, fightClass: number): boolean {
  if (IsDynamaxed(bankDef)) return false; // can't be forced out

  if (CanKnockOutWithoutMove(move, bankAtk, bankDef, true)) return false;

  const hazards = (side: number, withSteelsurge: boolean) =>
    G.sideTimers[side].srAmount > 0
    || G.sideTimers[side].tspikesAmount >= 1
    || G.sideTimers[side].spikesAmount >= 1
    || (withSteelsurge && G.sideTimers[side].steelsurge > 0);

  if (IS_SINGLE_BATTLE(bankAtk)) {
    if (CanKnockOut(bankAtk, bankDef)) return false;

    if (G.statuses3[bankDef] & C.STATUS3_PERISH_SONG) {
      if (G.disableStructs[bankDef].perishSongTimer === 1) return false; // faints this turn anyway
      else if (G.disableStructs[bankDef].perishSongTimer === 2) {
        if (!MoveWouldHitFirst(move, bankAtk, bankDef)) return false; // will likely switch next turn
      }
    }

    // Roar falls through to the stat check.
    if (gBattleMoves(move).effect === "EFFECT_ROAR") {
      if (IsClassPhazer(fightClass) && hazards(SIDE(bankDef), true)) return true;
    }
    if (AnyUsefulStatIsRaised(bankDef)) return true;
  } else {
    switch (gBattleMoves(move).effect) {
      case "EFFECT_ROAR":
        if (IsClassPhazer(fightClass)) {
          if (hazards(SIDE(bankDef), false) || AnyUsefulStatIsRaised(bankDef)) return true;
        }
        break;
      case "EFFECT_HAZE":
        if (BATTLER_ALIVE(PARTNER(bankAtk)) && AnyUsefulStatIsRaised(PARTNER(bankAtk))) return false;
        break;
      default:
        if (AnyUsefulStatIsRaised(bankDef)) return true;
    }
  }

  return false;
}

export function ShouldUseWishAromatherapy(bankAtk: number, bankDef: number, move: string, fightClass: number): boolean {
  let hasStatus = false;
  let needHealing = false;
  const { party, firstId, lastId } = LoadPartyRange(bankAtk);

  // The last Pokémon shouldn't Wish if it won't live to get the heal.
  if (gBattleMoves(move).effect === "EFFECT_WISH" && ViableMonCountFromBank(bankAtk) <= 1) {
    if ((Can2HKO(bankDef, bankAtk) && !HasProtectionMoveInMoveset(bankAtk, C.CHECK_REGULAR_PROTECTION))
      || WillFaintFromSecondaryDamage(bankAtk))
      return false;
  }

  // Just KO the foe's last Pokémon.
  if (CanKnockOut(bankAtk, bankDef) && ViableMonCountFromBank(bankDef) <= 1) return false;

  for (let i = 0; i < PARTY_SIZE; ++i) {
    const curHp = toU16(party[i].hp);
    const maxHp = toU16(party[i].maxHP);

    if (!party[i].isEgg && curHp > 0) {
      if (idiv(curHp * 100, maxHp) < 65 && i >= firstId && i < lastId) needHealing = true;

      if (party[i].condition !== C.STATUS1_NONE) {
        if (move !== "MOVE_HEALBELL" || GetMonAbility(party[i]) !== "ABILITY_SOUNDPROOF") hasStatus = true;
      }
    }
  }

  if (IS_SINGLE_BATTLE(bankAtk) && IsClassCleric(fightClass)) {
    switch (gBattleMoves(move).effect) {
      case "EFFECT_WISH":
        if (needHealing) return true;
        break;
      case "EFFECT_HEAL_BELL":
        if (hasStatus) return true;
    }
  } else if (IS_DOUBLE_BATTLE(bankAtk)) {
    switch (gBattleMoves(move).effect) {
      case "EFFECT_WISH":
        return ShouldRecover(bankAtk, bankDef, move); // in doubles, Wish only for the user itself
      case "EFFECT_HEAL_BELL":
        if (hasStatus) return true;
    }
  }

  return false;
}

/** Does any living party member (the whole party array, not just the battler's range) have a usable move of the
 * split? */
export function MoveSplitOnTeam(bank: number, split: number): boolean {
  const { party } = LoadPartyRange(bank);

  for (let i = 0; i < PARTY_SIZE; ++i) {
    for (let j = 0; j < MAX_MON_MOVES; ++j) {
      const alive = party[i].hp !== 0;
      const move = party[i].moves[j];
      const pp = party[i].pp[j];

      if (alive && pp > 0 && move !== "MOVE_NONE") {
        if (CalcMoveSplitFromParty(move, party[i]) === split) return true;
      }
    }
  }

  return false;
}

export function ShouldSetUpScreens(bankAtk: number, bankDef: number, move: string): boolean {
  if (!G.newBS.AuroraVeilTimers[SIDE(bankAtk)]) {
    const bothScreens = C.SIDE_STATUS_REFLECT | C.SIDE_STATUS_LIGHTSCREEN;
    if (G.battleWeather & C.WEATHER_HAIL_ANY
      && (move === "MOVE_AURORAVEIL" || move === "MOVE_G_MAX_RESONANCE_P" || move === "MOVE_G_MAX_RESONANCE_S")
      && !((sideStatusesByBank(bankAtk) & bothScreens) === bothScreens))
      return true;
    else {
      const defPrediction = IsValidMovePrediction(bankDef, bankAtk);

      // Both foes' movesets decide which screen comes first.
      const defPhysicalMoveInMoveset = RealPhysicalMoveInMoveset(bankDef)
        || (IS_DOUBLE_BATTLE(bankAtk) && BATTLER_ALIVE(PARTNER(bankDef)) && RealPhysicalMoveInMoveset(PARTNER(bankDef)));
      const defSpecialMoveInMoveset = SpecialMoveInMoveset(bankDef)
        || (IS_DOUBLE_BATTLE(bankAtk) && BATTLER_ALIVE(PARTNER(bankDef)) && SpecialMoveInMoveset(PARTNER(bankDef)));

      switch (gBattleMoves(move).effect) {
        case "EFFECT_REFLECT":
          if (defPhysicalMoveInMoveset || MoveSplitOnTeam(bankDef, C.SPLIT_PHYSICAL)) {
            const hasLightScreen = !(sideStatusesByBank(bankAtk) & C.SIDE_STATUS_LIGHTSCREEN)
              && MoveInMovesetAndUsable("MOVE_LIGHTSCREEN", bankAtk);

            if (!defPhysicalMoveInMoveset && !defSpecialMoveInMoveset) return true; // the foe's team does

            if (defPhysicalMoveInMoveset && defSpecialMoveInMoveset && hasLightScreen
              && CalcMoveSplit(defPrediction, bankDef, bankAtk) === C.SPLIT_SPECIAL)
              return false; // Light Screen first

            if (defPhysicalMoveInMoveset || !hasLightScreen || !defSpecialMoveInMoveset) return true;
          }
          break;

        case "EFFECT_LIGHT_SCREEN":
          if (defSpecialMoveInMoveset || MoveSplitOnTeam(bankDef, C.SPLIT_SPECIAL)) {
            const hasReflect = !(sideStatusesByBank(bankAtk) & C.SIDE_STATUS_REFLECT)
              && MoveInMovesetAndUsable("MOVE_REFLECT", bankAtk);

            if (!defPhysicalMoveInMoveset && !defSpecialMoveInMoveset) return true;

            if (defPhysicalMoveInMoveset && defSpecialMoveInMoveset && hasReflect
              && CalcMoveSplit(defPrediction, bankDef, bankAtk) === C.SPLIT_PHYSICAL)
              return false; // Reflect first

            if (defSpecialMoveInMoveset || !hasReflect || !defPhysicalMoveInMoveset) return true;
          }
          break;
      }
    }
  }

  return false;
}

export function ShouldUseFakeOut(bankAtk: number, bankDef: number, defAbility: string): boolean {
  if (G.disableStructs[bankAtk].isFirstTurn
    && IsUsefulToFlinchTarget(bankDef)
    && CanBeFlinched(bankDef, bankAtk, defAbility, "MOVE_FAKEOUT")) {
    if (IS_DOUBLE_BATTLE(bankAtk)) {
      if (!CanMovePredictionProtectAgainstMove(bankDef, bankAtk, "MOVE_FAKEOUT")) {
        // Don't get choice-locked into Fake Out without a way to switch out, unless it wins the battle.
        if (CanBeChoiceLocked(bankAtk) && ViableMonCountFromBankLoadPartyRange(bankAtk) <= 2) {
          if (ViableMonCountFromBank(bankDef) === 1 && MoveKnocksOutXHits("MOVE_FAKEOUT", bankAtk, bankDef, 1))
            return true;
        } else return true;
      }
    } else {
      if (CanBeChoiceLocked(bankAtk) && ViableMonCountFromBankLoadPartyRange(bankAtk) <= 1) {
        if (ViableMonCountFromBank(bankDef) === 1 && MoveKnocksOutXHits("MOVE_FAKEOUT", bankAtk, bankDef, 1))
          return true;
      } else return true;
    }
  }

  return false;
}

/** Returns a PivotQueries value: C.DONT_PIVOT, C.CAN_TRY_PIVOT, C.PIVOT or C.PIVOT_IMMEDIATELY (the header calls it
 * bool8, but the values are the enum). */
export function ShouldPivot(bankAtk: number, bankDef: number, move: string, fightClass: number): number {
  if (G.newBS.ai.goodToPivot & gBitTable(bankAtk)) return C.PIVOT_IMMEDIATELY; // set by the switching logic

  const hasUsefulStatBoost = (AnyUsefulOffseniveStatIsRaised(bankAtk) && IsClassDamager(fightClass))
    || STAT_STAGE(bankDef, C.STAT_STAGE_EVASION) >= 6 + 4;

  const backupBattler = G.activeBattler;
  G.activeBattler = bankAtk;
  const switchFlags = GetMostSuitableMonToSwitchIntoFlags();
  G.activeBattler = backupBattler;

  const atkAbility = ABILITY(bankAtk);
  const defAbility = ABILITY(bankDef);

  if (WillTakeSignificantDamageFromEntryHazards(bankAtk, 4)) return C.DONT_PIVOT;

  // Breaking a Focus Sash / Sturdy / Multiscale with a damaging pivot.
  const breaksEndurance = () => IsAffectedByFocusSash(bankDef)
    || IsAffectedBySturdy(defAbility, bankDef)
    || IsDamageHalvedDueToFullHP(bankDef, defAbility, move, atkAbility);

  // "Pivot if the attacking stats have dropped" (shared by two branches).
  const badOffensiveStats = (): boolean => {
    const physMoveInMoveset = RealPhysicalMoveInMoveset(bankAtk);
    const specMoveInMoveset = SpecialMoveInMoveset(bankAtk);
    if (physMoveInMoveset && !specMoveInMoveset) {
      if (STAT_STAGE(bankAtk, C.STAT_STAGE_ATK) <= C.OFFENSIVE_STAT_MIN_NUM) return true;
    } else if (!physMoveInMoveset && specMoveInMoveset) {
      if (STAT_STAGE(bankAtk, C.STAT_STAGE_SPATK) <= C.OFFENSIVE_STAT_MIN_NUM) return true;
    } else if (physMoveInMoveset && specMoveInMoveset) {
      // Quirk: compares the constant STAT_STAGE_ATK (1) instead of the Attack stage, which is always <= 3, so only
      // the Sp. Attack stage matters.
      if (C.STAT_STAGE_ATK <= C.OFFENSIVE_STAT_MIN_NUM
        && STAT_STAGE(bankAtk, C.STAT_STAGE_SPATK) <= C.OFFENSIVE_STAT_MIN_NUM)
        return true;
    }
    return false;
  };

  if (IS_SINGLE_BATTLE(bankAtk)) {
    if (!HasMonToSwitchTo(bankAtk)) return C.CAN_TRY_PIVOT;

    if (IsPredictedToSwitch(bankDef, bankAtk) && !hasUsefulStatBoost) return C.PIVOT;

    if (MoveWouldHitFirst(move, bankAtk, bankDef)) {
      if (!CanKnockOutWithoutMove(move, bankAtk, bankDef, true)) {
        if (CanKnockOut(bankAtk, bankDef)) {
          return C.CAN_TRY_PIVOT; // this move is the only KO move
        } else if (IsClassDamager(fightClass) && Can2HKO(bankAtk, bankDef)) {
          if (CanKnockOut(bankDef, bankAtk)) return C.PIVOT;

          if (IsClassDamager(fightClass)
            && SPLIT(move) !== C.SPLIT_STATUS
            && ((switchFlags & C.SWITCHING_FLAG_RESIST_ALL_MOVES
              && switchFlags & (C.SWITCHING_FLAG_KO_FOE | C.SWITCHING_FLAG_CAN_REMOVE_HAZARDS))
              || breaksEndurance()))
            return C.PIVOT;
        } else if (!hasUsefulStatBoost) {
          // 3HKO or worse
          if (IsClassDamager(fightClass) && SPLIT(move) !== C.SPLIT_STATUS && breaksEndurance()) return C.PIVOT;

          if (switchFlags & (C.SWITCHING_FLAG_WALLS_FOE | C.SWITCHING_FLAG_RESIST_ALL_MOVES)) {
            if (sideStatusesByBank(bankAtk) & C.SIDE_STATUS_SPIKES && switchFlags & C.SWITCHING_FLAG_CAN_REMOVE_HAZARDS)
              return C.PIVOT;

            if (WillFaintFromSecondaryDamage(bankAtk)) return C.PIVOT;

            if (IsClassDamager(fightClass)) {
              if (badOffensiveStats()) return C.PIVOT;
              return C.CAN_TRY_PIVOT;
            }
          }
        }
      }
    } else {
      // The foe goes first
      if (CanKnockOut(bankDef, bankAtk)) {
        if (gBattleMoves(move).effect === "EFFECT_TELEPORT") return C.DONT_PIVOT;
        else return C.CAN_TRY_PIVOT; // probably fainting anyway
      } else if (Can2HKO(bankDef, bankAtk)) {
        if (CanKnockOut(bankAtk, bankDef)) {
          if (!CanKnockOutWithoutMove(move, bankAtk, bankDef, true)) return C.CAN_TRY_PIVOT;
        } else if (IsClassDamager(fightClass)
          && switchFlags & C.SWITCHING_FLAG_KO_FOE
          && switchFlags & (C.SWITCHING_FLAG_OUTSPEEDS | C.SWITCHING_FLAG_WALLS_FOE | C.SWITCHING_FLAG_RESIST_ALL_MOVES))
          return C.PIVOT;
      } else {
        // The foe needs 3+ hits
        if (CanKnockOut(bankAtk, bankDef)) {
          if (!CanKnockOutWithoutMove(move, bankAtk, bankDef, true) && !hasUsefulStatBoost) return C.CAN_TRY_PIVOT;
        } else if (Can2HKO(bankAtk, bankDef)) {
          if (IsClassDamager(fightClass) && SPLIT(move) !== C.SPLIT_STATUS) {
            if ((switchFlags & C.SWITCHING_FLAG_KO_FOE
              && switchFlags & (C.SWITCHING_FLAG_OUTSPEEDS | C.SWITCHING_FLAG_WALLS_FOE | C.SWITCHING_FLAG_RESIST_ALL_MOVES))
              || (switchFlags & C.SWITCHING_FLAG_RESIST_ALL_MOVES && switchFlags & C.SWITCHING_FLAG_CAN_REMOVE_HAZARDS)
              || breaksEndurance())
              return C.PIVOT;
          }
        } else {
          if (IsClassDamager(fightClass)
            && switchFlags & C.SWITCHING_FLAG_KO_FOE
            && switchFlags & C.SWITCHING_FLAG_OUTSPEEDS)
            return C.PIVOT;

          if (!hasUsefulStatBoost
            && (switchFlags & (C.SWITCHING_FLAG_OUTSPEEDS | C.SWITCHING_FLAG_WALLS_FOE | C.SWITCHING_FLAG_RESIST_ALL_MOVES))) {
            if (sideStatusesByBank(bankAtk) & C.SIDE_STATUS_SPIKES && switchFlags & C.SWITCHING_FLAG_CAN_REMOVE_HAZARDS)
              return C.PIVOT;

            if (WillFaintFromSecondaryDamage(bankAtk)) return C.PIVOT;

            if (IsClassDamager(fightClass) && badOffensiveStats()) return C.PIVOT;

            return C.CAN_TRY_PIVOT;
          }
        }
      }
    }
  }

  return C.DONT_PIVOT;
}

function GoodIdeaToSwapVanillaTimers(timerAtk: number, timerDef: number, wantToKeep: boolean): boolean {
  if (wantToKeep) return timerAtk === 0 && timerDef !== 0; // take it from the foe
  return timerDef === 0 && timerAtk !== 0; // hand it to the foe
}

function GoodIdeaToSwapTimers(timers: number[], sideAtk: number, sideDef: number, wantToKeep: boolean): boolean {
  return GoodIdeaToSwapVanillaTimers(toU8(timers[sideAtk]), toU8(timers[sideDef]), wantToKeep);
}

export function ShouldCourtChange(bankAtk: number, bankDef: number): boolean {
  const sideAtk = SIDE(bankAtk);
  const sideDef = SIDE(bankDef);
  const nbs = G.newBS;
  const st = G.sideTimers;
  const GOOD_IDEA = (timers: number[], wantToKeep: boolean) => GoodIdeaToSwapTimers(timers, sideAtk, sideDef, wantToKeep);
  const GOOD_IDEA_VANILLA = (field: "reflectTimer" | "lightscreenTimer" | "safeguardTimer" | "mistTimer"
    | "spikesAmount" | "srAmount" | "stickyWeb" | "steelsurge", wantToKeep: boolean) =>
    GoodIdeaToSwapVanillaTimers(toU8(st[sideAtk][field]), toU8(st[sideDef][field]), wantToKeep);

  return GOOD_IDEA(nbs.SeaOfFireTimers, false)
    || GOOD_IDEA(nbs.SwampTimers, false)
    || GOOD_IDEA(nbs.RainbowTimers, true)
    || GOOD_IDEA(nbs.LuckyChantTimers, true)
    || GOOD_IDEA(nbs.TailwindTimers, true)
    || GOOD_IDEA(nbs.AuroraVeilTimers, true)
    || GOOD_IDEA(nbs.maxVineLashTimers, false)
    || GOOD_IDEA(nbs.maxWildfireTimers, false)
    || GOOD_IDEA(nbs.maxCannonadeTimers, false)
    || GOOD_IDEA(nbs.maxVolcalithTimers, false)
    || GOOD_IDEA_VANILLA("reflectTimer", true)
    || GOOD_IDEA_VANILLA("lightscreenTimer", true)
    || GOOD_IDEA_VANILLA("safeguardTimer", true)
    || GOOD_IDEA_VANILLA("mistTimer", true)
    || GOOD_IDEA_VANILLA("spikesAmount", false)
    || GOOD_IDEA_VANILLA("srAmount", false)
    || GOOD_IDEA_VANILLA("stickyWeb", false)
    || GOOD_IDEA_VANILLA("steelsurge", false);
}

/** C.SPLIT_PHYSICAL / C.SPLIT_SPECIAL for a sweeper whose matching attack stat is higher, else C.SPLIT_STATUS. */
export function BankLikelyToUseMoveSplit(bank: number, fightClass: number): number {
  if (PhysicalMoveInMoveset(bank)) {
    if (IsClassSweeper(fightClass)) {
      if (G.battleMons[bank].attack > G.battleMons[bank].spAttack) return C.SPLIT_PHYSICAL;
    }
  } else if (SpecialMoveInMoveset(bank)) {
    if (IsClassSweeper(fightClass)) {
      if (G.battleMons[bank].spAttack > G.battleMons[bank].attack) return C.SPLIT_SPECIAL;
    }
  }
  return C.SPLIT_STATUS;
}

// ---------- Score bonuses ----------

/** The bonus a status move gets for the class (boost = how good the status move is). */
export function IncreaseStatusViability(originalViability: number, fightClass: number, boost: number, bankAtk: number,
  bankDef: number): number {
  let viability = originalViability;

  switch (fightClass) {
    case FIGHT_CLASS_SWEEPER_KILL:
      break;
    case FIGHT_CLASS_SWEEPER_SETUP_STATS:
      // Radical Red adds the boost (per rr-calc).
      if (!Can2HKO(bankDef, bankAtk)) viability = IncreaseViability(viability, RADICAL_RED() ? toU8(3 + boost) : 3);
      break;
    case FIGHT_CLASS_SWEEPER_SETUP_STATUS:
      viability = IncreaseViability(viability, toU8(4 + boost));
      break;
    case FIGHT_CLASS_STALL:
      viability = IncreaseViability(viability, toU8(3 + boost));
      break;
    case FIGHT_CLASS_TEAM_SUPPORT_BATON_PASS:
      if (boost >= 3) viability = IncreaseViability(viability, 1);
      break;
    case FIGHT_CLASS_TEAM_SUPPORT_CLERIC:
      viability = IncreaseViability(viability, toU8(3 + boost));
      break;
    case FIGHT_CLASS_TEAM_SUPPORT_SCREENS:
    case FIGHT_CLASS_SWEEPER_SETUP_SCREENS:
      viability = IncreaseViability(viability, toU8(2 + boost));
      break;
    case FIGHT_CLASS_TEAM_SUPPORT_PHAZING:
      viability = IncreaseViability(viability, toU8(4 + boost));
      break;
    case FIGHT_CLASS_ENTRY_HAZARDS:
      viability = IncreaseViability(viability, 3);
      break;
    case FIGHT_CLASS_DOUBLES_ALL_OUT_ATTACKER:
      break;
    case FIGHT_CLASS_DOUBLES_SETUP_ATTACKER:
      viability = IncreaseViability(viability, toU8(4 + boost));
      break;
    case FIGHT_CLASS_DOUBLES_TRICK_ROOM_ATTACKER:
      viability = IncreaseViability(viability, toU8(4 + boost));
      break;
    case FIGHT_CLASS_DOUBLES_TRICK_ROOM_SETUP:
      viability = IncreaseViability(viability, toU8(7 + boost));
      break;
    case FIGHT_CLASS_DOUBLES_UTILITY:
      viability = IncreaseViability(viability, toU8(3 + boost));
      break;
    case FIGHT_CLASS_DOUBLES_PHAZING:
      viability = IncreaseViability(viability, toU8(8 + boost));
      break;
    case FIGHT_CLASS_DOUBLES_TEAM_SUPPORT:
    case FIGHT_CLASS_DOUBLES_TOTAL_TEAM_SUPPORT:
      viability = IncreaseViability(viability, toU8(2 + boost));
      break;
  }

  return capViability(viability);
}

/** Should the AI boost the stat now? stat: a STAT_STAGE_* id, 0xFE (all stats) or 0xFF (Spectral Thief). */
function ShouldTryToSetUpStat(bankAtk: number, bankDef: number, move: string, stat: number, statLimit: number): boolean {
  if (stat === 0xff) // Spectral Thief only steals when it can hit
    return !(AI_SpecialTypeCalc(move, bankAtk, bankDef) & C.MOVE_RESULT_NO_EFFECT);

  if (ABILITY(bankDef) === "ABILITY_UNAWARE"
    && !MoveInMovesetAndUsable("MOVE_STOREDPOWER", bankAtk)
    && !MoveInMovesetAndUsable("MOVE_POWERTRIP", bankAtk)
    && !(stat === C.STAT_STAGE_DEF && MoveInMovesetAndUsable("MOVE_BODYPRESS", bankAtk)))
    return false;

  if (WillFaintFromSecondaryDamage(bankAtk)) return false;
  else if (stat === 0xfe) return true;

  if (RADICAL_RED() && IS_SINGLE_BATTLE(bankAtk)) return rrShouldTryToSetUpStat(bankAtk, bankDef, move, stat);

  if (IS_SINGLE_BATTLE(bankAtk)) {
    if (MoveWouldHitFirst(move, bankAtk, bankDef)) {
      if (CanKnockOutWithChipDamage(bankDef, bankAtk)) return false;
      else if (BATTLER_SEMI_INVULNERABLE(bankDef)) return true; // can't be hit anyway
    } else {
      if (IsMovePredictionSemiInvulnerable(bankDef, bankAtk)) return true; // the foe will hide first

      const foePrediction = IsValidMovePrediction(bankDef, bankAtk);
      if (stat === C.STAT_STAGE_SPEED && statStageAny(bankAtk, stat) < statLimit
        && !MoveKnocksOutXHits(foePrediction, bankDef, bankAtk, 1)
        && WillBeFasterAfterMoveSpeedBuff(bankAtk, bankDef, move))
        return true; // the boost will make the AI faster

      if (Can2HKO(bankDef, bankAtk)) {
        if (!CanKnockOut(bankDef, bankAtk)) {
          // Maybe the matching defence boost stops the 2HKO
          if (stat === C.STAT_STAGE_DEF) {
            if (CalcMoveSplit(GetStrongestMove(bankDef, bankAtk), bankDef, bankAtk) === C.SPLIT_PHYSICAL) return true;
          } else if (stat === C.STAT_STAGE_SPDEF) {
            if (CalcMoveSplit(GetStrongestMove(bankDef, bankAtk), bankDef, bankAtk) === C.SPLIT_SPECIAL) return true;
          }
        }
        return false;
      }
    }

    if (statStageAny(bankAtk, stat) >= statLimit) return false;

    // An offensive boost never beats a Sturdy / Focus Sash foe without a multi-hit move: break the endurance instead.
    if ((stat === C.STAT_STAGE_ATK || stat === C.STAT_STAGE_SPATK)
      && EnduresAHitFromFullHealth(bankDef, ABILITY(bankDef), ABILITY(bankAtk))
      && !MultiHitMoveWithSplitInMovesetThatAffects(bankAtk, bankDef,
        stat === C.STAT_STAGE_ATK ? C.SPLIT_PHYSICAL : C.SPLIT_SPECIAL)
      && !IsBankIncapacitated(bankDef))
      return false;

    return true;
  } else {
    const foe1 = FOE(bankAtk);
    const foe2 = G.battleTypeFlags & C.BATTLE_TYPE_DOUBLE ? PARTNER(FOE(bankAtk)) : foe1;

    // Don't set up if either foe can KO.
    for (const foe of [foe1, foe2]) {
      if (BATTLER_ALIVE(foe)) {
        if (MoveWouldHitFirst(move, bankAtk, foe)) {
          if (CanKnockOut(foe, bankAtk) || statStageAny(bankAtk, stat) >= statLimit) return false;
        } else if (Can2HKO(foe, bankAtk) || statStageAny(bankAtk, stat) >= statLimit) return false;
      }
    }

    return true;
  }
}

/**
 * The rest of Radical Red's ShouldTryToSetUpStat in a single battle (per rr-calc): no stat limit from the caller,
 * but at most +2 when going first and +3 when going second; never while badly poisoned at 75% HP or less (without
 * Poison Heal, Magic Guard or Toxic Boost); on half the rolls not into a foe that can undo it (Haze, Psych Up,
 * Topsy-Turvy, phazing with somewhere to send it, or a priority move with a 2HKO); no Defense / Sp. Def exception
 * and no Focus Sash / Sturdy rule.
 */
function rrShouldTryToSetUpStat(bankAtk: number, bankDef: number, move: string, stat: number): boolean {
  if (G.battleMons[bankAtk].status1 & C.STATUS1_TOXIC_POISON
    && ABILITY(bankAtk) !== "ABILITY_POISONHEAL" && ABILITY(bankAtk) !== "ABILITY_MAGICGUARD"
    && ABILITY(bankAtk) !== "ABILITY_TOXICBOOST"
    && idiv(G.battleMons[bankAtk].hp * 100, G.battleMons[bankAtk].maxHP) <= 75)
    return false;

  const undoes = MoveEffectInMoveset("EFFECT_HAZE", bankDef) || MoveEffectInMoveset("EFFECT_PSYCH_UP", bankDef)
    || MoveInMoveset("MOVE_TOPSYTURVY", bankDef)
    || ((MoveInMoveset("MOVE_ROAR", bankDef) || MoveInMoveset("MOVE_WHIRLWIND", bankDef)
      || (MoveInMoveset("MOVE_DRAGONTAIL", bankDef) && !IsOfType(bankAtk, "Fairy"))
      || (MoveInMoveset("MOVE_CIRCLETHROW", bankDef) && !IsOfType(bankAtk, "Ghost")))
      && ViableMonCountFromBank(bankAtk) > 1)
    || (PriorityMoveInMoveset(bankDef) && Can2HKO(bankDef, bankAtk));
  if (undoes && G.rng.below(2, 1)) return false;

  if (MoveWouldHitFirst(move, bankAtk, bankDef)) {
    if (CanKnockOutWithChipDamage(bankDef, bankAtk)) return false;
    if (BATTLER_SEMI_INVULNERABLE(bankDef)) return true; // can't be hit anyway
    return statStageAny(bankAtk, stat) <= 6 + 2;
  }

  if (IsMovePredictionSemiInvulnerable(bankDef, bankAtk)) return true; // the foe will hide first

  const foePrediction = IsValidMovePrediction(bankDef, bankAtk);
  if (stat === C.STAT_STAGE_SPEED && statStageAny(bankAtk, stat) <= 6 + 2
    && !MoveKnocksOutXHits(foePrediction, bankDef, bankAtk, 1)
    && WillBeFasterAfterMoveSpeedBuff(bankAtk, bankDef, move))
    return true; // the boost will make the AI faster

  if (Can2HKO(bankDef, bankAtk)) return false;
  return statStageAny(bankAtk, stat) <= 6 + 3;
}

/** Should the AI keep boosting up to +6 instead of the usual limit? */
function ShouldMaxStatBuffLimit(bankAtk: number, bankDef: number, move: string, stat: number): boolean {
  if (IS_SINGLE_BATTLE(bankAtk)) {
    // A non-threatening foe that didn't attack last turn
    const defFightingStyle = GetBankFightingStyle(bankDef);
    const last = G.lastUsedMoves[bankDef];
    if ((IsClassStall(defFightingStyle) || IsClassTeamSupport(defFightingStyle))
      && (last === "MOVE_NONE" || last === MOVE_FFFF || SPLIT(last) === C.SPLIT_STATUS)) {
      if (stat === C.STAT_STAGE_ATK || stat === C.STAT_STAGE_SPATK) return true;
    }

    if (IsPredictedToSwitch(bankDef, bankAtk)) return true;
  }

  // A Raid boss that will act several times and still has shields
  if (IsRaidBattle()
    && bankAtk === BANK_RAID_BOSS
    && SPLIT(move) === C.SPLIT_STATUS
    && GetRaidBattleRepeatedAttackChance(bankAtk) >= 50
    && (HasRaidShields(bankAtk) || GetNextRaidShieldHP(bankAtk) > 0))
    return true;

  return false;
}

/** The bonus a stat-boosting move gets for the class. stat: STAT_STAGE_* id, 0xFE (all) or 0xFF (Spectral Thief). */
export function IncreaseStatViability(originalViability: number, fightClass: number, boost: number, bankAtk: number,
  bankDef: number, move: string, stat: number, statLimit: number): number {
  let viability = originalViability;
  const INCREASE_STATUS_VIABILITY = (x: number) => {
    viability = IncreaseStatusViability(viability, fightClass, x, bankAtk, bankDef);
  };

  if (statLimit < STAT_STAGE_MAX && ShouldMaxStatBuffLimit(bankAtk, bankDef, move, stat)) statLimit = STAT_STAGE_MAX;

  switch (fightClass) {
    case FIGHT_CLASS_SWEEPER_KILL:
      if (stat === 0xff || ShouldTryToSetUpStat(bankAtk, bankDef, move, stat, statLimit))
        viability = IncreaseViability(viability, toU8(3 + boost));
      else if (SPLIT(move) !== C.SPLIT_STATUS && (stat === C.STAT_STAGE_ATK || stat === C.STAT_STAGE_SPATK))
        viability = IncreaseViability(viability, 1); // Power-Up Punch and the like
      break;

    case FIGHT_CLASS_SWEEPER_SETUP_STATS:
      if (ShouldTryToSetUpStat(bankAtk, bankDef, move, stat, statLimit))
        viability = IncreaseViability(viability, toU8(3 + boost));
      break;

    case FIGHT_CLASS_SWEEPER_SETUP_STATUS:
    case FIGHT_CLASS_STALL:
    case FIGHT_CLASS_TEAM_SUPPORT_CLERIC:
    case FIGHT_CLASS_TEAM_SUPPORT_SCREENS:
    case FIGHT_CLASS_SWEEPER_SETUP_SCREENS:
    case FIGHT_CLASS_ENTRY_HAZARDS:
    case FIGHT_CLASS_DOUBLES_TRICK_ROOM_ATTACKER:
    case FIGHT_CLASS_DOUBLES_TRICK_ROOM_SETUP:
    case FIGHT_CLASS_DOUBLES_UTILITY:
    case FIGHT_CLASS_DOUBLES_PHAZING:
    case FIGHT_CLASS_DOUBLES_TEAM_SUPPORT:
    case FIGHT_CLASS_DOUBLES_TOTAL_TEAM_SUPPORT:
      // like a low-priority status move
      if (ShouldTryToSetUpStat(bankAtk, bankDef, move, stat, statLimit)) INCREASE_STATUS_VIABILITY(1);
      break;

    case FIGHT_CLASS_TEAM_SUPPORT_BATON_PASS:
      if (RADICAL_RED()) {
        // Radical Red: a Baton Passer sets up to +4 (evasion +6) without ShouldTryToSetUpStat (per rr-calc).
        if (stat === C.STAT_STAGE_EVASION) {
          if (statStageAny(bankAtk, stat) < STAT_STAGE_MAX) viability = IncreaseViability(viability, 6);
        } else if (stat === C.STAT_STAGE_DEF || stat === C.STAT_STAGE_SPDEF) {
          if (statStageAny(bankAtk, stat) < 6 + 4) viability = IncreaseViability(viability, 4);
        } else if (stat === C.STAT_STAGE_ATK || stat === C.STAT_STAGE_SPATK || stat === C.STAT_STAGE_SPEED
          || stat === C.STAT_STAGE_ACC) {
          if (statStageAny(bankAtk, stat) < 6 + 4) viability = IncreaseViability(viability, 5);
        }
        break;
      }
      switch (stat) {
        case C.STAT_STAGE_ATK:
        case C.STAT_STAGE_SPATK:
        case C.STAT_STAGE_SPEED:
        case C.STAT_STAGE_ACC:
          if (ShouldTryToSetUpStat(bankAtk, bankDef, move, stat, 6 + 4)) viability = IncreaseViability(viability, 5);
          break;
        case C.STAT_STAGE_DEF:
        case C.STAT_STAGE_SPDEF:
          if (ShouldTryToSetUpStat(bankAtk, bankDef, move, stat, 6 + 4)) viability = IncreaseViability(viability, 4);
          break;
        case C.STAT_STAGE_EVASION:
          if (ShouldTryToSetUpStat(bankAtk, bankDef, move, stat, STAT_STAGE_MAX))
            viability = IncreaseViability(viability, 6);
          break;
      }
      break;

    case FIGHT_CLASS_TEAM_SUPPORT_PHAZING:
      if (!MoveEffectInMoveset("EFFECT_HAZE", bankAtk) // it could Haze the boosts away
        && ShouldTryToSetUpStat(bankAtk, bankDef, move, stat, statLimit))
        INCREASE_STATUS_VIABILITY(1);
      break;

    case FIGHT_CLASS_DOUBLES_ALL_OUT_ATTACKER:
      if (stat === 0xfe && ShouldTryToSetUpStat(bankAtk, bankDef, move, stat, statLimit))
        viability = IncreaseViability(viability, 16);
      break;

    case FIGHT_CLASS_DOUBLES_SETUP_ATTACKER:
      switch (stat) {
        case C.STAT_STAGE_ATK:
        case C.STAT_STAGE_SPATK:
        case C.STAT_STAGE_SPEED:
        case C.STAT_STAGE_ACC:
        case C.STAT_STAGE_EVASION:
        case 0xfe:
        case 0xff:
          // At most one boost. With 0xFE / 0xFF the C reads past statStages (see statStageAny).
          if (statStageAny(bankAtk, stat) < 6 + 1) viability = IncreaseViability(viability, 17);
          break;
      }
      break;
  }

  return capViability(viability);
}

function ShouldUseSubstitute(bankAtk: number, bankDef: number): boolean {
  const defPrediction = IsValidMovePrediction(bankDef, bankAtk);

  if (IsBankIncapacitated(bankDef)) return true;

  if (defPrediction !== "MOVE_NONE") {
    if (MoveWouldHitFirst("MOVE_SUBSTITUTE", bankAtk, bankDef)) {
      if (GetFinalAIMoveDamage(defPrediction, bankDef, bankAtk, 1, null)
        < MathMax(1, idiv(G.battleMons[bankAtk].maxHP, 4)))
        return true;
    } else {
      if (IsPredictedToSwitch(bankDef, bankAtk)) return true;

      // s32 = u16 - u32 (wraps like the C)
      const hp = (G.battleMons[bankAtk].hp - GetFinalAIMoveDamage(defPrediction, bankDef, bankAtk, 1, null)) | 0;
      if (hp > idiv(G.battleMons[bankAtk].maxHP, 4)) return true; // can still make a Substitute after the hit
    }
  }

  return false;
}

export function IncreaseSleepViability(originalViability: number, fightClass: number, bankAtk: number, bankDef: number,
  move: string): number {
  let viability = originalViability;
  const INCREASE_STATUS_VIABILITY = (x: number) => {
    viability = IncreaseStatusViability(viability, fightClass, x, bankAtk, bankDef);
  };

  if (BadIdeaToPutToSleep(bankDef, bankAtk)) return originalViability;

  const spreadSleep = IS_DOUBLE_BATTLE(bankAtk)
    && BATTLER_ALIVE(PARTNER(bankDef))
    && (GetBaseMoveTarget(move, bankAtk) & (C.MOVE_TARGET_BOTH | C.MOVE_TARGET_ALL)) !== 0
    && !MoveBlockedBySubstitute(move, bankAtk, PARTNER(bankDef))
    && !BadIdeaToPutToSleep(PARTNER(bankDef), bankAtk);

  if (gBattleMoves(move).effect === "EFFECT_YAWN") {
    // Just KO a foe that stays in and doesn't heal.
    if (CanKnockOut(bankAtk, bankDef)
      && !IsMovePredictionHealingMove(bankDef, bankAtk)
      && !IsPredictedToSwitch(bankDef, bankAtk))
      return originalViability;

    // The AI's last Pokémon won't live to see the foe fall asleep.
    if (ABILITY(bankDef) !== "ABILITY_TRUANT"
      && ViableMonCountFromBank(bankAtk) === 1
      && !HasProtectionMoveInMoveset(bankAtk, C.CHECK_REGULAR_PROTECTION)) {
      if (MoveWouldHitFirst(move, bankAtk, bankDef)) {
        if (CanKnockOut(bankDef, bankAtk)) return originalViability;
        if (Can2HKO(bankDef, bankAtk) && !HealingMoveInMoveset(bankAtk)) return originalViability;
      } else if (Can2HKO(bankDef, bankAtk)) return originalViability;
    }
  }

  const accurate = () => AccuracyCalc(move, bankAtk, bankDef) >= 80;

  switch (fightClass) {
    case FIGHT_CLASS_SWEEPER_KILL:
      break;
    case FIGHT_CLASS_SWEEPER_SETUP_STATS:
      if (accurate()) viability = IncreaseViability(viability, 9);
      else INCREASE_STATUS_VIABILITY(3);
      break;
    case FIGHT_CLASS_SWEEPER_SETUP_STATUS:
      if (accurate()) viability = IncreaseViability(viability, 8);
      else INCREASE_STATUS_VIABILITY(3);
      break;
    case FIGHT_CLASS_STALL:
      INCREASE_STATUS_VIABILITY(3);
      break;
    case FIGHT_CLASS_TEAM_SUPPORT_BATON_PASS:
      if (accurate()) viability = IncreaseViability(viability, 9);
      else INCREASE_STATUS_VIABILITY(3);
      break;
    case FIGHT_CLASS_TEAM_SUPPORT_CLERIC:
      if (accurate()) viability = IncreaseViability(viability, 7);
      else INCREASE_STATUS_VIABILITY(3);
      break;
    case FIGHT_CLASS_TEAM_SUPPORT_SCREENS:
    case FIGHT_CLASS_SWEEPER_SETUP_SCREENS:
      if (accurate()) viability = IncreaseViability(viability, 8);
      else INCREASE_STATUS_VIABILITY(3);
      break;
    case FIGHT_CLASS_TEAM_SUPPORT_PHAZING:
      if (accurate()) viability = IncreaseViability(viability, 9);
      else INCREASE_STATUS_VIABILITY(3);
      break;
    case FIGHT_CLASS_ENTRY_HAZARDS:
      if (accurate()) viability = IncreaseViability(viability, 8);
      else INCREASE_STATUS_VIABILITY(3);
      break;
    case FIGHT_CLASS_DOUBLES_ALL_OUT_ATTACKER:
      INCREASE_STATUS_VIABILITY(3);
      break;
    case FIGHT_CLASS_DOUBLES_SETUP_ATTACKER:
      if (spreadSleep) viability = IncreaseViability(viability, 18);
      else INCREASE_STATUS_VIABILITY(3);
      break;
    case FIGHT_CLASS_DOUBLES_TRICK_ROOM_ATTACKER:
    case FIGHT_CLASS_DOUBLES_TRICK_ROOM_SETUP:
      if (spreadSleep) viability = IncreaseViability(viability, 16);
      else INCREASE_STATUS_VIABILITY(3);
      break;
    case FIGHT_CLASS_DOUBLES_UTILITY:
      viability = IncreaseViability(viability, 17);
      break;
    case FIGHT_CLASS_DOUBLES_PHAZING:
      if (spreadSleep) viability = IncreaseViability(viability, 17);
      else INCREASE_STATUS_VIABILITY(3);
      break;
    case FIGHT_CLASS_DOUBLES_TEAM_SUPPORT:
    case FIGHT_CLASS_DOUBLES_TOTAL_TEAM_SUPPORT:
      if (spreadSleep) viability = IncreaseViability(viability, 19);
      else INCREASE_STATUS_VIABILITY(3);
      break;
  }

  return capViability(viability);
}

export function IncreaseFreezeViability(originalViability: number, fightClass: number, bankAtk: number,
  bankDef: number): number {
  let viability = originalViability;

  if (BadIdeaToFreeze(bankDef, bankAtk)) return originalViability;

  switch (fightClass) {
    case FIGHT_CLASS_SWEEPER_KILL:
      break;
    case FIGHT_CLASS_SWEEPER_SETUP_STATS:
      viability = IncreaseViability(viability, 9);
      break;
    case FIGHT_CLASS_SWEEPER_SETUP_STATUS:
      viability = IncreaseViability(viability, 8);
      break;
    case FIGHT_CLASS_STALL:
      viability = IncreaseViability(viability, 8);
      break;
    case FIGHT_CLASS_TEAM_SUPPORT_BATON_PASS:
      viability = IncreaseViability(viability, 9);
      break;
    case FIGHT_CLASS_TEAM_SUPPORT_CLERIC:
      viability = IncreaseViability(viability, 7);
      break;
    case FIGHT_CLASS_TEAM_SUPPORT_SCREENS:
    case FIGHT_CLASS_SWEEPER_SETUP_SCREENS:
      viability = IncreaseViability(viability, 8);
      break;
    case FIGHT_CLASS_TEAM_SUPPORT_PHAZING:
      viability = IncreaseViability(viability, 9);
      break;
    case FIGHT_CLASS_ENTRY_HAZARDS:
      viability = IncreaseViability(viability, 8);
      break;
    case FIGHT_CLASS_DOUBLES_ALL_OUT_ATTACKER:
      viability = IncreaseViability(viability, 17);
      break;
    case FIGHT_CLASS_DOUBLES_SETUP_ATTACKER:
      viability = IncreaseViability(viability, 18);
      break;
    case FIGHT_CLASS_DOUBLES_TRICK_ROOM_ATTACKER:
    case FIGHT_CLASS_DOUBLES_TRICK_ROOM_SETUP:
      viability = IncreaseViability(viability, 16);
      break;
    case FIGHT_CLASS_DOUBLES_UTILITY:
    case FIGHT_CLASS_DOUBLES_PHAZING:
      viability = IncreaseViability(viability, 17);
      break;
    case FIGHT_CLASS_DOUBLES_TEAM_SUPPORT:
    case FIGHT_CLASS_DOUBLES_TOTAL_TEAM_SUPPORT:
      viability = IncreaseViability(viability, 19);
      break;
  }

  return capViability(viability);
}

export function IncreaseSubstituteViability(originalViability: number, fightClass: number, bankAtk: number,
  bankDef: number): number {
  let viability = originalViability;
  const INCREASE_STATUS_VIABILITY = (x: number) => {
    viability = IncreaseStatusViability(viability, fightClass, x, bankAtk, bankDef);
  };

  if (!IS_BEHIND_SUBSTITUTE(bankAtk)) {
    switch (fightClass) {
      case FIGHT_CLASS_SWEEPER_KILL:
        break;
      case FIGHT_CLASS_SWEEPER_SETUP_STATS:
        if (ShouldUseSubstitute(bankAtk, bankDef)) viability = IncreaseViability(viability, 8);
        break;
      case FIGHT_CLASS_SWEEPER_SETUP_STATUS:
      case FIGHT_CLASS_STALL:
        if (ShouldUseSubstitute(bankAtk, bankDef)) INCREASE_STATUS_VIABILITY(2);
        break;
      case FIGHT_CLASS_TEAM_SUPPORT_BATON_PASS:
        if (ShouldUseSubstitute(bankAtk, bankDef)) viability = IncreaseViability(viability, 4);
        break;
      case FIGHT_CLASS_TEAM_SUPPORT_CLERIC:
      case FIGHT_CLASS_TEAM_SUPPORT_SCREENS:
      case FIGHT_CLASS_SWEEPER_SETUP_SCREENS:
      case FIGHT_CLASS_TEAM_SUPPORT_PHAZING:
      case FIGHT_CLASS_ENTRY_HAZARDS:
        if (ShouldUseSubstitute(bankAtk, bankDef)) INCREASE_STATUS_VIABILITY(1);
        break;
      case FIGHT_CLASS_DOUBLES_ALL_OUT_ATTACKER:
        break;
      case FIGHT_CLASS_DOUBLES_SETUP_ATTACKER:
      case FIGHT_CLASS_DOUBLES_TRICK_ROOM_ATTACKER:
      case FIGHT_CLASS_DOUBLES_TRICK_ROOM_SETUP:
      case FIGHT_CLASS_DOUBLES_UTILITY:
      case FIGHT_CLASS_DOUBLES_PHAZING:
      case FIGHT_CLASS_DOUBLES_TEAM_SUPPORT:
      case FIGHT_CLASS_DOUBLES_TOTAL_TEAM_SUPPORT:
        if (ShouldUseSubstitute(bankAtk, bankDef)) INCREASE_STATUS_VIABILITY(1);
        break;
    }
  }

  return capViability(viability);
}

function IsWorthSettingHazards(bankDef: number): boolean {
  const monsLeft = ViableMonCountFromBankLoadPartyRange(bankDef);

  if (monsLeft === 2) return false;

  // 3v3 Frontier battles skip hazards 66% of the time. Not modelled: Frontier battles (the flag is never set).
  if (monsLeft === 3 && G.battleTypeFlags & C.BATTLE_TYPE_FRONTIER && G.rng.below(100, 66)) return false;

  return true;
}

export function IncreaseEntryHazardsViability(originalViability: number, fightClass: number, bankAtk: number,
  bankDef: number, move: string): number {
  let viability = originalViability;
  const INCREASE_STATUS_VIABILITY = (x: number) => {
    viability = IncreaseStatusViability(viability, fightClass, x, bankAtk, bankDef);
  };

  // A player spamming Magic Coat
  if (HasUsedMoveWithEffect(bankDef, "EFFECT_MAGIC_COAT")) return originalViability;

  switch (fightClass) {
    case FIGHT_CLASS_SWEEPER_KILL:
      break;

    case FIGHT_CLASS_SWEEPER_SETUP_STATS:
    case FIGHT_CLASS_SWEEPER_SETUP_STATUS:
      if (IsWorthSettingHazards(bankDef)) INCREASE_STATUS_VIABILITY(2);
      break;

    case FIGHT_CLASS_STALL:
    case FIGHT_CLASS_TEAM_SUPPORT_CLERIC:
    case FIGHT_CLASS_TEAM_SUPPORT_SCREENS:
    case FIGHT_CLASS_SWEEPER_SETUP_SCREENS:
      if (!IsWorthSettingHazards(bankDef)) INCREASE_STATUS_VIABILITY(1);
      else INCREASE_STATUS_VIABILITY(2);
      break;

    case FIGHT_CLASS_TEAM_SUPPORT_BATON_PASS:
      if (gBattleMoves(move).effect === "EFFECT_SPIKES") {
        // Hazards before passing, if the foe can't KO first
        if (MoveWouldHitFirst(move, bankAtk, bankDef)) {
          if (!CanKnockOut(bankDef, bankAtk) && !WillFaintFromSecondaryDamage(bankAtk))
            viability = IncreaseViability(viability, 4);
        } else if (!Can2HKO(bankDef, bankAtk)) viability = IncreaseViability(viability, 4);
      } else INCREASE_STATUS_VIABILITY(2);
      break;

    case FIGHT_CLASS_TEAM_SUPPORT_PHAZING: {
      const t = G.sideTimers[SIDE(bankDef)];
      // Stacking (Toxic) Spikes while Stealth Rock or Sticky Web could still go up: lower, so those go first.
      if (((move === "MOVE_SPIKES" && t.spikesAmount > 0) || (move === "MOVE_TOXICSPIKES" && t.tspikesAmount > 0))
        && ((!t.srAmount && MoveInMoveset("MOVE_STEALTHROCK", bankAtk))
          || (!t.stickyWeb && MoveInMoveset("MOVE_STICKYWEB", bankAtk)))) {
        if (ViableMonCountFromBankLoadPartyRange(bankDef) === 2) INCREASE_STATUS_VIABILITY(1);
        else INCREASE_STATUS_VIABILITY(2);
      } else if (ViableMonCountFromBankLoadPartyRange(bankDef) === 2) INCREASE_STATUS_VIABILITY(2);
      else INCREASE_STATUS_VIABILITY(3);
      break;
    }

    case FIGHT_CLASS_ENTRY_HAZARDS:
      switch (move) {
        case "MOVE_STICKYWEB":
          viability = IncreaseViability(viability, 7);
          break;
        case "MOVE_STEALTHROCK":
          viability = IncreaseViability(viability, 6);
          break;
        case "MOVE_TOXICSPIKES":
          viability = IncreaseViability(viability, 5);
          break;
        default:
          viability = IncreaseViability(viability, 4);
          break;
      }
      break;

    case FIGHT_CLASS_DOUBLES_ALL_OUT_ATTACKER:
      break;

    case FIGHT_CLASS_DOUBLES_TRICK_ROOM_ATTACKER:
      if (BankSideHasTwoTrainers(bankDef)) INCREASE_STATUS_VIABILITY(1);
      else if (move === "MOVE_STEALTHROCK") viability = IncreaseViability(viability, 13);
      else INCREASE_STATUS_VIABILITY(2);
      break;

    case FIGHT_CLASS_DOUBLES_SETUP_ATTACKER:
    case FIGHT_CLASS_DOUBLES_TRICK_ROOM_SETUP:
    case FIGHT_CLASS_DOUBLES_UTILITY:
    case FIGHT_CLASS_DOUBLES_PHAZING:
    case FIGHT_CLASS_DOUBLES_TEAM_SUPPORT:
    case FIGHT_CLASS_DOUBLES_TOTAL_TEAM_SUPPORT:
      // lower in multi battles
      if (BankSideHasTwoTrainers(bankDef)) INCREASE_STATUS_VIABILITY(1);
      else INCREASE_STATUS_VIABILITY(2);
      break;
  }

  return capViability(viability);
}

export function IncreaseFakeOutViability(originalViability: number, fightClass: number, bankAtk: number,
  bankDef: number, move: string): number {
  let decrement = 0;
  let viability = originalViability;

  if (move === "MOVE_FAKEOUT" && IS_DOUBLE_BATTLE(bankAtk)) {
    const partner = PARTNER(bankAtk);
    const partnerMove = GetAIChosenMove(partner, bankDef);

    // The partner is already Faking Out this target.
    if (BATTLER_ALIVE(partner) && partnerMove === "MOVE_FAKEOUT" && G.battleStruct.moveTarget[partner] === bankDef)
      return originalViability;

    // Prefer Faking Out the more threatening foe.
    const bankAtkPartner = PARTNER(bankAtk);
    const bankDefPartner = PARTNER(bankDef);

    if (BATTLER_ALIVE(bankDef) && BATTLER_ALIVE(bankDefPartner)
      && !(BATTLER_ALIVE(partner) && partnerMove === "MOVE_FAKEOUT"
        && G.battleStruct.moveTarget[partner] === bankDefPartner)) {
      // How many of the AI's Pokémon each foe could KO
      let knockOutCount1 = CanKnockOut(bankDef, bankAtk) ? 1 : 0;
      knockOutCount1 += BATTLER_ALIVE(bankAtkPartner) && CanKnockOut(bankDef, bankAtkPartner) ? 1 : 0;

      let knockOutCount2 = CanKnockOut(bankDefPartner, bankAtk) ? 1 : 0;
      knockOutCount2 += BATTLER_ALIVE(bankAtkPartner) && CanKnockOut(bankDefPartner, bankAtkPartner) ? 1 : 0;

      if (knockOutCount2 > knockOutCount1 && !(AI_SpecialTypeCalc(move, bankAtk, bankDef) & C.MOVE_RESULT_NO_EFFECT))
        decrement = 1;
    }
  }

  switch (fightClass) {
    case FIGHT_CLASS_DOUBLES_ALL_OUT_ATTACKER:
    case FIGHT_CLASS_DOUBLES_SETUP_ATTACKER:
      viability = IncreaseViability(viability, 15 - decrement);
      break;
    case FIGHT_CLASS_DOUBLES_TRICK_ROOM_ATTACKER:
      if (!IsTrickRoomActive()) viability = IncreaseViability(viability, 17 - decrement); // don't waste a Trick Room turn
      break;
    case FIGHT_CLASS_DOUBLES_TRICK_ROOM_SETUP:
      viability = IncreaseViability(viability, 17 - decrement);
      break;
    case FIGHT_CLASS_DOUBLES_UTILITY:
    case FIGHT_CLASS_DOUBLES_PHAZING:
      viability = IncreaseViability(viability, 19 - decrement);
      break;
    case FIGHT_CLASS_DOUBLES_TEAM_SUPPORT:
    case FIGHT_CLASS_DOUBLES_TOTAL_TEAM_SUPPORT:
      viability = IncreaseViability(viability, 17 - decrement);
      break;
    default:
      viability = IncreaseViability(viability, 8 - decrement);
  }

  return capViability(viability);
}

/** fightClass 0xFF = an AI without fighting classes. bankDef is unused, as in the C. */
export function IncreasePivotViability(originalViability: number, fightClass: number, bankAtk: number, _bankDef: number,
  pivotType: number): number {
  let viability = originalViability;

  if (IS_SINGLE_BATTLE(bankAtk)) {
    if (fightClass === 0xff) fightClass = FIGHT_CLASS_SWEEPER_KILL;
  } else if (fightClass === 0xff) fightClass = FIGHT_CLASS_DOUBLES_ALL_OUT_ATTACKER;

  if (pivotType === C.PIVOT_IMMEDIATELY) {
    // Quirk: tests the pivot type instead of the class, so this is never true and the bonus is always 9.
    if (IsClassDoublesSpecific(pivotType)) viability = IncreaseViability(viability, 19);
    else viability = IncreaseViability(viability, 9);
  } else {
    switch (fightClass) {
      case FIGHT_CLASS_SWEEPER_KILL:
        viability = IncreaseViability(viability, 3);
        break;
      case FIGHT_CLASS_SWEEPER_SETUP_STATS:
      case FIGHT_CLASS_SWEEPER_SETUP_STATUS:
      case FIGHT_CLASS_STALL:
      case FIGHT_CLASS_TEAM_SUPPORT_BATON_PASS:
        viability = IncreaseViability(viability, 9);
        break;
      case FIGHT_CLASS_TEAM_SUPPORT_CLERIC:
      case FIGHT_CLASS_TEAM_SUPPORT_SCREENS:
      case FIGHT_CLASS_SWEEPER_SETUP_SCREENS:
        viability = IncreaseViability(viability, 7);
        break;
      case FIGHT_CLASS_TEAM_SUPPORT_PHAZING:
        viability = IncreaseViability(viability, 4);
        break;
      case FIGHT_CLASS_ENTRY_HAZARDS:
        viability = IncreaseViability(viability, 3);
        break;
      case FIGHT_CLASS_DOUBLES_ALL_OUT_ATTACKER:
      case FIGHT_CLASS_DOUBLES_SETUP_ATTACKER:
        viability = IncreaseViability(viability, 18);
        break;
      case FIGHT_CLASS_DOUBLES_TRICK_ROOM_ATTACKER:
      case FIGHT_CLASS_DOUBLES_TRICK_ROOM_SETUP:
      case FIGHT_CLASS_DOUBLES_UTILITY:
        viability = IncreaseViability(viability, 16);
        break;
      case FIGHT_CLASS_DOUBLES_PHAZING:
        viability = IncreaseViability(viability, 14);
        break;
      case FIGHT_CLASS_DOUBLES_TEAM_SUPPORT:
      case FIGHT_CLASS_DOUBLES_TOTAL_TEAM_SUPPORT:
        viability = IncreaseViability(viability, 15);
        break;
    }
  }

  return capViability(viability);
}

/** Assumes bankAtk is slower and its move KOs bankDef: KO the foe's last Pokémon while there's still time. */
function BetterToKOLastFoeMon(bankAtk: number, bankDef: number): boolean {
  return (CanKnockOut(bankDef, bankAtk) || Can2HKO(bankDef, bankAtk)) && ViableMonCountFromBank(bankDef) <= 1;
}

/** Singles only: a KO move that goes second. */
export function IncreaseViabilityForSlowKOMove(originalViability: number, fightClass: number, bankAtk: number,
  bankDef: number): number {
  let viability = originalViability;

  if (fightClass === 0xff) fightClass = FIGHT_CLASS_SWEEPER_KILL;

  switch (fightClass) {
    case FIGHT_CLASS_SWEEPER_KILL:
      viability = IncreaseViability(viability, 8);
      break;
    case FIGHT_CLASS_SWEEPER_SETUP_STATS:
      viability = IncreaseViability(viability, BetterToKOLastFoeMon(bankAtk, bankDef) ? 8 : 6);
      break;
    case FIGHT_CLASS_SWEEPER_SETUP_STATUS:
      viability = IncreaseViability(viability, 8);
      break;
    case FIGHT_CLASS_STALL:
      viability = IncreaseViability(viability, BetterToKOLastFoeMon(bankAtk, bankDef) ? 9 : 8);
      break;
    case FIGHT_CLASS_TEAM_SUPPORT_BATON_PASS:
      if (BetterToKOLastFoeMon(bankAtk, bankDef)) viability = IncreaseViability(viability, 9);
      else if (!Can2HKO(bankDef, bankAtk)) viability = IncreaseViability(viability, 3);
      else viability = IncreaseViability(viability, 8);
      break;
    case FIGHT_CLASS_TEAM_SUPPORT_CLERIC:
      if (BetterToKOLastFoeMon(bankAtk, bankDef)) viability = IncreaseViability(viability, 9);
      else if (!Can2HKO(bankDef, bankAtk)) viability = IncreaseViability(viability, 6);
      else viability = IncreaseViability(viability, 7);
      break;
    case FIGHT_CLASS_TEAM_SUPPORT_SCREENS:
    case FIGHT_CLASS_SWEEPER_SETUP_SCREENS:
      if (BetterToKOLastFoeMon(bankAtk, bankDef)) viability = IncreaseViability(viability, 9);
      else if (!Can2HKO(bankDef, bankAtk)) viability = IncreaseViability(viability, 6); // screens first
      else viability = IncreaseViability(viability, 9); // KO before fainting
      break;
    case FIGHT_CLASS_TEAM_SUPPORT_PHAZING:
      viability = IncreaseViability(viability, BetterToKOLastFoeMon(bankAtk, bankDef) ? 9 : 8);
      break;
    case FIGHT_CLASS_ENTRY_HAZARDS:
      if (BetterToKOLastFoeMon(bankAtk, bankDef)) viability = IncreaseViability(viability, 9);
      else if (!Can2HKO(bankDef, bankAtk)) viability = IncreaseViability(viability, 3);
      else viability = IncreaseViability(viability, 6);
      break;
  }

  return capViability(viability);
}

export function IncreaseFoeProtectionViability(originalViability: number, fightClass: number, bankAtk: number,
  bankDef: number): number {
  let viability = originalViability;

  if (fightClass === 0xff) fightClass = FIGHT_CLASS_DOUBLES_ALL_OUT_ATTACKER;

  switch (fightClass) {
    case FIGHT_CLASS_STALL:
      viability = IncreaseViability(viability, IsTrapped(bankDef, true) ? 7 : 3);
      break;
    case FIGHT_CLASS_DOUBLES_ALL_OUT_ATTACKER:
      viability = IncreaseViability(viability, 12);
      break;
    case FIGHT_CLASS_DOUBLES_SETUP_ATTACKER:
      viability = IncreaseViability(viability, 10);
      break;
    case FIGHT_CLASS_DOUBLES_TRICK_ROOM_ATTACKER:
      viability = IncreaseViability(viability, 4);
      break;
    case FIGHT_CLASS_DOUBLES_TRICK_ROOM_SETUP:
      viability = IncreaseViability(viability, 7);
      break;
    case FIGHT_CLASS_DOUBLES_UTILITY:
      viability = IncreaseViability(viability, 10);
      break;
    case FIGHT_CLASS_DOUBLES_PHAZING:
      viability = IncreaseViability(viability, 13);
      break;
    case FIGHT_CLASS_DOUBLES_TEAM_SUPPORT:
    case FIGHT_CLASS_DOUBLES_TOTAL_TEAM_SUPPORT:
      viability = IncreaseViability(viability, 1);
      break;
    default:
      viability = IncreaseStatusViability(viability, fightClass, 3, bankAtk, bankDef);
  }

  return capViability(viability);
}

export function IncreaseAllyProtectionViability(originalViability: number, fightClass: number): number {
  let viability = originalViability;

  if (fightClass === 0xff) fightClass = FIGHT_CLASS_DOUBLES_ALL_OUT_ATTACKER;

  switch (fightClass) {
    case FIGHT_CLASS_DOUBLES_ALL_OUT_ATTACKER:
      viability = IncreaseViability(viability, 15);
      break;
    case FIGHT_CLASS_DOUBLES_TRICK_ROOM_ATTACKER:
      viability = IncreaseViability(viability, 12);
      break;
    case FIGHT_CLASS_DOUBLES_SETUP_ATTACKER:
    case FIGHT_CLASS_DOUBLES_TRICK_ROOM_SETUP:
    case FIGHT_CLASS_DOUBLES_UTILITY:
    case FIGHT_CLASS_DOUBLES_PHAZING:
    case FIGHT_CLASS_DOUBLES_TEAM_SUPPORT:
    case FIGHT_CLASS_DOUBLES_TOTAL_TEAM_SUPPORT:
      viability = IncreaseViability(viability, 14);
      break;
  }

  return capViability(viability);
}

export function IncreaseTeamProtectionViability(originalViability: number, fightClass: number): number {
  let viability = originalViability;

  switch (fightClass) {
    case FIGHT_CLASS_DOUBLES_ALL_OUT_ATTACKER:
      viability = IncreaseViability(viability, 8);
      break;
    case FIGHT_CLASS_DOUBLES_SETUP_ATTACKER:
    case FIGHT_CLASS_DOUBLES_TRICK_ROOM_ATTACKER:
    case FIGHT_CLASS_DOUBLES_PHAZING:
      viability = IncreaseViability(viability, 3);
      break;
    case FIGHT_CLASS_DOUBLES_TRICK_ROOM_SETUP:
      viability = IncreaseViability(viability, 13);
      break;
    case FIGHT_CLASS_DOUBLES_UTILITY:
    case FIGHT_CLASS_DOUBLES_TEAM_SUPPORT:
    case FIGHT_CLASS_DOUBLES_TOTAL_TEAM_SUPPORT:
      viability = IncreaseViability(viability, 12);
      break;
  }

  return capViability(viability);
}

export function IncreaseTailwindViability(originalViability: number, fightClass: number, bankAtk: number,
  bankDef: number): number {
  let viability = originalViability;
  const INCREASE_STATUS_VIABILITY = (x: number) => {
    viability = IncreaseStatusViability(viability, fightClass, x, bankAtk, bankDef);
  };

  switch (fightClass) {
    case FIGHT_CLASS_SWEEPER_SETUP_SCREENS:
    case FIGHT_CLASS_TEAM_SUPPORT_BATON_PASS:
    case FIGHT_CLASS_TEAM_SUPPORT_CLERIC:
    case FIGHT_CLASS_TEAM_SUPPORT_SCREENS:
    case FIGHT_CLASS_TEAM_SUPPORT_PHAZING:
      INCREASE_STATUS_VIABILITY(2);
      break;
    case FIGHT_CLASS_DOUBLES_SETUP_ATTACKER:
      if (SpeedCalc(bankAtk) < SpeedCalc(bankDef)) viability = IncreaseViability(viability, 18);
      break;
    case FIGHT_CLASS_DOUBLES_UTILITY:
      viability = IncreaseViability(viability, 11);
      break;
    case FIGHT_CLASS_DOUBLES_TEAM_SUPPORT:
    case FIGHT_CLASS_DOUBLES_TOTAL_TEAM_SUPPORT:
      viability = IncreaseViability(viability, 18);
      break;
    default:
      if (IsClassDoublesSpecific(fightClass)) INCREASE_STATUS_VIABILITY(3);
      else INCREASE_STATUS_VIABILITY(1);
  }

  return capViability(viability);
}

/** Helping Hand, and also After You and raising the partner's stats. */
export function IncreaseHelpingHandViability(originalViability: number, fightClass: number): number {
  let viability = originalViability;

  switch (fightClass) {
    case FIGHT_CLASS_DOUBLES_ALL_OUT_ATTACKER:
      viability = IncreaseViability(viability, 6); // really for raising the partner's stats
      break;
    case FIGHT_CLASS_DOUBLES_SETUP_ATTACKER:
    case FIGHT_CLASS_DOUBLES_TRICK_ROOM_ATTACKER:
    case FIGHT_CLASS_DOUBLES_PHAZING:
      viability = IncreaseViability(viability, 1);
      break;
    case FIGHT_CLASS_DOUBLES_TRICK_ROOM_SETUP:
      viability = IncreaseViability(viability, 15);
      break;
    case FIGHT_CLASS_DOUBLES_UTILITY:
      viability = IncreaseViability(viability, 13);
      break;
    case FIGHT_CLASS_DOUBLES_TEAM_SUPPORT:
    case FIGHT_CLASS_DOUBLES_TOTAL_TEAM_SUPPORT:
      viability = IncreaseViability(viability, 10);
      break;
  }

  return capViability(viability);
}

export function IncreaseHealPartnerViability(originalViability: number, fightClass: number, partner: number): number {
  let viability = originalViability;

  // Only heal a partner at 2/3 HP or less.
  if (BATTLER_ALIVE(partner) && G.battleMons[partner].hp > idiv(G.battleMons[partner].maxHP * 2, 3))
    return originalViability;

  if (G.chosenActionByBank[partner] === C.ACTION_USE_ITEM) {
    // The C reads the item from gBattleBufferB[partner][1..2], which by now holds what the opponent controller
    // emitted for the item choice: gBattleStruct->chosenItem of that battler's flank.
    const item = G.battleStruct.chosenItem[(partner & 2) >> 1];
    const itemType = GetAI_ItemType(item, gItemEffectTable(item));
    if (itemType === C.AI_ITEM_FULL_RESTORE || itemType === C.AI_ITEM_HEAL_HP) return originalViability;
  }

  switch (fightClass) {
    case FIGHT_CLASS_DOUBLES_ALL_OUT_ATTACKER:
      viability = IncreaseViability(viability, 7); // healing through damage-absorbing abilities
      break;
    case FIGHT_CLASS_DOUBLES_SETUP_ATTACKER:
    case FIGHT_CLASS_DOUBLES_TRICK_ROOM_ATTACKER:
    case FIGHT_CLASS_DOUBLES_PHAZING:
      viability = IncreaseViability(viability, 2);
      break;
    case FIGHT_CLASS_DOUBLES_TRICK_ROOM_SETUP:
      viability = IncreaseViability(viability, 12);
      break;
    case FIGHT_CLASS_DOUBLES_UTILITY:
      viability = IncreaseViability(viability, 15);
      break;
    case FIGHT_CLASS_DOUBLES_TEAM_SUPPORT:
    case FIGHT_CLASS_DOUBLES_TOTAL_TEAM_SUPPORT:
      viability = IncreaseViability(viability, 13);
      break;
  }

  return capViability(viability);
}

export function IncreasePsychUpViability(originalViability: number, fightClass: number, bankAtk: number,
  bankDef: number): number {
  if (!GoodIdeaToSwapStatStages(bankAtk, bankDef)) return originalViability;

  // Offensive stats first
  const statsToCheck = [C.STAT_STAGE_ATK, C.STAT_STAGE_SPATK, C.STAT_STAGE_SPEED, C.STAT_STAGE_ACC,
    C.STAT_STAGE_EVASION, C.STAT_STAGE_DEF, C.STAT_STAGE_SPDEF];
  let viability = originalViability;
  const move = "MOVE_PSYCHUP";

  for (const stat of statsToCheck) {
    const defStatStage = toU8(STAT_STAGE(bankDef, stat));
    const atkStatStage = toU8(STAT_STAGE(bankAtk, stat));
    const statStageDifference = toS8(defStatStage - atkStatStage);

    if (statStageDifference > 0) {
      if (stat === C.STAT_STAGE_ATK && RealPhysicalMoveInMoveset(bankAtk)) {
        // Quirk: the C passes the score itself as the stat here (`INCREASE_STAT_VIABILITY(viability, ...)`), so the
        // "stat" is the low byte of the current score.
        viability = IncreaseStatViability(viability, fightClass, toU8(statStageDifference), bankAtk, bankDef, move,
          toU8(viability), 8);
        break;
      } else if ((stat === C.STAT_STAGE_SPATK && SpecialMoveInMoveset(bankAtk))
        || stat === C.STAT_STAGE_ACC || stat === C.STAT_STAGE_EVASION || stat === C.STAT_STAGE_SPEED
        || IsClassStall(fightClass)) {
        viability = IncreaseStatViability(viability, fightClass, toU8(statStageDifference), bankAtk, bankDef, move,
          stat, 8);
        break;
      }
    }
  }

  return capViability(viability);
}

/** Speed control (Icy Wind, Electroweb...) in doubles. Returns whether a bonus was given, and the new score. */
export function IncreaseViabilityForSpeedControl(originalViability: number, fightClass: number, bankAtk: number,
  bankDef: number): { result: boolean; originalViability: number } {
  let viability = originalViability;
  const bankAtkPartner = PARTNER(bankAtk);
  let ret = false;

  if (!IsTrickRoomActive()
    && (SpeedCalc(bankDef) >= SpeedCalc(bankAtk)
      || (BATTLER_ALIVE(bankAtkPartner) && SpeedCalc(bankDef) >= SpeedCalc(bankAtkPartner)))) {
    switch (fightClass) {
      case FIGHT_CLASS_DOUBLES_ALL_OUT_ATTACKER:
      case FIGHT_CLASS_DOUBLES_SETUP_ATTACKER:
      case FIGHT_CLASS_DOUBLES_TRICK_ROOM_ATTACKER:
      case FIGHT_CLASS_DOUBLES_TRICK_ROOM_SETUP:
        break;
      case FIGHT_CLASS_DOUBLES_UTILITY:
      case FIGHT_CLASS_DOUBLES_TEAM_SUPPORT:
      case FIGHT_CLASS_DOUBLES_TOTAL_TEAM_SUPPORT:
        viability = IncreaseViability(viability, 11);
        ret = true;
        break;
    }
  }

  return { result: ret, originalViability: capViability(viability) };
}

export function IncreaseDoublesDamageViability(originalViability: number, fightClass: number, bankAtk: number,
  bankDef: number, move: string): number {
  let viability = originalViability;

  if (fightClass === 0xff) fightClass = FIGHT_CLASS_DOUBLES_ALL_OUT_ATTACKER;

  viability = IncreaseViability(viability,
    doublesDamageViability(fightClass, GetDoubleKillingScore(move, bankAtk, bankDef)));
  return capViability(viability);
}

export function IncreaseDoublesDamageViabilityToScore(originalViability: number, fightClass: number, score: number,
  bankAtk: number, bankDef: number): number {
  let viability = originalViability;
  const bankAtkPartner = PARTNER(bankAtk);

  if (G.chosenMovesByBanks[bankAtkPartner] !== "MOVE_NONE") {
    const partnerMove = GetAIChosenMove(bankAtkPartner, bankDef);
    const partnerTarget = G.battleStruct.moveTarget[bankAtkPartner];

    // The partner already KOs this target with its chosen move: minimal bonus.
    if (bankDef === partnerTarget && partnerTarget !== bankAtkPartner
      && MoveKnocksOutXHits(partnerMove, bankAtkPartner, partnerTarget, 1)) {
      viability = IncreaseViability(viability, doublesDamageViability(fightClass, 1));
      return capViability(viability);
    }
  }

  viability = IncreaseViability(viability, doublesDamageViability(fightClass, score));
  return capViability(viability);
}

