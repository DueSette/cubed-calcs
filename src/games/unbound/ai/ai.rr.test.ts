// Radical Red on the CFRU AI port: real RR trainers (src/data/radicalred.ts) against a level-50 Swampert, and a few of
// RR's differences (per rr-calc) checked directly on a built state.
import "./rr-test-install.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { trainers } from "../../../data/radicalred.ts";
import type { Scenario, ScenarioMon } from "../../../ai/scenario.ts";
import { calcStats } from "../engine/stats.ts";
import { predictTurn } from "./master.ts";
import { buildState } from "./scenario.ts";
import { C, G, RADICAL_RED, setState } from "./state.ts";
import { GetFrostbiteDamage, IsHPAbsorptionAbility, IsMoxieAbility } from "./bridge.ts";
import { CalcSecondaryEffectChance, IsBankIncapacitated } from "./util.ts";
import { gSpecialMoveFlags } from "./data.ts";

const IV = { hp: 31, atk: 31, def: 31, spa: 31, spd: 31, spe: 31 };
const EV = { hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0 };

function scenario(key: string): Scenario {
  const t = trainers[key];
  const party: ScenarioMon[] = t.party.map((m) => {
    const level = m.level ?? 50;
    const ivs = m.ivs ?? IV, evs = m.evs ?? EV, nature = m.nature ?? "Hardy";
    return { species: m.species, level, nature, ivs, evs, ability: m.ability, item: m.item ?? null, moves: m.moves,
      hp: calcStats(m.species, level, ivs, evs, nature).hp, status: "none" };
  });
  const swampert: ScenarioMon = {
    species: "SPECIES_SWAMPERT", level: 50, nature: "Hardy", ivs: IV, evs: EV, ability: "ABILITY_TORRENT", item: null,
    moves: ["MOVE_EARTHQUAKE", "MOVE_SURF", "MOVE_ICEBEAM"], hp: calcStats("SPECIES_SWAMPERT", 50, IV, EV, "Hardy").hp, status: "none",
  };
  return {
    doubles: false,
    player: { party: [swampert], active: [0], side: {} },
    enemy: { party, active: [0], side: {}, trainer: key },
    weather: "none", weatherSource: "move", terrain: "none",
    knowledge: [{ abilityKnown: false, itemKnown: false, seenMoves: [] }],
    difficulty: t.difficulty,
    turnsOut: [1, 1, 1, 1],
    battleTurn: 3,
  };
}

const total = (ps: { p: number }[]) => ps.reduce((s, x) => s + x.p, 0);
const bosses = Object.keys(trainers).filter((k) => /_(NORMAL|HARDCORE)$/.test(k) && trainers[k].party.length >= 3 && !trainers[k].double);

test("RR AI: the game is Radical Red", () => assert.equal(RADICAL_RED(), true));

test("RR AI: bosses get exact odds adding up to 1, and a switch is never above 75% (a quarter of turns skip it)", () => {
  assert.ok(bosses.length > 10);
  for (const key of bosses.slice(0, 25)) {
    const r = predictTurn(() => buildState(scenario(key)), 1);
    assert.ok(Math.abs(total(r.choices) - 1) < 1e-9, key);
    const sw = total(r.choices.filter((c) => c.choice.kind === "switch"));
    assert.ok(sw <= 0.75 + 1e-9, `${key} switches ${sw}`);
  }
});

test("RR AI: frostbite (FROSTBITE on): no incapacity, 1/16 chip, hail doubles the chance", () => {
  setState(buildState(scenario(bosses[0])));
  G.battleMons[1].status1 = C.STATUS1_FREEZE;
  assert.equal(IsBankIncapacitated(1), false);
  assert.equal(GetFrostbiteDamage(1), Math.max(1, Math.floor(G.battleMons[1].maxHP / 16)));
  const before = CalcSecondaryEffectChance(1, "MOVE_ICEBEAM", "ABILITY_NONE");
  G.battleWeather = C.WEATHER_HAIL_TEMPORARY;
  assert.equal(CalcSecondaryEffectChance(1, "MOVE_ICEBEAM", "ABILITY_NONE"), before * 2);
});

test("RR AI: RR's ability lists and ROM move flags", () => {
  assert.equal(IsHPAbsorptionAbility("ABILITY_EARTHEATER"), true);
  assert.equal(IsMoxieAbility("ABILITY_ASONE_GRIM"), false);
  assert.equal(IsMoxieAbility("ABILITY_MOXIE"), true);
  // Alluring Voice: a sound move Sheer Force boosts, known to CFRU's tables only through RR's data.
  assert.equal(gSpecialMoveFlags("MOVE_ALLURINGVOICE").gSoundMoves, true);
  assert.equal(gSpecialMoveFlags("MOVE_ALLURINGVOICE").gSheerForceBoostedMoves, true);
});
