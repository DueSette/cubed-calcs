// Compiles a Pokémon Platinum trainer AI script for the Gen 4 AI port (src/games/platinumkaizo/ai/), shared by
// scripts/build-platinumkaizo-ai-data.mjs (pret's pokeplatinum, with Platinum Kaizo's Dry Skin fix) and
// scripts/build-renegadeplatinum-ai-data.mjs (the Renegade Platinum decomp, vanilla's script unfixed). It writes
// <out>/script.json:
//   - the trainer AI script of <src>/src/battle/trainer_ai/script.s as a list of commands, labels resolved to command
//     indexes and TableEntry lists to tables (our own reading of the script; the command argument layouts follow
//     Deriohig/kaizo-battle-planner's src/ai/script/opcodes.ts, MIT, which follows asm/macros/aicmd.inc);
//   - optionally Platinum Kaizo's one script change (the planner's docs/ai-changes.md, "Dry Skin AI Bug fixed"): the
//     second ABILITY_LEVITATE test in Basic_CheckForImmunity reads ABILITY_DRY_SKIN;
//   - the flag table (one entry point per AI flag bit);
//   - the numeric constants the port needs: the metang lists in generated/*.txt (an `enum` list numbers its lines
//     from 0; ai_flags and move_ranges are `mask` lists) and include/constants/**.h, plus the few values of
//     constants/battle.h that the pokeplatinum download doesn't have (pret's values, as the planner's
//     src/ai/constants.ts lists them). Names are resolved against the source's own lists, so a source on another pret
//     commit (where a constant has an older name) still gets the right numbers; `aliases` then adds the names the port
//     reads (today's pret names) for the constants the source spells differently;
//   - sTypeMatchupMultipliers (battle_lib.c), in table order with its 0xFE (Foresight) and 0xFF markers;
//   - vanilla item parameters (res/items/data/*.json: hold effect and its parameter, Natural Gift, Fling power, the
//     bag-use flags the AI's item use reads), by item number.
// Copies no code: the script is data the AI interprets, the tables are numbers.

import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Defines, loadC, stripComments } from "./cparse.mjs";

