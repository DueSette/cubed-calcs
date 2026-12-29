// Tests for the Platinum Kaizo (vanilla Platinum, Gen 4) engine. Expected numbers are worked out by hand from
// pokeplatinum's BattleSystem_CalcMoveDamage / CalcDamageVariance / ApplyTypeChart (comments show the steps). Battlers get
// explicit stats and types, and the moves, species and items used are hand-built and added to the data tables under
// TEST_ keys, so the numbers don't depend on the hack's data (the last tests use the real data). Moves carry the hack's battle effect ids (`effect`).

import "../install.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { battleSpeed, calcStats, calculateDamage, endOfTurn, entryHazardDamage, hiddenPower } from "./index.ts";
import { rules } from "../rules.ts";
import { effectOf } from "./common.ts";
import { items, moves, species, trainers } from "../../../data/platinumkaizo.ts";
import type { Battle, Battler, Field, MoveContext, Side } from "../../../engine/battle.ts";
import type { Move, Stats } from "../../../data/types.ts";

// ---------- Hand-built data ----------

let nextId = 9000;
function mv(key: string, m: Partial<Omit<Move, "effect">> & { effect?: number; effectChance?: number; type: string; power: number }): string {
  const id = `TEST_${key}`;
  (moves as Record<string, unknown>)[id] = {
    id: m.id ?? nextId++, name: key, category: "Physical", accuracy: 100, pp: 10, priority: 0, secondaryEffectChance: 0,
    target: "RANGE_SINGLE_TARGET", flags: [], effectChance: 0, ...m, effect: m.effect ?? 0,
  };
  return id;
}
const PHYS = mv("PHYS", { type: "Normal", power: 50 }); // a plain Normal physical 50
const PHYS40 = mv("PHYS40", { type: "Normal", power: 40 });
const PHYS61 = mv("PHYS61", { type: "Normal", power: 61 });
const FIGHT = mv("FIGHT", { type: "Fighting", power: 50 });
const GROUND = mv("GROUND", { type: "Ground", power: 50 });
const FIRE_SP = mv("FIRE_SP", { type: "Fire", power: 50, category: "Special" });
const FIRE_SP40 = mv("FIRE_SP40", { type: "Fire", power: 40, category: "Special" });
const EMBER = mv("EMBER", { type: "Fire", power: 40, category: "Special", effect: 4, effectChance: 10 });
const ELEC_SP = mv("ELEC_SP", { type: "Electric", power: 50, category: "Special" });
const WATER_SP = mv("WATER_SP", { type: "Water", power: 50, category: "Special" });
const ICE_SP80 = mv("ICE_SP80", { type: "Ice", power: 80, category: "Special" });
const SHADOW_BALL = mv("SHADOW_BALL", { type: "Ghost", power: 80, category: "Special" });
const EXPLOSION = mv("EXPLOSION", { type: "Normal", power: 250, effect: 7, target: "RANGE_ALL_ADJACENT" });
const MEMENTO = mv("MEMENTO", { type: "Dark", power: 255, category: "Special", effect: 7 });
const ROCK_SLIDE = mv("ROCK_SLIDE", { type: "Normal", power: 50, target: "RANGE_ADJACENT_OPPONENTS" });
const QUAKE = mv("QUAKE", { type: "Normal", power: 50, target: "RANGE_ALL_ADJACENT" });
const BRICK_BREAK = mv("BRICK_BREAK", { type: "Normal", power: 50, effect: 186 });
const SLASH = mv("SLASH", { type: "Normal", power: 50, effect: 43 });
const PIN_MISSILE = mv("PIN_MISSILE", { type: "Normal", power: 20, effect: 29 });
const DOUBLE_KICK = mv("DOUBLE_KICK", { type: "Normal", power: 30, effect: 44 });
const TRIPLE_AXEL = mv("TRIPLE_AXEL", { type: "Ice", power: 40, accuracy: 90, effect: 88 });
const WEATHER_BALL = mv("WEATHER_BALL", { type: "Normal", power: 50, category: "Special", effect: 203 });
const SOLAR_BEAM = mv("SOLAR_BEAM", { id: 76, type: "Grass", power: 120, category: "Special", effect: 151 });
const SOLAR_BEAM_PK = mv("SOLAR_BEAM_PK", { id: 130, type: "Grass", power: 120, category: "Special" });
const FIRE_FANG = mv("FIRE_FANG", { type: "Fire", power: 65, effect: 273, effectChance: 10 });
const FIRE_PUNCH = mv("FIRE_PUNCH", { id: 7, type: "Fire", power: 75 });
const HYPER_BEAM = mv("HYPER_BEAM", { type: "Normal", power: 120, effect: 48 });
const TAKE_DOWN = mv("TAKE_DOWN", { type: "Normal", power: 90, effect: 182 });
const WHIRLPOOL = mv("WHIRLPOOL", { type: "Water", power: 35, category: "Special", effect: 261 });
const FACADE = mv("FACADE", { type: "Normal", power: 70, effect: 169 });
const BRINE = mv("BRINE", { type: "Water", power: 65, category: "Special", effect: 221 });
const HIDDEN_POWER = mv("HIDDEN_POWER", { id: 237, type: "Normal", power: 1, category: "Special", effect: 135 });
const SEISMIC_TOSS = mv("SEISMIC_TOSS", { type: "Fighting", power: 1, effect: 87 });
const GIGA_DRAIN = mv("GIGA_DRAIN", { type: "Grass", power: 60, category: "Special", effect: 3 });
const HURRICANE = mv("HURRICANE", { type: "Flying", power: 120, category: "Special", effect: 141, effectChance: 30 });
const LOW_KICK = mv("LOW_KICK", { type: "Fighting", power: 1, effect: 196 });
const STRUGGLE = mv("STRUGGLE", { id: 165, type: "Normal", power: 50, effect: 254 });

