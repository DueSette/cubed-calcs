// Tests for the Emerald Kaizo (vanilla Emerald, Gen 3) engine. Expected numbers are worked out by hand from pret's
// CalculateBaseDamage and the battle script commands (comments show the steps). Battlers get explicit stats and types,
// so the numbers don't depend on EK's base stats; moves come from EK's data (powers noted where used).

import { test } from "node:test";
import assert from "node:assert/strict";
import { battleSpeed, calcStats, calculateDamage, endOfTurn, entryHazardDamage, hiddenPower } from "./index.ts";
import { rules } from "../rules.ts";
import type { Battle, Battler, Field, MoveContext, Side } from "../../../engine/battle.ts";
import type { Stats } from "../../../data/types.ts";

// Level 50 throughout: the level factor is 2 * 50 / 5 + 2 = 22.
const calm: Field = { weather: "none", weatherSource: "move", terrain: "none" };

function mon(types: string[], stats: Partial<Stats> = {}, extra: Partial<Battler> & { badges?: number } = {}): Battler {
  const s: Stats = { hp: 200, atk: 100, def: 100, spa: 100, spd: 100, spe: 100, ...stats };
  return { species: "SPECIES_SNORLAX", level: 50, stats: s, hp: s.hp, ability: "ABILITY_NONE", item: null, status: "none", types, ...extra };
}
function battle(attacker: Battler, defender: Battler, field: Partial<Field> = {}, sides: { atk?: Side; def?: Side } = {},
  allies: { atk?: Battler; def?: Battler } = {}): Battle {
  return { attacker, defender, field: { ...calm, ...field }, attackerSide: sides.atk ?? {}, defenderSide: sides.def ?? {},
    attackerAlly: allies.atk, defenderAlly: allies.def };
}
const dmg = (b: Battle, move: string, ctx: MoveContext = {}) => calculateDamage(b, move, ctx);
const max = (b: Battle, move: string, ctx: MoveContext = {}) => { const r = dmg(b, move, ctx).rolls; return r[r.length - 1]; };
const N = ["Normal"];

test("stats: Gen 3 formula, natures", () => {
  // Swampert 100/110/90/85/90/60: HP (200+31)*50/100 + 60 = 175; Atk (220+31)*50/100 + 5 = 130 ...
  const iv: Stats = { hp: 31, atk: 31, def: 31, spa: 31, spd: 31, spe: 31 };
  const ev: Stats = { hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0 };
  assert.deepEqual(calcStats("SPECIES_SWAMPERT", 50, iv, ev, "Hardy"), { hp: 175, atk: 130, def: 110, spa: 105, spd: 110, spe: 80 });
  const a = calcStats("SPECIES_SWAMPERT", 50, iv, ev, "Adamant");
  assert.equal(a.atk, 143); // 130 * 110 / 100
  assert.equal(a.spa, 94); // 105 * 90 / 100
  assert.equal(calcStats("SPECIES_SHEDINJA", 50, iv, ev, "Hardy").hp, 1);
});

test("base formula, STAB, super effective, the roll last", () => {
  // Earthquake (100): 130 * 100 * 22 / 150 = 1906, / 50 = 38, + 2 = 40; STAB 60; Ground → Steel x2 = 120.
  const b = battle(mon(["Ground"], { atk: 130 }), mon(["Steel", "Psychic"], { def: 150 }));
  const r = dmg(b, "MOVE_EARTHQUAKE");
  assert.equal(r.effectiveness, 2);
  assert.equal(r.rolls.length, 16);
  assert.equal(r.rolls[0], 102); // 120 * 85 / 100
  assert.equal(r.rolls[15], 120);
  assert.equal(r.critChance, 1 / 16);
});

