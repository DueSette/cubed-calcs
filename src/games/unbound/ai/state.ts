// The battle state Pokémon Unbound's AI reads and writes: Complete Fire Red Upgrade's globals (include/battle.h,
// include/pokemon.h, include/new/ram_locs*.h), mirrored with the C field names so the port reads like the C:
//   gBattleMons[b].status1 & STATUS1_SLEEP     →  G.battleMons[b].status1 & C.STATUS1_SLEEP
//   gNewBS->ai.strongestMove[a][d]             →  G.newBS.ai.strongestMove[a][d]
//   gSideTimers[SIDE(b)].srAmount              →  G.sideTimers[SIDE(b)].srAmount
// Battler ids ("banks") follow the game: 0 player left, 1 opponent left, 2 player right, 3 opponent right.
// Ids that the game keeps as numbers are strings here (moves "MOVE_TACKLE", abilities "ABILITY_LEVITATE", items
// "ITEM_LEFTOVERS", species "SPECIES_SWAMPERT", move effects "EFFECT_HIT", hold effects "HOLD_EFFECT_LEFTOVERS");
// types are names ("Fire", "Mystery"). Everything else (status bits, flags, targets, splits...) is a number from C.
// See PORTING.md for the rules.

import constants from "../../../../data-source/generated/unbound-ai/constants.json" with { type: "json" };
import type { Rng } from "../../../ai/rng.ts";
import { cfruGame } from "../../cfru/data.ts";

/** Numeric #defines and enum values from CFRU's headers (scripts/build-unbound-ai-data.mjs). */
export const C = constants as typeof constants & Record<string, number>;

/**
 * Radical Red's build of CFRU instead of Unbound's (src/games/cfru/data.ts). Radical Red isn't built with UNBOUND (nor
 * with Unbound's VAR_GAME_DIFFICULTY), has FROSTBITE on, and its AI differs from CFRU's in places; those differences
 * are per rr-calc (github.com/kvarflow/rr-calc @ b40777d, MIT: src/js/trainer_ai.js, checked by its author against
 * the decompiled ROM). Read it inside functions only (the game is installed before any AI code runs).
 */
export function RADICAL_RED(): boolean {
  return cfruGame === "radicalred";
}

export const MAX_BATTLERS_COUNT = 4;
export const MAX_MON_MOVES = 4;
export const PARTY_SIZE = 6;
export const NUM_BATTLE_SIDES = 2;
export const B_SIDE_PLAYER = 0;
export const B_SIDE_OPPONENT = 1;
export const BIT_SIDE = 1;
export const BIT_FLANK = 2;
/** STAT_* ids (include/constants/pokemon.h). statStages[] is indexed by stat - 1 (see STAT_STAGE). */
export const STAT_HP = 0, STAT_ATK = 1, STAT_DEF = 2, STAT_SPEED = 3, STAT_SPATK = 4, STAT_SPDEF = 5,
  STAT_ACC = 6, STAT_EVASION = 7;
export const STAT_STAGE_MIN = 0, STAT_STAGE_MAX = 12, DEFAULT_STAT_STAGE = 6;

// ---------- Ids that are numbers in the game ----------

/** TYPE_* number → the type name the data uses. Index = the game's type id. */
export const TYPE_NAMES: readonly string[] = [
  "Normal", "Fighting", "Flying", "Poison", "Ground", "Rock", "Bug", "Ghost", "Steel", "Mystery", "Fire", "Water",
  "Grass", "Electric", "Psychic", "Ice", "Dragon", "Dark", "", "Roostless", "Blank", "", "", "Fairy",
];
/** The type's game id (for the few places the C does arithmetic with types, e.g. Hidden Power, Judgment). */
export const typeId = (name: string) => TYPE_NAMES.indexOf(name);
/** IS_BLANK_TYPE */
export const IS_BLANK_TYPE = (type: string) => type === "Mystery" || type === "Roostless" || type === "Blank";

/** The move value 0xFFFF. The C uses it for several things that are all the same number, so they are one string
 * here: MOVE_PREDICTION_SWITCH (a move prediction meaning "will switch"), the "not calculated" value of the
 * strongestMove caches, and the "no particular move" argument some functions take (ShouldRecover(..., 0xFFFF)). */
export const MOVE_FFFF = "0xFFFF";
export const MOVE_PREDICTION_SWITCH = MOVE_FFFF;
export const MOVE_UNCALCULATED = MOVE_FFFF;

// ---------- Structs ----------

/** struct BattlePokemon (gBattleMons). */
export interface BattlePokemon {
  species: string;
  attack: number;
  defense: number;
  speed: number;
  spAttack: number;
  spDefense: number;
  moves: string[]; // 4, "MOVE_NONE" for empty
  hpIV: number;
  attackIV: number;
  defenseIV: number;
  speedIV: number;
  spAttackIV: number;
  spDefenseIV: number;
  isEgg: boolean;
  altAbility: boolean;
  type3: string;
  /** 7 entries, indexed by STAT_ATK - 1 .. STAT_EVASION - 1; 6 = no change. Use STAT_STAGE(bank, stat). */
  statStages: number[];
  ability: string;
  type1: string;
  type2: string;
  pp: number[]; // 4
  hp: number;
  level: number;
  friendship: number;
  maxHP: number;
  item: string;
  ppBonuses: number;
  experience: number;
  personality: number;
  status1: number;
  status2: number;
  otId: number;
}

/** struct Pokemon (party members; CFRU reads its fields directly: party[i].hp, mon->species, mon->condition). */
export interface Pokemon {
  personality: number;
  otid: number;
  backupSpecies: string;
  species: string;
  item: string;
  experience: number;
  ppBonuses: number;
  friendship: number;
  pokeball: number;
  moves: string[]; // 4
  pp: number[]; // 4
  hpEv: number;
  atkEv: number;
  defEv: number;
  spdEv: number;
  spAtkEv: number;
  spDefEv: number;
  gigantamax: boolean;
  hpIV: number;
  attackIV: number;
  defenseIV: number;
  speedIV: number;
  spAttackIV: number;
  spDefenseIV: number;
  isEgg: boolean;
  hiddenAbility: boolean;
  /** status1 bits (MON_DATA_STATUS). */
  condition: number;
  level: number;
  hp: number;
  maxHP: number;
  attack: number;
  defense: number;
  speed: number;
  spAttack: number;
  spDefense: number;
  /** Not in the game: the nature (CalculateMonStats needs it; the game derives it from the personality). */
  nature: string;
  /** Not in the game: an ability the scenario gives that isn't one of the species' slots. GetMonAbility returns it
   * while species === forcedAbilitySpecies (so a temporary Mega Evolution still gets the Mega's ability). */
  forcedAbility?: string;
  forcedAbilitySpecies?: string;
}