Object.assign(species as Record<string, unknown>, {
  TEST_SWAMPERT: { id: 260, dexNum: 260, name: "Swampert", types: ["Water", "Ground"], weight: 819,
    baseStats: { hp: 100, atk: 110, def: 90, spa: 85, spd: 90, spe: 60 }, abilities: [], genderRatio: 50, growthRate: "", canEvolve: false },
  TEST_SNORLAX: { id: 143, dexNum: 143, name: "Snorlax", types: ["Normal"], weight: 4600,
    baseStats: { hp: 160, atk: 110, def: 65, spa: 65, spd: 110, spe: 30 }, abilities: [], genderRatio: 12.5, growthRate: "", canEvolve: false },
  TEST_PIKACHU: { id: 25, dexNum: 25, name: "Pikachu", types: ["Electric"], weight: 60,
    baseStats: { hp: 35, atk: 55, def: 30, spa: 50, spd: 40, spe: 90 }, abilities: [], genderRatio: 50, growthRate: "", canEvolve: true },
});
const it = (key: string, id: number) => { (items as Record<string, unknown>)[key] = { id, name: key, pocket: "items" }; return key; };
const LIFE_ORB = it("TEST_LIFE_ORB", 270), EXPERT_BELT = it("TEST_EXPERT_BELT", 268), FLAME_PLATE = it("TEST_FLAME_PLATE", 298);
const CHARCOAL = it("TEST_CHARCOAL", 249), LIGHT_BALL = it("TEST_LIGHT_BALL", 236), SCOPE_LENS = it("TEST_SCOPE_LENS", 232);
const IRON_BALL = it("TEST_IRON_BALL", 278), CHOICE_SCARF = it("TEST_CHOICE_SCARF", 287), LEFTOVERS = it("TEST_LEFTOVERS", 234);
const BLACK_SLUDGE = it("TEST_BLACK_SLUDGE", 281), BIG_ROOT = it("TEST_BIG_ROOT", 296), OCCA = it("TEST_OCCA_BERRY", 184);
const FOCUS_SASH = it("TEST_FOCUS_SASH", 275);

// ---------- Battles ----------

// Level 50 throughout: the level factor is 50 × 2 / 5 + 2 = 22.
const calm: Field = { weather: "none", weatherSource: "move", terrain: "none" };

function mon(types: string[], stats: Partial<Stats> = {}, extra: Partial<Battler> = {}): Battler {
  const s: Stats = { hp: 200, atk: 100, def: 100, spa: 100, spd: 100, spe: 100, ...stats };
  return { species: "TEST_SNORLAX", level: 50, stats: s, hp: s.hp, ability: "ABILITY_NONE", item: null, status: "none", types, ...extra };
}
function battle(attacker: Battler, defender: Battler, field: Partial<Field> = {}, sides: { atk?: Side; def?: Side } = {},
  allies: { atk?: Battler; def?: Battler } = {}): Battle {
  return { attacker, defender, field: { ...calm, ...field }, attackerSide: sides.atk ?? {}, defenderSide: sides.def ?? {},
    attackerAlly: allies.atk, defenderAlly: allies.def };
}
const dmg = (b: Battle, move: string, ctx: MoveContext = {}) => calculateDamage(b, move, ctx);
const max = (b: Battle, move: string, ctx: MoveContext = {}) => { const r = dmg(b, move, ctx).rolls; return r[r.length - 1]; };
const min = (b: Battle, move: string, ctx: MoveContext = {}) => dmg(b, move, ctx).rolls[0];
const N = ["Normal"], ST = ["Steel"];

test("stats: Gen 4 formula, natures, Shedinja", () => {
  const iv: Stats = { hp: 31, atk: 31, def: 31, spa: 31, spd: 31, spe: 31 };
  const ev: Stats = { hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0 };
  // Swampert: HP (200+31)×50/100 + 60 = 175; Atk (220+31)×50/100 + 5 = 130 ...
  assert.deepEqual(calcStats("TEST_SWAMPERT", 50, iv, ev, "Hardy"), { hp: 175, atk: 130, def: 110, spa: 105, spd: 110, spe: 80 });
  const a = calcStats("TEST_SWAMPERT", 50, iv, ev, "Adamant");
  assert.equal(a.atk, 143); // 130 × 110 / 100
  assert.equal(a.spa, 94); // 105 × 90 / 100
});

test("base formula, the roll before STAB and the chart", () => {
  // Steel attacker, Normal 50: 100×50×22 / 100 = 1100, /50 = 22, +2 = 24; rolls 20..24.
  const b = battle(mon(ST), mon(N));
  const r = dmg(b, PHYS);
  assert.equal(r.rolls.length, 16);
  assert.equal(r.rolls[0], 20);
  assert.equal(r.rolls[15], 24);
  assert.equal(r.critChance, 1 / 16);
  // STAB after the roll: 24 → 36; 20 → 30.
  assert.equal(max(battle(mon(N), mon(N)), PHYS), 36);
  assert.equal(min(battle(mon(N), mon(N)), PHYS), 30);
});

