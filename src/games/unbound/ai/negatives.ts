// AIScript_Negatives (ai_negatives.c): the first score pass every trainer AI runs. It lowers the score of a move
// that would fail, be absorbed, be pointless right now, or clash with what the partner already chose. Also the
// small scripts in the same C file (Roaming, Safari, FirstBattle), used only by battle types the calculator doesn't
// model.
//
// The C jumps between cases with goto. Every jump target here ends the switch (it finishes with `break` or with
// another jump to such a block), so each one is a local function, and a jump becomes "call it, then break".

import {
  G, C, SIDE, FOE, PARTNER, ABILITY, BATTLER_ALIVE, BATTLER_MAX_HP, IS_BLANK_TYPE, STAT_STAGE, AI_STAT_CAN_RISE,
  AI_STAT_CAN_FALL, ABILITY_ON_FIELD, GetBattlerAtPosition, MOVE_FFFF, PARTY_SIZE, idiv, udivsi, toU8, gBitTable,
  gRandomTurnNumberMod, typeId, STAT_ATK, STAT_DEF, STAT_SPEED, STAT_SPATK, STAT_SPDEF, STAT_ACC, STAT_EVASION,
  RADICAL_RED, MAX_MON_MOVES, STAT_STAGE_MAX,
} from "./state.ts";
import type { AIScript } from "./state.ts";
import {
  gBattleMoves, gSpecialMoveFlags, gSpecialAbilityFlags, gSpecialSpeciesFlags, gFlingTable, gSetStatusMoveEffects,
  gStatLoweringMoveEffects, gConfusionMoveEffects,
} from "./data.ts";
import {
  IsTargetAbilityIgnored, CalcMoveSplit, GetBaseMoveTarget, GetMoveTypeSpecial, AccuracyCalc, IsGravityActive,
  IsAffectedByPowder, IsDynamaxed, NO_MOLD_BREAKERS, CheckSoundMove, PriorityCalc, CheckTableForMovesEffect,
  IsOfType, GetBankPartyData, ItemEffectIgnoresSunAndRain, WEATHER_HAS_EFFECT, IsMoveRedirectionPrevented,
  CheckGrounding, IsElectricAbsorptionAblity, CantUseSoundMoves, CheckHealingMove, IsHealBlocked, IsRaidBattle,
  HasRaidShields, IsTagBattle, IsMonShiny, IsPlayerInControl, IsBagDisabled, CantCatchBecauseFlag, AI_SpecialTypeCalc,
  CanBePutToSleep, MoveBlockedBySubstitute, IsAffectedByElectricTerrain, ViableMonCountFromBank, FindMovePositionInMoveset,
  IsTypeZCrystal, HasMonToSwitchTo, IsChoiceItemEffectOrAbility, IsTrickRoomActive, IsTrickRoomOnLastTurn, IsBerry,
  StatsMaxed, IsPlusMinusAbility, MainStatsMaxed, CanStatBeLowered, GetLeechSeedDamage, GetNightmareDamage,
  GetCurseDamage, GetTrapDamage, GetPoisonDamage, ShouldJungleHealingFail, ShouldLunarBlessingFail, CanRest,
  CanBePoisoned, MathMax, CanBeConfused, CanBeParalyzed, IsShadowShieldBattle, IsAffectedByShadowShieldBattle,
  BypassesScreens, IsZMove, IsAnyMaxMove, SPLIT, CanLastMoveNotBeEncored, IsLaserFocused, IsMoxieAbility,
  BankSideHasMist, BankSideHasSafeguard, CanBeInfatuated, BankOnFieldHasEvaporate, CanBeTormented, CanBeBurned,
  CheckContact, GetNaturePowerMove, IsTaunted, CanTransferItem, CanSwapItems, GetAbilityLocation, LoadPartyRange,
  GetMonData, CanKnockOffItem, IsAbilitySuppressed, IsMagicRoomActive, GetPocketByItemId, IsWonderRoomActive,
  IsFloatingWithMagnetism, IsIonDelugeActive, CanFling, CanBeFrozen, IsFairyLockActive, IsMegaZMoveBannedBattle,
  BankHasTailwind, GetCamouflageType, CanUseLastResort, GetActualSpeciesWeight, WillPoltergeistFail, CountAliveMonsInBattle,
  IsMaxMoveWithWeatherEffect, IsMaxMoveWithTerrainEffect, IsMaxMoveWithMistyTerrainEffect,
  IsMaxMoveWithElectricTerrainEffect, IsMaxMoveWithConfusionEffect, IsMaxMoveWithEffect, IsMaxMoveWithStatusEffect,
  IsMudSportActive, IsWaterSportActive, ITEM_EFFECT, VarGet, MoveInMoveset, DoesSleepClausePrevent, IsUproarBeingMade,
} from "./bridge.ts";
import {
  IsValidMovePrediction, TryReplaceMoveWithZMove, GetAIAbility, DamagingMoveInMoveset,
  MoveKnocksOutPossiblyGoesFirstWithBestAccuracy, IsStrongestMove, MoveKnocksOutXHits, RealPhysicalMoveInMoveset,
  SpecialMoveInMoveset, PhysicalMoveInMoveset, HasUsedMove, HasUsedMoveWithEffect, MoveWouldHitFirst,
  CanKnockOutWithoutMove, IsTrapped, MoveInMovesetWithAccuracyLessThan, DamagingMoveTypeInMoveset, CountUsefulBoosts,
  CountUsefulDebuffs, GetHealthPercentage, WillFaintFromSecondaryDamage, IsTakingSecondaryDamage, IsBankIncapacitated,
  GetFinalAIMoveDamage, SoundMoveInMoveset, HazardClearingMoveInMovesetThatAffects, PartyMemberStatused,
  AnyStatIsRaised, MoveWouldHitBeforeOtherMove, HasProtectionMoveInMoveset, CanKnockOut, Can2HKO,
  TeamFullyHealedMinusBank, MagicCoatableMovesInMoveset, GetStrongestMove, HasSnatchableMove,
  GetPokemonOnSideSpeedAverage, MoveTypeInMoveset, CountBanksPositiveStatStages, CountBanksNegativeStatStages,
  IsSuckerPunchOkayToUseThisRound, WillFaintFromWeatherSoon, IsCurrentWeatherPartnersWeather,
  CalcSecondaryEffectChance, IncreaseViability, DecreaseViability, MoveEffectInMoveset,
} from "./util.ts";
import {
  IncreaseDoublesDamageViability, ShouldProtect, IncreaseFoeProtectionViability, IncreaseAllyProtectionViability,
  ShouldCourtChange,
} from "./advanced.ts";

// ---------- Settings this file is built with (src/config.h, as Unbound has it) ----------

/** AI_TRY_TO_KILL_RATE: how often (percent) a CHECK_BAD_MOVE-only trainer goes for the kill. */
const AI_TRY_TO_KILL_RATE = 50;
// OLD_PRANKSTER is off (Prankster status moves fail on Dark types); OKAY_WITH_AI_SUICIDE is on; FROSTBITE is off;
// FLAG_WEIGHT_SPEED_BATTLE, ABILITY_QUEENLYMAJESTY and ABILITY_WHITESMOKE are not defined in Unbound's build.
// Radical Red (RADICAL_RED()): FROSTBITE is on (the freeze bit is frostbite, which doesn't stop the Pokémon acting),
// Unbound's VAR_GAME_DIFFICULTY isn't defined (its blocks are compiled out), and the AI differs in the places marked
// "Radical Red" below, per rr-calc (src/js/trainer_ai.js, its Negatives part).

// ---------- Radical Red's tables and helpers (per rr-calc) ----------

/** RR's stat-lowering list for Contrary, Clear Body, Defiant and Competitive: CFRU's without Tickle, Play Nice and
 * Venom Drench (rr-calc RR_STAT_LOWER_EFFECTS). */
const RR_STAT_LOWERING_MOVE_EFFECTS: readonly string[] = [
  "EFFECT_ATTACK_DOWN", "EFFECT_DEFENSE_DOWN", "EFFECT_SPEED_DOWN", "EFFECT_SPECIAL_ATTACK_DOWN",
  "EFFECT_SPECIAL_DEFENSE_DOWN", "EFFECT_ACCURACY_DOWN", "EFFECT_EVASION_DOWN", "EFFECT_ATTACK_DOWN_2",
  "EFFECT_DEFENSE_DOWN_2", "EFFECT_SPEED_DOWN_2", "EFFECT_SPECIAL_ATTACK_DOWN_2", "EFFECT_SPECIAL_DEFENSE_DOWN_2",
  "EFFECT_ACCURACY_DOWN_2", "EFFECT_EVASION_DOWN_2",
];
/** RR's confusion list that Misty Terrain checks: the damaging confusion moves (Psybeam), not Confuse Ray. */
const RR_CONFUSION_MOVE_EFFECTS: readonly string[] = ["EFFECT_CONFUSE_HIT", "EFFECT_SWAGGER", "EFFECT_FLATTER"];
/** The moves Wind Rider takes (rr-calc's WIND_MOVES). */
const RR_WIND_MOVES: ReadonlySet<string> = new Set([
  "MOVE_AIRCUTTER", "MOVE_BLEAKWINDSTORM", "MOVE_BLIZZARD", "MOVE_FAIRYWIND", "MOVE_GUST", "MOVE_HEATWAVE",
  "MOVE_HURRICANE", "MOVE_ICYWIND", "MOVE_PETALBLIZZARD", "MOVE_SANDSTORM", "MOVE_SANDSEARSTORM",
  "MOVE_SPRINGTIDESTORM", "MOVE_TWISTER", "MOVE_WHIRLWIND", "MOVE_WILDBOLTSTORM", "MOVE_SONICSLASH",
]);
/** RR's recoil lists (rr-calc RECOIL_QUARTER / _THIRD / _HALF); an EFFECT_RECOIL move on none counts its whole damage. */
const RR_RECOIL_QUARTER: ReadonlySet<string> = new Set([
  "MOVE_TAKEDOWN", "MOVE_SUBMISSION", "MOVE_WILDCHARGE", "MOVE_HEADCHARGE", "MOVE_VOLTTACKLE",
]);
const RR_RECOIL_THIRD: ReadonlySet<string> = new Set([
  "MOVE_DOUBLEEDGE", "MOVE_FLAREBLITZ", "MOVE_BRAVEBIRD", "MOVE_WOODHAMMER", "MOVE_DRACOBARRAGE", "MOVE_WAVECRASH",
]);
const RR_RECOIL_HALF: ReadonlySet<string> = new Set(["MOVE_HEADSMASH", "MOVE_LIGHTOFRUIN", "MOVE_CHLOROBLAST"]);

const statLoweringEffects = () => (RADICAL_RED() ? RR_STAT_LOWERING_MOVE_EFFECTS : gStatLoweringMoveEffects);

/** The freeze bit where it means "can't act": not in Radical Red (FROSTBITE). */
const FREEZE_IMMOBILISES = () => (RADICAL_RED() ? 0 : C.STATUS1_FREEZE);

/** CanStatBeLowered as RR's Negatives tests it: only Clear Body (White Smoke, Full Metal Body), and Hyper Cutter for
 * Attack; then the stage (+6 with Contrary). */
function CanStatBeLoweredNeg(statId: number, bankDef: number, bankAtk: number, defAbility: string): boolean {
  if (!RADICAL_RED()) return CanStatBeLowered(statId, bankDef, bankAtk, defAbility);
  if (defAbility === "ABILITY_CLEARBODY" || defAbility === "ABILITY_WHITESMOKE" || defAbility === "ABILITY_FULLMETALBODY"
    || (statId === STAT_ATK && defAbility === "ABILITY_HYPERCUTTER"))
    return false;
  return defAbility === "ABILITY_CONTRARY" ? STAT_STAGE(bankDef, statId) < STAT_STAGE_MAX : STAT_STAGE(bankDef, statId) > 0;
}

/** RR: any physical attack but Counter (rr-calc hasPhysicalAttack; usability isn't checked). */
function rrPhysicalAttackInMoveset(bank: number): boolean {
  for (let i = 0; i < MAX_MON_MOVES; ++i) {
    const m = G.battleMons[bank].moves[i];
    if (m !== "MOVE_NONE" && CalcMoveSplit(m, bank, bank) === C.SPLIT_PHYSICAL && gBattleMoves(m).power !== 0
      && gBattleMoves(m).effect !== "EFFECT_COUNTER")
      return true;
  }
  return false;
}

/** RR's CanRest: Insomnia (and its clone Vital Spirit) doesn't stop it; Purifying Salt does. */
function CanRestNeg(bank: number): boolean {
  if (!RADICAL_RED()) return CanRest(bank);
  const ability = ABILITY(bank);
  if (ability === "ABILITY_PURIFYINGSALT") return false;
  if (ability !== "ABILITY_INSOMNIA" && ability !== "ABILITY_VITALSPIRIT") return CanRest(bank);
  // CanRest's checks before the ability ones.
  return !BATTLER_MAX_HP(bank)
    && !(G.terrainType === C.ELECTRIC_TERRAIN && IsAffectedByElectricTerrain(bank))
    && !(G.terrainType === C.MISTY_TERRAIN && CheckGrounding(bank))
    && !(G.battleMons[bank].status1 & C.STATUS1_SLEEP)
    && !DoesSleepClausePrevent(bank)
    && !IsUproarBeingMade();
}

// ---------- This file's macros ----------

/** GOOD_AI: anything smarter than the basic CHECK_BAD_MOVE AI. */
const GOOD_AI = () => G.ai.aiFlags >>> 0 > C.AI_SCRIPT_CHECK_BAD_MOVE;

/** This file redefines IS_DOUBLE_BATTLE: a double battle that isn't down to one Pokémon a side (both foes alive, or
 * the partner alive). IS_SINGLE_BATTLE is the C macro `!IS_DOUBLE_BATTLE`, so it picks up the redefinition too. */
function IS_DOUBLE(data: AIScript): boolean {
  return (G.battleTypeFlags & C.BATTLE_TYPE_DOUBLE) !== 0
    && ((BATTLER_ALIVE(data.foe1) && BATTLER_ALIVE(data.foe2)) || BATTLER_ALIVE(data.bankAtkPartner));
}

/** BANK_RAID_BOSS (include/new/dynamax.h) */
const BANK_RAID_BOSS = () => GetBattlerAtPosition(C.B_POSITION_OPPONENT_LEFT);

/** PARTNER_MOVE_EFFECT_IS_STATUS_SAME_TARGET: the partner already aims a status (or a likely status side effect)
 * at this target. */
function PartnerMoveEffectIsStatusSameTarget(data: AIScript, move: string, bankDef: number): boolean {
  const bankAtkPartner = data.bankAtkPartner;

  if (IS_DOUBLE(data)
    && G.chosenMovesByBanks[bankAtkPartner] !== "MOVE_NONE"
    && G.battleStruct.moveTarget[bankAtkPartner] === bankDef) {
    const partnerMove = data.partnerMove;

    switch (gBattleMoves(partnerMove).effect) {
      case "EFFECT_SLEEP":
      case "EFFECT_POISON":
      case "EFFECT_TOXIC":
      case "EFFECT_PARALYZE":
      case "EFFECT_WILL_O_WISP":
      case "EFFECT_YAWN":
        return true;

      case "EFFECT_PARALYZE_HIT":
      case "EFFECT_BURN_HIT":
      case "EFFECT_POISON_HIT":
      case "EFFECT_BAD_POISON_HIT":
      case "EFFECT_FREEZE_HIT":
        if (CalcSecondaryEffectChance(bankAtkPartner, partnerMove, data.atkPartnerAbility) >= 75
          && !MoveBlockedBySubstitute(move, bankAtkPartner, bankDef))
          return true;
    }

    if (IsMaxMoveWithStatusEffect(partnerMove))
      return true;
  }

  return false;
}

// ---------- AIScript_Negatives ----------

/** AIScript_Negatives(bankAtk, bankDef, originalMove, originalViability, data): the score after the penalties
 * (0..255). Writes data.atkAbility / data.defAbility, like the C. */
