// The battle state the Platinum Kaizo AI reads: the parts of pokeplatinum's BattleContext (battleMons, side and field
// conditions, movePrevByBattler, moveHit...) and AIContext (scores, calcTemp, the AI's memory of the player's
// Pokémon, the trainer's items) that trainer_ai.c touches. Moves, abilities, items and types are the game's numbers
// (the hack keeps vanilla's ids; data.ts maps the data module's names). One state per AI run; G is the current one.

import { Rng } from "../../../ai/rng.ts";
import type { Lazy } from "./lazy.ts";

export const LEARNED_MOVES_MAX = 4;
export const MAX_BATTLERS = 4;
export const PARTY_SIZE = 6;
/** aiSwitchedPartySlot's "none" / "use the post-KO logic" value. */
export const NO_SLOT = 6;

/** C integer division (truncates toward zero). */
export const div = (a: number, b: number): number => Math.trunc(a / b);
export const toS8 = (x: number): number => ((x & 0xff) ^ 0x80) - 0x80;
export const u8 = (x: number): number => x & 0xff;
export const u16 = (x: number): number => x & 0xffff;

export interface Stats6 { hp: number; atk: number; def: number; spa: number; spd: number; spe: number }

/** BattleMon.moveEffectsData: the counters the AI reads. */
export interface MoveEffectsData {
  disabledMove: number;
  disabledTurns: number;
  encoredMove: number;
  encoredTurns: number;
  tauntedTurns: number;
  stockpileCount: number;
  protectSuccessTurns: number;
  /** totalTurns when the Pokémon came in (+1 after a mid-battle switch-in; see scenario.ts). */
  fakeOutTurnNumber: number;
  slowStartTurnNumber: number;
  lastResortCount: number;
  flashFire: boolean;
  embargoTurns: number;
  magnetRiseTurns: number;
  healBlockTurns: number;
  perishSongTurns: number;
  choiceLockedMove: number;
  canUnburden: boolean;
}

/** struct BattleMon (the fields the AI and its damage estimate read). */
export interface BattleMon {
  species: string;
  speciesId: number;
  moves: number[];
  ppCur: number[];
  /** BATTLE_STAT_HP..EVASION, 0..12, 6 = neutral. */
  statBoosts: number[];
  attack: number;
  defense: number;
  speed: number;
  spAttack: number;
  spDefense: number;
  ivs: Stats6;
  ability: number;
  heldItem: number;
  type1: number;
  type2: number;
  curHP: number;
  maxHP: number;
  level: number;
  friendship: number;
  /** GENDER_MALE / GENDER_FEMALE / GENDER_NONE. */
  gender: number;
  /** Hectograms (Low Kick / Grass Knot). */
  weight: number;
  status: number;
  statusVolatile: number;
  moveEffectsMask: number;
  moveEffectsData: MoveEffectsData;
}

/** A party Pokémon (Pokemon_GetValue). */
export interface PartyMon {
  species: string;
  speciesId: number;
  level: number;
  hp: number;
  maxHP: number;
  stats: Stats6;
  ivs: Stats6;
  moves: number[];
  pp: number[];
  maxPP: number[];
  ability: number;
  heldItem: number;
  status: number;
  type1: number;
  type2: number;
  gender: number;
  friendship: number;
}

/** AIContext (trainer_ai.c's AI_CONTEXT). calcTemp can be a value not drawn yet (lazy.ts). */
export interface AiContext {
  moveSlot: number;
  move: number;
  moveScore: number[];
  calcTemp: number | Lazy;
  thinkingMask: number;
  stateFlags: number;
  attacker: number;
  defender: number;
  /** The AI's memory of each battler: moves seen, ability and held item announced (0 = unknown). */
  battlerMoves: number[][];
  battlerAbilities: number[];
  battlerHeldItems: number[];
  /** The bag, per AI battler position (battler >> 1), and its count at battle start. */
  trainerItems: number[][];
  trainerItemCounts: number[];
  selectedTarget: number[];
  usedItem: number[];
  usedItemType: number[];
  usedItemCondition: number[];
  /** moveDamageRolls, each as the set of values it can still be (lazy.ts). */
  rolls: number[][];
}

