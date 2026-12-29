// Spot checks of the generated Emerald Kaizo data against the source (CreamElDudJafar/Pokemon-Emerald-Kaizo).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  species, moves, abilities, items, learnsets, tmhmLearnsets, trainers, typeChartFor, meta, areas, trainerSpot,
  trainerMonLevel, trainerMonLevelFor, trainerMonAt, evolveByLevel, defaultMoves, abilityName,
} from "./emeraldkaizo.ts";

test("species: pret constants, Gen 3 slots", () => {
  const n = species.SPECIES_NOSEPASS;
  assert.deepEqual(n.types, ["Rock"]);
  assert.deepEqual(n.abilities, ["ABILITY_BATTLE_ARMOR", "ABILITY_STURDY"]); // EK's change (vanilla: Sturdy, Magnet Pull)
  assert.equal(species.SPECIES_MR_MIME.name, "Mr. Mime");
  assert.equal(species.SPECIES_MR_MIME.dexNum, 122);
  assert.equal(species.SPECIES_TREECKO.id, 277);
  assert.equal(species.SPECIES_TREECKO.dexNum, 252);
  assert.equal(species.SPECIES_FARFETCHD.name, "Farfetch'd");
  assert.deepEqual(species.SPECIES_SHEDINJA.abilities, ["ABILITY_WONDER_GUARD", null]);
  assert.equal(species.SPECIES_BULBASAUR.genderRatio, 12.5);
  assert.equal(species.SPECIES_STARMIE.genderRatio, null);
  assert.ok(species.SPECIES_CHARMELEON.evos?.some(([m, lv, to]) => m === "EVO_LEVEL" && lv === 36 && to === "SPECIES_CHARIZARD"));
  assert.ok(species.SPECIES_SNORLAX.weight > 4000);
  assert.ok(!species.SPECIES_OLD_UNOWN_B);
  assert.equal(Object.keys(species).length, 386);
});

test("moves, abilities, items, learnsets", () => {
  assert.equal(moves.MOVE_PURSUIT.power, 50); // UPDATE1_1 (40 without)
  assert.equal(moves.MOVE_PURSUIT.category, "Special"); // Dark is special in Gen 3
  assert.equal(moves.MOVE_DOUBLE_EDGE.name, "Double-Edge");
  assert.equal(moves.MOVE_DOUBLE_EDGE.category, "Physical");
  assert.equal(moves.MOVE_THUNDER_WAVE.category, "Status");
  assert.equal(moves.MOVE_FLAMETHROWER.effect, "EFFECT_BURN_HIT");
  assert.equal(moves.MOVE_FLAMETHROWER.secondaryEffectChance, 10);
  assert.ok(moves.MOVE_HIDDEN_POWER_ROCK); // EK's typed Hidden Powers
  assert.equal(abilities.ABILITY_SWIFT_SWIM.name, "Swift Swim");
  assert.equal(abilityName("ABILITY_SWIFT_SWIM", "SPECIES_GOLDEEN"), "Swift Swim");
  assert.equal(items.ITEM_CHOICE_BAND.holdEffect, "HOLD_EFFECT_CHOICE_BAND");
  assert.equal(items.ITEM_CHARCOAL.holdEffect, "HOLD_EFFECT_FIRE_POWER");
  assert.equal(items.ITEM_CHARCOAL.holdEffectParam, 10);
  assert.equal(items.ITEM_KINGS_ROCK.name, "King's Rock");
  assert.deepEqual(learnsets.SPECIES_BULBASAUR[0], [1, "MOVE_TACKLE"]);
  assert.ok(tmhmLearnsets.SPECIES_BULBASAUR.includes("MOVE_SOLAR_BEAM"));
  assert.ok(tmhmLearnsets.SPECIES_BULBASAUR.includes("MOVE_CUT"));
});

test("type chart and meta", () => {
  assert.equal(typeChartFor().Fire.Grass, 2);
  assert.equal(typeChartFor().Normal.Ghost, 0);
  assert.equal(typeChartFor().Ghost.Steel, 0.5); // Gen 3 Steel resists Ghost and Dark
  assert.equal(typeChartFor().Dark.Steel, 0.5);
  assert.equal(typeChartFor().Water.Water, 0.5);
  assert.equal(typeChartFor().Dragon.Dragon, 2);
  assert.equal(typeChartFor().Normal.Normal, 1);
  assert.equal(typeChartFor(true).Normal.Ghost, 2);
  assert.equal(meta.types.length, 18);
  assert.equal(meta.types[9], "Mystery");
  assert.equal(meta.types[17], "Dark");
  assert.deepEqual(meta.foresightPairs, [["Normal", "Ghost"], ["Fighting", "Ghost"]]);
  assert.equal(meta.natures.length, 25);
  assert.deepEqual(meta.natureStats.Bold, [-1, 1, 0, 0, 0]);
  assert.equal(meta.gameVersion, "1.1");
  assert.match(meta.commit, /^[0-9a-f]{40}$/);
});

