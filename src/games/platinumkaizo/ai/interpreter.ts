// The trainer AI's move choice as vanilla Platinum runs it (and Platinum Kaizo keeps it): the script interpreter
// (every command of src/battle/trainer_ai/trainer_ai.c's table), TrainerAI_Init, TrainerAI_MainSingles and
// TrainerAI_MainDoubles. Our own code, written from pret/pokeplatinum's rules; Deriohig/kaizo-battle-planner's
// src/ai/script/** (MIT), a port of the same interpreter, was read alongside for the command layouts.
//
// Vanilla bugs kept, each marked "Bug:" below:
// - AddToMoveScore adds to an s8: a score pushed past 127 wraps negative and is then clamped to 0;
// - LoadTypeFrom LOAD_DEFENDER_PARTNER_TYPE_2 loads the partner's first type;
// - LoadBattlerAbility / CheckBattlerAbility guess the defender's ability from its species when it isn't known
//   (a coin flip between two; CheckBattlerAbility says "unknown" when one of the two is the one asked about, and
//   "has the first" when neither is);
// - IfBattlerDealsMoreDamage estimates the battler's last move with the AI's own IVs, against the AI's defender (so
//   for the defender itself, against itself);
// - IfPartyMemberDealsMoreDamage estimates each party Pokémon's moves with the AI battler's stats, level and ability
//   (only Hidden Power, Natural Gift and Judgment read the party Pokémon's own IVs and item);
// - Dummy3E / Dummy3F don't advance the script (only the Safari script uses them).
// The script's own quirks (its Thunder check never matching, and so on) come with the script.

import { K, SCRIPT, itemData, k, moveData, speciesAbilities } from "./data.ts";
import {
  aiCalcAllDamage, aiCalcDamage, aiEstimatesDamage, aiMoveType, calcAllCounts, applyTypeChart, battlerAbility, battlerType, checkInvalidMoves,
  compareSpeed, joint, MOVE_STATUS_IMMUNE, monHasType, type Dist,
} from "./damage.ts";
import { ALL_ROLLS, chooseAnswer, debugLazy, lazy, splitRoll, tempValue, testTemp } from "./lazy.ts";
import { Rng, modProb } from "../../../ai/rng.ts";
import { G, LEARNED_MOVES_MAX, div, partnerOf, setState, sideOf, toS8, type BattleState, type Stats6 } from "./state.ts";
import { aiHasSuperEffectiveMove, randomOpponent } from "./switching.ts";

const AI_BATTLER_DEFENDER = K.AI_BATTLER_DEFENDER;
const AI_BATTLER_ATTACKER = K.AI_BATTLER_ATTACKER;
const AI_BATTLER_DEFENDER_PARTNER = K.AI_BATTLER_DEFENDER_PARTNER;
const AI_BATTLER_ATTACKER_PARTNER = K.AI_BATTLER_ATTACKER_PARTNER;
const AI_FLAG_TAG_STRATEGY = K.AI_FLAG_TAG_STRATEGY;
const AI_FLAG_ROAMING_POKEMON = K.AI_FLAG_ROAMING_POKEMON;

const FLAG_DONE = 1;
const FLAG_ESCAPE = 2;
const FLAG_BREAK = 8;

/** Each slot's score distribution per target battler, from the last evaluation (for the page's score table). */
export const scoreLog = new Map<number, Map<number, number>[]>();

// ---------- Helpers ----------

/** AIScript_Battler */
function battlerOf(inBattler: number): number {
  switch (inBattler) {
    case AI_BATTLER_ATTACKER: return G.ai.attacker;
    case AI_BATTLER_ATTACKER_PARTNER: return G.ai.attacker ^ 2;
    case AI_BATTLER_DEFENDER_PARTNER: return G.ai.defender ^ 2;
    default: return G.ai.defender;
  }
}
const hpPercent = (b: number): number => {
  const m = G.battleMons[b];
  return m.maxHP ? div(m.curHP * 100, m.maxHP) : 0;
};
const ivsOf = (b: number): Stats6 => G.battleMons[b].ivs;
const set = (v: number): void => {
  G.ai.calcTemp = v | 0;
};

/** The two party slots on the field for a battler (BattleSystem_GetPartner's slot in doubles, else its own twice). */
function fieldSlots(b: number): [number, number] {
  if (G.battleType & K.BATTLE_TYPE_DOUBLES) return [G.selectedPartySlot[b], G.selectedPartySlot[partnerOf(b)]];
  return [G.selectedPartySlot[b], G.selectedPartySlot[b]];
}

/** Distribution of the maximum of independent estimates. */
export function maxOf(dists: Dist[]): Dist {
  let cur = new Map<number, number>([[0, 1]]);
  for (const d of dists) {
    const next = new Map<number, number>();
    for (const [a, pa] of cur) for (const x of d) {
      const m = Math.max(a, x.v);
      next.set(m, (next.get(m) ?? 0) + pa * x.p);
    }
    cur = next;
  }
  return [...cur].map(([v, p]) => ({ v, p }));
}
const cdfAtMost = (d: Dist, x: number): number => d.reduce((s, o) => s + (o.v <= x ? o.p : 0), 0);

