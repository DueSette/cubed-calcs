// Pokémon Radical Red 4.1: it runs on Complete Fire Red Upgrade like Unbound, so it shares Unbound's CFRU engine,
// move rules and AI (src/games/unbound), with Radical Red's differences switched on by cfruGame
// (src/games/cfru/data.ts). Data from rr-calc (src/data/radicalred.ts).
import "./radicalred/install.ts";
import * as data from "../data/radicalred.ts";
import * as engine from "./unbound/engine/index.ts";
import { rules } from "./unbound/rules.ts";
import { type Game } from "../game.ts";

const game: Game = {
  info: {
    id: "radicalred",
    name: "Pokémon Radical Red",
    short: "Radical Red",
    tagline: "Damage and AI from Complete Fire Red Upgrade, the engine Radical Red runs on, with Radical Red's changes (4.1)",
    storagePrefix: "cubed-calcs.radicalred.",
    difficulties: ["Normal", "Hardcore"],
    defaultDifficulty: "Hardcore",
    evsOnDifficulty: () => true,
    teamsPerDifficulty: true,
    aiSeesSets: true,
    credits: [
      { title: "Pokémon Radical Red", by: "soupercell", links: [["Official dex", "https://dex.radicalred.net/"], ["Complete Fire Red Upgrade", "https://github.com/Skeli789/Complete-Fire-Red-Upgrade"]] },
      {
        title: "Radical Red data, teams and the ROM's move and AI tables: rr-calc (MIT)", by: "kvarflow, from the community Normal and Hardcore boss documents",
        links: [["rr-calc", "https://github.com/kvarflow/rr-calc"], ["Radical Red damage calc", "https://github.com/RadicalRedShowdown/damage-calc"]],
      },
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
    abilityName: data.abilityName,
    trainerMonLevel: (mon, highest) => data.trainerMonLevelFor(mon, highest),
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
  createAiWorker: () => new Worker(new URL("./radicalred/worker.ts", import.meta.url), { type: "module" }),
};
export default game;
