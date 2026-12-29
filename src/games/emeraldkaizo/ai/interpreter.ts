// The AI script interpreter (battle_ai_script_commands.c): BattleAI_SetupAIData, BattleAI_ChooseMoveOrAction (singles
// and doubles), the per-move script loop and every script command, run over the scripts parsed from
// data/battle_ai_scripts.s at build time (data.ts). Our own code: the rules are the game's.
//
// Vanilla bugs kept (BUGFIX is not defined in EK's config.h), each marked "Bug:" below:
// - score is an s8: a score pushed past 127 wraps negative, and then Cmd_score floors it to 0;
// - if_type_effectiveness / get_highest_type_effectiveness never see "doesn't affect" (TypeCalc doesn't set
//   gMoveResultFlags), so an immune type paired with a resisting or weak one reads as ×0.25 / ×0.5 / ×1, and Levitate
//   reads as neutral;
// - if_cant_faint doesn't round 0 damage up to 1;
// - get_weather leaves the last funcResult when there is no weather;
// - if_has_move_with_effect on the target checks the AI's own move slots for being empty;
// - get_hold_effect on another battler looks up the recorded hold effect as if it were an item number;
// - if_holds_item ORs the item's two bytes instead of joining them, and compares the target's recorded hold effect;
// - if_status_in_party compares the whole status word for equality (so STATUS1_ANY never matches);
// - if_doesnt_have_move on AI_USER_PARTNER checks the AI's own moves.
// The scripts' own bugs (Counter / Mirror Coat type lists, Foresight checking the user, the swapped hail / sandstorm
// checks of semi-invulnerable moves, Facade checking the target, AI_TrySunnyDayStart's stale funcResult) come with
// the scripts, built without BUGFIX.

import {
  K, SCRIPTS, abilityId, gBattleMoves, holdEffectById, holdEffectOf, itemId, moveById, moveEffect, moveId, moveTarget,
  moveType, speciesAbilities, trainerAiFlags, MOVE_TARGET_BOTH, MOVE_TARGET_USER, MOVE_TARGET_USER_OR_SELECTED,
} from "./data.ts";
import { AI_CalcDmg, CheckMoveLimitations, GetWhoStrikesFirst, IS_BATTLER_OF_TYPE, TypeCalc } from "./damage.ts";
import { ALL_ROLLS, lazy, resultValue, splitRoll, testResult } from "./lazy.ts";
import {
  BATTLE_OPPOSITE, BATTLE_PARTNER, BIT_FLANK, BIT_SIDE, G, GET_BATTLER_SIDE, MAX_BATTLERS_COUNT, MAX_MON_MOVES,
  PARTY_SIZE, div, gBitTable, toS8, toU8,
} from "./state.ts";

export const AI_CHOICE_FLEE = 4;
export const AI_CHOICE_WATCH = 5;

const AI_ACTION_DONE = 1 << 0;
const AI_ACTION_FLEE = 1 << 1;
const AI_ACTION_WATCH = 1 << 2;
const AI_ACTION_DO_NOT_ATTACK = 1 << 3;

const AI_TARGET = 0;
const AI_USER = 1;
const AI_TARGET_PARTNER = 2;
const AI_USER_PARTNER = 3;

const MOVE_POWER_OTHER = 0;
const MOVE_NOT_MOST_POWERFUL = 1;
const MOVE_MOST_POWERFUL = 2;

const AI_EFFECTIVENESS_x4 = 160;
const AI_EFFECTIVENESS_x2 = 80;
const AI_EFFECTIVENESS_x1 = 40;
const AI_EFFECTIVENESS_x0_5 = 20;
const AI_EFFECTIVENESS_x0_25 = 10;

/** sIgnoredPowerfulMoveEffects */
const IGNORED_POWERFUL_EFFECTS = new Set(
  ["EXPLOSION", "DREAM_EATER", "RAZOR_WIND", "SKY_ATTACK", "RECHARGE", "SKULL_BASH", "SOLAR_BEAM", "SPIT_UP",
    "FOCUS_PUNCH", "SUPERPOWER", "ERUPTION", "OVERHEAT"].map((e) => K[`EFFECT_${e}`]),
);

/** The AI's aiFlags for this battle (the trainer's, both trainers' in a two-trainer battle, plus doubles). */
export function battleAiFlags(): number {
  let f = trainerAiFlags(G.trainerA);
  if (G.battleTypeFlags & K.BATTLE_TYPE_TWO_OPPONENTS) f |= trainerAiFlags(G.trainerB);
  if (G.battleTypeFlags & K.BATTLE_TYPE_DOUBLE) f |= K.AI_SCRIPT_DOUBLE_BATTLE;
  return f >>> 0;
}

