// One AI turn of vanilla Emerald as Emerald Kaizo runs it, and its exact odds:
//   1. OpponentHandleChooseAction → AI_TrySwitchOrUseItem (switch / trainer item / use a move);
//   2. OpponentHandleChooseMove → BattleAI_SetupAIData(0xF), BattleAI_ChooseMoveOrAction, and the target it sends.
// In doubles the opponent on the left (battler 1) chooses its action first: a switch it picks reserves that Pokémon
// and an item it uses is gone, so for battler 3 that choice is run first.
// predictTurn() runs this once per combination of random outcomes (Rng.enumerate) and adds up the odds; the result
// shapes are Inclement's (src/ai/main.ts), so the page reads them the same way.

import type { AiChoice, MoveScoreStats, TurnPrediction } from "../../../ai/main.ts";
import { Rng, type Budget } from "../../../ai/rng.ts";
import { K, gBattleMoves } from "./data.ts";
import {
  AI_CHOICE_FLEE, AI_CHOICE_WATCH, BattleAI_ChooseMoveOrAction, BattleAI_SetupAIData, aiBaseDamage, finalTarget, scoreLog,
} from "./interpreter.ts";
import { G, PARTY_SIZE, setState, type BattleState } from "./state.ts";
import { AI_TrySwitchOrUseItem, OpponentHandleChoosePokemon } from "./switching.ts";

export type { AiChoice, TurnPrediction };

/** The AI battler's whole decision for this turn. */
export function aiTurn(aiBattler: number): AiChoice {
  scoreLog.clear();
  if (aiBattler === 3 && G.battlersCount === 4 && !(G.absentBattlerFlags & 2) && G.battleMons[1].hp > 0) {
    G.activeBattler = 1;
    AI_TrySwitchOrUseItem();
  }
  G.activeBattler = aiBattler;
  const action = AI_TrySwitchOrUseItem();
  if (action.action === "switch") return { kind: "switch", partyIndex: action.partyIndex, reason: "switch check" };
  if (action.action === "item") return { kind: "item", item: action.item };

  G.activeBattler = aiBattler;
  BattleAI_SetupAIData(0xf);
  let choice = BattleAI_ChooseMoveOrAction();
  // Flee / watch come only from the roamer, Safari and first-battle scripts, never set for trainers.
  if (choice === AI_CHOICE_FLEE || choice === AI_CHOICE_WATCH) choice = 0;
  const move = G.battleMons[aiBattler].moves[choice];
  return { kind: "move", moveIndex: choice, move, target: finalTarget(choice) };
}

/** The scores behind the move choice (for the chosen target) and the AI's damage before the roll. */
function moveDetails(aiBattler: number): { scores: number[]; dmg: number[] } | null {
  const target = G.battlerTarget;
  const scores = scoreLog.get(target);
  if (!scores) return null;
  const dmg = G.battleMons[aiBattler].moves.map((m) =>
    m === "MOVE_NONE" || gBattleMoves(m).power < 2 || target === aiBattler ? 0 : aiBaseDamage(m, aiBattler, target));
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
    return { choice, details: choice.kind === "move" ? moveDetails(aiBattler) : null };
  }, budget);

  const totals = new Map<string, { choice: AiChoice; p: number }>();
  const first = build();
  const moveScores: MoveScoreStats[] = first.battleMons[aiBattler].moves.map((move) => ({ move, scores: new Map(), simulatedDmg: 0 }));
  for (const { result, p } of runs) {
    const k = choiceKey(result.choice);
    const t = totals.get(k);
    if (t) t.p += p;
    else totals.set(k, { choice: result.choice, p });
    if (result.details) {
      result.details.scores.forEach((sc, i) => moveScores[i].scores.set(sc, (moveScores[i].scores.get(sc) ?? 0) + p));
      result.details.dmg.forEach((d, i) => (moveScores[i].simulatedDmg = Math.max(moveScores[i].simulatedDmg, d)));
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
 * Who the AI sends in when the Pokémon in this slot faints (OpponentHandleChoosePokemon). Each party index with its
 * odds; an empty list means the trainer has no one left.
 */
export function predictReplacement(build: () => BattleState, aiBattler: number, budget: Budget = {}): { partyIndex: number; p: number }[] {
  const { outcomes } = Rng.enumerate((rng) => {
    const s = build();
    s.rng = rng;
    setState(s);
    const a = aiBattler;
    G.battleMons[a].hp = 0;
    const slot = G.battlerPartyIndexes[a];
    if (G.enemyParty[slot]) G.enemyParty[slot].hp = 0;
    G.activeBattler = a;
    const id = OpponentHandleChoosePokemon();
    const mon = G.enemyParty[id];
    const range = G.battleTypeFlags & K.BATTLE_TYPE_TWO_OPPONENTS ? (a === 1 ? [0, 3] : [3, 6]) : [0, PARTY_SIZE];
    return id >= range[0] && id < range[1] && mon && mon.hp > 0 && mon.species !== "SPECIES_NONE" ? id : PARTY_SIZE;
  }, budget);
  const totals = new Map<number, number>();
  for (const { result, p } of outcomes) if (result !== PARTY_SIZE) totals.set(result, (totals.get(result) ?? 0) + p);
  return [...totals].map(([partyIndex, p]) => ({ partyIndex, p })).sort((x, y) => y.p - x.p);
}