/** struct DisableStruct */
export interface DisableStruct {
  transformedMonPersonality: number;
  disabledMove: string;
  encoredMove: string;
  protectUses: number;
  stockpileCounter: number;
  substituteHP: number;
  disableTimer1: number;
  disableTimer2: number;
  encoredMovePos: number;
  encoreTimer: number;
  encoreTimerStartValue: number;
  perishSongTimer: number;
  perishSongTimerStartValue: number;
  furyCutterCounter: number;
  rolloutTimer: number;
  rolloutTimerStartValue: number;
  chargeTimer: number;
  chargeTimerStartValue: number;
  tauntTimer: number;
  tauntTimer2: number;
  bankPreventingEscape: number;
  bankWithSureHit: number;
  /** 2 = switched in this turn, 1 = first turn out, 0 later (as the game counts it down). */
  isFirstTurn: number;
  truantCounter: number;
  truantSwitchInHack: number;
  mimickedMoves: number;
  rechargeTimer: number;
}

/** struct ProtectStruct */
export interface ProtectStruct {
  protected: number;
  endured: number;
  onlyStruggle: number;
  helpingHand: number;
  bounceMove: number;
  stealMove: number;
  prlzImmobility: number;
  confusionSelfDmg: number;
  targetNotAffected: number;
  chargingTurn: number;
  fleeFlag: number;
  usedImprisonedMove: number;
  loveImmobility: number;
  usedDisabledMove: number;
  usedTauntedMove: number;
  flinchImmobility: number;
  notFirstStrike: number;
  obstruct: number;
  KingsShield: number;
  SpikyShield: number;
  BanefulBunker: number;
  enduredSturdy: number;
  physicalDmg: number;
  specialDmg: number;
  physicalBank: number;
  specialBank: number;
}

/** struct SpecialStatus */
export interface SpecialStatus {
  statLowered: number;
  lightningRodRedirected: number;
  intimidatedPoke: number;
  traced: number;
  ppNotAffectedByPressure: number;
  focusBanded: number;
  moveturnLostHP: number;
  moveturnLostHP_physical: number;
  moveturnLostHP_special: number;
  moveturnPhysicalBank: number;
  moveturnSpecialBank: number;
}

/** struct SideTimer */
export interface SideTimer {
  reflectTimer: number;
  reflectBank: number;
  lightscreenTimer: number;
  lightscreenBank: number;
  mistTimer: number;
  mistBank: number;
  safeguardTimer: number;
  safeguardBank: number;
  followmeTimer: number;
  followmeTarget: number;
  spikesAmount: number;
  tspikesAmount: number;
  srAmount: number;
  stickyWeb: number;
  steelsurge: number;
  stickyWebBank: number;
}

/** struct WishFutureKnock */
export interface WishFutureKnock {
  futureSightCounter: number[];
  futureSightAttacker: number[];
  futureSightPartyIndex: number[];
  futureSightMove: string[];
  wishCounter: number[];
  wishMonId: number[];
  weatherDuration: number;
  knockedOffPokes: number[]; // per side, bit per party slot
}

/** struct AI_ThinkingStruct (AI_THINKING_STRUCT). score[] is s8 in the game. */
export interface AI_ThinkingStruct {
  aiState: number;
  movesetIndex: number;
  moveConsidered: string;
  score: number[]; // 4
  funcResult: number;
  /** u32: keep it unsigned (>>> 0). */
  aiFlags: number;
  aiAction: number;
  aiLogicId: number;
  /** AIRandom() % 100 per move slot, rolled in BattleAI_SetupAIData. */
  simulatedRNG: number[]; // 4
}

/** struct BattleHistory (BATTLE_HISTORY). The AI is built with REALLY_SMART_AI: it reads the player's real moves,
 * ability and item, so this only matters for the trainer's items. */
export interface BattleHistory {
  usedMoves: string[][]; // [4][4]
  abilities: string[]; // 4
  trainerItems: string[]; // 4, "ITEM_NONE" when empty
  itemsNo: number;
}

/** struct AIScript (include/new/ai_scripts.h): the attacker/defender data the score passes read. */
export interface AIScript {
  atkSpecies: string;
  defSpecies: string;
  atkAbility: string;
  defAbility: string;
  atkItemEffect: string;
  defItemEffect: string;
  defItem: string;
  atkItem: string;
  atkItemQuality: number;
  defItemQuality: number;
  atkStatus1: number;
  defStatus1: number;
  atkStatus2: number;
  defStatus2: number;
  atkStatus3: number;
  defStatus3: number;
  atkGender: number;
  defGender: number;
  atkAttack: number;
  atkDefense: number;
  atkSpeed: number;
  atkSpAtk: number;
  atkSpDef: number;
  defAttack: number;
  defDefense: number;
  defSpeed: number;
  defSpAtk: number;
  defSpDef: number;
  bankAtkPartner: number;
  bankDefPartner: number;
  atkPartnerAbility: string;
  defPartnerAbility: string;
  foe1: number;
  foe2: number;
  partnerMove: string;
}

/** struct DamageCalc (include/new/damage_calc.h): optional cached attacker/defender data for the damage functions. */
export interface DamageCalc {
  bankAtk: number;
  bankDef: number;
  monAtk: Pokemon | null;
  monDef: Pokemon | null;
  atkSpecies: string;
  defSpecies: string;
  atkAbility: string;
  defAbility: string;
  atkPartnerAbility: string;
  defPartnerAbility: string;
  atkItemEffect: string;
  atkItemQuality: number;
  defItemEffect: string;
  defItemQuality: number;
  atkItem: string;
  atkHP: number;
  defHP: number;
  atkMaxHP: number;
  defMaxHP: number;
  defense: number;
  spDefense: number;
  atkSpeed: number;
  defSpeed: number;
  atkBuff: number;
  spAtkBuff: number;
  defBuff: number;
  spDefBuff: number;
  atkStatus1: number;
  defStatus1: number;
  atkStatus3: number;
  defStatus3: number;
  defSideStatus: number;
  atkIsGrounded: boolean;
  defIsGrounded: boolean;
  move: string;
  moveType: string;
  moveSplit: number;
  resultFlags: number;
  basePower: number;
  atkImposterBank: number;
  defImposterBank: number;
  atkImposter: boolean;
  defImposter: boolean;
  specialFlags: number;
  attackerLoaded: boolean;
  defenderLoaded: boolean;
}

