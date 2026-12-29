// Tests for Radical Red's damage rules in the CFRU engine (cfruGame "radicalred"; see the top of damage.ts). Unbound's
// data stands in for Radical Red's, so moves keep Unbound's numbers; the expected values are worked out by hand.

import "./rr-test-install.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { battleSpeed, calculateDamage, endOfTurn, entryHazardDamage } from "./index.ts";
import { rules } from "../rules.ts";
import { moveEffects } from "../moveEffects.ts";
import type { Battle, Battler, Field } from "../../../engine/battle.ts";
import type { Stats } from "../../../data/types.ts";

const flat = (n: number, hp = 200): Stats => ({ hp, atk: n, def: n, spa: n, spd: n, spe: n });
function mon(species: string, ability: string, stats: Stats, extra: Partial<Battler> = {}): Battler {
  return { species, level: 50, stats, hp: stats.hp, ability, item: null, status: "none", ...extra };
}
const calm: Field = { weather: "none", weatherSource: "move", terrain: "none" };
const battle = (attacker: Battler, defender: Battler, field: Partial<Field> = {}): Battle =>
  ({ attacker, defender, field: { ...calm, ...field }, attackerSide: {}, defenderSide: {} });
const top = (r: { rolls: number[] }) => r.rolls[r.rolls.length - 1];

// Marowak (Ground) attacks with no STAB on the moves used here; Snorlax (Normal) takes them neutrally.
const marowak = (extra: Partial<Battler> = {}) => mon("SPECIES_MAROWAK", "ABILITY_ROCKHEAD", flat(100), extra);
const snorlax = (extra: Partial<Battler> = {}) => mon("SPECIES_SNORLAX", "ABILITY_IMMUNITY", flat(100), extra);

test("RR: Explosion halves the target's Defense (OLD_EXPLOSION_BOOST)", () => {
  // 22 * 250 * 100 / (100 / 2) = 11000; / 50 = 220; + 2 = 222 (Unbound: 112).
  assert.equal(top(calculateDamage(battle(marowak(), snorlax()), "MOVE_EXPLOSION")), 222);
});

test("RR: a frostbitten Pokémon's special moves are halved (FROSTBITE)", () => {
  // 22 * 90 * 100 / 100 = 1980; / 50 = 39; + 2 = 41; frostbite / 2 = 20.
  assert.equal(top(calculateDamage(battle(marowak(), snorlax()), "MOVE_FLAMETHROWER")), 41);
  assert.equal(top(calculateDamage(battle(marowak({ status: "frz" }), snorlax()), "MOVE_FLAMETHROWER")), 20);
});

test("RR: frostbite costs 1/16 at the end of the turn; Self Sufficient heals 1/16", () => {
  const frozen = endOfTurn(snorlax({ status: "frz" }), calm, []);
  assert.deepEqual(frozen.parts, ["frostbite damage"]);
  assert.deepEqual(frozen.steps(1), [12]); // 200 / 16
  const selfSufficient = endOfTurn(snorlax({ ability: "ABILITY_SELFSUFFICIENT", hp: 100 }), calm, []);
  assert.deepEqual(selfSufficient.steps(1), [-12]);
});

test("RR: Gems give x1.5 (OLD_GEM_BOOST)", () => {
  const r = calculateDamage(battle(marowak({ item: "ITEM_FIRE_GEM" }), snorlax()), "MOVE_FLAMETHROWER");
  assert.equal(r.basePower, 135); // 90 * 15 / 10
});

test("RR: Bitter Malice doubles against any status", () => {
  const ground = mon("SPECIES_MAROWAK", "ABILITY_ROCKHEAD", flat(100));
  assert.equal(calculateDamage(battle(snorlax(), { ...ground, status: "par" }), "MOVE_BITTERMALICE").basePower, 120);
  assert.equal(calculateDamage(battle(snorlax(), ground), "MOVE_BITTERMALICE").basePower, 60);
});

