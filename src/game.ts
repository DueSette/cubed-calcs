// The game the page is showing (Inclement Emerald, Pokémon Unbound...). The shared UI reads every game-specific
// thing from here: the data, the damage engine and the AI. main.tsx installs one game before it loads the UI, so
// these bindings are set before any UI module runs.

import type { Ability, Area, Item, Move, Species, Trainer, TrainerMon } from "./data/types.ts";
import type * as Damage from "./engine/damage.ts";
import type * as Ko from "./engine/ko.ts";
import type * as Hazards from "./engine/hazards.ts";
import type * as Residual from "./engine/residual.ts";
import type * as StatsCalc from "./engine/stats.ts";
import type { SaveData } from "./saveFile.ts";
import type { Battler, Terrain } from "./engine/battle.ts";
import type { DamageResult } from "./engine/damage.ts";
import type { MoveFx } from "./moveEffects.ts";

/** HP the attacker loses or gets back after a hit, apart from draining: a short label, [min, max] HP (negative =
 *  lost) and a tooltip. */
export interface SelfHp { label: string; hp: [number, number]; title: string }

/** Each game's rules for what the move boxes show next to the damage. */
export interface MoveRules {
  /** The move's priority for this Pokémon, and what raised it. */
  movePriority: (b: Battler, move: string, terrain: Terrain) => { priority: number; why?: string };
  /** HP a draining move gives back, [min, max] (negative with Liquid Ooze), or null for other moves. */
  drainOf: (move: string, r: DamageResult | null, attacker: Battler, defender: Battler) => [number, number] | null;
  /** Recoil, Life Orb, Shell Bell... in the order the game applies them. */
  selfHpOf: (move: string, r: DamageResult | null, attacker: Battler, defender: Battler, magicRoom: boolean) => SelfHp[];
  /** A damaging move's side effects (status, flinch, stat changes) for the small icons by its damage. */
  moveEffects: (move: string, attacker: Battler, defender: Battler | null) => MoveFx[];
}

export interface GameMeta {
  source: string;
  commit: string;
  natures: string[];
  /** Nature → [atk, def, spe, spa, spd] change (+1, -1 or 0). */
  natureStats: Record<string, number[]>;
  types: string[];
}

export interface GameInfo {
  id: string;
  /** Full name, as in the switcher ("Inclement Emerald"). */
  name: string;
  /** Short name for messages ("Inclement"). */
  short: string;
  /** One line under the title: where the rules come from. */
  tagline: string;
  /** localStorage key prefix ("inclement-calc." for Inclement, which had it before there were other games). */
  storagePrefix: string;
  /** The difficulty settings, in menu order, and the one a new visitor starts on. */
  difficulties: string[];
  defaultDifficulty: string;
  /** Whether trainers' Pokémon get their EVs on this difficulty (the EV switch follows it). */
  evsOnDifficulty: (difficulty: string) => boolean;
  /** Each team has one version per difficulty (Trainer.difficulty): the trainer search shows the current one's. */
  teamsPerDifficulty?: boolean;
  /** The AI reads your Pokémon's real moves, ability and item (CFRU's REALLY_SMART_AI): what it has "seen" only
   *  matters where the game still checks its records (moves you used; a resist berry below the top difficulty). */
  aiSeesSets?: boolean;
  /** Gen 3 badge boosts: badges 1, 3, 5 and 7 raise the player's Attack, Speed, Defense and Sp. Atk/Sp. Def by 10%. */
  badgeBoosts?: boolean;
  /** Footer credits: the game and where its rules and data come from. */
  credits: { title: string; by: string; links: [label: string, url: string][]; note?: string }[];
}