/** The parts of struct BattleStruct (gBattleStruct) that battle logic reads; C field names. */
export interface BattleStruct {
  wrappedMove: string[]; // 4
  moveTarget: number[]; // 4
  /** Set by GetMoveTypeSpecial callers: a type name ("" = none yet). The C masks it with 0x3F. */
  dynamicMoveType: string;
  wrappedBy: number[]; // 4
  switchoutPartyIndex: number[]; // 4
  monToSwitchIntoId: number[]; // 4
  battlerPartyOrders: number[][]; // [4][3]
  safariEscapeFactor: number;
  chosenMovePositions: number[]; // 4
  switchoutIndex: number[]; // 2
  lastTakenMove: string[]; // 4
  usedHeldItems: string[]; // 4 (CONSUMED_ITEMS)
  chosenItem: string[]; // 2
  AI_itemType: number[]; // 2
  AI_itemFlags: number[]; // 2
  choicedMove: string[]; // 4
  changedItems: string[]; // 4
  lastTakenMoveFrom: string[][]; // [4][4]
}

/** The AI's caches and predictions (gNewBS->ai). C field names; "uncalculated" values as in ClearCachedAIData. */
export interface NewBSAi {
  zMoveHelper: string;
  randSeed: number;
  sideSwitchedThisRound: boolean;
  goodToPivot: number;
  pivotTo: number[]; // 6
  playerSwitchedCount: number;
  switchingCooldown: number[]; // 4
  typeAbsorbSwitchingCooldown: number[]; // 4
  switchesInARow: number[]; // 4
  previousMonIn: number[]; // 4
  secondPreviousMonIn: number[]; // 4
  suckerPunchOkay: boolean[]; // 4
  /** Hold effects the AI has seen ("HOLD_EFFECT_NONE" = none recorded). */
  itemEffects: string[]; // 4
  backupAbilities: string[]; // 4
  /** [bankAtk][bankDef]: "MOVE_NONE", a move, or MOVE_PREDICTION_SWITCH. */
  movePredictions: string[][];
  previousMovePredictions: string[][];
  /** [bankAtk][bankDef]; MOVE_UNCALCULATED = not calculated. */
  strongestMove: string[][];
  strongestMoveGoesFirst: string[][];
  /** [bankAtk][bankDef][moveIndex]: 0xFF = not calculated, else 0/1. */
  moveKnocksOut1Hit: number[][][];
  moveKnocksOut2Hits: number[][][];
  /** [bankAtk][bankDef][moveIndex]: 0xFFFFFFFF = not calculated. */
  damageByMove: number[][][];
  /** [side][atkMonId][bankDef][moveIndex] */
  monDamageByMove: number[][][][];
  /** [side][atkMonId][bankDef] */
  monMaxDamage: number[][][];
  bestDoublesKillingMoves: string[][];
  /** [bankAtk][bankDef][3], s8 */
  bestDoublesKillingScores: number[][][];
  secondaryEffectDamage: number[]; // 4, 0xFFFFFFFF = not calculated
  /** [bankAtk][bankDef]: 0xFF = not calculated, else 0/1. */
  canKnockOut: number[][];
  can2HKO: number[][];
  bestMonIdToSwitchInto: number[][]; // [4][2]
  bestMonIdToSwitchIntoScores: number[][]; // [4][2], s16
  bestMonIdToSwitchIntoFlags: number[][]; // [4][2]
  monIdToSwitchIntoScores: number[][]; // [2][6], s16
  monIdToSwitchIntoFlags: number[][]; // [2][6]
  calculatedAISwitchings: number[]; // 4
  fightingStyle: number[]; // 4, 0xFF = not calculated
  dynamaxMonId: number[]; // 2
  didTypeAbsorbSwitchToMonBefore: number[]; // 2
  onlyBadMovesLeft: number[][]; // 0xFF = not calculated
  usingDesperateMove: boolean[]; // 4
  shouldFreeChoiceLockWithDynamax: boolean[][];
  shouldUseZMove: number[][][]; // 0xFF = not calculated
  dynamaxPotential: boolean[][];
  /** The Mega (or Ultra Burst) species each battler is expected to become, or null (const void* evolution data). */
  megaPotential: (string | null)[];
}

