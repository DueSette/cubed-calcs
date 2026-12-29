// Spot checks of the generated Renegade Platinum data against its sources (the hack's decomp and Drayano's docs).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  species, moves, abilities, items, learnsets, tmhmLearnsets, trainers, typeChart, typeChartFor, meta, areas, trainerSpot,
  trainerMonLevel, trainerMonAt, defaultMoves, abilityName,
} from "./renegadeplatinum.ts";

test("species: the hack's types, stats and abilities; forms after the vanilla list", () => {
  assert.equal(Object.keys(species).length, 505);
  assert.deepEqual(species.SPECIES_CLEFAIRY.types, ["Fairy"]);
  assert.deepEqual(species.SPECIES_GARDEVOIR.types, ["Psychic", "Fairy"]);
  assert.equal(species.SPECIES_MR_MIME.name, "Mr. Mime");
  assert.equal(species.SPECIES_SNORLAX.weight, 4600);
  const wash = species.SPECIES_ROTOM_WASH;
  assert.equal(wash.baseSpecies, "SPECIES_ROTOM");
  assert.equal(wash.form, "Wash");
  assert.ok(wash.id > 495);
  assert.deepEqual(wash.types, ["Electric", "Water"]); // the hack's (vanilla: Electric/Ghost)
  assert.ok(species.SPECIES_ROTOM.forms?.includes("SPECIES_ROTOM_WASH"));
  assert.equal(species.SPECIES_STARMIE.genderRatio, null);
});

test("moves: renamed slots keyed by their new name, the hack's numbers", () => {
  assert.equal(Object.keys(moves).length, 467);
  const dk = moves.MOVE_DRAINING_KISS;
  assert.equal(dk.id, 140);
  assert.equal(dk.vanilla, "MOVE_BARRAGE");
  assert.equal(dk.name, "Draining Kiss");
  assert.equal(dk.type, "Fairy");
  assert.equal(dk.category, "Special");
  assert.equal(moves.MOVE_BARRAGE, undefined);
  assert.equal(moves.MOVE_SCALD.vanilla, "MOVE_BRINE");
  assert.equal(moves.MOVE_MOONBLAST.vanilla, "MOVE_LUNAR_DANCE");
  assert.equal(Object.values(moves).filter((m) => m.vanilla).length, 11);
  assert.equal(moves.MOVE_CHARM.type, "Fairy");
  assert.equal(moves.MOVE_TACKLE.hits, 1);
  assert.equal(moves.MOVE_DOUBLE_KICK.hits, 2);
  for (const [k, m] of Object.entries(moves)) assert.ok(meta.types.includes(m.type), k);
});

test("abilities, items, learnsets", () => {
  assert.equal(Object.keys(abilities).length, 123);
  assert.equal(abilityName("ABILITY_SWIFT_SWIM"), "Swift Swim");
  assert.equal(Object.keys(items).length, 445);
  assert.equal(items.ITEM_ICE_STONE.name, "Ice Stone"); // vanilla's Contest Pass slot
  assert.equal(items.ITEM_LEFTOVERS.holdEffect, "HOLD_EFFECT_HP_RESTORE_GRADUAL");
  assert.ok(learnsets.SPECIES_TURTWIG.length > 0);
  assert.ok(tmhmLearnsets.SPECIES_TURTWIG.length > 0);
  assert.deepEqual(defaultMoves("SPECIES_TURTWIG", 1).length > 0, true);
});

test("type chart: Fairy in the ??? slot, Steel no longer resists Ghost and Dark", () => {
  assert.equal(meta.types[9], "Fairy");
  assert.equal(typeChart.Fairy.Dragon, 2);
  assert.equal(typeChart.Dragon.Fairy, 0);
  assert.equal(typeChart.Fairy.Steel, 0.5);
  assert.equal(typeChart.Ghost.Steel, 1);
  assert.equal(typeChart.Dark.Steel, 1);
  assert.equal(typeChart.Normal.Ghost, 0);
  assert.equal(typeChartFor(false), typeChart);
  assert.deepEqual(meta.foresightPairs, [["Normal", "Ghost"], ["Fighting", "Ghost"]]);
  assert.equal(meta.variant, "renegadeplatinum");
});

test("Leader Roark: the ROM's team, the game's natures, the docs' area", () => {
  const t = trainers.TRAINER_LEADER_ROARK;
  assert.equal(t.romId, 246);
  assert.equal(t.pkcalcName, "Leader Roark");
  assert.deepEqual(t.party.map((m) => [m.species, m.level]), [
    ["SPECIES_NOSEPASS", 15], ["SPECIES_BONSLY", 15], ["SPECIES_GEODUDE", 15],
    ["SPECIES_ONIX", 15], ["SPECIES_LARVITAR", 15], ["SPECIES_CRANIDOS", 16],
  ]);
  assert.deepEqual(t.party.map((m) => m.nature), ["Modest", "Impish", "Adamant", "Jolly", "Jolly", "Hasty"]);
  for (const m of t.party) assert.equal(m.abilityNum, 0);
  assert.equal(t.party[0].ability, "ABILITY_STURDY");
  assert.equal(trainerMonLevel(t.party[5], 100), 16);
  assert.deepEqual(trainerMonAt(t.party[0], 5).moves, t.party[0].moves);
  assert.equal(areas[trainerSpot.TRAINER_LEADER_ROARK.area].name, "Oreburgh Gym");
  assert.deepEqual(areas[trainerSpot.TRAINER_LEADER_ROARK.area].spots.at(-1), ["TRAINER_LEADER_ROARK"]);
});

