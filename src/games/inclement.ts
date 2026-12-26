// Inclement Emerald: data from its source (src/data/inclement.ts), the engine in src/engine and the AI in src/ai.
import * as data from "../data/inclement.ts";
import { battleSpeed, calculateDamage } from "../engine/damage.ts";
import { koSummary, listText } from "../engine/ko.ts";
import { entryHazardDamage } from "../engine/hazards.ts";
import { endOfTurn } from "../engine/residual.ts";
import { calcStats } from "../engine/stats.ts";
import { readSave } from "../saveFile.ts";
import type { Game } from "../game.ts";
import { rules } from "./inclement/rules.ts";

const game: Game = {
  info: {
    id: "inclement",
    name: "Inclement Emerald",
    short: "Inclement",
    tagline: "Damage and AI from Inclement Emerald's own source (v1.13)",
    storagePrefix: "inclement-calc.",
    difficulties: ["Normal", "Hard", "Challenge", "Insanity"],
    defaultDifficulty: "Hard",
    // Inclement leaves trainers' EVs out on Normal.
    evsOnDifficulty: (d) => d !== "Normal",
    credits: [
      { title: "Pokémon Inclement Emerald", by: "BuffelSaft", links: [["source", "https://github.com/BuffelSaft/pokeemerald"], ["PokéCommunity thread", "https://www.pokecommunity.com/threads/457039"]], note: "with the hack's full credits" },
      { title: "Built on pret/pokeemerald and RHH pokeemerald-expansion", by: "", links: [["pokeemerald", "https://github.com/pret/pokeemerald"], ["pokeemerald-expansion", "https://github.com/rh-hideout/pokeemerald-expansion"]] },
    ],
  },
  data: {
    species: data.species,
    moves: data.moves,
    abilities: data.abilities,
    items: data.items,
    learnsets: data.learnsets,
    trainers: data.trainers,
    typeChartFor: data.typeChartFor,
    meta: data.meta,
    areas: data.areas,
    trainerSpot: data.trainerSpot,
    trainerMonLevel: data.trainerMonLevel,
  },
  engine: { calculateDamage, battleSpeed, koSummary, listText, entryHazardDamage, endOfTurn, calcStats },
  rules,
  createAiWorker: () => new Worker(new URL("../ai/worker.ts", import.meta.url), { type: "module" }),
  readSave,
};
export default game;
