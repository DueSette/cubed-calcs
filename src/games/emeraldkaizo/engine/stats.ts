// Stats as Emerald computes them (pokemon.c CalculateMonStats, ModifyStatByNature). Our own code: the rules are the
// game's, the code is not copied.
//
// Vanilla bug kept (pret's BUGFIX is off): ModifyStatByNature works in a u16, so stat × 110 wraps for a raised stat
// above 595 (and stat × 90 above 728). No EK Pokémon gets there at level 100 without a huge base stat, but it's the game's.

import type { Stats } from "../../../data/types.ts";
import { div, natureStats, speciesOf } from "./common.ts";

/** meta.natureStats lists each nature's effect in this order. */
const NATURE_ORDER = ["atk", "def", "spe", "spa", "spd"] as const;

export function calcStats(speciesId: string, level: number, ivs: Stats, evs: Stats, nature: string): Stats {
  const b = speciesOf(speciesId)!.baseStats;
  const mods = natureStats()[nature] ?? [0, 0, 0, 0, 0];
  const stat = (key: (typeof NATURE_ORDER)[number]) => {
    let n = div((2 * b[key] + ivs[key] + div(evs[key], 4)) * level, 100) + 5;
    const m = mods[NATURE_ORDER.indexOf(key)];
    if (m === 1) n = div((n * 110) & 0xffff, 100);
    else if (m === -1) n = div((n * 90) & 0xffff, 100);
    return n;
  };
  const hp = speciesId === "SPECIES_SHEDINJA" ? 1 : div((2 * b.hp + ivs.hp + div(evs.hp, 4)) * level, 100) + level + 10;
  return { hp, atk: stat("atk"), def: stat("def"), spa: stat("spa"), spd: stat("spd"), spe: stat("spe") };
}
