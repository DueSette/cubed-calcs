// Spot checks of the generated Radical Red data against the sources (rr-calc's ROM tables and boss docs).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  species, moves, abilities, items, learnsets, trainers, typeChartFor, meta, areas, trainerSpot,
  trainerMonLevel, trainerMonAt, abilityName,
} from "./radicalred.ts";

test("species: CFRU keys, RR ids and stats", () => {
  const c = species.SPECIES_CHARIZARD;
  assert.equal(c.id, 6);
  assert.deepEqual(c.baseStats, { hp: 78, atk: 84, def: 78, spa: 109, spd: 85, spe: 100 });
  assert.deepEqual(c.abilities, ["ABILITY_BLAZE", null, "ABILITY_SOLARPOWER"]);
  assert.equal(c.dexNum, 6);
  assert.deepEqual(c.megas, { ITEM_CHARIZARDITE_X: "SPECIES_CHARIZARD_MEGA_X", ITEM_CHARIZARDITE_Y: "SPECIES_CHARIZARD_MEGA_Y" });
  // RR's own changes: Gallade gets Sharpness, Sevii forms, Gen 9 species.
  assert.equal(species.SPECIES_GALLADE.abilities[1], "ABILITY_SHARPNESS");
  assert.deepEqual(species.SPECIES_BLITZLE_SEVII.types, ["Ice", "Electric"]);
  assert.equal(species.SPECIES_BLITZLE_SEVII.baseSpecies, "SPECIES_BLITZLE");
  assert.equal(species.SPECIES_KINGAMBIT.baseStats.atk, 135);
  assert.ok(species.SPECIES_BISHARP.evos?.length);
  for (const [k, s] of Object.entries(species)) {
    for (const a of s.abilities) if (a) assert.ok(abilities[a], `${k}: ${a}`);
    for (const [, , to] of s.evos ?? []) assert.ok(species[to], `${k} evolves into ${to}`);
  }
});

test("moves from the ROM table, abilities, items, learnsets", () => {
  const f = moves.MOVE_FLAMETHROWER;
  assert.equal(f.power, 90);
  assert.equal(f.effect, "EFFECT_BURN_HIT");
  assert.equal(f.secondaryEffectChance, 10);
  assert.equal(moves.MOVE_CUT.type, "Steel"); // RR's Cut
  assert.ok(moves.MOVE_CUT.flags.includes("FLAG_SLICING"));
  assert.equal(moves.MOVE_DRILLPECK.effect, "EFFECT_HIGH_CRITICAL");
  assert.equal(abilityName("ABILITY_INSOMNIA", "SPECIES_MANKEY"), "Vital Spirit");
  assert.equal(abilityName("ABILITY_INSOMNIA", "SPECIES_HOOTHOOT"), "Insomnia");
  assert.equal(items.ITEM_LEFTOVERS.holdEffect, "HOLD_EFFECT_LEFTOVERS");
  assert.equal(meta.types[items.ITEM_CHARCOAL.holdEffectParam!], "Fire");
  assert.equal(items.ITEM_MACHAMPITE.holdEffect, "HOLD_EFFECT_MEGA_STONE");
  assert.ok(learnsets.SPECIES_CHARMANDER.some(([lv, m]) => lv === 1 && m === "MOVE_SCRATCH"));
  for (const [k, l] of Object.entries(learnsets)) for (const [, m] of l) assert.ok(moves[m], `${k}: ${m}`);
});

test("type chart and meta", () => {
  assert.equal(typeChartFor().Fire.Grass, 2);
  assert.equal(typeChartFor().Dragon.Fairy, 0);
  assert.equal(typeChartFor(true).Normal.Ghost, 2);
  assert.equal(meta.natures.length, 25);
  assert.equal(meta.gameVersion, "4.1");
  assert.match(meta.commit, /^[0-9a-f]{40}$/);
});

test("trainers: per mode, variants, levels", () => {
  const n = trainers.BROCK_PEWTER_CITY_NORMAL, h = trainers.BROCK_PEWTER_CITY_HARDCORE;
  assert.equal(n.difficulty, "normal");
  assert.equal(h.difficulty, "hardcore");
  assert.equal(n.class, "Leader");
  assert.equal(n.levelCap, 15);
  assert.notDeepEqual(n.party.map((m) => m.species), h.party.map((m) => m.species));
  assert.ok(h.party.every((m) => Object.values(m.evs).every((v) => v === 0))); // Hardcore: no EVs
  // The rival, once per starter in each mode.
  for (const d of ["NORMAL", "HARDCORE"]) for (const s of ["SQUIRTLE", "CHARMANDER", "BULBASAUR"])
    assert.ok(trainers[`RIVAL_ROUTE_22_HAS_${s}_${d}`], `${s} ${d}`);
  // Relative levels: highest in the party − N.
  const lokix = trainers.BUGSY_ROUTE_25_PRE_LT_SURGE_NORMAL.party[0];
  assert.equal(lokix.level, undefined);
  assert.equal(trainerMonLevel(lokix, 27), 25);
  assert.equal(trainerMonAt(lokix, 100).level, 98);
  assert.equal(trainerMonLevel(n.party[0], 50), n.party[0].level);
  // Route trainers: one entry for both modes.
  const route = Object.values(trainers).filter((t) => t.difficulty === "all");
  assert.ok(route.length > 100);
});

test("every trainer's data resolves", () => {
  for (const [k, t] of Object.entries(trainers)) {
    assert.ok(["normal", "hardcore", "all"].includes(t.difficulty!), k);
    assert.ok(t.party.length > 0 && t.party.length <= 6, k);
    assert.ok(t.aiFlags.length > 0, k);
    for (const m of t.party) {
      assert.ok(species[m.species], `${k}: ${m.species}`);
      assert.ok(abilities[m.ability], `${k}: ${m.ability}`);
      assert.ok(!m.item || items[m.item], `${k}: ${m.item}`);
      assert.ok(m.moves.length > 0 && m.moves.every((mv) => moves[mv]), `${k}: ${m.moves}`);
      assert.ok(meta.natures.includes(m.nature), `${k}: ${m.nature}`);
    }
    assert.ok(trainerSpot[k], `${k} is in no area`);
  }
  for (const a of areas) for (const s of a.spots) for (const id of s) assert.ok(trainers[id], id);
});
