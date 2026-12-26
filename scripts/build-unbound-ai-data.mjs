// Builds what the Unbound AI port (src/games/unbound/ai/) reads besides the shared game data:
//   data-source/generated/unbound-ai/constants.json  numeric #defines and enum values from CFRU's headers
//   data-source/generated/unbound-ai/tables.json     CFRU's lists of moves / abilities / species / move effects
// Reads data-source/unbound/cfru/ (scripts/download-unbound.sh). Everything is built as if UNBOUND is defined, with
// the switches of src/config.h. Ids that the port keeps as strings (moves, abilities, items, species, move effects,
// hold effects, types) are left out of constants.json.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Defines, loadC, parseTables, stripComments } from "./lib/cparse.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SRC = join(ROOT, "data-source/unbound/cfru");
const OUT = join(ROOT, "data-source/generated/unbound-ai");
if (!existsSync(join(SRC, "include/battle.h"))) {
  console.error("CFRU sources missing: run sh scripts/download-unbound.sh");
  process.exit(1);
}

// UNBOUND is defined by Unbound's build. VAR_GAME_DIFFICULTY is Unbound's own var (not in CFRU's config.h); the
// value is a placeholder: the port reads the difficulty from its state, never from a var number.
const defines = new Defines({ UNBOUND: "1", VAR_GAME_DIFFICULTY: "0x5100" });

const HEADERS = [
  "src/config.h",
  "include/global.h",
  "include/constants/pokemon.h",
  "include/constants/moves.h",
  "include/constants/abilities.h",
  "include/constants/species.h",
  "include/constants/items.h",
  "include/constants/hold_effects.h",
  "include/constants/battle_move_effects.h",
  "include/constants/battle.h",
  "include/constants/battle_ai.h",
  "include/constants/item_effects.h",
  "include/constants/trainers.h",
  "include/constants/trainer_classes.h",
  "include/constants/flags.h",
  "include/constants/vars.h",
  "include/constants/field_weather.h",
  "include/pokemon.h",
  "include/battle.h",
  "include/battle_util.h",
  "include/battle_controllers.h",
  "include/battle_ai_switch_items.h",
  "src/defines.h",
  "src/defines_battle.h",
  ...[
    "ai_util", "ai_advanced", "ai_master", "ai_switching", "ai_scripts", "battle_util", "damage_calc", "dynamax",
    "mega", "battle_controller_opponent", "battle_start_turn_start", "end_turn", "switching", "set_z_effect",
    "item", "frontier", "multi", "general_bs_commands", "battle_script_util", "stat_buffs", "accuracy_calc",
    "ability_util", "battle_terrain", "util", "move_tables", "ability_tables", "species_tables", "z_move_effects",
  ].map((f) => `include/new/${f}.h`),
];

const enums = new Map(); // name -> value
/** Reads `enum [Name] { A, B = 3, C }` blocks (after preprocessing). */
function readEnums(src) {
  for (const m of src.matchAll(/\benum\s*\w*\s*\{([^}]*)\}/g)) {
    let next = 0;
    for (const raw of m[1].split(",")) {
      const item = raw.trim();
      if (!item) continue;
      const em = item.match(/^(\w+)\s*(?:=\s*(.+))?$/s);
      if (!em) continue;
      if (em[2] !== undefined) {
        const v = defines.eval(em[2].replace(/\b\w+\b/g, (w) => (enums.has(w) ? String(enums.get(w)) : w)));
        if (!Number.isFinite(v)) continue;
        next = v;
      }
      enums.set(em[1], next);
      defines.define(em[1], String(next));
      next++;
    }
  }
}
for (const h of HEADERS) {
  const p = join(SRC, h);
  if (!existsSync(p)) {
    console.warn("missing header", h);
    continue;
  }
  readEnums(loadC(p, defines));
}