export function AIScript_Negatives(bankAtk: number, bankDef: number, originalMove: string, originalViability: number,
  data: AIScript): number {
  let viability = originalViability; // s16
  const predictedMove = IsValidMovePrediction(bankDef, bankAtk); // what the target will likely use on the attacker

  const move = TryReplaceMoveWithZMove(bankAtk, bankDef, originalMove);

  data.atkAbility = GetAIAbility(bankAtk, bankDef, move);
  data.defAbility = GetAIAbility(bankDef, bankAtk, predictedMove);

  if (IsTargetAbilityIgnored(data.defAbility, data.atkAbility, move))
    data.defAbility = "ABILITY_NONE";

  const moveEffect = gBattleMoves(move).effect;
  const moveSplit = CalcMoveSplit(move, bankAtk, bankDef);
  const moveTarget = GetBaseMoveTarget(move, bankAtk);
  const moveType = GetMoveTypeSpecial(bankAtk, move);
  const moveFlags = gBattleMoves(move).flags;
  let moveAcc = AccuracyCalc(move, bankAtk, bankDef);
  const partnerMove = data.partnerMove;
  const bankAtkPartner = data.bankAtkPartner;
  const specialMoveFlags = gSpecialMoveFlags(move);
  let decreased: boolean;

  const INCREASE_VIABILITY = (x: number) => { viability = IncreaseViability(viability, x); };
  const DECREASE_VIABILITY = (x: number) => { viability = DecreaseViability(viability, x); };

  // The C macros that read the locals above.
  const IS_DOUBLE_BATTLE = () => IS_DOUBLE(data);
  const IS_SINGLE_BATTLE = () => !IS_DOUBLE(data);
  const TARGETING_PARTNER = () => bankDef === bankAtkPartner;
  const partnerChose = () => G.chosenMovesByBanks[bankAtkPartner] !== "MOVE_NONE";
  const PARTNER_MOVE_EFFECT_IS_SAME = () => IS_DOUBLE_BATTLE()
    && gBattleMoves(move).effect === gBattleMoves(partnerMove).effect
    && partnerChose()
    && G.battleStruct.moveTarget[bankAtkPartner] === bankDef;
  const PARTNER_MOVE_EFFECT_IS_SAME_NO_TARGET = () => IS_DOUBLE_BATTLE()
    && gBattleMoves(move).effect === gBattleMoves(partnerMove).effect
    && partnerChose();
  const PARTNER_MOVE_EFFECT_IS_STATUS_SAME_TARGET = () => PartnerMoveEffectIsStatusSameTarget(data, move, bankDef);
  const PARTNER_MOVE_EFFECT_IS_WEATHER = () => {
    if (!IS_DOUBLE_BATTLE() || !partnerChose()) return false;
    const e = gBattleMoves(partnerMove).effect;
    return e === "EFFECT_SUNNY_DAY" || e === "EFFECT_RAIN_DANCE" || e === "EFFECT_SANDSTORM" || e === "EFFECT_HAIL"
      || IsMaxMoveWithWeatherEffect(partnerMove);
  };
  const PARTNER_MOVE_EFFECT_IS_TERRAIN = () => IS_DOUBLE_BATTLE()
    && partnerChose()
    && (gBattleMoves(partnerMove).effect === "EFFECT_SET_TERRAIN" || IsMaxMoveWithTerrainEffect(partnerMove));
  // The target will be protected by the terrain the partner is about to set.
  const PARTNER_MOVE_EFFECT_IS_MISTY_TERRAIN = () => IS_DOUBLE_BATTLE()
    && partnerChose()
    && (partnerMove === "MOVE_MISTYTERRAIN" || IsMaxMoveWithMistyTerrainEffect(partnerMove))
    && CheckGrounding(bankDef) !== 0;
  const PARTNER_MOVE_EFFECT_IS_SLEEP_BLOCKING_TERRAIN = () => IS_DOUBLE_BATTLE()
    && partnerChose()
    && ((partnerMove === "MOVE_MISTYTERRAIN" && CheckGrounding(bankDef) !== 0)
      || (partnerMove === "MOVE_ELECTRICTERRAIN" && IsAffectedByElectricTerrain(bankDef))
      || (IsMaxMoveWithMistyTerrainEffect(partnerMove) && CheckGrounding(bankDef) !== 0)
      || (IsMaxMoveWithElectricTerrainEffect(partnerMove) && IsAffectedByElectricTerrain(bankDef)));
  const PARTNER_MOVE_IS_TAILWIND_TRICKROOM = () => IS_DOUBLE_BATTLE()
    && partnerChose()
    && (partnerMove === "MOVE_TAILWIND" || partnerMove === "MOVE_TRICKROOM");
  const PARTNER_MOVE_IS_CONFUSION_MAX_MOVE = () => IS_DOUBLE_BATTLE()
    && partnerChose()
    && IsMaxMoveWithConfusionEffect(partnerMove);
  const PARTNER_MOVE_IS_MAX_MOVE_WITH_EFFECT = (effect: number) => IS_DOUBLE_BATTLE()
    && partnerChose()
    && IsMaxMoveWithEffect(partnerMove, effect);
  const PARTNER_MOVE_IS_SAME = () => IS_DOUBLE_BATTLE()
    && move === partnerMove
    && partnerChose()
    && G.battleStruct.moveTarget[bankAtkPartner] === bankDef;
  const PARTNER_MOVE_IS_SAME_NO_TARGET = () => IS_DOUBLE_BATTLE()
    && partnerChose()
    && move === partnerMove;
  const GOOD_AI_MOVE_LOCKED = () => GOOD_AI()
    && (IsChoiceItemEffectOrAbility(data.atkItemEffect, data.atkAbility) || G.disableStructs[bankAtk].encoreTimer > 0);
  const ATTACKER_ASLEEP = () => (data.atkStatus1 & C.STATUS1_SLEEP) !== 0 && data.atkStatus1 > 1;
  const TARGET_ASLEEP = () => (data.defStatus1 & C.STATUS1_SLEEP) !== 0 && data.defStatus1 > 1;

  if (!(moveTarget & C.MOVE_TARGET_USER)) {
    // The basic AI sometimes just goes for the kill (gRandomTurnNumber: the same roll for every move this turn).
    if (G.ai.aiFlags >>> 0 === C.AI_SCRIPT_CHECK_BAD_MOVE) {
      let killRate = AI_TRY_TO_KILL_RATE;

      if (!RADICAL_RED() // Radical Red has no VAR_GAME_DIFFICULTY
        && VarGet(C.VAR_GAME_DIFFICULTY) === C.OPTIONS_EASY_DIFFICULTY)
        killRate = idiv(AI_TRY_TO_KILL_RATE, 5);

      if (gRandomTurnNumberMod(100) < killRate
        && DamagingMoveInMoveset(bankAtk)
        && !TARGETING_PARTNER()) {
        if (IS_SINGLE_BATTLE() || CountAliveMonsInBattle(C.BATTLE_ALIVE_DEF_SIDE, bankAtk, bankDef) === 1) {
          if (MoveKnocksOutPossiblyGoesFirstWithBestAccuracy(move, bankAtk, bankDef, true))
            INCREASE_VIABILITY(7);
          else if (IsStrongestMove(move, bankAtk, bankDef))
            INCREASE_VIABILITY(2);
        } else {
          viability = IncreaseDoublesDamageViability(viability, 0xff, bankAtk, bankDef, move);
        }
      }
    }

    // Banned under Gravity: can't be selected at all.
    if (specialMoveFlags.gGravityBannedMoves && IsGravityActive())
      return 0;

    // Powder moves (no return: absorbing abilities can lower it further).
    if (specialMoveFlags.gPowderMoves && !IsAffectedByPowder(bankDef))
      DECREASE_VIABILITY(10);

    // Radical Red: a Ground move (status ones too) can't be chosen into a foe in the air, except Thousand Arrows,
    // Bonemerang, a Bone Zone user or a Mold Breaker; Levitate is left to the checks below (per rr-calc).
    if (RADICAL_RED() && moveType === "Ground" && CheckGrounding(bankDef) !== C.GROUNDED
      && move !== "MOVE_THOUSANDARROWS" && move !== "MOVE_BONEMERANG" && data.atkAbility !== "ABILITY_BONEZONE"
      && NO_MOLD_BREAKERS(data.atkAbility, move) && ABILITY(bankDef) !== "ABILITY_LEVITATE")
      return 0;

    if (specialMoveFlags.gDynamaxBannedMoves && IsDynamaxed(bankDef)) {
      DECREASE_VIABILITY(10);
      return viability;
    }

    // The target's ability.
    if (NO_MOLD_BREAKERS(data.atkAbility, move)) {
      switch (data.defAbility) {
        case "ABILITY_VOLTABSORB":
        case "ABILITY_MOTORDRIVE":
        case "ABILITY_LIGHTNINGROD":
          if (moveType === "Electric") {
            if (!TARGETING_PARTNER()) { // feeding the partner is fine
              DECREASE_VIABILITY(20);
              return viability;
            }
          }
          break;

        case "ABILITY_WATERABSORB":
        case "ABILITY_DRYSKIN":
        case "ABILITY_STORMDRAIN":
          if (moveType === "Water") {
            if (!TARGETING_PARTNER()) {
              DECREASE_VIABILITY(20);
              return viability;
            }
          }
          break;

        case "ABILITY_FLASHFIRE":
          if (moveType === "Fire") {
            if (!TARGETING_PARTNER()) {
              DECREASE_VIABILITY(20);
              return viability;
            }
          }
          break;

        case "ABILITY_SAPSIPPER":
          if (moveType === "Grass") {
            if (!TARGETING_PARTNER()) {
              DECREASE_VIABILITY(20);
              return viability;
            }
          }
          break;

        // Radical Red's Gen 9 abilities (per rr-calc).
        case "ABILITY_EARTHEATER":
          if (RADICAL_RED() && moveType === "Ground" && !TARGETING_PARTNER()) {
            DECREASE_VIABILITY(20);
            return viability;
          }
          break;

        case "ABILITY_WELLBAKEDBODY":
          if (RADICAL_RED() && moveType === "Fire" && !TARGETING_PARTNER()) {
            DECREASE_VIABILITY(20);
            return viability;
          }
          break;

        case "ABILITY_MOUNTAINEER":
          if (RADICAL_RED() && moveType === "Rock" && moveSplit !== C.SPLIT_STATUS) {
            DECREASE_VIABILITY(20);
            return viability;
          }
          break;

        case "ABILITY_WINDRIDER":
          if (RADICAL_RED() && RR_WIND_MOVES.has(move)) {
            DECREASE_VIABILITY(10);
            return viability;
          }
          break;

        case "ABILITY_GOODASGOLD":
          if (RADICAL_RED() && moveSplit === C.SPLIT_STATUS && (moveTarget & ~C.MOVE_TARGET_BOTH) === 0) {
            DECREASE_VIABILITY(20);
            return viability;
          }
          break;

        case "ABILITY_PURIFYINGSALT":
          if (RADICAL_RED() && CheckTableForMovesEffect(move, gSetStatusMoveEffects)) {
            DECREASE_VIABILITY(10);
            return viability;
          }
          break;

        case "ABILITY_ARMORTAIL": // like Dazzling
          if (RADICAL_RED() && PriorityCalc(bankAtk, C.ACTION_USE_MOVE, move) > 0) {
            DECREASE_VIABILITY(10);
            return viability;
          }
          break;

        case "ABILITY_JUSTIFIED":
          if (moveType === "Dark" && moveSplit !== C.SPLIT_STATUS) {
            if (!TARGETING_PARTNER()
              && AI_STAT_CAN_RISE(bankDef, STAT_ATK)
              && !MoveKnocksOutXHits(move, bankAtk, bankDef, 2)
              && RealPhysicalMoveInMoveset(bankDef)) {
              DECREASE_VIABILITY(4); // keeps going: may get worse below
            }
          }
          break;

        case "ABILITY_RATTLED":
          if (moveSplit !== C.SPLIT_STATUS
            && (moveType === "Dark" || moveType === "Ghost" || moveType === "Bug")) {
            if (!TARGETING_PARTNER()
              && AI_STAT_CAN_RISE(bankDef, STAT_SPEED)
              && !MoveKnocksOutXHits(move, bankAtk, bankDef, 1)
              && data.atkSpeed > data.defSpeed) {
              if (MoveKnocksOutXHits(move, bankAtk, bankDef, 2))
                DECREASE_VIABILITY(1);
              else
                DECREASE_VIABILITY(9);
            }
          }
          break;

        case "ABILITY_STEAMENGINE":
          if (moveSplit !== C.SPLIT_STATUS
            && (moveType === "Water" || moveType === "Fire")) {
            if (!TARGETING_PARTNER()
              && AI_STAT_CAN_RISE(bankDef, STAT_SPEED)
              && !MoveKnocksOutXHits(move, bankAtk, bankDef, 1)
              && data.atkSpeed > data.defSpeed) {
              if (MoveKnocksOutXHits(move, bankAtk, bankDef, 2))
                DECREASE_VIABILITY(5);
              else
                DECREASE_VIABILITY(9);
            }
          }
          break;

        case "ABILITY_SOUNDPROOF":
          if (CheckSoundMove(move)) {
            DECREASE_VIABILITY(10);
            return viability;
          }
          break;

        case "ABILITY_BULLETPROOF":
          if (specialMoveFlags.gBallBombMoves) {
            DECREASE_VIABILITY(10);
            return viability;
          }
          break;

        case "ABILITY_DAZZLING":
          if (PriorityCalc(bankAtk, C.ACTION_USE_MOVE, move) > 0) {
            DECREASE_VIABILITY(10);
            return viability;
          }
          break;

        case "ABILITY_AROMAVEIL":
          if (specialMoveFlags.gAromaVeilProtectedMoves) {
            DECREASE_VIABILITY(10);
            return viability;
          }
          break;

        case "ABILITY_SWEETVEIL":
          if (moveEffect === "EFFECT_SLEEP" || moveEffect === "EFFECT_YAWN") {
            DECREASE_VIABILITY(10);
            return viability;
          }
          break;

        case "ABILITY_FLOWERVEIL":
          if (IsOfType(bankDef, "Grass")
            && (CheckTableForMovesEffect(move, gSetStatusMoveEffects)
              || CheckTableForMovesEffect(move, gStatLoweringMoveEffects) || move === "MOVE_PARTINGSHOT")) {
            DECREASE_VIABILITY(10);
            return viability;
          }
          break;

        case "ABILITY_MAGICBOUNCE":
          if (moveFlags & C.FLAG_MAGIC_COAT_AFFECTED) {
            DECREASE_VIABILITY(20);
            return viability;
          }
          break;

        case "ABILITY_CONTRARY":
          if (CheckTableForMovesEffect(move, statLoweringEffects())) {
            if (!TARGETING_PARTNER()) {
              DECREASE_VIABILITY(20);
              return viability;
            }
          }
          break;

        case "ABILITY_MIRRORARMOR":
          if (CheckTableForMovesEffect(move, gStatLoweringMoveEffects)) {
            // bad even on the partner
            DECREASE_VIABILITY(20);
            return viability;
          }
          break;

        case "ABILITY_CLEARBODY":
        case "ABILITY_FULLMETALBODY":
          if (CheckTableForMovesEffect(move, statLoweringEffects())
            || move === "MOVE_PARTINGSHOT") {
            DECREASE_VIABILITY(10);
            return viability;
          }
          break;

        case "ABILITY_HYPERCUTTER":
          if (moveEffect === "EFFECT_ATTACK_DOWN" || moveEffect === "EFFECT_ATTACK_DOWN_2") {
            DECREASE_VIABILITY(10);
            return viability;
          }
          break;

        case "ABILITY_KEENEYE":
          if (moveEffect === "EFFECT_ACCURACY_DOWN" || moveEffect === "EFFECT_ACCURACY_DOWN_2") {
            DECREASE_VIABILITY(10);
            return viability;
          }
          break;

        case "ABILITY_BIGPECKS":
          if (moveEffect === "EFFECT_DEFENSE_DOWN" || moveEffect === "EFFECT_DEFENSE_DOWN_2") {
            DECREASE_VIABILITY(10);
            return viability;
          }
          break;

        case "ABILITY_DEFIANT":
          if (moveSplit === C.SPLIT_STATUS && CheckTableForMovesEffect(move, statLoweringEffects())) {
            if (!TARGETING_PARTNER()
              && AI_STAT_CAN_RISE(bankDef, STAT_ATK)
              && RealPhysicalMoveInMoveset(bankDef)) {
              DECREASE_VIABILITY(8); // the move still works
              return viability;
            }
          }
          break;

        case "ABILITY_COMPETITIVE":
          if (moveSplit === C.SPLIT_STATUS && CheckTableForMovesEffect(move, statLoweringEffects())) {
            if (!TARGETING_PARTNER()
              && AI_STAT_CAN_RISE(bankDef, STAT_SPATK)
              && SpecialMoveInMoveset(bankDef)) {
              DECREASE_VIABILITY(8);
              return viability;
            }
          }
          break;

        case "ABILITY_COMATOSE":
          if (CheckTableForMovesEffect(move, gSetStatusMoveEffects)) {
            DECREASE_VIABILITY(10);
            return viability;
          }
          break;

        case "ABILITY_SHIELDSDOWN":
          if (GetBankPartyData(bankDef).species === "SPECIES_MINIOR_SHIELD"
            && CheckTableForMovesEffect(move, gSetStatusMoveEffects)) {
            DECREASE_VIABILITY(10);
            return viability;
          }
          break;

        case "ABILITY_WONDERSKIN":
          if (moveSplit === C.SPLIT_STATUS)
            moveAcc = 50;
          break;

        case "ABILITY_LEAFGUARD":
          if (G.battleWeather & C.WEATHER_SUN_ANY
            && !ItemEffectIgnoresSunAndRain(data.defItemEffect)
            && CheckTableForMovesEffect(move, gSetStatusMoveEffects)
            && WEATHER_HAS_EFFECT()) {
            DECREASE_VIABILITY(10);
            return viability;
          }
          break;
      }

      // The partners' abilities.
      if (IS_DOUBLE_BATTLE() && !TARGETING_PARTNER()) {
        switch (data.defPartnerAbility) {
          case "ABILITY_LIGHTNINGROD":
            if (moveType === "Electric"
              && !(moveTarget & C.MOVE_TARGET_USER)
              && !IsMoveRedirectionPrevented(move, data.atkAbility)) {
              DECREASE_VIABILITY(20);
              return viability;
            }
            break;

          case "ABILITY_STORMDRAIN":
            if (moveType === "Water"
              && !(moveTarget & C.MOVE_TARGET_USER)
              && !IsMoveRedirectionPrevented(move, data.atkAbility)) {
              DECREASE_VIABILITY(20);
              return viability;
            }
            break;

          case "ABILITY_MAGICBOUNCE":
            if (moveFlags & C.FLAG_MAGIC_COAT_AFFECTED
              && moveTarget & (C.MOVE_TARGET_SPREAD | C.MOVE_TARGET_OPPONENTS_FIELD)) {
              DECREASE_VIABILITY(20);
              return viability;
            }
            break;

          case "ABILITY_SWEETVEIL":
            if (moveEffect === "EFFECT_SLEEP" || moveEffect === "EFFECT_YAWN") {
              DECREASE_VIABILITY(10);
              return viability;
            }
            break;

          case "ABILITY_FLOWERVEIL":
            if (IsOfType(bankDef, "Grass")
              && (CheckTableForMovesEffect(move, gSetStatusMoveEffects)
                || CheckTableForMovesEffect(move, gStatLoweringMoveEffects) || move === "MOVE_PARTINGSHOT")) {
              DECREASE_VIABILITY(10);
              return viability;
            }
            break;

          case "ABILITY_AROMAVEIL":
            if (specialMoveFlags.gAromaVeilProtectedMoves) {
              DECREASE_VIABILITY(10);
              return viability;
            }
            break;

          case "ABILITY_DAZZLING":
            if (PriorityCalc(bankAtk, C.ACTION_USE_MOVE, move) > 0) {
              DECREASE_VIABILITY(10);
              return viability;
            }
            break;

          case "ABILITY_ARMORTAIL": // Radical Red, like Dazzling (per rr-calc)
            if (RADICAL_RED() && PriorityCalc(bankAtk, C.ACTION_USE_MOVE, move) > 0) {
              DECREASE_VIABILITY(10);
              return viability;
            }
            break;
        }

        // A single-target move the attacker's own partner would pull in.
        if (!(moveTarget & C.MOVE_TARGET_SPREAD) && !TARGETING_PARTNER()) {
          switch (data.atkPartnerAbility) {
            case "ABILITY_LIGHTNINGROD":
              if (moveType === "Electric"
                && !(moveTarget & C.MOVE_TARGET_USER)
                && !IsMoveRedirectionPrevented(move, data.atkAbility)) {
                DECREASE_VIABILITY(10); // hitting the partner isn't that bad
                return viability;
              }
              break;

            case "ABILITY_STORMDRAIN":
              if (moveType === "Water"
                && !(moveTarget & C.MOVE_TARGET_USER)
                && !IsMoveRedirectionPrevented(move, data.atkAbility)) {
                DECREASE_VIABILITY(10);
                return viability;
              }
              break;
          }
        }
      }
    }

    // Prankster status moves don't affect Dark-type foes.
    if (data.atkAbility === "ABILITY_PRANKSTER") {
      if (moveSplit === C.SPLIT_STATUS
        && !(moveTarget & (C.MOVE_TARGET_OPPONENTS_FIELD | C.MOVE_TARGET_USER))
        && IsOfType(bankDef, "Dark")
        && SIDE(bankAtk) !== SIDE(bankDef)) {
        DECREASE_VIABILITY(10);
        return viability;
      }
    }

    switch (G.terrainType) {
      case C.ELECTRIC_TERRAIN:
        if (moveEffect === "EFFECT_SLEEP" || moveEffect === "EFFECT_YAWN") {
          if (CheckGrounding(bankDef) === C.GROUNDED) {
            DECREASE_VIABILITY(10);
            return viability;
          }
        }
        break;

      case C.MISTY_TERRAIN:
        // Radical Red's confusion list here is the damaging confusion moves, not Confuse Ray (per rr-calc).
        if (CheckTableForMovesEffect(move, gSetStatusMoveEffects)
          || CheckTableForMovesEffect(move, RADICAL_RED() ? RR_CONFUSION_MOVE_EFFECTS : gConfusionMoveEffects)) {
          if (CheckGrounding(bankDef) === C.GROUNDED) {
            DECREASE_VIABILITY(10);
            return viability;
          }
        }
        break;

      case C.PSYCHIC_TERRAIN:
        if (PriorityCalc(bankAtk, C.ACTION_USE_MOVE, move) > 0) {
          if (CheckGrounding(bankDef) === C.GROUNDED) {
            DECREASE_VIABILITY(10);
            return viability;
          }
        }
        break;
    }

    // Powder and Ion Deluge (smarter AIs, only against foes).
    if (GOOD_AI() && !TARGETING_PARTNER()) {
      if (moveType === "Fire") {
        if (HasUsedMove(bankDef, "MOVE_POWDER") && G.ai.simulatedRNG[0] < 75) {
          DECREASE_VIABILITY(19);
          return viability;
        }
      } else if (moveType === "Normal") {
        if (HasUsedMove(bankDef, "MOVE_IONDELUGE") && G.ai.simulatedRNG[0] < 75
          && IsElectricAbsorptionAblity(data.defAbility)) {
          DECREASE_VIABILITY(19);
          return viability;
        } else if (G.lastResultingMoves[bankDef] === "MOVE_PLASMAFISTS" && IsElectricAbsorptionAblity(data.defAbility)) {
          // the move the target last used, not a prediction
          DECREASE_VIABILITY(19);
          return viability;
        }
      }
    }

    // Spread status moves into a revealed Wide Guard.
    if (IS_DOUBLE_BATTLE() && moveTarget & C.MOVE_TARGET_SPREAD) {
      if (moveSplit === C.SPLIT_STATUS
        && GOOD_AI()
        && G.ai.simulatedRNG[0] < 75
        && (HasUsedMove(bankDef, "MOVE_WIDEGUARD")
          || (BATTLER_ALIVE(data.bankDefPartner) && HasUsedMove(data.bankDefPartner, "MOVE_WIDEGUARD")))) {
        DECREASE_VIABILITY(10);
        return viability;
      } else if (G.sideStatuses[SIDE(bankDef)] & C.SIDE_STATUS_WIDE_GUARD) {
        DECREASE_VIABILITY(10);
        return viability;
      }
    }
  }

  // (SKIP_CHECK_TARGET: moves aimed at the user start here.)

  // Throat Chop, Heal Block: can't be selected at all.
  if (CheckSoundMove(move) && CantUseSoundMoves(bankAtk))
    return 0;

  if (CheckHealingMove(move) && IsHealBlocked(bankAtk))
    return 0;

  if (IsRaidBattle()) {
    if (specialMoveFlags.gRaidBattleBannedMoves)
      return 0;

    if (bankAtk === BANK_RAID_BOSS() && specialMoveFlags.gRaidBattleBannedRaidMonMoves)
      return 0;
  }

  if (HasRaidShields(bankDef)
    && bankAtk !== bankDef
    && moveSplit === C.SPLIT_STATUS) {
    DECREASE_VIABILITY(10);
    return viability;
  }

  // Primal weather evaporates / douses the move.
  if (G.battleWeather & C.WEATHER_SUN_PRIMAL && moveType === "Water" && moveSplit !== C.SPLIT_STATUS && WEATHER_HAS_EFFECT()) {
    DECREASE_VIABILITY(20);
    return viability;
  } else if (G.battleWeather & C.WEATHER_RAIN_PRIMAL && moveType === "Fire" && moveSplit !== C.SPLIT_STATUS && WEATHER_HAS_EFFECT()) {
    DECREASE_VIABILITY(20);
    return viability;
  }

  // An AI partner avoids hurting a shiny wild Pokémon the player could catch. Not modelled: tag battles
  // (IsTagBattle() is false here); kept as the C has it.
  if (IsTagBattle()
    && !(G.battleTypeFlags & C.BATTLE_TYPE_TRAINER)
    && !IsRaidBattle()
    && IsMonShiny(GetBankPartyData(bankDef))
    && !IsPlayerInControl(bankAtk)
    && !IsBagDisabled()
    && !CantCatchBecauseFlag()
    && moveSplit !== C.SPLIT_STATUS) {
    DECREASE_VIABILITY(20);
    return viability;
  }

  // ----- The jump targets of the effect switch (each one ends the switch) -----

  const AI_STANDARD_DAMAGE = () => {
    if (moveSplit !== C.SPLIT_STATUS && !TARGETING_PARTNER()) {
      if (AI_SpecialTypeCalc(move, bankAtk, bankDef) & (C.MOVE_RESULT_NO_EFFECT | C.MOVE_RESULT_MISSED))
        DECREASE_VIABILITY(15);
    }
  };

  const AI_SUBSTITUTE_CHECK = () => {
    if (MoveBlockedBySubstitute(move, bankAtk, bankDef))
      DECREASE_VIABILITY(10);
  };

  const AI_CHECK_SLEEP = () => {
    if (!CanBePutToSleep(bankDef, bankAtk, true)
      || MoveBlockedBySubstitute(move, bankAtk, bankDef)
      || PARTNER_MOVE_EFFECT_IS_STATUS_SAME_TARGET()
      || PARTNER_MOVE_EFFECT_IS_SLEEP_BLOCKING_TERRAIN())
      DECREASE_VIABILITY(10);
  };

  const AI_POISON_CHECK = () => {
    if (!CanBePoisoned(bankDef, bankAtk, true)
      || MoveBlockedBySubstitute(move, bankAtk, bankDef)
      || PARTNER_MOVE_EFFECT_IS_STATUS_SAME_TARGET()
      || PARTNER_MOVE_EFFECT_IS_MISTY_TERRAIN())
      DECREASE_VIABILITY(10);
  };

  const AI_BURN_CHECK = () => {
    if (!CanBeBurned(bankDef, bankAtk, true)
      || MoveBlockedBySubstitute(move, bankAtk, bankDef)
      || PARTNER_MOVE_EFFECT_IS_STATUS_SAME_TARGET()
      || PARTNER_MOVE_EFFECT_IS_MISTY_TERRAIN())
      DECREASE_VIABILITY(10);
  };

  const AI_PARALYZE_CHECK = () => {
    if (!CanBeParalyzed(bankDef, bankAtk, true)
      || MoveBlockedBySubstitute(move, bankAtk, bankDef)
      || PARTNER_MOVE_EFFECT_IS_STATUS_SAME_TARGET()
      || PARTNER_MOVE_EFFECT_IS_MISTY_TERRAIN())
      DECREASE_VIABILITY(10);
    else if (move !== "MOVE_GLARE"
      && AI_SpecialTypeCalc(move, bankAtk, bankDef) & C.MOVE_RESULT_NO_EFFECT)
      DECREASE_VIABILITY(10);
  };

  const AI_CONFUSE = () => {
    if (!CanBeConfused(bankDef, bankAtk, true)
      || MoveBlockedBySubstitute(move, bankAtk, bankDef)
      || PARTNER_MOVE_EFFECT_IS_STATUS_SAME_TARGET()
      || PARTNER_MOVE_EFFECT_IS_MISTY_TERRAIN()
      || PARTNER_MOVE_IS_CONFUSION_MAX_MOVE())
      DECREASE_VIABILITY(10);
  };

  const AI_LOWER_EVASION = () => {
    if (!CanStatBeLoweredNeg(STAT_EVASION, bankDef, bankAtk, data.defAbility))
      DECREASE_VIABILITY(10);
    else
      AI_SUBSTITUTE_CHECK();
  };

  const AI_HAZE_CHECK = () => {
    decreased = false;
    if (G.ai.aiFlags >>> 0 <= C.AI_SCRIPT_SEMI_SMART) { // the smartest AI doesn't mind losing its own boosts
      // Don't reset its own (or the partner's) raised stats.
      for (let i = STAT_ATK; i < C.BATTLE_STATS_NO; ++i) {
        if (STAT_STAGE(bankAtk, i) > 6 || (IS_DOUBLE_BATTLE() && STAT_STAGE(bankAtkPartner, i) > 6)) {
          DECREASE_VIABILITY(10);
          decreased = true;
          break;
        }
      }

      if (decreased)
        return;
    }

    // Don't reset the foe's useful drops.
    if (GOOD_AI()) {
      const goodToGetRidOf = CountUsefulBoosts(bankDef) + CountUsefulDebuffs(bankAtk);
      const badToGetRidOf = CountUsefulDebuffs(bankDef) + CountUsefulBoosts(bankAtk);

      if (goodToGetRidOf < badToGetRidOf) {
        DECREASE_VIABILITY(10);
        return;
      }
    }

    if (PARTNER_MOVE_EFFECT_IS_SAME_NO_TARGET())
      DECREASE_VIABILITY(10);
  };

  const DEFAULT_RECOVERY = () => {
    // Radical Red has no "heal at full HP to stall a foe taking chip damage" rule (per rr-calc).
    if (!RADICAL_RED() && G.ai.aiFlags & C.AI_SCRIPT_CHECK_GOOD_MOVE) {
      // Stalling out a foe that takes passive damage is fine even at full HP.
      if (IS_SINGLE_BATTLE() && IsTakingSecondaryDamage(bankDef, true)) {
        if (GetHealthPercentage(bankAtk) === 100)
          DECREASE_VIABILITY(1);
        return;
      }
    }

    if (GetHealthPercentage(bankAtk) === 100)
      DECREASE_VIABILITY(10);
    else if (GetHealthPercentage(bankAtk) >= 90)
      DECREASE_VIABILITY(9);
  };

  const AI_RECOVERY = () => {
    switch (move) {
      case "MOVE_PURIFY":
        if (!(data.defStatus1 & C.STATUS_ANY)
          || MoveBlockedBySubstitute(move, bankAtk, bankDef)) {
          DECREASE_VIABILITY(10);
          break;
        } else if (bankDef === bankAtkPartner)
          break; // healing the ally is judged in ai_partner.c
        else if (GetHealthPercentage(bankAtk) === 100)
          DECREASE_VIABILITY(10);
        else if (GetHealthPercentage(bankAtk) >= 90)
          DECREASE_VIABILITY(8);
        break;

      case "MOVE_JUNGLEHEALING":
        if (!ShouldJungleHealingFail(bankAtk))
          break;
        DEFAULT_RECOVERY(); // even when full HP makes it fail, it may be used pre-emptively
        break;

      case "MOVE_LUNARBLESSING":
        if (!ShouldLunarBlessingFail(bankAtk))
          break;
        DEFAULT_RECOVERY();
        break;

      default:
        DEFAULT_RECOVERY();
    }
  };

  const AI_SPDEF_UP = () => {
    if (data.atkAbility === "ABILITY_CONTRARY" || !AI_STAT_CAN_RISE(bankAtk, STAT_SPDEF))
      DECREASE_VIABILITY(10);
  };

  const ACC_CHECK_2 = () => {
    // Every move already hits 100% of the time: usable, but better not (helps the AI decide to switch).
    if (GOOD_AI() && !MoveInMovesetWithAccuracyLessThan(bankAtk, bankDef, 100, false))
      DECREASE_VIABILITY(1);
  };

  const AI_COSMIC_POWER = () => {
    if (!AI_STAT_CAN_RISE(bankAtk, STAT_DEF) && !AI_STAT_CAN_RISE(bankAtk, STAT_SPDEF))
      DECREASE_VIABILITY(10);
  };

  const TWO_TURN_ATTACK_CHECK = () => {
    if (data.atkItemEffect === "HOLD_EFFECT_POWER_HERB") {
      AI_STANDARD_DAMAGE();
      return;
    }

    if (RADICAL_RED()) // Radical Red: always -4 for the charge turn (-10 if it faints first), at any AI level (per rr-calc)
      DECREASE_VIABILITY(WillFaintFromSecondaryDamage(bankAtk) ? 10 : 4);
    else if (WillFaintFromSecondaryDamage(bankAtk))
      DECREASE_VIABILITY(10); // faints while charging

    if (GOOD_AI() || RADICAL_RED()) {
      if (!(data.defStatus1 & (C.STATUS1_PARALYSIS | FREEZE_IMMOBILISES())) // the foe will surely get to act
        && (data.defStatus2 & C.STATUS2_CONFUSION) < 3
        && !(data.defStatus2 & C.STATUS2_INFATUATION)
        && !TARGET_ASLEEP()) {
        if (HasProtectionMoveInMoveset(bankDef, C.CHECK_REGULAR_PROTECTION)
          && !WillFaintFromSecondaryDamage(bankDef))
          DECREASE_VIABILITY(8); // it could Protect against the release
        else {
          if (data.atkSpeed > data.defSpeed) { // charge, foe attacks, release
            if (CanKnockOut(bankDef, bankAtk)
              && predictedMove !== "MOVE_NONE")
              DECREASE_VIABILITY(4);
          } else { // foe attacks, charge, foe attacks, release
            if (Can2HKO(bankDef, bankAtk)
              && predictedMove !== "MOVE_NONE")
              DECREASE_VIABILITY(8);
          }
        }
      }
    }

    AI_STANDARD_DAMAGE();
  };

  // ----- The effect switch -----

  // Radical Red: Synchronoise has its own effect; it only hits a target sharing a type with the user (or holding a
  // Ring Target), else -10 (per rr-calc).
  if (RADICAL_RED() && move === "MOVE_SYNCHRONOISE") {
    const t = G.battleMons[bankAtk];
    if (data.defItemEffect === "HOLD_EFFECT_RING_TARGET"
      || [t.type1, t.type2, t.type3].some((type) => !IS_BLANK_TYPE(type) && IsOfType(bankDef, type)))
      AI_STANDARD_DAMAGE();
    else
      DECREASE_VIABILITY(10);
    return viability;
  }

  switch (moveEffect) {
    case "EFFECT_HIT":
      AI_STANDARD_DAMAGE();
      break;

    case "EFFECT_SLEEP":
      if (AI_SpecialTypeCalc(move, bankAtk, bankDef) & C.MOVE_RESULT_NO_EFFECT) {
        DECREASE_VIABILITY(10);
        break;
      }

      if (move === "MOVE_DARKVOID" && data.atkSpecies !== "SPECIES_DARKRAI") {
        DECREASE_VIABILITY(10);
        break;
      }

      AI_CHECK_SLEEP();
      break;

    case "EFFECT_ABSORB":
      if (data.defAbility === "ABILITY_LIQUIDOOZE" && !MoveKnocksOutXHits(move, bankAtk, bankDef, 1))
        DECREASE_VIABILITY(6);

      if (move === "MOVE_STRENGTHSAP") {
        if (data.defAbility === "ABILITY_CONTRARY")
          DECREASE_VIABILITY(10);
        else if (!AI_STAT_CAN_FALL(bankDef, STAT_ATK))
          DECREASE_VIABILITY(10);
        break;
      }

      AI_STANDARD_DAMAGE();
      break;

    case "EFFECT_EXPLOSION":
      if (NO_MOLD_BREAKERS(data.atkAbility, move) && ABILITY_ON_FIELD("ABILITY_DAMP")) {
        DECREASE_VIABILITY(10);
      } else if (RADICAL_RED()
        && (HasProtectionMoveInMoveset(bankDef, C.CHECK_REGULAR_PROTECTION)
          || MoveEffectInMoveset("EFFECT_SEMI_INVULNERABLE", bankDef))) {
        DECREASE_VIABILITY(10); // Radical Red: not into a foe that can Protect or hide (per rr-calc)
      } else if (data.defStatus3 & C.STATUS3_SEMI_INVULNERABLE && MoveWouldHitFirst(move, bankAtk, bankDef)) {
        DECREASE_VIABILITY(10); // the target would still be out of reach
      } else if (ViableMonCountFromBank(bankDef) === 1
        && MoveKnocksOutXHits(move, bankAtk, bankDef, 1)) {
        // fine: it wins the battle
      } else if (IS_DOUBLE_BATTLE()) {
        if (!MoveKnocksOutXHits(move, bankAtk, bankDef, 1)
          || !MoveKnocksOutXHits(move, bankAtk, data.bankDefPartner, 1)
          || ViableMonCountFromBank(bankDef) >= 3)
          DECREASE_VIABILITY(4);
      } else {
        if (MoveKnocksOutXHits(move, bankAtk, bankDef, 1)) {
          if (ViableMonCountFromBank(bankDef) >= 2
            && CanKnockOutWithoutMove(move, bankAtk, bankDef, false))
            DECREASE_VIABILITY(4); // another move can take the KO
        } else
          DECREASE_VIABILITY(4);
      }

      if (!RADICAL_RED()) // Radical Red: no type check after (per rr-calc)
        AI_STANDARD_DAMAGE();
      break;

    case "EFFECT_DREAM_EATER":
      if (data.defAbility !== "ABILITY_COMATOSE" && !(data.defStatus1 & C.STATUS1_SLEEP))
        DECREASE_VIABILITY(10);
      else
        AI_STANDARD_DAMAGE();
      break;

    case "EFFECT_MIRROR_MOVE":
      switch (move) {
        case "MOVE_COPYCAT":
          // Going first (or no prediction): copies the last move used in the battle; else the predicted move.
          if (MoveWouldHitFirst(move, bankAtk, bankDef) || predictedMove === "MOVE_NONE") {
            const last = G.newBS.LastUsedMove;
            if (last === "MOVE_NONE"
              || last === MOVE_FFFF
              || gSpecialMoveFlags(last).gCopycatBannedMoves
              || FindMovePositionInMoveset(last, bankAtk) < 4) // has it: better to use it directly
              DECREASE_VIABILITY(10);
            else
              return AIScript_Negatives(bankAtk, bankDef, last, originalViability, data);
          } else {
            if (gSpecialMoveFlags(predictedMove).gCopycatBannedMoves
              || FindMovePositionInMoveset(predictedMove, bankAtk) < 4)
              DECREASE_VIABILITY(10);
            else
              return AIScript_Negatives(bankAtk, bankDef, predictedMove, originalViability, data);
          }
          break;

        default: { // Mirror Move
          const taken = G.battleStruct.lastTakenMoveFrom[bankAtk][bankDef];
          if (taken !== "MOVE_NONE")
            return AIScript_Negatives(bankAtk, bankDef, taken, originalViability, data);
          DECREASE_VIABILITY(10);
        }
      }
      break;

    case "EFFECT_SPLASH":
      if (!IsTypeZCrystal(data.atkItem, gBattleMoves(move).type) || G.newBS.zMoveData.used[bankAtk])
        DECREASE_VIABILITY(10);
      break;

    case "EFFECT_TELEPORT":
      if (G.battleTypeFlags & C.BATTLE_TYPE_TRAINER) {
        if (!HasMonToSwitchTo(bankAtk))
          DECREASE_VIABILITY(10);
      } else { // wild battle
        if (SIDE(bankAtk) === C.B_SIDE_PLAYER) {
          if (!HasMonToSwitchTo(bankAtk))
            DECREASE_VIABILITY(10);
        } else {
          if (IS_DOUBLE_BATTLE() || IsTrapped(bankAtk, false))
            DECREASE_VIABILITY(10);
        }
      }
      break;

    case "EFFECT_ATTACK_UP":
    case "EFFECT_ATTACK_UP_2":
      if (GOOD_AI_MOVE_LOCKED())
        DECREASE_VIABILITY(10); // don't set up when it could be choice-locked (e.g. after a Trick)
      else {
        // Howl on the partner is judged in ai_partner.c; otherwise Howl falls through to the generic check.
        if (move === "MOVE_HOWL" && TARGETING_PARTNER()) {
          // nothing
        } else if (data.atkAbility === "ABILITY_CONTRARY"
          || !AI_STAT_CAN_RISE(bankAtk, STAT_ATK)
          || !RealPhysicalMoveInMoveset(bankAtk))
          DECREASE_VIABILITY(10);
      }
      break;

    case "EFFECT_DEFENSE_UP":
    case "EFFECT_DEFENSE_UP_2":
    case "EFFECT_DEFENSE_CURL": {
      const AI_DEFENSE_UP = () => {
        if (data.atkAbility === "ABILITY_CONTRARY" || !AI_STAT_CAN_RISE(bankAtk, STAT_DEF))
          DECREASE_VIABILITY(10);
      };
      if (GOOD_AI_MOVE_LOCKED())
        DECREASE_VIABILITY(10);
      else {
        switch (move) {
          case "MOVE_FLOWERSHIELD":
            if (TARGETING_PARTNER())
              break;

            if (!IsOfType(bankAtk, "Grass"))
              DECREASE_VIABILITY(10);
            else
              AI_DEFENSE_UP();
            break;

          case "MOVE_STUFFCHEEKS":
            // Quirk: SavedConsumedItems is indexed by party slot elsewhere, but by battler id here.
            if (G.newBS.SavedConsumedItems[bankAtk] === "ITEM_NONE" || !IsBerry(G.newBS.SavedConsumedItems[bankAtk])) {
              DECREASE_VIABILITY(10);
              break;
            }
            AI_DEFENSE_UP(); // (falls through to the default in the C)
            break;

          default:
            AI_DEFENSE_UP();
            break;
        }
      }
      break;
    }

    case "EFFECT_SPEED_UP":
    case "EFFECT_SPEED_UP_2":
      if (data.atkAbility === "ABILITY_CONTRARY" || !AI_STAT_CAN_RISE(bankAtk, STAT_SPEED)
        || GOOD_AI_MOVE_LOCKED()
        || (IsTrickRoomActive() && !IsTrickRoomOnLastTurn()))
        DECREASE_VIABILITY(10);
      break;

    case "EFFECT_SPECIAL_ATTACK_UP":
    case "EFFECT_SPECIAL_ATTACK_UP_2":
      if (RADICAL_RED()) {
        // Radical Red: Growth, Work Up, Rototiller and Gear Up have this effect and raise either attack; no
        // Choice-lock check here (per rr-calc).
        if (data.atkAbility === "ABILITY_CONTRARY")
          DECREASE_VIABILITY(10);
        else if (move === "MOVE_GROWTH" || move === "MOVE_WORKUP" || move === "MOVE_ROTOTILLER" || move === "MOVE_GEARUP") {
          if ((move === "MOVE_ROTOTILLER" || move === "MOVE_GEARUP") && TARGETING_PARTNER())
            break;
          if (move === "MOVE_ROTOTILLER" && (!IsOfType(bankAtk, "Grass") || CheckGrounding(bankAtk) === 0))
            DECREASE_VIABILITY(10);
          else if (move === "MOVE_GEARUP" && !IsPlusMinusAbility(data.atkAbility))
            break; // left alone
          else if (!((AI_STAT_CAN_RISE(bankAtk, STAT_ATK) && RealPhysicalMoveInMoveset(bankAtk))
            || (AI_STAT_CAN_RISE(bankAtk, STAT_SPATK) && SpecialMoveInMoveset(bankAtk))))
            DECREASE_VIABILITY(10);
        } else if (!AI_STAT_CAN_RISE(bankAtk, STAT_SPATK) || !SpecialMoveInMoveset(bankAtk))
          DECREASE_VIABILITY(10);
        break;
      }
      if (data.atkAbility === "ABILITY_CONTRARY" || !AI_STAT_CAN_RISE(bankAtk, STAT_SPATK)
        || GOOD_AI_MOVE_LOCKED()
        || !SpecialMoveInMoveset(bankAtk))
        DECREASE_VIABILITY(10);
      break;

    case "EFFECT_SPECIAL_DEFENSE_UP":
    case "EFFECT_SPECIAL_DEFENSE_UP_2":
      if (GOOD_AI_MOVE_LOCKED())
        DECREASE_VIABILITY(10);
      else {
        switch (move) {
          case "MOVE_AROMATICMIST":
            if (IS_SINGLE_BATTLE() || !TARGETING_PARTNER())
              DECREASE_VIABILITY(10);
            break;

          default:
            AI_SPDEF_UP();
            break;
        }
      }
      break;

    case "EFFECT_ACCURACY_UP":
    case "EFFECT_ACCURACY_UP_2":
      if (data.atkAbility === "ABILITY_CONTRARY" || GOOD_AI_MOVE_LOCKED() || !AI_STAT_CAN_RISE(bankAtk, STAT_ACC)) {
        DECREASE_VIABILITY(10);
        break;
      }

      ACC_CHECK_2();
      break;

    case "EFFECT_EVASION_UP":
    case "EFFECT_EVASION_UP_2":
    case "EFFECT_MINIMIZE":
      if (GOOD_AI_MOVE_LOCKED())
        DECREASE_VIABILITY(10);
      else {
        switch (move) {
          case "MOVE_ACUPRESSURE":
            if (data.defAbility === "ABILITY_CONTRARY" || StatsMaxed(bankDef))
              DECREASE_VIABILITY(10);
            break;

          default:
            if (data.atkAbility === "ABILITY_CONTRARY" || !AI_STAT_CAN_RISE(bankAtk, STAT_EVASION))
              DECREASE_VIABILITY(10);
        }
      }
      break;

    case "EFFECT_ATK_SPATK_UP": {
      const AI_ATK_SPATK_UP = () => {
        if (data.atkAbility === "ABILITY_CONTRARY"
          || ((!AI_STAT_CAN_RISE(bankAtk, STAT_ATK) || !RealPhysicalMoveInMoveset(bankAtk))
            && (!AI_STAT_CAN_RISE(bankAtk, STAT_SPATK) || !SpecialMoveInMoveset(bankAtk))))
          DECREASE_VIABILITY(10);
      };
      if (GOOD_AI_MOVE_LOCKED())
        DECREASE_VIABILITY(10);
      else {
        switch (move) {
          case "MOVE_ROTOTILLER":
            if (TARGETING_PARTNER())
              break;

            if (!IsOfType(bankAtk, "Grass") || CheckGrounding(bankAtk) === 0)
              DECREASE_VIABILITY(10);
            else
              AI_ATK_SPATK_UP();
            break;

          case "MOVE_GEARUP":
            if (!IsPlusMinusAbility(data.atkAbility) && !TARGETING_PARTNER()) { // wouldn't affect the user
              DECREASE_VIABILITY(10);
              break;
            }
            AI_ATK_SPATK_UP(); // (falls through to the default in the C)
            break;

          default:
            AI_ATK_SPATK_UP();
            break;
        }
      }
      break;
    }

    case "EFFECT_ATK_ACC_UP": // Hone Claws
      if (data.atkAbility === "ABILITY_CONTRARY" || GOOD_AI_MOVE_LOCKED())
        DECREASE_VIABILITY(10);
      else if (!AI_STAT_CAN_RISE(bankAtk, STAT_ATK) || !RealPhysicalMoveInMoveset(bankAtk)) {
        if (!AI_STAT_CAN_RISE(bankAtk, STAT_ACC))
          DECREASE_VIABILITY(10);
        else
          ACC_CHECK_2(); // is raising accuracy worth it?
      }
      break;

    case "EFFECT_DEF_SPD_UP": // Shelter
      if (data.atkAbility === "ABILITY_CONTRARY" || GOOD_AI_MOVE_LOCKED())
        DECREASE_VIABILITY(10);
      else if (!AI_STAT_CAN_RISE(bankAtk, STAT_DEF) && !AI_STAT_CAN_RISE(bankAtk, STAT_SPEED))
        DECREASE_VIABILITY(10);
      break;

    case "EFFECT_COSMIC_POWER":
      if (data.atkAbility === "ABILITY_CONTRARY" || GOOD_AI_MOVE_LOCKED())
        DECREASE_VIABILITY(10);
      else {
        if (move === "MOVE_MAGNETICFLUX") {
          if (TARGETING_PARTNER())
            break;

          if (!IsPlusMinusAbility(data.atkAbility)) {
            DECREASE_VIABILITY(10);
            break;
          }
        }

        AI_COSMIC_POWER();
      }
      break;

    case "EFFECT_BULK_UP":
      // Radical Red: the lock check is the Choice item / Gorilla Tactics alone, not Encore (per rr-calc).
      if (data.atkAbility === "ABILITY_CONTRARY"
        || (RADICAL_RED() ? GOOD_AI() && IsChoiceItemEffectOrAbility(data.atkItemEffect, data.atkAbility)
          : GOOD_AI_MOVE_LOCKED()))
        DECREASE_VIABILITY(10);
      else {
        switch (move) {
          case "MOVE_COIL":
            if (!AI_STAT_CAN_RISE(bankAtk, STAT_ACC)
              && (!AI_STAT_CAN_RISE(bankAtk, STAT_ATK) || !RealPhysicalMoveInMoveset(bankAtk))
              && !AI_STAT_CAN_RISE(bankAtk, STAT_DEF))
              DECREASE_VIABILITY(10);
            break;

          default:
            if ((!AI_STAT_CAN_RISE(bankAtk, STAT_ATK) || !RealPhysicalMoveInMoveset(bankAtk))
              && !AI_STAT_CAN_RISE(bankAtk, STAT_DEF))
              DECREASE_VIABILITY(10);
        }
      }
      break;

    case "EFFECT_CALM_MIND":
      if (data.atkAbility === "ABILITY_CONTRARY" || GOOD_AI_MOVE_LOCKED())
        DECREASE_VIABILITY(10);
      else {
        switch (move) {
          case "MOVE_QUIVERDANCE":
          case "MOVE_GEOMANCY":
            if (!AI_STAT_CAN_RISE(bankAtk, STAT_SPEED)
              && (!AI_STAT_CAN_RISE(bankAtk, STAT_SPATK) || !SpecialMoveInMoveset(bankAtk))
              && !AI_STAT_CAN_RISE(bankAtk, STAT_SPDEF))
              DECREASE_VIABILITY(10);
            else if (IsTrickRoomActive() && !IsTrickRoomOnLastTurn())
              DECREASE_VIABILITY(10);
            break;

          default:
            if ((!AI_STAT_CAN_RISE(bankAtk, STAT_SPATK) || !SpecialMoveInMoveset(bankAtk))
              && !AI_STAT_CAN_RISE(bankAtk, STAT_SPDEF)) {
              if (move === "MOVE_TAKEHEART" && data.atkStatus1 !== 0)
                break; // it still cures the status

              DECREASE_VIABILITY(10);
            }
        }
      }
      break;

    case "EFFECT_DRAGON_DANCE":
      if (data.atkAbility === "ABILITY_CONTRARY" || GOOD_AI_MOVE_LOCKED())
        DECREASE_VIABILITY(10);
      else {
        switch (move) {
          case "MOVE_SHELLSMASH":
            // Never true here (Contrary was handled above); kept as the C has it.
            if (data.atkAbility === "ABILITY_CONTRARY") {
              AI_COSMIC_POWER();
              break;
            }

            if ((!AI_STAT_CAN_RISE(bankAtk, STAT_SPATK) || !SpecialMoveInMoveset(bankAtk))
              && (!AI_STAT_CAN_RISE(bankAtk, STAT_ATK) || !RealPhysicalMoveInMoveset(bankAtk))
              && (!AI_STAT_CAN_RISE(bankAtk, STAT_SPEED)))
              DECREASE_VIABILITY(10);
            else if (IsTrickRoomActive() && !IsTrickRoomOnLastTurn())
              DECREASE_VIABILITY(10);
            break;

          default: // Dragon Dance, Shift Gear
            if (data.atkAbility === "ABILITY_CONTRARY"
              || (IsTrickRoomActive() && !IsTrickRoomOnLastTurn()))
              DECREASE_VIABILITY(10);
            else {
              if ((!AI_STAT_CAN_RISE(bankAtk, STAT_ATK) || !RealPhysicalMoveInMoveset(bankAtk))
                && (!AI_STAT_CAN_RISE(bankAtk, STAT_SPEED)))
                DECREASE_VIABILITY(10);
            }
        }
      }
      break;

    case "EFFECT_EXTREME_EVOBOOST":
      if (MainStatsMaxed(bankAtk) || GOOD_AI_MOVE_LOCKED()) {
        DECREASE_VIABILITY(10);
        break;
      }

      switch (move) {
        case "MOVE_NORETREAT":
          if (G.newBS.trappedByNoRetreat & gBitTable(bankAtk))
            DECREASE_VIABILITY(10);
          break;
        case "MOVE_CLANGOROUSSOUL":
          if (G.battleMons[bankAtk].hp <= udivsi(G.battleMons[bankAtk].maxHP, 3))
            DECREASE_VIABILITY(10);
          break;
      }
      break;

    case "EFFECT_CHARGE":
      if (data.atkStatus3 & C.STATUS3_CHARGED_UP || GOOD_AI_MOVE_LOCKED()) {
        DECREASE_VIABILITY(10);
        break;
      }

      if (!DamagingMoveTypeInMoveset(bankAtk, "Electric"))
        AI_SPDEF_UP();
      break;

    // Stat drops on the target
    case "EFFECT_ATTACK_DOWN":
    case "EFFECT_ATTACK_DOWN_2":
      if (RADICAL_RED()) {
        // Radical Red tests no abilities here: Attack above -6 and a physical attack; Noble Roar, Tearful Look and
        // Play Nice also take a raised-from-the-bottom Sp. Atk with a special move; Venom Drench needs a poisoned
        // foe and takes Speed or Sp. Atk too (per rr-calc).
        let lowerAtk = STAT_STAGE(bankDef, STAT_ATK) > 0 && rrPhysicalAttackInMoveset(bankDef);
        if (move === "MOVE_NOBLEROAR" || move === "MOVE_TEARFULLOOK" || move === "MOVE_PLAYNICE")
          lowerAtk ||= STAT_STAGE(bankDef, STAT_SPATK) > 0 && SpecialMoveInMoveset(bankDef);
        else if (move === "MOVE_VENOMDRENCH") {
          if (!(data.defStatus1 & C.STATUS_PSN_ANY)) {
            DECREASE_VIABILITY(10);
            break;
          }
          lowerAtk ||= STAT_STAGE(bankDef, STAT_SPEED) > 0
            || (STAT_STAGE(bankDef, STAT_SPATK) > 0 && SpecialMoveInMoveset(bankDef));
        }
        if (!lowerAtk)
          DECREASE_VIABILITY(10);
        else
          AI_SUBSTITUTE_CHECK();
        break;
      }
      if (!CanStatBeLoweredNeg(STAT_ATK, bankDef, bankAtk, data.defAbility) || !RealPhysicalMoveInMoveset(bankDef)) {
        DECREASE_VIABILITY(10);
        break;
      }

      AI_SUBSTITUTE_CHECK();
      break;

    case "EFFECT_TICKLE":
      if (!CanStatBeLoweredNeg(STAT_ATK, bankDef, bankAtk, data.defAbility)
        && (!CanStatBeLoweredNeg(STAT_DEF, bankDef, bankAtk, data.defAbility) || !RealPhysicalMoveInMoveset(bankDef)))
        DECREASE_VIABILITY(10);
      else
        AI_SUBSTITUTE_CHECK();
      break;

    case "EFFECT_PLAY_NICE":
      if ((!CanStatBeLoweredNeg(STAT_SPATK, bankDef, bankAtk, data.defAbility) || !SpecialMoveInMoveset(bankDef))
        && (!CanStatBeLoweredNeg(STAT_ATK, bankDef, bankAtk, data.defAbility) || !RealPhysicalMoveInMoveset(bankDef)))
        DECREASE_VIABILITY(10);
      else
        AI_SUBSTITUTE_CHECK();
      break;

    case "EFFECT_VENOM_DRENCH":
      if (!(data.defStatus1 & C.STATUS_PSN_ANY)
        || (!CanStatBeLoweredNeg(STAT_SPEED, bankDef, bankAtk, data.defAbility)
          && (!CanStatBeLoweredNeg(STAT_ATK, bankDef, bankAtk, data.defAbility) || !RealPhysicalMoveInMoveset(bankDef))
          && (!CanStatBeLoweredNeg(STAT_SPATK, bankDef, bankAtk, data.defAbility) || !SpecialMoveInMoveset(bankDef))))
        DECREASE_VIABILITY(10);
      else
        AI_SUBSTITUTE_CHECK();
      break;

    case "EFFECT_DEFENSE_DOWN":
    case "EFFECT_DEFENSE_DOWN_2":
      if (!CanStatBeLoweredNeg(STAT_DEF, bankDef, bankAtk, data.defAbility))
        DECREASE_VIABILITY(10);
      else
        AI_SUBSTITUTE_CHECK();
      break;

    case "EFFECT_SPEED_DOWN":
    case "EFFECT_SPEED_DOWN_2":
      if (!CanStatBeLoweredNeg(STAT_SPEED, bankDef, bankAtk, data.defAbility))
        DECREASE_VIABILITY(10);
      else
        AI_SUBSTITUTE_CHECK();
      break;

    case "EFFECT_SPECIAL_ATTACK_DOWN":
    case "EFFECT_SPECIAL_ATTACK_DOWN_2":
      if (move === "MOVE_CAPTIVATE"
        && (data.atkGender === C.MON_GENDERLESS || data.defGender === C.MON_GENDERLESS || data.atkGender === data.defGender))
        DECREASE_VIABILITY(10);
      else if (!CanStatBeLoweredNeg(STAT_SPATK, bankDef, bankAtk, data.defAbility)
        || !SpecialMoveInMoveset(bankDef))
        DECREASE_VIABILITY(10);
      else
        AI_SUBSTITUTE_CHECK();
      break;

    case "EFFECT_SPECIAL_DEFENSE_DOWN":
    case "EFFECT_SPECIAL_DEFENSE_DOWN_2":
      if (!CanStatBeLoweredNeg(STAT_SPDEF, bankDef, bankAtk, data.defAbility))
        DECREASE_VIABILITY(10);
      else
        AI_SUBSTITUTE_CHECK();
      break;

    case "EFFECT_ACCURACY_DOWN":
    case "EFFECT_ACCURACY_DOWN_2":
      if (!CanStatBeLoweredNeg(STAT_ACC, bankDef, bankAtk, data.defAbility))
        DECREASE_VIABILITY(10);
      else
        AI_SUBSTITUTE_CHECK();
      break;

    case "EFFECT_EVASION_DOWN":
    case "EFFECT_EVASION_DOWN_2":
      AI_LOWER_EVASION();
      break;

    case "EFFECT_HAZE":
      AI_HAZE_CHECK();
      break;

    case "EFFECT_BIDE":
      if (!DamagingMoveInMoveset(bankDef)
        || GetHealthPercentage(bankAtk) < 30
        || data.defStatus1 & (C.STATUS1_SLEEP | FREEZE_IMMOBILISES())) // nothing to take
        DECREASE_VIABILITY(10);
      else
        AI_STANDARD_DAMAGE();
      break;

    case "EFFECT_ROAR":
      if (PARTNER_MOVE_EFFECT_IS_SAME()) {
        DECREASE_VIABILITY(10); // don't blow out the same Pokémon twice
      } else if (WillFaintFromSecondaryDamage(bankDef) // or one that's fainting / taking heavy passive damage
        || GetLeechSeedDamage(bankDef) > 0
        || GetNightmareDamage(bankDef) > 0
        || GetCurseDamage(bankDef) > 0
        || GetTrapDamage(bankDef) > 0
        || GetPoisonDamage(bankDef, true) >= udivsi(G.battleMons[bankDef].maxHP, 4)) {
        DECREASE_VIABILITY(10);
      } else {
        switch (move) {
          case "MOVE_DRAGONTAIL":
          case "MOVE_CIRCLETHROW":
            AI_STANDARD_DAMAGE();
            break;

          default:
            if (!HasMonToSwitchTo(bankDef)
              || data.defAbility === "ABILITY_SUCTIONCUPS"
              || data.defStatus3 & C.STATUS3_ROOTED)
              DECREASE_VIABILITY(10);
        }
      }
      break;

    case "EFFECT_CONVERSION":
      if (move === "MOVE_REFLECTTYPE") {
        let defType1 = G.battleMons[bankDef].type1;
        let defType2 = G.battleMons[bankDef].type2;
        let defType3 = G.battleMons[bankDef].type3;

        if (IS_BLANK_TYPE(defType1) && IS_BLANK_TYPE(defType2) && IS_BLANK_TYPE(defType3)) {
          DECREASE_VIABILITY(10); // the target has no type
        } else if (MoveBlockedBySubstitute(move, bankAtk, bankDef)) {
          DECREASE_VIABILITY(10);
        } else {
          if (IS_BLANK_TYPE(defType1) && IS_BLANK_TYPE(defType2) && !IS_BLANK_TYPE(defType3)) {
            defType1 = "Normal";
            defType2 = "Normal";
          } else {
            if (IS_BLANK_TYPE(defType1))
              defType1 = defType2;
            else if (IS_BLANK_TYPE(defType2))
              defType2 = defType1;

            if (IS_BLANK_TYPE(defType3))
              defType3 = "Blank";
          }

          if (G.battleMons[bankAtk].type1 === defType1
            && G.battleMons[bankAtk].type2 === defType2
            && G.battleMons[bankAtk].type3 === defType3)
            DECREASE_VIABILITY(10); // already the same types
        }
      } else {
        // Conversion: the type of the first move
        if (IsOfType(bankAtk, gBattleMoves(G.battleMons[bankAtk].moves[0]).type))
          DECREASE_VIABILITY(10);
      }
      break;

    case "EFFECT_RESTORE_HP":
    case "EFFECT_MORNING_SUN":
      AI_RECOVERY();
      break;

    case "EFFECT_REST":
      if (!CanRestNeg(bankAtk))
        DECREASE_VIABILITY(10);
      AI_RECOVERY();
      break;

    case "EFFECT_POISON":
    case "EFFECT_TOXIC":
      if (move === "MOVE_TOXICTHREAD"
        && CanStatBeLoweredNeg(STAT_SPEED, bankDef, bankAtk, data.defAbility)
        && data.defAbility !== "ABILITY_CONTRARY")
        break;

      if (AI_SpecialTypeCalc(move, bankAtk, bankDef) & C.MOVE_RESULT_NO_EFFECT) {
        DECREASE_VIABILITY(10);
        break;
      }

      AI_POISON_CHECK();
      break;

    case "EFFECT_LIGHT_SCREEN":
      if (G.sideStatuses[SIDE(bankAtk)] & C.SIDE_STATUS_LIGHTSCREEN)
        DECREASE_VIABILITY(10);
      else if (G.ai.aiFlags >>> 0 > C.AI_SCRIPT_SEMI_SMART
        && !IsBankIncapacitated(bankDef)
        && (HasUsedMoveWithEffect(bankDef, "EFFECT_BRICK_BREAK") || HasUsedMove(bankDef, "MOVE_DEFOG")))
        DECREASE_VIABILITY(9); // the player will likely break it
      break;

    case "EFFECT_0HKO":
      if ((IsDynamaxed(bankDef) && !HasRaidShields(bankDef))
        || AI_SpecialTypeCalc(move, bankAtk, bankDef) & (C.MOVE_RESULT_NO_EFFECT | C.MOVE_RESULT_MISSED)
        || (NO_MOLD_BREAKERS(data.atkAbility, move) && data.defAbility === "ABILITY_STURDY")
        || G.battleMons[bankAtk].level < G.battleMons[bankDef].level
        || (move === "MOVE_SHEERCOLD" && IsOfType(bankDef, "Ice")))
        DECREASE_VIABILITY(10);
      break;

    case "EFFECT_RECOIL_IF_MISS":
      if (data.atkAbility !== "ABILITY_MAGICGUARD" && moveAcc < 75)
        DECREASE_VIABILITY(6);
      AI_STANDARD_DAMAGE();
      break;

    case "EFFECT_MIST":
      if (BankSideHasMist(bankAtk)
        || PARTNER_MOVE_EFFECT_IS_SAME_NO_TARGET())
        DECREASE_VIABILITY(10);
      break;

    case "EFFECT_FOCUS_ENERGY":
      if (data.atkStatus2 & C.STATUS2_FOCUS_ENERGY
        || PARTNER_MOVE_IS_MAX_MOVE_WITH_EFFECT(C.MAX_EFFECT_CRIT_PLUS))
        DECREASE_VIABILITY(10);
      break;

    case "EFFECT_RECOIL": {
      if (data.atkAbility === "ABILITY_MAGICGUARD" || data.atkAbility === "ABILITY_ROCKHEAD") {
        AI_STANDARD_DAMAGE();
        break;
      }

      let recoilDmg = GetFinalAIMoveDamage(move, bankAtk, bankDef, 1, null); // u32

      if (RADICAL_RED()) {
        // Radical Red's recoil lists; a move on none counts its whole damage (per rr-calc).
        if (RR_RECOIL_QUARTER.has(move))
          recoilDmg = MathMax(1, udivsi(recoilDmg, 4));
        else if (RR_RECOIL_THIRD.has(move))
          recoilDmg = MathMax(1, udivsi(recoilDmg, 3));
        else if (RR_RECOIL_HALF.has(move))
          recoilDmg = MathMax(1, udivsi(recoilDmg, 2));
        else if (specialMoveFlags.gHalfMaxHealthRecoilMoves) { // Mind Blown, Steel Beam
          if (MoveBlockedBySubstitute(move, bankAtk, bankDef)) {
            DECREASE_VIABILITY(9);
            AI_STANDARD_DAMAGE();
            break;
          }
          recoilDmg = MathMax(1, udivsi(G.battleMons[bankAtk].maxHP, 2));
        }
      } else if (specialMoveFlags.gPercent25RecoilMoves)
        recoilDmg = MathMax(1, udivsi(recoilDmg, 4));
      else if (specialMoveFlags.gPercent33RecoilMoves)
        recoilDmg = MathMax(1, udivsi(recoilDmg, 3));
      else if (specialMoveFlags.gPercent50RecoilMoves)
        recoilDmg = MathMax(1, udivsi(recoilDmg, 2));
      else if (specialMoveFlags.gHalfMaxHealthRecoilMoves) { // Mind Blown, Steel Beam
        if (MoveBlockedBySubstitute(move, bankAtk, bankDef)) {
          DECREASE_VIABILITY(9); // not to break a Substitute
          AI_STANDARD_DAMAGE();
          break;
        }

        recoilDmg = MathMax(1, udivsi(G.battleMons[bankAtk].maxHP, 2));
      }

      if (recoilDmg >= G.battleMons[bankAtk].hp // the recoil faints the attacker
        && ViableMonCountFromBank(bankDef) > 1) {
        if (!MoveKnocksOutXHits(move, bankAtk, bankDef, 1)
          || CanKnockOutWithoutMove(move, bankAtk, bankDef, true))
          DECREASE_VIABILITY(4);
      }

      AI_STANDARD_DAMAGE();
      break;
    }

    case "EFFECT_CONFUSE":
      AI_CONFUSE();
      break;

    case "EFFECT_TRANSFORM":
      // Illusion is left out on purpose: the AI is meant to be fooled.
      if (data.atkStatus2 & C.STATUS2_TRANSFORMED
        || data.defStatus2 & (C.STATUS2_TRANSFORMED | C.STATUS2_SUBSTITUTE))
        DECREASE_VIABILITY(10);
      break;

    case "EFFECT_REFLECT":
      switch (move) {
        case "MOVE_AURORAVEIL":
          if (G.newBS.AuroraVeilTimers[SIDE(bankAtk)]
            || !(G.battleWeather & C.WEATHER_HAIL_ANY)
            || PARTNER_MOVE_EFFECT_IS_SAME_NO_TARGET()
            || PARTNER_MOVE_IS_MAX_MOVE_WITH_EFFECT(C.MAX_EFFECT_AURORA_VEIL))
            DECREASE_VIABILITY(10);
          break;

        default:
          if (G.sideStatuses[SIDE(bankAtk)] & C.SIDE_STATUS_REFLECT
            || PARTNER_MOVE_EFFECT_IS_SAME_NO_TARGET())
            DECREASE_VIABILITY(10);
          else if (G.ai.aiFlags >>> 0 > C.AI_SCRIPT_SEMI_SMART
            && !IsBankIncapacitated(bankDef)
            && (HasUsedMoveWithEffect(bankDef, "EFFECT_BRICK_BREAK") || HasUsedMove(bankDef, "MOVE_DEFOG")))
            DECREASE_VIABILITY(9);
          break;
      }
      break;

    case "EFFECT_PARALYZE":
      AI_PARALYZE_CHECK();
      break;

    case "EFFECT_SUBSTITUTE":
      if (data.atkStatus2 & C.STATUS2_SUBSTITUTE
        || GetHealthPercentage(bankAtk) <= 25
        || (IsShadowShieldBattle() && !IsAffectedByShadowShieldBattle(bankAtk)))
        DECREASE_VIABILITY(10);
      else if (BypassesScreens(data.defAbility)
        || SoundMoveInMoveset(bankDef))
        DECREASE_VIABILITY(8);
      break;

    case "EFFECT_RECHARGE":
      if (data.atkAbility !== "ABILITY_TRUANT"
        && MoveKnocksOutXHits(move, bankAtk, bankDef, 1)
        && CanKnockOutWithoutMove(move, bankAtk, bankDef, true))
        DECREASE_VIABILITY(9); // not as a finisher if something else does it
      AI_STANDARD_DAMAGE();
      break;

    case "EFFECT_SPITE":
      if (MoveWouldHitFirst(move, bankAtk, bankDef)) {
        if (G.lastUsedMoves[bankDef] === "MOVE_NONE"
          || G.lastUsedMoves[bankDef] === MOVE_FFFF)
          DECREASE_VIABILITY(10);
      } else if (predictedMove === "MOVE_NONE")
        DECREASE_VIABILITY(10);
      else
        AI_SUBSTITUTE_CHECK();
      break;

    case "EFFECT_MIMIC":
      if (MoveWouldHitFirst(move, bankAtk, bankDef)) {
        if (G.lastUsedMoves[bankDef] === "MOVE_NONE"
          || G.lastUsedMoves[bankDef] === MOVE_FFFF
          || gSpecialMoveFlags(G.lastUsedMoves[bankDef]).gMimicBannedMoves
          || IsZMove(G.lastPrintedMoves[bankDef])
          || IsAnyMaxMove(G.lastPrintedMoves[bankDef]))
          DECREASE_VIABILITY(10);
      } else if (predictedMove === "MOVE_NONE")
        DECREASE_VIABILITY(10);
      else
        AI_SUBSTITUTE_CHECK();
      break;

    case "EFFECT_METRONOME":
      break;

    case "EFFECT_LEECH_SEED":
      if (IsOfType(bankDef, "Grass")
        || data.defStatus3 & C.STATUS3_LEECHSEED
        || data.defAbility === "ABILITY_LIQUIDOOZE"
        || PARTNER_MOVE_EFFECT_IS_SAME())
        DECREASE_VIABILITY(10);
      else
        AI_SUBSTITUTE_CHECK();
      break;

    case "EFFECT_DISABLE":
      if (G.disableStructs[bankDef].disableTimer1 === 0
        && data.defItemEffect !== "HOLD_EFFECT_CURE_ATTRACT"
        && !PARTNER_MOVE_EFFECT_IS_SAME()) {
        if (MoveWouldHitFirst(move, bankAtk, bankDef)) {
          if (G.lastUsedMoves[bankDef] === "MOVE_NONE"
            || G.lastUsedMoves[bankDef] === MOVE_FFFF)
            DECREASE_VIABILITY(10);
        } else if (predictedMove === "MOVE_NONE")
          DECREASE_VIABILITY(10);
      } else
        DECREASE_VIABILITY(10);
      break;

    case "EFFECT_COUNTER":
    case "EFFECT_MIRROR_COAT":
      if (SPLIT(predictedMove) === C.SPLIT_STATUS
        || predictedMove === "MOVE_NONE"
        || MoveBlockedBySubstitute(predictedMove, bankDef, bankAtk))
        DECREASE_VIABILITY(10);

      if (RADICAL_RED()) {
        // Radical Red: Metal Burst going first -10; otherwise a further -10 half the time, every turn (instead of
        // CFRU's -8 after a wrong guess) (per rr-calc).
        if (move === "MOVE_METALBURST" && MoveWouldHitFirst(move, bankAtk, bankDef))
          DECREASE_VIABILITY(10);
        else if (G.rng.below(2, 1))
          DECREASE_VIABILITY(10);
        AI_STANDARD_DAMAGE();
        break;
      }

      if (move === "MOVE_METALBURST"
        && MoveWouldHitFirst(move, bankAtk, bankDef)) // no negative priority, so it can go first and fail
        DECREASE_VIABILITY(10);

      // Tried this last turn, but the player used the other split than predicted: half the time, expect that again.
      if (GOOD_AI()
        && move !== "MOVE_METALBURST"
        && G.lastUsedMoves[bankDef] !== "MOVE_NONE" && G.lastUsedMoves[bankDef] !== MOVE_FFFF
        && gBattleMoves(G.lastUsedMoves[bankAtk]).effect === moveEffect
        && CalcMoveSplit(G.lastUsedMoves[bankDef], bankDef, bankAtk)
          !== CalcMoveSplit(G.newBS.ai.previousMovePredictions[bankDef][bankAtk], bankDef, bankAtk)
        && G.ai.simulatedRNG[1] & 1) {
        DECREASE_VIABILITY(8);
      }
      AI_STANDARD_DAMAGE();
      break;

    case "EFFECT_ENCORE":
      if (G.disableStructs[bankDef].encoreTimer === 0
        && data.defItemEffect !== "HOLD_EFFECT_CURE_ATTRACT"
        && !IsDynamaxed(bankDef)
        && !PARTNER_MOVE_EFFECT_IS_SAME()) {
        if (MoveWouldHitFirst(move, bankAtk, bankDef)) {
          if (CanLastMoveNotBeEncored(bankDef))
            DECREASE_VIABILITY(10);
        } else if (predictedMove === "MOVE_NONE")
          DECREASE_VIABILITY(10);
      } else
        DECREASE_VIABILITY(10);
      break;

    case "EFFECT_ENDEAVOR":
      if (G.battleMons[bankAtk].hp > idiv(G.battleMons[bankAtk].hp + G.battleMons[bankDef].hp, 2))
        DECREASE_VIABILITY(10);
      else
        AI_STANDARD_DAMAGE();
      break;

    case "EFFECT_PAIN_SPLIT":
      if (G.battleMons[bankAtk].hp > idiv(G.battleMons[bankAtk].hp + G.battleMons[bankDef].hp, 2))
        DECREASE_VIABILITY(10);
      break;

    case "EFFECT_SNORE":
      if (((data.atkStatus1 & C.STATUS_SLEEP) === 1 || !(data.atkStatus1 & C.STATUS_SLEEP))
        && data.atkAbility !== "ABILITY_COMATOSE")
        DECREASE_VIABILITY(10);
      else
        AI_STANDARD_DAMAGE();
      break;

    case "EFFECT_SLEEP_TALK":
      if (((data.atkStatus1 & C.STATUS_SLEEP) === 1 || !(data.atkStatus1 & C.STATUS_SLEEP))
        && data.atkAbility !== "ABILITY_COMATOSE")
        DECREASE_VIABILITY(10);
      break;

    case "EFFECT_CONVERSION_2":
      // Quirk: the C tests the stored type against 0, which is also TYPE_NORMAL, so a last-used Normal move counts
      // as "none".
      if (G.newBS.LastUsedTypes[bankDef] === "" || G.newBS.LastUsedTypes[bankDef] === "Normal")
        DECREASE_VIABILITY(10);
      break;

    case "EFFECT_LOCK_ON":
      switch (move) {
        case "MOVE_LASERFOCUS":
          if (IsLaserFocused(bankAtk))
            DECREASE_VIABILITY(10);
          else if (data.defAbility === "ABILITY_SHELLARMOR" || data.defAbility === "ABILITY_BATTLEARMOR")
            DECREASE_VIABILITY(8);
          break;

        default: // Lock-On (the status sits on the target)
          if ((data.defStatus3 & C.STATUS3_LOCKON && G.disableStructs[bankDef].bankWithSureHit === bankAtk)
            || data.atkAbility === "ABILITY_NOGUARD"
            || data.defAbility === "ABILITY_NOGUARD"
            || PARTNER_MOVE_EFFECT_IS_SAME())
            DECREASE_VIABILITY(10);
          else
            AI_SUBSTITUTE_CHECK();
      }
      break;

    case "EFFECT_SKETCH":
      if (G.lastUsedMoves[bankDef] === "MOVE_NONE")
        DECREASE_VIABILITY(10);
      else
        AI_SUBSTITUTE_CHECK();
      break;

    case "EFFECT_DESTINY_BOND":
      if (G.newBS.DestinyBondCounters[bankAtk] !== 0
        || data.atkStatus2 & C.STATUS2_DESTINY_BOND)
        DECREASE_VIABILITY(10);
      break;

    case "EFFECT_FALSE_SWIPE":
      if (MoveKnocksOutXHits(move, bankAtk, bankDef, 1)
        && CanKnockOutWithoutMove(move, bankAtk, bankDef, false))
        DECREASE_VIABILITY(10);
      else
        AI_STANDARD_DAMAGE();
      break;

    case "EFFECT_HEAL_BELL":
      if (CheckSoundMove(move)) {
        if (!PartyMemberStatused(bankAtk, true) // Soundproof matters
          || PARTNER_MOVE_EFFECT_IS_SAME_NO_TARGET())
          DECREASE_VIABILITY(10);
      } else if (!PartyMemberStatused(bankAtk, false)
        || PARTNER_MOVE_EFFECT_IS_SAME_NO_TARGET()
        || PARTNER_MOVE_IS_MAX_MOVE_WITH_EFFECT(C.MAX_EFFECT_AROMATHERAPY))
        DECREASE_VIABILITY(10);
      break;

    case "EFFECT_MEAN_LOOK":
      if (moveSplit !== C.SPLIT_STATUS) {
        AI_STANDARD_DAMAGE();
        break;
      }

      if (IsTrapped(bankDef, true)
        || PARTNER_MOVE_EFFECT_IS_SAME()
        || PARTNER_MOVE_IS_MAX_MOVE_WITH_EFFECT(C.MAX_EFFECT_MEAN_LOOK))
        DECREASE_VIABILITY(10);
      break;

    case "EFFECT_NIGHTMARE":
      if (data.defStatus2 & C.STATUS2_NIGHTMARE
        || !(data.defStatus1 & C.STATUS_SLEEP || data.defAbility === "ABILITY_COMATOSE")
        || PARTNER_MOVE_EFFECT_IS_SAME())
        DECREASE_VIABILITY(10);
      break;

    case "EFFECT_CURSE":
      if (IsOfType(bankAtk, "Ghost")) {
        if (data.defStatus2 & C.STATUS2_CURSED
          || PARTNER_MOVE_EFFECT_IS_SAME())
          DECREASE_VIABILITY(10);
        else if (GetHealthPercentage(bankAtk) <= 50)
          DECREASE_VIABILITY(6);
      } else { // stat Curse
        if (data.atkAbility === "ABILITY_CONTRARY") {
          if (!AI_STAT_CAN_FALL(bankAtk, STAT_ATK)
            && !AI_STAT_CAN_FALL(bankAtk, STAT_DEF)
            && !AI_STAT_CAN_RISE(bankAtk, STAT_SPEED))
            DECREASE_VIABILITY(10);
        } else {
          if (!AI_STAT_CAN_RISE(bankAtk, STAT_ATK)
            && !AI_STAT_CAN_RISE(bankAtk, STAT_DEF)
            && !AI_STAT_CAN_FALL(bankAtk, STAT_SPEED))
            DECREASE_VIABILITY(10);
        }
      }
      break;

    case "EFFECT_PROTECT":
      decreased = false;
      switch (move) {
        case "MOVE_QUICKGUARD":
        case "MOVE_WIDEGUARD":
        case "MOVE_CRAFTYSHIELD":
          if (!IS_DOUBLE_BATTLE()) {
            DECREASE_VIABILITY(10);
            decreased = true;
          }
          break;

        case "MOVE_MATBLOCK":
          if (!G.disableStructs[bankAtk].isFirstTurn) {
            DECREASE_VIABILITY(10);
            decreased = true;
          }
          break;

        case "MOVE_ENDURE":
          if (G.battleMons[bankAtk].hp === 1 || IsTakingSecondaryDamage(bankAtk, false)) { // would faint right after
            DECREASE_VIABILITY(10);
            decreased = true;
          }
          break;
      }
      if (decreased)
        break;

      if (G.battleMons[bankDef].status2 & C.STATUS2_RECHARGE) {
        DECREASE_VIABILITY(10);
        break;
      }

      if (gBattleMoves(G.lastResultingMoves[bankAtk]).effect === "EFFECT_PROTECT"
        && move !== "MOVE_QUICKGUARD"
        && move !== "MOVE_WIDEGUARD"
        && move !== "MOVE_CRAFTYSHIELD") { // these can be used every turn
        if (WillFaintFromSecondaryDamage(bankAtk) && !IsMoxieAbility(data.defAbility)) {
          DECREASE_VIABILITY(10); // would faint after protecting anyway
        } else if (G.disableStructs[bankAtk].protectUses >= 2) {
          DECREASE_VIABILITY(10);
        } else if (move === "MOVE_KINGSSHIELD" && G.disableStructs[bankAtk].protectUses > 0) {
          DECREASE_VIABILITY(9);
        } else if (G.disableStructs[bankAtk].protectUses === 1 && G.ai.simulatedRNG[1] & 1) { // half the time
          if (IS_SINGLE_BATTLE())
            DECREASE_VIABILITY(6);
          else
            DECREASE_VIABILITY(10);
        }
      }

      // The basic AI gets a minimal idea of Protect in doubles.
      if (G.ai.aiFlags >>> 0 === C.AI_SCRIPT_CHECK_BAD_MOVE
        && IS_DOUBLE_BATTLE()) {
        const shouldProtect = ShouldProtect(bankAtk, bankDef, move);
        if (shouldProtect === C.USE_PROTECT || shouldProtect === C.PROTECT_FROM_FOES)
          viability = IncreaseFoeProtectionViability(viability, 0xff, bankAtk, bankDef);
        else if (shouldProtect === C.PROTECT_FROM_ALLIES)
          viability = IncreaseAllyProtectionViability(viability, 0xff);
      }
      break;

    case "EFFECT_SPIKES":
      if (RADICAL_RED()) {
        // Radical Red's own hazard rule (per rr-calc). Stone Axe and Ceaseless Edge are attacks.
        if (move === "MOVE_STONEAXE" || move === "MOVE_CEASELESSEDGE") {
          AI_STANDARD_DAMAGE();
          break;
        }
        // Nothing counts against hazards with three or fewer of the foe's Pokémon left, or into Magic Bounce.
        if (ViableMonCountFromBank(bankDef) <= 3 || data.defAbility === "ABILITY_MAGICBOUNCE")
          break;
        // A Rapid Spin the foe has used: -9 half the time. TODO(port): rr-calc only describes this one (it has no
        // battle history), so its place in the order is a guess.
        if (HasUsedMoveWithEffect(bankDef, "EFFECT_RAPID_SPIN") && G.rng.below(2, 1)) {
          DECREASE_VIABILITY(9);
          break;
        }
        // A foe that can clear or reflect them: -10 half the time.
        if (((MoveInMoveset("MOVE_RAPIDSPIN", bankDef) && !IsOfType(bankAtk, "Ghost"))
          || MoveInMoveset("MOVE_DEFOG", bankDef) || MoveInMoveset("MOVE_MAGICCOAT", bankDef))
          && G.rng.below(2, 1))
          DECREASE_VIABILITY(10);
        const timers = G.sideTimers[SIDE(bankDef)];
        if (move === "MOVE_STEALTHROCK" && timers.srAmount > 0)
          DECREASE_VIABILITY(20);
        else if ((move === "MOVE_STICKYWEB" && timers.stickyWeb) || (move === "MOVE_SPIKES" && timers.spikesAmount >= 3)
          || (move === "MOVE_TOXICSPIKES" && timers.tspikesAmount >= 2))
          DECREASE_VIABILITY(10);
        else if (GOOD_AI()
          && ((move === "MOVE_SPIKES" && timers.spikesAmount >= 1) || (move === "MOVE_TOXICSPIKES" && timers.tspikesAmount === 1))
          && (MoveInMoveset("MOVE_RAPIDSPIN", bankDef) || MoveInMoveset("MOVE_DEFOG", bankDef)
            || MoveInMoveset("MOVE_MORTALSPIN", bankDef) || MoveInMoveset("MOVE_TIDYUP", bankDef)))
          DECREASE_VIABILITY(10);
        break;
      }
      if (G.ai.aiFlags >>> 0 > C.AI_SCRIPT_SEMI_SMART
        && !IsBankIncapacitated(bankDef)
        && (HasUsedMoveWithEffect(bankDef, "EFFECT_RAPID_SPIN"))) {
        DECREASE_VIABILITY(9); // the player will likely clear it
        break;
      } else if (IS_DOUBLE_BATTLE()) {
        if (ViableMonCountFromBank(bankDef) <= 2) {
          DECREASE_VIABILITY(10);
          break;
        }
      } else {
        if (ViableMonCountFromBank(bankDef) <= 1) {
          DECREASE_VIABILITY(10);
          break;
        }
      }

      switch (move) {
        case "MOVE_STEALTHROCK":
          if (G.sideTimers[SIDE(bankDef)].srAmount > 0
            || PARTNER_MOVE_IS_SAME_NO_TARGET()
            || PARTNER_MOVE_IS_MAX_MOVE_WITH_EFFECT(C.MAX_EFFECT_STEALTH_ROCK))
            DECREASE_VIABILITY(10);
          break;

        case "MOVE_TOXICSPIKES":
          if (G.sideTimers[SIDE(bankDef)].tspikesAmount >= 2)
            DECREASE_VIABILITY(10);
          else if (PARTNER_MOVE_IS_SAME_NO_TARGET() && G.sideTimers[SIDE(bankDef)].tspikesAmount === 1)
            DECREASE_VIABILITY(10);
          else if (G.ai.aiFlags >>> 0 > C.AI_SCRIPT_CHECK_BAD_MOVE
            && G.sideTimers[SIDE(bankDef)].tspikesAmount === 1
            && HazardClearingMoveInMovesetThatAffects(bankDef, bankAtk))
            DECREASE_VIABILITY(10); // the foe would just clear both layers
          break;

        case "MOVE_STICKYWEB":
          if (G.sideTimers[SIDE(bankDef)].stickyWeb)
            DECREASE_VIABILITY(10);
          else if (PARTNER_MOVE_IS_SAME_NO_TARGET() && G.sideTimers[SIDE(bankDef)].stickyWeb)
            DECREASE_VIABILITY(10);
          break;

        default: // Spikes
          if (G.sideTimers[SIDE(bankDef)].spikesAmount >= 3)
            DECREASE_VIABILITY(10);
          else if (PARTNER_MOVE_IS_SAME_NO_TARGET() && G.sideTimers[SIDE(bankDef)].spikesAmount === 2)
            DECREASE_VIABILITY(10);
          else if (G.ai.aiFlags >>> 0 > C.AI_SCRIPT_CHECK_BAD_MOVE
            && G.sideTimers[SIDE(bankDef)].spikesAmount >= 1
            && HazardClearingMoveInMovesetThatAffects(bankDef, bankAtk))
            DECREASE_VIABILITY(10);
          break;
      }
      break;

    case "EFFECT_FORESIGHT":
      switch (move) {
        case "MOVE_MIRACLEEYE":
          if (data.defStatus3 & C.STATUS3_MIRACLE_EYED)
            DECREASE_VIABILITY(10);

          if (STAT_STAGE(bankDef, STAT_EVASION) <= 4
            || !(IsOfType(bankDef, "Dark"))
            || PARTNER_MOVE_EFFECT_IS_SAME())
            DECREASE_VIABILITY(9);
          break;

        default: // Foresight
          if (data.defStatus2 & C.STATUS2_FORESIGHT)
            DECREASE_VIABILITY(10);
          else if (STAT_STAGE(bankDef, STAT_EVASION) <= 4
            || !(IsOfType(bankDef, "Ghost"))
            || PARTNER_MOVE_EFFECT_IS_SAME()) {
            DECREASE_VIABILITY(9);
          }
          break;
      }
      break;

    case "EFFECT_PERISH_SONG":
      if (IS_DOUBLE_BATTLE()) {
        if (ViableMonCountFromBank(bankAtk) <= 2
          && data.atkAbility !== "ABILITY_SOUNDPROOF"
          && data.atkPartnerAbility !== "ABILITY_SOUNDPROOF"
          && ViableMonCountFromBank(FOE(bankAtk)) >= 3)
          DECREASE_VIABILITY(10); // would only wipe its own team
        else if ((!BATTLER_ALIVE(FOE(bankAtk)) || ABILITY(FOE(bankAtk)) === "ABILITY_SOUNDPROOF"
            || G.statuses3[FOE(bankAtk)] & C.STATUS3_PERISH_SONG)
          && (!BATTLER_ALIVE(PARTNER(FOE(bankAtk))) || ABILITY(PARTNER(FOE(bankAtk))) === "ABILITY_SOUNDPROOF"
            || G.statuses3[PARTNER(FOE(bankAtk))] & C.STATUS3_PERISH_SONG))
          DECREASE_VIABILITY(10); // both foes already counting down (or immune)
        else if (PARTNER_MOVE_EFFECT_IS_SAME())
          DECREASE_VIABILITY(10);
      } else {
        if (ViableMonCountFromBank(bankAtk) === 1
          && data.atkAbility !== "ABILITY_SOUNDPROOF"
          && ViableMonCountFromBank(bankDef) >= 2)
          DECREASE_VIABILITY(10);

        if (G.statuses3[FOE(bankAtk)] & C.STATUS3_PERISH_SONG || ABILITY(FOE(bankAtk)) === "ABILITY_SOUNDPROOF")
          DECREASE_VIABILITY(10);
      }
      break;

    case "EFFECT_SANDSTORM":
      if (G.battleWeather & (C.WEATHER_SANDSTORM_ANY | C.WEATHER_PRIMAL_ANY | C.WEATHER_CIRCUS)
        || PARTNER_MOVE_EFFECT_IS_WEATHER()
        || IsCurrentWeatherPartnersWeather(data.bankAtkPartner, data.atkPartnerAbility)) // keep the partner's weather
        DECREASE_VIABILITY(10);
      break;

    case "EFFECT_SWAGGER":
      if (bankDef === bankAtkPartner) {
        if (data.defAbility === "ABILITY_CONTRARY")
          DECREASE_VIABILITY(10);
      } else {
        AI_CONFUSE();
        break;
      }
      AI_SUBSTITUTE_CHECK();
      break;

    case "EFFECT_ATTRACT":
      if (!CanBeInfatuated(bankDef, bankAtk)
        || PARTNER_MOVE_EFFECT_IS_SAME()
        || PARTNER_MOVE_IS_MAX_MOVE_WITH_EFFECT(C.MAX_EFFECT_INFATUATE_FOES))
        DECREASE_VIABILITY(10);
      break;

    case "EFFECT_SAFEGUARD":
      if (BankSideHasSafeguard(bankAtk)
        || (IsShadowShieldBattle() && !IsAffectedByShadowShieldBattle(bankAtk))
        || PARTNER_MOVE_EFFECT_IS_SAME_NO_TARGET())
        DECREASE_VIABILITY(10);
      break;

    case "EFFECT_BURN_UP":
      if (!IsOfType(bankAtk, "Fire"))
        DECREASE_VIABILITY(10);
      else
        AI_STANDARD_DAMAGE();
      break;

    case "EFFECT_BATON_PASS":
      if (move === "MOVE_UTURN" || move === "MOVE_VOLTSWITCH" || move === "MOVE_FLIPTURN") {
        AI_STANDARD_DAMAGE();
        break;
      } else if (!HasMonToSwitchTo(bankAtk)) {
        DECREASE_VIABILITY(10);
        break;
      } else if (move === "MOVE_PARTINGSHOT") {
        if (data.defAbility === "ABILITY_CONTRARY") {
          if (!AI_STAT_CAN_RISE(bankDef, STAT_ATK) && !AI_STAT_CAN_RISE(bankDef, STAT_SPATK)) {
            DECREASE_VIABILITY(10);
            break;
          }
        } else {
          // Quirk: penalises Parting Shot when both stats *can* be lowered (the check looks inverted).
          if (CanStatBeLoweredNeg(STAT_ATK, bankDef, bankAtk, data.defAbility)
            && CanStatBeLoweredNeg(STAT_SPATK, bankDef, bankAtk, data.defAbility)) {
            DECREASE_VIABILITY(10);
            break;
          }
        }
      } else { // Baton Pass: worth it only with something to pass
        if (data.atkStatus2 & C.STATUS2_SUBSTITUTE
          || (data.atkStatus3 & (C.STATUS3_ROOTED | C.STATUS3_AQUA_RING | C.STATUS3_LEVITATING | C.STATUS3_POWER_TRICK))
          || AnyStatIsRaised(bankAtk))
          break;

        DECREASE_VIABILITY(6);
        break;
      }
      break;

    case "EFFECT_RAPID_SPIN":
      if (move === "MOVE_DEFOG") {
        if (G.sideStatuses[SIDE(bankDef)] & (C.SIDE_STATUS_REFLECT | C.SIDE_STATUS_LIGHTSCREEN | C.SIDE_STATUS_SAFEGUARD | C.SIDE_STATUS_MIST)
          || G.newBS.AuroraVeilTimers[SIDE(bankDef)] !== 0
          || G.sideStatuses[SIDE(bankAtk)] & C.SIDE_STATUS_SPIKES) {
          if (PARTNER_MOVE_EFFECT_IS_SAME_NO_TARGET()
            || PARTNER_MOVE_IS_MAX_MOVE_WITH_EFFECT(C.MAX_EFFECT_DEFOG)) {
            DECREASE_VIABILITY(10); // one clearer is enough
            break;
          }
        }

        if (G.sideStatuses[SIDE(bankDef)] & C.SIDE_STATUS_SPIKES) {
          DECREASE_VIABILITY(10); // don't blow away the foe's hazards
          break;
        }

        if (IS_DOUBLE_BATTLE()) {
          if (gBattleMoves(partnerMove).effect === "EFFECT_SPIKES" // the partner sets hazards first
            && !MoveWouldHitBeforeOtherMove(move, bankAtk, partnerMove, bankAtkPartner)) {
            DECREASE_VIABILITY(10);
            break;
          }
        }

        AI_LOWER_EVASION();
        break;
      }

      AI_STANDARD_DAMAGE(); // Rapid Spin
      break;

    case "EFFECT_RAIN_DANCE":
      if (G.battleWeather & (C.WEATHER_RAIN_ANY | C.WEATHER_PRIMAL_ANY | C.WEATHER_CIRCUS)
        || BankOnFieldHasEvaporate()
        || PARTNER_MOVE_EFFECT_IS_WEATHER()
        || IsCurrentWeatherPartnersWeather(data.bankAtkPartner, data.atkPartnerAbility))
        DECREASE_VIABILITY(10);
      break;

    case "EFFECT_SUNNY_DAY":
      if (G.battleWeather & (C.WEATHER_SUN_ANY | C.WEATHER_PRIMAL_ANY | C.WEATHER_CIRCUS)
        || PARTNER_MOVE_EFFECT_IS_WEATHER()
        || IsCurrentWeatherPartnersWeather(data.bankAtkPartner, data.atkPartnerAbility))
        DECREASE_VIABILITY(10);
      break;

    case "EFFECT_BELLY_DRUM":
      if (data.atkAbility === "ABILITY_CONTRARY")
        DECREASE_VIABILITY(10);
      else if (GetHealthPercentage(bankAtk) <= 50)
        DECREASE_VIABILITY(10);
      break;

    case "EFFECT_PSYCH_UP":
      if (move === "MOVE_SPECTRALTHIEF")
        AI_STANDARD_DAMAGE();
      else
        AI_HAZE_CHECK();
      break;

    case "EFFECT_FUTURE_SIGHT":
      if (G.wishFutureKnock.futureSightCounter[bankDef] !== 0)
        DECREASE_VIABILITY(10);
      else
        AI_STANDARD_DAMAGE();
      break;

    case "EFFECT_SEMI_INVULNERABLE":
      if (data.atkItemEffect === "HOLD_EFFECT_POWER_HERB") {
        AI_STANDARD_DAMAGE();
        break;
      }

      if (predictedMove !== "MOVE_NONE"
        && MoveWouldHitFirst(move, bankAtk, bankDef)
        && gBattleMoves(predictedMove).effect === "EFFECT_SEMI_INVULNERABLE")
        DECREASE_VIABILITY(10); // the foe would vanish right after

      if (RADICAL_RED()) {
        // Radical Red: not treated as a charging move. Fly or Bounce at 1/16 HP or less while taking sand or hail
        // damage: -10 (per rr-calc).
        if ((move === "MOVE_FLY" || move === "MOVE_BOUNCE")
          && IsTakingSecondaryDamage(bankAtk, false)
          && G.battleWeather & (C.WEATHER_SANDSTORM_ANY | C.WEATHER_HAIL_ANY) && WEATHER_HAS_EFFECT()
          && G.battleMons[bankAtk].hp <= udivsi(G.battleMons[bankAtk].maxHP, 16))
          DECREASE_VIABILITY(10);
        AI_STANDARD_DAMAGE();
        break;
      }

      TWO_TURN_ATTACK_CHECK();
      break;

    case "EFFECT_SOLARBEAM":
      if (G.battleWeather & C.WEATHER_SUN_ANY && !ItemEffectIgnoresSunAndRain(data.atkItemEffect) && WEATHER_HAS_EFFECT()) {
        AI_STANDARD_DAMAGE();
        break;
      }
      TWO_TURN_ATTACK_CHECK(); // (falls through to the two-turn moves in the C)
      break;

    case "EFFECT_RAZOR_WIND":
    case "EFFECT_SKULL_BASH":
    case "EFFECT_SKY_ATTACK":
      TWO_TURN_ATTACK_CHECK();
      break;

    case "EFFECT_FAKE_OUT":
      if (!G.disableStructs[bankAtk].isFirstTurn)
        DECREASE_VIABILITY(10);
      else if (move === "MOVE_FAKEOUT") {
        if (IsChoiceItemEffectOrAbility(data.atkItemEffect, data.atkAbility)
          && (ViableMonCountFromBank(bankDef) >= 2 || !MoveKnocksOutXHits("MOVE_FAKEOUT", bankAtk, bankDef, 1))) {
          if (!HasMonToSwitchTo(bankAtk))
            DECREASE_VIABILITY(10); // would be locked into Fake Out with no way out
        }
      }

      AI_STANDARD_DAMAGE();
      break;

    case "EFFECT_STOCKPILE":
      if (G.disableStructs[bankAtk].stockpileCounter >= 3)
        DECREASE_VIABILITY(10);
      break;

    case "EFFECT_SPIT_UP":
      if (G.disableStructs[bankAtk].stockpileCounter === 0)
        DECREASE_VIABILITY(10);
      else
        AI_STANDARD_DAMAGE();
      break;

    case "EFFECT_SWALLOW":
      if (G.disableStructs[bankAtk].stockpileCounter === 0)
        DECREASE_VIABILITY(10);
      else
        AI_RECOVERY();
      break;

    case "EFFECT_HAIL":
      if (G.battleWeather & (C.WEATHER_HAIL_ANY | C.WEATHER_PRIMAL_ANY | C.WEATHER_CIRCUS)
        || PARTNER_MOVE_EFFECT_IS_WEATHER()
        || IsCurrentWeatherPartnersWeather(data.bankAtkPartner, data.atkPartnerAbility))
        DECREASE_VIABILITY(10);
      break;

    case "EFFECT_TORMENT":
      if (!CanBeTormented(bankDef)
        || PARTNER_MOVE_EFFECT_IS_SAME()
        || PARTNER_MOVE_IS_MAX_MOVE_WITH_EFFECT(C.MAX_EFFECT_TORMENT_FOES)) {
        DECREASE_VIABILITY(10);
        break;
      }
      if (data.defItemEffect === "HOLD_EFFECT_CURE_ATTRACT")
        DECREASE_VIABILITY(6);
      AI_SUBSTITUTE_CHECK();
      break;

    case "EFFECT_FLATTER":
      if (bankDef === bankAtkPartner) {
        if (data.defAbility === "ABILITY_CONTRARY")
          DECREASE_VIABILITY(10);
      } else {
        AI_CONFUSE();
        break;
      }
      AI_SUBSTITUTE_CHECK();
      break;

    case "EFFECT_WILL_O_WISP":
      AI_BURN_CHECK();
      break;

    case "EFFECT_MEMENTO":
      if (!HasMonToSwitchTo(bankAtk)
        || PARTNER_MOVE_EFFECT_IS_SAME()) {
        DECREASE_VIABILITY(10);
        break;
      }

      switch (move) {
        case "MOVE_HEALINGWISH":
        case "MOVE_LUNARDANCE":
          if (TeamFullyHealedMinusBank(bankAtk))
            DECREASE_VIABILITY(10);
          break;

        case "MOVE_FINALGAMBIT":
          // only the party check above, no stat check
          AI_STANDARD_DAMAGE();
          break;

        default: // Memento
          if (MoveBlockedBySubstitute(move, bankAtk, bankDef))
            DECREASE_VIABILITY(10);
          else if (!AI_STAT_CAN_FALL(bankDef, STAT_ATK) && !AI_STAT_CAN_FALL(bankDef, STAT_SPATK))
            DECREASE_VIABILITY(10);
          else
            AI_SUBSTITUTE_CHECK();
      }
      break;

    case "EFFECT_FOCUS_PUNCH":
      switch (move) {
        case "MOVE_SHELLTRAP":
          if (GOOD_AI()
            && !CheckContact(predictedMove, bankDef, bankAtk))
            DECREASE_VIABILITY(10);
          else
            AI_STANDARD_DAMAGE();
          break;

        case "MOVE_BEAKBLAST":
          AI_STANDARD_DAMAGE();
          break;

        default: // Focus Punch: not if it's about to be hit
          if (predictedMove !== "MOVE_NONE"
            && !MoveBlockedBySubstitute(predictedMove, bankDef, bankAtk)
            && SPLIT(predictedMove) !== C.SPLIT_STATUS
            && gBattleMoves(predictedMove).power !== 0)
            DECREASE_VIABILITY(10);
          else
            AI_STANDARD_DAMAGE();
      }
      break;

    case "EFFECT_NATURE_POWER":
      return AIScript_Negatives(bankAtk, bankDef, GetNaturePowerMove(), originalViability, data);

    case "EFFECT_TAUNT":
      if (IsTaunted(bankDef)
        || data.defAbility === "ABILITY_OBLIVIOUS"
        || PARTNER_MOVE_EFFECT_IS_SAME())
        DECREASE_VIABILITY(10);
      break;

    case "EFFECT_FOLLOW_ME":
    case "EFFECT_HELPING_HAND":
      if (!IS_DOUBLE_BATTLE()
        || !BATTLER_ALIVE(bankAtkPartner)
        || PARTNER_MOVE_EFFECT_IS_SAME_NO_TARGET()
        || (partnerMove !== "MOVE_NONE" && SPLIT(partnerMove) === C.SPLIT_STATUS)
        || G.battleStruct.monToSwitchIntoId[bankAtkPartner] !== PARTY_SIZE // the partner is switching out
        || IsMoveRedirectionPrevented("MOVE_NONE", data.defAbility)) // only the ability counts
        DECREASE_VIABILITY(10);
      break;

    case "EFFECT_TRICK":
      switch (move) {
        case "MOVE_BESTOW":
          if (data.atkItem === "ITEM_NONE"
            || !CanTransferItem(data.atkSpecies, data.atkItem))
            DECREASE_VIABILITY(10);
          else
            AI_SUBSTITUTE_CHECK();
          break;

        default: // Trick
          if (!CanSwapItems(bankAtk, bankDef)
            || data.atkItem === data.defItem
            || data.defAbility === "ABILITY_STICKYHOLD")
            DECREASE_VIABILITY(10);
          else
            AI_SUBSTITUTE_CHECK();
      }
      break;

    case "EFFECT_ROLE_PLAY": {
      const atkAbility = GetAbilityLocation(bankAtk).value;
      const defAbility = GetAbilityLocation(bankDef).value;

      if (atkAbility === defAbility
        || defAbility === "ABILITY_NONE"
        || gSpecialAbilityFlags(atkAbility).gRolePlayAttackerBannedAbilities
        || gSpecialAbilityFlags(defAbility).gRolePlayBannedAbilities)
        DECREASE_VIABILITY(10);
      break;
    }

    case "EFFECT_WISH":
      if (G.wishFutureKnock.wishCounter[bankAtk] !== 0)
        DECREASE_VIABILITY(10);
      break;

    case "EFFECT_ASSIST": {
      const { party, firstId: firstMonId, lastId: lastMonId } = LoadPartyRange(bankAtk);
      let i: number;

      for (i = firstMonId; i < lastMonId; ++i) {
        // Quirk: compares gBattlerPartyIndexes[i] with i a party slot, not a battler id (slots 4 and 5 read past
        // the 4-entry array in the game; here they read undefined and so never match).
        if (party[i].species !== "SPECIES_NONE"
          && !GetMonData(party[i], C.MON_DATA_IS_EGG)
          && G.battlerPartyIndexes[i] !== G.battlerPartyIndexes[bankAtk])
          break; // at least one other team member
      }

      if (i === lastMonId)
        DECREASE_VIABILITY(10);
      break;
    }

    case "EFFECT_INGRAIN":
      switch (move) {
        case "MOVE_AQUARING":
          if (data.atkStatus3 & C.STATUS3_AQUA_RING)
            DECREASE_VIABILITY(10);
          break;

        default:
          if (data.atkStatus3 & C.STATUS3_ROOTED)
            DECREASE_VIABILITY(10);
      }
      break;

    case "EFFECT_SUPERPOWER":
      if (move === "MOVE_HYPERSPACEFURY" && data.atkSpecies !== "SPECIES_HOOPA_UNBOUND")
        DECREASE_VIABILITY(10);
      else
        AI_STANDARD_DAMAGE();
      break;

    case "EFFECT_MAGIC_COAT":
      if (!MagicCoatableMovesInMoveset(bankDef))
        DECREASE_VIABILITY(10);
      break;

    case "EFFECT_RECYCLE":
      if (move === "MOVE_BELCH") {
        if (!(G.newBS.canBelch[SIDE(bankAtk)] & gBitTable(G.battlerPartyIndexes[bankAtk])))
          DECREASE_VIABILITY(10);
        else
          AI_STANDARD_DAMAGE();
      } else if (G.newBS.SavedConsumedItems[bankAtk] === "ITEM_NONE" || data.atkItem !== "ITEM_NONE") // Quirk: by battler id (see Stuff Cheeks)
        DECREASE_VIABILITY(10);
      break;

    case "EFFECT_YAWN":
      if (data.defStatus3 & C.STATUS3_YAWN || data.defStatus1 & C.STATUS_SLEEP)
        DECREASE_VIABILITY(10);
      else
        AI_CHECK_SLEEP();
      break;

    case "EFFECT_KNOCK_OFF":
      if (data.defItemEffect === "HOLD_EFFECT_ASSAULT_VEST"
        || (data.defItemEffect === "HOLD_EFFECT_CHOICE_BAND" && data.atkAbility !== "ABILITY_GORILLATACTICS"
          && G.battleStruct.choicedMove[bankDef] !== "MOVE_NONE")) {
        // Freeing the foe makes no difference if nothing it has can touch the AI.
        if (GetStrongestMove(bankDef, bankAtk) === "MOVE_NONE"
          || AI_SpecialTypeCalc(GetStrongestMove(bankDef, bankAtk), bankDef, bankAtk) & (C.MOVE_RESULT_NO_EFFECT | C.MOVE_RESULT_MISSED))
          DECREASE_VIABILITY(9);
      }

      if (move === "MOVE_CORROSIVEGAS") {
        if (data.defAbility === "ABILITY_STICKYHOLD"
          || !CanKnockOffItem(bankDef))
          DECREASE_VIABILITY(10);
        else
          AI_SUBSTITUTE_CHECK();
      } else
        AI_STANDARD_DAMAGE();
      break;

    case "EFFECT_SKILL_SWAP": {
      const atkAbility2 = GetAbilityLocation(bankAtk).value; // the real abilities
      const defAbility2 = GetAbilityLocation(bankDef).value;

      switch (move) {
        case "MOVE_WORRYSEED":
          if (defAbility2 === "ABILITY_INSOMNIA"
            || gSpecialAbilityFlags(defAbility2).gWorrySeedBannedAbilities
            || MoveBlockedBySubstitute(move, bankAtk, bankDef))
            DECREASE_VIABILITY(10);
          else
            AI_SUBSTITUTE_CHECK();
          break;

        case "MOVE_GASTROACID":
          if (IsAbilitySuppressed(bankDef)
            || gSpecialAbilityFlags(defAbility2).gGastroAcidBannedAbilities
            || MoveBlockedBySubstitute(move, bankAtk, bankDef))
            DECREASE_VIABILITY(10);
          else
            AI_SUBSTITUTE_CHECK();
          break;

        case "MOVE_ENTRAINMENT":
          if (atkAbility2 === "ABILITY_NONE"
            || IsDynamaxed(bankDef)
            || gSpecialAbilityFlags(atkAbility2).gEntrainmentBannedAbilitiesAttacker
            || gSpecialAbilityFlags(defAbility2).gEntrainmentBannedAbilitiesTarget
            || MoveBlockedBySubstitute(move, bankAtk, bankDef))
            DECREASE_VIABILITY(10);
          else
            AI_SUBSTITUTE_CHECK();
          break;

        case "MOVE_COREENFORCER":
          AI_STANDARD_DAMAGE();
          break;

        case "MOVE_SIMPLEBEAM":
          if (defAbility2 === "ABILITY_SIMPLE"
            || gSpecialAbilityFlags(defAbility2).gSimpleBeamBannedAbilities
            || MoveBlockedBySubstitute(move, bankAtk, bankDef))
            DECREASE_VIABILITY(10);
          else
            AI_SUBSTITUTE_CHECK();
          break;

        default: // Skill Swap
          if (atkAbility2 === "ABILITY_NONE" || defAbility2 === "ABILITY_NONE"
            || IsDynamaxed(bankAtk)
            || IsDynamaxed(bankDef)
            || gSpecialAbilityFlags(atkAbility2).gSkillSwapBannedAbilities
            || gSpecialAbilityFlags(defAbility2).gSkillSwapBannedAbilities)
            DECREASE_VIABILITY(10);
          else
            AI_SUBSTITUTE_CHECK();
      }
      break;
    }

    case "EFFECT_IMPRISON":
      if (data.atkStatus3 & C.STATUS3_IMPRISONED)
        DECREASE_VIABILITY(10);
      break;

    case "EFFECT_REFRESH":
      // (Freeze is curable here only with FROSTBITE, i.e. in Radical Red.)
      if (!(data.atkStatus1 & (C.STATUS1_PSN_ANY | C.STATUS1_BURN | C.STATUS1_PARALYSIS
        | (RADICAL_RED() ? C.STATUS1_FREEZE : 0)))) {
        DECREASE_VIABILITY(10);
        break;
      } else if (move === "MOVE_PSYCHOSHIFT") {
        if (data.atkStatus1 & C.STATUS1_PSN_ANY)
          AI_POISON_CHECK();
        else if (data.atkStatus1 & C.STATUS1_BURN)
          AI_BURN_CHECK();
        else if (data.atkStatus1 & C.STATUS1_PARALYSIS)
          AI_PARALYZE_CHECK();
        else if (ATTACKER_ASLEEP())
          AI_CHECK_SLEEP();
        else if (RADICAL_RED() && data.atkStatus1 & C.STATUS1_FREEZE) { // FROSTBITE: pass the frostbite on
          if (!CanBeFrozen(bankDef, bankAtk, true)
            || MoveBlockedBySubstitute(move, bankAtk, bankDef)
            || PARTNER_MOVE_EFFECT_IS_STATUS_SAME_TARGET()
            || PARTNER_MOVE_EFFECT_IS_MISTY_TERRAIN())
            DECREASE_VIABILITY(10);
        } else
          DECREASE_VIABILITY(10);
      }
      break;

    case "EFFECT_SNATCH":
      if (!HasSnatchableMove(bankDef)
        || PARTNER_MOVE_EFFECT_IS_SAME_NO_TARGET())
        DECREASE_VIABILITY(10);
      break;

    case "EFFECT_MUD_SPORT":
      if (IsMudSportActive()
        || PARTNER_MOVE_EFFECT_IS_SAME_NO_TARGET())
        DECREASE_VIABILITY(10);
      break;

    case "EFFECT_WATER_SPORT":
      if (IsWaterSportActive()
        || PARTNER_MOVE_EFFECT_IS_SAME_NO_TARGET())
        DECREASE_VIABILITY(10);
      break;

    case "EFFECT_STAT_SWAP_SPLIT":
      if (bankDef === bankAtkPartner)
        break;

      if (GOOD_AI_MOVE_LOCKED())
        DECREASE_VIABILITY(10);
      else {
        switch (move) {
          case "MOVE_POWERTRICK":
            if (G.battleMons[bankAtk].attack >= G.battleMons[bankAtk].defense // already the stronger stat
              || !RealPhysicalMoveInMoveset(bankAtk))
              DECREASE_VIABILITY(10);
            break;

          case "MOVE_POWERSHIFT":
            if (G.newBS.powerShifted[bankAtk]) // keeps the AI from looping
              DECREASE_VIABILITY(10);
            break;

          case "MOVE_POWERSWAP":
            // Quirk: compares the attacker's Attack stage with the target's Sp. Atk stage (not its Attack).
            if (STAT_STAGE(bankAtk, STAT_ATK) >= STAT_STAGE(bankDef, STAT_SPATK)
              && STAT_STAGE(bankAtk, STAT_SPATK) >= STAT_STAGE(bankDef, STAT_SPATK))
              DECREASE_VIABILITY(10);
            else
              AI_SUBSTITUTE_CHECK();
            break;

          case "MOVE_GUARDSWAP":
            // Quirk: compares the attacker's Defense stage with the target's Sp. Def stage (not its Defense).
            if (STAT_STAGE(bankAtk, STAT_DEF) >= STAT_STAGE(bankDef, STAT_SPDEF)
              && STAT_STAGE(bankAtk, STAT_SPDEF) >= STAT_STAGE(bankDef, STAT_SPDEF))
              DECREASE_VIABILITY(10);
            else
              AI_SUBSTITUTE_CHECK();
            break;

          case "MOVE_SPEEDSWAP":
            // (FLAG_WEIGHT_SPEED_BATTLE isn't defined in Unbound's build.)
            if (IsTrickRoomActive() && !IsTrickRoomOnLastTurn()) {
              if (G.battleMons[bankAtk].speed <= G.battleMons[bankDef].speed) {
                DECREASE_VIABILITY(10);
                break;
              }
            } else if (G.battleMons[bankAtk].speed >= G.battleMons[bankDef].speed) {
              DECREASE_VIABILITY(10);
              break;
            }

            AI_SUBSTITUTE_CHECK();
            break;

          case "MOVE_HEARTSWAP":
            if (GOOD_AI()) {
              const goodToGetRidOf = CountUsefulBoosts(bankDef) + CountUsefulDebuffs(bankAtk);
              const badToGetRidOf = CountUsefulDebuffs(bankDef) + CountUsefulBoosts(bankAtk);

              if (goodToGetRidOf < badToGetRidOf)
                DECREASE_VIABILITY(10);
              else
                AI_SUBSTITUTE_CHECK();
            } else
              AI_SUBSTITUTE_CHECK();
            break;

          case "MOVE_POWERSPLIT": {
            // Quirk: the stats are kept in u8s, so anything above 255 wraps.
            const atkAttack = toU8(G.battleMons[bankAtk].attack);
            const defAttack = toU8(G.battleMons[bankDef].attack);
            const atkSpAttack = toU8(G.battleMons[bankAtk].spAttack);
            const defSpAttack = toU8(G.battleMons[bankDef].spAttack);

            if (atkAttack + atkSpAttack >= defAttack + defSpAttack)
              DECREASE_VIABILITY(10);
            else
              AI_SUBSTITUTE_CHECK();
            break;
          }

          case "MOVE_GUARDSPLIT": {
            // Quirk: u8 stats, as for Power Split.
            const atkDefense = toU8(G.battleMons[bankAtk].defense);
            const defDefense = toU8(G.battleMons[bankDef].defense);
            const atkSpDefense = toU8(G.battleMons[bankAtk].spDefense);
            const defSpDefense = toU8(G.battleMons[bankDef].spDefense);

            if (atkDefense + atkSpDefense >= defDefense + defSpDefense)
              DECREASE_VIABILITY(10);
            else
              AI_SUBSTITUTE_CHECK();
            break;
          }
        }
      }
      break;

    case "EFFECT_ME_FIRST":
      if (move === "MOVE_MEFIRST" && predictedMove !== "MOVE_NONE") {
        if (!MoveWouldHitFirst(move, bankAtk, bankDef))
          DECREASE_VIABILITY(10);
        else
          return AIScript_Negatives(bankAtk, bankDef, predictedMove, originalViability, data);
      } else // the target will most likely switch
        DECREASE_VIABILITY(10);
      break;

    case "EFFECT_NATURAL_GIFT":
      if (data.atkAbility === "ABILITY_KLUTZ"
        || IsMagicRoomActive()
        || GetPocketByItemId(data.atkItem) !== C.POCKET_BERRIES)
        DECREASE_VIABILITY(10);
      else
        AI_STANDARD_DAMAGE();
      break;

    case "EFFECT_SET_TERRAIN":
      if (PARTNER_MOVE_EFFECT_IS_TERRAIN()
        || (G.battleTypeFlags & C.BATTLE_TYPE_BATTLE_CIRCUS && G.battleCircusFlags & C.BATTLE_CIRCUS_TERRAIN)) {
        DECREASE_VIABILITY(10);
        break;
      }

      switch (move) {
        case "MOVE_ELECTRICTERRAIN":
          if (G.terrainType === C.ELECTRIC_TERRAIN)
            DECREASE_VIABILITY(10);
          break;
        case "MOVE_GRASSYTERRAIN":
          if (G.terrainType === C.GRASSY_TERRAIN)
            DECREASE_VIABILITY(10);
          break;
        case "MOVE_MISTYTERRAIN":
          if (G.terrainType === C.MISTY_TERRAIN)
            DECREASE_VIABILITY(10);
          break;
        case "MOVE_PSYCHICTERRAIN":
          if (G.terrainType === C.PSYCHIC_TERRAIN)
            DECREASE_VIABILITY(10);
          break;
      }
      break;

    case "EFFECT_PLEDGE":
      if (IS_DOUBLE_BATTLE()
        && G.battleMons[bankAtkPartner].hp > 0) {
        if (partnerMove !== "MOVE_NONE"
          && gBattleMoves(partnerMove).effect === "EFFECT_PLEDGE"
          && move !== partnerMove) { // a combination
          if (G.battleMons[bankAtkPartner].status1 & (C.STATUS1_SLEEP | FREEZE_IMMOBILISES())
            && G.battleMons[bankAtkPartner].status1 !== 1) // not waking up this turn
            DECREASE_VIABILITY(10); // the partner would make the combination fail
        }
      }
      AI_STANDARD_DAMAGE();
      break;

    case "EFFECT_FIELD_EFFECTS":
      switch (move) {
        case "MOVE_TRICKROOM":
          if (PARTNER_MOVE_IS_TAILWIND_TRICKROOM())
            DECREASE_VIABILITY(10);

          if (IsTrickRoomActive()) {
            if (GetPokemonOnSideSpeedAverage(bankAtk) < GetPokemonOnSideSpeedAverage(bankDef))
              DECREASE_VIABILITY(10); // keep it up
          } else {
            if (GetPokemonOnSideSpeedAverage(bankAtk) > GetPokemonOnSideSpeedAverage(bankDef))
              DECREASE_VIABILITY(10); // keep it down
          }
          break;

        case "MOVE_MAGICROOM":
          if (IsMagicRoomActive()
            || PARTNER_MOVE_IS_SAME_NO_TARGET())
            DECREASE_VIABILITY(10);
          break;

        case "MOVE_WONDERROOM":
          if (IsWonderRoomActive()
            || PARTNER_MOVE_IS_SAME_NO_TARGET())
            DECREASE_VIABILITY(10);
          break;

        case "MOVE_GRAVITY":
          if ((IsGravityActive()
            && !IsOfType(bankAtk, "Flying")
            && !IsFloatingWithMagnetism(bankAtk) // it would want to undo Gravity then
            && data.atkItemEffect !== "HOLD_EFFECT_AIR_BALLOON")
            || PARTNER_MOVE_IS_SAME_NO_TARGET()
            || PARTNER_MOVE_IS_MAX_MOVE_WITH_EFFECT(C.MAX_EFFECT_GRAVITY))
            DECREASE_VIABILITY(10);
          else if (!IsGravityActive() && IsFloatingWithMagnetism(bankAtk))
            DECREASE_VIABILITY(10); // kept to undo someone else's Gravity
          break;

        case "MOVE_IONDELUGE":
          if (IsIonDelugeActive()
            || PARTNER_MOVE_IS_SAME_NO_TARGET())
            DECREASE_VIABILITY(10);
          break;

        case "MOVE_PLASMAFISTS":
          AI_STANDARD_DAMAGE();
          break;

        case "MOVE_COURTCHANGE":
          if (PARTNER_MOVE_IS_SAME_NO_TARGET()
            || SIDE(bankDef) === SIDE(bankAtk))
            DECREASE_VIABILITY(10);
          else if (GOOD_AI()
            && (!ShouldCourtChange(bankAtk, bankDef) || ShouldCourtChange(bankDef, bankAtk)))
            DECREASE_VIABILITY(10);
          break;
      }
      break;

    case "EFFECT_FLING": {
      if (!CanFling(data.atkItem, data.atkSpecies, data.atkAbility, bankAtk, G.newBS.EmbargoTimers[bankAtk]))
        DECREASE_VIABILITY(10);

      const effect = toU8(gFlingTable(data.atkItem).effect);

      switch (effect) {
        case C.MOVE_EFFECT_BURN:
          AI_BURN_CHECK();
          break;

        case C.MOVE_EFFECT_PARALYSIS:
          AI_PARALYZE_CHECK();
          break;

        case C.MOVE_EFFECT_POISON:
        case C.MOVE_EFFECT_TOXIC:
          AI_POISON_CHECK();
          break;

        case C.MOVE_EFFECT_FREEZE:
          if (!CanBeFrozen(bankDef, bankAtk, true)
            || MoveBlockedBySubstitute(move, bankAtk, bankDef))
            DECREASE_VIABILITY(10);
          AI_STANDARD_DAMAGE();
          break;

        default:
          AI_STANDARD_DAMAGE();
      }
      break;
    }

    case "EFFECT_ATTACK_BLOCKERS":
      switch (move) {
        case "MOVE_EMBARGO":
          if (data.defAbility === "ABILITY_KLUTZ"
            || IsMagicRoomActive()
            || G.newBS.EmbargoTimers[bankDef] !== 0
            || PARTNER_MOVE_IS_SAME())
            DECREASE_VIABILITY(10);
          else
            AI_SUBSTITUTE_CHECK();
          break;

        case "MOVE_POWDER":
          if (!MoveTypeInMoveset(bankDef, "Fire")
            || PARTNER_MOVE_IS_SAME())
            DECREASE_VIABILITY(10);
          else
            AI_SUBSTITUTE_CHECK();
          break;

        case "MOVE_TELEKINESIS":
          if (data.defStatus3 & (C.STATUS3_TELEKINESIS | C.STATUS3_ROOTED | C.STATUS3_SMACKED_DOWN)
            || IsGravityActive()
            || data.defItemEffect === "HOLD_EFFECT_IRON_BALL"
            || gSpecialSpeciesFlags(data.defSpecies).telekinesisBan
            || PARTNER_MOVE_IS_SAME())
            DECREASE_VIABILITY(10);
          else
            AI_SUBSTITUTE_CHECK();
          break;

        case "MOVE_THROATCHOP":
          AI_STANDARD_DAMAGE();
          break;

        default: // Heal Block
          if (IsHealBlocked(bankDef)
            || PARTNER_MOVE_IS_SAME())
            DECREASE_VIABILITY(10);
          else
            AI_SUBSTITUTE_CHECK();
          break;
      }
      break;

    case "EFFECT_TYPE_CHANGES":
      switch (move) {
        case "MOVE_SOAK":
          if (PARTNER_MOVE_IS_SAME()
            || (G.battleMons[bankDef].type1 === "Water"
              && G.battleMons[bankDef].type2 === "Water"
              && G.battleMons[bankDef].type3 === "Blank"))
            DECREASE_VIABILITY(10);
          else
            AI_SUBSTITUTE_CHECK();
          break;

        case "MOVE_TRICKORTREAT":
          if (G.battleMons[bankDef].type1 === "Ghost"
            || G.battleMons[bankDef].type2 === "Ghost"
            || G.battleMons[bankDef].type3 === "Ghost"
            || PARTNER_MOVE_IS_SAME())
            DECREASE_VIABILITY(10);
          else
            AI_SUBSTITUTE_CHECK();
          break;

        case "MOVE_FORESTSCURSE":
          if (G.battleMons[bankDef].type1 === "Grass"
            || G.battleMons[bankDef].type2 === "Grass"
            || G.battleMons[bankDef].type3 === "Grass"
            || PARTNER_MOVE_IS_SAME())
            DECREASE_VIABILITY(10);
          else
            AI_SUBSTITUTE_CHECK();
          break;
      }
      break;

    case "EFFECT_HEAL_TARGET": {
      const AI_HEAL_TARGET = () => {
        if (BATTLER_MAX_HP(bankDef))
          DECREASE_VIABILITY(10);
        if (G.battleMons[bankDef].hp > udivsi(G.battleMons[bankDef].maxHP, 2))
          DECREASE_VIABILITY(5);
        else
          AI_SUBSTITUTE_CHECK();
      };
      switch (move) {
        case "MOVE_POLLENPUFF":
          if (!TARGETING_PARTNER())
            AI_STANDARD_DAMAGE();
          else
            AI_HEAL_TARGET();
          break;

        default:
          if (!TARGETING_PARTNER()) // don't heal foes
            DECREASE_VIABILITY(10);
          else
            AI_HEAL_TARGET();
      }
      break;
    }

    case "EFFECT_TOPSY_TURVY_ELECTRIFY":
      switch (move) {
        case "MOVE_ELECTRIFY":
          if (!MoveWouldHitFirst(move, bankAtk, bankDef)
            || GetMoveTypeSpecial(bankDef, predictedMove) === "Electric" // already Electric
            || PARTNER_MOVE_IS_SAME())
            DECREASE_VIABILITY(10);
          else
            AI_SUBSTITUTE_CHECK();
          break;

        default: // Topsy-Turvy
          if (!TARGETING_PARTNER()) {
            const targetPositiveStages = CountBanksPositiveStatStages(bankDef);
            const targetNegativeStages = CountBanksNegativeStatStages(bankDef);

            if (targetPositiveStages === 0 // nothing good to flip
              || PARTNER_MOVE_IS_SAME())
              DECREASE_VIABILITY(10);
            else if (targetNegativeStages < targetPositiveStages)
              DECREASE_VIABILITY(5); // would hand the foe more boosts than it loses
            else
              AI_SUBSTITUTE_CHECK();
          }
      }
      break;

    case "EFFECT_FAIRY_LOCK_HAPPY_HOUR":
      switch (move) {
        case "MOVE_FAIRYLOCK":
          if (IsFairyLockActive()
            || PARTNER_MOVE_IS_SAME_NO_TARGET())
            DECREASE_VIABILITY(10);
          break;

        case "MOVE_HAPPYHOUR":
          if ((G.battleTypeFlags & (C.BATTLE_TYPE_LINK | C.BATTLE_TYPE_EREADER_TRAINER | C.BATTLE_TYPE_FRONTIER
            | C.BATTLE_TYPE_TRAINER_TOWER))
            || !(G.battleTypeFlags & C.BATTLE_TYPE_TRAINER) // wild
            || SIDE(bankAtk) !== C.B_SIDE_PLAYER) { // the extra money only helps the player
            if (!IsTypeZCrystal(data.atkItem, gBattleMoves(move).type) || G.newBS.zMoveData.used[bankAtk] || IsMegaZMoveBannedBattle())
              DECREASE_VIABILITY(10);
          } else {
            if (!IsTypeZCrystal(data.atkItem, gBattleMoves(move).type) || G.newBS.zMoveData.used[bankAtk] || IsMegaZMoveBannedBattle()) {
              if (G.newBS.usedHappyHour)
                DECREASE_VIABILITY(10);
            }
          }
          break;

        case "MOVE_CELEBRATE":
        case "MOVE_HOLDHANDS":
          if (!IsTypeZCrystal(data.atkItem, gBattleMoves(move).type)
            || data.atkItemQuality !== typeId(gBattleMoves(move).type) // the base move's type
            || G.newBS.zMoveData.used[bankAtk])
            DECREASE_VIABILITY(10);
          break;
      }
      break;

    case "EFFECT_INSTRUCT_AFTER_YOU_QUASH":
      switch (move) {
        case "MOVE_INSTRUCT": {
          let instructedMove: string;

          if (!MoveWouldHitFirst(move, bankAtk, bankDef))
            instructedMove = predictedMove;
          else
            instructedMove = G.lastPrintedMoves[bankDef];

          if (instructedMove === "MOVE_NONE"
            || IsDynamaxed(bankDef)
            || gSpecialMoveFlags(instructedMove).gInstructBannedMoves
            || gSpecialMoveFlags(instructedMove).gMovesThatCallOtherMoves
            || gBattleMoves(instructedMove).effect === "EFFECT_RECHARGE"
            || (IsZMove(instructedMove))
            || (G.lockedMoves[bankDef] !== "MOVE_NONE" && G.lockedMoves[bankDef] !== MOVE_FFFF)
            || G.battleMons[bankDef].status2 & C.STATUS2_MULTIPLETURNS
            || PARTNER_MOVE_IS_SAME())
            DECREASE_VIABILITY(10);
          else if (IS_DOUBLE_BATTLE()) {
            if (!TARGETING_PARTNER())
              DECREASE_VIABILITY(10);
          } else { // singles
            if (GetBaseMoveTarget(instructedMove, bankDef) & (C.MOVE_TARGET_SELECTED | C.MOVE_TARGET_DEPENDS
              | C.MOVE_TARGET_RANDOM | C.MOVE_TARGET_BOTH | C.MOVE_TARGET_ALL | C.MOVE_TARGET_OPPONENTS_FIELD)
              && !gSpecialMoveFlags(instructedMove).gHalfMaxHealthRecoilMoves)
              DECREASE_VIABILITY(10); // don't make the foe hit you again, unless Mind Blown hurts it
            else if (!gSpecialMoveFlags(instructedMove).gHalfMaxHealthRecoilMoves)
              DECREASE_VIABILITY(5);
          }
          break;
        }

        case "MOVE_QUASH":
          if (!IS_DOUBLE_BATTLE()
            || !MoveWouldHitFirst(move, bankAtk, bankDef)
            || PARTNER_MOVE_IS_SAME())
            DECREASE_VIABILITY(10);
          break;

        default: // After You
          if (!TARGETING_PARTNER()
            || !IS_DOUBLE_BATTLE()
            || !MoveWouldHitFirst(move, bankAtk, bankDef)
            || PARTNER_MOVE_IS_SAME())
            DECREASE_VIABILITY(10);
          break;
      }
      break;

    case "EFFECT_SUCKER_PUNCH":
      if (!RADICAL_RED() // Radical Red: just -9 whenever it would fail (per rr-calc)
        && !PhysicalMoveInMoveset(bankDef) && !SpecialMoveInMoveset(bankDef))
        DECREASE_VIABILITY(10); // can never work
      else if (!IsSuckerPunchOkayToUseThisRound(move, bankAtk, bankDef))
        DECREASE_VIABILITY(9);
      else
        AI_STANDARD_DAMAGE();
      break;

    case "EFFECT_TEAM_EFFECTS":
      switch (move) {
        case "MOVE_TAILWIND":
          if (BankHasTailwind(bankAtk)
            || PARTNER_MOVE_IS_TAILWIND_TRICKROOM()
            || (IsTrickRoomActive() && !IsTrickRoomOnLastTurn()))
            DECREASE_VIABILITY(10);
          break;

        case "MOVE_LUCKYCHANT":
          if (G.newBS.LuckyChantTimers[SIDE(bankAtk)] !== 0
            || PARTNER_MOVE_IS_SAME_NO_TARGET())
            DECREASE_VIABILITY(10);
          break;

        case "MOVE_MAGNETRISE":
          if (IsGravityActive()
            || G.newBS.MagnetRiseTimers[bankAtk] !== 0
            || data.atkItemEffect === "HOLD_EFFECT_IRON_BALL"
            || data.atkStatus3 & (C.STATUS3_ROOTED | C.STATUS3_LEVITATING | C.STATUS3_SMACKED_DOWN)
            || CheckGrounding(bankAtk) === C.IN_AIR)
            DECREASE_VIABILITY(10);
          break;
      }
      break;

    case "EFFECT_CAMOUFLAGE":
      if (IsOfType(bankAtk, GetCamouflageType()))
        DECREASE_VIABILITY(10);
      break;

    case "EFFECT_LAST_RESORT":
      if (!CanUseLastResort(bankAtk))
        DECREASE_VIABILITY(10);
      else
        AI_STANDARD_DAMAGE();
      break;

    case "EFFECT_SKY_DROP":
      if (WillFaintFromWeatherSoon(bankAtk)
        || MoveBlockedBySubstitute(move, bankAtk, bankDef)
        || GetActualSpeciesWeight(data.defSpecies, data.defAbility, data.defItemEffect, bankDef, true) >= 2000) // 200 kg
        DECREASE_VIABILITY(10);
      else if (PARTNER_MOVE_EFFECT_IS_SAME())
        DECREASE_VIABILITY(10); // the target won't be there for the second one
      else
        AI_STANDARD_DAMAGE();
      break;

    case "EFFECT_DAMAGE_SET_TERRAIN":
      if (move === "MOVE_STEELROLLER") {
        if (G.terrainType === 0 || PARTNER_MOVE_IS_SAME_NO_TARGET()) // the second one would fail
          DECREASE_VIABILITY(10);
      } else
        AI_STANDARD_DAMAGE();
      break;

    case "EFFECT_POLTERGEIST":
      if (WillPoltergeistFail(data.defItem, data.defAbility))
        DECREASE_VIABILITY(10);
      else
        AI_STANDARD_DAMAGE();
      break;

    default:
      AI_STANDARD_DAMAGE();
      break;
  }

  if (IS_DOUBLE_BATTLE()
    && partnerMove !== "MOVE_NONE"
    && gBattleMoves(partnerMove).effect === "EFFECT_HELPING_HAND"
    && moveSplit === C.SPLIT_STATUS)
    DECREASE_VIABILITY(10); // the partner wants to help an attack

  if (viability < 0)
    return 0;

  return viability;
}

