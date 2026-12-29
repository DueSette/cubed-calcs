// One AI turn of vanilla Platinum as Platinum Kaizo runs it, and its exact odds:
//   1. TrainerAI_PickCommand: switch (TrainerAI_ShouldSwitch) / trainer item (TrainerAI_ShouldUseItem) / fight;
//   2. TrainerAI_Main: the move and its target.
// In doubles the AI's left battler (1) picks its command first: a switch it picks reserves that Pokémon for battler 3
// (aiSwitchedPartySlot), so for battler 3 that command is run first.
// predictTurn() runs this once per combination of random outcomes (Rng.enumerate) and adds up the odds; the result
// shapes are Inclement's (src/ai/main.ts), so the page reads them the same way.

import type { AiChoice, MoveScoreStats, TurnPrediction } from "../../../ai/main.ts";
import { Rng, type Budget } from "../../../ai/rng.ts";
import { itemNameOf, moveData, moveNameOf } from "./data.ts";
import { aiCalcDamage, battlerAbility, calcAllCounts, predrawQuickClaw } from "./damage.ts";
import { evalStatus, resetEvalCache, scoreLog, trainerAiMain } from "./interpreter.ts";
import { G, PARTY_SIZE, setState, type BattleState } from "./state.ts";
import { pickCommand, postKOSwitchIn } from "./switching.ts";

export type { AiChoice, TurnPrediction };

/** The AI battler's whole decision for this turn. */
export function aiTurn(aiBattler: number): AiChoice {
  scoreLog.clear();
  predrawQuickClaw();
  if (aiBattler === 3 && G.maxBattlers === 4 && G.battleMons[1].curHP > 0) pickCommand(1);
  const cmd = pickCommand(aiBattler);
  if (cmd.kind === "switch") {
    return { kind: "switch", partyIndex: cmd.slot + G.partyBase[aiBattler], reason: "switch check" };
  }
  if (cmd.kind === "item") return { kind: "item", item: itemNameOf(cmd.item) };
  const slot = trainerAiMain(aiBattler);
  const move = G.battleMons[aiBattler].moves[slot];
  return { kind: "move", moveIndex: slot, move: moveNameOf(move), target: G.ai.selectedTarget[aiBattler] };
}

/** The scores behind the move choice (for the chosen target) and the AI's max-damage estimate of each move. */
function moveDetails(aiBattler: number): { scores: Map<number, number>[]; dmg: number[] } | null {
  const target = G.ai.selectedTarget[aiBattler];
  const scores = scoreLog.get(target) ?? scoreLog.get(G.ai.defender);
  if (!scores) return null;
  const m = G.battleMons[aiBattler];
  const saved = G.ai.defender;
  G.ai.defender = target === aiBattler ? saved : target;
  const dmg = m.moves.map((mv) => {
    // Every move the estimate can price (also those the script never prices, like recoil moves), for the page.
    if (!(calcAllCounts(mv) || (mv && moveData(mv).power > 1)) || target === aiBattler) return 0;
    const d = aiCalcDamage(mv, m.heldItem, m.ivs, aiBattler, battlerAbility(aiBattler), m.moveEffectsData.embargoTurns, 100);
    return Math.round(d.reduce((s, o) => s + o.v * o.p, 0));
  });
  G.ai.defender = saved;
  return { scores, dmg };
}

const choiceKey = (c: AiChoice) =>
  c.kind === "move" ? `m${c.moveIndex}:${c.target}` : c.kind === "switch" ? `s${c.partyIndex}:${c.reason}` : `i${c.item}`;

/** Predicts the AI's turn. `build` must return a fresh state each call (the AI changes it as it thinks). */
export function predictTurn(build: () => BattleState, aiBattler: number, budget: Budget = {}): TurnPrediction {
  resetEvalCache();
  const { outcomes: runs, exact } = Rng.enumerate((rng) => {
    const s = build();
    s.rng = rng;
    setState(s);
    const choice = aiTurn(aiBattler);
    return { choice, details: choice.kind === "move" ? moveDetails(aiBattler) : null };
  }, budget);

  const totals = new Map<string, { choice: AiChoice; p: number }>();
  const first = build();
  const moveScores: MoveScoreStats[] = first.battleMons[aiBattler].moves.map((mv) => ({ move: moveNameOf(mv), scores: new Map(), simulatedDmg: 0 }));
  for (const { result, p } of runs) {
    const key = choiceKey(result.choice);
    const t = totals.get(key);
    if (t) t.p += p;
    else totals.set(key, { choice: result.choice, p });
    if (result.details) {
      result.details.scores.forEach((dist, i) => {
        for (const [sc, q] of dist) moveScores[i].scores.set(sc, (moveScores[i].scores.get(sc) ?? 0) + p * q);
      });
      result.details.dmg.forEach((d, i) => (moveScores[i].simulatedDmg = Math.max(moveScores[i].simulatedDmg, d)));
    }
  }
  return {
    choices: [...totals.values()].sort((a, b) => b.p - a.p),
    moveScores,
    method: exact && !evalStatus.approximate ? "exact" : "sampled",
    runs: runs.length,
  };
}

/**
 * Who the AI sends in when the Pokémon in this slot faints (BattleAI_PostKOSwitchIn, then the first Pokémon that can
 * battle if it finds none). Each party index (of the Scenario's list) with its odds; an empty list means the trainer
 * has no one left.
 */
export function predictReplacement(build: () => BattleState, aiBattler: number, budget: Budget = {}): { partyIndex: number; p: number }[] {
  const { outcomes } = Rng.enumerate((rng) => {
    const s = build();
    s.rng = rng;
    setState(s);
    const b = aiBattler;
    G.battleMons[b].curHP = 0;
    const party = G.parties[b];
    const slot = G.selectedPartySlot[b];
    if (party[slot]) party[slot].hp = 0;
    let id = postKOSwitchIn(b);
    if (id === PARTY_SIZE) id = party.findIndex((m, i) => m.hp > 0 && m.speciesId !== 0 && i !== slot && i !== G.selectedPartySlot[b ^ 2]);
    const mon = party[id];
    return id >= 0 && mon && mon.hp > 0 && mon.speciesId !== 0 ? id + G.partyBase[b] : PARTY_SIZE;
  }, budget);
  const totals = new Map<number, number>();
  for (const { result, p } of outcomes) if (result !== PARTY_SIZE) totals.set(result, (totals.get(result) ?? 0) + p);
  return [...totals].map(([partyIndex, p]) => ({ partyIndex, p })).sort((x, y) => y.p - x.p);
}
