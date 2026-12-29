// Spot checks of the generated Platinum Kaizo data against its sources (PKCalc, the planner's ai-changes.md,
// pokeplatinum's waza_tbl.narc, the hack's docs).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  species, moves, abilities, items, learnsets, tmhmLearnsets, trainers, typeChartFor, meta, areas, trainerSpot,
  trainerMonLevel, trainerMonLevelFor, trainerMonAt, evolveByLevel, defaultMoves, abilityName,
} from "./platinumkaizo.ts";

test("species: pokeplatinum constants, the hack's stats, forms after the vanilla list", () => {
  assert.equal(species.SPECIES_BULBASAUR.id, 1);
  assert.deepEqual(species.SPECIES_BULBASAUR.baseStats, { hp: 45, atk: 49, def: 49, spa: 65, spd: 65, spe: 45 });
  assert.deepEqual(species.SPECIES_BULBASAUR.abilities, ["ABILITY_OVERGROW", null]);
  assert.equal(species.SPECIES_BULBASAUR.genderRatio, 12.5);
  assert.equal(species.SPECIES_CHARIZARD.abilities[0], "ABILITY_SOLAR_POWER"); // the hack's (vanilla: Blaze)
  assert.equal(species.SPECIES_MR_MIME.name, "Mr. Mime");
  assert.equal(species.SPECIES_SNORLAX.weight, 4600); // hectograms: Low Kick and Grass Knot
  assert.equal(species.SPECIES_FARFETCHD.weight, 150);
  const wash = species.SPECIES_ROTOM_WASH;
  assert.equal(wash.baseSpecies, "SPECIES_ROTOM");
  assert.equal(wash.form, "Wash");
  assert.equal(wash.dexNum, 479);
  assert.ok(wash.id > 495);
  assert.deepEqual(wash.types, ["Electric", "Ghost"]);
  assert.ok(species.SPECIES_ROTOM.forms?.includes("SPECIES_ROTOM_WASH"));
  assert.ok(species.SPECIES_CHARMELEON.evos?.some(([m, lv, to]) => m === "EVO_LEVEL" && lv === 36 && to === "SPECIES_CHARIZARD"));
  assert.equal(species.SPECIES_STARMIE.genderRatio, null);
  assert.equal(Object.keys(species).length, 505);
});

test("moves: vanilla ids, the hack's numbers from PKCalc, the hack's effect ids", () => {
  const ta = moves.MOVE_TRIPLE_AXEL;
  assert.equal(ta.id, 149);
  assert.equal(ta.vanilla, "MOVE_PSYWAVE");
  assert.equal(ta.effect, 88); // Psywave's random-damage effect, kept in its slot
  assert.equal(ta.effectName, "BATTLE_EFFECT_RANDOM_DAMAGE_1_TO_150_LEVEL");
  assert.equal(ta.vanillaEffect, undefined);
  assert.equal(moves.MOVE_FURY_CUTTER.effect, 88); // ai-changes.md (vanilla 119, DOUBLE_POWER_EACH_TURN)
  assert.equal(moves.MOVE_FURY_CUTTER.vanillaEffect, 119);
  // The ROM's numbers where PKCalc differs; PKCalc's kept in `pkcalc`.
  assert.equal(ta.power, 20);
  assert.equal(ta.accuracy, 95);
  assert.deepEqual(ta.pkcalc, { power: 40, accuracy: 100 });
  const c = moves.MOVE_CONSTRICT;
  assert.deepEqual([c.id, c.power, c.type, c.priority, c.category], [132, 255, "Psychic", -1, "Special"]);
  assert.deepEqual(c.pkcalc, { power: 100, type: "Ice", priority: 0 });
  assert.equal(Object.values(moves).filter((m) => m.pkcalc).length, 9);
  assert.equal(Object.values(moves).reduce((n, m) => n + Object.keys(m.pkcalc ?? {}).length, 0), 14);
  const hb = moves.MOVE_HYPER_BEAM;
  assert.equal(hb.effect, 48); // RECOIL_QUARTER in the hack's table (vanilla 80, RECHARGE_AFTER)
  assert.equal(hb.vanillaEffect, 80);
  assert.equal(moves.MOVE_HURRICANE.id, 140);
  assert.equal(moves.MOVE_HURRICANE.effect, 141);
  assert.equal(moves.MOVE_MEMENTO.effect, 7);
  assert.equal(moves.MOVE_SOLAR_BEAM.id, 76);
  assert.equal(moves.MOVE_SOLAR_BEAM_NO_CHARGE.id, 130);
  assert.equal(moves.MOVE_SOLAR_BEAM_NO_CHARGE.name, "Solar-Beam");
  const ft = moves.MOVE_FLAMETHROWER;
  assert.equal(ft.effectName, "BATTLE_EFFECT_BURN_HIT");
  assert.equal(ft.effectChance, 10);
  assert.equal(ft.secondaryEffectChance, 10);
  assert.equal(ft.power, 95);
  assert.equal(ft.category, "Special");
  assert.equal(ft.target, "RANGE_SINGLE_TARGET");
  assert.equal(moves.MOVE_SURF.target, "RANGE_ALL_ADJACENT");
  assert.equal(moves.MOVE_SWORDS_DANCE.target, "RANGE_USER");
  assert.equal(moves.MOVE_SWORDS_DANCE.pp, 2); // the ROM's (ai-changes.md); PKCalc and the docs: 30
  assert.deepEqual(moves.MOVE_SWORDS_DANCE.pkcalc, { pp: 30 });
  assert.equal(moves.MOVE_GUILLOTINE.pp, 8); // the hack's (vanilla 5)
  assert.ok(moves.MOVE_TACKLE.flags.includes("MOVE_FLAG_MAKES_CONTACT"));
  assert.ok(moves.MOVE_FIRE_PUNCH.flags.includes("PUNCH"));
  assert.ok(moves.MOVE_HIDDEN_POWER_FIRE.unavailable);
  assert.equal(Object.values(moves).filter((m) => m.vanillaEffect !== undefined).length, 96);
  assert.equal(Object.keys(moves).length, 467);
});

