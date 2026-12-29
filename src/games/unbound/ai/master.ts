// The AI's turn (ai_master.c) and the opponent controller code that drives it (battle_controller_opponent.c).
// Each turn, for each AI battler:
//   1. choose action: AI_TrySwitchOrUseItem works out the turn's predictions (CalculateAIPredictions), then either
//      switches (ShouldSwitch), uses a trainer item (ShouldAIUseItem) or answers "use a move";
//   2. after a switch the game asks which Pokémon comes in (OpponentHandleChoosePokemon);
//   3. for a move, OpponentHandleChooseMove runs BattleAI_SetupAIData + BattleAI_ChooseMoveOrAction: the score
//      scripts (negatives, semi-smart, positives) rate each move, one per AI flag bit; the best score wins (ties at
//      random) and in doubles ChooseTarget_Doubles picks the target.
// CFRU's move choice never asks for a switch (there is no AI_CHOICE_SWITCH): every switch comes from step 1.
// In doubles the faster AI battler chooses first (ShouldAIChooseAction) and the second one sees its choice.
// predictTurn() runs this once per combination of random outcomes (src/ai/rng.ts) and adds up the odds.

import { modProb, Rng, type Budget } from "../../../ai/rng.ts";
import type { AiChoice, MoveScoreStats, TurnPrediction } from "../../../ai/main.ts";
import {
  ShouldPrioritizeDangerousTarget, ShouldPrioritizeKOingFoesDoubles, ShouldPrioritizeMostDamageDoubles, ShouldRecover,
} from "./advanced.ts";
import {
  BankMegaEvolved, BankSideHasTwoTrainers, CalculateMonStats, CanDynamax, CanMegaEvolve, CanUseZMove,
  CheckMoveLimitations, CountAliveMonsInBattle, DoesZMoveUsageStopMegaEvolution, EmitTwoReturnValues,
  FindMovePositionInMoveset, FlagGet, GetAbilityLocation, GetAIFlagsInBattleFrontier, GetBankPartyData,
  GetBaseMoveTarget, GetChanceOfPredictingPlayerNormalSwitch, GetGenderFromSpeciesAndPersonality,
  GetItemEffectParamOffset, GetMoveTarget, IsBagDisabled, IsBluePrimalSpecies, IsChoiceItemEffectOrAbility,
  IsDynamaxed, IsFrontierTrainerId, IsLaserFocused, IsMega, IsMegaSpecies, IsMiniorCore, IsMockBattle,
  IsPlayerInControl, IsRaidBattle, IsRedPrimalSpecies, IsTagBattle, IsUltraNecrozmaSpecies, IsZCrystal, ITEM_EFFECT,
  ITEM_QUALITY, LoadPartyRange, MegaEvolutionEnabled, MoveInMoveset, PriorityCalc, ProtectAffects, SpeedCalc, SPLIT,
  TargetFullyImmuneToCurrMove, VarGet,
} from "./bridge.ts";
import { gBaseStats, gBattleMoves, gItemEffectTable, gSpecialSpeciesFlags, gTrainers } from "./data.ts";
import { AIScript_FirstBattle, AIScript_Negatives, AIScript_Roaming, AIScript_Safari } from "./negatives.ts";
import { AIScript_Positives, AIScript_SemiSmart } from "./positives.ts";
import {
  ABILITY, B_SIDE_OPPONENT, B_SIDE_PLAYER, BATTLER_ALIVE, BATTLER_MAX_HP, BATTLER_SEMI_INVULNERABLE, BIT_FLANK,
  BIT_SIDE, C, FOE, G, GetBattlerAtPosition, GetBattlerPosition, gBitTable, IS_DOUBLE_BATTLE, IS_SINGLE_BATTLE,
  IS_TRANSFORMED, ITEM, MAX_BATTLERS_COUNT, MAX_MON_MOVES, MON_CAN_BATTLE, MOVE_FFFF, NUM_BATTLE_SIDES, PARTNER,
  PARTY_SIZE, RADICAL_RED, SIDE, SPECIES, setState, toS8, toU16, toU32, toU8, udivsi, emptyAIScript, emptyAIThinking,
  emptyBattleHistory, type AIScript, type BattlePokemon, type BattleState,
} from "./state.ts";
import {
  CalcMostSuitableMonToSwitchInto, GetMostSuitableMonToSwitchInto, GetMostSuitableMonToSwitchIntoByParty,
  RemoveBestMonToSwitchInto, ResetBestMonToSwitchInto, ShouldSwitch,
} from "./switching.ts";
import {
  AdjustMoveLimitationFlagsForAI, CalcAIDynamaxMon, CalcShouldAIDynamax, CalcStrongestMove, CanKnockOut,
  CanKnockOutWithFasterMove, ClearShouldAIUseZMoveByMoveAndMovePos, ForceCompleteDamageRecalculation,
  ForceSpecificDamageRecalculation, GetAIChosenMove, GetBattleMonMove, GetFinalAIMoveDamage, GetMonAbilityAfterTrace,
  GoodIdeaToBurnSelf, GoodIdeaToParalyzeSelf, GoodIdeaToPoisonSelf, HasMoveThatGoesFirstAndKnocksOut,
  HighChanceOfBeingImmobilized, IsBankAsleep, IsBankIncapacitated, IsValidMovePrediction, MoveEffectInMoveset,
  MoveKnocksOutXHits, MoveWillHit, MoveWouldHitFirst, RangeMoveCanHurtPartner, ShouldAIDelayMegaEvolution,
  ShouldAIDynamax, ShouldAIUseZMoveByMoveAndMovePos, ShouldPredictBankToMegaEvolve, StoreMovePrediction,
  StoreSwitchPrediction, StrongestMoveGoesFirst, TryRemovePartnerDoublesKillingScoreComplete, TryReplaceMoveWithZMove,
  UpdateBestDoubleKillingMoveScore,
} from "./util.ts";

// AI_THINKING_STRUCT->aiState values
const AIState_SettingUp = 0;
const AIState_Processing = 1;
const AIState_FinishedProcessing = 2;
const AIState_DoNotProcess = 3;

type AIScriptFn = (bankAtk: number, bankDef: number, move: string, originalViability: number, data: AIScript) => number;

/** sBattleAIScriptTable[aiLogicId]: one score script per AI flag bit (the other bits have none). */
function sBattleAIScriptTable(aiLogicId: number): AIScriptFn | null {
  switch (aiLogicId) {
    case 0: return AIScript_Negatives;
    case 1: return AIScript_SemiSmart;
    case 2: return AIScript_Positives;
    case 29: return AIScript_Roaming;
    case 30: return AIScript_Safari;
    case 31: return AIScript_FirstBattle;
    default: return null;
  }
}

// ---------- Lazy rolls ----------

/**
 * An array whose entries are rolled the first time they are read. For random values the C rolls up front but reads
 * only sometimes: every roll is an independent u16, so drawing it when (and if) it is read gives the same odds with
 * far fewer combinations to enumerate.
 */
function lazyRolls<T>(n: number, roll: (i: number) => T, init: T): T[] {
  const values: T[] = Array(n).fill(init);
  const rolled: boolean[] = Array(n).fill(false);
  const index = (p: string | symbol) => (typeof p === "string" && /^\d+$/.test(p) ? Number(p) : -1);
  return new Proxy(values, {
    get(target, p, receiver) {
      const i = index(p);
      if (i >= 0 && i < n && !rolled[i]) {
        rolled[i] = true;
        target[i] = roll(i);
      }
      return Reflect.get(target, p, receiver);
    },
    set(target, p, value, receiver) {
      const i = index(p);
      if (i >= 0 && i < n) rolled[i] = true;
      return Reflect.set(target, p, value, receiver);
    },
  });
}

/**
 * simulatedRNG[i] = AIRandom() % 100. The scripts only test it with `< 25`, `< 75`, `< 80` and `& 1`, so the 100
 * values fall into 8 classes (interval × parity): we roll the class with its exact odds and store its smallest
 * member. If a script ever tests another threshold, add it to SIM_RNG_BOUNDS.
 */
const SIM_RNG_BOUNDS = [0, 25, 75, 80, 100];
const SIM_RNG_CLASSES: { reps: number[]; probs: number[] } = (() => {
  const reps: number[] = [];
  const probs: number[] = [];
  for (let b = 0; b + 1 < SIM_RNG_BOUNDS.length; b++) {
    for (let parity = 0; parity < 2; parity++) {
      let p = 0;
      let rep = -1;
      for (let k = SIM_RNG_BOUNDS[b]; k < SIM_RNG_BOUNDS[b + 1]; k++) {
        if ((k & 1) !== parity) continue;
        if (rep < 0) rep = k;
        p += modProb(100, k);
      }
      reps.push(rep);
      probs.push(p);
    }
  }
  return { reps, probs };
})();
function lazySimulatedRNG(): number[] {
  return lazyRolls(MAX_MON_MOVES, () => SIM_RNG_CLASSES.reps[G.rng.choose(SIM_RNG_CLASSES.probs)], 0);
}

// ---------- Setup ----------

/** BattleAI_HandleItemUseBeforeAISetup: at the start of the battle, load the trainer's items into BATTLE_HISTORY. */
export function BattleAI_HandleItemUseBeforeAISetup(): void {
  Object.assign(G.battleHistory, emptyBattleHistory());

  // Only trainers use items. (A trainer key is never SECRET_BASE_OPPONENT; VAR_ITEM_RESTRICTIONS isn't defined.)
  if (
    G.battleTypeFlags & C.BATTLE_TYPE_TRAINER &&
    !(G.battleTypeFlags & (C.BATTLE_TYPE_LINK | C.BATTLE_TYPE_SAFARI | C.BATTLE_TYPE_FRONTIER | C.BATTLE_TYPE_TWO_OPPONENTS | C.BATTLE_TYPE_EREADER_TRAINER)) &&
    !IsFrontierTrainerId(G.trainerBattleOpponent_A) &&
    !IsBagDisabled()
  ) {
    const items = gTrainers(G.trainerBattleOpponent_A).items;
    for (let i = 0; i < 4; i++) {
      if (items[i] !== "ITEM_NONE") {
        G.battleHistory.trainerItems[G.battleHistory.itemsNo] = items[i];
        G.battleHistory.itemsNo++;
      }
    }
  }

  BattleAI_SetupAIData(0xf);
}

/** BattleAI_SetupAIData(defaultScoreMoves) */
export function BattleAI_SetupAIData(defaultScoreMoves: number): void {
  Object.assign(G.ai, emptyAIThinking());

  for (let i = 0; i < MAX_MON_MOVES; i++) {
    G.ai.score[i] = defaultScoreMoves & 1 ? 100 : 0;
    defaultScoreMoves >>= 1;
  }

  G.bankAttacker = G.activeBattler;

  if (IS_DOUBLE_BATTLE()) {
    // Model: the C picks a random foe here (AIRandom() & BIT_FLANK), but every caller in doubles overwrites
    // gBankTarget before reading it, so the roll isn't drawn (it would only multiply identical runs).
    G.bankTarget = 0 + (SIDE(G.activeBattler) ^ BIT_SIDE);
    if (G.absentBattlerFlags & gBitTable(G.bankTarget)) G.bankTarget ^= BIT_FLANK;
  } else {
    G.bankTarget = G.bankAttacker ^ BIT_SIDE;
  }

  const moveLimitations = toU8(CheckMoveLimitations(G.activeBattler, 0, AdjustMoveLimitationFlagsForAI(G.bankAttacker)));

  for (let i = 0; i < MAX_MON_MOVES; i++) {
    if (gBitTable(i) & moveLimitations) G.ai.score[i] = 0;
  }
  // simulatedRNG[i] = AIRandom() % 100 for each slot, rolled lazily (see lazySimulatedRNG).
  G.ai.simulatedRNG = lazySimulatedRNG();

  G.ai.aiFlags = GetAIFlags();
}