/** TrainerAI_CalcAllDamage for the AI attacker's own moves (roll 100 or the moveDamageRolls). */
function allDamageDists(attacker: number, moves: number[], heldItem: number, ivs: Stats6, ability: number, embargo: number, vary: boolean): Dist[] {
  // With rolls, aiCalcAllDamage fixes each roll first; it's only used with USE_MAX_DAMAGE by the vanilla script.
  if (vary) {
    const j = aiCalcAllDamage(attacker, moves, heldItem, ivs, ability, embargo, true);
    return [0, 1, 2, 3].map((i) => {
      const m = new Map<number, number>();
      for (const o of j) m.set(o.vals[i], (m.get(o.vals[i]) ?? 0) + o.p);
      return [...m].map(([v, p]) => ({ v, p }));
    });
  }
  return [0, 1, 2, 3].map((i) => {
    const mv = moves[i] ?? 0;
    return calcAllCounts(mv) ? aiCalcDamage(mv, heldItem, ivs, attacker, ability, embargo, 100) : [{ v: 0, p: 1 }];
  });
}
const attackerDists = (b: number, vary: boolean): Dist[] => {
  const m = G.battleMons[b];
  return allDamageDists(b, m.moves, m.heldItem, ivsOf(b), battlerAbility(b), m.moveEffectsData.embargoTurns, vary);
};
const rollFor = (useRoll: boolean): number => (useRoll ? splitRoll(G.ai.moveSlot, (r) => r) : 100);

/** ApplyTypeChart on 40 with the AI's move type, mapped as CalcMaxEffectiveness / IfMoveEffectivenessEquals do. */
function aiEffectiveness(move: number): number {
  const flags = { v: 0 };
  let d = applyTypeChart(move, aiMoveType(G.ai.attacker, move), G.ai.attacker, G.ai.defender, 40, flags);
  if (d === 120) d = 80;
  else if (d === 240) d = 160;
  else if (d === 30) d = 20;
  else if (d === 15) d = 10;
  if (flags.v & MOVE_STATUS_IMMUNE) d = 0;
  return d;
}

/** The species' abilities as LoadBattlerAbility / CheckBattlerAbility read them (SPECIES_DATA_ABILITY_1 / _2). */
const speciesAbilityPair = (b: number): [number, number] => speciesAbilities(G.battleMons[b].species);
const TRAP_ABILITIES = new Set([k("ABILITY_SHADOW_TAG"), k("ABILITY_MAGNET_PULL"), k("ABILITY_ARENA_TRAP")]);

// ---------- The commands ----------

type Cmd = (args: number[]) => void;
let cursor = 0;
const jump = (to: number): void => {
  cursor = to;
};

function ifRandom(test: (r: number) => boolean, to: number): void {
  // Random() % 256 tested one way: one choice with the exact odds.
  let p = 0;
  for (let r = 0; r < 256; r++) if (test(r)) p += 1 / 256; // 65536 % 256 == 0: each value is equally likely
  if (G.rng.chance(p)) jump(to);
}