/** BattleAI_SetupAIData */
export function BattleAI_SetupAIData(defaultScoreMoves: number): void {
  const ai = G.ai;
  ai.aiState = 0;
  ai.movesetIndex = 0;
  ai.moveConsidered = "MOVE_NONE";
  ai.funcResult = 0;
  ai.aiAction = 0;
  ai.aiLogicId = 0;
  for (let i = 0; i < MAX_MON_MOVES; i++) {
    ai.score[i] = defaultScoreMoves & 1 ? 100 : 0;
    defaultScoreMoves >>= 1;
  }
  const moveLimitations = CheckMoveLimitations(G.activeBattler, 0);
  for (let i = 0; i < MAX_MON_MOVES; i++) {
    if (gBitTable(i) & moveLimitations) ai.score[i] = 0;
    // simulatedRNG[i] = 100 - Random() % 16, drawn only where read (lazy.ts).
    G.rolls[i] = ALL_ROLLS();
  }
  G.battlerAI = G.activeBattler;
  // In doubles the game picks a random opposing target here, but ChooseMoveOrAction_Doubles always replaces it.
  G.battlerTarget = BATTLE_OPPOSITE(G.battlerAI);
  ai.aiFlags = battleAiFlags();
}

/** RecordLastUsedMoveByTarget */
function RecordLastUsedMoveByTarget(): void {
  const used = G.history.usedMoves[G.battlerTarget];
  const last = G.lastMoves[G.battlerTarget];
  for (let i = 0; i < MAX_MON_MOVES; i++) {
    if (used[i] === last) break;
    if (used[i] === "MOVE_NONE") {
      used[i] = last;
      break;
    }
  }
}

/** The flag loop: each set flag's script over the four moves. */
function runScripts(): void {
  let flags = G.ai.aiFlags >>> 0;
  G.ai.aiLogicId = 0;
  G.ai.movesetIndex = 0;
  while (flags !== 0) {
    if (flags & 1) doAIProcessing();
    flags >>>= 1;
    G.ai.aiLogicId++;
    G.ai.movesetIndex = 0;
  }
}

/** BattleAI_DoAIProcessing */
function doAIProcessing(): void {
  const ai = G.ai;
  const mon = G.battleMons[G.battlerAI];
  for (;;) {
    const i = ai.movesetIndex;
    ai.moveConsidered = mon.pp[i] === 0 ? "MOVE_NONE" : mon.moves[i];
    if (ai.moveConsidered !== "MOVE_NONE") runScript(SCRIPTS.table[ai.aiLogicId]);
    else ai.score[i] = 0;
    ai.aiAction &= ~AI_ACTION_DONE;
    ai.movesetIndex++;
    if (ai.movesetIndex >= MAX_MON_MOVES || ai.aiAction & AI_ACTION_DO_NOT_ATTACK) break;
  }
}

/** Picks among the best-scoring moves at random (moves past slot 0 that are MOVE_NONE are skipped). */
function pickBest(): { index: number; best: number } {
  const mon = G.battleMons[G.battlerAI];
  // currentMoveArray is a u8 array, the scores s8 (never negative after Cmd_score's floor).
  let best = toU8(G.ai.score[0]);
  let considered = [0];
  for (let i = 1; i < MAX_MON_MOVES; i++) {
    if (mon.moves[i] === "MOVE_NONE") continue;
    if (best === G.ai.score[i]) considered.push(i);
    if (best < G.ai.score[i]) {
      best = toU8(G.ai.score[i]);
      considered = [i];
    }
  }
  return { index: considered.length === 1 ? considered[0] : considered[G.rng.mod(considered.length)], best };
}

/** Scores the AI's moves per target, for the page. */
export const scoreLog = new Map<number, number[]>();

function ChooseMoveOrAction_Singles(): number {
  RecordLastUsedMoveByTarget();
  runScripts();
  scoreLog.set(G.battlerTarget, [...G.ai.score]);
  if (G.ai.aiAction & AI_ACTION_FLEE) return AI_CHOICE_FLEE;
  if (G.ai.aiAction & AI_ACTION_WATCH) return AI_CHOICE_WATCH;
  return pickBest().index;
}

