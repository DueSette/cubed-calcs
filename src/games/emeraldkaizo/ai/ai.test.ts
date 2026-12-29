// Tests for the Emerald Kaizo AI port (vanilla Emerald's AI on EK's data), through the path the page uses
// (buildState → predictTurn / predictReplacement).
import test from "node:test";
import assert from "node:assert/strict";
import { trainers } from "../../../data/emeraldkaizo.ts";
import type { ScenarioMon } from "../../../ai/scenario.ts";
import { Rng } from "../../../ai/rng.ts";
import { debugLazy } from "./lazy.ts";
import { predictReplacement, predictTurn, type TurnPrediction } from "./master.ts";
import { buildState, calcStats, type EkScenario } from "./scenario.ts";
import { SCRIPTS } from "./data.ts";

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
    return {
      species: m.species, level, nature: m.nature ?? "Hardy", ivs: m.ivs, evs: m.evs, ability: m.ability,
      item: m.item ?? null, moves: m.moves, hp: calcStats(m.species, level, m.ivs, m.evs, m.nature ?? "Hardy").hp, status: "none",
    };
  });
}
function singles(trainer: string, player: ScenarioMon[], enemy = trainerParty(trainer), extra: Partial<EkScenario> = {}): EkScenario {
  return {
    doubles: false,
    player: { party: player, active: [0], side: {} },
    enemy: { party: enemy, active: [0], side: {}, trainer },
    weather: "none", weatherSource: "move", terrain: "none",
    knowledge: [{ abilityKnown: false, itemKnown: false, seenMoves: [] }],
    turnsOut: [0, 0, 0, 0], battleTurn: 1,
    ...extra,
  };
}
const total = (p: TurnPrediction) => p.choices.reduce((s, c) => s + c.p, 0);
const odds = (p: TurnPrediction) => new Map(p.choices.map((c) => [JSON.stringify(c.choice), c.p]));

const MUDKIP = () => mon("SPECIES_MUDKIP", 15, "ABILITY_TORRENT", ["MOVE_TACKLE", "MOVE_WATER_GUN", "MOVE_MUD_SLAP", "MOVE_GROWL"]);

test("the scripts parsed: every flag bit has a script", () => {
  assert.equal(SCRIPTS.table.length, 32);
  assert.ok(SCRIPTS.code.length > 1000);
  assert.ok(SCRIPTS.labels.AI_CheckBadMove === SCRIPTS.table[0]);
});

test("Roxanne's first turn against a Mudkip: exact odds that sum to 1", () => {
  const sc = singles("TRAINER_ROXANNE_1", [MUDKIP()]);
  const p = predictTurn(() => buildState(sc), 1, BIG);
  assert.equal(p.method, "exact");
  assert.ok(Math.abs(total(p) - 1) < 1e-9);
  // Nosepass: Self-Destruct, Attract, Seismic Toss, Thunder Wave. Thunder Wave is the favourite.
  assert.equal(p.choices[0].choice.kind, "move");
  assert.equal((p.choices[0].choice as { move: string }).move, "MOVE_THUNDER_WAVE");
  assert.ok(p.choices.every((c) => c.choice.kind === "move" && c.choice.target === 0));
  // Replacement when Nosepass faints: GetMostSuitableMonToSwitchInto.
  const r = predictReplacement(() => buildState(sc), 1, BIG);
  assert.ok(Math.abs(r.reduce((s, x) => s + x.p, 0) - 1) < 1e-9);
});

test("the lazy draws give the same odds as drawing everything in full", () => {
  // A strong attacker with two damaging moves against targets at several HP: if_can_faint, get_how_powerful_move_is
  // and get_ability all read random numbers, sometimes the same damage roll more than once.
  const enemy = [mon("SPECIES_SALAMENCE", 50, "ABILITY_INTIMIDATE", ["MOVE_DRAGON_CLAW", "MOVE_FLAMETHROWER", "MOVE_DRAGON_DANCE", "MOVE_ROAR"])];
  for (const hp of [40, 60, 80, 100, 120, 140]) {
    const player = [mon("SPECIES_BRELOOM", 50, "ABILITY_EFFECT_SPORE", ["MOVE_MACH_PUNCH", "MOVE_SPORE", "MOVE_SKY_UPPERCUT", "MOVE_SEED_BOMB"], { hp })];
    const sc = singles("TRAINER_ROXANNE_1", player, enemy);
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
    for (const [k, v] of a) assert.ok(Math.abs(v - b.get(k)!) < 1e-9, `hp ${hp}: ${k}`);
  }
});