test("type chart: row order, Divide after each row", () => {
  // Fire 40 special, Sp. Atk 45: 45×40×22/100 = 396, /50 = 7, +2 = 9. Fire → Water (×0.5) is before Fire → Grass (×2):
  // 9 → 4 → 8 whatever the slot order; the 85% roll 7 → 3 → 6.
  assert.equal(max(battle(mon(N, { spa: 45 }), mon(["Water", "Grass"])), FIRE_SP40), 8);
  assert.equal(max(battle(mon(N, { spa: 45 }), mon(["Grass", "Water"])), FIRE_SP40), 8);
  assert.equal(min(battle(mon(N, { spa: 45 }), mon(["Water", "Grass"])), FIRE_SP40), 6);
  // Shadow Ball on Ghost/Dark: Ghost → Dark (×0.5) comes before Ghost → Ghost (×2), so every roll is even.
  // 100×80×22/100 = 1760, /50 = 35, +2 = 37 → 18 → 36.
  const r = dmg(battle(mon(ST), mon(["Ghost", "Dark"])), SHADOW_BALL);
  assert.equal(r.rolls[15], 36);
  assert.ok(r.rolls.every((d) => d % 2 === 0));
  assert.equal(r.effectiveness, 1);
});

test("crit: ×2 after the +2 (Sniper ×3), only the good stages count; crit stages", () => {
  const b = battle(mon(ST, {}, { stages: { atk: -1 } }), mon(N, {}, { stages: { def: 2 } }));
  assert.equal(max(b, PHYS, { isCrit: true }), 48); // raw stats: 24 × 2
  assert.equal(max(battle(mon(ST, {}, { ability: "ABILITY_SNIPER" }), mon(N)), PHYS, { isCrit: true }), 72);
  const t = mon(N);
  assert.equal(dmg(battle(mon(N), t), SLASH).critChance, 1 / 8);
  assert.equal(dmg(battle(mon(N, {}, { item: SCOPE_LENS }), t), SLASH).critChance, 1 / 4);
  assert.equal(dmg(battle(mon(N, {}, { item: SCOPE_LENS, ability: "ABILITY_SUPER_LUCK" }), t), SLASH).critChance, 1 / 3);
  assert.equal(dmg(battle(mon(N, {}, { focusEnergy: true, item: SCOPE_LENS }), t), SLASH).critChance, 1 / 2);
  assert.equal(dmg(battle(mon(N), mon(N, {}, { ability: "ABILITY_SHELL_ARMOR" })), PHYS).critChance, 0);
  assert.equal(dmg(battle(mon(N), mon(N), {}, { def: { luckyChant: true } }), PHYS).critChance, 0);
  // Mold Breaker gets past Battle Armor.
  assert.equal(dmg(battle(mon(N, {}, { ability: "ABILITY_MOLD_BREAKER" }), mon(N, {}, { ability: "ABILITY_BATTLE_ARMOR" })), PHYS).critChance, 1 / 16);
});

test("power steps: Technician after Helping Hand, Plates ×1.5, type items, Light Ball doubles power", () => {
  // Technician: 40 → 60: 1320/50 = 26 → 28; plain 40: 880/50 = 17 → 19; 61 power: no boost (1342/50 = 26 → 28).
  const tech = mon(ST, {}, { ability: "ABILITY_TECHNICIAN" });
  assert.equal(max(battle(mon(ST), mon(N)), PHYS40), 19);
  assert.equal(max(battle(tech, mon(N)), PHYS40), 28);
  assert.equal(max(battle(tech, mon(N)), PHYS61), 28);
  // Helping Hand 40 → 60, then Technician (≤ 60) → 90: 1980/50 = 39 → 41.
  assert.equal(max(battle(tech, mon(N)), PHYS40, { helpingHand: true }), 41);
  // Flame Plate (the hack's 50): 50 → 75: 1650/50 = 33 → 35. Charcoal (+20): 60 → 26 → 28.
  assert.equal(max(battle(mon(ST, {}, { item: FLAME_PLATE }), mon(N)), FIRE_SP), 35);
  assert.equal(max(battle(mon(ST, {}, { item: CHARCOAL }), mon(N)), FIRE_SP), 28);
  // Light Ball on Pikachu doubles the power, physical moves too: 100 → 2200/50 = 44 → 46.
  assert.equal(max(battle(mon(ST, {}, { species: "TEST_PIKACHU", item: LIGHT_BALL }), mon(N)), PHYS), 46);
  // Klutz turns the item off.
  assert.equal(max(battle(mon(ST, {}, { item: FLAME_PLATE, ability: "ABILITY_KLUTZ" }), mon(N)), FIRE_SP), 24);
});