// ---------- Script commands ----------
// Argument kinds: i = a value, j = a jump (code label), t = a table (TableEntry list label).
const OPS = [
  ["IfRandomLessThan", "ij"], ["IfRandomGreaterThan", "ij"], ["IfRandomEqualTo", "ij"], ["IfRandomNotEqualTo", "ij"],
  ["AddToMoveScore", "i"],
  ["IfHPPercentLessThan", "iij"], ["IfHPPercentGreaterThan", "iij"], ["IfHPPercentEqualTo", "iij"], ["IfHPPercentNotEqualTo", "iij"],
  ["IfStatus", "iij"], ["IfNotStatus", "iij"], ["IfVolatileStatus", "iij"], ["IfNotVolatileStatus", "iij"],
  ["IfMoveEffect", "iij"], ["IfNotMoveEffect", "iij"], ["IfSideCondition", "iij"], ["IfNotSideCondition", "iij"],
  ["IfLoadedLessThan", "ij"], ["IfLoadedGreaterThan", "ij"], ["IfLoadedEqualTo", "ij"], ["IfLoadedNotEqualTo", "ij"],
  ["IfLoadedMask", "ij"], ["IfLoadedNotMask", "ij"], ["IfMoveEqualTo", "ij"], ["IfMoveNotEqualTo", "ij"],
  ["IfLoadedInTable", "tj"], ["IfLoadedNotInTable", "tj"],
  ["IfAttackerHasDamagingMoves", "j"], ["IfAttackerHasNoDamagingMoves", "j"],
  ["LoadTurnCount", ""], ["LoadTypeFrom", "i"], ["LoadMovePower", ""], ["FlagMoveDamageScore", "i"],
  ["LoadBattlerPreviousMove", "i"], ["IfTempEqualTo", "ij"], ["IfTempNotEqualTo", "ij"],
  ["IfSpeedCompareEqualTo", "ij"], ["IfSpeedCompareNotEqualTo", "ij"], ["CountAlivePartyBattlers", "i"],
  ["LoadCurrentMove", ""], ["LoadCurrentMoveEffect", ""], ["LoadBattlerAbility", "i"], ["CalcMaxEffectiveness", ""],
  ["IfMoveEffectivenessEquals", "ij"], ["IfPartyMemberStatus", "iij"], ["IfPartyMemberNotStatus", "iij"],
  ["LoadCurrentWeather", ""], ["IfCurrentMoveEffectEqualTo", "ij"], ["IfCurrentMoveEffectNotEqualTo", "ij"],
  ["IfStatStageLessThan", "iiij"], ["IfStatStageGreaterThan", "iiij"], ["IfStatStageEqualTo", "iiij"],
  ["IfStatStageNotEqualTo", "iiij"], ["IfCurrentMoveKills", "ij"], ["IfCurrentMoveDoesNotKill", "ij"],
  ["IfMoveKnown", "iij"], ["IfMoveNotKnown", "iij"], ["IfMoveEffectKnown", "iij"], ["IfMoveEffectNotKnown", "iij"],
  ["IfBattlerUnderEffect", "iij"], ["IfCurrentMoveMatchesEffect", "ij"], ["Escape", ""], ["Dummy3E", "i"], ["Dummy3F", ""],
  ["LoadHeldItem", "i"], ["LoadHeldItemEffect", "i"], ["LoadGender", "i"], ["LoadIsFirstTurnInBattle", "i"],
  ["LoadStockpileCount", "i"], ["LoadBattleType", ""], ["LoadRecycleItem", "i"], ["LoadTypeOfLoadedMove", ""],
  ["LoadPowerOfLoadedMove", ""], ["LoadEffectOfLoadedMove", ""], ["LoadProtectChain", "i"], ["PushAndGoTo", "j"],
  ["GoTo", "j"], ["PopOrEnd", ""], ["IfLevel", "ij"], ["IfTargetIsTaunted", "j"], ["IfTargetIsNotTaunted", "j"],
  ["IfTargetIsPartner", "j"], ["FlagBattlerIsType", "ii"], ["CheckBattlerAbility", "ii"], ["IfActivatedFlashFire", "ij"],
  ["IfHeldItemEqualTo", "iij"], ["IfFieldConditionsMask", "ij"], ["LoadSpikesLayers", "ii"],
  ["IfAnyPartyMemberIsWounded", "ij"], ["IfAnyPartyMemberUsedPP", "ij"], ["LoadFlingPower", "i"],
  ["LoadCurrentMovePP", ""], ["IfCanUseLastResort", "ij"], ["LoadCurrentMoveClass", ""],
  ["LoadDefenderLastUsedMoveClass", ""], ["LoadBattlerSpeedRank", "i"], ["LoadBattlerTurnCount", "i"],
  ["IfPartyMemberDealsMoreDamage", "ij"], ["IfHasSuperEffectiveMove", "j"], ["IfBattlerDealsMoreDamage", "iij"],
  ["SumPositiveStatStages", "i"], ["DiffStatStages", "ii"], ["IfBattlerHasHigherStat", "iij"],
  ["IfBattlerHasLowerStat", "iij"], ["IfBattlerHasEqualStat", "iij"], ["CheckIfHighestDamageWithPartner", "i"],
  ["IfBattlerFainted", "ij"], ["IfBattlerNotFainted", "ij"], ["LoadAbility", "i"],
];
if (OPS.length !== 109) throw new Error(`${OPS.length} AI commands, expected 109`);
const LAYOUT = new Map(OPS);

// The constants the port reads, by prefix.
const PREFIXES = [
  "MOVE_", "ABILITY_", "ITEM_", "SPECIES_", "TYPE_", "BATTLE_EFFECT_", "HOLD_EFFECT_", "MON_CONDITION_",
  "VOLATILE_CONDITION_", "SIDE_CONDITION_", "FIELD_CONDITION_", "MOVE_STATUS_", "BATTLE_STAT_", "BATTLE_TYPE_",
  "AI_", "CLASS_", "RANGE_", "GENDER_", "COMPARE_SPEED_", "LOAD_", "ITEM_AI_CATEGORY_", "CHECK_",
  "USE_MAX_DAMAGE", "ROLL_FOR_DAMAGE", "BATTLER_NONE", "MAX_TRAINER_ITEMS",
];

