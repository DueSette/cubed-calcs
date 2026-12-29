// Tests for the Platinum Kaizo AI port (vanilla Platinum's trainer AI on the hack's data), through the path the page
// uses (buildState → predictTurn / predictReplacement).
import "../install.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { trainers } from "../../../data/platinumkaizo.ts";
import type { Scenario, ScenarioMon } from "../../../ai/scenario.ts";
import { Rng } from "../../../ai/rng.ts";
import { K, SCRIPT, itemIdOf, moveIdOf } from "./data.ts";
import { aiCalcDamage } from "./damage.ts";
import { debugLazy } from "./lazy.ts";
import { plainEval } from "./interpreter.ts";
import { predictReplacement, predictTurn, type TurnPrediction } from "./master.ts";
import { buildState, calcStats } from "./scenario.ts";
import { setState } from "./state.ts";

const IV = { hp: 31, atk: 31, def: 31, spa: 31, spd: 31, spe: 31 };
const EV = { hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0 };
const BIG = { exactMs: 20000, maxRuns: 200000 };

function mon(species: string, level: number, ability: string, moves: string[], extra: Partial<ScenarioMon> = {}): ScenarioMon {
  return {
    species, level, nature: "Hardy", ivs: IV, evs: EV, ability, item: null, moves,
    hp: calcStats(species, level, IV, EV, "Hardy").hp, status: "none", ...extra,
  };
}
function trainerParty(key: string): ScenarioMon[] {
  return trainers[key].party.map((m) => {
    const level = m.level ?? 50;
    const nature = m.nature ?? "Hardy";
    return {
      species: m.species, level, nature, ivs: m.ivs, evs: m.evs, ability: m.ability, item: m.item ?? null, moves: m.moves,
      hp: calcStats(m.species, level, m.ivs, m.evs, nature).hp, status: "none",
    };
  });
}
const unknown = () => ({ abilityKnown: false, itemKnown: false, seenMoves: [] as string[] });
function singles(trainer: string, player: ScenarioMon[], enemy = trainerParty(trainer), extra: Partial<Scenario> = {}): Scenario {
  return {
    doubles: false,
    player: { party: player, active: [0], side: {} },
    enemy: { party: enemy, active: [0], side: {}, trainer },
    weather: "none", weatherSource: "move", terrain: "none",
    knowledge: [unknown()],
    battleTurn: 0,
    ...extra,
  };
}
const total = (p: TurnPrediction) => p.choices.reduce((s, c) => s + c.p, 0);
const odds = (p: TurnPrediction) => new Map(p.choices.map((c) => [JSON.stringify(c.choice), c.p]));
const near = (a: number, b: number, eps = 1e-9) => Math.abs(a - b) < eps;

const PRINPLUP = () => mon("SPECIES_PRINPLUP", 16, "ABILITY_TORRENT", ["MOVE_BUBBLE_BEAM", "MOVE_PECK", "MOVE_GROWL", "MOVE_METAL_CLAW"]);

test("the script parsed, with Platinum Kaizo's Dry Skin fix", () => {
  assert.equal(SCRIPT.table.length, 32);
  assert.ok(SCRIPT.code.length > 3000);
  assert.equal(SCRIPT.labels.Basic_Main, SCRIPT.table[0]);
  // Basic_CheckForImmunity tests Levitate once and Dry Skin once (vanilla: Levitate twice).
  const start = SCRIPT.labels.Basic_CheckForImmunity;
  const block = SCRIPT.code.slice(start, start + 20).filter((c) => c[0] === "IfLoadedEqualTo").map((c) => c[1]);
  assert.equal(block.filter((a) => a === K.ABILITY_LEVITATE).length, 1);
  assert.equal(block.filter((a) => a === K.ABILITY_DRY_SKIN).length, 1);
});