/** GetAIFlags */
export function GetAIFlags(): number {
  let flags: number;
  const difficulty = toU8(VarGet(C.VAR_GAME_DIFFICULTY));
  const t = G.battleTypeFlags;

  if (t & C.BATTLE_TYPE_SAFARI) flags = C.AI_SCRIPT_SAFARI;
  else if (t & C.BATTLE_TYPE_ROAMER) flags = C.AI_SCRIPT_ROAMING | WildMonIsSmart(G.activeBattler);
  else if (t & C.BATTLE_TYPE_OAK_TUTORIAL) flags = C.AI_SCRIPT_FIRST_BATTLE;
  else if (t & C.BATTLE_TYPE_FRONTIER || IsFrontierTrainerId(G.trainerBattleOpponent_A))
    flags = GetAIFlagsInBattleFrontier(G.activeBattler);
  else if (t & (C.BATTLE_TYPE_EREADER_TRAINER | C.BATTLE_TYPE_TRAINER_TOWER)) // a trainer key is never TRAINER_SECRET_BASE
    flags = C.AI_SCRIPT_CHECK_BAD_MOVE | C.AI_SCRIPT_CHECK_GOOD_MOVE;
  else if (IsRaidBattle()) flags = C.AI_SCRIPT_CHECK_BAD_MOVE | C.AI_SCRIPT_CHECK_GOOD_MOVE;
  else if (t & C.BATTLE_TYPE_SHADOW_WARRIOR) flags = C.AI_SCRIPT_CHECK_BAD_MOVE | C.AI_SCRIPT_SEMI_SMART;
  else if (t & C.BATTLE_TYPE_SCRIPTED_WILD_2) flags = C.AI_SCRIPT_CHECK_BAD_MOVE | WildMonIsSmart(G.activeBattler);
  else if (t & C.BATTLE_TYPE_LEGENDARY_FRLG) flags = C.AI_SCRIPT_CHECK_BAD_MOVE | C.AI_SCRIPT_SEMI_SMART;
  else {
    if (t & C.BATTLE_TYPE_TWO_OPPONENTS)
      flags = gTrainers(G.trainerBattleOpponent_A).aiFlags | gTrainers(G.trainerBattleOpponent_B).aiFlags;
    else flags = gTrainers(G.trainerBattleOpponent_A).aiFlags;

    if (RADICAL_RED()) {
      // Radical Red: every trainer battle gets the smart flags; the flags stored with each trainer are never read
      // (per rr-calc, from the decompiled GetAIFlags). No VAR_GAME_DIFFICULTY adjustments (not defined in RR).
      if (t & C.BATTLE_TYPE_TRAINER)
        flags = C.AI_SCRIPT_CHECK_BAD_MOVE | C.AI_SCRIPT_SEMI_SMART | C.AI_SCRIPT_CHECK_GOOD_MOVE;
    } else if (difficulty === C.OPTIONS_EASY_DIFFICULTY && t & C.BATTLE_TYPE_TRAINER) {
      if (flags & C.AI_SCRIPT_CHECK_GOOD_MOVE) {
        // Smart trainers drop to semi-smart; everyone else is barely smart.
        flags &= ~C.AI_SCRIPT_CHECK_GOOD_MOVE;
        flags |= C.AI_SCRIPT_SEMI_SMART;
      } else flags = C.AI_SCRIPT_CHECK_BAD_MOVE;
    } else if (difficulty === C.OPTIONS_HARD_DIFFICULTY && t & C.BATTLE_TYPE_TRAINER) {
      if (!(flags & C.AI_SCRIPT_CHECK_GOOD_MOVE)) flags |= C.AI_SCRIPT_SEMI_SMART;
    } else if (difficulty === C.OPTIONS_EXPERT_DIFFICULTY) {
      if (t & C.BATTLE_TYPE_TRAINER) {
        if (!(flags & C.AI_SCRIPT_CHECK_GOOD_MOVE)) flags |= C.AI_SCRIPT_SEMI_SMART;
      } else flags = C.AI_SCRIPT_CHECK_BAD_MOVE | WildMonIsSmart(G.activeBattler);
    }

    if (!(t & C.BATTLE_TYPE_TRAINER)) flags |= WildMonIsSmart(G.activeBattler);
  }

  if (!(t & C.BATTLE_TYPE_TRAINER) && t & C.BATTLE_TYPE_INGAME_PARTNER) flags |= C.AI_SCRIPT_CHECK_BAD_MOVE;

  return toU32(flags);
}

/** WildMonIsSmart(bank) */
export function WildMonIsSmart(bank: number): number {
  if (FlagGet(C.FLAG_SMART_WILD)) return C.AI_SCRIPT_CHECK_BAD_MOVE | C.AI_SCRIPT_SEMI_SMART;

  const species = SPECIES(bank);
  if (
    IsMegaSpecies(species) ||
    IsRedPrimalSpecies(species) ||
    IsBluePrimalSpecies(species) ||
    IsUltraNecrozmaSpecies(species) ||
    species === "SPECIES_HOOPA_UNBOUND"
  )
    return C.AI_SCRIPT_CHECK_BAD_MOVE | C.AI_SCRIPT_SEMI_SMART;

  // (Compiled out in Radical Red, which doesn't define VAR_GAME_DIFFICULTY.)
  if (!RADICAL_RED() && VarGet(C.VAR_GAME_DIFFICULTY) >= C.OPTIONS_HARD_DIFFICULTY && gSpecialSpeciesFlags(species).smartWild)
    return C.AI_SCRIPT_CHECK_BAD_MOVE | C.AI_SCRIPT_SEMI_SMART;

  if (gSpecialSpeciesFlags(species).smartWild) {
    if (IsRaidBattle()) return C.AI_SCRIPT_CHECK_BAD_MOVE | C.AI_SCRIPT_SEMI_SMART;
    return C.AI_SCRIPT_CHECK_BAD_MOVE;
  }

  return 0; // WILD_ALWAYS_SMART is off in config.h
}

/** PopulateAIScriptStructWithBaseAttackerData(data, bankAtk): fills data in place. */
export function PopulateAIScriptStructWithBaseAttackerData(data: AIScript, bankAtk: number): void {
  const mon = G.battleMons[bankAtk];
  data.atkSpecies = SPECIES(bankAtk);
  data.atkItem = ITEM(bankAtk);
  data.atkItemEffect = ITEM_EFFECT(bankAtk);
  data.atkItemQuality = toU8(ITEM_QUALITY(bankAtk));

  data.atkStatus1 = mon.status1;
  data.atkStatus2 = mon.status2;
  data.atkStatus3 = G.statuses3[bankAtk];
  data.atkGender = GetGenderFromSpeciesAndPersonality(data.atkSpecies, mon.personality);

  data.atkAttack = mon.attack;
  data.atkDefense = mon.defense;
  data.atkSpeed = toU16(SpeedCalc(bankAtk));
  data.atkSpAtk = mon.spAttack;
  data.atkSpDef = mon.spDefense;

  data.bankAtkPartner = IS_DOUBLE_BATTLE() ? PARTNER(bankAtk) : bankAtk;
  data.atkPartnerAbility = IS_DOUBLE_BATTLE() ? ABILITY(data.bankAtkPartner) : "ABILITY_NONE";

  data.foe1 = FOE(bankAtk);
  data.foe2 = IS_DOUBLE_BATTLE() ? PARTNER(data.foe1) : data.foe1;
}

/** PopulateAIScriptStructWithBaseDefenderData(data, bankDef): fills data in place. */
export function PopulateAIScriptStructWithBaseDefenderData(data: AIScript, bankDef: number): void {
  const mon = G.battleMons[bankDef];
  data.defSpecies = SPECIES(bankDef);
  data.defItem = ITEM(bankDef);
  data.defItemEffect = ITEM_EFFECT(bankDef);
  data.defItemQuality = toU8(ITEM_QUALITY(bankDef));

  data.defStatus1 = mon.status1;
  data.defStatus2 = mon.status2;
  data.defStatus3 = G.statuses3[bankDef];
  data.defGender = GetGenderFromSpeciesAndPersonality(data.defSpecies, mon.personality);

  data.defAttack = mon.attack;
  data.defDefense = mon.defense;
  data.defSpeed = toU16(SpeedCalc(bankDef));
  data.defSpAtk = mon.spAttack;
  data.defSpDef = mon.spDefense;

  data.bankDefPartner = IS_DOUBLE_BATTLE() ? PARTNER(bankDef) : bankDef;
  data.defPartnerAbility = IS_DOUBLE_BATTLE() ? ABILITY(data.bankDefPartner) : "ABILITY_NONE";

  data.partnerMove = "MOVE_NONE";
  if (!IsBankIncapacitated(data.bankAtkPartner)) data.partnerMove = GetAIChosenMove(data.bankAtkPartner, bankDef);
}

// ---------- Choosing a move ----------

/** The scores behind the last move choice, per target, for the UI (not game state). */
interface ScoreLog {
  byTarget: Map<number, number[]>;
  chosenTarget: number;
}
const scoreLogs = new Map<number, ScoreLog>();
function logScores(bankAtk: number, bankDef: number): void {
  let log = scoreLogs.get(bankAtk);
  if (!log) scoreLogs.set(bankAtk, (log = { byTarget: new Map(), chosenTarget: bankDef }));
  log.byTarget.set(bankDef, [...G.ai.score]);
}

/** BattleAI_ChooseMoveOrAction: a move slot 0-3, or AI_CHOICE_FLEE / AI_CHOICE_WATCH. Sets gBankTarget. */
export function BattleAI_ChooseMoveOrAction(): number {
  const savedCurrentMove = G.currentMove;
  let ret: number;
  const aiScriptData = emptyAIScript();
  scoreLogs.delete(G.bankAttacker);

  // Everyone expected to Mega Evolve thinks as the Mega (megaPotential was updated before switching).
  const backup = newTempMegaBackup();
  TryTempMegaEvolveAllBanks(backup);

  PopulateAIScriptStructWithBaseAttackerData(aiScriptData, G.bankAttacker); // after the Mega Evolution on purpose

  if (IS_SINGLE_BATTLE()) {
    ret = ChooseMoveOrAction_Singles(aiScriptData);
    CheckDeperateAttempt(G.bankAttacker, FOE(G.bankAttacker), ret, aiScriptData);
  } else {
    ret = ChooseMoveOrAction_Doubles(aiScriptData);

    // One foe left and no partner: a 1v1, so look for a desperate move as in singles.
    if ((!BATTLER_ALIVE(aiScriptData.foe1) || !BATTLER_ALIVE(aiScriptData.foe2)) && !BATTLER_ALIVE(aiScriptData.bankAtkPartner))
      CheckDeperateAttempt(G.bankAttacker, G.bankTarget, ret, aiScriptData);
  }

  TryRevertTempMegaEvolveAllBanks(backup);

  const log = scoreLogs.get(G.bankAttacker);
  if (log) log.chosenTarget = G.bankTarget;

  G.currentMove = savedCurrentMove;
  return ret;
}

interface TempMegaBackup {
  battleMons: (BattlePokemon | null)[];
  species: string[];
  /** gNewBS->ai.backupAbilities: the C keeps the abilities there, where GetAIAbility reads them. */
  abilities: string[];
}
function newTempMegaBackup(): TempMegaBackup {
  return {
    battleMons: Array(G.battlersCount).fill(null),
    species: Array(G.battlersCount).fill("SPECIES_NONE"),
    abilities: G.newBS.ai.backupAbilities,
  };
}
const copyBattleMon = (m: BattlePokemon): BattlePokemon => ({
  ...m, moves: [...m.moves], statStages: [...m.statStages], pp: [...m.pp],
});

/** TryTempMegaEvolveAllBanks */
function TryTempMegaEvolveAllBanks(backup: TempMegaBackup): void {
  for (let bank = 0; bank < G.battlersCount; ++bank) TryTempMegaEvolveBank(bank, backup);
}

/** TryTempMegaEvolveBank */
function TryTempMegaEvolveBank(bank: number, backup: TempMegaBackup): void {
  const target = G.newBS.ai.megaPotential[bank];
  if (target !== null) {
    const mon = GetBankPartyData(bank);
    backup.species[bank] = mon.species;
    backup.abilities[bank] = GetAbilityLocation(bank).value;
    backup.battleMons[bank] = copyBattleMon(G.battleMons[bank]);

    mon.species = target;
    CalculateMonStats(mon);
    // NUM_COPY_STATS: attack .. spDefense.
    const b = G.battleMons[bank];
    b.attack = mon.attack;
    b.defense = mon.defense;
    b.speed = mon.speed;
    b.spAttack = mon.spAttack;
    b.spDefense = mon.spDefense;
    GetAbilityLocation(bank).value = GetMonAbilityAfterTrace(mon, FOE(bank));

    // Not modelled: Camomons types.
    b.type1 = gBaseStats(mon.species).type1;
    b.type2 = gBaseStats(mon.species).type2;
  } else {
    backup.species[bank] = "SPECIES_NONE";
    backup.abilities[bank] = "ABILITY_NONE";
  }
}

/** TryRevertTempMegaEvolveAllBanks */
function TryRevertTempMegaEvolveAllBanks(backup: TempMegaBackup): void {
  for (let bank = 0; bank < G.battlersCount; ++bank) TryRevertTempMegaEvolveBank(bank, backup);

  // The C clears sizeof(pointer) = 4 bytes of each array: all four u8 abilities (and two u16 local species).
  for (let i = 0; i < 4; i++) backup.abilities[i] = "ABILITY_NONE";
  backup.species.fill("SPECIES_NONE", 0, 2);
}

/** TryRevertTempMegaEvolveBank */
function TryRevertTempMegaEvolveBank(bank: number, backup: TempMegaBackup): void {
  if (backup.species[bank] !== "SPECIES_NONE") {
    const mon = GetBankPartyData(bank);
    mon.species = backup.species[bank];
    CalculateMonStats(mon);
    GetAbilityLocation(bank).value = backup.abilities[bank];
    Object.assign(G.battleMons[bank], backup.battleMons[bank]);
  }
}

/** WipeOldDeperateAttemptRecord(bankAtk) */
export function WipeOldDeperateAttemptRecord(bankAtk: number): void {
  G.newBS.ai.usingDesperateMove[bankAtk] = false;
}