test("crit: x2 after the +2, ignores only the bad stages", () => {
  // Atk -1, Def +2. Crit: raw stats → (38 + 2) * 2 = 80 → STAB 120 → x2 = 240.
  const b = battle(mon(["Ground"], { atk: 130 }, { stages: { atk: -1 } }), mon(["Steel", "Psychic"], { def: 150 }, { stages: { def: 2 } }));
  assert.equal(max(b, "MOVE_EARTHQUAKE", { isCrit: true }), 240);
  // No crit: 130*10/15 = 86, 150*20/10 = 300: 86*100*22/300 = 630, /50 = 12, +2 = 14 → 21 → 42.
  assert.equal(max(b, "MOVE_EARTHQUAKE"), 42);
  // Good stages still count on a crit: Atk +1 → 195, Def -1 → 100: 195*100*22/100 = 4290, /50 = 85, +2 = 87, x2 = 174 → 261 → 522.
  const c = battle(mon(["Ground"], { atk: 130 }, { stages: { atk: 1 } }), mon(["Steel", "Psychic"], { def: 150 }, { stages: { def: -1 } }));
  assert.equal(max(c, "MOVE_EARTHQUAKE", { isCrit: true }), 522);
  // Battle Armor: no crits.
  const d = battle(mon(N), mon(N, {}, { ability: "ABILITY_BATTLE_ARMOR" }));
  assert.equal(dmg(d, "MOVE_TACKLE", { isCrit: true }).isCrit, false);
  assert.equal(dmg(d, "MOVE_TACKLE").critChance, 0);
});

test("crit stages: high-crit move, Scope Lens, Focus Energy", () => {
  const t = mon(N);
  assert.equal(dmg(battle(mon(N), t), "MOVE_SLASH").critChance, 1 / 8);
  assert.equal(dmg(battle(mon(N, {}, { item: "ITEM_SCOPE_LENS" }), t), "MOVE_SLASH").critChance, 1 / 4);
  assert.equal(dmg(battle(mon(N, {}, { focusEnergy: true }), t), "MOVE_SLASH").critChance, 1 / 3);
  assert.equal(dmg(battle(mon(N, {}, { focusEnergy: true, item: "ITEM_SCOPE_LENS" }), t), "MOVE_SLASH").critChance, 1 / 2);
});

test("type chart: entries apply in table order, rounding each time", () => {
  // Ember (40), Sp. Atk 45 vs Sp. Def 100: 45*40*22/100 = 396, /50 = 7, +2 = 9. Fire → Water (x0.5) comes before
  // Fire → Grass (x2) in gTypeEffectiveness: 9 → 4 → 8 (the other way round would give 9), whatever the slot order.
  assert.equal(max(battle(mon(N, { spa: 45 }), mon(["Water", "Grass"])), "MOVE_EMBER"), 8);
  assert.equal(max(battle(mon(N, { spa: 45 }), mon(["Grass", "Water"])), "MOVE_EMBER"), 8);
  assert.equal(dmg(battle(mon(N, { spa: 45 }), mon(["Water", "Grass"])), "MOVE_EMBER").rolls[0], 6); // 8 * 85 / 100
});

test("weather: special Fire / Water only, Solar Beam, Cloud Nine", () => {
  // Ember (40): 100*40*22/100 = 880, /50 = 17 → +2 = 19. Sun x1.5 → 25 → 27; rain /2 → 8 → 10.
  const atk = mon(N), def = mon(N);
  assert.equal(max(battle(atk, def), "MOVE_EMBER"), 19);
  assert.equal(max(battle(atk, def, { weather: "sun" }), "MOVE_EMBER"), 27);
  assert.equal(max(battle(atk, def, { weather: "rain", weatherSource: "ability" }), "MOVE_EMBER"), 10);
  assert.equal(max(battle(atk, mon(N, {}, { ability: "ABILITY_CLOUD_NINE" }), { weather: "sun" }), "MOVE_EMBER"), 19);
  // Solar Beam (120): 100*120*22/100 = 2640, /50 = 52 → 54; in rain halved: 26 → 28.
  assert.equal(max(battle(atk, def), "MOVE_SOLAR_BEAM"), 54);
  assert.equal(max(battle(atk, def, { weather: "rain" }), "MOVE_SOLAR_BEAM"), 28);
  // Weather Ball (50) in rain: Water, sDMG_MULTIPLIER 2: 100*50*22/100 = 1100, /50 = 22, rain 33, +2 = 35, x2 = 70.
  const wb = dmg(battle(atk, def, { weather: "rain" }), "MOVE_WEATHER_BALL");
  assert.equal(wb.moveType, "Water");
  assert.equal(wb.rolls[15], 70);
});