// Kept as strings by the port (see src/games/unbound/ai/PORTING.md), so left out here.
const STRING_IDS = /^(MOVE_(?!TARGET_|RESULT_|EFFECT_|LIMITATION_|PREDICTION_)|ABILITY_|ITEM_(?!\d)|ITEM_EFFECT_|SPECIES_|EFFECT_|TYPE_(?!MUL_|FORESIGHT|ENDTABLE|NAME_)|NATURE_(?!QUIRKY$)|TRAINER_PIC_|TRAINER_CLASS_NAME_)/;
const SKIP = /^(GUARD_|ANIM_|SE_|MUS_|BG_|OBJ_|GFX_|WIN_|REG_|DISPCNT_|BLDCNT_|CPU_|DMA_|INTR_|KEY_|SOUND_|PALETTE_|uBYTE|IS_EVEN|IS_ODD|unusedArg|asm)/;
const constants = {};
for (const name of [...defines.values.keys()].sort()) {
  if (STRING_IDS.test(name) || SKIP.test(name)) continue;
  const raw = defines.values.get(name);
  if (/^"/.test(raw ?? "")) continue;
  const v = defines.eval(name);
  // Bit masks are unsigned in the C (u32): 1 << 31 reads as 0x80000000, not a negative number.
  if (Number.isFinite(v) && Number.isInteger(v)) constants[name] = v < 0 && /<<|0x[89a-fA-F]\w{7}/.test(raw) ? v >>> 0 : v;
}
// Hold-effect numbers are needed for the few places the C does arithmetic on them (none known) - not exported.

// ---------- Tables ----------

const readJson = (p) => JSON.parse(readFileSync(join(SRC, p), "utf8"));
const tables = {
  /** gSpecialMoveFlags[move].gX: move lists (assembly/data/move_tables.json). */
  moveTables: readJson("assembly/data/move_tables.json"),
  /** gSpecialAbilityFlags[ability].gX */
  abilityTables: readJson("assembly/data/ability_tables.json"),
  /** gSpecialSpeciesFlags[species].x */
  speciesTables: readJson("assembly/data/species_tables.json"),
};

// u8 lists of move effects ending in 0xFF (assembly/data/move_effect_table.s): gStatLoweringMoveEffects...
{
  const s = readFileSync(join(SRC, "assembly/data/move_effect_table.s"), "utf8").replace(/@.*$/gm, "");
  const effectLists = {};
  let cur = null;
  for (const line of s.split("\n")) {
    const lab = line.match(/^\s*(g\w+):/);
    if (lab) {
      cur = lab[1];
      effectLists[cur] = [];
      continue;
    }
    const b = line.match(/^\s*\.(?:byte|hword)\s+(.+)$/);
    if (b && cur) {
      for (const tok of b[1].split(",").map((t) => t.trim())) {
        if (!tok) continue;
        if (/^(0xFF|0xFFFF|255|EOT|MOVE_EFFECT_TABLES_TERMIN|TABLE_END)$/i.test(tok)) {
          cur = null;
          break;
        }
        effectLists[cur].push(tok);
      }
    }
  }
  tables.moveEffectLists = effectLists;
}

// gAbilityRatings (src/ability_battle_effects.c): [ABILITY_X] = rating.
{
  const s = stripComments(readFileSync(join(SRC, "src/ability_battle_effects.c"), "utf8"));
  const m = s.match(/gAbilityRatings\s*\[[^\]]*\]\s*=\s*\{([\s\S]*?)\};/);
  const ratings = {};
  if (m) for (const e of m[1].matchAll(/\[\s*(ABILITY_\w+)\s*\]\s*=\s*(-?\d+)/g)) ratings[e[1]] = Number(e[2]);
  tables.abilityRatings = ratings;
}

