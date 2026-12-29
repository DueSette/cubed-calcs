// Builds what the Emerald Kaizo AI port (src/games/emeraldkaizo/ai/) reads besides the shared game data:
//   data-source/generated/emeraldkaizo-ai/scripts.json
//     - the AI scripts of data/battle_ai_scripts.s as a list of primitive commands (our own reading of the
//       script macros: each macro is expanded into the interpreter commands it stands for), labels resolved to
//       command indexes and data tables to offsets in one byte stream;
//     - the script table (gBattleAI_ScriptsTable, one entry per AI flag bit);
//     - the numeric constants the port needs (moves, abilities, items, species, types, move effects, hold effects,
//       statuses...), from include/constants/*.h;
//     - gTypeEffectiveness (battle_main.c), in table order: the game applies it entry by entry, rounding each time.
// Reads data-source/emeraldkaizo/ (scripts/download-emeraldkaizo.sh). BUGFIX is not defined (config.h), so the
// vanilla script bugs stay in.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Defines, loadC, preprocess, stripComments } from "./lib/cparse.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SRC = join(ROOT, "data-source/emeraldkaizo");
const OUT = join(ROOT, "data-source/generated/emeraldkaizo-ai");
if (!existsSync(join(SRC, "data/battle_ai_scripts.s"))) {
  console.error("Emerald Kaizo sources missing: run sh scripts/download-emeraldkaizo.sh");
  process.exit(1);
}

// battle_main.h isn't in the download: the type table's markers and multipliers, as pret defines them.
const defines = new Defines({
  TRUE: "1", FALSE: "0", TYPE_FORESIGHT: "0xFE", TYPE_ENDTABLE: "0xFF",
  TYPE_MUL_NO_EFFECT: "0", TYPE_MUL_NOT_EFFECTIVE: "5", TYPE_MUL_NORMAL: "10", TYPE_MUL_SUPER_EFFECTIVE: "20",
});
loadC(join(SRC, "include/config.h"), defines);
for (const h of [
  "global", "pokemon", "moves", "abilities", "species", "items", "hold_effects", "battle_move_effects", "battle",
  "battle_ai", "item_effects", "trainers", "opponents",
]) {
  const p = join(SRC, `include/constants/${h}.h`);
  if (existsSync(p)) loadC(p, defines);
}
if (defines.has("BUGFIX")) console.warn("warning: BUGFIX is defined; the port expects vanilla behaviour");

// ---------- Script commands ----------
// Argument kinds: b = byte, h = halfword, w = word, p = code label, d = data label.
const CMDS = {
  if_random_less_than: "bp", if_random_greater_than: "bp", if_random_equal: "bp", if_random_not_equal: "bp",
  score: "b",
  if_hp_less_than: "bbp", if_hp_more_than: "bbp", if_hp_equal: "bbp", if_hp_not_equal: "bbp",
  if_status: "bwp", if_not_status: "bwp", if_status2: "bwp", if_not_status2: "bwp", if_status3: "bwp",
  if_not_status3: "bwp", if_side_affecting: "bwp", if_not_side_affecting: "bwp",
  if_less_than: "bp", if_more_than: "bp", if_equal: "bp", if_not_equal: "bp",
  if_less_than_ptr: "dp", if_more_than_ptr: "dp", if_equal_ptr: "dp", if_not_equal_ptr: "dp",
  if_move: "hp", if_not_move: "hp",
  if_in_bytes: "dp", if_not_in_bytes: "dp", if_in_hwords: "dp", if_not_in_hwords: "dp",
  if_user_has_attacking_move: "p", if_user_has_no_attacking_moves: "p",
  get_turn_count: "", get_type: "b", get_considered_move_power: "", get_how_powerful_move_is: "",
  get_last_used_battler_move: "b", if_equal_: "bp", if_not_equal_: "bp", if_user_goes: "bp", if_user_doesnt_go: "bp",
  count_usable_party_mons: "b", get_considered_move: "", get_considered_move_effect: "", get_ability: "b",
  get_highest_type_effectiveness: "", if_type_effectiveness: "bp", if_status_in_party: "bwp",
  if_status_not_in_party: "bwp", get_weather: "", if_effect: "bp", if_not_effect: "bp",
  if_stat_level_less_than: "bbbp", if_stat_level_more_than: "bbbp", if_stat_level_equal: "bbbp",
  if_stat_level_not_equal: "bbbp", if_can_faint: "p", if_cant_faint: "p",
  if_has_move: "bhp", if_doesnt_have_move: "bhp", if_has_move_with_effect: "bbp", if_doesnt_have_move_with_effect: "bbp",
  if_any_move_disabled_or_encored: "bbp", if_curr_move_disabled_or_encored: "bp",
  flee: "", if_random_safari_flee: "p", watch: "",
  get_hold_effect: "b", get_gender: "b", is_first_turn_for: "b", get_stockpile_count: "b", is_double_battle: "",
  get_used_held_item: "b", get_move_type_from_result: "", get_move_power_from_result: "",
  get_move_effect_from_result: "", get_protect_count: "b",
  call: "p", goto: "p", end: "",
  if_level_cond: "bp", if_target_taunted: "p", if_target_not_taunted: "p", if_target_is_ally: "p",
  is_of_type: "bb", check_ability: "bb", if_flash_fired: "bp", if_holds_item: "bhp",
};