test("abilities: Thick Fat, Huge Power, Guts, Marvel Scale, Levitate, Wonder Guard, Flash Fire", () => {
  // Thick Fat halves Sp. Atk: 50*40*22/100 = 440, /50 = 8 → 10.
  assert.equal(max(battle(mon(N), mon(N, {}, { ability: "ABILITY_THICK_FAT" })), "MOVE_EMBER"), 10);
  // Tackle (35), no STAB (Steel attacker): 100*35*22/100 = 770, /50 = 15 → 17. Huge Power: 200 → 30 → 32.
  assert.equal(max(battle(mon(["Steel"]), mon(N)), "MOVE_TACKLE"), 17);
  assert.equal(max(battle(mon(["Steel"], {}, { ability: "ABILITY_HUGE_POWER" }), mon(N)), "MOVE_TACKLE"), 32);
  // Marvel Scale with a status: Def 150: 100*35*22/150 = 513, /50 = 10 → 12.
  assert.equal(max(battle(mon(["Steel"]), mon(N, {}, { ability: "ABILITY_MARVEL_SCALE", status: "par" })), "MOVE_TACKLE"), 12);
  assert.equal(dmg(battle(mon(N), mon(N, {}, { ability: "ABILITY_LEVITATE" })), "MOVE_EARTHQUAKE").rolls.length, 0);
  const shedinja = mon(["Bug", "Ghost"], {}, { ability: "ABILITY_WONDER_GUARD" });
  assert.equal(dmg(battle(mon(["Steel"]), shedinja), "MOVE_SLASH").rolls.length, 0);
  assert.ok(dmg(battle(mon(N), shedinja), "MOVE_FLAMETHROWER").rolls.length > 0);
  assert.equal(dmg(battle(mon(N), mon(N, {}, { ability: "ABILITY_FLASH_FIRE" })), "MOVE_EMBER").rolls.length, 0);
  // Flash Fire boost on the user: 17 * 1.5 = 25 → 27.
  assert.equal(max(battle(mon(N, {}, { flashFire: true }), mon(N)), "MOVE_EMBER"), 27);
});

test("items: Choice Band, type booster, Thick Club, Light Ball (Sp. Atk only)", () => {
  // Choice Band: 150 Atk: 150*35*22/100 = 1155, /50 = 23 → 25.
  assert.equal(max(battle(mon(["Steel"], {}, { item: "ITEM_CHOICE_BAND" }), mon(N)), "MOVE_TACKLE"), 25);
  // Charcoal (+10%): Sp. Atk 110: 110*40*22/100 = 968, /50 = 19 → 21.
  assert.equal(max(battle(mon(N, {}, { item: "ITEM_CHARCOAL" }), mon(N)), "MOVE_EMBER"), 21);
  // Thick Club on Marowak doubles Attack: 200 → 32.
  assert.equal(max(battle(mon(["Steel"], {}, { species: "SPECIES_MAROWAK", item: "ITEM_THICK_CLUB" }), mon(N)), "MOVE_TACKLE"), 32);
  // Light Ball: Pikachu's Tackle unchanged (17), its Ember doubled: 200*40*22/100 = 1760, /50 = 35 → 37.
  const pika = mon(["Steel"], {}, { species: "SPECIES_PIKACHU", item: "ITEM_LIGHT_BALL" });
  assert.equal(max(battle(pika, mon(N)), "MOVE_TACKLE"), 17);
  assert.equal(max(battle(pika, mon(N)), "MOVE_EMBER"), 37);
});

test("burn halves physical damage (not with Guts); Facade doubles on top", () => {
  // Tackle 15 → burned 7 → 9. Guts: Atk 150 → 23, no halving → 25.
  assert.equal(max(battle(mon(["Steel"], {}, { status: "brn" }), mon(N)), "MOVE_TACKLE"), 9);
  assert.equal(max(battle(mon(["Steel"], {}, { status: "brn", ability: "ABILITY_GUTS" }), mon(N)), "MOVE_TACKLE"), 25);
  // Facade (70): 100*70*22/100 = 1540, /50 = 30 → 32 healthy; burned: 15 → 17, x2 = 34.
  assert.equal(max(battle(mon(["Steel"]), mon(N)), "MOVE_FACADE"), 32);
  assert.equal(max(battle(mon(["Steel"], {}, { status: "brn" }), mon(N)), "MOVE_FACADE"), 34);
});