function ChooseMoveOrAction_Doubles(): number {
  const ai = G.battlerAI;
  const actionOrMoveIndex = [0xff, 0xff, 0xff, 0xff];
  const bestForTarget = [-1, -1, -1, -1];
  for (let i = 0; i < MAX_BATTLERS_COUNT; i++) {
    if (i === ai || G.battleMons[i].hp === 0) continue;
    BattleAI_SetupAIData(0xf);
    G.battlerTarget = i;
    if ((i & BIT_SIDE) !== (ai & BIT_SIDE)) RecordLastUsedMoveByTarget();
    runScripts();
    scoreLog.set(i, [...G.ai.score]);
    if (G.ai.aiAction & AI_ACTION_FLEE) actionOrMoveIndex[i] = AI_CHOICE_FLEE;
    else if (G.ai.aiAction & AI_ACTION_WATCH) actionOrMoveIndex[i] = AI_CHOICE_WATCH;
    else {
      const { index, best } = pickBest();
      actionOrMoveIndex[i] = index;
      bestForTarget[i] = best;
      // Don't use a move against the ally with fewer than 100 points.
      if (i === BATTLE_PARTNER(ai) && bestForTarget[i] < 100) bestForTarget[i] = -1;
    }
  }
  let most = bestForTarget[0];
  let targets = [0];
  for (let i = 1; i < MAX_BATTLERS_COUNT; i++) {
    if (most === bestForTarget[i]) targets.push(i);
    if (most < bestForTarget[i]) {
      most = bestForTarget[i];
      targets = [i];
    }
  }
  G.battlerTarget = targets.length === 1 ? targets[0] : targets[G.rng.mod(targets.length)];
  return actionOrMoveIndex[G.battlerTarget];
}

/** BattleAI_ChooseMoveOrAction: a move slot 0-3, or AI_CHOICE_FLEE / AI_CHOICE_WATCH. */
export function BattleAI_ChooseMoveOrAction(): number {
  const saved = G.currentMove;
  const ret = G.battleTypeFlags & K.BATTLE_TYPE_DOUBLE ? ChooseMoveOrAction_Doubles() : ChooseMoveOrAction_Singles();
  G.currentMove = saved;
  return ret;
}

/** The target OpponentHandleChooseMove sends with the chosen move. */
export function finalTarget(moveIndex: number): number {
  const move = G.battleMons[G.activeBattler].moves[moveIndex];
  let target = G.battlerTarget;
  const t = moveTarget(move);
  if (t & (MOVE_TARGET_USER_OR_SELECTED | MOVE_TARGET_USER)) target = G.activeBattler;
  if (t & MOVE_TARGET_BOTH) {
    target = 0; // B_POSITION_PLAYER_LEFT
    if (G.absentBattlerFlags & gBitTable(target)) target = 2;
  }
  return target;
}

/** AI_CalcDmg + TypeCalc for a move, before the roll: what if_can_faint and get_how_powerful_move_is scale. */
export function aiBaseDamage(move: string, attacker: number, target: number): number {
  G.currentMove = move;
  AI_CalcDmg(attacker, target);
  TypeCalc(move, attacker, target);
  return G.battleMoveDamage;
}

// ---------- The commands ----------

function battlerArg(arg: number): number {
  return arg === AI_USER ? G.battlerAI : G.battlerTarget;
}
/** BattleAI_GetWantedBattler */
function wantedBattler(arg: number): number {
  switch (arg) {
    case AI_USER: return G.battlerAI;
    case AI_USER_PARTNER: return BATTLE_PARTNER(G.battlerAI);
    case AI_TARGET_PARTNER: return BATTLE_PARTNER(G.battlerTarget);
    default: return G.battlerTarget;
  }
}
const hpPercent = (b: number): number => {
  const m = G.battleMons[b];
  return m.maxHP ? Math.floor((100 * m.hp) / m.maxHP) >>> 0 : 0;
};
/** Bytes / halfwords of a script data table, up to its terminator. */
function dataBytes(offset: number): number[] {
  const out: number[] = [];
  for (let i = offset; i < SCRIPTS.data.length && SCRIPTS.data[i] !== 0xff; i++) out.push(SCRIPTS.data[i]);
  return out;
}
function dataHwords(offset: number): number[] {
  const out: number[] = [];
  for (let i = offset; i + 1 < SCRIPTS.data.length; i += 2) {
    const v = SCRIPTS.data[i] | (SCRIPTS.data[i + 1] << 8);
    if (v === 0xffff) break;
    out.push(v);
  }
  return out;
}