test("Roark against a Prinplup: exact odds that sum to 1 for each of his Pokémon, and a replacement", () => {
  const party = trainerParty("TRAINER_LEADER_ROARK");
  for (let a = 0; a < party.length; a++) {
    const sc = singles("TRAINER_LEADER_ROARK", [PRINPLUP()], party, { enemy: { party, active: [a], side: {}, trainer: "TRAINER_LEADER_ROARK" } });
    const p = predictTurn(() => buildState(sc), 1, BIG);
    assert.equal(p.method, "exact");
    assert.ok(near(total(p), 1));
    assert.ok(p.choices.every((c) => c.choice.kind === "move" && c.choice.target === 0));
  }
  // Gible (Dragon Breath, Flamethrower, Thunder Fang, Earth Power): Thunder Fang does the most to a Prinplup.
  const sc = singles("TRAINER_LEADER_ROARK", [PRINPLUP()], party, { enemy: { party, active: [2], side: {}, trainer: "TRAINER_LEADER_ROARK" } });
  const p = predictTurn(() => buildState(sc), 1, BIG);
  assert.equal((p.choices[0].choice as { move: string }).move, "MOVE_THUNDER_FANG");
  // Bonsly faints: Lileep (Grass / Rock, Giga Drain) has the best type matchup and a super-effective move.
  const r = predictReplacement(() => buildState(singles("TRAINER_LEADER_ROARK", [PRINPLUP()])), 1, BIG);
  assert.deepEqual(r, [{ partyIndex: 1, p: 1 }]);
});

test("the lazy draws give the same odds as drawing everything in full", () => {
  // The defender's ability isn't known: Basic_CheckForImmunity and the Expert script guess it (a coin flip between
  // Lanturn's Volt Absorb and Illuminate) and compare it several times.
  const enemy = [mon("SPECIES_LUXRAY", 40, "ABILITY_INTIMIDATE", ["MOVE_THUNDERBOLT", "MOVE_CRUNCH", "MOVE_FIRE_FANG", "MOVE_THUNDER_WAVE"])];
  for (const hp of [30, 60, 100, 140]) {
    const player = [mon("SPECIES_LANTURN", 40, "ABILITY_VOLT_ABSORB", ["MOVE_SURF", "MOVE_SPARK", "MOVE_CONFUSE_RAY", "MOVE_THUNDER_WAVE"], { hp })];
    const sc = singles("TRAINER_LEADER_ROARK", player, enemy, { battleTurn: 1, turnsOut: [1, 1, 1, 1] });
    const lazyP = predictTurn(() => buildState(sc), 1, BIG);
    debugLazy.eager = true;
    let eagerP: TurnPrediction;
    try {
      eagerP = predictTurn(() => buildState(sc), 1, BIG);
    } finally {
      debugLazy.eager = false;
    }
    assert.equal(lazyP.method, "exact");
    assert.equal(eagerP.method, "exact");
    assert.ok(lazyP.runs <= eagerP.runs);
    const a = odds(lazyP);
    const b = odds(eagerP);
    assert.deepEqual([...a.keys()].sort(), [...b.keys()].sort(), `hp ${hp}`);
    for (const [key, v] of a) assert.ok(near(v, b.get(key)!), `hp ${hp}: ${key}`);
  }
});

test("odds by move slot match the game's own loop (one random choice at a time)", () => {
  const cases: Scenario[] = [];
  const roark = trainerParty("TRAINER_LEADER_ROARK");
  for (let a = 0; a < roark.length; a++) {
    cases.push(singles("TRAINER_LEADER_ROARK", [PRINPLUP()], roark, { enemy: { party: roark, active: [a], side: {}, trainer: "TRAINER_LEADER_ROARK" } }));
  }
  const cheryl = trainerParty("TRAINER_CHERYL_ETERNA_FOREST");
  cases.push(singles("TRAINER_CHERYL_ETERNA_FOREST", [mon("SPECIES_LANTURN", 30, "ABILITY_VOLT_ABSORB", ["MOVE_SURF", "MOVE_SPARK", "MOVE_CONFUSE_RAY", "MOVE_THUNDER_WAVE"], { hp: 50 })], cheryl, { battleTurn: 1, turnsOut: [1, 2, 1, 1] }));
  for (const sc of cases) {
    const fast = predictTurn(() => buildState(sc), 1, BIG);
    plainEval.on = true;
    let plain: TurnPrediction;
    try {
      plain = predictTurn(() => buildState(sc), 1, BIG);
    } finally {
      plainEval.on = false;
    }
    assert.equal(fast.method, "exact");
    assert.equal(plain.method, "exact");
    const a = odds(fast);
    const b = odds(plain);
    assert.deepEqual([...a.keys()].sort(), [...b.keys()].sort(), sc.enemy.party[sc.enemy.active[0]].species);
    for (const [key, v] of a) assert.ok(near(v, b.get(key)!), key);
  }
});

