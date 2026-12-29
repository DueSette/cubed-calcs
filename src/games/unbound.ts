// Pokémon Unbound: data from CFRU, DPE (Unbound branch) and the community trainer doc (src/data/unbound.ts), the
// engine ported from CFRU in src/games/unbound/engine. See src/games/unbound/PORTING.md.
import "./unbound/install.ts";
import * as data from "../data/unbound.ts";
import * as engine from "./unbound/engine/index.ts";
import { rules } from "./unbound/rules.ts";
import { currentDifficulty, type Game } from "../game.ts";

const sheet = (id: string) => `https://docs.google.com/spreadsheets/d/${id}`;
const difficulty = () => currentDifficulty.toLowerCase() || "insane";

const game: Game = {
  info: {
    id: "unbound",
    name: "Pokémon Unbound",
    short: "Unbound",
    tagline: "Damage and AI from Complete Fire Red Upgrade, the engine Unbound runs on (2.1.1.1)",
    storagePrefix: "cubed-calcs.unbound.",
    difficulties: ["Difficult", "Expert", "Insane"],
    defaultDifficulty: "Insane",
    evsOnDifficulty: () => true,
    teamsPerDifficulty: true,
    aiSeesSets: true,
    credits: [
      { title: "Pokémon Unbound", by: "Skeli", links: [["Complete Fire Red Upgrade", "https://github.com/Skeli789/Complete-Fire-Red-Upgrade"], ["Dynamic Pokémon Expansion", "https://github.com/Skeli789/Dynamic-Pokemon-Expansion/tree/Unbound"]] },
      {
        title: "Trainer teams: Pokémon Unbound 2.1.1.1 Trainers Documentation", by: "Gale Emm, SevenK, Skeli and others",
        links: [
          ["Insane", sheet("1pLTQKQkWTnSkev4_kcjHbY0AkBujbTUDybxXFNZ_aVY")], ["Expert", sheet("1yl1AXKfarFb8_8-iF8We9zmLB135kxJ82yOGQDoMHOs")],
          ["Difficult", sheet("1_HF-bxEfamTW8S3q7tLjHWWPjo9E1QLS5dtMIhJHoeY")], ["regular trainers", sheet("1s7f-S_d9WNK6vUKUJcTr7xX_dsbJ8eSebvYFSNPo9FU")],
        ],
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
    trainerMonLevel: (mon, highest) => data.trainerMonLevelFor(mon, highest, difficulty()),
    trainerMonAt: (mon, highest) => data.trainerMonAt(mon, highest, difficulty()),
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
  createAiWorker: () => new Worker(new URL("./unbound/ai/worker.ts", import.meta.url), { type: "module" }),
};
export default game;