/** The type-effectiveness value the AI commands read (40 = neutral), as the game's TypeCalc leaves it. */
function aiEffectiveness(move: string): number {
  G.battleMoveDamage = AI_EFFECTIVENESS_x1;
  G.currentMove = move;
  TypeCalc(move, G.battlerAI, G.battlerTarget); // Bug: the flags it returns are dropped (see the top of the file).
  let d = G.battleMoveDamage;
  if (d === 120) d = AI_EFFECTIVENESS_x2;
  if (d === 240) d = AI_EFFECTIVENESS_x4;
  if (d === 30) d = AI_EFFECTIVENESS_x0_5;
  if (d === 15) d = AI_EFFECTIVENESS_x0_25;
  // gMoveResultFlags & MOVE_RESULT_DOESNT_AFFECT_FOE: always 0 here.
  G.battleMoveDamage = d;
  return d;
}

/** get_how_powerful_move_is, with the damage rolls drawn only as far as the answer needs. */
function howPowerful(): number | ReturnType<typeof lazy> {
  const ai = G.ai;
  const idx = ai.movesetIndex;
  const considered = ai.moveConsidered;
  if (gBattleMoves(considered).power <= 1 || IGNORED_POWERFUL_EFFECTS.has(moveEffect(considered))) return MOVE_POWER_OTHER;
  const mon = G.battleMons[G.battlerAI];
  const base: (number | null)[] = mon.moves.map((m) => {
    if (m === "MOVE_NONE" || IGNORED_POWERFUL_EFFECTS.has(moveEffect(m)) || gBattleMoves(m).power <= 1) return null;
    return aiBaseDamage(m, G.battlerAI, G.battlerTarget);
  });
  const dmg = (j: number, r: number) => Math.max(1, div(base[j]! * r, 100));
  const range = (j: number) => {
    const vals = G.rolls[j].map((r) => dmg(j, r));
    return [Math.min(...vals), Math.max(...vals)];
  };
  // Decided without a draw?
  const [minIdx, maxIdx] = range(idx);
  let surelyMost = true;
  for (let j = 0; j < MAX_MON_MOVES; j++) {
    if (j === idx || base[j] === null) continue;
    const [mn, mx] = range(j);
    if (mn > maxIdx) return MOVE_NOT_MOST_POWERFUL;
    if (mx > minIdx) surelyMost = false;
  }
  if (surelyMost) return MOVE_MOST_POWERFUL;
  return lazy([MOVE_NOT_MOST_POWERFUL, MOVE_MOST_POWERFUL], () => {
    // Split this move's roll by what it decides: beaten for sure, strongest for sure, or (when another move's roll
    // still matters) its exact damage.
    const key = splitRoll(idx, (r) => {
      const v = dmg(idx, r);
      let mixed = false;
      for (let j = 0; j < MAX_MON_MOVES; j++) {
        if (j === idx || base[j] === null) continue;
        const vals = G.rolls[j].map((rr) => dmg(j, rr));
        if (vals.every((x) => x > v)) return "not";
        if (!vals.every((x) => x <= v)) mixed = true;
      }
      return mixed ? `v${v}` : "most";
    });
    if (key === "not") return MOVE_NOT_MOST_POWERFUL;
    if (key === "most") return MOVE_MOST_POWERFUL;
    const v = Number(key.slice(1));
    for (let j = 0; j < MAX_MON_MOVES; j++) {
      if (j === idx || base[j] === null) continue;
      if (!splitRoll(j, (r) => dmg(j, r) <= v)) return MOVE_NOT_MOST_POWERFUL;
    }
    return MOVE_MOST_POWERFUL;
  });
}

/** get_ability: what the AI believes the battler's ability is (a guess between two when it hasn't seen it). */
function getAbility(battler: number): number | ReturnType<typeof lazy> {
  if (G.activeBattler === battler) return abilityId(G.battleMons[battler].ability);
  if (G.history.abilities[battler]) return abilityId(G.history.abilities[battler]);
  const real = G.battleMons[battler].ability;
  if (real === "ABILITY_SHADOW_TAG" || real === "ABILITY_MAGNET_PULL" || real === "ABILITY_ARENA_TRAP") return abilityId(real);
  const [a0, a1] = speciesAbilities(G.battleMons[battler].species);
  if (a0) {
    if (a1) {
      const x0 = abilityId(a0);
      const x1 = abilityId(a1);
      return lazy([x0, x1], () => (G.rng.chance(0.5) ? x0 : x1)); // Random() & 1
    }
    return abilityId(a0);
  }
  return abilityId(a1);
}