test("Triple Axel (Psywave's id) is estimated as Psywave, Bulldoze (Magnitude's) with a random Magnitude power", () => {
  const sc = singles("TRAINER_LEADER_ROARK", [PRINPLUP()], [mon("SPECIES_SNEASEL", 30, "ABILITY_INNER_FOCUS", ["MOVE_TRIPLE_AXEL", "MOVE_BULLDOZE"])]);
  setState(buildState(sc));
  assert.equal(moveIdOf("MOVE_TRIPLE_AXEL"), 149);
  const axel = aiCalcDamage(149, 0, IV, 1, 0, 0, 100);
  assert.deepEqual(axel.map((o) => o.v), Array.from({ length: 11 }, (_, r) => Math.trunc((30 * (r + 5)) / 10)));
  assert.ok(near(axel.reduce((s, o) => s + o.p, 0), 1));
  const bulldoze = aiCalcDamage(moveIdOf("MOVE_BULLDOZE"), 0, IV, 1, 0, 0, 100);
  assert.equal(bulldoze.length, 7);
  assert.ok(bulldoze[0].v < bulldoze[6].v);
});

test("switch: hit by Thunderbolt, with a teammate immune to it that hits back super effectively", () => {
  // AI_HasPartyMemberWithSuperEffectiveMove(MOVE_STATUS_INEFFECTIVE, 2): Golem is immune to Thunderbolt and has
  // Earthquake against Raichu, which passes Random() % 2 == 0. Gyarados has nothing super effective on Raichu.
  const enemy = [
    mon("SPECIES_GYARADOS", 40, "ABILITY_INTIMIDATE", ["MOVE_BITE", "MOVE_SURF", "MOVE_DRAGON_RAGE", "MOVE_THRASH"], { hp: 40 }),
    mon("SPECIES_GOLEM", 40, "ABILITY_ROCK_HEAD", ["MOVE_EARTHQUAKE", "MOVE_ROCK_SLIDE"]),
  ];
  const player = [mon("SPECIES_RAICHU", 40, "ABILITY_STATIC", ["MOVE_THUNDERBOLT", "MOVE_QUICK_ATTACK"])];
  const sc = singles("TRAINER_LEADER_ROARK", player, enemy, {
    lastLanded: ["MOVE_NONE", "MOVE_THUNDERBOLT", "MOVE_NONE", "MOVE_NONE"], lastHitBy: [0xff, 0, 0xff, 0xff],
    lastMoves: ["MOVE_THUNDERBOLT", "MOVE_BITE", "MOVE_NONE", "MOVE_NONE"], turnsOut: [1, 1, 1, 1], battleTurn: 1,
  });
  const p = predictTurn(() => buildState(sc), 1, BIG);
  assert.equal(p.method, "exact");
  assert.ok(near(total(p), 1));
  const sw = p.choices.find((c) => c.choice.kind === "switch");
  assert.ok(sw && sw.choice.kind === "switch" && sw.choice.partyIndex === 1);
  assert.ok(near(sw.p, 0.5), String(sw.p));
});