const CMDS: Record<string, Cmd> = {
  IfRandomLessThan: ([v, to]) => ifRandom((r) => r < v, to),
  IfRandomGreaterThan: ([v, to]) => ifRandom((r) => r > v, to),
  IfRandomEqualTo: ([v, to]) => ifRandom((r) => r === v, to),
  IfRandomNotEqualTo: ([v, to]) => ifRandom((r) => r !== v, to),
  AddToMoveScore: ([v]) => {
    const s = G.ai.moveScore;
    // Bug: an s8; past 127 it wraps negative, and the clamp then makes it 0.
    s[G.ai.moveSlot] = toS8(s[G.ai.moveSlot] + v);
    if (s[G.ai.moveSlot] < 0) s[G.ai.moveSlot] = 0;
  },
  IfHPPercentLessThan: ([b, v, to]) => { if (hpPercent(battlerOf(b)) < v) jump(to); },
  IfHPPercentGreaterThan: ([b, v, to]) => { if (hpPercent(battlerOf(b)) > v) jump(to); },
  IfHPPercentEqualTo: ([b, v, to]) => { if (hpPercent(battlerOf(b)) === v) jump(to); },
  IfHPPercentNotEqualTo: ([b, v, to]) => { if (hpPercent(battlerOf(b)) !== v) jump(to); },
  IfStatus: ([b, m, to]) => { if (G.battleMons[battlerOf(b)].status & m) jump(to); },
  IfNotStatus: ([b, m, to]) => { if (!(G.battleMons[battlerOf(b)].status & m)) jump(to); },
  IfVolatileStatus: ([b, m, to]) => { if (G.battleMons[battlerOf(b)].statusVolatile & m) jump(to); },
  IfNotVolatileStatus: ([b, m, to]) => { if (!(G.battleMons[battlerOf(b)].statusVolatile & m)) jump(to); },
  IfMoveEffect: ([b, m, to]) => { if (G.battleMons[battlerOf(b)].moveEffectsMask & m) jump(to); },
  IfNotMoveEffect: ([b, m, to]) => { if (!(G.battleMons[battlerOf(b)].moveEffectsMask & m)) jump(to); },
  IfSideCondition: ([b, m, to]) => { if (G.sideConditionsMask[sideOf(battlerOf(b))] & m) jump(to); },
  IfNotSideCondition: ([b, m, to]) => { if (!(G.sideConditionsMask[sideOf(battlerOf(b))] & m)) jump(to); },
  IfLoadedLessThan: ([v, to]) => { if (testTemp((t) => t < v)) jump(to); },
  IfLoadedGreaterThan: ([v, to]) => { if (testTemp((t) => t > v)) jump(to); },
  IfLoadedEqualTo: ([v, to]) => { if (testTemp((t) => t === v)) jump(to); },
  IfLoadedNotEqualTo: ([v, to]) => { if (testTemp((t) => t !== v)) jump(to); },
  IfLoadedMask: ([m, to]) => { if (testTemp((t) => (t & m) !== 0)) jump(to); },
  IfLoadedNotMask: ([m, to]) => { if (testTemp((t) => (t & m) === 0)) jump(to); },
  IfMoveEqualTo: ([v, to]) => { if (G.ai.move === v) jump(to); },
  IfMoveNotEqualTo: ([v, to]) => { if (G.ai.move !== v) jump(to); },
  IfLoadedInTable: ([t, to]) => { if (testTemp((v) => SCRIPT.tables[t].includes(v))) jump(to); },
  IfLoadedNotInTable: ([t, to]) => { if (testTemp((v) => !SCRIPT.tables[t].includes(v))) jump(to); },
  IfAttackerHasDamagingMoves: ([to]) => {
    if (G.battleMons[G.ai.attacker].moves.some((mv) => mv !== 0 && moveData(mv).power)) jump(to);
  },
  IfAttackerHasNoDamagingMoves: ([to]) => {
    if (!G.battleMons[G.ai.attacker].moves.some((mv) => mv !== 0 && moveData(mv).power)) jump(to);
  },
  LoadTurnCount: () => set(G.totalTurns),
  LoadTypeFrom: ([which]) => {
    const a = G.ai.attacker;
    const d = G.ai.defender;
    switch (which) {
      case K.LOAD_ATTACKER_TYPE_1: set(battlerType(a, 1)); break;
      case K.LOAD_DEFENDER_TYPE_1: set(battlerType(d, 1)); break;
      case K.LOAD_ATTACKER_TYPE_2: set(battlerType(a, 2)); break;
      case K.LOAD_DEFENDER_TYPE_2: set(battlerType(d, 2)); break;
      case K.LOAD_MOVE_TYPE: set(moveData(G.ai.move).type); break;
      case K.LOAD_ATTACKER_PARTNER_TYPE_1: set(battlerType(partnerOf(a), 1)); break;
      case K.LOAD_DEFENDER_PARTNER_TYPE_1: set(battlerType(partnerOf(d), 1)); break;
      case K.LOAD_ATTACKER_PARTNER_TYPE_2: set(battlerType(partnerOf(a), 2)); break;
      // Bug: the defender's partner's second type loads its first.
      case K.LOAD_DEFENDER_PARTNER_TYPE_2: set(battlerType(partnerOf(d), 1)); break;
      default: break;
    }
  },
  LoadMovePower: () => set(moveData(G.ai.move).power),
  FlagMoveDamageScore: ([vary]) => {
    if (!aiEstimatesDamage(G.ai.move)) {
      set(K.AI_NO_COMPARISON_MADE);
      return;
    }
    const slot = G.ai.moveSlot;
    const outcomes = joint(attackerDists(G.ai.attacker, vary === 1));
    const highest = chooseAnswer(outcomes.map((o) => ({ v: !o.vals.some((x) => x > o.vals[slot]), p: o.p })));
    set(highest ? K.AI_MOVE_IS_HIGHEST_DAMAGE : K.AI_NOT_HIGHEST_DAMAGE);
  },
  LoadBattlerPreviousMove: ([b]) => set(G.movePrevByBattler[battlerOf(b)]),
  IfTempEqualTo: ([v, to]) => { if (testTemp((t) => t === v)) jump(to); },
  IfTempNotEqualTo: ([v, to]) => { if (testTemp((t) => t !== v)) jump(to); },
  IfSpeedCompareEqualTo: ([v, to]) => { if (compareSpeed(G.ai.attacker, G.ai.defender) === v) jump(to); },
  IfSpeedCompareNotEqualTo: ([v, to]) => { if (compareSpeed(G.ai.attacker, G.ai.defender) !== v) jump(to); },
  CountAlivePartyBattlers: ([inB]) => {
    const b = battlerOf(inB);
    const [s1, s2] = fieldSlots(b);
    set(G.parties[b].filter((m, i) => i !== s1 && i !== s2 && m.hp !== 0 && m.speciesId !== 0).length);
  },
  LoadCurrentMove: () => set(G.ai.move),
  LoadCurrentMoveEffect: () => set(moveData(G.ai.move).effect),
  LoadBattlerAbility: ([inB]) => {
    const b = battlerOf(inB);
    const m = G.battleMons[b];
    if (m.moveEffectsMask & K.MOVE_EFFECT_ABILITY_SUPPRESSED) set(0);
    else if (G.ai.attacker !== b && inB !== AI_BATTLER_ATTACKER_PARTNER) {
      if (G.ai.battlerAbilities[b]) set(G.ai.battlerAbilities[b]);
      else if (TRAP_ABILITIES.has(m.ability)) set(m.ability);
      else {
        const [a1, a2] = speciesAbilityPair(b);
        // Bug (kept): the AI guesses from the species, a coin flip between two abilities (drawn only if it matters).
        if (a1 && a2) G.ai.calcTemp = a1 === a2 ? a1 : lazy([a1, a2], () => (G.rng.chance(0.5) ? a1 : a2));
        else set(a1 || a2);
      }
    } else set(m.ability);
  },
  CheckBattlerAbility: ([inB, expected]) => {
    const b = battlerOf(inB);
    const m = G.battleMons[b];
    let ab: number;
    if (m.moveEffectsMask & K.MOVE_EFFECT_ABILITY_SUPPRESSED) ab = 0;
    else if (inB === AI_BATTLER_DEFENDER || inB === AI_BATTLER_DEFENDER_PARTNER) {
      if (G.ai.battlerAbilities[b]) ab = G.ai.battlerAbilities[b];
      else if (TRAP_ABILITIES.has(m.ability)) ab = m.ability;
      else {
        const [a1, a2] = speciesAbilityPair(b);
        if (a1 && a2) ab = a1 !== expected && a2 !== expected ? a1 : 0;
        else ab = a1 || a2;
      }
    } else ab = m.ability;
    set(ab === 0 ? K.AI_UNKNOWN : ab === expected ? K.AI_HAVE : K.AI_NOT_HAVE);
  },
  CalcMaxEffectiveness: () => {
    let best = 0;
    for (const mv of G.battleMons[G.ai.attacker].moves) if (mv) best = Math.max(best, aiEffectiveness(mv));
    set(best);
  },
  IfMoveEffectivenessEquals: ([v, to]) => { if (aiEffectiveness(G.ai.move) === v) jump(to); },
  IfPartyMemberStatus: ([inB, mask, to]) => {
    const b = battlerOf(inB);
    const [s1, s2] = fieldSlots(b);
    if (G.parties[b].some((m, i) => i !== s1 && i !== s2 && m.hp !== 0 && m.speciesId !== 0 && m.status & mask)) jump(to);
  },
  IfPartyMemberNotStatus: ([inB, mask, to]) => {
    const b = battlerOf(inB);
    const [s1, s2] = fieldSlots(b);
    if (G.parties[b].some((m, i) => i !== s1 && i !== s2 && m.hp !== 0 && m.speciesId !== 0 && !(m.status & mask))) jump(to);
  },
  LoadCurrentWeather: () => {
    const f = G.fieldConditionsMask;
    let w = K.AI_WEATHER_CLEAR;
    if (f & K.FIELD_CONDITION_RAINING) w = K.AI_WEATHER_RAINING;
    if (f & K.FIELD_CONDITION_SANDSTORM) w = K.AI_WEATHER_SANDSTORM;
    if (f & K.FIELD_CONDITION_SUNNY) w = K.AI_WEATHER_SUNNY;
    if (f & K.FIELD_CONDITION_HAILING) w = K.AI_WEATHER_HAILING;
    if (f & K.FIELD_CONDITION_DEEP_FOG) w = K.AI_WEATHER_DEEP_FOG;
    set(w);
  },
  IfCurrentMoveEffectEqualTo: ([v, to]) => { if (moveData(G.ai.move).effect === v) jump(to); },
  IfCurrentMoveEffectNotEqualTo: ([v, to]) => { if (moveData(G.ai.move).effect !== v) jump(to); },
  IfStatStageLessThan: ([b, st, v, to]) => { if (G.battleMons[battlerOf(b)].statBoosts[st] < v) jump(to); },
  IfStatStageGreaterThan: ([b, st, v, to]) => { if (G.battleMons[battlerOf(b)].statBoosts[st] > v) jump(to); },
  IfStatStageEqualTo: ([b, st, v, to]) => { if (G.battleMons[battlerOf(b)].statBoosts[st] === v) jump(to); },
  IfStatStageNotEqualTo: ([b, st, v, to]) => { if (G.battleMons[battlerOf(b)].statBoosts[st] !== v) jump(to); },
  IfCurrentMoveKills: ([useRoll, to]) => { if (currentMoveKills(useRoll === 1) === true) jump(to); },
  IfCurrentMoveDoesNotKill: ([useRoll, to]) => { if (currentMoveKills(useRoll === 1) === false) jump(to); },
  IfMoveKnown: ([inB, move, to]) => { if (moveKnown(inB, (mv) => mv === move) === true) jump(to); },
  IfMoveNotKnown: ([inB, move, to]) => { if (moveKnown(inB, (mv) => mv === move) === false) jump(to); },
  IfMoveEffectKnown: ([inB, eff, to]) => { if (moveEffectKnown(inB, eff) === true) jump(to); },
  IfMoveEffectNotKnown: ([inB, eff, to]) => { if (moveEffectKnown(inB, eff) === false) jump(to); },
  IfBattlerUnderEffect: ([inB, check, to]) => {
    const e = G.battleMons[battlerOf(inB)].moveEffectsData;
    if (check === K.CHECK_DISABLE && e.disabledTurns) jump(to);
    else if (check === K.CHECK_ENCORE && e.encoredTurns) jump(to);
  },
  IfCurrentMoveMatchesEffect: ([check, to]) => {
    const e = G.battleMons[G.ai.attacker].moveEffectsData;
    if (check === K.CHECK_DISABLE && e.disabledMove === G.ai.move) jump(to);
    else if (check === K.CHECK_ENCORE && e.encoredMove === G.ai.move) jump(to);
  },
  Escape: () => {
    G.ai.stateFlags |= FLAG_DONE | FLAG_ESCAPE | FLAG_BREAK;
  },
  // Bug (kept): these two don't advance the script; only the Safari script, which trainers never run, uses them.
  Dummy3E: () => jump(cursor - 1),
  Dummy3F: () => jump(cursor - 1),
  LoadHeldItem: ([inB]) => set(G.battleMons[battlerOf(inB)].heldItem),
  LoadHeldItemEffect: ([inB]) => {
    const b = battlerOf(inB);
    const item = G.ai.attacker !== b ? G.ai.battlerHeldItems[b] : G.battleMons[b].heldItem;
    set(itemHoldEffect(item));
  },
  LoadGender: ([inB]) => set(G.battleMons[battlerOf(inB)].gender),
  LoadIsFirstTurnInBattle: ([inB]) => {
    set(G.battleMons[battlerOf(inB)].moveEffectsData.fakeOutTurnNumber < G.totalTurns ? 0 : 1);
  },
  LoadStockpileCount: ([inB]) => set(G.battleMons[battlerOf(inB)].moveEffectsData.stockpileCount),
  LoadBattleType: () => set(G.battleType),
  LoadRecycleItem: ([inB]) => set(G.recycleItem[battlerOf(inB)]),
  LoadTypeOfLoadedMove: () => set(moveData(tempValue()).type),
  LoadPowerOfLoadedMove: () => set(moveData(tempValue()).power),
  LoadEffectOfLoadedMove: () => set(moveData(tempValue()).effect),
  LoadProtectChain: ([inB]) => {
    const b = battlerOf(inB);
    const p = G.moveProtect[b];
    const chain = p === K.MOVE_PROTECT || p === K.MOVE_DETECT || p === K.MOVE_ENDURE;
    set(chain ? G.battleMons[b].moveEffectsData.protectSuccessTurns : 0);
  },
  PushAndGoTo: ([to]) => {
    stack.push(cursor);
    if (stack.length > 8) throw new Error("platinumkaizo AI: script stack overflow");
    jump(to);
  },
  GoTo: ([to]) => jump(to),
  PopOrEnd: () => {
    const back = stack.pop();
    if (back !== undefined) jump(back);
    else G.ai.stateFlags |= FLAG_DONE;
  },
  IfLevel: ([op, to]) => {
    const a = G.battleMons[G.ai.attacker].level;
    const d = G.battleMons[G.ai.defender].level;
    if ((op === K.CHECK_HIGHER_THAN_TARGET && a > d) || (op === K.CHECK_LOWER_THAN_TARGET && a < d) || (op === K.CHECK_EQUAL_TO_TARGET && a === d)) jump(to);
  },
  IfTargetIsTaunted: ([to]) => { if (G.battleMons[G.ai.defender].moveEffectsData.tauntedTurns) jump(to); },
  IfTargetIsNotTaunted: ([to]) => { if (!G.battleMons[G.ai.defender].moveEffectsData.tauntedTurns) jump(to); },
  IfTargetIsPartner: ([to]) => { if ((G.ai.attacker & 1) === (G.ai.defender & 1)) jump(to); },
  FlagBattlerIsType: ([inB, type]) => set(monHasType(battlerOf(inB), type) ? 1 : 0),
  IfActivatedFlashFire: ([inB, to]) => { if (G.battleMons[battlerOf(inB)].moveEffectsData.flashFire) jump(to); },
  IfHeldItemEqualTo: ([inB, expected, to]) => {
    const b = battlerOf(inB);
    const item = (b & 1) === (G.ai.attacker & 1) ? G.battleMons[b].heldItem : G.ai.battlerHeldItems[b];
    if (item === expected) jump(to);
  },
  IfFieldConditionsMask: ([m, to]) => { if (G.fieldConditionsMask & m) jump(to); },
  LoadSpikesLayers: ([inB, cond]) => {
    const side = sideOf(battlerOf(inB));
    if (cond === K.SIDE_CONDITION_SPIKES) set(G.spikesLayers[side]);
    else if (cond === K.SIDE_CONDITION_TOXIC_SPIKES) set(G.toxicSpikesLayers[side]);
  },
  IfAnyPartyMemberIsWounded: ([inB, to]) => {
    const b = battlerOf(inB);
    // Bug (kept): fainted party members count as wounded.
    if (G.parties[b].some((m, i) => i !== G.selectedPartySlot[b] && m.hp !== m.maxHP)) jump(to);
  },
  IfAnyPartyMemberUsedPP: ([inB, to]) => {
    const b = battlerOf(inB);
    if (G.parties[b].some((m, i) => i !== G.selectedPartySlot[b] && m.pp.some((pp, j) => pp !== m.maxPP[j]))) jump(to);
  },
  LoadFlingPower: ([inB]) => {
    const m = G.battleMons[battlerOf(inB)];
    set(m.moveEffectsData.embargoTurns ? 0 : itemFling(m.heldItem));
  },
  LoadCurrentMovePP: () => set(G.battleMons[G.ai.attacker].ppCur[G.ai.moveSlot]),
  IfCanUseLastResort: ([inB, to]) => {
    const m = G.battleMons[battlerOf(inB)];
    let n = 0;
    while (n < LEARNED_MOVES_MAX && m.moves[n] !== 0) n++;
    if (m.moveEffectsData.lastResortCount >= n - 1 && n > 1) jump(to);
  },
  LoadCurrentMoveClass: () => set(moveData(G.ai.move).class),
  LoadDefenderLastUsedMoveClass: () => set(moveData(G.movePrevByBattler[G.ai.defender]).class),
  LoadBattlerSpeedRank: ([inB]) => {
    const b = battlerOf(inB);
    const order = Array.from({ length: G.maxBattlers }, (_, i) => i);
    for (let i = 0; i < G.maxBattlers - 1; i++) {
      for (let j = i + 1; j < G.maxBattlers; j++) {
        // A tie that drew "tie" swaps too (the result is non-zero).
        if (compareSpeed(order[i], order[j]) !== 0) [order[i], order[j]] = [order[j], order[i]];
      }
    }
    set(order.indexOf(b));
  },
  LoadBattlerTurnCount: ([inB]) => set(G.totalTurns - G.battleMons[battlerOf(inB)].moveEffectsData.fakeOutTurnNumber),
  IfPartyMemberDealsMoreDamage: ([vary, to]) => {
    const a = G.ai.attacker;
    const active = maxOf(attackerDists(a, vary === 1));
    const others: Dist[] = [];
    G.parties[a].forEach((pm, i) => {
      if (i === G.selectedPartySlot[a] || pm.hp === 0 || pm.speciesId === 0) return;
      // Bug: estimated as the AI battler (its stats, level, types), with the party Pokémon's moves, IVs and item.
      others.push(maxOf(allDamageDists(a, pm.moves, pm.heldItem, pm.ivs, pm.ability, 0, vary === 1)));
    });
    let p = 0;
    for (const o of active) p += o.p * (1 - others.reduce((q, d) => q * cdfAtMost(d, o.v), 1));
    if (chooseAnswer([{ v: true, p }, { v: false, p: 1 - p }])) jump(to);
  },
  IfHasSuperEffectiveMove: ([to]) => { if (aiHasSuperEffectiveMove(G.ai.attacker, true)) jump(to); },
  IfBattlerDealsMoreDamage: ([inB, vary, to]) => {
    const a = G.ai.attacker;
    const ai = maxOf(attackerDists(a, vary === 1));
    const b = battlerOf(inB);
    const m = G.battleMons[b];
    const roll = rollFor(vary === 1);
    // Bug: the battler's last move with the AI's IVs, against the AI's defender.
    const theirs = aiCalcDamage(G.movePrevByBattler[b], m.heldItem, ivsOf(a), b, battlerAbility(b), m.moveEffectsData.embargoTurns, roll);
    let p = 0;
    for (const t of theirs) p += t.p * ai.reduce((s, o) => s + (t.v > o.v ? o.p : 0), 0);
    if (chooseAnswer([{ v: true, p }, { v: false, p: 1 - p }])) jump(to);
  },
  SumPositiveStatStages: ([inB]) => {
    set(G.battleMons[battlerOf(inB)].statBoosts.reduce((s, x) => s + (x > 6 ? x - 6 : 0), 0));
  },
  DiffStatStages: ([inB, st]) => set(G.battleMons[battlerOf(inB)].statBoosts[st] - G.battleMons[G.ai.attacker].statBoosts[st]),
  IfBattlerHasHigherStat: ([inB, st, to]) => { const [x, y] = stats(battlerOf(inB), st); if (x < y) jump(to); },
  IfBattlerHasLowerStat: ([inB, st, to]) => { const [x, y] = stats(battlerOf(inB), st); if (x > y) jump(to); },
  IfBattlerHasEqualStat: ([inB, st, to]) => { const [x, y] = stats(battlerOf(inB), st); if (x === y) jump(to); },
  CheckIfHighestDamageWithPartner: ([vary]) => {
    if (!aiEstimatesDamage(G.ai.move)) {
      set(K.AI_NO_COMPARISON_MADE);
      return;
    }
    const a = G.ai.attacker;
    const slot = G.ai.moveSlot;
    const mine = joint(attackerDists(a, vary === 1));
    // The partner (itself in singles) is estimated again, with its own draws.
    const partnerMax = maxOf(attackerDists(partnerOf(a), vary === 1));
    let p = 0;
    for (const o of mine) {
      const md = o.vals[slot];
      if (o.vals.some((x) => x > md)) continue;
      p += o.p * cdfAtMost(partnerMax, md);
    }
    set(chooseAnswer([{ v: true, p }, { v: false, p: 1 - p }]) ? K.AI_MOVE_IS_HIGHEST_DAMAGE : K.AI_NOT_HIGHEST_DAMAGE);
  },
  IfBattlerFainted: ([inB, to]) => { if (G.battlersSwitchingMask & (1 << battlerOf(inB))) jump(to); },
  IfBattlerNotFainted: ([inB, to]) => { if (!(G.battlersSwitchingMask & (1 << battlerOf(inB)))) jump(to); },
  LoadAbility: ([inB]) => set(battlerAbility(battlerOf(inB))),
};