// The shorthand macros the scripts use, and the commands each one stands for.
const MACROS = {
  if_user_faster: ([d]) => [["if_user_goes", "0", d]],
  if_target_faster: ([d]) => [["if_user_goes", "1", d]],
  get_curr_move_type: () => [["get_type", "AI_TYPE_MOVE"]],
  get_user_type1: () => [["get_type", "AI_TYPE1_USER"]],
  get_user_type2: () => [["get_type", "AI_TYPE2_USER"]],
  get_target_type1: () => [["get_type", "AI_TYPE1_TARGET"]],
  get_target_type2: () => [["get_type", "AI_TYPE2_TARGET"]],
  get_last_used_bank_move: ([b]) => [["get_last_used_battler_move", b]],
  if_ability: ([b, a, d]) => [["check_ability", b, a], ["if_equal", "1", d]],
  if_no_ability: ([b, a, d]) => [["check_ability", b, a], ["if_equal", "0", d]],
  if_type: ([b, t, d]) => [["is_of_type", b, t], ["if_equal", "1", d]],
  if_no_type: ([b, t, d]) => [["is_of_type", b, t], ["if_equal", "0", d]],
  if_any_move_disabled: ([b, d]) => [["if_any_move_disabled_or_encored", b, "0", d]],
  if_any_move_encored: ([b, d]) => [["if_any_move_disabled_or_encored", b, "1", d]],
  if_double_battle: ([d]) => [["is_double_battle"], ["if_equal", "1", d]],
  if_not_double_battle: ([d]) => [["is_double_battle"], ["if_equal", "0", d]],
};

const raw = readFileSync(join(SRC, "data/battle_ai_scripts.s"), "utf8")
  .split(/\r?\n/)
  .map((l) => l.replace(/@.*$/, "")) // assembler comments
  .join("\n");
const lines = preprocess(stripComments(raw), defines).split("\n");

const evalNum = (expr) => {
  const v = defines.eval(expr);
  if (Number.isNaN(v)) throw new Error(`can't evaluate "${expr}"`);
  return v;
};

const code = []; // { op, args, line }
const data = []; // bytes
const codeLabels = new Map();
const dataLabels = new Map();
const pendingLabels = []; // labels waiting for the next code or data item
let tableLabels = null; // gBattleAI_ScriptsTable entries
let inTable = false;

function bindLabels(kind) {
  for (const l of pendingLabels) (kind === "code" ? codeLabels : dataLabels).set(l, kind === "code" ? code.length : data.length);
  pendingLabels.length = 0;
}