test("screens: half in singles, 2/3 with two targets in doubles, not on a crit", () => {
  const a = mon(["Steel"]), d = mon(N);
  // Tackle 15 → Reflect 7 → 9; doubles with a partner: 2 * (15 / 3) = 10 → 12; crit: (15 + 2) * 2 = 34.
  assert.equal(max(battle(a, d, {}, { def: { reflect: true } }), "MOVE_TACKLE"), 9);
  assert.equal(max(battle(a, d, { doubles: true }, { def: { reflect: true } }, { def: mon(N) }), "MOVE_TACKLE"), 12);
  assert.equal(max(battle(a, d, {}, { def: { reflect: true } }), "MOVE_TACKLE", { isCrit: true }), 34);
  // Light Screen on Ember: 17 → 8 → 10. Reflect doesn't touch special moves.
  assert.equal(max(battle(a, d, {}, { def: { lightScreen: true } }), "MOVE_EMBER"), 10);
  assert.equal(max(battle(a, d, {}, { def: { reflect: true } }), "MOVE_EMBER"), 19);
});

test("doubles: only MOVE_TARGET_BOTH moves are halved, and only with two targets", () => {
  const a = mon(N), d = mon(N);
  // Rock Slide (75, both foes): 100*75*22/100 = 1650, /50 = 33 → 16 → 18. Singles / partner down: 35.
  assert.equal(max(battle(a, d, { doubles: true }, {}, { def: mon(N) }), "MOVE_ROCK_SLIDE"), 18);
  assert.equal(max(battle(a, d), "MOVE_ROCK_SLIDE"), 35);
  assert.equal(max(battle(a, d, { doubles: true }, {}, { def: mon(N, {}, { hp: 0 }) }), "MOVE_ROCK_SLIDE"), 35);
  // Earthquake hits the partner too (MOVE_TARGET_FOES_AND_ALLY): no cut. 2200 / 50 = 44 → 46.
  assert.equal(max(battle(mon(["Steel"]), d, { doubles: true }, {}, { def: mon(N) }), "MOVE_EARTHQUAKE"), 46);
  // Reflect and the spread cut stack: 33 → 2 * 11 = 22 → 11 → 13.
  assert.equal(max(battle(a, d, { doubles: true }, { def: { reflect: true } }, { def: mon(N) }), "MOVE_ROCK_SLIDE"), 13);
});

test("Self-Destruct halves the target's Defense", () => {
  // Self-Destruct (200), no STAB: 100*200*22/50 = 8800, /50 = 176 → 178.
  assert.equal(max(battle(mon(["Steel"]), mon(["Water"])), "MOVE_SELF_DESTRUCT"), 178);
  assert.equal(dmg(battle(mon(["Steel"]), mon(["Ghost"])), "MOVE_SELF_DESTRUCT").rolls.length, 0);
});

test("Hidden Power: type and power from IVs, physical or special by the type", () => {
  assert.deepEqual(hiddenPower({ hp: 31, atk: 31, def: 31, spa: 31, spd: 31, spe: 31 }), { type: "Dark", power: 70 });
  assert.deepEqual(hiddenPower({ hp: 30, atk: 30, def: 31, spe: 30, spa: 30, spd: 31 }), { type: "Fire", power: 70 });
  assert.deepEqual(hiddenPower({ hp: 30, atk: 30, def: 30, spe: 30, spa: 30, spd: 30 }), { type: "Fighting", power: 70 });
  // HP Dark (special): 100*70*22/100 = 1540, /50 = 30 → 32.
  const r = dmg(battle(mon(N), mon(N)), "MOVE_HIDDEN_POWER");
  assert.equal(r.moveType, "Dark");
  assert.equal(r.rolls[15], 32);
  // HP Fighting is physical: Attack 100 (Sp. Atk 10 unused): 30 → 32, x2 vs Normal = 64.
  const even = { hp: 30, atk: 30, def: 30, spa: 30, spd: 30, spe: 30 };
  assert.equal(max(battle(mon(N, { spa: 10 }, { ivs: even }), mon(N)), "MOVE_HIDDEN_POWER"), 64);
});

test("multi-hit odds, Double Kick, Flail, Low Kick", () => {
  const b = battle(mon(N), mon(N));
  assert.deepEqual(dmg(b, "MOVE_PIN_MISSILE").hits, [
    { count: 2, chance: 3 / 8 }, { count: 3, chance: 3 / 8 }, { count: 4, chance: 1 / 8 }, { count: 5, chance: 1 / 8 },
  ]);
  assert.deepEqual(dmg(b, "MOVE_DOUBLE_KICK").hits, [{ count: 2, chance: 1 }]);
  // Flail at 1/200 HP: 1*48/200 = 0 → 1 → 200 power.
  assert.equal(dmg(battle(mon(N, {}, { hp: 1 }), mon(N)), "MOVE_FLAIL").basePower, 200);
  assert.equal(dmg(battle(mon(N), mon(N)), "MOVE_FLAIL").basePower, 20);
  // Low Kick on a Snorlax (460 kg): 120.
  assert.equal(dmg(b, "MOVE_LOW_KICK").basePower, 120);
});