test("after the formula: Life Orb before the roll; Expert Belt, Filter, Tinted Lens, Adaptability after the chart", () => {
  // Life Orb: 24 × 130/100 = 31; 85%: 26.
  assert.equal(max(battle(mon(ST, {}, { item: LIFE_ORB }), mon(N)), PHYS), 31);
  assert.equal(min(battle(mon(ST, {}, { item: LIFE_ORB }), mon(N)), PHYS), 26);
  // Fighting on Normal: 24 → 48 → Expert Belt 57; the 85% roll 20 → 40 → 48.
  assert.equal(max(battle(mon(ST, {}, { item: EXPERT_BELT }), mon(N)), FIGHT), 57);
  assert.equal(min(battle(mon(ST, {}, { item: EXPERT_BELT }), mon(N)), FIGHT), 48);
  // Solid Rock: 48 → 36; Mold Breaker ignores it.
  assert.equal(max(battle(mon(ST), mon(N, {}, { ability: "ABILITY_SOLID_ROCK" })), FIGHT), 36);
  assert.equal(max(battle(mon(ST, {}, { ability: "ABILITY_MOLD_BREAKER" }), mon(N, {}, { ability: "ABILITY_FILTER" })), FIGHT), 48);
  // Tinted Lens on a resisted hit: 24 → 12 → 24.
  assert.equal(max(battle(mon(ST, {}, { ability: "ABILITY_TINTED_LENS" }), mon(["Rock"])), PHYS), 24);
  // Adaptability: STAB ×2: 24 → 48.
  assert.equal(max(battle(mon(N, {}, { ability: "ABILITY_ADAPTABILITY" }), mon(N)), PHYS), 48);
  // Occa Berry halves a super-effective Fire hit after the chart: Fire 50 on Grass: 24 → 48 → 24.
  const occa = dmg(battle(mon(ST), mon(["Grass"], {}, { item: OCCA })), FIRE_SP);
  assert.equal(occa.rolls[15], 24);
  assert.match(occa.note ?? "", /berry/);
});

test("Explosion's effect halves physical Defense only (the hack's special Memento gets nothing)", () => {
  // Explosion 250 (effect 7), Def 100 → 50: 100×250×22/50 = 11000, /50 = 220, +2 = 222.
  assert.equal(max(battle(mon(ST), mon(N)), EXPLOSION), 222);
  // Memento (special, effect 7): Sp. Def stays 100: 100×255×22/100 = 5610, /50 = 112 → 114.
  assert.equal(max(battle(mon(ST), mon(N)), MEMENTO), 114);
});

test("weather: rain / sun, Rock's Sp. Def in sand, Solar Beam by its id, Weather Ball (fog too), Cloud Nine", () => {
  // Fire special 50: 24; sun: 22 × 1.5 = 33 → 35; rain: 11 → 13.
  assert.equal(max(battle(mon(ST), mon(N), { weather: "sun" }), FIRE_SP), 35);
  assert.equal(max(battle(mon(ST), mon(N), { weather: "rain" }), FIRE_SP), 13);
  assert.equal(max(battle(mon(ST), mon(N, {}, { ability: "ABILITY_AIR_LOCK" }), { weather: "sun" }), FIRE_SP), 24);
  // Sand: a Rock type's Sp. Def ×1.5: Electric 50 vs Sp. Def 150: 110000/150 = 733, /50 = 14 → 16.
  assert.equal(max(battle(mon(ST), mon(["Rock"]), { weather: "sand" }), ELEC_SP), 16);
  assert.equal(max(battle(mon(ST), mon(["Rock"])), ELEC_SP), 24);
  // Solar Beam (move 76): 2640/50 = 52, halved in rain: 26 → 28. The hack's Solar-Beam (130) isn't: 54.
  assert.equal(max(battle(mon(ST), mon(N), { weather: "rain" }), SOLAR_BEAM), 28);
  assert.equal(max(battle(mon(ST), mon(N), { weather: "rain" }), SOLAR_BEAM_PK), 54);
  assert.equal(max(battle(mon(ST), mon(N), { fog: true }), SOLAR_BEAM), 28);
  // Weather Ball in rain: Water, 100 power: 2200/50 = 44, ×1.5 = 66 → 68. In fog: 100 power, still Normal: 46.
  const wb = dmg(battle(mon(ST), mon(N), { weather: "rain" }), WEATHER_BALL);
  assert.equal(wb.moveType, "Water");
  assert.equal(wb.rolls[15], 68);
  const fog = dmg(battle(mon(ST), mon(N), { fog: true }), WEATHER_BALL);
  assert.equal(fog.moveType, "Normal");
  assert.equal(fog.rolls[15], 46);
});

test("doubles: spread ×3/4 (two foes up / two others up), screens 2/3, Brick Break, crits", () => {
  const a = mon(ST), d = mon(N);
  // Both foes: 22 × 3/4 = 16 → 18; singles or partner down: 24.
  assert.equal(max(battle(a, d, { doubles: true }, {}, { def: mon(N) }), ROCK_SLIDE), 18);
  assert.equal(max(battle(a, d), ROCK_SLIDE), 24);
  assert.equal(max(battle(a, d, { doubles: true }, {}, { def: mon(N, {}, { hp: 0 }) }), ROCK_SLIDE), 24);
  // Everyone around: needs two battlers up besides the target (the user counts).
  assert.equal(max(battle(a, d, { doubles: true }, {}, { def: mon(N) }), QUAKE), 18);
  assert.equal(max(battle(a, d, { doubles: true }), QUAKE), 24);
  // Reflect: 22 → 11 → 13; doubles with two foes up: 22 × 2/3 = 14 → 16; then the spread: 14 × 3/4 = 10 → 12.
  assert.equal(max(battle(a, d, {}, { def: { reflect: true } }), PHYS), 13);
  assert.equal(max(battle(a, d, { doubles: true }, { def: { reflect: true } }, { def: mon(N) }), PHYS), 16);
  assert.equal(max(battle(a, d, { doubles: true }, { def: { reflect: true } }, { def: mon(N) }), ROCK_SLIDE), 12);
  assert.equal(max(battle(a, d, {}, { def: { reflect: true } }), PHYS, { isCrit: true }), 48);
  assert.equal(max(battle(a, d, {}, { def: { reflect: true } }), BRICK_BREAK), 24);
  assert.equal(max(battle(a, d, {}, { def: { reflect: true } }), FIRE_SP), 24); // Reflect: physical only
});