const itemHoldEffect = (item: number): number => itemData(item).holdEffect;
const itemFling = (item: number): number => itemData(item).fling;

function stats(b: number, st: number): [number, number] {
  const a = G.battleMons[G.ai.attacker];
  const m = G.battleMons[b];
  switch (st) {
    case K.BATTLE_STAT_HP: return [a.curHP, m.curHP];
    case K.BATTLE_STAT_ATTACK: return [a.attack, m.attack];
    case K.BATTLE_STAT_DEFENSE: return [a.defense, m.defense];
    case K.BATTLE_STAT_SP_ATTACK: return [a.spAttack, m.spAttack];
    case K.BATTLE_STAT_SP_DEFENSE: return [a.spDefense, m.spDefense];
    case K.BATTLE_STAT_SPEED: return [a.speed, m.speed];
    default: return [0, 0];
  }
}

/** IfCurrentMoveKills / DoesNotKill: true / false, or null when the AI doesn't estimate this move. */
function currentMoveKills(useRoll: boolean): boolean | null {
  const mv = G.ai.move;
  if (!aiEstimatesDamage(mv)) return null;
  const a = G.ai.attacker;
  const m = G.battleMons[a];
  const hp = G.battleMons[G.ai.defender].curHP;
  const dist = (roll: number) => aiCalcDamage(mv, m.heldItem, ivsOf(a), a, battlerAbility(a), m.moveEffectsData.embargoTurns, roll);
  if (!useRoll) return chooseAnswer(dist(100).map((o) => ({ v: hp <= o.v, p: o.p })));
  const d100 = dist(100);
  if (d100.length === 1) return splitRoll(G.ai.moveSlot, (r) => hp <= dist(r)[0].v);
  const roll = splitRoll(G.ai.moveSlot, (r) => r);
  return chooseAnswer(dist(roll).map((o) => ({ v: hp <= o.v, p: o.p })));
}