export interface BattleState {
  battleMons: BattleMon[];
  battleType: number;
  /** BattleSystem_GetMaxBattlers: 2 in singles, 4 in doubles. */
  maxBattlers: number;
  /** battleCtx->totalTurns: Scenario.battleTurn, passed through. */
  totalTurns: number;
  sideConditionsMask: number[];
  spikesLayers: number[];
  toxicSpikesLayers: number[];
  fieldConditionsMask: number;
  movePrevByBattler: number[];
  moveHit: number[];
  moveHitBattler: number[];
  moveProtect: number[];
  recycleItem: number[];
  /** Party slot of each battler on the field, within its own party (partyOf). */
  selectedPartySlot: number[];
  aiSwitchedPartySlot: number[];
  battlersSwitchingMask: number;
  /** Each battler's party (shared by both battlers of a side unless that side has two trainers) and where its slots
   *  start in the Scenario's party list. */
  parties: PartyMon[][];
  partyBase: number[];
  /** The trainer's AI flags per battler (battleSys->trainers[battler].header.aiMask). */
  trainerAiMask: number[];
  /** battleCtx->monSpeedValues: the last speeds BattleSystem_CompareBattlerSpeed wrote (-1 = not yet this run). */
  monSpeedValues: number[];
  /** Whether each battler's speedRand passes its Quick Claw check this turn, once drawn (undefined = not yet). */
  quickClaw: (boolean | undefined)[];
  ai: AiContext;
  rng: Rng;
}

export let G: BattleState;
export function setState(s: BattleState): void {
  G = s;
}

export const emptyEffects = (): MoveEffectsData => ({
  disabledMove: 0, disabledTurns: 0, encoredMove: 0, encoredTurns: 0, tauntedTurns: 0, stockpileCount: 0,
  protectSuccessTurns: 0, fakeOutTurnNumber: 0, slowStartTurnNumber: 0, lastResortCount: 0, flashFire: false,
  embargoTurns: 0, magnetRiseTurns: 0, healBlockTurns: 0, perishSongTurns: 0, choiceLockedMove: 0, canUnburden: false,
});

const ZERO6 = (): Stats6 => ({ hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0 });

export const emptyBattleMon = (): BattleMon => ({
  species: "SPECIES_NONE", speciesId: 0, moves: [0, 0, 0, 0], ppCur: [0, 0, 0, 0], statBoosts: [6, 6, 6, 6, 6, 6, 6, 6],
  attack: 0, defense: 0, speed: 0, spAttack: 0, spDefense: 0, ivs: ZERO6(), ability: 0, heldItem: 0, type1: 0, type2: 0,
  curHP: 0, maxHP: 0, level: 0, friendship: 0, gender: 2, weight: 0, status: 0, statusVolatile: 0, moveEffectsMask: 0,
  moveEffectsData: emptyEffects(),
});

export function emptyState(): BattleState {
  const four = <T>(f: () => T): T[] => [f(), f(), f(), f()];
  return {
    battleMons: four(emptyBattleMon), battleType: 1, maxBattlers: 2, totalTurns: 0, sideConditionsMask: [0, 0],
    spikesLayers: [0, 0], toxicSpikesLayers: [0, 0], fieldConditionsMask: 0, movePrevByBattler: [0, 0, 0, 0],
    moveHit: [0, 0, 0, 0], moveHitBattler: [0xff, 0xff, 0xff, 0xff], moveProtect: [0, 0, 0, 0], recycleItem: [0, 0, 0, 0],
    selectedPartySlot: [0, 0, 0, 0], aiSwitchedPartySlot: [NO_SLOT, NO_SLOT, NO_SLOT, NO_SLOT], battlersSwitchingMask: 0,
    parties: [[], [], [], []], partyBase: [0, 0, 0, 0], trainerAiMask: [0, 0, 0, 0], monSpeedValues: [-1, -1, -1, -1],
    quickClaw: [undefined, undefined, undefined, undefined],
    ai: {
      moveSlot: 0, move: 0, moveScore: [0, 0, 0, 0], calcTemp: 0, thinkingMask: 0, stateFlags: 0, attacker: 1, defender: 0,
      battlerMoves: four(() => [0, 0, 0, 0]), battlerAbilities: [0, 0, 0, 0], battlerHeldItems: [0, 0, 0, 0],
      trainerItems: [[0, 0, 0, 0], [0, 0, 0, 0]], trainerItemCounts: [0, 0], selectedTarget: [0, 0, 0, 0],
      usedItem: [0, 0], usedItemType: [0, 0], usedItemCondition: [0, 0], rolls: four(() => []),
    },
    rng: new Rng(),
  };
}

/** BattleSystem_GetPartner: the battler itself in singles. */
export const partnerOf = (b: number): number => (G.battleType & 2 ? b ^ 2 : b);
export const sideOf = (b: number): number => b & 1;