test("immunities: Levitate and Gravity, Iron Ball, Wonder Guard (Fire Fang gets through), absorbing abilities", () => {
  assert.equal(dmg(battle(mon(ST), mon(N, {}, { ability: "ABILITY_LEVITATE" })), GROUND).rolls.length, 0);
  assert.equal(max(battle(mon(ST), mon(N, {}, { ability: "ABILITY_LEVITATE" }), { gravity: true }), GROUND), 24);
  assert.equal(dmg(battle(mon(ST), mon(["Flying"])), GROUND).rolls.length, 0);
  assert.equal(max(battle(mon(ST), mon(["Flying"], {}, { item: IRON_BALL })), GROUND), 24);
  assert.equal(max(battle(mon(ST), mon(["Flying"]), { gravity: true }), GROUND), 24);
  const wg = mon(["Water"], {}, { ability: "ABILITY_WONDER_GUARD" });
  assert.equal(dmg(battle(mon(ST), wg), PHYS).rolls.length, 0);
  // Fire Fang (effect 273) on a Water Wonder Guard: 1430/50 = 28 → 30 → ×0.5 = 15.
  assert.equal(max(battle(mon(ST), wg), FIRE_FANG), 15);
  assert.equal(dmg(battle(mon(ST), mon(N, {}, { ability: "ABILITY_DRY_SKIN" })), WATER_SP).rolls.length, 0);
  assert.equal(dmg(battle(mon(ST), mon(N, {}, { ability: "ABILITY_MOTOR_DRIVE" })), ELEC_SP).rolls.length, 0);
  assert.equal(dmg(battle(mon(ST), mon(N, {}, { ability: "ABILITY_FLASH_FIRE" })), FIRE_SP).rolls.length, 0);
  assert.equal(dmg(battle(mon(ST, {}, { ability: "ABILITY_MOLD_BREAKER" }), mon(N, {}, { ability: "ABILITY_FLASH_FIRE" })), FIRE_SP).rolls.length, 16);
  // Ghosts: Normal can't touch them, unless Foresight or Scrappy; Struggle skips the chart.
  assert.equal(dmg(battle(mon(ST), mon(["Ghost"])), PHYS).rolls.length, 0);
  assert.equal(max(battle(mon(ST), mon(["Ghost"], {}, { foresight: true })), PHYS), 24);
  assert.equal(max(battle(mon(ST, {}, { ability: "ABILITY_SCRAPPY" }), mon(["Ghost"])), PHYS), 24);
  assert.equal(max(battle(mon(N), mon(["Ghost"])), STRUGGLE), 24); // no STAB either
});

test("defender abilities on power: Dry Skin, Heatproof, Thick Fat; Iron Fist by move id; Reckless", () => {
  // Fire special 40 (19): Dry Skin 50 power → 22 → 24; Heatproof 20 → 8 → 10.
  assert.equal(max(battle(mon(ST), mon(N, {}, { ability: "ABILITY_DRY_SKIN" })), FIRE_SP40), 24);
  assert.equal(max(battle(mon(ST), mon(N, {}, { ability: "ABILITY_HEATPROOF" })), FIRE_SP40), 10);
  // Thick Fat halves the power: Ice 80 → 40: 19 (37 without).
  assert.equal(max(battle(mon(ST), mon(N, {}, { ability: "ABILITY_THICK_FAT" })), ICE_SP80), 19);
  assert.equal(max(battle(mon(ST), mon(N)), ICE_SP80), 37);
  // Iron Fist on move 7 (Fire Punch): 75 → 90: 1980/50 = 39 → 41; else 1650/50 = 33 → 35.
  assert.equal(max(battle(mon(ST, {}, { ability: "ABILITY_IRON_FIST" }), mon(N)), FIRE_PUNCH), 41);
  assert.equal(max(battle(mon(ST), mon(N)), FIRE_PUNCH), 35);
  // Reckless on the hack's effect 48 (Hyper Beam & co.): 120 × 12/10 = 144: 3168/50 = 63 → 65 (54 without).
  assert.equal(max(battle(mon(ST, {}, { ability: "ABILITY_RECKLESS" }), mon(N)), HYPER_BEAM), 65);
  assert.equal(max(battle(mon(ST), mon(N)), HYPER_BEAM), 54);
});

test("powerMul: a hidden target (the hack's bind moves have Whirlpool's effect), Facade, Brine", () => {
  // Effect 261 on a diving target: 35 → 70: 1540/50 = 30 → 32; else 770/50 = 15 → 17.
  assert.equal(max(battle(mon(ST), mon(N, {}, { underwater: true })), WHIRLPOOL), 32);
  assert.equal(max(battle(mon(ST), mon(N)), WHIRLPOOL), 17);
  // Facade burned: 140 power: 3080/50 = 61, burn halves: 30 → 32.
  assert.equal(max(battle(mon(ST, {}, { status: "brn" }), mon(N)), FACADE), 32);
  // Brine at half HP: 130: 2860/50 = 57 → 59; full HP: 65: 1430/50 = 28 → 30.
  assert.equal(max(battle(mon(ST), mon(N, {}, { hp: 100 })), BRINE), 59);
  assert.equal(max(battle(mon(ST), mon(N)), BRINE), 30);
});

