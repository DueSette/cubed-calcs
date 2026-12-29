// Stats as Platinum computes them (Pokemon_CalcStats): the Gen 3 formula, the nature's ×110 / ×90 in full precision
// (no u16 wrap as in Emerald). Our own code: the rules are the game's, the code is not copied.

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
    if (m === 1) n = div(n * 110, 100);
    else if (m === -1) n = div(n * 90, 100);
    return n;
  };
  const shedinja = speciesOf(speciesId)?.dexNum === 292 || speciesId === "SPECIES_SHEDINJA";
  const hp = shedinja ? 1 : div((2 * b.hp + ivs.hp + div(evs.hp, 4)) * level, 100) + level + 10;
  return { hp, atk: stat("atk"), def: stat("def"), spa: stat("spa"), spd: stat("spd"), spe: stat("spe") };
}