test("Charge, Helping Hand, Struggle, Foresight", () => {
  // Thunderbolt (95): 100*95*22/100 = 2090, /50 = 41 → 43; Charge x2 = 86; Helping Hand x1.5 = 129.
  assert.equal(max(battle(mon(N, {}, { charged: true }), mon(N)), "MOVE_THUNDERBOLT", { helpingHand: true }), 129);
  // Struggle (50) skips typecalc: no STAB, hits Ghosts. 1100 / 50 = 22 → 24.
  const s = dmg(battle(mon(N), mon(["Ghost"])), "MOVE_STRUGGLE");
  assert.equal(s.rolls[15], 24);
  // Tackle can't touch a Ghost, unless Foresight.
  assert.equal(dmg(battle(mon(N), mon(["Ghost"])), "MOVE_TACKLE").rolls.length, 0);
  assert.equal(max(battle(mon(["Steel"]), mon(["Ghost"], {}, { foresight: true })), "MOVE_TACKLE"), 17);
});

test("fixed damage still checks immunities; Beat Up", () => {
  assert.deepEqual(dmg(battle(mon(N), mon(N)), "MOVE_SEISMIC_TOSS").rolls, [50]);
  assert.equal(dmg(battle(mon(N), mon(["Ghost"])), "MOVE_SEISMIC_TOSS").rolls.length, 0);
  // Beat Up (10) vs Metagross (base Def 130): Snorlax (base Atk 110): 110*10*22/130 = 186, /50 = 3, +2 = 5;
  // Pikachu (55): 12100/130 = 93, /50 = 1, +2 = 3. Total 8; lowest rolls 4 + 2 = 6.
  const r = dmg(battle(mon(N), mon(N, {}, { species: "SPECIES_METAGROSS" })), "MOVE_BEAT_UP", { beatUpParty: ["SPECIES_SNORLAX", "SPECIES_PIKACHU"] });
  assert.equal(r.rolls[15], 8);
  assert.equal(r.rolls[0], 6);
});

test("badges (player's side): Stone Badge Attack, Dynamo Badge Speed", () => {
  // Atk 110: 110*35*22/100 = 847, /50 = 16 → 18.
  assert.equal(max(battle(mon(["Steel"], {}, { badges: 1 }), mon(N)), "MOVE_TACKLE"), 18);
  assert.equal(battleSpeed(mon(N, {}, { badges: 3 }), {}, calm, []), 110);
});

test("speed: stages, Swift Swim, paralysis, Macho Brace", () => {
  assert.equal(battleSpeed(mon(N, {}, { stages: { spe: 1 } }), {}, calm, []), 150);
  assert.equal(battleSpeed(mon(N, {}, { ability: "ABILITY_SWIFT_SWIM" }), {}, { ...calm, weather: "rain" }, []), 200);
  assert.equal(battleSpeed(mon(N, {}, { status: "par" }), {}, calm, []), 25);
  assert.equal(battleSpeed(mon(N, {}, { item: "ITEM_MACHO_BRACE" }), {}, calm, []), 50);
});

test("Spikes", () => {
  const b = mon(N);
  assert.equal(entryHazardDamage(b, { spikes: 1 }, calm).damage, 25); // 200 / 8
  assert.equal(entryHazardDamage(b, { spikes: 2 }, calm).damage, 33); // 200 / 6
  assert.equal(entryHazardDamage(b, { spikes: 3 }, calm).damage, 50); // 200 / 4
  assert.equal(entryHazardDamage(mon(["Flying"]), { spikes: 3 }, calm).damage, 0);
  assert.equal(entryHazardDamage(mon(N, {}, { ability: "ABILITY_LEVITATE" }), { spikes: 3 }, calm).damage, 0);
  assert.equal(entryHazardDamage(b, { stealthRock: true }, calm).damage, 0); // no Stealth Rock in Gen 3
});

