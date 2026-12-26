# Pokémon Unbound in Cubed Calcs

Pokémon Unbound (by Skeli) runs on **Complete Fire Red Upgrade** (CFRU, Skeli789/Complete-Fire-Red-Upgrade) with
**Dynamic Pokémon Expansion** (DPE, Skeli789/Dynamic-Pokemon-Expansion, its `Unbound` branch). Both are public; the
game's own source is not. CFRU's code has `#ifdef UNBOUND` blocks: build every rule **as if `UNBOUND` is defined**
(and the other switches in `src/config.h` / `include/config.h` as they are set there).

Sources (git-ignored, fetched by `scripts/download-unbound.sh`, pinned commits):

- `data-source/unbound/cfru/` — CFRU @ b637a27: battle code (`src/damage_calc.c`, `src/battle_util.c`,
  `src/ability_battle_effects.c`, `src/item_battle_effects.c`, `src/end_turn.c`, `src/switching.c`,
  `src/battle_start_turn_start.c`, `src/stat_buffs.c`, `src/build_pokemon.c` ...), the AI (`src/Battle_AI/*.c`),
  move data (`src/Tables/battle_moves.c`), type chart (`src/Tables/type_tables.h`), constants (`include/constants/*`),
  names (`strings/*.string`).
- `data-source/unbound/dpe/` — DPE @ fe058e0 (Unbound branch): `src/Base_Stats.c`, `src/Learnsets.c`,
  `src/Egg_Moves.c`, `src/Evolution Table.c`, `src/Pokedex_Data_Table.c` (weights), `strings/Pokemon_Name_Table.string`.
- `data-source/unbound/trainers/*.xlsx` — the community "Pokémon Unbound 2.1.1.1 Trainers Documentation" (by Gale
  Emm and others): `insane.xlsx`, `expert.xlsx`, `difficult.xlsx` (bosses, one sheet per group: Gym Leaders, Pokemon
  League, Rival, Team Shadow Bosses...), `regular.xlsx` (regular trainers). These are the only source of Unbound's
  trainer teams (they're in the ROM, not in CFRU).

## Rules (same as the Inclement port)

- Neither repo has a licence: **take the rules, write our own code.** Don't paste C text or C comments; write short
  comments in your own words. Keep the game's conditions, order, arithmetic and bugs; mark quirks with `// Quirk:`.
- No ROMs, saves or game art in the repo. Never commit (the user commits). Don't edit files outside your own area.
- Keys are the source's constant names: `SPECIES_CHARIZARD`, `MOVE_FLAMETHROWER`, `ABILITY_BLAZE`, `ITEM_LEFTOVERS`,
  `EFFECT_HIT`. Types are names (`TYPE_FIRE` → `"Fire"`).
- **Hold effects:** CFRU calls them `ITEM_EFFECT_X` (`include/constants/hold_effects.h`). The data writes them as
  `HOLD_EFFECT_X` (same X), like Inclement, so the shared UI reads one naming. The engine compares against
  `HOLD_EFFECT_X`.

## Layout and owners

| Area | Files | Notes |
| --- | --- | --- |
| Data | `scripts/build-unbound-data.mjs` → `data-source/generated/unbound/*.json`; `src/data/unbound.ts` (loader, like `src/data/inclement.ts`) | Same JSON shapes as `src/data/types.ts`. May add **optional** fields to `src/data/types.ts`. Reuse `scripts/lib/cparse.mjs`. |
| Engine | `src/games/unbound/engine/*.ts` | Ports CFRU's damage, speed, stats, entry hazards and end-of-turn rules. Exports the **same functions and signatures** as `src/engine/` (`calculateDamage`, `battleSpeed`, `speedStat`, `koSummary`, `listText`, `entryHazardDamage`, `endOfTurn`, `calcStats`), using the shared types in `src/engine/battle.ts` (may add **optional** fields there) and returning `DamageResult` from `src/engine/damage.ts`. |
| AI | `src/games/unbound/ai/*.ts` | Ports `src/Battle_AI/*.c` and the controller code that drives it; a worker speaking `src/ai/worker.ts`'s protocol. Conventions in `src/games/unbound/ai/PORTING.md`. |
| Game module | `src/games/unbound.ts` | Wires the above into `Game` (`src/game.ts`). |

## Data notes

- `meta.json`: `{ source, commit, natures, natureStats, types }` (see `GameMeta` in `src/game.ts`).
- Trainers: one `Trainer` per team **and difficulty** (`difficulty: "insane" | "expert" | "difficult"`, and
  `"all"` for regular trainers, who are the same on every difficulty). Levels follow Unbound's scaling as
  `src/build_pokemon.c` does it (see `trainerMonLevel`).
- Items: CFRU doesn't hold the item table (it's in the ROM). Hold effects come from a hand-made table from item names
  to `HOLD_EFFECT_X` (+ parameter), checked against CFRU's uses (`ITEM_EFFECT_X` in the battle code).