/** struct NewBattleStruct (gNewBS): the fields battle logic reads. C names; u8 bit sets are numbers. */
export interface NewBattleStruct {
  MudSportTimer: number;
  WaterSportTimer: number;
  GravityTimer: number;
  TrickRoomTimer: number;
  MagicRoomTimer: number;
  WonderRoomTimer: number;
  FairyLockTimer: number;
  IonDelugeTimer: number;
  TerrainTimer: number;
  SeaOfFireTimers: number[]; // 2
  SwampTimers: number[];
  RainbowTimers: number[];
  RetaliateCounters: number[];
  LuckyChantTimers: number[];
  TailwindTimers: number[];
  AuroraVeilTimers: number[];
  maxVineLashTimers: number[];
  maxWildfireTimers: number[];
  maxCannonadeTimers: number[];
  maxVolcalithTimers: number[];
  ragePowdered: number;
  TelekinesisTimers: number[]; // 4
  MagnetRiseTimers: number[];
  HealBlockTimers: number[];
  LaserFocusTimers: number[];
  ThroatChopTimers: number[];
  EmbargoTimers: number[];
  ElectrifyTimers: number[];
  SlowStartTimers: number[];
  StakeoutCounters: number[];
  StompingTantrumTimers: number[];
  splinterTimer: number[];
  splinterAttackerBank: number[];
  splinterAttackerMonId: number[];
  splinterMove: string[];
  NimbleCounters: number[];
  DestinyBondCounters: number[];
  MetronomeCounter: number[];
  metronomeItemBonus: number[];
  IncinerateCounters: number[];
  /** Type names ("" = none). */
  LastUsedTypes: string[];
  lastTargeted: number[];
  usedMoveIndices: number[];
  DisabledMoldBreakerAbilities: string[];
  SuppressedAbilities: string[];
  neutralizingGasBlockedAbilities: string[];
  skyDropAttackersTarget: number[];
  skyDropTargetsAttacker: number[];
  synchronizeTarget: number[];
  statRoseThisRound: number[];
  statFellThisTurn: number[];
  statFellThisRound: number[];
  recalculatedBestDoublesKillingScores: number[];
  lastBracketCalc: number[];
  chiStrikeCritBoosts: number[];
  sandblastCentiferno: number[];
  disguisedAs: number[];
  quickClawRandomNumber: number[];
  quickDrawRandomNumber: number[];
  powerShifted: number[];
  /** Species (the C keeps species here). */
  tookAbilityFrom: string[];
  MicleBerryBits: number;
  UnburdenBoosts: number;
  BeakBlastByte: number;
  RoostCounter: number;
  quickClawCustapIndicator: number;
  quickDrawIndicator: number;
  ateCustapBerry: number;
  PowderByte: number;
  tarShotBits: number;
  trappedByOctolock: number;
  trappedByNoRetreat: number;
  AbsentBattlerHelper: number;
  enduredDamage: number;
  canBelch: number[]; // 2
  corrodedItems: number[]; // 2
  revealedEnemyMons: number;
  IllusionBroken: number;
  EchoedVoiceCounter: number;
  EchoedVoiceDamageScale: number;
  intimidateActive: number;
  PledgeHelper: number;
  ParentalBondOn: number;
  MeFirstByte: number;
  fusionFlareUsedPrior: boolean;
  fusionBoltUsedPrior: boolean;
  usedHappyHour: boolean;
  roundUsed: boolean;
  calculatedAIPredictions: boolean;
  fogBlownAwayByDefog: boolean;
  terrainForcefullyRemoved: boolean;
  dontActivateMoldBreakersAnymoreThisTurn: boolean;
  isTrainerBattle: boolean;
  cramorantTransformed: boolean;
  LastUsedMove: string;
  NewWishHealthSave: number;
  SavedConsumedItems: string[]; // 6
  criticalHitsThisBattle: number[]; // 6
  shellSideArmSplit: number[][]; // [4][4]
  criticalMultiplier: number[]; // 4
  ResultFlags: number[]; // 4
  megaData: { chosen: number[]; done: number[] };
  ultraData: { chosen: number[]; done: number[] };
  zMoveData: { toBeUsed: number[]; used: number[]; partyIndex: number[]; active: boolean };
  dynamaxData: {
    toBeUsed: boolean[]; used: boolean[]; timer: number[]; partyIndex: number[]; stormLevel: number;
    repeatedAttacks: number; active: boolean; raidShieldsUp: boolean; shieldCount: number; shieldsDestroyed: number;
  };
  ai: NewBSAi;
}

/** struct BattleScripting (the fields battle logic reads). */
export interface BattleScripting {
  dmgMultiplier: number;
  tripleKickPower: number;
  bank: number;
  battleStyle: number;
}

/** Everything the AI can read: the game's globals. */
export interface BattleState {
  battleMons: BattlePokemon[]; // 4 (absent slots: hp 0, species "SPECIES_NONE")
  battlersCount: number; // 2 singles, 4 doubles
  absentBattlerFlags: number;
  battleTypeFlags: number;
  /** gBattleResults.battleTurnCounter: 0 on the first turn. */
  battleResults: { battleTurnCounter: number };
  statuses3: number[];
  disableStructs: DisableStruct[];
  protectStructs: ProtectStruct[];
  specialStatuses: SpecialStatus[];
  sideStatuses: number[]; // 2
  sideTimers: SideTimer[]; // 2
  /** gTerrainType: 0 or ELECTRIC_TERRAIN / GRASSY_TERRAIN / MISTY_TERRAIN / PSYCHIC_TERRAIN. */
  terrainType: number;
  battleWeather: number;
  /** gBattleTerrain (BATTLE_TERRAIN_*), the battle background. */
  battleTerrain: number;
  wishFutureKnock: WishFutureKnock;
  battleCircusFlags: number;
  /** gLastUsedMoves, gLastPrintedMoves, gLastResultingMoves, gLastLandedMoves, gLockedMoves, gChosenMovesByBanks */
  lastUsedMoves: string[];
  lastPrintedMoves: string[];
  lastResultingMoves: string[];
  lastLandedMoves: string[];
  lastHitBy: number[];
  lockedMoves: string[];
  chosenMovesByBanks: string[];
  /** gChosenActionByBank (ACTION_*) */
  chosenActionByBank: number[];
  /** gBanksByTurnOrder left over from the previous turn (or the speed order on the first turn). */
  banksByTurnOrder: number[];
  battlerPartyIndexes: number[];
  playerParty: Pokemon[]; // always PARTY_SIZE entries (empty: species "SPECIES_NONE")
  enemyParty: Pokemon[];
  /** gBattleResources->flags->flags[b] (RESOURCE_FLAG_*) */
  resourceFlags: number[];
  battleStruct: BattleStruct;
  newBS: NewBattleStruct;
  battleScripting: BattleScripting;
  battleHistory: BattleHistory;
  ai: AI_ThinkingStruct;
  /** gTrainerBattleOpponent_A, and VarGet(VAR_SECOND_OPPONENT) in two-opponent battles: trainer keys. */
  trainerBattleOpponent_A: string;
  trainerBattleOpponent_B: string;
  bankAttacker: number;
  bankTarget: number;
  activeBattler: number;
  bankSwitching: number;
  bankFainted: number;
  currentMove: string;
  /** Battle-engine scratch values some bridged functions use (gBattleMoveDamage, gCritMultiplier, gMoveResultFlags). */
  battleMoveDamage: number;
  critMultiplier: number;
  moveResultFlags: number;
  /** VarGet / FlagGet: game vars and event flags by number (C.VAR_X, C.FLAG_X). VAR_GAME_DIFFICULTY is set from the
   * difficulty (OPTIONS_*_DIFFICULTY); see scenario.ts. */
  vars: Record<number, number>;
  flags: Set<number>;
  /** What EmitTwoReturnValues / EmitMoveChosen last sent for the AI battler (the controller's answer). */
  emitted: { action: number; param: number } | null;
  /** gRandomTurnNumber % n, rolled once per n per turn (see gRandomTurnNumberMod). */
  randomTurnNumberMods: Map<number, number>;
  rng: Rng;
}

