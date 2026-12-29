// Tests for the Unbound (CFRU) damage port. Expected numbers are worked out by hand from CFRU's formula (the comments
// show the steps), so they check the port, not the game itself.

import "../install.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { battleSpeed, calcStats, calculateDamage, endOfTurn, entryHazardDamage } from "./index.ts";
import type { Battle, Battler, Field } from "../../../engine/battle.ts";
import type { Stats } from "../../../data/types.ts";

const IV31: Stats = { hp: 31, atk: 31, def: 31, spa: 31, spd: 31, spe: 31 };
const EV0: Stats = { hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0 };
const flat = (n: number, hp = 200): Stats => ({ hp, atk: n, def: n, spa: n, spd: n, spe: n });

function mon(species: string, ability: string, stats: Stats, extra: Partial<Battler> = {}): Battler {
  return { species, level: 50, stats, hp: stats.hp, ability, item: null, status: "none", ...extra };
}
const calm: Field = { weather: "none", weatherSource: "move", terrain: "none" };
function battle(attacker: Battler, defender: Battler, field: Partial<Field> = {}): Battle {
  return { attacker, defender, field: { ...calm, ...field }, attackerSide: {}, defenderSide: {} };
}
/** The 16 rolls of a final damage `d`: d * (85..100) / 100, rounded down. */
const rollsOf = (d: number) => Array.from({ length: 16 }, (_, i) => Math.floor((d * (85 + i)) / 100));

const snorlax = mon("SPECIES_SNORLAX", "ABILITY_IMMUNITY", flat(100));

test("stats: same formula as the main series (Garchomp Adamant, level 50)", () => {
  // Atk (260+31)*50/100+5 = 150, *110/100 = 165; SpA (160+31)*50/100+5 = 100, *90/100 = 90
  const g = calcStats("SPECIES_GARCHOMP", 50, IV31, EV0, "Adamant");
  assert.equal(g.atk, 165);
  assert.equal(g.spa, 90);
  assert.equal(g.hp, 183); // (216+31)*50/100 + 60
});

test("plain STAB hit: Garchomp Earthquake vs Snorlax, all 16 rolls", () => {
  // (2*50/5+2) = 22; 22*100*182 / 100 = 4004; /50 = 80; +2 = 82. STAB 82*15/10 = 123. Normal takes Ground neutrally.
  const chomp = mon("SPECIES_GARCHOMP", "ABILITY_SANDVEIL", { ...flat(100), atk: 182 });
  const r = calculateDamage(battle(chomp, snorlax), "MOVE_EARTHQUAKE");
  assert.deepEqual(r.rolls, [104, 105, 107, 108, 109, 110, 111, 113, 114, 115, 116, 118, 119, 120, 121, 123]);
  assert.equal(r.effectiveness, 1);
  assert.equal(r.basePower, 100);
  assert.equal(r.critChance, 1 / 24);
});

test("critical hit: x1.5 after the base formula, and the target's raised Defense is ignored", () => {
  // Defense +2 skipped on a crit: base 82 as above. Crit 82*15/10 = 123, STAB 123*15/10 = 184.
  const chomp = mon("SPECIES_GARCHOMP", "ABILITY_SANDVEIL", { ...flat(100), atk: 182 });
  const lax = { ...snorlax, stages: { def: 2 } };
  const r = calculateDamage(battle(chomp, lax), "MOVE_EARTHQUAKE", { isCrit: true });
  assert.deepEqual(r.rolls, rollsOf(184));
  assert.equal(r.rolls[0], 156);
  // Without the crit the +2 counts: def 200 → 22*100*182/200 = 2002, /50 = 40, +2 = 42, STAB 63.
  assert.deepEqual(calculateDamage(battle(chomp, lax), "MOVE_EARTHQUAKE").rolls, rollsOf(63));
});

test("super effective through a resist berry: Earthquake vs Heatran holding Shuca Berry", () => {
  // Base 82; Shuca (Ground, and the hit is super effective) halves it in the final changes: 41.
  // STAB 41*15/10 = 61; Fire x2 = 122; Steel x2 = 244.
  const chomp = mon("SPECIES_GARCHOMP", "ABILITY_SANDVEIL", { ...flat(100), atk: 182 });
  const heatran = mon("SPECIES_HEATRAN", "ABILITY_FLASHFIRE", flat(100), { item: "ITEM_SHUCA_BERRY" });
  const r = calculateDamage(battle(chomp, heatran), "MOVE_EARTHQUAKE");
  assert.equal(r.effectiveness, 4);
  assert.deepEqual(r.rolls, rollsOf(244));
  // Without the berry: 82 → 123 → 246 → 492.
  assert.deepEqual(calculateDamage(battle(chomp, { ...heatran, item: null }), "MOVE_EARTHQUAKE").rolls, rollsOf(492));
});

