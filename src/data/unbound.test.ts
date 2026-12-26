// Spot checks of the generated Unbound data against the sources (CFRU, DPE, the trainer doc).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  species, moves, abilities, items, learnsets, trainers, typeChartFor, meta, areas, trainerSpot,
  trainerMonLevel, trainerMonLevelFor, trainerMonAt, evolveByLevel, defaultMoves,
} from "./unbound.ts";

test("species: Charizard and its Megas (DPE Base_Stats / Evolution Table)", () => {
  const c = species.SPECIES_CHARIZARD;
  assert.deepEqual(c.baseStats, { hp: 78, atk: 84, def: 78, spa: 109, spd: 85, spe: 100 });
  assert.deepEqual(c.types, ["Fire", "Flying"]);
  assert.deepEqual(c.abilities, ["ABILITY_BLAZE", null, "ABILITY_SOLARPOWER"]);
  assert.equal(c.dexNum, 6);
  assert.equal(c.weight, 905);
  assert.deepEqual(c.megas, { ITEM_CHARIZARDITE_X: "SPECIES_CHARIZARD_MEGA_X", ITEM_CHARIZARDITE_Y: "SPECIES_CHARIZARD_MEGA_Y" });
  const x = species.SPECIES_CHARIZARD_MEGA_X;
  assert.equal(x.baseSpecies, "SPECIES_CHARIZARD");
  assert.equal(x.form, "Mega X");
  assert.deepEqual(x.types, ["Fire", "Dragon"]);
  assert.equal(x.baseStats.atk, 130);
  assert.equal(x.abilities[0], "ABILITY_TOUGHCLAWS");
  assert.ok(species.SPECIES_CHARMELEON.evos?.some(([m, lv, to]) => m === "EVO_LEVEL" && lv === 36 && to === "SPECIES_CHARIZARD"));
  assert.equal(species.SPECIES_ROTOM_WASH.baseSpecies, "SPECIES_ROTOM");
  assert.equal(species.SPECIES_FLOETTE.name, "Floette");
});

test("moves, abilities, items, learnsets", () => {
  const f = moves.MOVE_FLAMETHROWER;
  assert.equal(f.power, 90); // GEN_6_POWER_NERFS is on
  assert.equal(f.type, "Fire");
  assert.equal(f.category, "Special");
  assert.equal(f.effect, "EFFECT_BURN_HIT");
  assert.equal(f.secondaryEffectChance, 10);
  assert.equal(moves.MOVE_MOONBLAST.type, "Fairy");
  assert.equal(abilities.ABILITY_FLOWERVEIL.name, "Flower Veil");
  assert.equal(items.ITEM_LEFTOVERS.holdEffect, "HOLD_EFFECT_LEFTOVERS");
  assert.equal(items.ITEM_CHARCOAL.holdEffect, "HOLD_EFFECT_TYPE_BOOSTERS");
  assert.equal(meta.types[items.ITEM_CHARCOAL.holdEffectParam!], "Fire");
  assert.equal(items.ITEM_CHOICE_SPECS.holdEffectParam, 1);
  assert.equal(items.ITEM_SITRUS_BERRY.pocket, "POCKET_BERRIES");
  assert.deepEqual(items.ITEM_SITRUS_BERRY.naturalGift, { type: "Psychic", power: 80 });
  assert.ok(learnsets.SPECIES_CHARMANDER.some(([lv, m]) => lv === 1 && m === "MOVE_SCRATCH"));
});

test("type chart and meta", () => {
  assert.equal(typeChartFor().Fire.Grass, 2);
  assert.equal(typeChartFor().Normal.Ghost, 0);
  assert.equal(typeChartFor().Dragon.Fairy, 0);
  assert.equal(typeChartFor(true).Normal.Ghost, 2);
  assert.equal(typeChartFor(true).Fire.Grass, 0.5);
  assert.equal(meta.types[23], "Fairy");
  assert.equal(meta.natures.length, 25);
  assert.deepEqual(meta.natureStats.Bold, [-1, 1, 0, 0, 0]);
  assert.match(meta.commit, /^[0-9a-f]{40}$/);
});

test("Leader Mirskle on Insane matches the doc", () => {
  const t = trainers.MIRSKLE_INSANE;
  assert.equal(t.name, "Mirskle");
  assert.equal(t.difficulty, "insane");
  assert.equal(t.double, true);
  const floette = t.party[0];
  assert.equal(floette.species, "SPECIES_FLOETTE");
  assert.equal(floette.level, 19);
  assert.equal(floette.nature, "Bold");
  assert.equal(floette.ability, "ABILITY_FLOWERVEIL");
  assert.equal(floette.item, "ITEM_GRASSY_SEED");
  assert.deepEqual(floette.moves, ["MOVE_MOONBLAST", "MOVE_PETALBLIZZARD", "MOVE_WISH", "MOVE_GRASSYTERRAIN"]);
  assert.deepEqual(floette.evs, { hp: 252, atk: 0, def: 252, spe: 0, spa: 0, spd: 4 });
  // Boss scaling: the ace (Gloom, 21) is one above the player's best; at the cap (20) the doc's levels.
  assert.equal(trainerMonLevel(floette, 20), 19);
  assert.equal(trainerMonLevel(t.party[1], 20), 21);
  assert.equal(trainerMonLevel(floette, 25), 24);
  assert.equal(trainerMonLevel(floette, 10), 19); // never below the doc's level
  assert.equal(trainerMonLevel(floette, 100), 100);
  assert.ok(trainers.MIRSKLE_EXPERT && trainers.MIRSKLE_DIFFICULT);
  assert.ok(areas[trainerSpot.MIRSKLE_INSANE.area].name.startsWith("Gym Leaders"));
});

test("trainers: one team per difficulty, regular trainers for all", () => {
  const diffs = new Set(Object.values(trainers).map((t) => t.difficulty));
  assert.deepEqual([...diffs].sort(), ["all", "difficult", "expert", "insane"]);
  for (const [k, t] of Object.entries(trainers)) {
    for (const m of t.party) {
      assert.ok(species[m.species], `${k}: ${m.species}`);
      for (const mv of m.moves) assert.ok(moves[mv], `${k}: ${mv}`);
      if (m.item) assert.ok(items[m.item], `${k}: ${m.item}`);
      assert.ok(abilities[m.ability], `${k}: ${m.ability}`);
    }
  }
  for (const a of areas) for (const s of a.spots) for (const k of s) assert.ok(trainers[k], k);
});

test("regular trainers scale and evolve (generic rule)", () => {
  assert.equal(evolveByLevel("SPECIES_CHARMANDER", 20), "SPECIES_CHARMELEON");
  assert.equal(evolveByLevel("SPECIES_CHARMANDER", 40), "SPECIES_CHARIZARD");
  assert.deepEqual(defaultMoves("SPECIES_CHARMANDER", 1), ["MOVE_SCRATCH", "MOVE_GROWL"]);
  const t = Object.values(trainers).find((x) => x.difficulty === "all" && x.party.length === 1 && (x.party[0].level ?? 0) < 60)!;
  const mon = t.party[0];
  assert.equal(mon.scaling, "generic");
  assert.equal(trainerMonLevel(mon, 1), mon.level); // floor
  assert.equal(trainerMonLevelFor(mon, 80, "insane"), 78); // a lone Pokémon: average − 2 on Insane
  assert.equal(trainerMonLevelFor(mon, 80, "expert"), 77); // − 3 with one Pokémon on Expert
  const at = trainerMonAt(mon, 80);
  assert.equal(at.level, 78);
  assert.ok(at.moves.length > 0);
});