test("Leader Roxanne: team, and natures from CreateNPCTrainerParty's personality", () => {
  const t = trainers.TRAINER_ROXANNE_1;
  assert.equal(t.class, "Leader");
  assert.equal(t.name, "Roxanne");
  assert.equal(t.double, false);
  assert.deepEqual(t.aiFlags, ["AI_SCRIPT_CHECK_BAD_MOVE", "AI_SCRIPT_TRY_TO_FAINT", "AI_SCRIPT_CHECK_VIABILITY"]);
  assert.deepEqual(t.party.map((m) => m.species), [
    "SPECIES_NOSEPASS", "SPECIES_LILEEP", "SPECIES_ANORITH", "SPECIES_RELICANTH", "SPECIES_SHUCKLE", "SPECIES_LUNATONE",
  ]);
  const nosepass = t.party[0];
  assert.equal(nosepass.level, 15);
  assert.equal(nosepass.item, "ITEM_SITRUS_BERRY");
  assert.deepEqual(nosepass.moves, ["MOVE_SELF_DESTRUCT", "MOVE_ATTRACT", "MOVE_SEISMIC_TOSS", "MOVE_THUNDER_WAVE"]);
  assert.deepEqual(nosepass.ivs, { hp: 31, atk: 31, def: 31, spa: 31, spd: 31, spe: 31 }); // iv 255 → 31
  // By hand: female trainer → 0x78. "ROXANNE" = 204+201+210+187+200+200+191 = 1393, "NOSEPASS" = 1596;
  // hash 2989 = 0xBAD → personality 0xBAD78 = 765304; 765304 % 25 = 4 = Naughty; bit 0 = 0 → first ability.
  assert.equal((nosepass as unknown as { personality: number }).personality, 0xbad78);
  assert.equal(nosepass.nature, "Naughty");
  assert.equal(nosepass.abilityNum, 0);
  assert.equal(nosepass.ability, "ABILITY_BATTLE_ARMOR");
  // Lileep: the hash keeps running: 2989 + 1393 + "LILEEP" 1175 = 5557 = 0x15B5 → 0x15B578 = 1422712, % 25 = 12 = Serious.
  assert.equal((t.party[1] as unknown as { personality: number }).personality, 0x15b578);
  assert.equal(t.party[1].nature, "Serious");
  assert.equal(trainerMonLevel(nosepass, 50), 15);
  assert.equal(trainerMonLevelFor(nosepass, 5), 15);
  assert.deepEqual(trainerMonAt(nosepass, 80), { species: "SPECIES_NOSEPASS", level: 15, moves: nosepass.moves });
  assert.equal(areas[trainerSpot.TRAINER_ROXANNE_1.area].name, "Rustboro City Gym");
  const gym = areas[trainerSpot.TRAINER_ROXANNE_1.area].spots;
  assert.deepEqual(gym[gym.length - 1], ["TRAINER_ROXANNE_1"]); // the leader last
});

test("a trainer without custom moves gets its last four level-up moves", () => {
  const luvdisc = trainers.TRAINER_DECLAN.party[0];
  assert.equal(luvdisc.species, "SPECIES_LUVDISC");
  assert.deepEqual(luvdisc.moves, defaultMoves("SPECIES_LUVDISC", luvdisc.level!));
  assert.deepEqual(luvdisc.moves, ["MOVE_ATTRACT", "MOVE_SWEET_KISS", "MOVE_FLAIL", "MOVE_SURF"]);
  assert.equal(luvdisc.ivs.hp, 0);
  // Male trainer → 0x88; "DECLAN" 1155 + "LUVDISC" 1392 = 2547 = 0x9F3.
  assert.equal((luvdisc as unknown as { personality: number }).personality, 0x9f388);
  assert.equal(evolveByLevel("SPECIES_CHARMANDER", 40), "SPECIES_CHARIZARD");
});

test("every trainer's data resolves; trainer natures always use the first ability", () => {
  assert.equal(Object.keys(trainers).length, 854);
  for (const [k, t] of Object.entries(trainers)) {
    assert.equal(t.difficulty, "all");
    for (const m of t.party) {
      assert.ok(species[m.species], `${k}: ${m.species}`);
      for (const mv of m.moves) assert.ok(moves[mv], `${k}: ${mv}`);
      assert.ok(m.moves.length >= 1 && m.moves.length <= 4, `${k}: ${m.moves.length} moves`);
      if (m.item) assert.ok(items[m.item], `${k}: ${m.item}`);
      assert.ok(abilities[m.ability], `${k}: ${m.ability}`);
      assert.ok(meta.natures.includes(m.nature!), `${k}: ${m.nature}`);
      // Every base (0x78, 0x80, 0x88) and hash << 8 are even: slot 0 always.
      assert.equal(m.abilityNum, 0);
    }
  }
  for (const a of areas) for (const s of a.spots) for (const k of s) assert.ok(trainers[k], k);
  assert.ok(trainers.TRAINER_MAY_ROUTE_103_MUDKIP && trainerSpot.TRAINER_MAY_ROUTE_103_MUDKIP);
  assert.equal(areas[trainerSpot.TRAINER_MAY_ROUTE_103_MUDKIP.area].name, "Route 103");
});