export interface Game {
  info: GameInfo;
  data: {
    species: Record<string, Species>;
    moves: Record<string, Move>;
    abilities: Record<string, Ability>;
    items: Record<string, Item>;
    learnsets: Record<string, [number, string][]>;
    trainers: Record<string, Trainer>;
    typeChartFor: (inverse?: boolean) => Record<string, Record<string, number>>;
    meta: GameMeta;
    areas: Area[];
    trainerSpot: Record<string, { area: number; spot: number }>;
    /** The ability's name on this species, when the game shows some under other names (Unbound). */
    abilityName?: (ability: string, species: string) => string;
    trainerMonLevel: (mon: TrainerMon, playerHighestLevel: number) => number;
    /** The Pokémon as the game builds it for this level (and the current difficulty), when that changes more than
     *  the level: Unbound's regular trainers evolve and relearn moves as they level up. */
    trainerMonAt?: (mon: TrainerMon, playerHighestLevel: number) => { species: string; level: number; moves: string[] };
  };
  engine: {
    calculateDamage: typeof Damage.calculateDamage;
    battleSpeed: typeof Damage.battleSpeed;
    koSummary: typeof Ko.koSummary;
    listText: typeof Ko.listText;
    entryHazardDamage: typeof Hazards.entryHazardDamage;
    endOfTurn: typeof Residual.endOfTurn;
    calcStats: typeof StatsCalc.calcStats;
  };
  /** A worker that answers the AI panel's requests (src/ai/worker.ts's protocol); null when the game has no AI yet. */
  rules: MoveRules;
  createAiWorker: () => Worker | null;
  /** Reads a save file into the box, if the game supports it. */
  readSave?: (bytes: Uint8Array) => SaveData;
}

export let game: Game;
export let info: GameInfo;
export let species: Game["data"]["species"];
export let moves: Game["data"]["moves"];
export let abilities: Game["data"]["abilities"];
export let items: Game["data"]["items"];
export let learnsets: Game["data"]["learnsets"];
export let trainers: Game["data"]["trainers"];
export let typeChartFor: Game["data"]["typeChartFor"];
export let meta: GameMeta;
export let areas: Area[];
export let trainerSpot: Game["data"]["trainerSpot"];
export let trainerMonLevel: Game["data"]["trainerMonLevel"];
export let calculateDamage: Game["engine"]["calculateDamage"];
export let battleSpeed: Game["engine"]["battleSpeed"];
export let koSummary: Game["engine"]["koSummary"];
export let listText: Game["engine"]["listText"];
export let entryHazardDamage: Game["engine"]["entryHazardDamage"];
export let endOfTurn: Game["engine"]["endOfTurn"];
export let calcStats: Game["engine"]["calcStats"];

export type * from "./data/types.ts";

/** The difficulty picked on the page (some games' trainer levels depend on it). The page keeps it current. */
export let currentDifficulty = "";
export const setCurrentDifficulty = (d: string): void => { currentDifficulty = d; };

/** The ability's name as the game shows it on `sp`. */
export const abilityName = (ability: string, sp: string): string => game.data.abilityName?.(ability, sp) ?? abilities[ability]?.name ?? ability;

/** Games spell constants differently (Inclement ABILITY_MAGIC_GUARD, Unbound ABILITY_MAGICGUARD): compares two ids
 *  ignoring underscores, so the shared UI can name one either way. */
export const sameId = (a: string | null | undefined, b: string): boolean => !!a && a.replace(/_/g, "") === b.replace(/_/g, "");
/** This game's spelling of a constant (`id` in either style), or "" if the game doesn't have it. */
export function resolveId(table: Record<string, unknown>, id: string): string {
  if (id in table) return id;
  const want = id.replace(/_/g, "");
  return Object.keys(table).find((k) => k.replace(/_/g, "") === want) ?? "";
}

/** Makes `g` the current game. Call it before importing any UI module. */
export function installGame(g: Game): void {
  game = g;
  info = g.info;
  ({ species, moves, abilities, items, learnsets, trainers, typeChartFor, meta, areas, trainerSpot, trainerMonLevel } = g.data);
  ({ calculateDamage, battleSpeed, koSummary, listText, entryHazardDamage, endOfTurn, calcStats } = g.engine);
}

/** A localStorage key for this game ("settings.difficulty" → "inclement-calc.settings.difficulty"). */
export const storageKey = (name: string): string => info.storagePrefix + name;
