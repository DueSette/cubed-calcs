// Pokémon Renegade Platinum (Drayano, 1.3.0 Complete): Platinum Kaizo's Gen 4 engine and AI (src/games/platinumkaizo),
// run on Renegade Platinum's data through src/games/gen4/data.ts, with vanilla Platinum's AI script (no fixes). Data
// from a reconstruction of the hack's source and Drayano's documentation (src/data/renegadeplatinum.ts).
import "./renegadeplatinum/install.ts";
import * as data from "../data/renegadeplatinum.ts";
import * as engine from "./platinumkaizo/engine/index.ts";
import { rules } from "./platinumkaizo/rules.ts";
import type { Game } from "../game.ts";

const game: Game = {
  info: {
    id: "renegadeplatinum",
    name: "Renegade Platinum",
    short: "Renegade Platinum",
    tagline: "Damage and AI from Platinum's engine and AI script, with Renegade Platinum's ROM data (1.3.0 Complete)",
    storagePrefix: "cubed-calcs.renegadeplatinum.",
    difficulties: ["Normal"],
    defaultDifficulty: "Normal",
    // Trainers have no EVs; the toggle also covers your own Pokémon's, which do.
    evsOnDifficulty: () => true,
    credits: [
      { title: "Pokémon Renegade Platinum", by: "Drayano", links: [["documentation (KewaunC's copy)", "https://github.com/KewaunC/Renegade-Platinum-Documentation"]] },
      { title: "renegade-platinum-decomp: the hack's ROM data", by: "Scrapper38-alt", links: [["source", "https://github.com/Scrapper38-alt/renegade-platinum-decomp"], ["pret/pokeplatinum", "https://github.com/pret/pokeplatinum"]] },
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
  createAiWorker: () => new Worker(new URL("./renegadeplatinum/worker.ts", import.meta.url), { type: "module" }),
};
export default game;