/** CheckDeperateAttempt: records when the AI uses its strongest priority move only because the foe would KO it. */
function CheckDeperateAttempt(bankAtk: number, bankDef: number, chosenMovePos: number, aiScriptData: AIScript): void {
  if (chosenMovePos < MAX_MON_MOVES) {
    const chosenMove = GetBattleMonMove(bankAtk, chosenMovePos);
    const foePrediction = IsValidMovePrediction(bankDef, bankAtk);

    if (
      foePrediction !== "MOVE_NONE" &&
      aiScriptData.defSpeed > aiScriptData.atkSpeed &&
      MoveKnocksOutXHits(foePrediction, bankDef, bankAtk, 1)
    ) {
      if (
        !(GetBaseMoveTarget(chosenMove, bankAtk) &
          (C.MOVE_TARGET_USER | C.MOVE_TARGET_USER_OR_PARTNER | C.MOVE_TARGET_OPPONENTS_FIELD | C.MOVE_TARGET_DEPENDS)) &&
        PriorityCalc(bankAtk, C.ACTION_USE_MOVE, chosenMove) > 0 &&
        StrongestMoveGoesFirst(chosenMove, bankAtk, bankDef)
      )
        G.newBS.ai.usingDesperateMove[bankAtk] = true;
    } else WipeOldDeperateAttemptRecord(bankAtk);
  }
}

/** The flag loop shared by singles and doubles: the script of every set AI flag bit, over the moves. */
function runScriptsForFlags(aiScriptData: AIScript): void {
  let flags = G.ai.aiFlags >>> 0;
  while (flags !== 0) {
    if (flags & 1) {
      G.ai.aiState = AIState_SettingUp;
      BattleAI_DoAIProcessing(aiScriptData);
    }
    flags >>>= 1;
    G.ai.aiLogicId++;
    G.ai.movesetIndex = 0;
  }
}

/** ChooseMoveOrAction_Singles */
function ChooseMoveOrAction_Singles(aiScriptData: AIScript): number {
  PopulateAIScriptStructWithBaseDefenderData(aiScriptData, G.bankTarget);
  runScriptsForFlags(aiScriptData);
  logScores(G.bankAttacker, G.bankTarget);

  if (G.ai.aiAction & C.AI_ACTION_FLEE) return C.AI_CHOICE_FLEE;
  if (G.ai.aiAction & C.AI_ACTION_WATCH) return C.AI_CHOICE_WATCH;

  // Quirk: the best score is kept in a u8 while the scores are s8, so a negative score in slot 0 reads as 128-255
  // and beats every other move.
  let numOfBestMoves = 1;
  let best = toU8(G.ai.score[0]);
  const consideredMoveArray = [0, 0, 0, 0];

  for (let i = 1; i < MAX_MON_MOVES; i++) {
    if (G.battleMons[G.bankAttacker].moves[i] !== "MOVE_NONE") {
      if (best === G.ai.score[i]) {
        consideredMoveArray[numOfBestMoves++] = i;
      } else if (best < G.ai.score[i]) {
        numOfBestMoves = 1;
        best = toU8(G.ai.score[i]);
        consideredMoveArray[0] = i;
      }
    }
  }

  return consideredMoveArray[G.rng.mod(numOfBestMoves)];
}

/** gBattleMons[bank].moves[pos]. Quirk: the C also indexes with 0xFF (no move for that target) and 4/5 (flee /
 * watch), reading memory past the array; we read MOVE_NONE there. */
function moveAt(bank: number, pos: number): string {
  return pos < MAX_MON_MOVES ? G.battleMons[bank].moves[pos] : "MOVE_NONE";
}

/** WontHitTargetWithMove: the target will still be semi-invulnerable when this move lands. */
function WontHitTargetWithMove(bankAtk: number, bankDef: number, move: string): boolean {
  if (!BATTLER_SEMI_INVULNERABLE(bankDef)) return false;
  const baseTarget = GetBaseMoveTarget(move, bankAtk);
  return (
    (baseTarget === C.MOVE_TARGET_SELECTED ||
      (!!(baseTarget & C.MOVE_TARGET_ALL) && RangeMoveCanHurtPartner(move, bankAtk, PARTNER(bankAtk)))) &&
    !MoveWillHit(move, bankAtk, bankDef) &&
    MoveWouldHitFirst(move, bankAtk, bankDef)
  );
}

/** HasChosenToDamageTarget */
function HasChosenToDamageTarget(bankAtk: number, bankDef: number): boolean {
  return (
    BATTLER_ALIVE(bankAtk) &&
    !HighChanceOfBeingImmobilized(bankAtk) &&
    G.chosenMovesByBanks[bankAtk] !== "MOVE_NONE" &&
    (G.battleStruct.moveTarget[bankAtk] === bankDef ||
      !!(GetBaseMoveTarget(GetAIChosenMove(bankAtk, bankDef), bankAtk) & C.MOVE_TARGET_SPREAD))
  );
}

/** PartnerWillKOTargetBeforeItCanAttack */
function PartnerWillKOTargetBeforeItCanAttack(bankAtk: number, bankDef: number): boolean {
  const partner = PARTNER(bankAtk);
  return (
    HasChosenToDamageTarget(partner, bankDef) &&
    !CanKnockOutWithFasterMove(bankDef, partner, G.chosenMovesByBanks[partner]) &&
    !CanKnockOutWithFasterMove(PARTNER(bankDef), partner, G.chosenMovesByBanks[partner]) &&
    MoveWouldHitFirst(G.chosenMovesByBanks[partner], partner, bankDef)
  );
}

/** HittingTargetWithUselessStatusMove */
function HittingTargetWithUselessStatusMove(bankAtk: number, bankDef: number, actionOrMoveIndex: number[]): boolean {
  const move = moveAt(bankAtk, actionOrMoveIndex[bankDef]);
  return (
    SIDE(bankDef) !== SIDE(bankAtk) &&
    SPLIT(move) === C.SPLIT_STATUS &&
    GetBaseMoveTarget(move, bankAtk) === C.MOVE_TARGET_SELECTED &&
    PartnerWillKOTargetBeforeItCanAttack(bankAtk, bankDef)
  );
}

/** One target's part of GetTargetsKnockedOut: 1 if the move KOs it, alone or with the partner's chosen attack. */
function knocksOutWithPartner(move: string, bankAtk: number, bankDef: number): number {
  const atkPartner = PARTNER(bankAtk);
  if (MoveKnocksOutXHits(move, bankAtk, bankDef, 1)) return 1;
  if (
    gBattleMoves(move).effect !== "EFFECT_SUPER_FANG" && // Super Fang rarely finishes even with help
    HasChosenToDamageTarget(atkPartner, bankDef) &&
    MoveWouldHitFirst(G.chosenMovesByBanks[atkPartner], atkPartner, bankDef)
  ) {
    const partnerDmg = GetFinalAIMoveDamage(G.chosenMovesByBanks[atkPartner], atkPartner, bankDef, 1, null);
    if (partnerDmg < G.battleMons[bankDef].hp) {
      const thisDmg = GetFinalAIMoveDamage(move, bankAtk, bankDef, 1, null);
      if (partnerDmg < G.battleMons[bankDef].hp && toU32(thisDmg + partnerDmg) >= G.battleMons[bankDef].hp) return 1;
    }
  }
  return 0;
}

/** GetTargetsKnockedOut */
function GetTargetsKnockedOut(move: string, bankAtk: number, baseBankDef: number): number {
  let targetsKOd = 0;
  if (BATTLER_ALIVE(baseBankDef)) targetsKOd += knocksOutWithPartner(move, bankAtk, baseBankDef);

  const defPartner = PARTNER(baseBankDef);
  if (BATTLER_ALIVE(defPartner) && GetBaseMoveTarget(move, bankAtk) & C.MOVE_TARGET_SPREAD)
    targetsKOd += knocksOutWithPartner(move, bankAtk, defPartner);

  return toU8(targetsKOd);
}

/** GetTotalDamageForTargets: damage as % of max HP, summed over the targets the move hits. */
function GetTotalDamageForTargets(move: string, bankAtk: number, baseBankDef: number): number {
  let damage = 0;
  let percentage = 0;
  // TODO(port): the C would divide by 0 for an empty slot's max HP; we count 0.
  const pct = (dmg: number, maxHP: number) => (maxHP === 0 ? 0 : udivsi(toU32(dmg * 100), maxHP));

  if (BATTLER_ALIVE(baseBankDef)) {
    damage = GetFinalAIMoveDamage(move, bankAtk, baseBankDef, 1, null);
    percentage += pct(damage, G.battleMons[baseBankDef].maxHP);
  }

  const defPartner = PARTNER(baseBankDef);
  if (BATTLER_ALIVE(defPartner) && GetBaseMoveTarget(move, bankAtk) & C.MOVE_TARGET_SPREAD) {
    damage = GetFinalAIMoveDamage(move, bankAtk, defPartner, 1, null);
    // Quirk: the second target's damage is taken as a share of the first target's max HP.
    percentage += pct(damage, G.battleMons[baseBankDef].maxHP);
  }

  return toU32(percentage);
}

/** ChooseMoveOrAction_Doubles: the best move against each possible target, then ChooseTarget_Doubles. */
function ChooseMoveOrAction_Doubles(aiScriptData: AIScript): number {
  const bestMovePointsForTarget = [0, 0, 0, 0]; // s16
  const actionOrMoveIndex = [0, 0, 0, 0]; // u8

  for (let i = 0; i < MAX_BATTLERS_COUNT; ++i) {
    if (i === G.bankAttacker || !BATTLER_ALIVE(i)) {
      actionOrMoveIndex[i] = 0xff;
      bestMovePointsForTarget[i] = -1;
    } else {
      BattleAI_SetupAIData(0xf);
      PopulateAIScriptStructWithBaseDefenderData(aiScriptData, (G.bankTarget = i));

      G.ai.aiLogicId = 0;
      G.ai.movesetIndex = 0;
      runScriptsForFlags(aiScriptData);
      logScores(G.bankAttacker, i);

      if (G.ai.aiAction & C.AI_ACTION_FLEE) actionOrMoveIndex[i] = C.AI_CHOICE_FLEE;
      else if (G.ai.aiAction & C.AI_ACTION_WATCH) actionOrMoveIndex[i] = C.AI_CHOICE_WATCH;
      else {
        // Same u8 / s8 mix as in singles.
        let best = toU8(G.ai.score[0]);
        const indices = [0, 0, 0, 0];
        let n = 1;
        for (let j = 1; j < MAX_MON_MOVES; j++) {
          if (G.battleMons[G.bankAttacker].moves[j] !== "MOVE_NONE") {
            if (best === G.ai.score[j]) indices[n++] = j;
            if (best < G.ai.score[j]) {
              best = toU8(G.ai.score[j]);
              indices[0] = j;
              n = 1;
            }
          }
        }

        actionOrMoveIndex[i] = indices[G.rng.mod(n)];
        bestMovePointsForTarget[i] = best;

        // Only aim at the ally with more than 100 points.
        if (i === (G.bankAttacker ^ BIT_FLANK) && bestMovePointsForTarget[i] < 101) bestMovePointsForTarget[i] = -1;
      }
    }
  }

  return ChooseTarget_Doubles(bestMovePointsForTarget, actionOrMoveIndex);
}

type TargetOutcome = "skip" | "add" | "replace";

/**
 * ChooseTarget_Doubles: among the targets whose best move has the top score, prefer (depending on the AI) the move
 * that KOs more targets, then the foe that can KO the AI (a Mega / Dynamaxed one first), then the most damage.
 */
