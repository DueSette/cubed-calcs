// The title at the top of the page: "Cubed Calcs" and the game being shown, which switches to another game's calc.
import { info } from "./game.ts";
import { GAMES, gameUrl } from "./games/registry.ts";

export function GameSwitcher() {
  return (
    <h1 className="game-switcher">
      <span className="brand">Cubed Calcs</span>
      <label className="game-pick" title="Switch to another game's calc">
        <select value={info.id} onChange={(e) => { location.href = gameUrl(e.target.value); }} aria-label="Game">
          {GAMES.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
        </select>
      </label>
    </h1>
  );
}