/**
 * @param {object} o
 * @param {string} o.name        for messages ("platinumkaizo-ai")
 * @param {string} o.src         the pokeplatinum-layout source directory
 * @param {string} o.out         the output directory
 * @param {boolean} o.drySkinFix apply Platinum Kaizo's Dry Skin fix
 * @param {Record<string, string>} [o.aliases] port's name → the source's name, added to the constants
 * @param {(evalNum: (expr: string) => number) => number[][]} [o.typeChartFallback] sTypeMatchupMultipliers when the
 *        source keeps it in a file the download lacks
 * @returns {object} what was written
 */
export function buildGen4AiScript({ name, src: SRC, out: OUT, drySkinFix, aliases = {}, typeChartFallback }) {
  const SCRIPT = join(SRC, "src/battle/trainer_ai/script.s");

  // ---------- Constants ----------
  // constants/battle.h isn't in the pokeplatinum download: the values the script and the port use (pret/pokeplatinum).
  const defines = new Defines({
    TRUE: "1", FALSE: "0", TABLE_END: "-1",
    COMPARE_SPEED_FASTER: "0", COMPARE_SPEED_SLOWER: "1", COMPARE_SPEED_TIE: "2",
    BATTLE_TYPE_SINGLES: "0", BATTLE_TYPE_TRAINER: "1", BATTLE_TYPE_DOUBLES: "2", BATTLE_TYPE_LINK: "4",
    BATTLE_TYPE_2vs2: "8", BATTLE_TYPE_TAG: "16", BATTLE_TYPE_SAFARI: "32", BATTLE_TYPE_AI: "64",
    BATTLE_TYPE_FRONTIER: "128", BATTLE_TYPE_ROAMER: "256", BATTLE_TYPE_PAL_PARK: "512", BATTLE_TYPE_CATCH_TUTORIAL: "1024",
    BATTLER_NONE: "255", MAX_TRAINER_ITEMS: "4",
    TYPE_MULTI_IMMUNE: "0", TYPE_MULTI_NOT_VERY_EFF: "5", TYPE_MULTI_NORMAL: "10", TYPE_MULTI_SUPER_EFF: "20", TYPE_MULTI_QUARTER_DAMAGE: "10",
    TYPE_MULTI_HALF_DAMAGE: "20", TYPE_MULTI_BASE_DAMAGE: "40", TYPE_MULTI_STAB_DAMAGE: "60",
    TYPE_MULTI_DOUBLE_DAMAGE: "80", TYPE_MULTI_QUADRUPLE_DAMAGE: "160",
  });

  const ENUM_LISTS = [
    "abilities", "moves", "items", "species", "move_battle_effects", "pokemon_types", "item_hold_effects", "battle_stats",
    "ai_load_type_targets", "ai_weather_types", "ai_action_choices", "genders", "move_classes", "item_ai_categories",
  ];
  const MASK_LISTS = ["ai_flags", "move_ranges"];
  const listLines = (list) =>
    readFileSync(join(SRC, `generated/${list}.txt`), "utf8").split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  for (const list of ENUM_LISTS) listLines(list).forEach((n, i) => defines.has(n) || defines.define(n, String(i)));
  for (const list of MASK_LISTS) {
    listLines(list).forEach((n, i) => defines.has(n) || defines.define(n, String(i === 0 ? 0 : 2 ** (i - 1))));
  }
  for (const f of readdirSync(join(SRC, "include/constants/battle"))) loadC(join(SRC, "include/constants/battle", f), defines);
  for (const f of ["pokemon", "types", "items", "moves", "species"]) {
    const p = join(SRC, `include/constants/${f}.h`);
    if (existsSync(p)) loadC(p, defines);
  }

  const evalNum = (expr) => {
    const s = String(expr).trim();
    if (/^[A-Za-z_]\w*$/.test(s) && !defines.has(s)) throw new Error(`unknown constant ${s}`);
    const v = defines.eval(s);
    if (Number.isNaN(v)) throw new Error(`can't evaluate "${expr}"`);
    return v | 0; // the script stores 32-bit words, read as int
  };

  // ---------- The script ----------
  const lines = stripComments(readFileSync(SCRIPT, "utf8")).split(/\r?\n/);
  const code = []; // { op, args, line }
  const tables = []; // number[][]
  const codeLabels = new Map();
  const tableLabels = new Map();
  const pending = []; // labels waiting for the next command or table entry
  const flagTable = [];
  let curLabel = "";
  let levitateTests = 0;
  let drySkinFixed = 0;
  let openTable = null;

  lines.forEach((text, n) => {
    let line = text.trim();
    if (!line || line.startsWith("#") || line.startsWith(".")) return;
    const lm = line.match(/^([A-Za-z_]\w*):\s*(.*)$/);
    if (lm) {
      pending.push(lm[1]);
      curLabel = lm[1];
      levitateTests = 0;
      line = lm[2].trim();
      if (!line) return;
    }
    const sp = line.search(/\s/);
    const word = sp < 0 ? line : line.slice(0, sp);
    const args = sp < 0 ? [] : line.slice(sp).split(",").map((s) => s.trim()).filter(Boolean);
    if (word === "LabelDistance") {
      pending.length = 0;
      flagTable.push(args[0]);
      return;
    }
    if (word === "TableEntry") {
      if (pending.length) {
        openTable = [];
        for (const l of pending) tableLabels.set(l, tables.length);
        tables.push(openTable);
        pending.length = 0;
      }
      if (!openTable) throw new Error(`line ${n + 1}: TableEntry outside a table`);
      const v = evalNum(args[0]);
      if (v === -1) openTable = null;
      else openTable.push(v);
      return;
    }
    openTable = null;
    const layout = LAYOUT.get(word);
    if (layout === undefined) throw new Error(`line ${n + 1}: unknown command ${word}`);
    if (args.length !== layout.length) throw new Error(`line ${n + 1}: ${word} takes ${layout.length} arguments`);
    // Platinum Kaizo's fix: Basic_CheckForImmunity's second Levitate test is Dry Skin's.
    if (drySkinFix && curLabel === "Basic_CheckForImmunity" && word === "IfLoadedEqualTo" && args[0] === "ABILITY_LEVITATE" && ++levitateTests === 2) {
      args[0] = "ABILITY_DRY_SKIN";
      drySkinFixed++;
    }
    for (const l of pending) codeLabels.set(l, code.length);
    pending.length = 0;
    code.push({ op: word, args, kinds: layout, line: n + 1 });
  });
  if (drySkinFix && drySkinFixed !== 1) throw new Error(`the Dry Skin fix applied ${drySkinFixed} times`);
  if (flagTable.length !== 32) throw new Error(`the flag table has ${flagTable.length} entries`);

  for (const c of code) {
    c.args = c.args.map((a, i) => {
      switch (c.kinds[i]) {
        case "i": return evalNum(a);
        case "j": {
          if (!codeLabels.has(a)) throw new Error(`line ${c.line}: unknown code label ${a}`);
          return codeLabels.get(a);
        }
        case "t": {
          if (!tableLabels.has(a)) throw new Error(`line ${c.line}: unknown table label ${a}`);
          return tableLabels.get(a);
        }
        default: throw new Error("bad kind");
      }
    });
  }
  const table = flagTable.map((l) => {
    if (!codeLabels.has(l)) throw new Error(`flag table: unknown label ${l}`);
    return codeLabels.get(l);
  });

  // ---------- Constants for the port ----------
  const constants = {};
  for (const n of defines.values.keys()) {
    if (!PREFIXES.some((p) => n.startsWith(p))) continue;
    const v = defines.eval(n);
    if (Number.isFinite(v)) constants[n] = v | 0;
  }
  for (const [portName, srcName] of Object.entries(aliases)) {
    if (!(srcName in constants)) throw new Error(`alias ${portName}: no constant ${srcName}`);
    if (portName in constants && constants[portName] !== constants[srcName]) throw new Error(`alias ${portName}: already ${constants[portName]}`);
    constants[portName] = constants[srcName];
  }

  // ---------- sTypeMatchupMultipliers ----------
  const lib = stripComments(readFileSync(join(SRC, "src/battle/battle_lib.c"), "utf8"));
  const tm = lib.match(/sTypeMatchupMultipliers\s*\[\s*\]\s*\[\s*3\s*\]\s*=\s*\{([\s\S]*?)\n\};/);
  if (!tm) throw new Error("sTypeMatchupMultipliers not found");
  let body = tm[1];
  // A source that keeps the table in its own file (#include "type_matchups.inc"): read that file, else the caller's
  // table (typeChartFallback, numbers), when the download doesn't have it.
  const inc = body.match(/#\s*include\s+"([^"]+)"/);
  let typeChart;
  if (inc) {
    const p = [join(SRC, "src/battle", inc[1]), join(SRC, "include/battle", inc[1]), join(SRC, inc[1])].find(existsSync);
    if (p) body = stripComments(readFileSync(p, "utf8"));
    else if (typeChartFallback) {
      console.warn(`${name}: ${inc[1]} isn't in the download; the type chart is the build script's`);
      typeChart = typeChartFallback(evalNum);
    } else throw new Error(`type chart: ${inc[1]} missing`);
  }
  typeChart ??= [...body.matchAll(/\{([^{}]*)\}/g)].map((m) => m[1].split(",").map((s) => evalNum(s.trim()) & 0xff));
  if (!typeChart.length || typeChart[typeChart.length - 1][0] !== 0xff) throw new Error("type chart: no end marker");

  // ---------- Vanilla item parameters ----------
  const ITEM_DIR = join(SRC, "res/items/data");
  const items = {};
  if (existsSync(ITEM_DIR)) {
    const names = listLines("items");
    names.forEach((item, id) => {
      const p = join(ITEM_DIR, `${item.replace(/^ITEM_/, "").toLowerCase()}.json`);
      if (!existsSync(p)) return;
      const j = JSON.parse(readFileSync(p, "utf8"));
      const u = j.itemUseParams ?? {};
      const rec = {
        holdEffect: j.holdEffect && j.holdEffect in constants ? constants[j.holdEffect] : 0,
        param: j.effectParam ?? 0,
        fling: j.flingPower ?? 0,
        ngPower: j.naturalGiftPower ?? 0,
        ngType: j.naturalGiftType && j.naturalGiftType in constants ? constants[j.naturalGiftType] : 0,
      };
      // The bag-use flags TrainerAI_ShouldUseItem reads (ITEM_PARAM_*), only where set.
      if (u.hpRestored !== undefined) { rec.hpRestore = 1; rec.hpRestored = u.hpRestored & 0xff; }
      for (const key of ["healSleep", "healPoison", "healBurn", "healFreeze", "healParalysis", "healConfusion", "guardSpec"]) {
        if (u[key]) rec[key] = 1;
      }
      for (const key of ["atkStages", "defStages", "spAtkStages", "spDefStages", "speedStages", "accStages"]) {
        if (u[key]) rec[key] = u[key];
      }
      items[id] = rec;
    });
  } else {
    console.warn(`${name}: res/items/data missing; item parameters come from the game data module only`);
  }

  mkdirSync(OUT, { recursive: true });
  const commit = existsSync(join(SRC, "COMMIT")) ? readFileSync(join(SRC, "COMMIT"), "utf8").trim() : "";
  const result = {
    commit,
    table,
    code: code.map(({ op, args }) => [op, ...args]),
    tables,
    labels: Object.fromEntries(codeLabels),
    constants,
    typeChart,
    items,
  };
  writeFileSync(join(OUT, "script.json"), JSON.stringify(result));
  console.log(`${name}: ${code.length} commands, ${codeLabels.size} labels, ${tables.length} tables, ` +
    `${Object.keys(constants).length} constants, ${Object.keys(items).length} items`);
  return result;
}
