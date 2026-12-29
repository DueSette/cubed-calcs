// The shapes every game's generated data comes in (species, moves, trainers...), shared by the UI.
// Keys are the source's constant names (SPECIES_ROTOM_HEAT, MOVE_ROCK_TOMB, ...).

export type StatId = "hp" | "atk" | "def" | "spa" | "spd" | "spe";
export type Stats = Record<StatId, number>;

export interface Species {
  id: number;
  /** In-game name; forms share the base name and long names are cut to 12 characters. */
  name: string;
  baseSpecies?: string;
  form?: string;
  forms?: string[];
  types: string[];
  baseStats: Stats;
  /** ABILITY_ constants for slots 0, 1, 2 (hidden). null = empty; the game falls back to slot 0. */
  abilities: (string | null)[];
  /** Female chance in percent; null = genderless. */
  genderRatio: number | null;
  growthRate: string;
  dexNum: number;
  /** Hectograms, from the national dex entry (forms share their base form's). */
  weight: number;
  /** Has a non-Mega evolution (Eviolite). */
  canEvolve: boolean;
  /** Mega Stone → Mega species. */
  megas?: Record<string, string>;
  /** Species it evolves into (not Mega / Primal). */
  evolvesTo?: string[];
  /** Its evolutions: [method, level for EVO_LEVEL* methods (else 0), species]. */
  evos?: [string, number, string][];
  flags?: string[];
}

export interface Move {
  id: number;
  name: string;
  type: string;
  category: "Physical" | "Special" | "Status";
  power: number;
  accuracy: number;
  pp: number;
  priority: number;
  effect: string;
  secondaryEffectChance: number;
  target: string;
  flags: string[];
  argument?: number | string;
}

export interface Ability {
  id: number;
  name: string;
  desc: string;
}

export interface Item {
  id: number;
  name: string;
  holdEffect?: string;
  holdEffectParam?: number;
  /** Type id for plates, gems, memories, drives. */
  secondaryId?: number;
  battleUsage?: string;
  pocket: string;
  /** Natural Gift's type and power for berries (gNaturalGiftTable). */
  naturalGift?: { type: string; power: number };
  /** Effect bytes from gItemEffectTable (usable items only). */
  effect?: number[];
}

export interface TrainerMon {
  species: string;
  /** Added to the highest level in the player's party, then clamped to 1–100. */
  levelOffset: number;
  item: string | null;
  abilityNum: number;
  /** ABILITY_ constant. */
  ability: string;
  nature: string | null;
  ivs: Stats;
  /** Only applied on Hard difficulty and above. */
  evs: Stats;
  spread: string;
  moves: string[];
  /** Unbound: the level the trainer doc gives (at the level cap for bosses, the minimum for regular trainers). A
   *  scaled level never goes below it. */
  level?: number;
  /** Unbound: the level-scaling rule build_pokemon.c applies (see trainerMonLevel in src/data/unbound.ts). */
  scaling?: "boss" | "pseudoBoss" | "wild" | "generic";
  /** Unbound regular trainers: levelOffset by difficulty ("difficult" / "expert" / "insane"). */
  levelOffsetByDifficulty?: Record<string, number>;
}

export interface Trainer {
  id: number;
  name: string;
  /** Two-on-two battle with a partner on your side (multi_2_vs_2): the other opponent... */
  withTrainer?: string;
  /** ...and who fights beside you (one per rival version at Meteor Falls). */
  allies?: string[];
  /** Games with one team per difficulty (Unbound): the difficulty it's for, lower case, or "all". */
  difficulty?: string;
  class: string;
  double: boolean;
  aiFlags: string[];
  /** Items the trainer can use in battle. */
  items: string[];
  party: TrainerMon[];
  /** Notes from the source (Unbound: the doc's fight gimmicks, boosts, Hidden Power types...). */
  notes?: string;
  /** Where the trainer is, when the source says. */
  location?: string;
  /** The game's level cap for the fight, when it has one (Radical Red). */
  levelCap?: number;
}

/** An area (a route, a dungeon, a gym...) and its trainers in the order you walk into them. Each spot lists the
 *  trainers who can stand there: usually one; a rival's versions (by starter), or the Champion's. */
export interface Area { name: string; spots: string[][] }
