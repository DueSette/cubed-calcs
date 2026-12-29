// Pokémon Emerald Kaizo 1.1: vanilla Emerald's battle engine and script AI with EK's data, from the EK decomp
// (CreamElDudJafar/Pokemon-Emerald-Kaizo, on pret's pokeemerald). Data in src/data/emeraldkaizo.ts, the Gen 3 engine
// in src/games/emeraldkaizo/engine and the AI in src/games/emeraldkaizo/ai.
import * as data from "../data/emeraldkaizo.ts";
import * as engine from "./emeraldkaizo/engine/index.ts";
import { rules } from "./emeraldkaizo/rules.ts";
import type { Game } from "../game.ts";

const game: Game = {
  info: {
    id: "emeraldkaizo",
    name: "Emerald Kaizo",
    short: "Emerald Kaizo",
    tagline: "Damage and AI from vanilla Emerald's engine and AI scripts, with Emerald Kaizo's data (1.1)",
    storagePrefix: "cubed-calcs.emeraldkaizo.",
    difficulties: ["Normal"],
    defaultDifficulty: "Normal",
    // EK trainers have no EVs; the toggle also covers your own Pokémon's, which do.
    evsOnDifficulty: () => true,
    badgeBoosts: true,
    credits: [
      { title: "Pokémon Emerald Kaizo", by: "SinisterHoodedFigure", links: [["PokéCommunity thread", "https://www.pokecommunity.com/threads/pokemon-emerald-kaizo.395830/"]] },
      { title: "Emerald Kaizo rebuilt on the pokeemerald decompilation", by: "Anastarawneh, CreamElDudJafar and others", links: [["source", "https://github.com/CreamElDudJafar/Pokemon-Emerald-Kaizo"], ["pret/pokeemerald", "https://github.com/pret/pokeemerald"]] },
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
  createAiWorker: () => new Worker(new URL("./emeraldkaizo/ai/worker.ts", import.meta.url), { type: "module" }),
};
export default game;