/** The current state. The AI code reads and writes it like the game's globals. */
export let G: BattleState;
export function setState(s: BattleState): void {
  G = s;
}

// ---------- Macros from src/defines_battle.h, include/battle.h, include/battle_util.h ----------

export const GetBattlerSide = (bank: number) => bank & BIT_SIDE;
/** SIDE(bank) */
export const SIDE = (bank: number) => bank & BIT_SIDE;
/** PARTNER(bank) */
export const PARTNER = (bank: number) => bank ^ BIT_FLANK;
/** FOE(bank): the opposing left battler. */
export const FOE = (bank: number) => (bank ^ BIT_SIDE) & BIT_SIDE;
export const GetBattlerPosition = (bank: number) => bank;
export const GetBattlerAtPosition = (position: number) => position;
/** ABILITY(bank): gBattleMons[bank].ability (no suppression checks: the C macro reads the field). */
export const ABILITY = (bank: number) => G.battleMons[bank].ability;
export const SPECIES = (bank: number) => G.battleMons[bank].species;
export const ITEM = (bank: number) => G.battleMons[bank].item;
export const CONSUMED_ITEMS = (bank: number) => G.battleStruct.usedHeldItems[bank];
export const SAVED_CONSUMED_ITEMS = (bank: number) => G.newBS.SavedConsumedItems[G.battlerPartyIndexes[bank]];
export const CHOICED_MOVE = (bank: number) => G.battleStruct.choicedMove[bank];
export const IS_TRANSFORMED = (bank: number) => (G.battleMons[bank].status2 & C.STATUS2_TRANSFORMED) !== 0;
export const IS_BEHIND_SUBSTITUTE = (bank: number) => (G.battleMons[bank].status2 & C.STATUS2_SUBSTITUTE) !== 0;
/** STAT_STAGE(bank, stat): stat is STAT_ATK..STAT_EVASION (1..7). Write with setStatStage. */
export const STAT_STAGE = (bank: number, stat: number) => G.battleMons[bank].statStages[stat - 1];
export const setStatStage = (bank: number, stat: number, value: number) => {
  G.battleMons[bank].statStages[stat - 1] = value;
};
export const STAT_CAN_RISE = (bank: number, stat: number) =>
  (STAT_STAGE(bank, stat) < STAT_STAGE_MAX && ABILITY(bank) !== "ABILITY_CONTRARY") ||
  (ABILITY(bank) === "ABILITY_CONTRARY" && STAT_STAGE(bank, stat) > 0);
export const STAT_CAN_FALL = (bank: number, stat: number) =>
  (STAT_STAGE(bank, stat) > 0 && ABILITY(bank) !== "ABILITY_CONTRARY") ||
  (ABILITY(bank) === "ABILITY_CONTRARY" && STAT_STAGE(bank, stat) < STAT_STAGE_MAX);
export const AI_STAT_CAN_RISE = (bank: number, stat: number) => STAT_STAGE(bank, stat) < STAT_STAGE_MAX;
export const AI_STAT_CAN_FALL = (bank: number, stat: number) => STAT_STAGE(bank, stat) > STAT_STAGE_MIN;
/** BATTLER_ALIVE(bank): only the HP (absent slots have hp 0). */
export const BATTLER_ALIVE = (bank: number) => G.battleMons[bank].hp > 0;
export const BATTLER_MAX_HP = (bank: number) => G.battleMons[bank].hp === G.battleMons[bank].maxHP;
export const BATTLER_SEMI_INVULNERABLE = (bank: number) => (G.statuses3[bank] & C.STATUS3_SEMI_INVULNERABLE) !== 0;
export const IS_DOUBLE_BATTLE = () => (G.battleTypeFlags & C.BATTLE_TYPE_DOUBLE) !== 0;
export const IS_SINGLE_BATTLE = () => !IS_DOUBLE_BATTLE();
/** IsDoubleBattle() (battle_anim.h): same test. */
export const IsDoubleBattle = IS_DOUBLE_BATTLE;
export const gBitTable = (i: number) => (1 << i) >>> 0;
export const SPECIES_CANT_BATTLE = (species: string) => species === "SPECIES_NONE" || species === "SPECIES_EGG";
/** ABILITY_ON_FIELD(ability): 1 + the last battler (alive) with that ability, or 0. */
export function ABILITY_ON_FIELD(ability: string): number {
  let effect = 0;
  for (let i = 0; i < G.battlersCount; i++) if (ABILITY(i) === ability && BATTLER_ALIVE(i)) effect = i + 1;
  return effect;
}
/** ABILITY_ON_OPPOSING_FIELD(bank, ability): 1 + the last battler on the other side with that ability (alive or
 * not: the game doesn't check), or 0. */
export function ABILITY_ON_OPPOSING_FIELD(bank: number, ability: string): number {
  let effect = 0;
  for (let i = 0; i < G.battlersCount; i++) if (SIDE(i) !== SIDE(bank) && ABILITY(i) === ability) effect = i + 1;
  return effect;
}
/** MON_CAN_BATTLE(mon) */
export const MON_CAN_BATTLE = (mon: Pokemon) => mon.species !== "SPECIES_NONE" && !mon.isEgg && mon.hp !== 0;
/** The party array of a side (gPlayerParty / gEnemyParty). */
export const partyOfSide = (side: number) => (side === B_SIDE_PLAYER ? G.playerParty : G.enemyParty);

/** gRandomTurnNumber % n: the game rolls gRandomTurnNumber once per turn, so every use in a turn sees the same
 * number. Each modulus is rolled once per state (different moduli are treated as independent). */
export function gRandomTurnNumberMod(n: number): number {
  let v = G.randomTurnNumberMods.get(n);
  if (v === undefined) {
    v = G.rng.mod(n);
    G.randomTurnNumberMods.set(n, v);
  }
  return v;
}

// ---------- Integers ----------

/** Signed 8-bit wrap (s8 locals and AI scores). */
export const toS8 = (v: number) => ((((v | 0) & 0xff) ^ 0x80) - 0x80);
/** Unsigned 8-bit wrap (u8 locals). */
export const toU8 = (v: number) => (v | 0) & 0xff;
export const toS16 = (v: number) => ((((v | 0) & 0xffff) ^ 0x8000) - 0x8000);
export const toU16 = (v: number) => (v | 0) & 0xffff;
export const toU32 = (v: number) => v >>> 0;
/** C integer division (truncates toward zero). udivsi(a, b) is the same for non-negative values. */
export const idiv = (a: number, b: number) => Math.trunc(a / b);
export const udivsi = idiv;
/** u32 multiply that keeps the low 32 bits (for the few places a C product overflows). */
export const mulU32 = (a: number, b: number) => Math.imul(a, b) >>> 0;

