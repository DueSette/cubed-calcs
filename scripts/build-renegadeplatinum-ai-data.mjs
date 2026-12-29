// Builds what the Gen 4 AI port (src/games/platinumkaizo/ai/) reads for Renegade Platinum besides the shared game data:
// data-source/generated/renegadeplatinum-ai/script.json, compiled by scripts/lib/gen4-ai-script.mjs from the Renegade
// Platinum decomp (data-source/renegadeplatinum/decomp/, scripts/download-renegadeplatinum.sh): vanilla Platinum's
// trainer AI script, unfixed (no Dry Skin fix: Renegade Platinum keeps the vanilla bug). Copies no code: the script is
// data the AI interprets, the tables are numbers.
//
// The decomp is built on an older pret commit than the pokeplatinum Platinum Kaizo reads, so a few constants have
// older names there. The script is resolved against the decomp's own lists (so every number is the decomp's); ALIASES
// then adds today's pret names, which the port reads, for the same numbers. TYPE_MYSTERY's slot is TYPE_FAIRY in
// Renegade Platinum and gets no alias: the port reads the type from the data.

import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildGen4AiScript } from "./lib/gen4-ai-script.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SRC = join(ROOT, "data-source/renegadeplatinum/decomp");
if (!existsSync(join(SRC, "src/battle/trainer_ai/script.s"))) {
  console.error("Renegade Platinum sources missing: run sh scripts/download-renegadeplatinum.sh");
  process.exit(1);
}

/** Today's pret name → the decomp's name for the same constant. */
const ALIASES = {
  BATTLE_EFFECT_FAINT_SELF_HALVE_TARGET_DEFENSE: "BATTLE_EFFECT_HALVE_DEFENSE",
  BATTLE_EFFECT_MAGNITUDE: "BATTLE_EFFECT_PSYWAVE", // 126, Magnitude's: the decomp's name is wrong
  BATTLE_EFFECT_HIT_LAST_FAIL_IF_HIT: "BATTLE_EFFECT_HIT_LAST_WHIFF_IF_HIT",
  BATTLE_EFFECT_MAKE_SHARED_MOVES_UNUSABLE: "BATTLE_EFFECT_MAKE_SHARED_MOVES_UNUSEABLE",
  BATTLE_EFFECT_DEF_SP_DEF_UP: "BATTLE_EFFECT_DEF_SPD_UP",
  BATTLE_EFFECT_ATK_SPEED_UP: "BATTLE_EFFECT_ATK_SPD_UP",
  BATTLE_EFFECT_HEALING_WISH: "BATTLE_EFFECT_FAINT_AND_FULL_HEAL_NEXT_MON",
  BATTLE_EFFECT_DEF_SP_DEF_DOWN_HIT: "BATTLE_EFFECT_DEF_SPD_DOWN_HIT",
  BATTLE_EFFECT_SUPPRESS_ABILITY: "BATTLE_EFFECT_SUPRESS_ABILITY",
  BATTLE_EFFECT_JUDGMENT: "BATTLE_EFFECT_JUDGEMENT",
  BATTLE_EFFECT_LUNAR_DANCE: "BATTLE_EFFECT_FAINT_FULL_RESTORE_NEXT_MON",
};