/** IfMoveKnown / NotKnown: true if known, false if not, null when the command checks nothing (no jump either way). */
function moveKnown(inB: number, test: (mv: number) => boolean): boolean | null {
  const b = battlerOf(inB);
  switch (inB) {
    case AI_BATTLER_ATTACKER: return G.battleMons[b].moves.some(test);
    case AI_BATTLER_ATTACKER_PARTNER: return G.battleMons[b].curHP === 0 ? null : G.battleMons[b].moves.some(test);
    case AI_BATTLER_DEFENDER: return G.ai.battlerMoves[b].some(test);
    default: return null;
  }
}
function moveEffectKnown(inB: number, eff: number): boolean | null {
  const b = battlerOf(inB);
  const has = (list: number[]) => list.some((mv) => mv !== 0 && moveData(mv).effect === eff);
  switch (inB) {
    case AI_BATTLER_ATTACKER: return has(G.battleMons[b].moves);
    case AI_BATTLER_DEFENDER: return has(G.ai.battlerMoves[b]);
    default: return null;
  }
}

// ---------- The evaluation loop ----------

const stack: number[] = [];

/** TrainerAI_Init */
export function trainerAiInit(battler: number, initScore: number): void {
  const ai = G.ai;
  ai.moveSlot = 0;
  ai.move = 0;
  ai.calcTemp = 0;
  ai.stateFlags = 0;
  for (let i = 0; i < LEARNED_MOVES_MAX; i++) ai.moveScore[i] = initScore & (1 << i) ? 100 : 0;
  const invalid = checkInvalidMoves(battler);
  for (let i = 0; i < LEARNED_MOVES_MAX; i++) {
    if (invalid & (1 << i)) ai.moveScore[i] = 0;
    // moveDamageRolls: 100 - Random() % 16, kept undrawn (lazy.ts).
    ai.rolls[i] = ALL_ROLLS();
  }
  stack.length = 0;
  ai.thinkingMask = G.battleType & K.BATTLE_TYPE_ROAMER ? AI_FLAG_ROAMING_POKEMON : G.trainerAiMask[battler] >>> 0;
  if (G.battleType & K.BATTLE_TYPE_DOUBLES) ai.thinkingMask = (ai.thinkingMask | AI_FLAG_TAG_STRATEGY) >>> 0;
}

