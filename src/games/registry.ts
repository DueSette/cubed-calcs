// The games Cubed Calcs has, in switcher order. Each loads its own data, engine and AI only when picked.
import type { Game } from "../game.ts";

export interface GameEntry {
  id: string;
  name: string;
  load: () => Promise<{ default: Game }>;
}

export const GAMES: GameEntry[] = [
  { id: "inclement", name: "Inclement Emerald", load: () => import("./inclement.ts") },
  { id: "unbound", name: "Unbound", load: () => import("./unbound.ts") },
  { id: "radicalred", name: "Radical Red", load: () => import("./radicalred.ts") },
  { id: "emeraldkaizo", name: "Emerald Kaizo", load: () => import("./emeraldkaizo.ts") },
  { id: "platinumkaizo", name: "Platinum Kaizo", load: () => import("./platinumkaizo.ts") },
  { id: "renegadeplatinum", name: "Renegade Platinum", load: () => import("./renegadeplatinum.ts") },
];

export const DEFAULT_GAME = "inclement";
const LAST_KEY = "cubed-calcs.game";

/** The game to show: ?game=… in the address, else the last one picked, else Inclement. */
export function pickGame(): GameEntry {
  const byId = (id: string | null) => GAMES.find((g) => g.id === id);
  const fromUrl = byId(new URLSearchParams(location.search).get("game"));
  let last: string | null = null;
  try { last = localStorage.getItem(LAST_KEY); } catch { /* storage off */ }
  const g = fromUrl ?? byId(last) ?? byId(DEFAULT_GAME)!;
  try { localStorage.setItem(LAST_KEY, g.id); } catch { /* storage off */ }
  return g;
}

/** The address of another game's calc (the hash, a NuzDiary hand-off, is dropped). */
export function gameUrl(id: string): string {
  const u = new URL(location.href);
  u.hash = "";
  if (id === DEFAULT_GAME) u.searchParams.delete("game"); else u.searchParams.set("game", id);
  return u.toString();
}

/** Opens another game's calc. The choice is saved first: Inclement's address has no ?game=, so without it the page
 *  would reopen the last game picked. */
export function switchGame(id: string): void {
  try { localStorage.setItem(LAST_KEY, id); } catch { /* storage off */ }
  location.href = gameUrl(id);
}