// ---------- The type chart ----------
// The decomp keeps sTypeMatchupMultipliers in src/battle/type_matchups.inc, which the download doesn't fetch (add
// `src/battle/type_matchups\.inc` to scripts/download-renegadeplatinum.sh's list and this build reads it instead).
// Until then: vanilla Platinum's table, in its row order (pret's pokeplatinum battle_lib.c; Renegade Platinum's docs
// change no matchup but Fairy's: type-changes.html), with Fairy's Gen 6 matchups added before the Foresight marker.
// ASSUMED: where the hack put Fairy's rows. The order only matters for rounding (each row is applied in turn, truncating),
// for a Fairy dual type hit by a type with a row for its other type too, or a Fairy move on a dual type.
const N = "NORMAL", FI = "FIGHTING", FL = "FLYING", PO = "POISON", GR = "GROUND", RO = "ROCK", BU = "BUG", GH = "GHOST";
const ST = "STEEL", FA = "FAIRY", FR = "FIRE", WA = "WATER", GS = "GRASS", EL = "ELECTRIC", PS = "PSYCHIC", IC = "ICE";
const DR = "DRAGON", DA = "DARK";
const VANILLA_CHART = [
  [N, RO, 5], [N, ST, 5], [FR, FR, 5], [FR, WA, 5], [FR, GS, 20], [FR, IC, 20], [FR, BU, 20], [FR, RO, 5], [FR, DR, 5],
  [FR, ST, 20], [WA, FR, 20], [WA, WA, 5], [WA, GS, 5], [WA, GR, 20], [WA, RO, 20], [WA, DR, 5], [EL, WA, 20],
  [EL, EL, 5], [EL, GS, 5], [EL, GR, 0], [EL, FL, 20], [EL, DR, 5], [GS, FR, 5], [GS, WA, 20], [GS, GS, 5], [GS, PO, 5],
  [GS, GR, 20], [GS, FL, 5], [GS, BU, 5], [GS, RO, 20], [GS, DR, 5], [GS, ST, 5], [IC, WA, 5], [IC, GS, 20], [IC, IC, 5],
  [IC, GR, 20], [IC, FL, 20], [IC, DR, 20], [IC, ST, 5], [IC, FR, 5], [FI, N, 20], [FI, IC, 20], [FI, PO, 5], [FI, FL, 5],
  [FI, PS, 5], [FI, BU, 5], [FI, RO, 20], [FI, DA, 20], [FI, ST, 20], [PO, GS, 20], [PO, PO, 5], [PO, GR, 5], [PO, RO, 5],
  [PO, GH, 5], [PO, ST, 0], [GR, FR, 20], [GR, EL, 20], [GR, GS, 5], [GR, PO, 20], [GR, FL, 0], [GR, BU, 5], [GR, RO, 20],
  [GR, ST, 20], [FL, EL, 5], [FL, GS, 20], [FL, FI, 20], [FL, BU, 20], [FL, RO, 5], [FL, ST, 5], [PS, FI, 20], [PS, PO, 20],
  [PS, PS, 5], [PS, DA, 0], [PS, ST, 5], [BU, FR, 5], [BU, GS, 20], [BU, FI, 5], [BU, PO, 5], [BU, FL, 5], [BU, PS, 20],
  [BU, GH, 5], [BU, DA, 20], [BU, ST, 5], [RO, FR, 20], [RO, IC, 20], [RO, FI, 5], [RO, GR, 5], [RO, FL, 20], [RO, BU, 20],
  [RO, ST, 5], [GH, N, 0], [GH, PS, 20], [GH, DA, 5], [GH, ST, 5], [GH, GH, 20], [DR, DR, 20], [DR, ST, 5], [DA, FI, 5],
  [DA, PS, 20], [DA, GH, 20], [DA, DA, 5], [DA, ST, 5], [ST, FR, 5], [ST, WA, 5], [ST, EL, 5], [ST, IC, 20], [ST, RO, 20],
  [ST, ST, 5],
];
const FAIRY_ROWS = [
  [FA, FI, 20], [FA, DR, 20], [FA, DA, 20], [FA, FR, 5], [FA, PO, 5], [FA, ST, 5],
  [FI, FA, 5], [BU, FA, 5], [DA, FA, 5], [DR, FA, 0], [PO, FA, 20], [ST, FA, 20],
];
const typeChartFallback = (evalNum) => [
  ...[...VANILLA_CHART, ...FAIRY_ROWS].map(([a, d, m]) => [evalNum(`TYPE_${a}`), evalNum(`TYPE_${d}`), m]),
  [0xfe, 0xfe, 0], [evalNum("TYPE_NORMAL"), evalNum("TYPE_GHOST"), 0], [evalNum("TYPE_FIGHTING"), evalNum("TYPE_GHOST"), 0],
  [0xff, 0xff, 0],
];

buildGen4AiScript({
  name: "renegadeplatinum-ai",
  src: SRC,
  out: join(ROOT, "data-source/generated/renegadeplatinum-ai"),
  drySkinFix: false,
  aliases: ALIASES,
  typeChartFallback,
});