test("Hidden Power, fixed damage, Low Kick", () => {
  assert.deepEqual(hiddenPower({ hp: 31, atk: 31, def: 31, spa: 31, spd: 31, spe: 31 }), { type: "Dark", power: 70 });
  assert.deepEqual(hiddenPower({ hp: 30, atk: 30, def: 30, spe: 30, spa: 30, spd: 30 }), { type: "Fighting", power: 70 });
  // HP Dark 70, special: 1540/50 = 30 → 32.
  const r = dmg(battle(mon(ST), mon(N)), HIDDEN_POWER);
  assert.equal(r.moveType, "Dark");
  assert.equal(r.rolls[15], 32);
  assert.deepEqual(dmg(battle(mon(N), mon(N)), SEISMIC_TOSS).rolls, [50]);
  assert.equal(dmg(battle(mon(N), mon(["Ghost"])), SEISMIC_TOSS).rolls.length, 0);
  assert.equal(dmg(battle(mon(N), mon(N, {}, { species: "TEST_SNORLAX" })), LOW_KICK).basePower, 120);
  assert.equal(dmg(battle(mon(N), mon(N, {}, { species: "TEST_PIKACHU" })), LOW_KICK).basePower, 20);
});

test("multi-hit odds; the hack's three-hit effect 88 (+10 power a hit)", () => {
  const b = battle(mon(N), mon(N));
  assert.deepEqual(dmg(b, PIN_MISSILE).hits, [
    { count: 2, chance: 3 / 8 }, { count: 3, chance: 3 / 8 }, { count: 4, chance: 1 / 8 }, { count: 5, chance: 1 / 8 },
  ]);
  assert.deepEqual(dmg(battle(mon(N, {}, { ability: "ABILITY_SKILL_LINK" }), mon(N)), PIN_MISSILE).hits, [{ count: 5, chance: 1 }]);
  assert.deepEqual(dmg(b, DOUBLE_KICK).hits, [{ count: 2, chance: 1 }]);
  // Triple Axel 40 / 50 / 60 from a Steel user: 19 + 24 + 28 = 71.
  const t = dmg(battle(mon(ST), mon(N)), TRIPLE_AXEL);
  assert.deepEqual(t.tripleKick?.powers, [40, 50, 60]);
  assert.equal(t.rolls[15], 71);
  assert.ok(Math.abs((t.tripleKick?.odds[2] ?? 0) - 0.81) < 1e-9);
});

test("Focus Sash at full HP", () => {
  assert.equal(dmg(battle(mon(ST), mon(N, {}, { item: FOCUS_SASH })), PHYS).hangsOn, "Focus Sash");
  assert.equal(dmg(battle(mon(ST), mon(N, {}, { item: FOCUS_SASH, hp: 150 })), PHYS).hangsOn, undefined);
});

test("formulaOnly: the AI's estimate, variance last", () => {
  // Normal STAB: 24 → 36, then Divide(36 × (85 + i), 100): 30 .. 36. Immune → zeros.
  const r = calculateDamage(battle(mon(N), mon(N)), PHYS, { formulaOnly: true });
  assert.equal(r.rolls[0], 30);
  assert.equal(r.rolls[15], 36);
  assert.ok(calculateDamage(battle(mon(N), mon(["Ghost"])), PHYS, { formulaOnly: true }).rolls.every((d) => d === 0));
});

test("speed: stages, Simple, Choice Scarf, Iron Ball, Quick Feet, paralysis, Swift Swim, Unburden, Tailwind", () => {
  assert.equal(battleSpeed(mon(N, {}, { stages: { spe: 1 } }), {}, calm, []), 150);
  assert.equal(battleSpeed(mon(N, {}, { stages: { spe: 1 }, ability: "ABILITY_SIMPLE" }), {}, calm, []), 200);
  assert.equal(battleSpeed(mon(N, {}, { item: CHOICE_SCARF }), {}, calm, []), 150);
  assert.equal(battleSpeed(mon(N, {}, { item: IRON_BALL }), {}, calm, []), 50);
  assert.equal(battleSpeed(mon(N, {}, { item: IRON_BALL, ability: "ABILITY_KLUTZ" }), {}, calm, []), 50);
  assert.equal(battleSpeed(mon(N, {}, { status: "par" }), {}, calm, []), 25);
  assert.equal(battleSpeed(mon(N, {}, { status: "par", ability: "ABILITY_QUICK_FEET" }), {}, calm, []), 150);
  assert.equal(battleSpeed(mon(N, {}, { ability: "ABILITY_SWIFT_SWIM" }), {}, { ...calm, weather: "rain" }, []), 200);
  assert.equal(battleSpeed(mon(N, {}, { ability: "ABILITY_UNBURDEN", unburden: true }), {}, calm, []), 200);
  assert.equal(battleSpeed(mon(N), { tailwind: true }, calm, []), 200);
});

