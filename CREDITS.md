# Credits and licences

Cubed Calcs (formerly Inclement Calc) is an unofficial, non-commercial fan tool with calculators for ROM hacks:
**Pokémon Inclement Emerald** and **Pokémon Unbound**.

## Inclement Emerald

- **Pokémon Inclement Emerald** by **BuffelSaft** (Buffel Saft).
  Source: <https://github.com/BuffelSaft/pokeemerald> (v1.13, commit `93e9673`).
  Thread, with the hack's own full credits: <https://www.pokecommunity.com/threads/457039>.
- Inclement Emerald is built on:
  - **pret/pokeemerald**, the Pokémon Emerald decompilation: <https://github.com/pret/pokeemerald>
  - **Rom Hacking Hideout's pokeemerald-expansion** (RHH): <https://github.com/rh-hideout/pokeemerald-expansion>

  Thanks to everyone who contributed to these projects.

### How this project uses the source

The Inclement Emerald repository has no licence file. This project therefore **copies no files and no code**
from it:

- The calculator's damage formula and AI are **our own TypeScript code**. It reimplements the hack's rules
  (formulas, conditions, odds), read from the source.
- Game data (species, moves, abilities, items, trainer teams) is **not stored in this repository**.
  `npm run data:download` fetches the source files to `data-source/` (git-ignored) on your own machine, and
  `npm run data:build` extracts the facts from them. The published page includes that extracted data so it can
  calculate.

If you are an author of one of these games or of the projects they build on and want something changed, credited
differently or removed, please open an issue.

## Pokémon Unbound

- **Pokémon Unbound** by **Skeli** (Skeli789).
- It runs on Skeli's **Complete Fire Red Upgrade**: <https://github.com/Skeli789/Complete-Fire-Red-Upgrade>
  (commit `b637a27`), and **Dynamic Pokémon Expansion**, its `Unbound` branch:
  <https://github.com/Skeli789/Dynamic-Pokemon-Expansion/tree/Unbound> (commit `fe058e0`).
- Trainer teams come from the community **Pokémon Unbound 2.1.1.1 Trainers Documentation** (by Gale Emm, with
  SevenK, Skeli and others), since the teams are in the game, not in those repositories.

Neither repository has a licence file, so, as for Inclement, this project copies no files and no code from them:
the damage formula and AI are our own code following the rules read from that source, and the data is extracted
on your machine (`scripts/download-unbound.sh`, `npm run data:unbound`) into the git-ignored `data-source/`.

## Pokémon Radical Red

- **Pokémon Radical Red** by **soupercell**. It runs on **Complete Fire Red Upgrade** (above), so it uses the same
  CFRU engine and AI port as Unbound, with Radical Red's differences switched on.
- Radical Red's data, trainer teams and the tables read from its ROM (move effects and odds, trainer AI flags) come
  from **rr-calc** by kvarflow: <https://github.com/kvarflow/rr-calc> (commit `b40777d`), **MIT licence**
  (Copyright (c) its authors; the licence text is downloaded with the data to `data-source/radicalred/LICENSE`). rr-calc
  builds on the Radical Red damage calc (<https://github.com/RadicalRedShowdown/damage-calc>, MIT) and the
  community Radical Red 4.1 Normal and Hardcore boss documents.
- Where Radical Red's damage and AI differ from CFRU, we follow rr-calc's code and notes, which it says it checked
  against the game's ROM. The data is downloaded and built on your machine (`scripts/download-radicalred.sh`,
  `npm run data:radicalred`) into the git-ignored `data-source/`.

## Pokémon Emerald Kaizo

- **Pokémon Emerald Kaizo** by **SinisterHoodedFigure**:
  <https://www.pokecommunity.com/threads/pokemon-emerald-kaizo.395830/>.
- Its data, battle code and AI scripts come from **Pokemon-Emerald-Kaizo**, Emerald Kaizo 1.1 rebuilt on pret's
  pokeemerald decompilation by **Anastarawneh** (with CreamElDudJafar, CyanSixFour and others):
  <https://github.com/CreamElDudJafar/Pokemon-Emerald-Kaizo> (commit `967905d`), and **pret**'s
  <https://github.com/pret/pokeemerald>.

That repository has no licence, so, as for Inclement, this project copies no files and no code from it: the Gen 3
damage formula and the AI script interpreter are our own code following the rules read from that source, and the data
is extracted on your machine (`scripts/download-emeraldkaizo.sh`, `npm run data:emeraldkaizo`) into the git-ignored
`data-source/`.

## Pokémon Platinum Kaizo

- **Pokémon Platinum Kaizo** by **SinisterHoodedFigure** and **Mr. Keating**; its official documentation (Google
  Sheets, by them and their community) gives each trainer's location and notes.
- **PKCalc** by **MarcinInDisguise** (MIT, based on Smogon's damage calculator by Honko and contributors): every
  trainer's sets and the hack's species, move, item and ability tables: <https://github.com/MarcinInDisguise/PKCalc>
  (commit `c7a408e`).
- **kaizo-battle-planner** by **Deriohig** (MIT): its notes on how the hack's ROM differs from vanilla Platinum (the AI
  script fix, the 96 changed move effects, the engine changes) and parts of its Gen 4 code, credited where used:
  <https://github.com/Deriohig/kaizo-battle-planner> (commit `35c050a`).
- **pret/pokeplatinum** (<https://github.com/pret/pokeplatinum>, commit `458f659`): vanilla Platinum's trainer AI script,
  read at build time and run by our own interpreter, and the rules of its battle code. It has no licence, so no code is
  copied from it.

The data is downloaded and built on your machine (`scripts/download-platinumkaizo.sh`, `npm run data:platinumkaizo`)
into the git-ignored `data-source/`.

## Pokémon Renegade Platinum

- **Pokémon Renegade Platinum** by **Drayano** (v1.3.0 Complete), and its official documentation, read as HTML from
  KewaunC's copy: <https://github.com/KewaunC/Renegade-Platinum-Documentation> (commit `e335a25`): trainer areas and
  order, and the natures and abilities used to check ours.
- **renegade-platinum-decomp** by **Scrapper38-alt**, a reconstruction of the hack's source on pret/pokeplatinum whose
  trainer, Pokémon and move data match the ROM: <https://github.com/Scrapper38-alt/renegade-platinum-decomp>
  (commit `1fc0685`). It has no licence, so we read facts from it and copy no code.
- The engine and AI are Platinum Kaizo's (above), run with vanilla Platinum's AI script from the reconstruction.

The data is downloaded and built on your machine (`scripts/download-renegadeplatinum.sh`,
`npm run data:renegadeplatinum`) into the git-ignored `data-source/`.

## Code

- This project's code: MIT licence, see [LICENSE](LICENSE).
- Built with [React](https://react.dev) (MIT), [Vite](https://vite.dev) (MIT) and
  [TypeScript](https://www.typescriptlang.org) (Apache 2.0).
- No code from Smogon's damage calculator remains (it was used in an early draft and then removed).

## Artwork

The calculator shows no artwork, sprites or icons, and none is stored here. If sprites are added later, they
will be loaded at runtime from a source that allows it, credited here and on the page.

## Pokémon

Pokémon and all related names are trademarks of Nintendo, Game Freak, Creatures Inc. and The Pokémon Company.
This project is not affiliated with or endorsed by them. It contains no ROMs or game files and does not help
anyone obtain them.