// ---------- Fresh state ----------

const grid = <T>(a: number, b: number, f: () => T): T[][] => Array.from({ length: a }, () => Array.from({ length: b }, f));
const grid3 = <T>(a: number, b: number, c: number, f: () => T): T[][][] =>
  Array.from({ length: a }, () => grid(b, c, f));

export const emptyBattlePokemon = (): BattlePokemon => ({
  species: "SPECIES_NONE", attack: 0, defense: 0, speed: 0, spAttack: 0, spDefense: 0,
  moves: ["MOVE_NONE", "MOVE_NONE", "MOVE_NONE", "MOVE_NONE"], hpIV: 0, attackIV: 0, defenseIV: 0, speedIV: 0,
  spAttackIV: 0, spDefenseIV: 0, isEgg: false, altAbility: false, type3: "Blank", statStages: Array(7).fill(6),
  ability: "ABILITY_NONE", type1: "Normal", type2: "Normal", pp: [0, 0, 0, 0], hp: 0, level: 0, friendship: 0,
  maxHP: 0, item: "ITEM_NONE", ppBonuses: 0, experience: 0, personality: 0, status1: 0, status2: 0, otId: 0,
});

export const emptyPokemon = (): Pokemon => ({
  personality: 0, otid: 0, backupSpecies: "SPECIES_NONE", species: "SPECIES_NONE", item: "ITEM_NONE", experience: 0,
  ppBonuses: 0, friendship: 0, pokeball: 0, moves: ["MOVE_NONE", "MOVE_NONE", "MOVE_NONE", "MOVE_NONE"],
  pp: [0, 0, 0, 0], hpEv: 0, atkEv: 0, defEv: 0, spdEv: 0, spAtkEv: 0, spDefEv: 0, gigantamax: false, hpIV: 0,
  attackIV: 0, defenseIV: 0, speedIV: 0, spAttackIV: 0, spDefenseIV: 0, isEgg: false, hiddenAbility: false,
  condition: 0, level: 0, hp: 0, maxHP: 0, attack: 0, defense: 0, speed: 0, spAttack: 0, spDefense: 0,
  nature: "NATURE_HARDY",
});

export const emptyDisableStruct = (): DisableStruct => ({
  transformedMonPersonality: 0, disabledMove: "MOVE_NONE", encoredMove: "MOVE_NONE", protectUses: 0,
  stockpileCounter: 0, substituteHP: 0, disableTimer1: 0, disableTimer2: 0, encoredMovePos: 0, encoreTimer: 0,
  encoreTimerStartValue: 0, perishSongTimer: 0, perishSongTimerStartValue: 0, furyCutterCounter: 0, rolloutTimer: 0,
  rolloutTimerStartValue: 0, chargeTimer: 0, chargeTimerStartValue: 0, tauntTimer: 0, tauntTimer2: 0,
  bankPreventingEscape: 0, bankWithSureHit: 0, isFirstTurn: 0, truantCounter: 0, truantSwitchInHack: 0,
  mimickedMoves: 0, rechargeTimer: 0,
});

export const emptyProtectStruct = (): ProtectStruct => ({
  protected: 0, endured: 0, onlyStruggle: 0, helpingHand: 0, bounceMove: 0, stealMove: 0, prlzImmobility: 0,
  confusionSelfDmg: 0, targetNotAffected: 0, chargingTurn: 0, fleeFlag: 0, usedImprisonedMove: 0, loveImmobility: 0,
  usedDisabledMove: 0, usedTauntedMove: 0, flinchImmobility: 0, notFirstStrike: 0, obstruct: 0, KingsShield: 0,
  SpikyShield: 0, BanefulBunker: 0, enduredSturdy: 0, physicalDmg: 0, specialDmg: 0, physicalBank: 0, specialBank: 0,
});

export const emptySpecialStatus = (): SpecialStatus => ({
  statLowered: 0, lightningRodRedirected: 0, intimidatedPoke: 0, traced: 0, ppNotAffectedByPressure: 0,
  focusBanded: 0, moveturnLostHP: 0, moveturnLostHP_physical: 0, moveturnLostHP_special: 0, moveturnPhysicalBank: 0,
  moveturnSpecialBank: 0,
});

export const emptySideTimer = (): SideTimer => ({
  reflectTimer: 0, reflectBank: 0, lightscreenTimer: 0, lightscreenBank: 0, mistTimer: 0, mistBank: 0,
  safeguardTimer: 0, safeguardBank: 0, followmeTimer: 0, followmeTarget: 0, spikesAmount: 0, tspikesAmount: 0,
  srAmount: 0, stickyWeb: 0, steelsurge: 0, stickyWebBank: 0,
});

export const emptyAIThinking = (): AI_ThinkingStruct => ({
  aiState: 0, movesetIndex: 0, moveConsidered: "MOVE_NONE", score: [0, 0, 0, 0], funcResult: 0, aiFlags: 0,
  aiAction: 0, aiLogicId: 0, simulatedRNG: [0, 0, 0, 0],
});

export const emptyAIScript = (): AIScript => ({
  atkSpecies: "SPECIES_NONE", defSpecies: "SPECIES_NONE", atkAbility: "ABILITY_NONE", defAbility: "ABILITY_NONE",
  atkItemEffect: "HOLD_EFFECT_NONE", defItemEffect: "HOLD_EFFECT_NONE", defItem: "ITEM_NONE", atkItem: "ITEM_NONE",
  atkItemQuality: 0, defItemQuality: 0, atkStatus1: 0, defStatus1: 0, atkStatus2: 0, defStatus2: 0, atkStatus3: 0,
  defStatus3: 0, atkGender: 0, defGender: 0, atkAttack: 0, atkDefense: 0, atkSpeed: 0, atkSpAtk: 0, atkSpDef: 0,
  defAttack: 0, defDefense: 0, defSpeed: 0, defSpAtk: 0, defSpDef: 0, bankAtkPartner: 0, bankDefPartner: 0,
  atkPartnerAbility: "ABILITY_NONE", defPartnerAbility: "ABILITY_NONE", foe1: 0, foe2: 0, partnerMove: "MOVE_NONE",
});