test("entry hazards: Spikes (grounded only), Stealth Rock, Magic Guard", () => {
  const b = mon(N);
  assert.equal(entryHazardDamage(b, { spikes: 1 }, calm).damage, 25);
  assert.equal(entryHazardDamage(b, { spikes: 2 }, calm).damage, 33);
  assert.equal(entryHazardDamage(b, { spikes: 3 }, calm).damage, 50);
  assert.equal(entryHazardDamage(mon(["Flying"]), { spikes: 3 }, calm).damage, 0);
  assert.equal(entryHazardDamage(mon(["Flying"]), { spikes: 1 }, { ...calm, gravity: true }).damage, 25);
  assert.equal(entryHazardDamage(mon(N, {}, { ability: "ABILITY_LEVITATE" }), { spikes: 3 }, calm).damage, 0);
  assert.equal(entryHazardDamage(b, { stealthRock: true }, calm).damage, 25);
  assert.equal(entryHazardDamage(mon(["Fire", "Flying"]), { stealthRock: true }, calm).damage, 100);
  assert.equal(entryHazardDamage(mon(["Fighting", "Ground"]), { stealthRock: true }, calm).damage, 6);
  assert.equal(entryHazardDamage(mon(N, {}, { ability: "ABILITY_MAGIC_GUARD" }), { stealthRock: true, spikes: 3 }, calm).damage, 0);
});

test("end of turn: weather, Leftovers, Black Sludge, poison, Poison Heal, burn, Magic Guard", () => {
  const sand = { ...calm, weather: "sand" as const };
  const r = endOfTurn(mon(N, {}, { item: LEFTOVERS, status: "psn" }), sand, []);
  assert.deepEqual(r.parts, ["sandstorm damage", "Leftovers recovery", "poison damage"]);
  assert.deepEqual(r.steps(1), [12, -12, 25]);
  assert.deepEqual(endOfTurn(mon(ST), sand, []).parts, []);
  assert.deepEqual(endOfTurn(mon(N, {}, { ability: "ABILITY_MAGIC_GUARD", status: "brn" }), sand, []).parts, []);
  assert.deepEqual(endOfTurn(mon(N, {}, { item: BLACK_SLUDGE }), calm, []).steps(1), [25]);
  assert.deepEqual(endOfTurn(mon(["Poison"], {}, { item: BLACK_SLUDGE }), calm, []).steps(1), [-12]);
  assert.deepEqual(endOfTurn(mon(N, {}, { status: "tox", ability: "ABILITY_POISON_HEAL" }), calm, []).steps(3), [-25]);
  const tox = endOfTurn(mon(N, {}, { status: "tox" }), calm, []);
  assert.deepEqual(tox.steps(1), [12]);
  assert.deepEqual(tox.steps(3), [36]);
  assert.deepEqual(endOfTurn(mon(N, {}, { status: "brn", ability: "ABILITY_HEATPROOF" }), calm, []).steps(1), [12]);
  assert.deepEqual(endOfTurn(mon(N, {}, { ability: "ABILITY_ICE_BODY" }), { ...calm, weather: "hail" }, []).steps(1), [-12]);
  assert.deepEqual(endOfTurn(mon(N, {}, { ability: "ABILITY_DRY_SKIN" }), { ...calm, weather: "sun" }, []).steps(1), [25]);
  assert.deepEqual(endOfTurn(mon(N, {}, { rooted: true, item: BIG_ROOT }), calm, []).steps(1), [-15]); // 12 × 1.3 = 15.6
});

test("move box rules: the hack's recoil effects, Life Orb, drain with Big Root, side effects", () => {
  const a = mon(N, {}, { hp: 100 }), d = mon(N, {}, { hp: 30 });
  const r = (rolls: number[]) => ({ rolls, moveType: "Normal", effectiveness: 1, basePower: 0, attack: 0, defense: 0, isCrit: false, critChance: 0 });
  // Effect 48: half the HP dealt (capped by the target's 30 HP); 182: a quarter; Rock Head stops it.
  assert.deepEqual(rules.selfHpOf(HYPER_BEAM, r([20, 40]), a, d, false)[0].hp, [-10, -15]);
  assert.deepEqual(rules.selfHpOf(TAKE_DOWN, r([20, 40]), a, d, false)[0].hp, [-5, -7]);
  assert.equal(rules.selfHpOf(TAKE_DOWN, r([20, 40]), mon(N, {}, { ability: "ABILITY_ROCK_HEAD" }), d, false).length, 0);
  // Struggle: a quarter of the max HP, Rock Head or not.
  assert.deepEqual(rules.selfHpOf(STRUGGLE, r([20, 40]), mon(N, {}, { ability: "ABILITY_ROCK_HEAD" }), d, false)[0].hp, [-50, -50]);
  // Life Orb: a tenth of the max HP.
  assert.deepEqual(rules.selfHpOf(PHYS, r([20, 40]), mon(N, {}, { item: LIFE_ORB }), d, false)[0].hp, [-20, -20]);
  // Giga Drain: half the HP dealt; Big Root × 1.3.
  assert.deepEqual(rules.drainOf(GIGA_DRAIN, r([20, 40]), a, d), [10, 15]);
  assert.deepEqual(rules.drainOf(GIGA_DRAIN, r([20, 40]), mon(N, {}, { item: BIG_ROOT }), d), [13, 19]);
  assert.deepEqual(rules.drainOf(GIGA_DRAIN, r([20, 40]), a, mon(N, {}, { hp: 30, ability: "ABILITY_LIQUID_OOZE" })), [-10, -15]);
  // Side effects: 10% burn, Serene Grace 20%, Shield Dust blocks; the hack's Hurricane confuses.
  assert.equal(rules.moveEffects(EMBER, mon(N), mon(N))[0].chance, 10);
  assert.equal(rules.moveEffects(EMBER, mon(N, {}, { ability: "ABILITY_SERENE_GRACE" }), mon(N))[0].chance, 20);
  assert.equal(rules.moveEffects(EMBER, mon(N), mon(N, {}, { ability: "ABILITY_SHIELD_DUST" })).length, 0);
  assert.equal(rules.moveEffects(HURRICANE, mon(N), mon(N))[0].kind, "cnf");
  assert.equal(rules.moveEffects(FIRE_FANG, mon(N), mon(N)).length, 2);
  assert.equal(rules.movePriority(mon(N), PHYS, "none").priority, 0);
});