/** TrainerAI_RecordLastMove */
function recordLastMove(): void {
  const d = G.ai.defender;
  const seen = G.ai.battlerMoves[d];
  const last = G.movePrevByBattler[d];
  for (let i = 0; i < LEARNED_MOVES_MAX; i++) {
    if (seen[i] === last) break;
    if (seen[i] === 0) {
      seen[i] = last;
      break;
    }
  }
}

const STEP_LIMIT = 100000;

/** Runs the script from `entry` for the move in the current slot until it's done (one pass of TrainerAI_EvalMoves). */
function evalSlot(entry: number): void {
  const ai = G.ai;
  const attacker = G.battleMons[ai.attacker];
  cursor = entry;
  ai.move = attacker.ppCur[ai.moveSlot] === 0 ? 0 : attacker.moves[ai.moveSlot];
  if (ai.move === 0) {
    ai.moveScore[ai.moveSlot] = 0;
    ai.stateFlags |= FLAG_DONE;
  }
  let steps = 0;
  while (!(ai.stateFlags & FLAG_DONE)) {
    const [op, ...args] = SCRIPT.code[cursor] as [string, ...number[]];
    cursor++;
    CMDS[op](args);
    if (++steps > STEP_LIMIT) throw new Error(`platinumkaizo AI: script loops at command ${cursor - 1} (${op})`);
  }
  ai.stateFlags &= ~FLAG_DONE;
}