/** struct DamageCalc data = {0} */
export const emptyDamageCalc = (): DamageCalc => ({
  bankAtk: 0, bankDef: 0, monAtk: null, monDef: null, atkSpecies: "SPECIES_NONE", defSpecies: "SPECIES_NONE",
  atkAbility: "ABILITY_NONE", defAbility: "ABILITY_NONE", atkPartnerAbility: "ABILITY_NONE",
  defPartnerAbility: "ABILITY_NONE", atkItemEffect: "HOLD_EFFECT_NONE", atkItemQuality: 0,
  defItemEffect: "HOLD_EFFECT_NONE", defItemQuality: 0, atkItem: "ITEM_NONE", atkHP: 0, defHP: 0, atkMaxHP: 0,
  defMaxHP: 0, defense: 0, spDefense: 0, atkSpeed: 0, defSpeed: 0, atkBuff: 0, spAtkBuff: 0, defBuff: 0, spDefBuff: 0,
  atkStatus1: 0, defStatus1: 0, atkStatus3: 0, defStatus3: 0, defSideStatus: 0, atkIsGrounded: false,
  defIsGrounded: false, move: "MOVE_NONE", moveType: "Normal", moveSplit: 0, resultFlags: 0, basePower: 0,
  atkImposterBank: 0, defImposterBank: 0, atkImposter: false, defImposter: false, specialFlags: 0,
  attackerLoaded: false, defenderLoaded: false,
});

export const emptyBattleStruct = (): BattleStruct => ({
  wrappedMove: Array(4).fill("MOVE_NONE"), moveTarget: [0, 0, 0, 0], dynamicMoveType: "", wrappedBy: [0, 0, 0, 0],
  switchoutPartyIndex: [6, 6, 6, 6], monToSwitchIntoId: [6, 6, 6, 6], battlerPartyOrders: grid(4, 3, () => 0),
  safariEscapeFactor: 0, chosenMovePositions: [0, 0, 0, 0], switchoutIndex: [6, 6],
  lastTakenMove: Array(4).fill("MOVE_NONE"), usedHeldItems: Array(4).fill("ITEM_NONE"),
  chosenItem: ["ITEM_NONE", "ITEM_NONE"], AI_itemType: [0, 0], AI_itemFlags: [0, 0],
  choicedMove: Array(4).fill("MOVE_NONE"), changedItems: Array(4).fill("ITEM_NONE"),
  lastTakenMoveFrom: grid(4, 4, () => "MOVE_NONE"),
});

/** gNewBS->ai with every cache cleared (ClearCachedAIData / ClearMonCachedDamageCalcs values). */
export const emptyNewBSAi = (): NewBSAi => ({
  zMoveHelper: "MOVE_NONE", randSeed: 0, sideSwitchedThisRound: false, goodToPivot: 0, pivotTo: Array(6).fill(0),
  playerSwitchedCount: 0, switchingCooldown: [0, 0, 0, 0], typeAbsorbSwitchingCooldown: [0, 0, 0, 0],
  switchesInARow: [0, 0, 0, 0], previousMonIn: [0, 0, 0, 0], secondPreviousMonIn: [0, 0, 0, 0],
  suckerPunchOkay: [false, false, false, false], itemEffects: Array(4).fill("HOLD_EFFECT_NONE"),
  backupAbilities: Array(4).fill("ABILITY_NONE"), movePredictions: grid(4, 4, () => "MOVE_NONE"),
  previousMovePredictions: grid(4, 4, () => "MOVE_NONE"), strongestMove: grid(4, 4, () => MOVE_UNCALCULATED),
  strongestMoveGoesFirst: grid(4, 4, () => MOVE_UNCALCULATED), moveKnocksOut1Hit: grid3(4, 4, 4, () => 0xff),
  moveKnocksOut2Hits: grid3(4, 4, 4, () => 0xff), damageByMove: grid3(4, 4, 4, () => 0xffffffff),
  monDamageByMove: Array.from({ length: 2 }, () => grid3(6, 4, 4, () => 0xffffffff)),
  monMaxDamage: grid3(2, 6, 4, () => 0), bestDoublesKillingMoves: grid(4, 4, () => "MOVE_NONE"),
  bestDoublesKillingScores: grid3(4, 4, 4, () => 0), secondaryEffectDamage: Array(4).fill(0xffffffff),
  canKnockOut: grid(4, 4, () => 0xff), can2HKO: grid(4, 4, () => 0xff), bestMonIdToSwitchInto: grid(4, 2, () => 6),
  bestMonIdToSwitchIntoScores: grid(4, 2, () => 0), bestMonIdToSwitchIntoFlags: grid(4, 2, () => 0),
  monIdToSwitchIntoScores: grid(2, 6, () => 0), monIdToSwitchIntoFlags: grid(2, 6, () => 0),
  calculatedAISwitchings: [0, 0, 0, 0], fightingStyle: Array(4).fill(0xff), dynamaxMonId: [6, 6],
  didTypeAbsorbSwitchToMonBefore: [0, 0], onlyBadMovesLeft: grid(4, 4, () => 0xff),
  usingDesperateMove: [false, false, false, false], shouldFreeChoiceLockWithDynamax: grid(4, 4, () => false),
  shouldUseZMove: grid3(4, 4, 4, () => 0xff), dynamaxPotential: grid(4, 4, () => false),
  megaPotential: [null, null, null, null],
});