lines.forEach((text, n) => {
  let line = text.trim();
  if (!line) return;
  const lm = line.match(/^([A-Za-z_]\w*)::?\s*(.*)$/);
  if (lm) {
    if (lm[1] === "gBattleAI_ScriptsTable") { inTable = true; tableLabels = []; }
    else { inTable = false; pendingLabels.push(lm[1]); }
    line = lm[2].trim();
    if (!line) return;
  }
  const [word, ...restParts] = line.split(/\s+/);
  const rest = restParts.join(" ");
  if (word.startsWith(".")) {
    if (word === ".4byte" && inTable) { tableLabels.push(rest.trim()); return; }
    if (word === ".byte" || word === ".2byte") {
      bindLabels("data");
      for (const v of rest.split(",")) {
        const x = evalNum(v);
        if (word === ".byte") data.push(x & 0xff);
        else data.push(x & 0xff, (x >> 8) & 0xff);
      }
    }
    return; // .include, .section, .align
  }
  inTable = false;
  const args = rest ? rest.split(",").map((s) => s.trim()) : [];
  const expanded = MACROS[word] ? MACROS[word](args) : [[word, ...args]];
  bindLabels("code");
  for (const [op, ...a] of expanded) {
    if (!(op in CMDS)) throw new Error(`line ${n + 1}: unknown command ${op}`);
    if (a.length !== CMDS[op].length) throw new Error(`line ${n + 1}: ${op} takes ${CMDS[op].length} arguments`);
    code.push({ op, args: a, kinds: CMDS[op], line: n + 1 });
  }
});
bindLabels("code");

// Resolve arguments: numbers truncated to their field size (as the assembler stores them), labels to indexes.
for (const c of code) {
  c.args = c.args.map((a, i) => {
    switch (c.kinds[i]) {
      case "b": return evalNum(a) & 0xff;
      case "h": return evalNum(a) & 0xffff;
      case "w": return evalNum(a) >>> 0;
      case "p": {
        if (!codeLabels.has(a)) throw new Error(`line ${c.line}: unknown code label ${a}`);
        return codeLabels.get(a);
      }
      case "d": {
        if (!dataLabels.has(a)) throw new Error(`line ${c.line}: unknown data label ${a}`);
        return dataLabels.get(a);
      }
      default: throw new Error("bad kind");
    }
  });
  delete c.kinds;
}
const table = tableLabels.map((l) => {
  if (!codeLabels.has(l)) throw new Error(`script table: unknown label ${l}`);
  return codeLabels.get(l);
});
if (table.length !== 32) throw new Error(`script table has ${table.length} entries`);

// ---------- Constants ----------
const PREFIXES = [
  "MOVE_", "ABILITY_", "ITEM_", "SPECIES_", "TYPE_", "EFFECT_", "HOLD_EFFECT_", "STATUS1_", "STATUS2_", "STATUS3_",
  "SIDE_STATUS_", "B_WEATHER_", "BATTLE_TYPE_", "STAT_", "AI_SCRIPT_", "ITEM0_", "ITEM1_", "ITEM2_", "ITEM3_",
  "ITEM4_", "ITEM5_", "MOVE_RESULT_", "MON_", "AI_ITEM_",
];
const constants = {};
for (const name of defines.values.keys()) {
  if (!PREFIXES.some((p) => name.startsWith(p))) continue;
  const v = defines.eval(name);
  if (Number.isFinite(v)) constants[name] = v;
}
for (const k of ["DEFAULT_STAT_STAGE", "MAX_STAT_STAGE", "MIN_STAT_STAGE", "NUM_BATTLE_STATS", "MAX_MON_MOVES", "PARTY_SIZE", "MAX_TRAINER_ITEMS"]) {
  const v = defines.eval(k);
  if (Number.isFinite(v)) constants[k] = v;
}

// ---------- gTypeEffectiveness ----------
const mainSrc = stripComments(readFileSync(join(SRC, "src/battle_main.c"), "utf8"));
const tm = mainSrc.match(/gTypeEffectiveness\s*\[\s*\d*\s*\]\s*=\s*\{([\s\S]*?)\};/);
if (!tm) throw new Error("gTypeEffectiveness not found");
const typeEffectiveness = tm[1].split(",").map((s) => s.trim()).filter(Boolean).map(evalNum);
if (typeEffectiveness.length % 3 !== 0) throw new Error("gTypeEffectiveness length");

mkdirSync(OUT, { recursive: true });
const commit = existsSync(join(SRC, "COMMIT")) ? readFileSync(join(SRC, "COMMIT"), "utf8").trim() : "";
writeFileSync(join(OUT, "scripts.json"), JSON.stringify({
  commit,
  table,
  code: code.map(({ op, args }) => [op, ...args]),
  data,
  labels: Object.fromEntries(codeLabels),
  constants,
  typeEffectiveness,
}));
console.log(`emeraldkaizo-ai: ${code.length} commands, ${codeLabels.size} labels, ${data.length} data bytes, ${Object.keys(constants).length} constants`);