test("abilities, items, learnsets", () => {
  assert.equal(abilities.ABILITY_SWIFT_SWIM.name, "Swift Swim");
  assert.equal(abilityName("ABILITY_LEVITATE", "SPECIES_ROTOM"), "Levitate");
  assert.equal(items.ITEM_CHOICE_BAND.holdEffect, "HOLD_EFFECT_CHOICE_ATK");
  assert.equal(items.ITEM_SITRUS_BERRY.holdEffectParam, 25);
  assert.deepEqual(items.ITEM_SITRUS_BERRY.naturalGift, { type: "Psychic", power: 60 });
  assert.equal(items.ITEM_BERSERK_GENE.id, 70); // the hack's item in vanilla's Shoal Salt slot
  assert.equal(items.ITEM_BERSERK_GENE.holdEffect, undefined);
  assert.deepEqual(learnsets.SPECIES_BULBASAUR[0], [1, "MOVE_POISON_STING"]);
  assert.ok(tmhmLearnsets.SPECIES_BULBASAUR.includes("MOVE_SOLAR_BEAM"));
  assert.deepEqual(defaultMoves("SPECIES_BULBASAUR", 3), ["MOVE_POISON_STING", "MOVE_VINE_WHIP"]);
  assert.equal(evolveByLevel("SPECIES_CHARMANDER", 40), "SPECIES_CHARIZARD");
});

test("type chart and meta", () => {
  assert.equal(typeChartFor().Fire.Grass, 2);
  assert.equal(typeChartFor().Normal.Ghost, 0);
  assert.equal(typeChartFor().Ghost.Steel, 0.5); // Gen 4: Steel resists Ghost and Dark
  assert.equal(typeChartFor().Dark.Steel, 0.5);
  assert.equal(typeChartFor().Electric.Ground, 0);
  assert.equal(typeChartFor().Normal.Normal, 1);
  assert.equal(typeChartFor(true).Normal.Ghost, 2);
  assert.equal(meta.types.length, 18);
  assert.equal(meta.types[9], "Mystery");
  assert.equal(meta.types[17], "Dark");
  assert.equal(meta.game, "platinumkaizo");
  assert.equal(meta.natures.length, 25);
  assert.deepEqual(meta.natureStats.Bold, [-1, 1, 0, 0, 0]);
  assert.deepEqual(meta.natureStats.Timid, [-1, 0, 1, 0, 0]);
  assert.equal(meta.aiFlagBits.AI_FLAG_BASIC, 1);
  assert.equal(meta.aiFlagBits.AI_FLAG_HARRASSMENT, 1 << 10);
  assert.equal(meta.battleEffects[141], "BATTLE_EFFECT_UNUSED_141");
  assert.match(meta.commit, /^[0-9a-f]{40}$/);
});