// ---------- The other scripts in ai_negatives.c ----------
// Not modelled: roaming, Safari and first-battle AIs never run in the calculator's scenarios. Ported for completeness.

function AI_Flee(): void {
  G.ai.aiAction |= C.AI_ACTION_DONE | C.AI_ACTION_FLEE | C.AI_ACTION_DO_NOT_ATTACK;
}

function AI_Watch(): void {
  G.ai.aiAction |= C.AI_ACTION_DONE | C.AI_ACTION_WATCH | C.AI_ACTION_DO_NOT_ATTACK;
}

/** AIScript_Roaming: a roaming Pokémon flees unless trapped. */
export function AIScript_Roaming(bankAtk: number, _bankDef: number, _move: string, originalViability: number,
  _data: AIScript): number {
  const atkAbility = ABILITY(bankAtk);
  const atkItemEffect = ITEM_EFFECT(bankAtk);

  if (atkAbility === "ABILITY_RUNAWAY"
    || atkItemEffect === "HOLD_EFFECT_CAN_ALWAYS_RUN"
    || IsOfType(bankAtk, "Ghost")) {
    G.ai.aiAction |= C.AI_ACTION_DONE | C.AI_ACTION_FLEE | C.AI_ACTION_DO_NOT_ATTACK;
  } else if (IsTrapped(bankAtk, false)) {
    return originalViability;
  }

  AI_Flee();
  return originalViability;
}

/** AIScript_Safari: flee with the Safari escape odds, else watch. */
export function AIScript_Safari(_bankAtk: number, _bankDef: number, _move: string, originalViability: number,
  _data: AIScript): number {
  const safariFleeRate = toU8(G.battleStruct.safariEscapeFactor * 5); // 0-20

  // (u8)(Random() % 100) < rate: one yes/no draw with the exact odds.
  if (G.rng.below(100, safariFleeRate))
    AI_Flee();
  else
    AI_Watch();

  return originalViability;
}

/** AIScript_FirstBattle: lets the player win the scripted first battle. */
export function AIScript_FirstBattle(_bankAtk: number, bankDef: number, move: string, originalViability: number,
  _data: AIScript): number {
  let viability = originalViability;
  if (GetHealthPercentage(bankDef) < 20 && SPLIT(move) !== C.SPLIT_STATUS)
    viability = DecreaseViability(viability, 20); // only status moves, so the player wins

  if (viability < 0)
    return 0;

  return viability;
}
