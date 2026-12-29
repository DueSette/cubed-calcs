// The "How it works" panel behind the ⓘ button: the controls every game shares, then the game's own rules and AI
// (src/info/<game>.tsx, each describing that game's port).

import { lazy, Suspense, useEffect, useState } from "react";
import { game } from "./game.ts";
import { Section } from "./info/Section.tsx";

const GAME_INFO: Record<string, ReturnType<typeof lazy>> = {
  inclement: lazy(() => import("./info/inclement.tsx").then((m) => ({ default: m.InclementInfo }))),
  unbound: lazy(() => import("./info/cfru.tsx").then((m) => ({ default: m.UnboundInfo }))),
  radicalred: lazy(() => import("./info/cfru.tsx").then((m) => ({ default: m.RadicalRedInfo }))),
  platinumkaizo: lazy(() => import("./info/platinumkaizo.tsx").then((m) => ({ default: m.PlatinumKaizoInfo }))),
  renegadeplatinum: lazy(() => import("./info/renegadeplatinum.tsx").then((m) => ({ default: m.RenegadePlatinumInfo }))),
  emeraldkaizo: lazy(() => import("./info/emeraldkaizo.tsx").then((m) => ({ default: m.EmeraldKaizoInfo }))),
};

export function InfoButton() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);
  return (
    <>
      <button className="info-btn" onClick={() => setOpen(true)} title="How it works" aria-label="How it works">i</button>
      {open && (
        <div className="info-backdrop" onClick={() => setOpen(false)}>
          <div className="info-modal" role="dialog" aria-label="How it works" onClick={(e) => e.stopPropagation()}>
            <div className="info-head">
              <h2>How it works</h2>
              <button className="icon" onClick={() => setOpen(false)} aria-label="Close">×</button>
            </div>
            <InfoContent />
          </div>
        </div>
      )}
    </>
  );
}

function InfoContent() {
  const GameInfo = GAME_INFO[game.info.id];
  return (
    <div className="info-body">
      <Section title="The calc">
        <ul>
          <li><b>Moves at the top</b>: each move's damage as % of the target's HP. Click one for the full result: the damage
            range, every possible roll, and how many hits it takes to KO, counting entry hazards and end-of-turn damage
            (weather, status, Leftovers...).</li>
          <li><b>Moves first / second</b>: compares Speed in battle, with abilities (Swift Swim, Chlorophyll...), boosts,
            items, Tailwind, paralysis and Trick Room. It only applies to moves of the same priority. The Speed row shows
            the stat and, when something changes it, the Speed in battle (e.g. 119 → 297).</li>
          <li><b>Level cap</b>: trainers whose levels scale follow it, and it follows the highest level in your planning
            area by itself (you can type it too). Changing it updates the loaded trainer's Pokémon. <b>Level up to Lv…</b>
            next to your Pokémon's level sets it to the cap. <b>+ / −</b> next to a stat change its stage one step.</li>
          <li><b>HP</b>: type the HP value or the percentage. <b>Item / Ability On-Off</b>: Off keeps it selected but ignores
            it (a used berry, Knock Off, Gastro Acid). <b>Mega Evolve</b> (games with Megas): switches form in place, keeping the build.</li>
          <li><b>Swapping places</b> (doubles): drag one of the two Pokémon at the top of a panel onto the other to swap
            slots A and B. The AI judges switches against the Pokémon across from each slot, so positions matter.</li>
          <li><b>Debug string</b>: the faint <code>{"{}"}</code> button next to this one copies the whole board (both sides,
            field, trainer, planning area and the AI's exact input) as one string to send with a bug report.</li>
          <li><b>Trainer search</b>: type a name, class or id, or a Pokémon (e.g. "aggron") to find the trainers who use
            it. Name matches come first; trainers found by Pokémon show which of their Pokémon matched. Works in the
            Partner trainer search too.</li>
          <li><b>Trainers by area</b>: type an area ("magma hideout", "route 110", "rustboro gym") to list its
            trainers in the order you walk into them, worked out from the game's maps: distance from the side you
            enter from, with the gym leader last. A trainer in an area gets <b>‹ ›</b> arrows to load the one before or
            after it on the way. There are none past the area's first and last trainer, or for trainers met elsewhere
            (rematches, the Battle Frontier). Your rival has a version for each starter (and May or Brendan in the Emerald-based games): the arrows land on
            yours, and area lists show it first. Your starter comes from your box (when it holds one starter line), May
            or Brendan from the last rival you picked in the search or that NuzDiary sent.</li>
          <li><b>Encored</b>: pick the move it's locked into. Its other moves are struck through, the AI only picks
            that move (or switches: see below), and it won't try Encore on a Pokémon that's already Encored.</li>
          <li><b>⊘ next to a move</b>: marks it disabled (Disable, Cursed Body). It's struck through and the AI won't
            pick it (or, on your side, knows you can't use it). One move at a time, as in the game: marking another moves it.</li>
          <li><b>Opponent's team</b> (bottom of its panel): click a Pokémon to send it out; <b>KO</b> or right-click
            marks it fainted, so the AI won't switch to it or send it in. Click the opponent's sprite at the top when it
            faints to pick who replaced it. In the AI panel you can also click a "Switch to..." row or the "next in"
            Pokémon. A Pokémon that switches out keeps its HP and status for when it comes back.</li>
          <li><b>Saved Pokémon</b>: drag Pokémon (or double-click them) from <b>All Pokémon</b> into <b>Planning</b>,
            wherever they are in the game. The planning area is what the AI sees as your party (the first 6) and sets the
            level cap. Drag one out, or click its ×, to take it out; drop one on the <b>Graveyard</b> to mark it dead.
            Click any of them to put it on the field; edits save back. Fill it from a Showdown export{game.readSave ? ", your save file" : ""}{game.info.id === "inclement" ? " or a NuzDiary link" : ""}. <b>Best defenders</b> sorts All Pokémon by the most damage the enemy on display would
            do to each one (badge: % of its HP), rated at the level cap and evolved as it would be by then (level
            evolutions up to the cap; stones, friendship and trades assumed; branching lines like Eevee stay as they are).</li>
        </ul>
      </Section>
      {GameInfo && <Suspense fallback={<p className="muted">Loading…</p>}><GameInfo /></Suspense>}
    </div>
  );
}