test("AI flags: names and the game's bitmask", () => {
  for (const [k, t] of Object.entries(trainers)) {
    const v = t.aiFlags.reduce((acc, f) => acc | meta.aiFlagBits[f], 0) >>> 0;
    assert.equal(t.aiFlagsValue, v, k);
  }
  assert.equal(trainers.TRAINER_LEADER_ROARK.aiFlagsValue, 0b111);
});

test("rival teams: one per starter, ids end in the player's starter, one spot", () => {
  const re = /^TRAINER_(MAY|BRENDAN|BARRY|DAWN|LUCAS)_.+_(TURTWIG|CHIMCHAR|PIPLUP)$/;
  const withStarter = Object.entries(trainers).filter(([, t]) => t.playerStarter);
  assert.ok(withStarter.length >= 60);
  for (const [k, t] of withStarter) assert.equal(k.match(re)?.[2], t.playerStarter, k);
  // Barry takes the starter strong against yours; Dawn and Lucas the one weak to it.
  assert.equal(trainers.TRAINER_BARRY_ROUTE_203_PIPLUP.rivalStarter, "Turtwig");
  assert.ok(trainers.TRAINER_BARRY_ROUTE_203_PIPLUP.party.some((m) => m.species === "SPECIES_TURTWIG"));
  assert.equal(trainers.TRAINER_DAWN_ROUTE_202_PIPLUP.rivalStarter, "Chimchar");
  const s = trainerSpot.TRAINER_BARRY_ROUTE_203_TURTWIG;
  assert.equal(areas[s.area].name, "Route 203");
  assert.deepEqual([...areas[s.area].spots[s.spot]].sort(), [
    "TRAINER_BARRY_ROUTE_203_CHIMCHAR", "TRAINER_BARRY_ROUTE_203_PIPLUP", "TRAINER_BARRY_ROUTE_203_TURTWIG",
  ]);
});

test("battle types: doubles and tag battles with partners", () => {
  assert.equal(Object.values(trainers).filter((t) => t.battleType === "double").length, 19);
  assert.equal(Object.values(trainers).filter((t) => t.battleType === "tag").length, 12);
  const grunt = trainers.TRAINER_GALACTIC_GRUNT_JUBILIFE_CITY_1;
  assert.equal(grunt.withTrainer, "TRAINER_GALACTIC_GRUNT_JUBILIFE_CITY_2");
  assert.equal(grunt.allies?.length, 6); // Dawn or Lucas × your starter
  assert.ok(trainers.TRAINER_DAWN_JUBILIFE_CITY_TURTWIG.partner);
  assert.equal(trainerSpot.TRAINER_DAWN_JUBILIFE_CITY_TURTWIG, undefined);
  assert.deepEqual(trainers.TRAINER_GALACTIC_GRUNT_IRON_ISLAND_1.allies, ["TRAINER_RILEY"]);
});

test("every trainer's data resolves; areas list each trainer once", () => {
  assert.equal(Object.keys(trainers).length, 866);
  for (const [k, t] of Object.entries(trainers)) {
    assert.ok(t.party.length >= 1 && t.party.length <= 6, k);
    for (const m of t.party) {
      assert.ok(species[m.species], `${k}: ${m.species}`);
      for (const mv of m.moves) assert.ok(moves[mv], `${k}: ${mv}`);
      assert.ok(m.moves.length >= 1 && m.moves.length <= 4, `${k}: ${m.moves.length} moves`);
      if (m.item) assert.ok(items[m.item], `${k}: ${m.item}`);
      assert.ok(abilities[m.ability], `${k}: ${m.ability}`);
      assert.ok(meta.natures.includes(m.nature!), `${k}: ${m.nature}`);
      assert.ok(m.level! >= 1 && m.level! <= 100, k);
    }
    if (t.withTrainer) assert.equal(trainers[t.withTrainer].withTrainer, k);
    for (const a of t.allies ?? []) assert.ok(trainers[a]?.partner, `${k}: ally ${a}`);
  }
  const all = areas.flatMap((a) => a.spots.flat());
  for (const k of all) assert.ok(trainers[k], k);
  assert.equal(new Set(all).size, all.length);
  assert.equal(all.length, Object.values(trainers).filter((t) => !t.partner).length);
  const league = areas[trainerSpot.TRAINER_CHAMPION_CYNTHIA.area];
  assert.equal(league.name, "Pokémon League");
  assert.equal(areas[trainerSpot.TRAINER_ELITE_FOUR_AARON.area], league);
});

test("natures and abilities agree with the docs' full sets", () => {
  const check = JSON.parse(readFileSync(new URL("../../data-source/generated/renegadeplatinum/docs-check.json", import.meta.url), "utf8"));
  assert.ok(check.natureChecked >= 150);
  assert.ok(check.natureAgree / check.natureChecked >= 0.95, `${check.natureAgree}/${check.natureChecked}`);
  assert.ok(check.abilityAgree / check.abilityChecked >= 0.9, `${check.abilityAgree}/${check.abilityChecked}`);
  assert.equal(check.docsMatched, check.docsLines);
});
