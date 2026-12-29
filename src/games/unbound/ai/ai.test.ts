// Smoke tests for the Unbound AI port: real trainers from the doc against a level-50 Swampert, through the same
// path the page uses (buildState → predictTurn / predictReplacement).
import "../install.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { trainers } from "../../../data/unbound.ts";
import type { Scenario, ScenarioMon } from "../../../ai/scenario.ts";
import { calcStats } from "../engine/stats.ts";
import { predictReplacement, predictTurn } from "./master.ts";
import { buildState } from "./scenario.ts";

const IV = { hp: 31, atk: 31, def: 31, spa: 31, spd: 31, spe: 31 };
const EV = { hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0 };

function enemyParty(key: string, hpPercent = 100): ScenarioMon[] {
  return trainers[key].party.map((m, i) => {
    const level = m.level ?? 30;
    const max = calcStats(m.species, level, m.ivs, m.evs, m.nature ?? "Hardy").hp;
    return {
      species: m.species, level, nature: m.nature ?? "Hardy", ivs: m.ivs, evs: m.evs, ability: m.ability,
      item: m.item ?? null, moves: m.moves, hp: i === 0 ? Math.max(1, Math.floor((max * hpPercent) / 100)) : max, status: "none",
    };
  });
}

function scenario(key: string, hpPercent = 100): Scenario {
  const swampert: ScenarioMon = {
    species: "SPECIES_SWAMPERT", level: 50, nature: "Hardy", ivs: IV, evs: EV, ability: "ABILITY_TORRENT", item: null,
    moves: ["MOVE_EARTHQUAKE", "MOVE_SURF", "MOVE_ICEBEAM"], hp: calcStats("SPECIES_SWAMPERT", 50, IV, EV, "Hardy").hp, status: "none",
  };
  return {
    doubles: false,
    player: { party: [swampert], active: [0], side: {} },
    enemy: { party: enemyParty(key, hpPercent), active: [0], side: {}, trainer: key },
    weather: "none", weatherSource: "move", terrain: "none",
    knowledge: [{ abilityKnown: false, itemKnown: false, seenMoves: [] }],
    difficulty: trainers[key].difficulty,
    // Both just came in: the first turn of the battle (the panel's "Its first turn out").
    turnsOut: [0, 0, 0, 0],
    battleTurn: 0,
  };
}

const total = (ps: { p: number }[]) => ps.reduce((s, x) => s + x.p, 0);

test("Unbound AI: Vega's Liepard leads with Fake Out (exact odds)", () => {
  const r = predictTurn(() => buildState(scenario("VEGA_INSANE")), 1);
  assert.equal(r.method, "exact");
  assert.ok(Math.abs(total(r.choices) - 1) < 1e-9);
  const top = r.choices[0];
  assert.equal(top.choice.kind, "move");
  assert.equal(top.choice.kind === "move" && top.choice.move, "MOVE_FAKEOUT");
  assert.ok(top.p > 0.999);
  assert.equal(r.moveScores.length, 4);
});

test("Unbound AI: a replacement after a faint is a Pokémon from the party, with odds adding up to 1", () => {
  const rep = predictReplacement(() => buildState(scenario("VEGA_INSANE")), 1);
  assert.ok(rep.length > 0);
  assert.ok(Math.abs(total(rep) - 1) < 1e-9);
  for (const { partyIndex } of rep) assert.ok(partyIndex >= 1 && partyIndex < trainers.VEGA_INSANE.party.length);
});

test("Unbound AI: every boss on Insane gets a prediction without throwing", () => {
  const bosses = Object.keys(trainers).filter((k) => trainers[k].difficulty === "insane" && !trainers[k].double).slice(0, 25);
  for (const k of bosses) {
    const r = predictTurn(() => buildState(scenario(k)), 1, { exactMs: 300, maxSamples: 200, sampleMs: 300 });
    assert.ok(r.choices.length > 0, k);
    assert.ok(Math.abs(total(r.choices) - 1) < 1e-6, k);
  }
});

test("Unbound AI: in a two-trainer battle, a trainer with no one left sends out nobody, never the partner's Pokémon", () => {
  const [keyA, keyB] = Object.keys(trainers).filter((k) => trainers[k].party.length >= 3).slice(0, 2);
  const a = enemyParty(keyA).slice(0, 3), b = enemyParty(keyB).slice(0, 3);
  const base = scenario(keyA);
  const sc = (fainted: boolean): Scenario => ({
    ...base,
    doubles: true,
    player: { party: [base.player.party[0], { ...base.player.party[0] }], active: [0, 1], side: {} },
    enemy: {
      party: [a[0], ...a.slice(1).map((m) => (fainted ? { ...m, hp: 0 } : m)), ...b],
      active: [0, 3], side: {}, trainer: keyA, trainerB: keyB,
    },
    knowledge: [0, 1].map(() => ({ abilityKnown: false, itemKnown: false, seenMoves: [] })),
  });
  const budget = { exactMs: 2000, maxSamples: 300, sampleMs: 2000 };
  const withTeam = predictReplacement(() => buildState(sc(false)), 1, budget);
  assert.ok(withTeam.length && withTeam.every((x) => x.partyIndex >= 1 && x.partyIndex <= 2), JSON.stringify(withTeam));
  const partner = predictReplacement(() => buildState(sc(false)), 3, budget);
  assert.ok(partner.length && partner.every((x) => x.partyIndex >= 4 && x.partyIndex <= 5), JSON.stringify(partner));
  assert.deepEqual(predictReplacement(() => buildState(sc(true)), 1, budget), []);
});