function ChooseTarget_Doubles(bestMovePointsForTarget: number[], actionOrMoveIndex: number[]): number {
  const atk = G.bankAttacker;
  let mostViableTargetsNo = 1;
  const mostViableTargetsArray = [0, 0, 0, 0]; // s8
  let usingDefaultTarget = true; // the list hasn't moved away from the first target yet
  const tryKnockOut = ShouldPrioritizeKOingFoesDoubles(atk);
  const tryDoMostDamage = ShouldPrioritizeMostDamageDoubles(atk);
  const tryKODangerous = ShouldPrioritizeDangerousTarget(atk);

  let mostMovePoints = bestMovePointsForTarget[0];
  mostViableTargetsArray[0] = 0;

  let firstMovePos = actionOrMoveIndex[mostViableTargetsArray[0]];
  let firstMove = moveAt(atk, firstMovePos);

  if (WontHitTargetWithMove(atk, mostViableTargetsArray[0], firstMove)) {
    // Target 0 will dodge in the air: start from target 1.
    mostViableTargetsArray[0] = 1;
    mostMovePoints = bestMovePointsForTarget[1];
    firstMovePos = actionOrMoveIndex[mostViableTargetsArray[0]];
    firstMove = moveAt(atk, firstMovePos);
  }

  let mostDmgTarget = mostViableTargetsArray[0];
  let mostDamage = 0; // u32
  let mostDmgKnocksOut = 0; // u8
  let statusMoveOption = false;

  if (firstMovePos < MAX_MON_MOVES) {
    if (SPLIT(firstMove) !== C.SPLIT_STATUS) {
      if (SIDE(mostDmgTarget) !== SIDE(atk)) {
        firstMove = TryReplaceMoveWithZMove(atk, mostDmgTarget, firstMove);
        if (tryKnockOut) mostDmgKnocksOut = GetTargetsKnockedOut(firstMove, atk, mostDmgTarget);
        if (tryDoMostDamage || tryKODangerous) mostDamage = GetTotalDamageForTargets(firstMove, atk, mostDmgTarget);
      }
    } else statusMoveOption = true;
  }

  for (let bankDef = 1; bankDef < MAX_BATTLERS_COUNT; ++bankDef) {
    const movePos = actionOrMoveIndex[bankDef];
    let move = moveAt(atk, movePos);

    if (WontHitTargetWithMove(atk, bankDef, move)) {
      if (!usingDefaultTarget) continue; // don't aim at a target that will dodge
      if (!WontHitTargetWithMove(atk, mostViableTargetsArray[0], firstMove)) continue; // the default one is fine
    }

    if (bestMovePointsForTarget[bankDef] === mostMovePoints) {
      statusMoveOption = statusMoveOption || (movePos < MAX_MON_MOVES && SPLIT(move) === C.SPLIT_STATUS);

      if (SIDE(bankDef) !== SIDE(atk) && movePos < MAX_MON_MOVES && SPLIT(move) !== C.SPLIT_STATUS) {
        move = TryReplaceMoveWithZMove(atk, bankDef, move);

        let thisDmgKnocksOut = 0;
        let thisDamage = 0;
        if (tryKnockOut) thisDmgKnocksOut = GetTargetsKnockedOut(move, atk, bankDef);
        if (tryDoMostDamage || tryKODangerous) thisDamage = GetTotalDamageForTargets(move, atk, bankDef);

        // The C's goto chain (TRY_HIT_DANGEROUS_TARGET, CANT_KNOCK_OUT_EITHER_TARGET, TRY_HIT_MOST_DAMAGE,
        // ADD_TARGET_AS_MOST_VIABLE) as a small state machine.
        let step: "start" | "dangerous" | "cantKO" | "mostDamage" = "start";
        let outcome: TargetOutcome | null = null;
        while (outcome === null) {
          switch (step) {
            case "start":
              if (!tryKnockOut) step = "cantKO";
              else if (thisDmgKnocksOut < mostDmgKnocksOut) outcome = "skip";
              else if (thisDmgKnocksOut > mostDmgKnocksOut) outcome = "replace"; // KOs more: beats any damage number
              else if (thisDmgKnocksOut > 0 && mostDmgKnocksOut > 0) {
                if (tryKODangerous) step = "dangerous";
                else outcome = "add";
              } else step = "cantKO";
              break;
            case "dangerous": {
              // Both KO as many: prefer the foe that can KO the AI.
              const thisFoeCanKOAI = CanKnockOut(bankDef, atk);
              const bestFoeCanKOAI = CanKnockOut(mostDmgTarget, atk);

              if (!(G.ai.aiFlags & C.AI_SCRIPT_CHECK_GOOD_MOVE)) outcome = "add"; // less smart AIs don't care
              else if (!thisFoeCanKOAI && bestFoeCanKOAI) outcome = "skip";
              else if (thisFoeCanKOAI && bestFoeCanKOAI) {
                // Both threaten the AI: go for the Mega / Dynamaxed one, else either.
                const thisFoeIsMega = IsMega(bankDef) || IsDynamaxed(bankDef);
                const bestFoeIsMega = IsMega(mostDmgTarget) || IsDynamaxed(mostDmgTarget);
                if (!thisFoeIsMega && bestFoeIsMega) outcome = "skip";
                else if (thisFoeIsMega && bestFoeIsMega) outcome = "add";
                else if (!thisFoeIsMega && !bestFoeIsMega) outcome = "add";
                else outcome = "replace";
              } else if (!thisFoeCanKOAI && !bestFoeCanKOAI) step = "mostDamage";
              else outcome = "replace";
              break;
            }
            case "cantKO":
              if (tryKODangerous && thisDamage >= 50 && mostDamage >= 50) step = "dangerous";
              else step = "mostDamage";
              break;
            case "mostDamage":
              // (Not for every AI: always going for the most damage makes it predictable.)
              if (tryDoMostDamage) {
                if (thisDamage < mostDamage) outcome = "skip";
                else if (thisDamage === mostDamage) outcome = "add";
                else outcome = "replace";
              } else outcome = "add";
              break;
          }
        }

        if (outcome === "skip") continue;
        if (outcome === "replace") {
          if (!statusMoveOption) {
            // No status move in the running: this target becomes the only one.
            mostViableTargetsNo = 1;
            mostViableTargetsArray[0] = mostDmgTarget = bankDef;
            mostDmgKnocksOut = thisDmgKnocksOut;
            mostDamage = thisDamage;
            usingDefaultTarget = false;
            continue;
          }
          // Drop the other damaging options, keep the status ones and add this target.
          mostDmgTarget = bankDef;
          mostDmgKnocksOut = thisDmgKnocksOut;
          mostDamage = thisDamage;

          const keepTargets = [false, false, false, false];
          keepTargets[mostDmgTarget] = true;
          for (let i = 0; i < mostViableTargetsNo; ++i) {
            const target = mostViableTargetsArray[i];
            const pos = actionOrMoveIndex[target];
            if (pos >= MAX_MON_MOVES || SPLIT(moveAt(atk, pos)) === C.SPLIT_STATUS) keepTargets[target] = true;
          }

          mostViableTargetsNo = 0;
          for (let i = 0; i < keepTargets.length; ++i) if (keepTargets[i]) mostViableTargetsArray[mostViableTargetsNo++] = i;

          usingDefaultTarget = false;
          continue;
        }
        // "add": on to ADD_TARGET_AS_MOST_VIABLE
      } else if (
        SPLIT(move) === C.SPLIT_STATUS &&
        move !== "MOVE_QUASH" &&
        PartnerWillKOTargetBeforeItCanAttack(atk, bankDef)
      ) {
        // A status move on a foe the partner KOs first is wasted, unless the default target is just as useless.
        if (!usingDefaultTarget || !HittingTargetWithUselessStatusMove(atk, mostViableTargetsArray[0], actionOrMoveIndex))
          continue;
      }

      mostViableTargetsArray[mostViableTargetsNo++] = bankDef;
      usingDefaultTarget = false;
    } else if (bestMovePointsForTarget[bankDef] > mostMovePoints) {
      if (
        mostMovePoints >= 0 && // helps when the first score was negative
        SPLIT(move) === C.SPLIT_STATUS &&
        move !== "MOVE_QUASH" &&
        PartnerWillKOTargetBeforeItCanAttack(atk, bankDef)
      ) {
        if (!usingDefaultTarget || !HittingTargetWithUselessStatusMove(atk, mostViableTargetsArray[0], actionOrMoveIndex))
          continue;
        // else the useless default is replaced by this better-scored useless move
      }

      mostViableTargetsNo = 1;
      mostViableTargetsArray[0] = bankDef;
      mostMovePoints = bestMovePointsForTarget[bankDef];
      usingDefaultTarget = false;

      if (!(bankDef & BIT_FLANK)) {
        if (SPLIT(move) !== C.SPLIT_STATUS) {
          statusMoveOption = false;
          mostDmgTarget = bankDef;
          if (tryKnockOut) mostDmgKnocksOut = GetTargetsKnockedOut(move, atk, mostDmgTarget);
          if (tryDoMostDamage || tryKODangerous) mostDamage = GetTotalDamageForTargets(move, atk, mostDmgTarget);
        } else statusMoveOption = true;
      }
    }
  }

  G.bankTarget = mostViableTargetsArray[G.rng.mod(mostViableTargetsNo)];
  if (G.bankTarget === PARTNER(atk) && mostMovePoints < 0) {
    // Never aim at the partner when that's a bad idea.
    G.bankTarget = FOE(atk);
    if (!BATTLER_ALIVE(G.bankTarget)) G.bankTarget = PARTNER(G.bankTarget);
  }

  return actionOrMoveIndex[G.bankTarget];
}

/** BattleAI_DoAIProcessing: runs the current flag's script over each move slot. */
function BattleAI_DoAIProcessing(aiScriptData: AIScript): void {
  while (G.ai.aiState !== AIState_FinishedProcessing) {
    switch (G.ai.aiState) {
      case AIState_DoNotProcess:
        return; // never set (the C would spin here forever)
      case AIState_SettingUp: {
        const mon = G.battleMons[G.bankAttacker];
        G.ai.moveConsidered = mon.pp[G.ai.movesetIndex] === 0 ? "MOVE_NONE" : mon.moves[G.ai.movesetIndex];
        G.ai.aiState++;
        break;
      }
      case AIState_Processing: {
        const idx = G.ai.movesetIndex;
        if (G.ai.moveConsidered !== "MOVE_NONE" && G.ai.score[idx] > 0) {
          const script = sBattleAIScriptTable(G.ai.aiLogicId);
          if (script !== null) {
            // The scripts return a u8, stored in the s8 score: anything above 127 wraps negative.
            G.ai.score[idx] = toS8(script(G.bankAttacker, G.bankTarget, G.ai.moveConsidered, G.ai.score[idx], aiScriptData));
          }
        } else {
          G.ai.score[idx] = 0;
        }

        G.ai.movesetIndex++;
        if (G.ai.movesetIndex < MAX_MON_MOVES && !(G.ai.aiAction & C.AI_ACTION_DO_NOT_ATTACK)) G.ai.aiState = AIState_SettingUp;
        else G.ai.aiState++;
        break;
      }
    }
  }
}

// ---------- Choosing an action: switch, item or move ----------

/** What the last AI_TrySwitchOrUseItem decided (its return path; G.emitted can hold a stale switch, see below). */
let lastActionDecision: "switch" | "item" | "move" = "move";

/** AI_TrySwitchOrUseItem: answers the controller with a switch, an item or "use a move" (EmitTwoReturnValues).
 * ShouldSwitch can emit a switch and still return false (switching.ts): like the C, we go by its return value. */
export function AI_TrySwitchOrUseItem(): void {
  let ret = false;
  lastActionDecision = "move";

  // Not modelled: raids (RAID_BATTLE_END).
  UpdateMegaPotential();
  const backup = newTempMegaBackup();
  TryTempMegaEvolveAllBanks(backup);

  CalculateAIPredictions(); // everything the turn needs, worked out once

  const { party, firstId, lastId } = LoadPartyRange(G.activeBattler);

  if (G.battleTypeFlags & C.BATTLE_TYPE_TRAINER) {
    if (ShouldSwitch(party, firstId, lastId) && !(G.newBS.ai.goodToPivot & gBitTable(G.activeBattler))) {
      const side = SIDE(G.activeBattler);
      if (G.battleStruct.switchoutIndex[side] === PARTY_SIZE) {
        let monToSwitchId = GetMostSuitableMonToSwitchIntoByParty(party);
        if (monToSwitchId === PARTY_SIZE) {
          let battlerIn1: number, battlerIn2: number;
          if (!IS_DOUBLE_BATTLE()) {
            battlerIn1 = G.activeBattler;
            battlerIn2 = battlerIn1;
          } else {
            battlerIn1 = G.activeBattler;
            battlerIn2 = G.absentBattlerFlags & gBitTable(PARTNER(G.activeBattler)) ? battlerIn1 : PARTNER(battlerIn1);
          }

          // The first party member that can come in.
          for (monToSwitchId = firstId; monToSwitchId < lastId; ++monToSwitchId) {
            if (
              party[monToSwitchId].hp === 0 ||
              party[monToSwitchId].isEgg ||
              monToSwitchId === G.battlerPartyIndexes[battlerIn1] ||
              monToSwitchId === G.battlerPartyIndexes[battlerIn2] ||
              monToSwitchId === G.battleStruct.monToSwitchIntoId[battlerIn1] ||
              monToSwitchId === G.battleStruct.monToSwitchIntoId[battlerIn2]
            )
              continue;
            break;
          }
        }
        G.battleStruct.switchoutIndex[side] = monToSwitchId;
      }

      G.battleStruct.monToSwitchIntoId[G.activeBattler] = G.battleStruct.switchoutIndex[side];
      ret = true;
      lastActionDecision = "switch";
    } else if (G.battleTypeFlags & C.BATTLE_TYPE_INGAME_PARTNER && GetBattlerPosition(G.activeBattler) === C.B_POSITION_PLAYER_RIGHT) {
      // an in-game partner doesn't use items
    } else if (RADICAL_RED()) {
      // Radical Red's trainers never use items (per rr-calc).
    } else if (ShouldAIUseItem()) {
      ret = true;
      lastActionDecision = "item";
    }

    TryRevertTempMegaEvolveAllBanks(backup);
    if (ret) return;
  } else TryRevertTempMegaEvolveAllBanks(backup);

  EmitTwoReturnValues(1, C.ACTION_USE_MOVE, (G.activeBattler ^ BIT_SIDE) << 8);
}