test("end of turn: sandstorm, Leftovers, poison, bad poison, burn (1/8)", () => {
  const sand = { ...calm, weather: "sand" as const };
  const r = endOfTurn(mon(N, {}, { item: "ITEM_LEFTOVERS", status: "psn" }), sand, []);
  assert.deepEqual(r.parts, ["sandstorm damage", "Leftovers recovery", "poison damage"]);
  assert.deepEqual(r.steps(1), [12, -12, 25]);
  assert.deepEqual(endOfTurn(mon(["Steel"]), sand, []).parts, []);
  assert.deepEqual(endOfTurn(mon(N, {}, { underground: true }), sand, []).parts, []);
  assert.deepEqual(endOfTurn(mon(N, {}, { status: "brn" }), calm, []).steps(1), [25]);
  const tox = endOfTurn(mon(N, {}, { status: "tox" }), calm, []);
  assert.deepEqual(tox.steps(1), [12]);
  assert.deepEqual(tox.steps(3), [36]);
  assert.deepEqual(endOfTurn(mon(["Ice"]), { ...calm, weather: "hail" }, []).parts, []);
});

test("move box rules: drain, recoil, Shell Bell, side effects", () => {
  const a = mon(N, {}, { hp: 100 }), d = mon(N, {}, { hp: 30 });
  const r = (rolls: number[]) => ({ rolls, moveType: "Normal", effectiveness: 1, basePower: 0, attack: 0, defense: 0, isCrit: false, critChance: 0 });
  // Mega Drain: half the HP dealt (capped by the target's 30 HP).
  assert.deepEqual(rules.drainOf("MOVE_MEGA_DRAIN", r([20, 40]), a, d), [10, 15]);
  assert.deepEqual(rules.drainOf("MOVE_MEGA_DRAIN", r([20, 40]), a, mon(N, {}, { hp: 30, ability: "ABILITY_LIQUID_OOZE" })), [-10, -15]);
  // Take Down 1/4, Double-Edge 1/3 of the HP dealt; Rock Head stops it, but not Struggle's.
  assert.deepEqual(rules.selfHpOf("MOVE_TAKE_DOWN", r([20, 40]), a, d, false)[0].hp, [-5, -7]);
  assert.deepEqual(rules.selfHpOf("MOVE_DOUBLE_EDGE", r([20, 40]), a, d, false)[0].hp, [-6, -10]);
  assert.equal(rules.selfHpOf("MOVE_TAKE_DOWN", r([20, 40]), mon(N, {}, { ability: "ABILITY_ROCK_HEAD" }), d, false).length, 0);
  assert.equal(rules.selfHpOf("MOVE_STRUGGLE", r([20, 40]), mon(N, {}, { ability: "ABILITY_ROCK_HEAD" }), d, false).length, 1);
  // Shell Bell: 1/8 of the HP dealt.
  assert.deepEqual(rules.selfHpOf("MOVE_TACKLE", r([16, 40]), mon(N, {}, { hp: 100, item: "ITEM_SHELL_BELL" }), d, false)[0].hp, [2, 3]);
  // Ember: 10% burn; Serene Grace 20%; Shield Dust blocks it, but not Crunch's Sp. Def drop.
  assert.equal(rules.moveEffects("MOVE_EMBER", mon(N), mon(N))[0].chance, 10);
  assert.equal(rules.moveEffects("MOVE_EMBER", mon(N, {}, { ability: "ABILITY_SERENE_GRACE" }), mon(N))[0].chance, 20);
  assert.equal(rules.moveEffects("MOVE_EMBER", mon(N), mon(N, {}, { ability: "ABILITY_SHIELD_DUST" })).length, 0);
  assert.equal(rules.moveEffects("MOVE_CRUNCH", mon(N), mon(N, {}, { ability: "ABILITY_SHIELD_DUST" })).length, 1);
  // EK gives Superpower Double-Edge's effect: a third of the HP dealt as recoil, no stat drops.
  assert.deepEqual(rules.selfHpOf("MOVE_SUPERPOWER", r([20, 40]), a, d, false)[0].hp, [-6, -10]);
  assert.equal(rules.moveEffects("MOVE_SUPERPOWER", mon(N), mon(N)).length, 0);
  assert.equal(rules.movePriority(mon(N), "MOVE_QUICK_ATTACK", "none").priority, 1);
});