/** check_ability: 1 = has it, 0 = doesn't, 2 = can't tell. */
function checkAbility(arg: number, wanted: number): number {
  const battler = wantedBattler(arg);
  let ability: number;
  if (arg === AI_TARGET || arg === AI_TARGET_PARTNER) {
    const real = G.battleMons[battler].ability;
    if (G.history.abilities[battler]) ability = abilityId(G.history.abilities[battler]);
    else if (real === "ABILITY_SHADOW_TAG" || real === "ABILITY_MAGNET_PULL" || real === "ABILITY_ARENA_TRAP") ability = abilityId(real);
    else {
      const [a0, a1] = speciesAbilities(G.battleMons[battler].species);
      if (a0) {
        if (a1) ability = abilityId(a0) !== wanted && abilityId(a1) !== wanted ? abilityId(a0) : 0;
        else ability = abilityId(a0);
      } else ability = abilityId(a1);
    }
  } else {
    ability = abilityId(G.battleMons[battler].ability);
  }
  if (ability === 0) return 2;
  return ability === wanted ? 1 : 0;
}

function countUsablePartyMons(battler: number): number {
  const party = GET_BATTLER_SIDE(battler) === 0 ? G.playerParty : G.enemyParty;
  let on1: number;
  let on2: number;
  if (G.battleTypeFlags & K.BATTLE_TYPE_DOUBLE) {
    on1 = G.battlerPartyIndexes[battler];
    on2 = G.battlerPartyIndexes[battler ^ BIT_FLANK];
  } else {
    on1 = on2 = G.battlerPartyIndexes[battler];
  }
  let n = 0;
  for (let i = 0; i < PARTY_SIZE; i++) {
    const p = party[i];
    if (i !== on1 && i !== on2 && p && p.hp !== 0 && p.species !== "SPECIES_NONE" && p.species !== "SPECIES_EGG") n++;
  }
  return n;
}