/** CalculateAIPredictions: once per turn, the strongest moves, doubles kill scores, move predictions and Dynamax. */
export function CalculateAIPredictions(): void {
  if (!G.newBS.calculatedAIPredictions) {
    UpdateStrongestMoves();
    UpdateBestDoublesKillingMoves();
    PredictMovesForBanks();
    RunCalcShouldAIDynamax(); // after the predictions, which can change it

    G.newBS.calculatedAIPredictions = true;

    const backupBattler = G.activeBattler;
    for (let i = 0; i < G.battlersCount; ++i) {
      if (GetBattlerPosition(i) === C.B_POSITION_PLAYER_LEFT && !(G.battleTypeFlags & C.BATTLE_TYPE_MOCK_BATTLE)) continue;
      if (GetBattlerPosition(i) === C.B_POSITION_PLAYER_RIGHT && !IsTagBattle()) continue;

      if (G.newBS.ai.calculatedAISwitchings[i] && BATTLER_ALIVE(i)) {
        ResetBestMonToSwitchInto(i);
        // Quirk: these clear the active battler's flags, not battler i's.
        G.newBS.ai.calculatedAISwitchings[G.activeBattler] = 0;
        if (!BankSideHasTwoTrainers(G.activeBattler)) G.newBS.ai.calculatedAISwitchings[PARTNER(G.activeBattler)] = 0;
      }
    }
    G.activeBattler = backupBattler;
  }
}

/** PredictMovesForBanks: for every pair of battlers, the move the attacker is expected to use (or a switch). */
function PredictMovesForBanks(): void {
  const viabilities = [0, 0, 0, 0]; // u8
  const bestMoves = [0, 0, 0, 0]; // u8: move index + 1
  const aiScriptData = emptyAIScript();

  G.newBS.ai.previousMovePredictions = G.newBS.ai.movePredictions.map((row) => [...row]);
  // Model: when several moves tie, the C picks one now (AIRandom() % ties); we pick it the first time the prediction
  // is read. The roll is independent of everything else, so the odds are the same, and an unread one costs nothing.
  const pendingTies: (string[] | null)[][] = G.newBS.ai.movePredictions.map((row) => row.map(() => null));
  G.newBS.ai.movePredictions = G.newBS.ai.movePredictions.map((row, a) => lazyPredictionRow(row.map(() => "MOVE_NONE"), pendingTies[a]));

  for (let bankAtk = 0; bankAtk < G.battlersCount; ++bankAtk) {
    if (!BATTLER_ALIVE(bankAtk)) continue;
    const moveLimitations = CheckMoveLimitations(bankAtk, 0, 0xff); // Dynamax isn't predicted
    PopulateAIScriptStructWithBaseAttackerData(aiScriptData, bankAtk);

    for (let bankDef = 0; bankDef < G.battlersCount; ++bankDef) {
      if (bankAtk === bankDef || !BATTLER_ALIVE(bankDef)) continue;

      if (G.battleMons[bankAtk].status2 & C.STATUS2_RECHARGE || G.disableStructs[bankAtk].truantCounter !== 0) {
        StoreMovePrediction(bankAtk, bankDef, "MOVE_NONE");
      } else if (
        IsBankAsleep(bankAtk) &&
        !MoveEffectInMoveset("EFFECT_SLEEP_TALK", bankAtk) &&
        !MoveEffectInMoveset("EFFECT_SNORE", bankAtk)
      ) {
        StoreMovePrediction(bankAtk, bankDef, "MOVE_NONE");
      } else if (G.battleMons[bankAtk].status2 & C.STATUS2_MULTIPLETURNS && MoveInMoveset(G.lockedMoves[bankAtk], bankAtk)) {
        StoreMovePrediction(bankAtk, bankDef, G.lockedMoves[bankAtk]);
      } else {
        // Flags 7 for the prediction, so the negatives' KO handling is left out.
        const backupFlags = G.ai.aiFlags;
        G.ai.aiFlags = 7;
        PopulateAIScriptStructWithBaseDefenderData(aiScriptData, bankDef);

        for (let i = 0; i < MAX_MON_MOVES && G.battleMons[bankAtk].moves[i] !== "MOVE_NONE"; ++i) {
          viabilities[i] = 0;
          bestMoves[i] = 0;
          if (gBitTable(i) & moveLimitations) continue;

          const move = TryReplaceMoveWithZMove(bankAtk, bankDef, G.battleMons[bankAtk].moves[i]);
          viabilities[i] = toU8(AIScript_Negatives(bankAtk, bankDef, move, 100, aiScriptData));
          viabilities[i] = toU8(AIScript_Positives(bankAtk, bankDef, move, viabilities[i], aiScriptData));
        }

        G.ai.aiFlags = backupFlags;

        let j = 0;
        bestMoves[0] = GetMaxByteIndexInList(viabilities, MAX_MON_MOVES) + 1;
        for (let i = 0; i < MAX_MON_MOVES; ++i) {
          if (i + 1 !== bestMoves[0] && viabilities[i] === viabilities[bestMoves[j] - 1]) bestMoves[++j] = i + 1;
        }

        if (viabilities[GetMaxByteIndexInList(viabilities, MAX_MON_MOVES)] < 100) StoreSwitchPrediction(bankAtk, bankDef);
        else {
          const tied = bestMoves.slice(0, j + 1).map((b) => G.battleMons[bankAtk].moves[b - 1]);
          StoreMovePrediction(bankAtk, bankDef, tied[0]);
          if (tied.length > 1) pendingTies[bankAtk][bankDef] = tied; // rolled on first read (see above)
        }

        viabilities.fill(0);
      }
    }
  }
}

/** A movePredictions row whose tied entries (pending[bankDef] = the tied moves) are rolled when first read. */
function lazyPredictionRow(row: string[], pending: (string[] | null)[]): string[] {
  const index = (p: string | symbol) => (typeof p === "string" && /^\d+$/.test(p) ? Number(p) : -1);
  return new Proxy(row, {
    get(target, p, receiver) {
      const i = index(p);
      const tied = i >= 0 ? pending[i] : null;
      if (tied) {
        pending[i] = null;
        target[i] = tied[G.rng.mod(tied.length)];
      }
      return Reflect.get(target, p, receiver);
    },
    set(target, p, value, receiver) {
      const i = index(p);
      if (i >= 0 && i < pending.length) pending[i] = null;
      return Reflect.set(target, p, value, receiver);
    },
  });
}

/** UpdateMegaPotential: who is expected to Mega Evolve (or Ultra Burst) this turn. */
function UpdateMegaPotential(): void {
  for (let bankAtk = 0; bankAtk < G.battlersCount; ++bankAtk) {
    if (
      !IS_TRANSFORMED(bankAtk) &&
      !BankMegaEvolved(bankAtk, false) &&
      MegaEvolutionEnabled(bankAtk) &&
      !DoesZMoveUsageStopMegaEvolution(bankAtk) &&
      ShouldPredictBankToMegaEvolve(bankAtk)
    ) {
      // The C stores the evolution entry; we keep its target species.
      let evo = CanMegaEvolve(bankAtk, false);
      if (evo === null) evo = CanMegaEvolve(bankAtk, true); // Ultra Burst
      G.newBS.ai.megaPotential[bankAtk] = evo ? evo.targetSpecies : null;
    }
  }
}

/** UpdateStrongestMoves */
function UpdateStrongestMoves(): void {
  // suckerPunchOkay[bankAtk] = AIRandom() & 1 for every battler, rolled lazily (only the Sucker Punch check reads it).
  const previous = G.newBS.ai.suckerPunchOkay;
  const count = G.battlersCount;
  G.newBS.ai.suckerPunchOkay = lazyRolls(MAX_BATTLERS_COUNT, (i) => (i < count ? G.rng.below(2, 1) : previous[i]), false);

  for (let bankAtk = 0; bankAtk < G.battlersCount; ++bankAtk) {
    if (IS_SINGLE_BATTLE()) {
      // In singles these are almost always needed: work them out now.
      for (let bankDef = 0; bankDef < G.battlersCount; ++bankDef) {
        if (bankAtk === bankDef || bankDef === PARTNER(bankAtk)) continue;

        const ai = G.newBS.ai;
        ai.strongestMove[bankAtk][bankDef] = CalcStrongestMove(bankAtk, bankDef, false);
        ai.canKnockOut[bankAtk][bankDef] = MoveKnocksOutXHits(ai.strongestMove[bankAtk][bankDef], bankAtk, bankDef, 1) ? 1 : 0;
        ai.can2HKO[bankAtk][bankDef] = ai.canKnockOut[bankAtk][bankDef]
          ? 1
          : MoveKnocksOutXHits(ai.strongestMove[bankAtk][bankDef], bankAtk, bankDef, 2) ? 1 : 0;
      }
    }
  }
}

/** UpdateBestDoublesKillingMoves */
function UpdateBestDoublesKillingMoves(): void {
  if (IS_DOUBLE_BATTLE()) {
    for (let i = 0; i < G.battlersCount; ++i) {
      const bankAtk = G.banksByTurnOrder[i]; // in speed order, so partner combos work out
      const bankAtkPartner = PARTNER(bankAtk);

      for (let bankDef = 0; bankDef < G.battlersCount; ++bankDef) {
        if (bankAtk === bankDef || bankDef === bankAtkPartner || !BATTLER_ALIVE(bankDef)) continue;

        G.newBS.ai.bestDoublesKillingMoves[bankAtk][bankDef] = UpdateBestDoubleKillingMoveScore(
          bankAtk, bankDef, bankAtkPartner, PARTNER(bankDef), G.newBS.ai.bestDoublesKillingScores[bankAtk][bankDef],
        ).bestMove;
      }
    }
  }
}

/** RunCalcShouldAIDynamax */
function RunCalcShouldAIDynamax(): void {
  for (let i = 0; i < NUM_BATTLE_SIDES; ++i) CalcAIDynamaxMon(i);
  for (let i = 0; i < G.battlersCount; ++i) for (let j = 0; j < G.battlersCount; ++j) CalcShouldAIDynamax(i, j);
}

/** GetMaxByteIndexInList: the first index of the largest value. */
function GetMaxByteIndexInList(array: number[], size: number): number {
  let maxIndex = 0;
  for (let i = 0; i < size; ++i) if (array[i] > array[maxIndex]) maxIndex = i;
  return maxIndex;
}

/** GetAI_ItemType(itemId, itemEffect): AI_ITEM_*. */
export function GetAI_ItemType(itemId: string, itemEffect: readonly number[] | null): number {
  // TODO(port): the C would read through a NULL table entry; we read zeros.
  const e = (k: number) => itemEffect?.[k] ?? 0;
  if (itemId === "ITEM_FULL_RESTORE") return C.AI_ITEM_FULL_RESTORE;
  else if (e(4) & C.ITEM4_HEAL_HP) return C.AI_ITEM_HEAL_HP;
  else if (e(3) & C.ITEM3_STATUS_ALL) return C.AI_ITEM_CURE_CONDITION;
  else if (e(0) & (C.ITEM0_HIGH_CRIT | C.ITEM0_X_ATTACK) || e(1) !== 0 || e(2) !== 0) return C.AI_ITEM_X_STAT;
  else if (e(3) & C.ITEM3_MIST) return C.AI_ITEM_GUARD_SPECS;
  return C.AI_ITEM_NOT_RECOGNIZABLE;
}

/** The healing decision of ShouldAIUseItem (FULL_RESTORE_LOGIC). */
function fullRestoreLogic(): boolean {
  const a = G.activeBattler;
  const mon = G.battleMons[a];
  if (G.ai.aiFlags <= C.AI_SCRIPT_CHECK_BAD_MOVE) return mon.hp < udivsi(mon.maxHP, 4); // dumb AI: below 1/4

  if (
    mon.hp < udivsi(mon.maxHP, 2) &&
    !IsLaserFocused(a) && // don't waste these on a healing turn
    !(G.statuses3[a] & C.STATUS3_LOCKON) &&
    !(SPECIES(a) === "SPECIES_AEGISLASH_BLADE" && MoveInMoveset("MOVE_KINGSSHIELD", a)) &&
    !IsMiniorCore(SPECIES(a))
  ) {
    const foe = FOE(a);
    if (IS_SINGLE_BATTLE()) {
      const movePrediction = IsValidMovePrediction(a, foe);
      if (movePrediction !== "MOVE_NONE") {
        const effect = gBattleMoves(movePrediction).effect;
        // No healing before exploding anyway, or on a turn Fake Out makes free.
        if (effect === "EFFECT_EXPLOSION" || effect === "EFFECT_FAKE_OUT") return false;
      }
      if (BATTLER_ALIVE(foe) && ShouldRecover(a, foe, MOVE_FFFF)) {
        if (!HasMoveThatGoesFirstAndKnocksOut(a, foe)) return true;
      }
      return false;
    }
    // Doubles: only when it's a good idea against both foes.
    let shouldUse = true;
    if (BATTLER_ALIVE(foe) && !ShouldRecover(a, foe, MOVE_FFFF)) shouldUse = false;
    else if (BATTLER_ALIVE(PARTNER(foe)) && !ShouldRecover(a, PARTNER(foe), MOVE_FFFF)) shouldUse = false;
    return shouldUse;
  }
  return false;
}

/** ShouldAIUseItem: uses one of the trainer's items if it's worth it (EmitTwoReturnValues ACTION_USE_ITEM; the item
 * goes to gBattleStruct->chosenItem[bank / 2]). */