// ---------- Real data (src/data/platinumkaizo.ts) ----------

/** A trainer's Pokémon from the data, as the page builds it: stats from its IVs, EVs and nature. */
function trainerMon(trainer: string, slot: number): Battler {
  const m = trainers[trainer].party[slot];
  const stats = calcStats(m.species, m.level, m.ivs as Stats, m.evs as Stats, m.nature as string);
  return { species: m.species, level: m.level, stats, hp: stats.hp, ability: m.ability ?? "ABILITY_NONE", item: m.item ?? null,
    status: "none", types: species[m.species].types };
}
const ZERO: Stats = { hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0 };
/** A player's Pokémon: 31 IVs, no EVs, Hardy. */
function playerMon(sp: string, level: number): Battler {
  const stats = calcStats(sp, level, { hp: 31, atk: 31, def: 31, spa: 31, spd: 31, spe: 31 }, ZERO, "Hardy");
  return { species: sp, level, stats, hp: stats.hp, ability: "ABILITY_NONE", item: null, status: "none", types: species[sp].types };
}

test("real data: Roark's Bonsly (stats, Rollout is a plain hit in PK, Selfdestruct, Focus Sash)", () => {
  const bonsly = trainerMon("TRAINER_LEADER_ROARK", 0);
  assert.equal(bonsly.species, "SPECIES_BONSLY");
  // Level 15, 30 IVs, Impish (+Def −SpA): HP 130×15/100 + 25 = 44; Def (33+5) × 1.1 = 41; SpA 12 × 0.9 = 10.
  assert.deepEqual(bonsly.stats, { hp: 44, atk: 33, def: 41, spa: 10, spd: 23, spe: 12 });
  const piplup = playerMon("SPECIES_PIPLUP", 15); // Def (106+31)×15/100 + 5 = 25
  assert.equal(piplup.stats.def, 25);
  // Rollout (205): the hack gives it effect 0, so 40 power every turn. 33×40×8/25 = 422, /50 = 8, +2 = 10; rolls 8..10,
  // STAB 12..15. The page's "5th hit" context changes nothing.
  assert.equal(effectOf(moves.MOVE_ROLLOUT), 0);
  const r = dmg(battle(bonsly, piplup), "MOVE_ROLLOUT");
  assert.equal(r.rolls[0], 12);
  assert.equal(r.rolls[15], 15);
  assert.deepEqual(dmg(battle(bonsly, piplup), "MOVE_ROLLOUT", { rolloutHit: 5 }).rolls, r.rolls);
  // Selfdestruct (effect 7) halves Defense: 25 → 12. 33×200×8/12 = 4400, /50 = 88, +2 = 90; no STAB.
  const sd = dmg(battle(bonsly, piplup), "MOVE_SELFDESTRUCT");
  assert.equal(sd.rolls[15], 90);
  assert.equal(sd.rolls[0], 76);
  // Its Focus Sash, at full HP.
  assert.equal(dmg(battle(piplup, bonsly), "MOVE_BUBBLE").hangsOn, "Focus Sash");
});

test("real data: moves in vanilla slots keep their new effect, not the slot's (Ice Ball, Triple Axel, Solar-Beam)", () => {
  const a = playerMon("SPECIES_PIPLUP", 30), d = playerMon("SPECIES_TURTWIG", 30);
  // Ice Ball has effect 260 in the hack: no ramp.
  assert.deepEqual(dmg(battle(a, d), "MOVE_ICE_BALL", { rolloutHit: 5 }).rolls, dmg(battle(a, d), "MOVE_ICE_BALL").rolls);
  // Triple Axel: move 149 (Psywave's slot) with the hack's effect 88, three hits from the ROM's power (20).
  const t = dmg(battle(a, d), "MOVE_TRIPLE_AXEL");
  assert.equal(moves.MOVE_TRIPLE_AXEL.id, 149);
  assert.equal(t.tripleKick?.count, 3);
  assert.equal(t.tripleKick?.powers[0], 20);
  // The AI's estimate goes by move id: 149 is Psywave's, 222 (Bulldoze) Magnitude's, both random.
  assert.equal(calculateDamage(battle(a, d), "MOVE_TRIPLE_AXEL", { formulaOnly: true }).rolls.length, 0);
  assert.equal(calculateDamage(battle(a, d), "MOVE_BULLDOZE", { formulaOnly: true }).rolls.length, 0);
  assert.equal(calculateDamage(battle(a, d), "MOVE_BULLDOZE", { formulaOnly: true, fixedBasePower: 70 }).rolls.length, 16);
  // Rain halves SolarBeam (move 76) by id; the hack's no-charge Solar-Beam is move 130, which it doesn't touch.
  const rain = { weather: "rain" as const };
  assert.ok(max(battle(a, d, rain), "MOVE_SOLAR_BEAM") < max(battle(a, d), "MOVE_SOLAR_BEAM"));
  assert.equal(max(battle(a, d, rain), "MOVE_SOLAR_BEAM_NO_CHARGE"), max(battle(a, d), "MOVE_SOLAR_BEAM_NO_CHARGE"));
});