test("weather boost: Vaporeon Surf in rain", () => {
  // 22*90*130 / 100 = 2574; /50 = 51; +2 = 53. Rain 53*15/10 = 79. STAB 79*15/10 = 118.
  const vap = mon("SPECIES_VAPOREON", "ABILITY_WATERABSORB", { ...flat(100), spa: 130 });
  const r = calculateDamage(battle(vap, snorlax, { weather: "rain" }), "MOVE_SURF");
  assert.deepEqual(r.rolls, rollsOf(118));
  // Cloud Nine on the field turns the rain off: 53 → STAB 79.
  const cloud = mon("SPECIES_GOLDUCK", "ABILITY_CLOUDNINE", flat(100));
  const b = { ...battle(vap, snorlax, { weather: "rain", doubles: true }), defenderAlly: cloud };
  // Surf hits both foes (and no ally here) in doubles: spread x75/100 → 53*75/100 = 39, STAB 58.
  assert.deepEqual(calculateDamage(b, "MOVE_SURF").rolls, rollsOf(58));
});

test("multi-hit: Technician Breloom Bullet Seed", () => {
  // Power 25 → Technician 37. 22*37*150 / 100 = 1221; /50 = 24; +2 = 26. STAB 39 per hit.
  const bre = mon("SPECIES_BRELOOM", "ABILITY_TECHNICIAN", { ...flat(100), atk: 150 });
  const r = calculateDamage(battle(bre, snorlax), "MOVE_BULLETSEED");
  assert.equal(r.basePower, 37);
  assert.deepEqual(r.rolls, rollsOf(39));
  assert.deepEqual(r.hits?.map((h) => h.count), [2, 3, 4, 5]);
  assert.deepEqual(r.hits?.map((h) => h.chance), [1 / 3, 1 / 3, 1 / 6, 1 / 6]);
  const linked = calculateDamage(battle({ ...bre, ability: "ABILITY_SKILLLINK" }, snorlax), "MOVE_BULLETSEED");
  assert.deepEqual(linked.hits, [{ count: 5, chance: 1 }]);
});

test("quirk: Technician boosts Low Kick (listed at power 1)", () => {
  // Snorlax 460 kg → 120, Technician → 180.
  const bre = mon("SPECIES_BRELOOM", "ABILITY_TECHNICIAN", { ...flat(100), atk: 150 });
  assert.equal(calculateDamage(battle(bre, snorlax), "MOVE_LOWKICK").basePower, 180);
});

test("Triple Axel adds up hits of 20, 40 and 60", () => {
  const bre = mon("SPECIES_BRELOOM", "ABILITY_SKILLLINK", { ...flat(100), atk: 150 });
  const r = calculateDamage(battle(bre, snorlax), "MOVE_TRIPLEAXEL");
  assert.deepEqual(r.tripleKick?.powers, [20, 40, 60]);
  // 22*20*150/100 = 660 → 13+2 = 15; 22*40*150/100 = 1320 → 26+2 = 28; 22*60*150/100 = 1980 → 39+2 = 41 (no STAB)
  assert.equal(r.rolls[15], 15 + 28 + 41);
  assert.equal(r.tripleKick?.sure, true);
});

test("immunities and blocks", () => {
  const chomp = mon("SPECIES_GARCHOMP", "ABILITY_SANDVEIL", flat(100));
  const gengar = mon("SPECIES_GENGAR", "ABILITY_LEVITATE", flat(100));
  assert.equal(calculateDamage(battle(chomp, gengar), "MOVE_EARTHQUAKE").rolls.length, 0);
  // Mold Breaker ignores Levitate (Gengar is Ghost/Poison: Ground x2).
  assert.equal(calculateDamage(battle({ ...chomp, ability: "ABILITY_MOLDBREAKER" }, gengar), "MOVE_EARTHQUAKE").effectiveness, 2);
  const vap = mon("SPECIES_VAPOREON", "ABILITY_WATERABSORB", flat(100));
  assert.equal(calculateDamage(battle(chomp, vap), "MOVE_WATERFALL").rolls.length, 0);
});

test("speed: stages first, then Choice Scarf, then paralysis", () => {
  // 100 at +1 = 150; Scarf 225; paralysis /2 = 112.
  const b = mon("SPECIES_SNORLAX", "ABILITY_IMMUNITY", flat(100), { item: "ITEM_CHOICE_SCARF", stages: { spe: 1 }, status: "par" });
  assert.equal(battleSpeed(b, {}, calm, []), 112);
});

test("hazards: Stealth Rock on a 4x weak Pokémon, Spikes", () => {
  const zard = mon("SPECIES_CHARIZARD", "ABILITY_BLAZE", flat(100, 160));
  // Fire and Flying both weak: 40 → 80 → 160 → maxHP / 2.
  assert.deepEqual(entryHazardDamage(zard, { stealthRock: true, spikes: 3 }, calm), { damage: 80, parts: ["Stealth Rock"] });
  // Snorlax, 3 layers: 200 / 4 = 50; plus Stealth Rock 200 / 8 = 25.
  assert.equal(entryHazardDamage(snorlax, { stealthRock: true, spikes: 3 }, calm).damage, 75);
});

test("end of turn: sandstorm, Leftovers, poison", () => {
  const lax = { ...snorlax, item: "ITEM_LEFTOVERS", status: "psn" as const };
  const r = endOfTurn(lax, { ...calm, weather: "sand" }, []);
  assert.deepEqual(r.parts, ["sandstorm damage", "Leftovers recovery", "poison damage"]);
  assert.deepEqual(r.steps(1), [12, -12, 25]);
});