function ShouldAIUseItem(): boolean {
  const a = G.activeBattler;
  let validMons = 0;
  let shouldUse = false;

  if (SIDE(a) === B_SIDE_PLAYER) return false;

  const { party } = LoadPartyRange(a);
  for (let i = 0; i < PARTY_SIZE; ++i) if (MON_CAN_BATTLE(party[i])) ++validMons;

  const slot = a >> 1; // gActiveBattler / 2
  for (let i = 0; i < 4; ++i) {
    // Spread the items over the team. Quirk: itemsNo - i is unsigned, so once i passes itemsNo the bound wraps
    // (to 0 at i = itemsNo + 1, which skips that slot; to a huge number after that, which never skips).
    if (i > 0 && validMons > 1 && validMons > toU32(G.battleHistory.itemsNo - i + 1)) continue;
    const item = G.battleHistory.trainerItems[i];
    const itemEffects = gItemEffectTable(item);

    if (item === "ITEM_NONE" || itemEffects === null) continue;
    const e = (k: number) => itemEffects[k] ?? 0;

    const itemType = (G.battleStruct.AI_itemType[slot] = GetAI_ItemType(item, itemEffects));
    switch (itemType) {
      case C.AI_ITEM_FULL_RESTORE:
        if (BATTLER_ALIVE(a) && !BATTLER_MAX_HP(a)) shouldUse = fullRestoreLogic();
        break;
      case C.AI_ITEM_HEAL_HP: {
        const paramOffset = toU8(GetItemEffectParamOffset(item, 4, 4));
        if (paramOffset > 0 && BATTLER_ALIVE(a) && !BATTLER_MAX_HP(a)) {
          const mon = G.battleMons[a];
          if (e(paramOffset) !== 0xff && mon.maxHP - mon.hp > e(paramOffset)) shouldUse = true; // won't overheal
          else shouldUse = fullRestoreLogic();
        }
        break;
      }
      case C.AI_ITEM_CURE_CONDITION: {
        const mon = G.battleMons[a];
        const status1 = mon.status1;
        G.battleStruct.AI_itemFlags[slot] = 0;
        if (e(3) & C.ITEM3_SLEEP && status1 & C.STATUS1_SLEEP) {
          G.battleStruct.AI_itemFlags[slot] |= 0x20;
          shouldUse = true;
        }
        // Poison, burn and paralysis are only cured if the mon wouldn't want them (checked as if healthy).
        if (e(3) & C.ITEM3_POISON && status1 & C.STATUS1_PSN_ANY) {
          mon.status1 = 0;
          if (!GoodIdeaToPoisonSelf(a)) {
            G.battleStruct.AI_itemFlags[slot] |= 0x10;
            shouldUse = true;
          }
          mon.status1 = status1;
        }
        if (e(3) & C.ITEM3_BURN && status1 & C.STATUS1_BURN) {
          mon.status1 = 0;
          if (!GoodIdeaToBurnSelf(a)) {
            G.battleStruct.AI_itemFlags[slot] |= 0x8;
            shouldUse = true;
          }
          mon.status1 = status1;
        }
        if (e(3) & C.ITEM3_FREEZE && status1 & C.STATUS1_FREEZE) {
          G.battleStruct.AI_itemFlags[slot] |= 0x4;
          shouldUse = true;
        }
        if (e(3) & C.ITEM3_PARALYSIS && status1 & C.STATUS1_PARALYSIS) {
          mon.status1 = 0;
          if (!GoodIdeaToParalyzeSelf(a)) {
            G.battleStruct.AI_itemFlags[slot] |= 0x2;
            shouldUse = true;
          }
          mon.status1 = status1;
        }
        if (e(3) & C.ITEM3_CONFUSION && mon.status2 & C.STATUS2_CONFUSION) {
          G.battleStruct.AI_itemFlags[slot] |= 0x1;
          shouldUse = true;
        }
        break;
      }
      case C.AI_ITEM_X_STAT:
        G.battleStruct.AI_itemFlags[slot] = 0;
        if (!G.disableStructs[a].isFirstTurn) break; // only on the turn it came in
        if (e(0) & C.ITEM0_X_ATTACK) G.battleStruct.AI_itemFlags[slot] |= 0x1;
        if (e(1) & C.ITEM1_X_DEFEND) G.battleStruct.AI_itemFlags[slot] |= 0x2;
        if (e(1) & C.ITEM1_X_SPEED) G.battleStruct.AI_itemFlags[slot] |= 0x4;
        if (e(2) & C.ITEM2_X_SPATK) {
          if (item !== "ITEM_X_SP_DEF") G.battleStruct.AI_itemFlags[slot] |= 0x8;
          else G.battleStruct.AI_itemFlags[slot] |= 0x10;
        }
        if (e(2) & C.ITEM2_X_ACCURACY) G.battleStruct.AI_itemFlags[slot] |= 0x20;
        if (e(0) & C.ITEM0_HIGH_CRIT) G.battleStruct.AI_itemFlags[slot] |= 0x80;
        shouldUse = true;
        break;
      case C.AI_ITEM_GUARD_SPECS:
        if (G.disableStructs[a].isFirstTurn && G.sideTimers[SIDE(a)].mistTimer === 0) shouldUse = true;
        break;
      case C.AI_ITEM_NOT_RECOGNIZABLE:
        return false;
    }

    if (shouldUse) {
      EmitTwoReturnValues(1, C.ACTION_USE_ITEM, 0);
      G.battleStruct.chosenItem[slot] = item;
      G.battleHistory.trainerItems[i] = "ITEM_NONE";
      G.disableStructs[a].protectUses = 0;
      return shouldUse;
    }
  }
  return false;
}

/** ClearCachedAIData: wipes the AI's per-turn caches. */
export function ClearCachedAIData(): void {
  const ai = G.newBS.ai;
  for (let i = 0; i < G.battlersCount; ++i) {
    ai.calculatedAISwitchings[i] = 0;
    G.newBS.recalculatedBestDoublesKillingScores[i] = 0;
    ai.fightingStyle[i] = 0xff;
    ai.megaPotential[i] = null;
    ai.secondaryEffectDamage[i] = 0xffffffff;

    for (let j = 0; j < G.battlersCount; ++j) {
      ai.strongestMove[i][j] = MOVE_FFFF;
      ai.strongestMoveGoesFirst[i][j] = MOVE_FFFF;
      ai.canKnockOut[i][j] = 0xff;
      ai.can2HKO[i][j] = 0xff;
      ai.onlyBadMovesLeft[i][j] = 0xff;
      ai.shouldFreeChoiceLockWithDynamax[i][j] = false;
      ai.dynamaxPotential[i][j] = false;

      for (let k = 0; k < MAX_MON_MOVES; ++k) {
        ai.damageByMove[i][j][k] = 0xffffffff;
        ai.moveKnocksOut1Hit[i][j][k] = 0xff;
        ai.moveKnocksOut2Hits[i][j][k] = 0xff;
        ai.shouldUseZMove[i][j][k] = 0xff;
      }
    }
  }
}

/** ClearMonCachedDamageCalcs */
export function ClearMonCachedDamageCalcs(): void {
  for (const side of G.newBS.ai.monDamageByMove) for (const mon of side) for (const def of mon) def.fill(0xffffffff);
  for (const side of G.newBS.ai.monMaxDamage) for (const mon of side) mon.fill(0);
}

// ---------- Anti-cheese: re-choosing a move after the player switches or protects ----------
// The battle engine calls these mid-turn; predictTurn doesn't (the scenario doesn't say what the player does).

const NOT_CHEESING = 0;
const CHEESING = 1;
const CHEESING_BY_SWITCHING_OFTEN = 2;

/** RechooseAIMoveAfterSwitchIfNecessary: after the player switches, the AI may pick a new move if it was cheesed. */
export function RechooseAIMoveAfterSwitchIfNecessary(): void {
  // The anti-cheese rechoice is compiled out in Radical Red (no VAR_GAME_DIFFICULTY).
  if (RADICAL_RED()) return;
  if (SIDE(G.bankSwitching) === B_SIDE_PLAYER && BATTLER_ALIVE(G.bankSwitching)) {
    const foe1 = FOE(G.bankSwitching);

    if (BATTLER_ALIVE(foe1) && G.chosenActionByBank[foe1] === C.ACTION_USE_MOVE)
      TryRechooseAIMoveIfPlayerSwitchCheesed(foe1, G.bankSwitching);

    const foe2 = PARTNER(foe1);
    if (IS_DOUBLE_BATTLE() && BATTLER_ALIVE(foe2) && G.chosenActionByBank[foe2] === C.ACTION_USE_MOVE)
      TryRechooseAIMoveIfPlayerSwitchCheesed(foe2, G.bankSwitching);
  }
}

function TryRechooseAIMoveIfPlayerSwitchCheesed(aiBank: number, playerBank: number): void {
  const cheeseType = IsPlayerTryingToCheeseAI(playerBank, aiBank);
  if (cheeseType !== NOT_CHEESING) {
    const allowHostileMove = cheeseType === CHEESING; // only when the player is blatant about it
    PickNewAIMove(aiBank, false, allowHostileMove);
  }
}

function IsPlayerTryingToCheeseWithRepeatedSwitches(playerBank: number): boolean {
  return (
    G.chosenActionByBank[playerBank] === C.ACTION_SWITCH &&
    !(G.statuses3[playerBank] & C.STATUS3_YAWN) && // Yawn is a fair reason to switch
    (G.newBS.ai.switchesInARow[playerBank] >= 3 ||
      G.newBS.ai.secondPreviousMonIn[playerBank] === G.battlerPartyIndexes[playerBank])
  );
}

function IsPlayerTryingToCheeseChoiceLockFirstTurn(aiBank: number): boolean {
  return (
    G.battleResults.battleTurnCounter === 0 &&
    (IsChoiceItemEffectOrAbility(ITEM_EFFECT(aiBank), ABILITY(aiBank)) ||
      (IsZCrystal(ITEM(aiBank)) && !!G.newBS.zMoveData.toBeUsed[aiBank]) ||
      G.chosenMovesByBanks[aiBank] === "MOVE_FAKEOUT")
  );
}

function ShouldPredictRandomPlayerSwitch(playerBank: number): boolean {
  return (
    G.chosenActionByBank[playerBank] === C.ACTION_SWITCH &&
    (!!(G.battleTypeFlags & C.BATTLE_TYPE_FRONTIER) || VarGet(C.VAR_GAME_DIFFICULTY) >= C.OPTIONS_HARD_DIFFICULTY) &&
    !!(G.ai.aiFlags & C.AI_SCRIPT_CHECK_GOOD_MOVE) &&
    G.rng.below(100, GetChanceOfPredictingPlayerNormalSwitch())
  );
}

function IsPlayerTryingToCheeseAI(playerBank: number, aiBank: number): number {
  if (G.ai.aiFlags & C.AI_SCRIPT_CHECK_GOOD_MOVE && IsPlayerInControl(playerBank)) {
    if (
      !(G.battleTypeFlags & C.BATTLE_TYPE_FRONTIER) &&
      VarGet(C.VAR_GAME_DIFFICULTY) >= C.OPTIONS_EXPERT_DIFFICULTY &&
      (IsPlayerTryingToCheeseWithRepeatedSwitches(playerBank) || IsPlayerTryingToCheeseChoiceLockFirstTurn(aiBank))
    )
      return CHEESING;

    if (ShouldPredictRandomPlayerSwitch(playerBank)) return CHEESING_BY_SWITCHING_OFTEN;
  }
  return NOT_CHEESING;
}

/** PickNewAIMove: reruns the move choice for aiBank and keeps it unless the change would be obvious. */
function PickNewAIMove(aiBank: number, allowPursuit: boolean, allowHostileMove: boolean): void {
  const backupAtk = G.bankAttacker;
  const backupDef = G.bankTarget;

  G.bankAttacker = G.activeBattler = aiBank;
  ClearCachedAIData(); // the data was for the old mon
  G.newBS.ai.movePredictions = G.newBS.ai.movePredictions.map((row) => row.map(() => "MOVE_NONE"));
  UpdateBestDoublesKillingMoves();

  BattleAI_SetupAIData(0xf);
  const chosenMovePos = BattleAI_ChooseMoveOrAction();
  if (chosenMovePos < MAX_MON_MOVES) {
    let allow = true;
    const chosenMove = G.battleMons[aiBank].moves[chosenMovePos];
    const moveTarget = GetBaseMoveTarget(chosenMove, aiBank);

    if (!allowPursuit && gBattleMoves(chosenMove).effect === "EFFECT_PURSUIT") allow = false; // too obvious
    else if (!allowHostileMove && (IS_SINGLE_BATTLE() || G.bankTarget !== PARTNER(G.bankAttacker))) {
      // Stay subtle: nothing aimed at the foe that just came in.
      if (moveTarget === C.MOVE_TARGET_SELECTED) allow = false;
      else if (
        moveTarget & (C.MOVE_TARGET_BOTH | C.MOVE_TARGET_ALL | C.MOVE_TARGET_RANDOM) &&
        CountAliveMonsInBattle(C.BATTLE_ALIVE_DEF_SIDE, G.bankAttacker, G.bankTarget) <= 1
      )
        allow = false;
    }

    if (allow) {
      G.battleStruct.chosenMovePositions[aiBank] = chosenMovePos;
      G.chosenMovesByBanks[aiBank] = chosenMove;
      UpdateCurrentTargetByMoveTarget(moveTarget, aiBank);
      G.battleStruct.moveTarget[aiBank] = G.bankTarget;
      G.newBS.zMoveData.toBeUsed[G.activeBattler] = ShouldAIUseZMoveByMoveAndMovePos(aiBank, G.bankTarget, chosenMove, chosenMovePos) ? 1 : 0;
    }
  }

  G.bankAttacker = backupAtk;
  G.bankTarget = backupDef;
}

