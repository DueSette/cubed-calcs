// Stats as CFRU computes them (build_pokemon.c / the vanilla CalculateMonStats): the Gen 3+ formula, natures ×1.1 / ×0.9
// rounded down, Shedinja always 1 HP. Our own code: the rules are the game's, the code is not copied.

import { meta, species as allSpecies } from "../../../data/unbound.ts";
import type { Stats } from "../../../data/types.ts";
import { div } from "./common.ts";

/** meta.natureStats lists each nature's effect in this order. */
const NATURE_ORDER = ["atk", "def", "spe", "spa", "spd"] as const;

export function calcStats(speciesId: string, level: number, ivs: Stats, evs: Stats, nature: string): Stats {
  const b = allSpecies[speciesId].baseStats;
  const mods = (meta.natureStats as Record<string, number[]>)[nature] ?? [0, 0, 0, 0, 0];
  const stat = (key: (typeof NATURE_ORDER)[number]) => {
    let n = div((2 * b[key] + ivs[key] + div(evs[key], 4)) * level, 100) + 5;
    const m = mods[NATURE_ORDER.indexOf(key)];
    if (m === 1) n = div(n * 110, 100);
    else if (m === -1) n = div(n * 90, 100);
    return n;
  };
  const hp = speciesId === "SPECIES_SHEDINJA" ? 1 : div((2 * b.hp + ivs.hp + div(evs.hp, 4)) * level, 100) + level + 10;
  return { hp, atk: stat("atk"), def: stat("def"), spa: stat("spa"), spd: stat("spd"), spe: stat("spe") };
}
