// The game data the CFRU engine and AI (src/games/unbound/engine, src/games/unbound/ai) run on. Unbound and Radical
// Red both run on Complete Fire Red Upgrade, so the same code serves both: each game installs its own data here
// (installCfruData) before the engine's modules are evaluated. Its install module must be the first import of the
// game module, of its AI worker and of any test that uses the engine, so the engine's top-level code sees the data.
import type { Ability, Item, Move, Species, Trainer } from "../../data/types.ts";

/** Which CFRU game this is, for the few places where Unbound and Radical Red build CFRU differently. */
export type CfruGame = "unbound" | "radicalred";

export interface CfruData {
  game: CfruGame;
  species: Record<string, Species>;
  moves: Record<string, Move>;
  abilities: Record<string, Ability>;
  items: Record<string, Item>;
  trainers: Record<string, Trainer>;
  typeChart: Record<string, Record<string, number>>;
  typeChartFor: (inverse?: boolean) => Record<string, Record<string, number>>;
  meta: { natureStats: unknown; [k: string]: unknown };
}

export let cfruGame: CfruGame = "unbound";
export let species: CfruData["species"] = {};
export let moves: CfruData["moves"] = {};
export let abilities: CfruData["abilities"] = {};
export let items: CfruData["items"] = {};
export let trainers: CfruData["trainers"] = {};
export let typeChart: CfruData["typeChart"] = {};
export let typeChartFor: CfruData["typeChartFor"] = () => typeChart;
export let meta: CfruData["meta"] = { natureStats: {} };
let installed = false;

export function installCfruData(d: CfruData): void {
  if (installed && d.game !== cfruGame) throw new Error(`CFRU data for ${cfruGame} is already installed`);
  installed = true;
  ({ game: cfruGame, species, moves, abilities, items, trainers, typeChart, typeChartFor, meta } = d);
}
