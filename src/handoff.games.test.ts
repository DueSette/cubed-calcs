// NuzDiary hand-offs to a game with its own trainer names and a team per difficulty (Unbound).
import { test } from "node:test";
import assert from "node:assert/strict";
import { installGame } from "./game.ts";
import unbound from "./games/unbound.ts";

installGame(unbound);
const { decodeHandoff } = await import("./handoff.ts");
const { trainers } = unbound.data;
const teamOf = (key: string) => trainers[key].party.map((m) => ({ name: m.species.replace("SPECIES_", "") }));
const open = (difficulty: string, trainer: object) =>
  decodeHandoff({ v: 1, game: "unbound", mons: [], difficulty, trainer: trainer as { name: string } });

test("Unbound hand-off: the difficulty picks the team", () => {
  for (const mode of ["Insane", "Expert", "Difficult"]) {
    const d = open(mode.toLowerCase(), { name: "Mirskle", location: "Dresco Town Gym", kind: "gym-leader" });
    assert.equal(d.trainer, `MIRSKLE_${mode.toUpperCase()}`);
    assert.equal(d.difficulty, mode);
    assert.deepEqual(d.errors, []);
  }
});

test("Unbound hand-off: trainers under another name are found by their team", () => {
  const rival = "RIVAL_5_PLAYER_CHOSE_BELDUM_INSANE";
  assert.equal(open("insane", { name: "Rival", kind: "rival", location: "Magnolia Town", species: teamOf(rival) }).trainer, rival);
  const marlon = "SHADOW_ADMIN_MARLON_3_INSANE";
  assert.equal(open("insane", { name: "Ex-Shadow Admin Marlon", species: teamOf(marlon) }).trainer, marlon);
  assert.equal(open("insane", { name: "Nobody", species: ["Houndoom"] }).trainerMissing, "Nobody");
});

test("Unbound hand-off: the first rival, before the starter is known", () => {
  const d = open("insane", { name: "Rival", kind: "rival", location: "Frozen Heights", species: ["Larvitar", "Gible", "Beldum"] });
  assert.match(d.trainer ?? "", /^RIVAL_1_PLAYER_CHOSE_\w+_INSANE$/);
});
