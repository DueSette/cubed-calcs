// Pokémon Platinum Kaizo: vanilla Platinum's Gen 4 engine and trainer AI with the hack's data. Data from PKCalc (MIT)
// and the hack's docs, ROM details from kaizo-battle-planner's notes (MIT), rules from pret's pokeplatinum. Data in
// src/data/platinumkaizo.ts, the engine in src/games/platinumkaizo/engine and the AI in src/games/platinumkaizo/ai (shared
// with Renegade Platinum through src/games/gen4/data.ts).
import "./platinumkaizo/install.ts";
import * as data from "../data/platinumkaizo.ts";
import * as engine from "./platinumkaizo/engine/index.ts";
import { rules } from "./platinumkaizo/rules.ts";
import type { Game } from "../game.ts";

const game: Game = {
  info: {
    id: "platinumkaizo",
    name: "Platinum Kaizo",
    short: "Platinum Kaizo",
    tagline: "Damage and AI from vanilla Platinum's engine and AI script, with Platinum Kaizo's data",
    storagePrefix: "cubed-calcs.platinumkaizo.",
    difficulties: ["Normal"],
    defaultDifficulty: "Normal",
    // Platinum Kaizo trainers have no EVs; the toggle also covers your own Pokémon's, which do.
    evsOnDifficulty: () => true,
    credits: [
      { title: "Pokémon Platinum Kaizo", by: "SinisterHoodedFigure and Mr. Keating", links: [["documentation", "https://docs.google.com/spreadsheets/d/1y95UYKY9HNgZjUlbeZbQ3BWf5IqcFqAkmstC-OSa6vc"]] },
      { title: "PKCalc: trainer sets and the hack's tables", by: "MarcinInDisguise (MIT, on Smogon's damage calc)", links: [["source", "https://github.com/MarcinInDisguise/PKCalc"]] },
      { title: "kaizo-battle-planner: the hack's AI and ROM changes", by: "Deriohig (MIT)", links: [["source", "https://github.com/Deriohig/kaizo-battle-planner"], ["pret/pokeplatinum", "https://github.com/pret/pokeplatinum"]] },
    ],
  },
  data: {
    species: data.species,
    moves: data.moves as unknown as Game["data"]["moves"],
    abilities: data.abilities,
    items: data.items,
    learnsets: data.learnsets,
    trainers: data.trainers,
    typeChartFor: data.typeChartFor,
    meta: data.meta,
    areas: data.areas,
    trainerSpot: data.trainerSpot,
    trainerMonLevel: data.trainerMonLevel,
    trainerMonAt: (mon, highest) => data.trainerMonAt(mon, highest),
  },
  engine: {
    calculateDamage: engine.calculateDamage,
    battleSpeed: engine.battleSpeed,
    koSummary: engine.koSummary,
    listText: engine.listText,
    entryHazardDamage: engine.entryHazardDamage,
    endOfTurn: engine.endOfTurn,
    calcStats: engine.calcStats,
  },
  rules,
  createAiWorker: () => new Worker(new URL("./platinumkaizo/ai/worker.ts", import.meta.url), { type: "module" }),
};
export default game;
