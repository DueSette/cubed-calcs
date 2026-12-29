// Tests for Renegade Platinum's side of the Gen 4 engine (gen4Game "renegadeplatinum"; see src/games/gen4/data.ts):
// vanilla Platinum where Platinum Kaizo changed the effect scripts, vanilla Plates, Fairy in type 9's slot, and the
// unfixed AI script. Platinum Kaizo's data stands in for Renegade Platinum's (rp-test-install.ts).

import "./rp-test-install.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { calculateDamage, hiddenPower } from "./index.ts";
import { rules } from "../rules.ts";
import { TYPES } from "./common.ts";
import { items, moves } from "../../gen4/data.ts";
import { K, SCRIPT, itemData, typeId } from "../ai/data.ts";
import type { Battle, Battler, Field } from "../../../engine/battle.ts";
import type { Stats } from "../../../data/types.ts";

let nextId = 9000;
function mv(key: string, m: Record<string, unknown> & { type: string; power: number }): string {
  const id = `TEST_${key}`;
  (moves as Record<string, unknown>)[id] = {
    id: nextId++, name: key, category: "Physical", accuracy: 100, pp: 10, priority: 0, secondaryEffectChance: 0,
    target: "RANGE_SINGLE_TARGET", flags: [], effectChance: 0, effect: 0, ...m,
  };
  return id;
}
const FAIRY = mv("FAIRY", { type: "Fairy", power: 50, category: "Special" });
const POISON = mv("POISON", { type: "Poison", power: 50 });
const DRAGON = mv("DRAGON", { type: "Dragon", power: 50, category: "Special" });
const FIRE_SP = mv("FIRE_SP", { type: "Fire", power: 50, category: "Special" });
const PSYWAVE = mv("PSYWAVE", { type: "Psychic", power: 1, category: "Special", effect: 88 });
const TAKE_DOWN = mv("TAKE_DOWN", { type: "Normal", power: 90, effect: 48 });
const SUPERPOWER = mv("SUPERPOWER", { type: "Fighting", power: 120, effect: 182 });
const EFFECT_141 = mv("EFFECT_141", { type: "Flying", power: 120, category: "Special", effect: 141, effectChance: 30 });
(items as Record<string, unknown>).TEST_FLAME_PLATE = { id: 298, name: "Flame Plate", pocket: "items" };
(items as Record<string, unknown>).TEST_CHARCOAL = { id: 249, name: "Charcoal", pocket: "items" };

const calm: Field = { weather: "none", weatherSource: "move", terrain: "none" };
function mon(types: string[], extra: Partial<Battler> = {}): Battler {
  const s: Stats = { hp: 200, atk: 100, def: 100, spa: 100, spd: 100, spe: 100 };
  return { species: "SPECIES_SNORLAX", level: 50, stats: s, hp: s.hp, ability: "ABILITY_NONE", item: null, status: "none", types, ...extra };
}
const battle = (a: Battler, d: Battler): Battle => ({ attacker: a, defender: d, field: calm, attackerSide: {}, defenderSide: {} });
const eff = (move: string, def: string[]) => calculateDamage(battle(mon(["Normal"]), mon(def)), move).effectiveness;

test("Fairy is type 9, with its Gen 6 matchups; Hidden Power still skips type 9", () => {
  assert.equal(TYPES[9], "Fairy");
  assert.equal(typeId("Fairy"), 9);
  assert.equal(K.TYPE_FAIRY, 9);
  assert.equal(eff(FAIRY, ["Dragon"]), 2);
  assert.equal(eff(FAIRY, ["Fighting", "Dark"]), 4);
  assert.equal(eff(FAIRY, ["Steel"]), 0.5);
  assert.equal(eff(POISON, ["Fairy"]), 2);
  assert.equal(eff(DRAGON, ["Fairy"]), 0);
  assert.equal(eff(FIRE_SP, ["Fairy"]), 1);
  for (let bits = 0; bits < 64; bits++) {
    const iv = (i: number) => 30 + ((bits >> i) & 1);
    assert.notEqual(hiddenPower({ hp: iv(0), atk: iv(1), def: iv(2), spe: iv(3), spa: iv(4), spd: iv(5) }).type, "Fairy");
  }
});

test("effect 88 is Psywave (Platinum Kaizo's three-hit move): 50-150% of the level", () => {
  const r = calculateDamage(battle(mon(["Normal"]), mon(["Normal"])), PSYWAVE);
  assert.deepEqual(r.rolls, [25, 30, 35, 40, 45, 50, 55, 60, 65, 70, 75]);
  assert.equal(r.tripleKick, undefined);
  assert.equal(calculateDamage(battle(mon(["Normal"]), mon(["Dark"])), PSYWAVE).rolls.length, 0);
});

test("vanilla Plates: ×1.2 like Charcoal (Platinum Kaizo's are ×1.5)", () => {
  const withItem = (item: string) => calculateDamage(battle(mon(["Normal"], { item }), mon(["Normal"])), FIRE_SP).rolls;
  assert.deepEqual(withItem("TEST_FLAME_PLATE"), withItem("TEST_CHARCOAL"));
  assert.equal(itemData(298).param, 20);
});

test("move box rules: vanilla recoil (48 a quarter), Superpower's drop on 182, nothing on 141", () => {
  const a = mon(["Normal"], { hp: 100 }), d = mon(["Normal"], { hp: 30 });
  const r = (rolls: number[]) => ({ rolls, moveType: "Normal", effectiveness: 1, basePower: 0, attack: 0, defense: 0, isCrit: false, critChance: 0 });
  assert.deepEqual(rules.selfHpOf(TAKE_DOWN, r([20, 40]), a, d, false)[0].hp, [-5, -7]);
  assert.equal(rules.selfHpOf(SUPERPOWER, r([20, 40]), a, d, false).length, 0);
  assert.deepEqual(rules.moveEffects(SUPERPOWER, a, d).map((e) => [e.label, e.self, e.chance]), [["Atk▼ Def▼", true, null]]);
  assert.equal(rules.moveEffects(EFFECT_141, a, d).length, 0);
});

test("the AI script is vanilla's: Basic_CheckForImmunity tests Levitate twice (no Dry Skin fix)", () => {
  const start = SCRIPT.labels.Basic_CheckForImmunity;
  const end = Math.min(...Object.values(SCRIPT.labels).filter((v) => v > start));
  const tests = SCRIPT.code.slice(start, end).filter((c) => c[0] === "IfLoadedEqualTo").map((c) => c[1]);
  assert.equal(tests.filter((a) => a === K.ABILITY_LEVITATE).length, 2);
  assert.ok(!tests.includes(K.ABILITY_DRY_SKIN));
});
