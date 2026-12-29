// Spot checks for Unbound's move side effects. Chances are one point above the listed ones: CFRU rolls
// Random() % 100 <= chance (see moveEffects.ts).

import "./install.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { moveEffects } from "./moveEffects.ts";
import type { Battler } from "../../engine/battle.ts";

const mon = (ability: string, extra: Partial<Battler> = {}) => ({ ability, ...extra } as unknown as Battler);
const fx = (move: string, atk = "ABILITY_NONE", def = "ABILITY_NONE", extra: Partial<Battler> = {}) =>
  moveEffects(move, mon(atk, extra), mon(def)).map((f) => `${f.label}${f.self ? "(self)" : ""}${f.chance === null ? "" : ` ${f.chance}`}`);

test("unbound move side effects: status, flinch, stat changes and their chances", () => {
  assert.deepEqual(fx("MOVE_FLAMETHROWER"), ["BRN 11"]);
  assert.deepEqual(fx("MOVE_FIREFANG"), ["flinch 11", "BRN 11"]);
  assert.deepEqual(fx("MOVE_HURRICANE"), ["CNF 31"]);
  assert.deepEqual(fx("MOVE_THUNDER"), ["PAR 31"]);
  assert.deepEqual(fx("MOVE_CLOSECOMBAT"), ["Def▼ SpD▼(self)"]);
  assert.deepEqual(fx("MOVE_SUPERPOWER"), ["Atk▼ Def▼(self)"]);
  assert.deepEqual(fx("MOVE_HAMMERARM"), ["Spe▼(self)"]);
  assert.deepEqual(fx("MOVE_OVERHEAT"), ["SpA▼▼(self)"]);
  assert.deepEqual(fx("MOVE_NUZZLE"), ["PAR"]);
  assert.deepEqual(fx("MOVE_POWERUPPUNCH"), ["Atk▲(self)"]);
  assert.deepEqual(fx("MOVE_POISONFANG"), ["TOX 51"]);
  assert.deepEqual(fx("MOVE_TRIATTACK"), ["BRN/PAR/FRZ 21"]);
  assert.deepEqual(fx("MOVE_DIRECLAW"), ["SLP/PSN/PAR 51"]);
  assert.deepEqual(fx("MOVE_BOUNCE"), ["PAR 31"]);
  assert.deepEqual(fx("MOVE_ICEBURN"), ["BRN 31"]);
  // Quirk: Sky Attack's flinch is lost; Steamroller's 0% flinch rolls at 1%.
  assert.deepEqual(fx("MOVE_SKYATTACK"), []);
  assert.deepEqual(fx("MOVE_STEAMROLLER"), ["flinch 1"]);
  assert.deepEqual(fx("MOVE_FAKEOUT"), ["flinch"]);
  assert.deepEqual(fx("MOVE_FIRSTIMPRESSION"), []);
  assert.deepEqual(fx("MOVE_RAPIDSPIN"), ["Spe▲(self)"]);
  assert.deepEqual(fx("MOVE_SPRINGTIDESTORM", "ABILITY_NONE", "ABILITY_NONE", { species: "SPECIES_ENAMORUS_THERIAN" }), ["SpD▼ 31"]);
  assert.deepEqual(fx("MOVE_SPRINGTIDESTORM", "ABILITY_NONE", "ABILITY_NONE", { species: "SPECIES_ENAMORUS" }), ["all▲(self) 31"]);
  assert.deepEqual(fx("MOVE_EARTHQUAKE"), []);
  assert.deepEqual(fx("MOVE_SWORDSDANCE"), []);
});

test("unbound move side effects: Serene Grace, Sheer Force, Shield Dust", () => {
  assert.deepEqual(fx("MOVE_IRONHEAD", "ABILITY_SERENEGRACE"), ["flinch 61"]);
  assert.deepEqual(fx("MOVE_POISONFANG", "ABILITY_SERENEGRACE"), ["TOX"]);
  assert.deepEqual(fx("MOVE_FLAMETHROWER", "ABILITY_SHEERFORCE"), []);
  // Unbound: Sheer Force also cancels the user's own stat changes on a boosted move...
  assert.deepEqual(fx("MOVE_FLAMECHARGE", "ABILITY_SHEERFORCE"), []);
  assert.deepEqual(fx("MOVE_POWERUPPUNCH", "ABILITY_SHEERFORCE"), []);
  // ...but not on a move it doesn't boost, nor Rapid Spin's Speed boost.
  assert.deepEqual(fx("MOVE_CLOSECOMBAT", "ABILITY_SHEERFORCE"), ["Def▼ SpD▼(self)"]);
  assert.deepEqual(fx("MOVE_IRONHEAD", "ABILITY_NONE", "ABILITY_SHIELDDUST"), []);
  assert.deepEqual(fx("MOVE_CRUNCH", "ABILITY_NONE", "ABILITY_SHIELDDUST"), []);
  // Quirk: Shield Dust only knows one-stage drops.
  assert.deepEqual(fx("MOVE_ACIDSPRAY", "ABILITY_NONE", "ABILITY_SHIELDDUST"), ["SpD▼▼"]);
  // Quirk: it also stops its holder's own one-stage drop.
  assert.deepEqual(fx("MOVE_HAMMERARM", "ABILITY_SHIELDDUST"), []);
  assert.deepEqual(fx("MOVE_IRONHEAD", "ABILITY_MOLDBREAKER", "ABILITY_SHIELDDUST"), ["flinch 31"]);
});
