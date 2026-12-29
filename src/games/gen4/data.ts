// The game data the Gen 4 engine and AI (src/games/platinumkaizo/engine, src/games/platinumkaizo/ai,
// src/games/platinumkaizo/rules.ts) run on. Platinum Kaizo and Renegade Platinum are both Platinum hacks, so the same
// code serves both: each game installs its own data here (installGen4Data) before the engine's modules are evaluated.
// Its install module must be the first import of the game module, of its AI worker and of any test that uses the
// engine, so the engine's top-level code sees the data. Where the two hacks differ from vanilla Platinum's code (not
// just its data), the engine checks gen4Game.
import type { Ability, Item, PlatinumMove, PlatinumTrainer, Species } from "../../data/platinumkaizo.ts";

export type { PlatinumMove, PlatinumTrainer };

/** Which Gen 4 game this is. */
export type Gen4Game = "platinumkaizo" | "renegadeplatinum";

/** Vanilla item parameters by item number (res/items/data). */
export interface ItemRecord {
  holdEffect: number; param: number; fling: number; ngPower: number; ngType: number;
  hpRestore?: number; hpRestored?: number; healSleep?: number; healPoison?: number; healBurn?: number;
  healFreeze?: number; healParalysis?: number; healConfusion?: number; guardSpec?: number;
  atkStages?: number; defStages?: number; spAtkStages?: number; spDefStages?: number; speedStages?: number;
  accStages?: number;
}
/** The compiled trainer AI script and the game's numbers (data-source/generated/<game>-ai/script.json,
 *  scripts/lib/gen4-ai-script.mjs). */
export interface ScriptData {
  commit: string;
  /** The flag table: the first command of each AI flag bit's script. */
  table: number[];
  /** [op, ...args]: jumps are command indexes, tables indexes into `tables`. */
  code: (string | number)[][];
  tables: number[][];
  labels: Record<string, number>;
  constants: Record<string, number>;
  /** sTypeMatchupMultipliers: [attacking type, defending type, multiplier ×10], 0xFE / 0xFF markers included. */
  typeChart: number[][];
  items: Record<string, ItemRecord>;
}

export type Gen4Item = Item & { flingPower?: number; flingEffect?: string; desc: string };
export interface Gen4Meta {
  natureStats: Record<string, number[]>;
  /** The types in the game's order (TYPE_NORMAL = 0 ...): 9 is "Mystery" (???) in Platinum Kaizo, "Fairy" in
   *  Renegade Platinum. */
  types: string[];
  [k: string]: unknown;
}

export interface Gen4Data {
  game: Gen4Game;
  species: Record<string, Species>;
  moves: Record<string, PlatinumMove>;
  abilities: Record<string, Ability>;
  items: Record<string, Gen4Item>;
  trainers: Record<string, PlatinumTrainer>;
  typeChart: Record<string, Record<string, number>>;
  typeChartFor: (inverse?: boolean) => Record<string, Record<string, number>>;
  meta: Gen4Meta;
  aiScript: ScriptData;
}

export let gen4Game: Gen4Game = "platinumkaizo";
export let species: Gen4Data["species"] = {};
export let moves: Gen4Data["moves"] = {};
export let abilities: Gen4Data["abilities"] = {};
export let items: Gen4Data["items"] = {};
export let trainers: Gen4Data["trainers"] = {};
export let typeChart: Gen4Data["typeChart"] = {};
export let typeChartFor: Gen4Data["typeChartFor"] = () => typeChart;
export let meta: Gen4Meta = { natureStats: {}, types: [] };
export let aiScript: ScriptData = { commit: "", table: [], code: [], tables: [], labels: {}, constants: {}, typeChart: [], items: {} };
let installed = false;

export function installGen4Data(d: Gen4Data): void {
  if (installed && d.game !== gen4Game) throw new Error(`Gen 4 data for ${gen4Game} is already installed`);
  installed = true;
  ({ game: gen4Game, species, moves, abilities, items, trainers, typeChart, typeChartFor, meta, aiScript } = d);
}

/** Platinum Kaizo's changes to vanilla Platinum's code and scripts (its rewritten effect scripts, the Plates' 50). */
export const isPlatinumKaizo = (): boolean => gen4Game === "platinumkaizo";
