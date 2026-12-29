// The battle state the Emerald Kaizo AI reads: the parts of pokeemerald's globals (gBattleMons, gDisableStructs,
// gSideStatuses, BattleHistory, AI_ThinkingStruct...) its AI code touches. One state per AI run; G is the current one.

import { Rng } from "../../../ai/rng.ts";
import type { Lazy } from "./lazy.ts";

export const MAX_MON_MOVES = 4;
export const PARTY_SIZE = 6;
export const MAX_BATTLERS_COUNT = 4;
export const B_SIDE_PLAYER = 0;
export const B_SIDE_OPPONENT = 1;
export const BIT_SIDE = 1;
export const BIT_FLANK = 2;

export const GET_BATTLER_SIDE = (b: number): number => b & BIT_SIDE;
export const BATTLE_OPPOSITE = (b: number): number => b ^ BIT_SIDE;
export const BATTLE_PARTNER = (b: number): number => b ^ BIT_FLANK;
export const gBitTable = (i: number): number => 1 << i;

/** s8 / u8 wrap-around. */
export const toS8 = (x: number): number => ((x & 0xff) ^ 0x80) - 0x80;
export const toU8 = (x: number): number => x & 0xff;
/** C integer division (truncates toward zero). */
export const div = (a: number, b: number): number => Math.trunc(a / b);

export interface Stats6 { hp: number; atk: number; def: number; spa: number; spd: number; spe: number }

/** struct BattlePokemon (the fields the AI reads). */
export interface BattleMon {
  species: string;
  attack: number;
  defense: number;
  speed: number;
  spAttack: number;
  spDefense: number;
  moves: string[];
  pp: number[];
  /** 0..12, 6 = neutral: [hp, atk, def, spe, spa, spd, acc, eva] (STAT_ATK = 1...). */
  statStages: number[];
  ability: string;
  types: [number, number];
  hp: number;
  maxHP: number;
  level: number;
  item: string;
  status1: number;
  status2: number;
  /** GetGenderFromSpeciesAndPersonality: MON_MALE / MON_FEMALE / MON_GENDERLESS. */
  gender: number;
  friendship: number;
}

/** A party Pokémon (struct Pokemon, as GetMonData reads it). */
export interface PartyMon {
  species: string;
  level: number;
  hp: number;
  maxHP: number;
  stats: Stats6;
  moves: string[];
  pp: number[];
  /** 0 or 1 (the ability slot). */
  abilityNum: number;
  ability: string;
  item: string;
  status: number;
  gender: number;
  friendship: number;
}

export interface DisableStruct {
  disabledMove: string;
  encoredMove: string;
  encoreTimer: number;
  tauntTimer: number;
  /** 2 on the turn the Pokémon came in (counts down at the end of the turn). */
  isFirstTurn: number;
  stockpileCounter: number;
  protectUses: number;
  perishSongTimer: number;
}

export interface BattleHistory {
  usedMoves: string[][];
  abilities: string[];
  /** The hold effect the AI saw each battler's item have (a number, as the game stores it). */
  itemEffects: number[];
  trainerItems: string[];
  itemsNo: number;
}

/** AI_ThinkingStruct. funcResult can be a value not drawn yet (see lazy.ts). */
export interface AiThinking {
  aiState: number;
  movesetIndex: number;
  moveConsidered: string;
  score: number[];
  funcResult: number | Lazy;
  aiFlags: number;
  aiAction: number;
  aiLogicId: number;
}

export interface BattleState {
  battleMons: BattleMon[];
  battlersCount: number;
  absentBattlerFlags: number;
  battleTypeFlags: number;
  /** gBattleResults.battleTurnCounter: 0 on the first turn. */
  battleTurnCounter: number;
  statuses3: number[];
  disableStructs: DisableStruct[];
  helpingHand: boolean[];
  sideStatuses: number[];
  mistTimers: number[];
  battleWeather: number;
  lastMoves: string[];
  lastLandedMoves: string[];
  lastHitBy: number[];
  battlerPartyIndexes: number[];
  playerParty: PartyMon[];
  enemyParty: PartyMon[];
  monToSwitchIntoId: number[];
  AI_monToSwitchIntoId: number[];
  choicedMove: string[];
  usedHeldItems: string[];
  /** RESOURCE_FLAG_FLASH_FIRE per battler. */
  flashFire: boolean[];
  /** FLAG_BADGE01_GET..08: the player's badges (boosts in the damage formula and speed). */
  badges: boolean[];
  history: BattleHistory;
  ai: AiThinking;
  /** simulatedRNG per move slot for the current BattleAI_SetupAIData (each a set of possible values, see lazy.ts). */
  rolls: number[][];
  /** gRandomTurnNumber: the part of 0..65535 it can still be. */
  randomTurn: [number, number];
  /** BattleAI_ChooseMoveOrAction's chosen item, per side position (chosenItem[battler / 2]). */
  chosenItem: string[];
  currentMove: string;
  battleMoveDamage: number;
  battlerTarget: number;
  battlerAttacker: number;
  activeBattler: number;
  battlerAI: number;
  trainerA: string;
  trainerB: string;
  rng: Rng;
}