// Ids the port keeps as strings, by number (moves, abilities, items, species), and aliases (a constant defined as
// another constant: ABILITY_EVAPORATE is ABILITY_STORMDRAIN's slot) mapped to the canonical name the data uses.
{
  const ids = { moves: {}, abilities: {}, items: {}, species: {} };
  const aliases = {};
  const groups = [["MOVE_", "moves"], ["ABILITY_", "abilities"], ["ITEM_", "items"], ["SPECIES_", "species"]];
  const skip = /^(MOVE_TARGET_|MOVE_RESULT_|MOVE_EFFECT_|MOVE_LIMITATION_|MOVE_PREDICTION_|ITEM_EFFECT_|ITEM\d|ITEMS_COUNT|ITEM_TABLES_TERMIN|ABILITIES_COUNT)/;
  for (const [name, raw] of defines.values) {
    const g = groups.find(([p]) => name.startsWith(p));
    if (!g || skip.test(name)) continue;
    const v = defines.eval(name);
    if (!Number.isInteger(v) || v < 0) continue;
    const target = (raw ?? "").trim().replace(/^\((.*)\)$/, "$1");
    if (/^[A-Z][A-Z0-9_]+$/.test(target) && target.startsWith(g[0])) aliases[name] = target;
    else ids[g[1]][name] ??= v;
  }
  // Resolve alias chains.
  for (const k of Object.keys(aliases)) {
    let t = aliases[k];
    while (aliases[t]) t = aliases[t];
    aliases[k] = t;
  }
  tables.ids = ids;
  tables.aliases = aliases;
}

// Per move: z_move_power, z_move_effect (number), and the Max Move power (gDynamaxMovePowers). Z-Moves and Max Moves
// themselves (FIRST_Z_MOVE and up) aren't in the shared move data, so their whole entry is kept here.
{
  const t = parseTables(loadC(join(SRC, "src/Tables/battle_moves.c"), defines));
  const firstZ = defines.eval("FIRST_Z_MOVE");
  const n = (v, d = 0) => (v === undefined ? d : typeof v === "number" ? v : defines.eval(String(v)));
  const extra = {};
  for (const [k, m] of Object.entries(t.gBattleMoves)) {
    const e = { zPower: n(m.z_move_power), zEffect: n(m.z_move_effect), maxPower: n(t.gDynamaxMovePowers?.[k]) };
    if (defines.eval(k) >= firstZ) {
      Object.assign(e, {
        effect: m.effect ?? "EFFECT_HIT", power: n(m.power), type: m.type ?? "TYPE_NORMAL", accuracy: n(m.accuracy),
        pp: n(m.pp), secondaryEffectChance: n(m.secondaryEffectChance), target: m.target ?? "MOVE_TARGET_SELECTED",
        priority: n(m.priority), flags: n(m.flags), split: m.split ?? "SPLIT_PHYSICAL",
      });
    }
    extra[k] = e;
  }
  tables.moveExtra = extra;
}

// gFlingTable (src/Tables/item_tables.c): [ITEM_X] = {power, MOVE_EFFECT_X}; items not listed have power 30? no: 0
{
  const t = parseTables(loadC(join(SRC, "src/Tables/item_tables.c"), defines));
  const fling = {};
  for (const [k, v] of Object.entries(t.gFlingTable ?? {})) {
    const [power, effect] = Array.isArray(v) ? v : [v.power, v.effect];
    fling[k] = [Number(defines.eval(String(power))), Number(defines.eval(String(effect ?? 0)))];
  }
  tables.flingTable = fling;
}

mkdirSync(OUT, { recursive: true });
writeFileSync(join(OUT, "constants.json"), JSON.stringify(constants, null, 1) + "\n");
writeFileSync(join(OUT, "tables.json"), JSON.stringify(tables) + "\n");
console.log(
  `unbound-ai: ${Object.keys(constants).length} constants, ${Object.keys(tables.moveTables).length} move lists, ` +
    `${Object.keys(tables.moveEffectLists).length} move-effect lists, ${Object.keys(tables.abilityRatings).length} ability ratings`,
);