export const emptyNewBattleStruct = (): NewBattleStruct => {
  const four = () => [0, 0, 0, 0];
  const two = () => [0, 0];
  return {
    MudSportTimer: 0, WaterSportTimer: 0, GravityTimer: 0, TrickRoomTimer: 0, MagicRoomTimer: 0, WonderRoomTimer: 0,
    FairyLockTimer: 0, IonDelugeTimer: 0, TerrainTimer: 0, SeaOfFireTimers: two(), SwampTimers: two(),
    RainbowTimers: two(), RetaliateCounters: two(), LuckyChantTimers: two(), TailwindTimers: two(),
    AuroraVeilTimers: two(), maxVineLashTimers: two(), maxWildfireTimers: two(), maxCannonadeTimers: two(),
    maxVolcalithTimers: two(), ragePowdered: 0, TelekinesisTimers: four(), MagnetRiseTimers: four(),
    HealBlockTimers: four(), LaserFocusTimers: four(), ThroatChopTimers: four(), EmbargoTimers: four(),
    ElectrifyTimers: four(), SlowStartTimers: four(), StakeoutCounters: four(), StompingTantrumTimers: four(),
    splinterTimer: four(), splinterAttackerBank: four(), splinterAttackerMonId: four(),
    splinterMove: Array(4).fill("MOVE_NONE"), NimbleCounters: four(), DestinyBondCounters: four(),
    MetronomeCounter: four(), metronomeItemBonus: four(), IncinerateCounters: four(), LastUsedTypes: Array(4).fill(""),
    lastTargeted: four(), usedMoveIndices: four(), DisabledMoldBreakerAbilities: Array(4).fill("ABILITY_NONE"),
    SuppressedAbilities: Array(4).fill("ABILITY_NONE"), neutralizingGasBlockedAbilities: Array(4).fill("ABILITY_NONE"),
    skyDropAttackersTarget: four(), skyDropTargetsAttacker: four(), synchronizeTarget: four(),
    statRoseThisRound: four(), statFellThisTurn: four(), statFellThisRound: four(),
    recalculatedBestDoublesKillingScores: four(), lastBracketCalc: four(), chiStrikeCritBoosts: four(),
    sandblastCentiferno: four(), disguisedAs: four(), quickClawRandomNumber: four(), quickDrawRandomNumber: four(),
    powerShifted: four(), tookAbilityFrom: Array(4).fill("SPECIES_NONE"), MicleBerryBits: 0, UnburdenBoosts: 0,
    BeakBlastByte: 0, RoostCounter: 0, quickClawCustapIndicator: 0, quickDrawIndicator: 0, ateCustapBerry: 0,
    PowderByte: 0, tarShotBits: 0, trappedByOctolock: 0, trappedByNoRetreat: 0, AbsentBattlerHelper: 0,
    enduredDamage: 0, canBelch: two(), corrodedItems: two(), revealedEnemyMons: 0, IllusionBroken: 0,
    EchoedVoiceCounter: 0, EchoedVoiceDamageScale: 0, intimidateActive: 0, PledgeHelper: 0, ParentalBondOn: 0,
    MeFirstByte: 0, fusionFlareUsedPrior: false, fusionBoltUsedPrior: false, usedHappyHour: false, roundUsed: false,
    calculatedAIPredictions: false, fogBlownAwayByDefog: false, terrainForcefullyRemoved: false,
    dontActivateMoldBreakersAnymoreThisTurn: false, isTrainerBattle: true, cramorantTransformed: false,
    LastUsedMove: "MOVE_NONE", NewWishHealthSave: 0, SavedConsumedItems: Array(6).fill("ITEM_NONE"),
    criticalHitsThisBattle: Array(6).fill(0), shellSideArmSplit: grid(4, 4, () => 0), criticalMultiplier: four(),
    ResultFlags: four(), megaData: { chosen: four(), done: four() }, ultraData: { chosen: four(), done: four() },
    zMoveData: { toBeUsed: four(), used: four(), partyIndex: two(), active: false },
    dynamaxData: {
      toBeUsed: [false, false, false, false], used: [false, false, false, false], timer: four(), partyIndex: two(),
      stormLevel: 0, repeatedAttacks: 0, active: false, raidShieldsUp: false, shieldCount: 0, shieldsDestroyed: 0,
    },
    ai: emptyNewBSAi(),
  };
};

export const emptyBattleHistory = (): BattleHistory => ({
  usedMoves: grid(4, 4, () => "MOVE_NONE"), abilities: Array(4).fill("ABILITY_NONE"),
  trainerItems: Array(4).fill("ITEM_NONE"), itemsNo: 0,
});

/** A blank state (no Pokémon). scenario.ts fills it in. rng must be replaced before the AI runs. */
export function emptyState(rng: Rng): BattleState {
  const four = () => [0, 0, 0, 0];
  return {
    battleMons: Array.from({ length: 4 }, emptyBattlePokemon), battlersCount: 2, absentBattlerFlags: 0,
    battleTypeFlags: C.BATTLE_TYPE_TRAINER, battleResults: { battleTurnCounter: 0 }, statuses3: four(),
    disableStructs: Array.from({ length: 4 }, emptyDisableStruct),
    protectStructs: Array.from({ length: 4 }, emptyProtectStruct),
    specialStatuses: Array.from({ length: 4 }, emptySpecialStatus), sideStatuses: [0, 0],
    sideTimers: [emptySideTimer(), emptySideTimer()], terrainType: 0, battleWeather: 0, battleTerrain: 0,
    wishFutureKnock: {
      futureSightCounter: four(), futureSightAttacker: four(), futureSightPartyIndex: four(),
      futureSightMove: Array(4).fill("MOVE_NONE"), wishCounter: four(), wishMonId: four(), weatherDuration: 0,
      knockedOffPokes: [0, 0],
    },
    battleCircusFlags: 0, lastUsedMoves: Array(4).fill("MOVE_NONE"), lastPrintedMoves: Array(4).fill("MOVE_NONE"),
    lastResultingMoves: Array(4).fill("MOVE_NONE"), lastLandedMoves: Array(4).fill("MOVE_NONE"),
    lastHitBy: [0xff, 0xff, 0xff, 0xff], lockedMoves: Array(4).fill("MOVE_NONE"),
    chosenMovesByBanks: Array(4).fill("MOVE_NONE"), chosenActionByBank: four(), banksByTurnOrder: [0, 1, 2, 3],
    battlerPartyIndexes: four(), playerParty: Array.from({ length: 6 }, emptyPokemon),
    enemyParty: Array.from({ length: 6 }, emptyPokemon), resourceFlags: four(), battleStruct: emptyBattleStruct(),
    newBS: emptyNewBattleStruct(), battleScripting: { dmgMultiplier: 1, tripleKickPower: 0, bank: 0, battleStyle: 0 },
    battleHistory: emptyBattleHistory(), ai: emptyAIThinking(), trainerBattleOpponent_A: "",
    trainerBattleOpponent_B: "", bankAttacker: 1, bankTarget: 0, activeBattler: 1, bankSwitching: 0, bankFainted: 0,
    currentMove: "MOVE_NONE", battleMoveDamage: 0, critMultiplier: 10, moveResultFlags: 0, vars: {}, flags: new Set(),
    emitted: null, randomTurnNumberMods: new Map(), rng,
  };
}