/** UpdateCurrentTargetByMoveTarget: self-targeting and spread moves get their real target. */
function UpdateCurrentTargetByMoveTarget(moveTarget: number, aiBank: number): void {
  if (moveTarget & C.MOVE_TARGET_USER) {
    G.bankTarget = aiBank;
  } else if (moveTarget & C.MOVE_TARGET_USER_OR_PARTNER) {
    if (SIDE(G.bankTarget) !== SIDE(aiBank)) G.bankTarget = aiBank;
  } else if (moveTarget & C.MOVE_TARGET_BOTH) {
    if (SIDE(aiBank) === B_SIDE_PLAYER) {
      G.bankTarget = GetBattlerAtPosition(C.B_POSITION_OPPONENT_LEFT);
      if (G.absentBattlerFlags & gBitTable(G.bankTarget)) G.bankTarget = GetBattlerAtPosition(C.B_POSITION_OPPONENT_RIGHT);
    } else {
      G.bankTarget = GetBattlerAtPosition(C.B_POSITION_PLAYER_LEFT);
      if (G.absentBattlerFlags & gBitTable(G.bankTarget)) G.bankTarget = GetBattlerAtPosition(C.B_POSITION_PLAYER_RIGHT);
    }
  }
}

/** TryChangeMoveTargetToCounterPlayerProtectCheese: if the player Protects from Fake Out (or a first-turn
 * single-target move) in doubles, the AI hits the other foe instead. */
export function TryChangeMoveTargetToCounterPlayerProtectCheese(): void {
  if (RADICAL_RED()) return; // compiled out (no VAR_GAME_DIFFICULTY)
  const playerBank = G.battleStruct.moveTarget[G.bankAttacker];

  if (
    IS_DOUBLE_BATTLE() &&
    !(G.battleTypeFlags & C.BATTLE_TYPE_FRONTIER) &&
    VarGet(C.VAR_GAME_DIFFICULTY) >= C.OPTIONS_EXPERT_DIFFICULTY &&
    G.ai.aiFlags & C.AI_SCRIPT_CHECK_GOOD_MOVE &&
    SIDE(G.bankAttacker) === B_SIDE_OPPONENT &&
    IsPlayerInControl(playerBank) &&
    ProtectAffects(G.currentMove, G.bankAttacker, playerBank, false)
  ) {
    // Quirk: MOVE_TARGET_SELECTED is 0, so the "other single-target move on turn 1" half never matches.
    if (
      G.currentMove === "MOVE_FAKEOUT" ||
      (G.battleResults.battleTurnCounter === 0 && gBattleMoves(G.currentMove).target & C.MOVE_TARGET_SELECTED)
    ) {
      if (BATTLER_ALIVE(PARTNER(playerBank)) && !TargetFullyImmuneToCurrMove(PARTNER(playerBank)))
        G.battleStruct.moveTarget[G.bankAttacker] = PARTNER(playerBank);
    }
  }
}

/** PickRaidBossRepeatedMove(moveLimitations). Unused by the calculator (raids aren't modelled). */
export function PickRaidBossRepeatedMove(moveLimitations: number): void {
  if (G.battleMons[G.bankAttacker].status2 & C.STATUS2_MULTIPLETURNS) {
    G.battleStruct.moveTarget[G.bankAttacker] = GetMoveTarget(G.currentMove, 0); // same move, maybe a new target
    return;
  }

  if (G.ai.aiFlags > C.AI_SCRIPT_CHECK_BAD_MOVE && (RADICAL_RED() || VarGet(C.VAR_GAME_DIFFICULTY) !== C.OPTIONS_EASY_DIFFICULTY)) {
    PickNewAIMove(G.bankAttacker, true, true);
  } else {
    // Model: the C rerolls AIRandom() & 3 until it hits a usable move, i.e. a uniform pick among them.
    const valid = [0, 1, 2, 3].filter((p) => G.battleMons[G.bankAttacker].moves[p] !== "MOVE_NONE" && !(gBitTable(p) & moveLimitations));
    const curPos = valid[G.rng.choose(valid.map(() => 1 / valid.length))];
    G.battleStruct.chosenMovePositions[G.bankAttacker] = curPos;
    G.currentMove = G.battleMons[G.bankAttacker].moves[curPos];
    G.battleStruct.moveTarget[G.bankAttacker] = GetMoveTarget(G.currentMove, 0);
  }
}

// ---------- The controller (battle_controller_opponent.c) ----------

/** What EmitMoveChosen sent, per battler (the controller's answer; not game state). */
const movesChosen = new Map<number, { movePos: number; target: number }>();
/** Battlers whose controller was asked to choose a move again (EmitChooseMove + MarkBufferBankForExecution). */
const rechooseQueue: number[] = [];
/** gBattleCommunication[bank] == STATE_WAIT_ACTION_CONFIRMED: the battler finished choosing this turn. */
const actionConfirmed = new Set<number>();

function EmitMoveChosen(_bufferId: number, chosenMovePos: number, target: number): void {
  movesChosen.set(G.activeBattler, { movePos: chosenMovePos, target });
  G.emitted = { action: C.ACTION_USE_MOVE, param: chosenMovePos | (target << 8) };
}

/** struct ChooseMoveStruct: the parts OpponentHandleChooseMove reads. */
interface ChooseMoveInfo {
  moves: string[];
  possibleZMoves: boolean[];
  canMegaEvolve: boolean;
  megaVariance: number;
  possibleMaxMoves: boolean[];
}

/** The move menu data the engine sends the controller (EmitChooseMove).
 * TODO(port): move_menu.c, which fills it, isn't in the CFRU sources we have; this is our best reading of it. */
function buildChooseMoveInfo(bank: number): ChooseMoveInfo {
  const moves = [...G.battleMons[bank].moves];
  const zUsable = !G.newBS.zMoveData.used[bank];
  const possibleZMoves = moves.map((m, i) => zUsable && m !== "MOVE_NONE" && CanUseZMove(bank, i, "MOVE_NONE") !== "MOVE_NONE");
  let evo = CanMegaEvolve(bank, false);
  if (evo === null) evo = CanMegaEvolve(bank, true);
  const variance: Record<string, number> = {
    STANDARD: C.MEGA_VARIANT_STANDARD, PRIMAL: C.MEGA_VARIANT_PRIMAL, WISH: C.MEGA_VARIANT_WISH,
    ULTRA_BURST: C.MEGA_VARIANT_ULTRA_BURST,
  };
  const canDynamax = CanDynamax(bank) && !IsDynamaxed(bank);
  return {
    moves,
    possibleZMoves,
    canMegaEvolve: evo !== null && !G.newBS.megaData.done[bank] && !G.newBS.ultraData.done[bank],
    megaVariance: evo ? variance[evo.unknown] : 0,
    possibleMaxMoves: moves.map((m) => canDynamax && m !== "MOVE_NONE"),
  };
}

/** OpponentHandleChooseMove: the AI picks its move, target and gimmick (Z-Move, Mega Evolution, Dynamax). */
export function OpponentHandleChooseMove(): void {
  let chosenMovePos: number;
  const moveInfo = buildChooseMoveInfo(G.activeBattler);
  const difficulty = toU8(VarGet(C.VAR_GAME_DIFFICULTY));

  if (
    G.battleTypeFlags & (C.BATTLE_TYPE_TRAINER | C.BATTLE_TYPE_OAK_TUTORIAL | C.BATTLE_TYPE_SAFARI | C.BATTLE_TYPE_ROAMER) ||
    FlagGet(C.FLAG_SMART_WILD) ||
    (!RADICAL_RED() && difficulty === C.OPTIONS_EXPERT_DIFFICULTY) || // wild Pokémon are smart in expert mode (not in RR)
    G.battleTypeFlags & C.BATTLE_TYPE_SHADOW_WARRIOR ||
    (!(G.battleTypeFlags & C.BATTLE_TYPE_TRAINER) && WildMonIsSmart(G.activeBattler))
    // Not modelled: 6-star raid bosses (IsRaidBattle() && gRaidBattleStars >= 6), RAID_BATTLE_END.
  ) {
    BattleAI_SetupAIData(0xf);
    chosenMovePos = BattleAI_ChooseMoveOrAction();

    switch (chosenMovePos) {
      case C.AI_CHOICE_WATCH:
        EmitTwoReturnValues(1, C.ACTION_WATCHES_CAREFULLY, 0);
        break;
      case C.AI_CHOICE_FLEE:
        EmitTwoReturnValues(1, C.ACTION_RUN, 0);
        break;
      case 6:
        EmitTwoReturnValues(1, 15, G.bankTarget);
        break;
      default: {
        const a = G.activeBattler;
        const chosenMove = moveInfo.moves[chosenMovePos];
        const moveTarget = GetBaseMoveTarget(chosenMove, a);

        if (moveTarget & C.MOVE_TARGET_USER) {
          G.bankTarget = a;
        } else if (moveTarget & C.MOVE_TARGET_USER_OR_PARTNER) {
          if (SIDE(G.bankTarget) !== SIDE(a)) G.bankTarget = a;
        } else if (moveTarget & C.MOVE_TARGET_BOTH) {
          if (SIDE(a) === B_SIDE_PLAYER) {
            G.bankTarget = GetBattlerAtPosition(C.B_POSITION_OPPONENT_LEFT);
            if (G.absentBattlerFlags & gBitTable(G.bankTarget)) G.bankTarget = GetBattlerAtPosition(C.B_POSITION_OPPONENT_RIGHT);
          } else {
            G.bankTarget = GetBattlerAtPosition(C.B_POSITION_PLAYER_LEFT);
            if (G.absentBattlerFlags & gBitTable(G.bankTarget)) G.bankTarget = GetBattlerAtPosition(C.B_POSITION_PLAYER_RIGHT);
          }
        }

        // One gimmick per Pokémon; Z-Moves first (Rayquaza could do all three).
        if (moveInfo.possibleZMoves[chosenMovePos]) {
          let foe = G.bankTarget;
          if (IS_SINGLE_BATTLE()) {
            if (a === G.bankTarget) foe = FOE(a); // use the real foe in the calc
            ClearShouldAIUseZMoveByMoveAndMovePos(a, foe, chosenMovePos); // fresh calc with the foe's prediction
          }
          if (ShouldAIUseZMoveByMoveAndMovePos(a, foe, moveInfo.moves[chosenMovePos], chosenMovePos)) G.newBS.zMoveData.toBeUsed[a] = 1;
        } else if (moveInfo.canMegaEvolve) {
          if (!ShouldAIDelayMegaEvolution(a, G.bankTarget, chosenMove, false, true)) {
            if (moveInfo.megaVariance !== C.MEGA_VARIANT_ULTRA_BURST) G.newBS.megaData.chosen[a] = 1;
            else G.newBS.ultraData.chosen[a] = 1;
          }
        } else if (moveInfo.possibleMaxMoves[chosenMovePos]) {
          if (ShouldAIDynamax(a)) G.newBS.dynamaxData.toBeUsed[a] = true;
        }

        // Recorded now (the engine does it again later) so a partner choosing after this one sees it.
        G.battleStruct.chosenMovePositions[a] = chosenMovePos;
        G.battleStruct.moveTarget[a] = G.bankTarget;
        G.chosenMovesByBanks[a] = chosenMove;
        TryRemovePartnerDoublesKillingScoreComplete(a, G.bankTarget, chosenMove, moveTarget, true);

        EmitMoveChosen(1, chosenMovePos, G.bankTarget);
        TryRechoosePartnerMove(moveInfo.moves[chosenMovePos]);
        break;
      }
    }
  } else {
    // Wild Pokémon that aren't smart pick at random.
    // Model: the C rerolls Random() & 3 until it hits a slot with a move, i.e. a uniform pick among them.
    const valid = [0, 1, 2, 3].filter((p) => moveInfo.moves[p] !== "MOVE_NONE");
    chosenMovePos = valid[G.rng.choose(valid.map(() => 1 / valid.length))];
    const move = moveInfo.moves[chosenMovePos];

    if (GetBaseMoveTarget(move, G.activeBattler) & (C.MOVE_TARGET_USER_OR_PARTNER | C.MOVE_TARGET_USER))
      EmitMoveChosen(1, chosenMovePos, G.activeBattler);
    else if (IS_DOUBLE_BATTLE()) EmitMoveChosen(1, chosenMovePos, GetBattlerAtPosition(G.rng.below(2, 1) ? 2 : 0)); // Random() & 2
    else EmitMoveChosen(1, chosenMovePos, FOE(G.activeBattler));
  }
}