export let G: BattleState;
export function setState(s: BattleState): void {
  G = s;
}

export const emptyDisable = (): DisableStruct => ({
  disabledMove: "MOVE_NONE", encoredMove: "MOVE_NONE", encoreTimer: 0, tauntTimer: 0, isFirstTurn: 0,
  stockpileCounter: 0, protectUses: 0, perishSongTimer: 0,
});

export const emptyBattleMon = (): BattleMon => ({
  species: "SPECIES_NONE", attack: 0, defense: 0, speed: 0, spAttack: 0, spDefense: 0,
  moves: ["MOVE_NONE", "MOVE_NONE", "MOVE_NONE", "MOVE_NONE"], pp: [0, 0, 0, 0], statStages: [6, 6, 6, 6, 6, 6, 6, 6],
  ability: "", types: [0, 0], hp: 0, maxHP: 0, level: 0, item: "ITEM_NONE", status1: 0, status2: 0, gender: 0,
  friendship: 0,
});

export const emptyPartyMon = (): PartyMon => ({
  species: "SPECIES_NONE", level: 0, hp: 0, maxHP: 0, stats: { hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0 },
  moves: ["MOVE_NONE", "MOVE_NONE", "MOVE_NONE", "MOVE_NONE"], pp: [0, 0, 0, 0], abilityNum: 0, ability: "",
  item: "ITEM_NONE", status: 0, gender: 0, friendship: 0,
});

export function emptyState(): BattleState {
  const four = <T>(f: () => T): T[] => [f(), f(), f(), f()];
  return {
    battleMons: four(emptyBattleMon), battlersCount: 2, absentBattlerFlags: 0, battleTypeFlags: 0, battleTurnCounter: 0,
    statuses3: [0, 0, 0, 0], disableStructs: four(emptyDisable), helpingHand: [false, false, false, false],
    sideStatuses: [0, 0], mistTimers: [0, 0], battleWeather: 0, lastMoves: four(() => "MOVE_NONE"),
    lastLandedMoves: four(() => "MOVE_NONE"), lastHitBy: [0xff, 0xff, 0xff, 0xff], battlerPartyIndexes: [0, 0, 0, 0],
    playerParty: [], enemyParty: [], monToSwitchIntoId: [PARTY_SIZE, PARTY_SIZE, PARTY_SIZE, PARTY_SIZE],
    AI_monToSwitchIntoId: [PARTY_SIZE, PARTY_SIZE, PARTY_SIZE, PARTY_SIZE], choicedMove: four(() => "MOVE_NONE"),
    usedHeldItems: four(() => "ITEM_NONE"), flashFire: [false, false, false, false],
    badges: [false, false, false, false, false, false, false, false],
    history: {
      usedMoves: four(() => ["MOVE_NONE", "MOVE_NONE", "MOVE_NONE", "MOVE_NONE"]), abilities: four(() => ""),
      itemEffects: [0, 0, 0, 0], trainerItems: ["ITEM_NONE", "ITEM_NONE", "ITEM_NONE", "ITEM_NONE"], itemsNo: 0,
    },
    ai: { aiState: 0, movesetIndex: 0, moveConsidered: "MOVE_NONE", score: [0, 0, 0, 0], funcResult: 0, aiFlags: 0, aiAction: 0, aiLogicId: 0 },
    rolls: four(() => []), randomTurn: [0, 65536], chosenItem: ["ITEM_NONE", "ITEM_NONE"], currentMove: "MOVE_NONE",
    battleMoveDamage: 0, battlerTarget: 0, battlerAttacker: 0, activeBattler: 1, battlerAI: 1, trainerA: "", trainerB: "",
    rng: new Rng(),
  };
}