/** The flag loop of MainSingles / MainDoubles as the game runs it: each flag bit's script over the move slots. */
function runFlags(mask: number): void {
  const ai = G.ai;
  for (let bit = 0; mask; bit++, mask >>>= 1) {
    if (mask & 1) {
      for (;;) {
        evalSlot(SCRIPT.table[bit]);
        ai.moveSlot++;
        if (ai.moveSlot >= LEARNED_MOVES_MAX || ai.stateFlags & FLAG_BREAK) break;
      }
    }
    ai.moveSlot = 0;
  }
}

/** Every flag bit's script for one move slot. */
function runFlagsForSlot(mask: number, slot: number): void {
  for (let bit = 0; mask; bit++, mask >>>= 1) {
    if (!(mask & 1)) continue;
    G.ai.moveSlot = slot;
    evalSlot(SCRIPT.table[bit]);
  }
}

/** The slots that count for the best score: slot 0 always, the others only with a move. */
const countedSlots = (attacker: number): number[] =>
  [0, 1, 2, 3].filter((i) => i === 0 || G.battleMons[attacker].moves[i] !== 0);

/** The best-scored slots of a score vector (MainSingles / MainDoubles: u8 compare, first slot first). */
function bestOf(scores: number[], counted: number[]): { slots: number[]; score: number } {
  let best = scores[0];
  let slots = [0];
  for (const i of counted) {
    if (i === 0) continue;
    if (scores[i] === best) slots.push(i);
    if (scores[i] > best) {
      best = scores[i];
      slots = [i];
    }
  }
  return { slots, score: best };
}

// ---------- Exact odds by move slot ----------
//
// The random numbers the script draws for one move (IfRandom..., guessed abilities, speed ties, the Psywave /
// Magnitude estimates) change only that move's score, so instead of trying every combination across the four moves
// (and, in doubles, across the three targets), each slot's score is worked out on its own, with its exact odds
// (a nested Rng.enumerate from the same state), and the AI's pick then follows from those. This assumes that one
// slot's evaluation doesn't read what another left behind: true for the vanilla script, whose every routine loads
// calcTemp before it tests it; the AI's speed values are the same deterministic numbers whichever comparison wrote
// them; Quick Claw's per-turn draw is made beforehand (predrawQuickClaw).
// `plainEval.on` runs the game's own loop with one random choice at a time instead, for the tests.

export const plainEval = { on: false };
const NESTED = { exactMs: 4000, maxRuns: 50000 };
/** Set when a nested enumeration had to sample: the turn's odds are then approximate. */
export const evalStatus = { approximate: false };
const evalCache = new Map<string, TargetEval>();
export function resetEvalCache(): void {
  evalCache.clear();
  evalStatus.approximate = false;
}

interface TargetEval {
  /** "slot:maxScore" → probability (the tie-break between equal best slots included). */
  outcomes: { slot: number; score: number; p: number }[];
  /** Each slot's final score distribution. */
  scores: Map<number, number>[];
}