/** TryRechoosePartnerMove: the second AI battler to choose can make its partner re-choose (Helping Hand for a status
 * move or a switch), and Fusion Flare / Bolt makes the partner's other Fusion move worth recalculating. */
function TryRechoosePartnerMove(chosenMove: string): void {
  const a = G.activeBattler;
  const partner = PARTNER(a);
  const speedCalcBank = toU32(SpeedCalc(a));
  const speedCalcPartner = toU32(SpeedCalc(partner));

  // Quirk: the speed tie test masks the position with BIT_SIDE, so on a tie every opponent counts as the second one.
  if (speedCalcBank < speedCalcPartner || (speedCalcBank === speedCalcPartner && (GetBattlerPosition(a) & BIT_SIDE) === C.B_FLANK_RIGHT)) {
    switch (G.chosenMovesByBanks[partner]) {
      case "MOVE_HELPINGHAND":
        if (chosenMove === "MOVE_NONE" || SPLIT(chosenMove) === C.SPLIT_STATUS) {
          G.chosenMovesByBanks[a] = chosenMove;
          ForceCompleteDamageRecalculation(partner);
          rechooseQueue.push(partner);
        }
        break;
    }
  } else if (!IsBankIncapacitated(a) && (chosenMove === "MOVE_FUSIONFLARE" || chosenMove === "MOVE_FUSIONBOLT")) {
    // The partner's matching Fusion move is now twice as strong.
    const foe1 = FOE(a);
    const movePos = toU8(FindMovePositionInMoveset(chosenMove === "MOVE_FUSIONFLARE" ? "MOVE_FUSIONBOLT" : "MOVE_FUSIONFLARE", partner));
    if (movePos < MAX_MON_MOVES) ForceSpecificDamageRecalculation(partner, foe1, movePos);
  }
}

/** ShouldAIChooseAction(position): in doubles the faster AI battler chooses first (better calcs for the second). */
export function ShouldAIChooseAction(position: number): boolean {
  const bank = GetBattlerAtPosition(position);
  const partner = GetBattlerAtPosition(position ^ BIT_FLANK);

  // gBattleStruct->field_91 is the turn's copy of gAbsentBattlerFlags.
  if (G.battleTypeFlags & C.BATTLE_TYPE_MULTI || G.absentBattlerFlags & gBitTable(partner) || actionConfirmed.has(partner))
    return true;

  if (!(G.battleTypeFlags & C.BATTLE_TYPE_LINK) && IS_DOUBLE_BATTLE() && (SIDE(bank) === B_SIDE_OPPONENT || IsMockBattle())) {
    const speedCalcBank = toU32(SpeedCalc(bank));
    const speedCalcPartner = toU32(SpeedCalc(partner));
    if (speedCalcBank > speedCalcPartner) return true;
    else if (speedCalcBank === speedCalcPartner && (position & BIT_FLANK) === C.B_FLANK_LEFT) return true;
  } else if ((position & BIT_FLANK) === C.B_FLANK_LEFT) return true;

  return false;
}

/** OpponentHandleChoosePokemon: who comes in (after a switch decision, or when the battler fainted). Sets
 * gBattleStruct->monToSwitchIntoId[gActiveBattler]. */
export function OpponentHandleChoosePokemon(): void {
  const a = G.activeBattler;
  let chosenMonId: number;
  const side = SIDE(a);

  if (G.battleStruct.switchoutIndex[side] === PARTY_SIZE) {
    const { party, firstId, lastId } = LoadPartyRange(a);
    let battlerIn1: number, battlerIn2: number;

    if (IS_DOUBLE_BATTLE()) {
      battlerIn1 = a; // the one leaving
      battlerIn2 = G.absentBattlerFlags & gBitTable(PARTNER(a)) ? a : PARTNER(battlerIn1);
    } else {
      battlerIn1 = a;
      battlerIn2 = a;
    }

    // Not modelled: gNewBS->inPivotingMove (the pivotTo pick after U-turn / Volt Switch) is treated as false.
    const best = G.newBS.ai.bestMonIdToSwitchInto[a][0];
    if (
      best === PARTY_SIZE ||
      party[best].hp === 0 ||
      best === G.battlerPartyIndexes[battlerIn1] ||
      best === G.battlerPartyIndexes[battlerIn2]
    )
      CalcMostSuitableMonToSwitchInto();

    chosenMonId = GetMostSuitableMonToSwitchInto();

    if (chosenMonId >= PARTY_SIZE || chosenMonId < firstId || chosenMonId >= lastId) {
      // Fall back to the first party member that can battle.
      for (chosenMonId = firstId; chosenMonId < lastId; ++chosenMonId) {
        const m = party[chosenMonId];
        if (
          m.species !== "SPECIES_NONE" &&
          m.hp !== 0 &&
          !m.isEgg &&
          chosenMonId !== G.battlerPartyIndexes[battlerIn1] &&
          chosenMonId !== G.battlerPartyIndexes[battlerIn2]
        )
          break;
      }
    }
  } else {
    chosenMonId = G.battleStruct.switchoutIndex[side];
    G.battleStruct.switchoutIndex[side] = PARTY_SIZE;
  }

  RemoveBestMonToSwitchInto(a);
  G.battleStruct.monToSwitchIntoId[a] = chosenMonId;
  // EmitChosenMonReturnValue(1, chosenMonId, 0)
  TryRechoosePartnerMove("MOVE_NONE");
}

// ---------- One turn, and its odds ----------

/** One AI battler's whole choice (action, then who comes in or which move), recorded like the engine does. */
function chooseForBattler(bank: number): AiChoice {
  G.activeBattler = bank;
  AI_TrySwitchOrUseItem();
  let choice: AiChoice;

  if (lastActionDecision === "switch") {
    G.chosenActionByBank[bank] = C.ACTION_SWITCH;
    G.activeBattler = bank;
    OpponentHandleChoosePokemon(); // the engine asks right away who comes in
    // CFRU has no "all moves bad" switch: every switch comes from ShouldSwitch.
    choice = { kind: "switch", partyIndex: G.battleStruct.monToSwitchIntoId[bank], reason: "switch check" };
  } else if (lastActionDecision === "item") {
    G.chosenActionByBank[bank] = C.ACTION_USE_ITEM;
    choice = { kind: "item", item: G.battleStruct.chosenItem[bank >> 1] };
  } else {
    G.chosenActionByBank[bank] = C.ACTION_USE_MOVE;
    choice = runChooseMove(bank);
  }
  actionConfirmed.add(bank);
  return choice;
}

function runChooseMove(bank: number): AiChoice {
  G.activeBattler = bank;
  movesChosen.delete(bank);
  OpponentHandleChooseMove();
  const chosen = movesChosen.get(bank);
  if (!chosen) {
    // TODO(port): watch / flee (asked only by the roamer and Safari scripts) have no AiChoice; shown as slot 0.
    return { kind: "move", moveIndex: 0, move: G.battleMons[bank].moves[0], target: G.bankTarget };
  }
  return { kind: "move", moveIndex: chosen.movePos, move: G.battleMons[bank].moves[chosen.movePos], target: chosen.target };
}

/**
 * The AI battler's whole decision for this turn. In doubles its partner chooses first when it is faster
 * (ShouldAIChooseAction), and after it only when that can still change its move (the Helping Hand re-choose).
 */
export function aiTurn(aiBattler: number): AiChoice {
  movesChosen.clear();
  rechooseQueue.length = 0;
  actionConfirmed.clear();
  scoreLogs.clear();

  // The AI struct still holds the flags of the last BattleAI_SetupAIData (ShouldAIUseItem / ShouldSwitch read them).
  G.activeBattler = aiBattler;
  G.ai.aiFlags = GetAIFlags();

  const side = SIDE(aiBattler);
  const pending = [side, side | BIT_FLANK].filter(
    (b) => b === aiBattler || (b < G.battlersCount && !(G.absentBattlerFlags & gBitTable(b)) && BATTLER_ALIVE(b)),
  );
  let result: AiChoice | null = null;

  while (pending.length > 0) {
    let k = pending.findIndex((b) => ShouldAIChooseAction(GetBattlerPosition(b)));
    if (k < 0) k = 0; // can't happen: of two partners one always goes
    const bank = pending[k];

    // Once ours has chosen, the partner can only change that through the Helping Hand re-choose.
    if (bank !== aiBattler && result !== null && G.chosenMovesByBanks[aiBattler] !== "MOVE_HELPINGHAND") break;

    const choice = chooseForBattler(bank);
    pending.splice(k, 1);
    if (bank === aiBattler) result = choice;

    // A re-choose request reruns that battler's move choice; only ours matters for the prediction.
    while (rechooseQueue.length > 0) {
      const again = rechooseQueue.shift()!;
      if (again === aiBattler && result !== null && result.kind === "move") result = runChooseMove(aiBattler);
    }
  }

  return result ?? chooseForBattler(aiBattler);
}

/** The scores and damage behind the battler's last move choice (for the UI), or null if it didn't pick a move. */
function lastMoveScores(aiBattler: number, choice: AiChoice): { scores: number[]; dmg: number[] } | null {
  if (choice.kind !== "move") return null;
  const log = scoreLogs.get(aiBattler);
  if (!log) return null;
  const target = log.chosenTarget;
  const scores = log.byTarget.get(target);
  if (!scores) return null;
  const dmg = G.battleMons[aiBattler].moves.map((move) => {
    if (move === "MOVE_NONE" || SPLIT(move) === C.SPLIT_STATUS || target === aiBattler) return 0;
    return GetFinalAIMoveDamage(move, aiBattler, target, 1, null);
  });
  return { scores, dmg };
}

const choiceKey = (c: AiChoice) =>
  c.kind === "move" ? `m${c.moveIndex}:${c.target}` : c.kind === "switch" ? `s${c.partyIndex}:${c.reason}` : `i${c.item}`;

/** Predicts the AI's turn. `build` must return a fresh state each call (the AI changes it as it thinks). */
export function predictTurn(build: () => BattleState, aiBattler: number, budget: Budget = {}): TurnPrediction {
  const { outcomes: runs, exact } = Rng.enumerate((rng) => {
    const s = build();
    s.rng = rng;
    setState(s);
    const choice = aiTurn(aiBattler);
    return { choice, move: lastMoveScores(aiBattler, choice) };
  }, budget);

  const totals = new Map<string, { choice: AiChoice; p: number }>();
  const first = build();
  const moveScores: MoveScoreStats[] = first.battleMons[aiBattler].moves.map((move) => ({
    move, scores: new Map(), simulatedDmg: 0,
  }));
  for (const { result, p } of runs) {
    const k = choiceKey(result.choice);
    const t = totals.get(k);
    if (t) t.p += p;
    else totals.set(k, { choice: result.choice, p });
    if (result.move) {
      result.move.scores.forEach((sc, i) => moveScores[i].scores.set(sc, (moveScores[i].scores.get(sc) ?? 0) + p));
      result.move.dmg.forEach((d, i) => (moveScores[i].simulatedDmg = Math.max(moveScores[i].simulatedDmg, d)));
    }
  }
  return {
    choices: [...totals.values()].sort((a, b) => b.p - a.p),
    moveScores,
    method: exact ? "exact" : "sampled",
    runs: runs.length,
  };
}

/**
 * Who the AI sends in when the Pokémon in this slot faints (OpponentHandleChoosePokemon). Returns each party index
 * with its odds; an empty list means the trainer has no one left.
 */
export function predictReplacement(build: () => BattleState, aiBattler: number, budget: Budget = {}): { partyIndex: number; p: number }[] {
  const { outcomes } = Rng.enumerate((rng) => {
    const s = build();
    s.rng = rng;
    setState(s);
    movesChosen.clear();
    rechooseQueue.length = 0;
    actionConfirmed.clear();

    const a = aiBattler;
    G.battleMons[a].hp = 0;
    const party = SIDE(a) === B_SIDE_PLAYER ? G.playerParty : G.enemyParty;
    const slot = G.battlerPartyIndexes[a];
    if (party[slot]) party[slot].hp = 0;
    G.activeBattler = a;
    G.ai.aiFlags = GetAIFlags(); // left over from the last setup, as in aiTurn
    OpponentHandleChoosePokemon();
    const id = G.battleStruct.monToSwitchIntoId[a];
    const mon = party[id];
    // When this trainer's own slots (0-2 or 3-5 in a two-trainer battle) have no one left, the fallback loop runs off
    // the end and lands on the first slot past the range, the partner's. The game never gets there: it doesn't ask a
    // trainer with no Pokémon left for a replacement, so that battler stays empty.
    const { firstId, lastId } = LoadPartyRange(a);
    return id >= firstId && id < lastId && mon && MON_CAN_BATTLE(mon) ? id : PARTY_SIZE;
  }, budget);

  const totals = new Map<number, number>();
  for (const { result, p } of outcomes) if (result !== PARTY_SIZE) totals.set(result, (totals.get(result) ?? 0) + p);
  return [...totals].map(([partyIndex, p]) => ({ partyIndex, p })).sort((x, y) => y.p - x.p);
}