test("item: a Full Restore below a quarter of HP, and the bag isn't cleared after the first item (vanilla bug)", () => {
  const enemy = [
    mon("SPECIES_GOLEM", 40, "ABILITY_ROCK_HEAD", ["MOVE_EARTHQUAKE", "MOVE_ROCK_SLIDE"], { hp: 20 }),
    mon("SPECIES_GOLEM", 40, "ABILITY_ROCK_HEAD", ["MOVE_EARTHQUAKE", "MOVE_ROCK_SLIDE"]),
  ];
  const player = [mon("SPECIES_PIKACHU", 40, "ABILITY_STATIC", ["MOVE_QUICK_ATTACK"])];
  const sc = singles("TRAINER_LEADER_ROARK", player, enemy, { turnsOut: [1, 1, 1, 1], battleTurn: 1 });
  const withBag = (bag: string[]) => () => {
    const s = buildState(sc);
    s.ai.trainerItems[0] = [0, 1, 2, 3].map((i) => itemIdOf(bag[i]));
    s.ai.trainerItemCounts[0] = bag.length;
    return s;
  };
  // Golem has super-effective Earthquake on Pikachu, so it never switches.
  const p = predictTurn(withBag(["ITEM_FULL_RESTORE"]), 1, BIG);
  assert.deepEqual(p.choices.map((c) => c.choice), [{ kind: "item", item: "ITEM_FULL_RESTORE" }]);
  // Two alive, three items: slots 0-2 pass the gate (2 <= 3 - i + 1); once one is used, the next ones are used too
  // and the last is the item reported.
  const p2 = predictTurn(withBag(["ITEM_FULL_RESTORE", "ITEM_POTION", "ITEM_HYPER_POTION"]), 1, BIG);
  assert.deepEqual(p2.choices.map((c) => c.choice), [{ kind: "item", item: "ITEM_HYPER_POTION" }]);
  // At full HP it attacks instead.
  const healthy = () => {
    const s = withBag(["ITEM_FULL_RESTORE"])();
    s.battleMons[1].curHP = s.battleMons[1].maxHP;
    return s;
  };
  assert.ok(predictTurn(healthy, 1, BIG).choices.every((c) => c.choice.kind === "move"));
});

function doublesScenario(trainer: string, trainerB?: string): Scenario {
  const party = trainerB ? [...trainerParty(trainer).slice(0, 3), ...trainerParty(trainerB).slice(0, 3)] : trainerParty(trainer);
  const player = [
    mon("SPECIES_EMPOLEON", 45, "ABILITY_TORRENT", ["MOVE_SURF", "MOVE_ICE_BEAM", "MOVE_GRASS_KNOT", "MOVE_PROTECT"]),
    mon("SPECIES_LUXRAY", 45, "ABILITY_INTIMIDATE", ["MOVE_THUNDERBOLT", "MOVE_CRUNCH", "MOVE_THUNDER_WAVE", "MOVE_QUICK_ATTACK"]),
  ];
  return {
    doubles: true,
    player: { party: player, active: [0, 1], side: {} },
    enemy: { party, active: [0, trainerB ? 3 : 1], side: {}, trainer, trainerB },
    weather: "none", weatherSource: "move", terrain: "none",
    knowledge: [unknown(), unknown()],
    battleTurn: 0,
  };
}

test("doubles: Commander Mars's double battle and a two-trainer battle, exact odds and valid targets", () => {
  for (const [sc, label] of [
    [doublesScenario("TRAINER_COMMANDER_MARS_1"), "Mars"],
    [doublesScenario("TRAINER_GALACTIC_PROSPERO_1", "TRAINER_GALACTIC_MIRANDA_1"), "Prospero & Miranda"],
  ] as const) {
    for (const ai of [1, 3]) {
      const t0 = performance.now();
      const p = predictTurn(() => buildState(sc), ai, BIG);
      const ms = performance.now() - t0;
      assert.equal(p.method, "exact", `${label} battler ${ai}: ${p.runs} runs`);
      assert.ok(near(total(p), 1));
      for (const c of p.choices) if (c.choice.kind === "move") assert.ok([0, 1, 2, 3].includes(c.choice.target));
      assert.ok(ms < 20000, `${label} battler ${ai} took ${ms} ms`);
      const r = predictReplacement(() => buildState(sc), ai, BIG);
      assert.ok(near(r.reduce((s, x) => s + x.p, 0), 1));
      if (sc.enemy.trainerB) assert.ok(r.every((x) => (ai === 1 ? x.partyIndex < 3 : x.partyIndex >= 3)), JSON.stringify(r));
      else assert.ok(r.every((x) => x.partyIndex >= 2));
    }
  }
});

test("Rng odds: IfRandomLessThan is exact (x / 256)", () => {
  const { outcomes } = Rng.enumerate((rng) => rng.below(256, 80));
  assert.ok(near(outcomes.find((o) => o.result)!.p, 80 / 256, 1e-12));
});