test("switch: hit by a move its Pokémon is immune to, with a teammate immune to it that hits back super effectively", () => {
  // FindMonWithFlagsAndSuperEffective(MOVE_RESULT_DOESNT_AFFECT_FOE, 2): Golem is immune to Thunderbolt and has
  // Earthquake against Raichu; each such move passes Random() % 2 == 0.
  const enemy = [
    mon("SPECIES_GYARADOS", 40, "ABILITY_INTIMIDATE", ["MOVE_BITE", "MOVE_SURF", "MOVE_DRAGON_RAGE", "MOVE_THRASH"], { hp: 40 }),
    mon("SPECIES_GOLEM", 40, "ABILITY_ROCK_HEAD", ["MOVE_EARTHQUAKE", "MOVE_ROCK_SLIDE", "MOVE_NONE", "MOVE_NONE"]),
  ];
  const player = [mon("SPECIES_RAICHU", 40, "ABILITY_STATIC", ["MOVE_THUNDERBOLT", "MOVE_QUICK_ATTACK", "MOVE_NONE", "MOVE_NONE"])];
  const sc = singles("TRAINER_ROXANNE_1", player, enemy, {
    lastLanded: ["MOVE_NONE", "MOVE_THUNDERBOLT", "MOVE_NONE", "MOVE_NONE"], lastHitBy: [0xff, 0, 0xff, 0xff],
    lastMoves: ["MOVE_THUNDERBOLT", "MOVE_BITE", "MOVE_NONE", "MOVE_NONE"], turnsOut: [1, 1, 1, 1], battleTurn: 2,
  });
  const p = predictTurn(() => buildState(sc), 1, BIG);
  assert.equal(p.method, "exact");
  assert.ok(Math.abs(total(p) - 1) < 1e-9);
  const sw = p.choices.find((c) => c.choice.kind === "switch");
  assert.ok(sw && sw.choice.kind === "switch" && sw.choice.partyIndex === 1);
  // Gyarados has no super-effective move on Raichu; Golem's one move passes half the time; Thunderbolt didn't
  // "doesn't affect" Gyarados, so the NOT_VERY_EFFECTIVE check doesn't apply either.
  assert.ok(Math.abs(sw.p - 0.5) < 1e-9, String(sw.p));
});

test("item: a trainer with a Full Restore uses it below a quarter of HP", () => {
  const enemy = [
    mon("SPECIES_GOLEM", 40, "ABILITY_ROCK_HEAD", ["MOVE_EARTHQUAKE", "MOVE_ROCK_SLIDE", "MOVE_NONE", "MOVE_NONE"], { hp: 20 }),
    mon("SPECIES_GOLEM", 40, "ABILITY_ROCK_HEAD", ["MOVE_EARTHQUAKE", "MOVE_ROCK_SLIDE", "MOVE_NONE", "MOVE_NONE"]),
  ];
  const player = [mon("SPECIES_PIKACHU", 40, "ABILITY_STATIC", ["MOVE_QUICK_ATTACK", "MOVE_NONE", "MOVE_NONE", "MOVE_NONE"])];
  const sc = singles("TRAINER_ROXANNE_1", player, enemy, { turnsOut: [1, 1, 1, 1], battleTurn: 3 });
  const build = () => {
    const s = buildState(sc);
    s.history.trainerItems = ["ITEM_FULL_RESTORE", "ITEM_NONE", "ITEM_NONE", "ITEM_NONE"];
    s.history.itemsNo = 1;
    return s;
  };
  const p = predictTurn(build, 1, BIG);
  assert.ok(Math.abs(total(p) - 1) < 1e-9);
  // Golem has super-effective Earthquake on Pikachu, so it never switches; two usable Pokémon, one item: the first
  // item slot is always considered.
  assert.equal(p.choices.length, 1);
  assert.deepEqual(p.choices[0].choice, { kind: "item", item: "ITEM_FULL_RESTORE" });
  // At full HP it attacks instead.
  const healthy = () => {
    const s = build();
    s.battleMons[1].hp = s.battleMons[1].maxHP;
    return s;
  };
  assert.ok(predictTurn(healthy, 1, BIG).choices.every((c) => c.choice.kind === "move"));
});

test("doubles: both opponents of a double battle, exact odds, a valid target each time", () => {
  const key = "TRAINER_TATE_AND_LIZA_1";
  const party = trainerParty(key);
  const player = [
    mon("SPECIES_SWAMPERT", 45, "ABILITY_TORRENT", ["MOVE_SURF", "MOVE_EARTHQUAKE", "MOVE_ICE_BEAM", "MOVE_PROTECT"]),
    mon("SPECIES_MANECTRIC", 45, "ABILITY_STATIC", ["MOVE_THUNDERBOLT", "MOVE_CRUNCH", "MOVE_THUNDER_WAVE", "MOVE_QUICK_ATTACK"]),
  ];
  const sc: EkScenario = {
    doubles: true,
    player: { party: player, active: [0, 1], side: {} },
    enemy: { party, active: [0, 1], side: {}, trainer: key },
    weather: "none", weatherSource: "move", terrain: "none",
    knowledge: [{ abilityKnown: false, itemKnown: false, seenMoves: [] }, { abilityKnown: false, itemKnown: false, seenMoves: [] }],
    turnsOut: [0, 0, 0, 0], battleTurn: 1,
  };
  for (const ai of [1, 3]) {
    const t0 = performance.now();
    const p = predictTurn(() => buildState(sc), ai, { exactMs: 20000, maxRuns: 200000 });
    const ms = performance.now() - t0;
    assert.equal(p.method, "exact", `battler ${ai}: ${p.runs} runs`);
    assert.ok(Math.abs(total(p) - 1) < 1e-9);
    for (const c of p.choices) if (c.choice.kind === "move") assert.ok([0, 1, 2, 3].includes(c.choice.target));
    assert.ok(ms < 20000, `battler ${ai} took ${ms} ms`);
    const r = predictReplacement(() => buildState(sc), ai, BIG);
    assert.ok(r.every((x) => x.partyIndex >= 2));
  }
});

test("Rng odds: if_random_less_than is exact (x / 256)", () => {
  const { outcomes } = Rng.enumerate((rng) => rng.below(256, 80));
  assert.ok(Math.abs(outcomes.find((o) => o.result)!.p - 80 / 256) < 1e-12);
});