/** Runs one script from `start` until it ends (AI_ACTION_DONE). */
function runScript(start: number): void {
  const code = SCRIPTS.code;
  const ai = G.ai;
  const stack: number[] = [];
  let pc = start;
  let guard = 0;
  const jump = (cond: boolean, dest: number) => {
    pc = cond ? dest : pc + 1;
  };
  while (!(ai.aiAction & AI_ACTION_DONE)) {
    if (++guard > 100000) throw new Error("emeraldkaizo AI: script loop");
    const ins = code[pc];
    const op = ins[0] as string;
    const a = ins as number[]; // a[1], a[2]... are the arguments
    const idx = ai.movesetIndex;
    switch (op) {
      case "if_random_less_than": jump(G.rng.below(256, a[1]), a[2]); break;
      case "if_random_greater_than": jump(G.rng.chance((255 - a[1]) / 256), a[2]); break;
      case "if_random_equal": jump(G.rng.chance(1 / 256), a[2]); break;
      case "if_random_not_equal": jump(G.rng.chance(255 / 256), a[2]); break;
      case "score": {
        // Bug: the s8 score wraps past 127 (and is then floored to 0).
        let s = toS8(ai.score[idx] + a[1]);
        if (s < 0) s = 0;
        ai.score[idx] = s;
        pc++;
        break;
      }
      case "if_hp_less_than": jump(hpPercent(battlerArg(a[1])) < a[2], a[3]); break;
      case "if_hp_more_than": jump(hpPercent(battlerArg(a[1])) > a[2], a[3]); break;
      case "if_hp_equal": jump(hpPercent(battlerArg(a[1])) === a[2], a[3]); break;
      case "if_hp_not_equal": jump(hpPercent(battlerArg(a[1])) !== a[2], a[3]); break;
      case "if_status": jump((G.battleMons[battlerArg(a[1])].status1 & a[2]) !== 0, a[3]); break;
      case "if_not_status": jump((G.battleMons[battlerArg(a[1])].status1 & a[2]) === 0, a[3]); break;
      case "if_status2": jump((G.battleMons[battlerArg(a[1])].status2 & a[2]) !== 0, a[3]); break;
      case "if_not_status2": jump((G.battleMons[battlerArg(a[1])].status2 & a[2]) === 0, a[3]); break;
      case "if_status3": jump((G.statuses3[battlerArg(a[1])] & a[2]) !== 0, a[3]); break;
      case "if_not_status3": jump((G.statuses3[battlerArg(a[1])] & a[2]) === 0, a[3]); break;
      case "if_side_affecting": jump((G.sideStatuses[GET_BATTLER_SIDE(battlerArg(a[1]))] & a[2]) !== 0, a[3]); break;
      case "if_not_side_affecting": jump((G.sideStatuses[GET_BATTLER_SIDE(battlerArg(a[1]))] & a[2]) === 0, a[3]); break;
      case "if_less_than": jump(testResult((v) => v < a[1]), a[2]); break;
      case "if_more_than": jump(testResult((v) => v > a[1]), a[2]); break;
      case "if_equal": case "if_equal_": jump(testResult((v) => v === a[1]), a[2]); break;
      case "if_not_equal": case "if_not_equal_": jump(testResult((v) => v !== a[1]), a[2]); break;
      case "if_less_than_ptr": jump(testResult((v) => v < SCRIPTS.data[a[1]]), a[2]); break;
      case "if_more_than_ptr": jump(testResult((v) => v > SCRIPTS.data[a[1]]), a[2]); break;
      case "if_equal_ptr": jump(testResult((v) => v === SCRIPTS.data[a[1]]), a[2]); break;
      case "if_not_equal_ptr": jump(testResult((v) => v !== SCRIPTS.data[a[1]]), a[2]); break;
      case "if_move": jump(moveId(ai.moveConsidered) === a[1], a[2]); break;
      case "if_not_move": jump(moveId(ai.moveConsidered) !== a[1], a[2]); break;
      case "if_in_bytes": { const t = dataBytes(a[1]); jump(testResult((v) => t.includes(v)), a[2]); break; }
      case "if_not_in_bytes": { const t = dataBytes(a[1]); jump(testResult((v) => !t.includes(v)), a[2]); break; }
      case "if_in_hwords": { const t = dataHwords(a[1]); jump(testResult((v) => t.includes(v)), a[2]); break; }
      case "if_not_in_hwords": { const t = dataHwords(a[1]); jump(testResult((v) => !t.includes(v)), a[2]); break; }
      case "if_user_has_attacking_move":
      case "if_user_has_no_attacking_moves": {
        const has = G.battleMons[G.battlerAI].moves.some((m) => m !== "MOVE_NONE" && gBattleMoves(m).power !== 0);
        jump(op === "if_user_has_attacking_move" ? has : !has, a[1]);
        break;
      }
      case "get_turn_count": ai.funcResult = G.battleTurnCounter; pc++; break;
      case "get_type": {
        const user = G.battleMons[G.battlerAI];
        const target = G.battleMons[G.battlerTarget];
        switch (a[1]) {
          case 1: ai.funcResult = user.types[0]; break; // AI_TYPE1_USER
          case 0: ai.funcResult = target.types[0]; break; // AI_TYPE1_TARGET
          case 3: ai.funcResult = user.types[1]; break; // AI_TYPE2_USER
          case 2: ai.funcResult = target.types[1]; break; // AI_TYPE2_TARGET
          case 4: ai.funcResult = moveType(ai.moveConsidered); break; // AI_TYPE_MOVE
        }
        pc++;
        break;
      }
      case "is_of_type": ai.funcResult = IS_BATTLER_OF_TYPE(wantedBattler(a[1]), a[2]) ? 1 : 0; pc++; break;
      case "get_considered_move_power": ai.funcResult = gBattleMoves(ai.moveConsidered).power; pc++; break;
      case "get_how_powerful_move_is": ai.funcResult = howPowerful(); pc++; break;
      case "get_last_used_battler_move": ai.funcResult = moveId(G.lastMoves[battlerArg(a[1])]); pc++; break;
      case "if_user_goes": jump(GetWhoStrikesFirst(G.battlerAI, G.battlerTarget) === a[1], a[2]); break;
      case "if_user_doesnt_go": jump(GetWhoStrikesFirst(G.battlerAI, G.battlerTarget) !== a[1], a[2]); break;
      case "count_usable_party_mons": ai.funcResult = countUsablePartyMons(battlerArg(a[1])); pc++; break;
      case "get_considered_move": ai.funcResult = moveId(ai.moveConsidered); pc++; break;
      case "get_considered_move_effect": ai.funcResult = moveEffect(ai.moveConsidered); pc++; break;
      case "get_ability": ai.funcResult = getAbility(battlerArg(a[1])); pc++; break;
      case "check_ability": ai.funcResult = checkAbility(a[1], a[2]); pc++; break;
      case "get_highest_type_effectiveness": {
        let best = 0;
        for (const m of G.battleMons[G.battlerAI].moves) {
          if (m === "MOVE_NONE") continue;
          const d = aiEffectiveness(m);
          if (best < d) best = d;
        }
        ai.funcResult = best;
        pc++;
        break;
      }
      case "if_type_effectiveness": jump(toU8(aiEffectiveness(ai.moveConsidered)) === a[1], a[2]); break;
      case "if_status_in_party": {
        const party = GET_BATTLER_SIDE(battlerArg(a[1])) === 0 ? G.playerParty : G.enemyParty;
        // Bug: the status must equal the argument exactly.
        const hit = party.some((p) => p.species !== "SPECIES_NONE" && p.species !== "SPECIES_EGG" && p.hp !== 0 && p.status === a[2]);
        jump(hit, a[3]);
        break;
      }
      case "if_status_not_in_party":
        // Without UBFIX a match makes the game read its jump address from the wrong bytes. No script uses it.
        throw new Error("emeraldkaizo AI: if_status_not_in_party is not supported");
      case "get_weather": {
        // Bug: no weather leaves funcResult as it was.
        const w = G.battleWeather;
        if (w & K.B_WEATHER_RAIN) ai.funcResult = 1;
        if (w & K.B_WEATHER_SANDSTORM) ai.funcResult = 2;
        if (w & K.B_WEATHER_SUN) ai.funcResult = 0;
        if (w & K.B_WEATHER_HAIL) ai.funcResult = 3;
        pc++;
        break;
      }
      case "if_effect": jump(moveEffect(ai.moveConsidered) === a[1], a[2]); break;
      case "if_not_effect": jump(moveEffect(ai.moveConsidered) !== a[1], a[2]); break;
      case "if_stat_level_less_than": jump(G.battleMons[battlerArg(a[1])].statStages[a[2]] < a[3], a[4]); break;
      case "if_stat_level_more_than": jump(G.battleMons[battlerArg(a[1])].statStages[a[2]] > a[3], a[4]); break;
      case "if_stat_level_equal": jump(G.battleMons[battlerArg(a[1])].statStages[a[2]] === a[3], a[4]); break;
      case "if_stat_level_not_equal": jump(G.battleMons[battlerArg(a[1])].statStages[a[2]] !== a[3], a[4]); break;
      case "if_can_faint":
      case "if_cant_faint": {
        if (gBattleMoves(ai.moveConsidered).power < 2) { pc++; break; }
        const base = aiBaseDamage(ai.moveConsidered, G.battlerAI, G.battlerTarget);
        const hp = G.battleMons[G.battlerTarget].hp;
        if (op === "if_can_faint") {
          jump(splitRoll(idx, (r) => hp <= Math.max(1, div(base * r, 100))), a[1]);
        } else {
          // Bug: no rounding of 0 damage up to 1.
          jump(splitRoll(idx, (r) => hp > div(base * r, 100)), a[1]);
        }
        break;
      }
      case "if_has_move": {
        let moves: string[] | null;
        if (a[1] === AI_USER) moves = G.battleMons[G.battlerAI].moves;
        else if (a[1] === AI_USER_PARTNER) {
          const p = G.battleMons[BATTLE_PARTNER(G.battlerAI)];
          moves = p.hp === 0 ? null : p.moves;
        } else moves = G.history.usedMoves[G.battlerTarget];
        jump(!!moves && moves.some((m) => moveId(m) === a[2]), a[3]);
        break;
      }
      case "if_doesnt_have_move": {
        // Bug: AI_USER_PARTNER checks the AI's own moves.
        const moves = a[1] === AI_USER || a[1] === AI_USER_PARTNER ? G.battleMons[G.battlerAI].moves : G.history.usedMoves[G.battlerTarget];
        jump(!moves.some((m) => moveId(m) === a[2]), a[3]);
        break;
      }
      case "if_has_move_with_effect":
      case "if_doesnt_have_move_with_effect": {
        const own = G.battleMons[G.battlerAI].moves;
        const used = G.history.usedMoves[G.battlerTarget];
        let has = false;
        for (let i = 0; i < MAX_MON_MOVES; i++) {
          if (a[1] === AI_USER || a[1] === AI_USER_PARTNER) has = own[i] !== "MOVE_NONE" && moveEffect(own[i]) === a[2];
          // Bug (if_has_move_with_effect): the AI's own slot is checked for being empty, not the target's.
          else if (op === "if_has_move_with_effect") has = own[i] !== "MOVE_NONE" && moveEffect(used[i]) === a[2];
          else has = used[i] !== "MOVE_NONE" && moveEffect(used[i]) === a[2];
          if (has) break;
        }
        jump(op === "if_has_move_with_effect" ? has : !has, a[3]);
        break;
      }
      case "if_any_move_disabled_or_encored": {
        const d = G.disableStructs[battlerArg(a[1])];
        if (a[2] === 0) jump(d.disabledMove !== "MOVE_NONE", a[3]);
        else if (a[2] !== 1) pc++;
        else jump(d.encoredMove !== "MOVE_NONE", a[3]);
        break;
      }
      case "if_curr_move_disabled_or_encored": {
        const d = G.disableStructs[G.activeBattler];
        if (a[1] === 0) jump(d.disabledMove === ai.moveConsidered, a[2]);
        else if (a[1] === 1) jump(d.encoredMove === ai.moveConsidered, a[2]);
        else pc++;
        break;
      }
      case "flee": ai.aiAction |= AI_ACTION_DONE | AI_ACTION_FLEE | AI_ACTION_DO_NOT_ATTACK; break;
      case "watch": ai.aiAction |= AI_ACTION_DONE | AI_ACTION_WATCH | AI_ACTION_DO_NOT_ATTACK; break;
      case "if_random_safari_flee": pc++; break; // safariEscapeFactor is 0 outside the Safari Zone
      case "get_hold_effect": {
        const b = battlerArg(a[1]);
        // Bug: for another battler the recorded hold effect is looked up as an item number.
        ai.funcResult = G.activeBattler !== b ? holdEffectById(G.history.itemEffects[b]) : holdEffectOf(G.battleMons[b].item);
        pc++;
        break;
      }
      case "if_holds_item": {
        const b = wantedBattler(a[1]);
        const item = (b & BIT_SIDE) === (G.battlerAI & BIT_SIDE) ? itemId(G.battleMons[b].item) : G.history.itemEffects[b];
        // Bug: (itemLo | itemHi) instead of joining the bytes.
        jump(((a[2] & 0xff) | (a[2] >> 8)) === item, a[3]);
        break;
      }
      case "get_gender": ai.funcResult = G.battleMons[battlerArg(a[1])].gender; pc++; break;
      case "is_first_turn_for": ai.funcResult = G.disableStructs[battlerArg(a[1])].isFirstTurn; pc++; break;
      case "get_stockpile_count": ai.funcResult = G.disableStructs[battlerArg(a[1])].stockpileCounter; pc++; break;
      case "is_double_battle": ai.funcResult = G.battleTypeFlags & K.BATTLE_TYPE_DOUBLE; pc++; break;
      case "get_used_held_item": ai.funcResult = itemId(G.usedHeldItems[battlerArg(a[1])]) & 0xff; pc++; break;
      case "get_move_type_from_result": ai.funcResult = moveType(moveById(resultValue())); pc++; break;
      case "get_move_power_from_result": ai.funcResult = gBattleMoves(moveById(resultValue())).power; pc++; break;
      case "get_move_effect_from_result": ai.funcResult = moveEffect(moveById(resultValue())); pc++; break;
      case "get_protect_count": ai.funcResult = G.disableStructs[battlerArg(a[1])].protectUses; pc++; break;
      case "call": stack.push(pc + 1); pc = a[1]; break;
      case "goto": pc = a[1]; break;
      case "end":
        if (stack.length) pc = stack.pop()!;
        else ai.aiAction |= AI_ACTION_DONE;
        break;
      case "if_level_cond": {
        const u = G.battleMons[G.battlerAI].level;
        const t = G.battleMons[G.battlerTarget].level;
        if (a[1] === 0) jump(u > t, a[2]);
        else if (a[1] === 1) jump(u < t, a[2]);
        else if (a[1] === 2) jump(u === t, a[2]);
        else pc++;
        break;
      }
      case "if_target_taunted": jump(G.disableStructs[G.battlerTarget].tauntTimer !== 0, a[1]); break;
      case "if_target_not_taunted": jump(G.disableStructs[G.battlerTarget].tauntTimer === 0, a[1]); break;
      case "if_target_is_ally": jump((G.battlerAI & BIT_SIDE) === (G.battlerTarget & BIT_SIDE), a[1]); break;
      case "if_flash_fired": jump(G.flashFire[wantedBattler(a[1])], a[2]); break;
      default:
        throw new Error(`emeraldkaizo AI: unknown command ${op}`);
    }
  }
}