test("RR: Triple Kick goes 20 / 40 / 60", () => {
  const r = calculateDamage(battle(marowak(), snorlax()), "MOVE_TRIPLEKICK");
  assert.deepEqual(r.tripleKick?.powers, [20, 40, 60]);
});

test("RR: Defeatist only halves at a third of its HP", () => {
  const plain = top(calculateDamage(battle(marowak(), snorlax()), "MOVE_FLAMETHROWER"));
  const at40 = top(calculateDamage(battle(marowak({ ability: "ABILITY_DEFEATIST", hp: 80 }), snorlax()), "MOVE_FLAMETHROWER"));
  const at30 = top(calculateDamage(battle(marowak({ ability: "ABILITY_DEFEATIST", hp: 66 }), snorlax()), "MOVE_FLAMETHROWER"));
  assert.equal(at40, plain);
  // Sp. Atk 50: 22 * 90 * 50 / 100 = 990; / 50 = 19; + 2 = 21.
  assert.equal(at30, 21);
});

test("RR: Corrosion's Poison moves hit Steel; Earth Eater and Mountaineer are immune", () => {
  const skarmory = mon("SPECIES_SKARMORY", "ABILITY_STURDY", flat(100));
  assert.equal(calculateDamage(battle(marowak({ ability: "ABILITY_CORROSION" }), skarmory), "MOVE_SLUDGEBOMB").effectiveness, 1);
  assert.equal(calculateDamage(battle(marowak(), skarmory), "MOVE_SLUDGEBOMB").effectiveness, 0);
  assert.equal(calculateDamage(battle(marowak(), snorlax({ ability: "ABILITY_EARTHEATER" })), "MOVE_EARTHQUAKE").rolls.length, 0);
  assert.equal(calculateDamage(battle(marowak(), snorlax({ ability: "ABILITY_MOUNTAINEER" })), "MOVE_ROCKSLIDE").rolls.length, 0);
});

test("RR: Bone Zone's bone moves hit through immunities", () => {
  const skarmory = mon("SPECIES_SKARMORY", "ABILITY_STURDY", flat(100));
  // Bonemerang (Ground) on Steel/Flying: immune normally; with Bone Zone the Flying step is neutral and Steel's x2 stays.
  assert.equal(calculateDamage(battle(marowak(), skarmory), "MOVE_BONEMERANG").effectiveness, 0);
  assert.equal(calculateDamage(battle(marowak({ ability: "ABILITY_BONEZONE" }), skarmory), "MOVE_BONEMERANG").effectiveness, 2);
});

test("RR: Leek and Up-Grade speed, Mountaineer and Stealth Rock", () => {
  const farfetchd = mon("SPECIES_FARFETCHD", "ABILITY_KEENEYE", flat(100), { item: "ITEM_LEEK" });
  assert.equal(battleSpeed(farfetchd, {}, calm, []), 150);
  const rock = { stealthRock: true };
  assert.deepEqual(entryHazardDamage(snorlax({ ability: "ABILITY_MOUNTAINEER" }), rock, calm).parts, []);
  assert.equal(entryHazardDamage(snorlax(), rock, calm).damage, 25); // 200 / 8
});

test("RR: recoil lists, drain, frostbite text", () => {
  const atk = marowak({ ability: "ABILITY_BATTLEARMOR" });
  const def = snorlax();
  const r = calculateDamage(battle(atk, def), "MOVE_CHLOROBLAST");
  const self = rules.selfHpOf("MOVE_CHLOROBLAST", r, atk, def, false);
  // Half the damage dealt, not half the max HP.
  assert.equal(self[0].label, "recoil");
  assert.equal(self[0].hp[1], -Math.floor(top(r) / 2));
  const g = calculateDamage(battle(atk, def), "MOVE_GIGADRAIN");
  const drain = rules.drainOf("MOVE_GIGADRAIN", g, atk, def);
  assert.equal(drain?.[1], Math.max(1, Math.floor(top(g) / 2)));
  const fx = moveEffects("MOVE_ICEBEAM", atk, def);
  assert.match(fx[0].title, /frostbite/);
});