test("Leader Roark: PKCalc's team, the docs' location and ROM id", () => {
  const t = trainers.TRAINER_LEADER_ROARK;
  assert.equal(t.class, "Leader");
  assert.equal(t.name, "Roark");
  assert.equal(t.id, 246);
  assert.equal(t.double, false);
  assert.equal(t.difficulty, "all");
  const bonsly = t.party[0];
  assert.equal(bonsly.species, "SPECIES_BONSLY");
  assert.equal(bonsly.level, 15);
  assert.equal(bonsly.item, "ITEM_FOCUS_SASH");
  assert.equal(bonsly.nature, "Impish");
  assert.equal(bonsly.ability, "ABILITY_ROCK_HEAD");
  assert.deepEqual(bonsly.moves, ["MOVE_STEALTH_ROCK", "MOVE_SELFDESTRUCT", "MOVE_BRICK_BREAK", "MOVE_ROLLOUT"]);
  assert.equal(bonsly.ivs.spe, 30);
  assert.equal(bonsly.evs.hp, 0);
  assert.equal(trainerMonLevel(bonsly, 80), 15);
  assert.equal(trainerMonLevelFor(bonsly, 5), 15);
  assert.deepEqual(trainerMonAt(bonsly, 80), { species: "SPECIES_BONSLY", level: 15, moves: bonsly.moves });
  assert.equal(areas[trainerSpot.TRAINER_LEADER_ROARK.area].name, "Oreburgh Gym");
  const gym = areas[trainerSpot.TRAINER_LEADER_ROARK.area].spots;
  assert.deepEqual(gym.at(-1), ["TRAINER_LEADER_ROARK"]);
});

test("AI flags: names and the game's bitmask", () => {
  const t = trainers.TRAINER_YOUNGSTER_TRISTAN;
  assert.deepEqual(t.aiFlags, ["AI_FLAG_BASIC", "AI_FLAG_EVAL_ATTACK", "AI_FLAG_EXPERT"]);
  assert.equal(t.aiFlagsValue, 0b111);
  assert.equal(areas[trainerSpot.TRAINER_YOUNGSTER_TRISTAN.area].name, "Route 202");
  for (const [k, x] of Object.entries(trainers)) {
    const v = x.aiFlags.reduce((n, f) => n | (meta.aiFlagBits as Record<string, number>)[f], 0);
    assert.equal(x.aiFlagsValue, v, k);
  }
});

test("rival teams: one per starter, ids end in the player's starter, one spot", () => {
  // Barry takes the starter strong against yours: you picked Turtwig, his team has Chimchar.
  const b = trainers.TRAINER_BARRY_2_TURTWIG;
  assert.equal(b.rivalStarter, "Chimchar");
  assert.equal(b.playerStarter, "TURTWIG");
  assert.ok(b.party.some((m) => m.species === "SPECIES_CHIMCHAR"));
  assert.equal(trainers.TRAINER_BARRY_1_TURTWIG.playerStarter, "TURTWIG"); // not in the docs: from his later teams
  const spot = areas[trainerSpot.TRAINER_BARRY_2_TURTWIG.area].spots[trainerSpot.TRAINER_BARRY_2_TURTWIG.spot];
  assert.deepEqual([...spot].sort(), ["TRAINER_BARRY_2_CHIMCHAR", "TRAINER_BARRY_2_PIPLUP", "TRAINER_BARRY_2_TURTWIG"]);
  assert.equal(areas[trainerSpot.TRAINER_BARRY_2_TURTWIG.area].name, "Route 203");
});

test("battle types: doubles, two trainers at once, tag battles with partners", () => {
  const v = trainers.TRAINER_LEADER_VOLKNER;
  assert.equal(v.double, true);
  assert.equal(v.battleType, "double");
  const axel = trainers.TRAINER_CYCLIST_AXEL;
  assert.equal(axel.battleType, "twoTrainers");
  assert.equal(axel.withTrainer, "TRAINER_CYCLIST_JOHN");
  assert.equal(trainers.TRAINER_CYCLIST_JOHN.withTrainer, "TRAINER_CYCLIST_AXEL");
  const venus = trainers.TRAINER_GALACTIC_VENUS_1;
  assert.equal(venus.battleType, "tag");
  assert.equal(venus.withTrainer, "TRAINER_GALACTIC_LUNA_1");
  assert.equal(venus.allies?.length, 6); // Dawn or Lucas × your starter
  assert.ok(venus.allies?.includes("TRAINER_DAWN_JUBILIFE_CITY_TURTWIG"));
  const dawn = trainers.TRAINER_DAWN_JUBILIFE_CITY_TURTWIG;
  assert.equal(dawn.partner, true);
  assert.equal(trainerSpot.TRAINER_DAWN_JUBILIFE_CITY_TURTWIG, undefined);
  assert.deepEqual(trainers.TRAINER_GALACTIC_MIMAS_1.allies, ["TRAINER_MARLEY_LAKE_VALOR"]);
});

test("every trainer's data resolves; areas list each trainer once", () => {
  assert.equal(Object.keys(trainers).length, 483);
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
  // Everyone but the tag partners has a spot.
  assert.equal(all.length, Object.values(trainers).filter((t) => !t.partner).length);
  const league = areas[trainerSpot.TRAINER_CHAMPION_CYNTHIA.area];
  assert.equal(league.name, "Pokémon League");
  assert.deepEqual(league.spots.at(-1), ["TRAINER_CHAMPION_CYNTHIA"]);
  assert.equal(areas[trainerSpot.TRAINER_ELITE_FOUR_AARON.area], league);
});