function cloneState(s: BattleState): BattleState {
  const { rng, ai, ...rest } = s;
  const { calcTemp, ...aiRest } = ai;
  const copy = structuredClone({ ...rest, ai: { ...aiRest, calcTemp: typeof calcTemp === "number" ? calcTemp : 0 } }) as BattleState;
  copy.rng = rng;
  return copy;
}

/** TrainerAI_Init and the flag scripts on one target, as the distribution of the slot picked and its score. */
function evalTarget(attacker: number, defender: number): TargetEval {
  const ai = G.ai;
  trainerAiInit(attacker, 0xf);
  ai.defender = defender;
  if ((defender & 1) !== (attacker & 1)) recordLastMove();
  const key = JSON.stringify([attacker, defender, debugLazy.eager, G.aiSwitchedPartySlot, G.quickClaw, ai.battlerMoves, ai.trainerItems]);
  const hit = evalCache.get(key);
  if (hit) return hit;
  const mask = ai.thinkingMask;
  const base = G;
  const snapshot = cloneState(base);
  const dists: Dist[] = [];
  for (let slot = 0; slot < LEARNED_MOVES_MAX; slot++) {
    const { outcomes, exact } = Rng.enumerate((rng) => {
      const s = cloneState(snapshot);
      s.rng = rng;
      setState(s);
      stack.length = 0;
      runFlagsForSlot(mask, slot);
      return G.ai.moveScore[slot];
    }, NESTED);
    if (!exact) evalStatus.approximate = true;
    const m = new Map<number, number>();
    for (const o of outcomes) m.set(o.result, (m.get(o.result) ?? 0) + o.p);
    dists.push([...m].map(([v, p]) => ({ v, p })));
  }
  setState(base);
  const counted = countedSlots(attacker);
  const out = new Map<string, { slot: number; score: number; p: number }>();
  const walk = (i: number, scores: number[], p: number): void => {
    if (i === LEARNED_MOVES_MAX) {
      const { slots, score } = bestOf(scores, counted);
      slots.forEach((slot, k) => {
        const q = slots.length === 1 ? 1 : modProb(slots.length, k);
        const id = `${slot}:${score}`;
        const o = out.get(id);
        if (o) o.p += p * q;
        else out.set(id, { slot, score, p: p * q });
      });
      return;
    }
    for (const d of dists[i]) walk(i + 1, [...scores, d.v], p * d.p);
  };
  walk(0, [], 1);
  const res: TargetEval = { outcomes: [...out.values()], scores: dists.map((d) => new Map(d.map((x) => [x.v, x.p]))) };
  evalCache.set(key, res);
  return res;
}

/** One target's pick: the slot and its score (the plain loop, or a single choice over evalTarget's outcomes). */
function pickOnTarget(attacker: number, defender: number): { slot: number; score: number } {
  const ai = G.ai;
  if (plainEval.on) {
    trainerAiInit(attacker, 0xf);
    ai.defender = defender;
    if ((defender & 1) !== (attacker & 1)) recordLastMove();
    runFlags(ai.thinkingMask);
    scoreLog.set(defender, ai.moveScore.map((s) => new Map([[s, 1]])));
    const { slots, score } = bestOf(ai.moveScore, countedSlots(attacker));
    return { slot: slots.length === 1 ? slots[0] : slots[G.rng.mod(slots.length)], score };
  }
  const e = evalTarget(attacker, defender);
  scoreLog.set(defender, e.scores);
  const o = e.outcomes.length === 1 ? e.outcomes[0] : e.outcomes[G.rng.choose(e.outcomes.map((x) => x.p))];
  return { slot: o.slot, score: o.score };
}

/** TrainerAI_Main: the move slot the AI picks; G.ai.selectedTarget[attacker] holds its target. */
export function trainerAiMain(battler: number): number {
  const ai = G.ai;
  ai.attacker = battler;
  if (!(G.battleType & K.BATTLE_TYPE_DOUBLES)) {
    const defender = randomOpponent(battler);
    const { slot } = pickOnTarget(battler, defender);
    ai.defender = defender;
    ai.selectedTarget[battler] = defender;
    return slot;
  }
  // Doubles. (TrainerAI_Main first picks a random defender and runs TrainerAI_Init; MainDoubles redoes both for every
  // target, so those draws change nothing and aren't made here.)
  const actionFor = [-1, -1, -1, -1];
  const maxFor = [-1, -1, -1, -1];
  for (let b = 0; b < 4; b++) {
    if (b === battler || G.battleMons[b].curHP === 0) continue;
    const { slot, score } = pickOnTarget(battler, b);
    actionFor[b] = slot;
    maxFor[b] = score;
    // Moves on the ally scored below 100 are never picked.
    if (b === (battler ^ 2) && maxFor[b] < 100) maxFor[b] = -1;
  }
  let max = maxFor[0];
  let targets = [0];
  for (let b = 1; b < 4; b++) {
    if (maxFor[b] === max) targets.push(b);
    if (maxFor[b] > max) {
      max = maxFor[b];
      targets = [b];
    }
  }
  const target = targets.length === 1 ? targets[0] : targets[G.rng.mod(targets.length)];
  ai.selectedTarget[battler] = target;
  ai.defender = target;
  // Every target fainted (can't happen in a real battle): slot -1 reads as slot 0.
  const slot = Math.max(0, actionFor[target]);
  const move = G.battleMons[battler].moves[slot];
  if (moveData(move).range === K.RANGE_USER_OR_ALLY && sideOf(target) === 0) ai.selectedTarget[battler] = battler;
  if (move === K.MOVE_CURSE && !monHasType(battler, K.TYPE_GHOST)) ai.selectedTarget[battler] = battler;
  return slot;
}
