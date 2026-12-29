// Builds the calculator's Emerald Kaizo 1.1 data from the game's source.
//
// Reads data-source/emeraldkaizo/ (fetch it with scripts/download-emeraldkaizo.sh): SinisterHoodedFigure's Emerald
// Kaizo rebuilt on pret's pokeemerald decompilation by Anastarawneh (CreamElDudJafar/Pokemon-Emerald-Kaizo). The repo
// has no licence: we read facts from it (stats, moves, teams) and copy none of its code.
// include/config.h decides which version is built: QOL, AESTHETICS, BUG_FIXES and UPDATE1_1 are on (1.1 with its bug
// fixes), pret's BUGFIX is off. The data headers' #ifdef blocks follow it.
//
// Body weights (Low Kick) are not in the downloaded files (pret keeps them in pokedex_entries.h): they come from
// Inclement Emerald's generated data (national dex facts, run `npm run data:build` first); 0 without it.
//
// Writes JSON into data-source/generated/emeraldkaizo/ (git-ignored), in the shapes of src/data/types.ts.
//
//   node scripts/build-emeraldkaizo-data.mjs

import { mkdirSync, readdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Defines, loadC, loadHeaders, parseTables, stripComments } from "./lib/cparse.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SRC = join(ROOT, "data-source/emeraldkaizo");
const OUT = join(ROOT, "data-source/generated/emeraldkaizo");

if (!existsSync(join(SRC, "COMMIT"))) {
  console.error("Missing data-source/emeraldkaizo/. Run: sh scripts/download-emeraldkaizo.sh");
  process.exit(1);
}

const warnings = [];
const warn = (w) => warnings.push(w);

// ---------- Constants and config ----------

const defines = new Defines({});
loadC(join(SRC, "include/config.h"), defines);
for (const flag of ["UPDATE1_1", "BUG_FIXES"]) if (!defines.has(flag)) warn(`config.h: ${flag} is off`);
if (defines.has("BUGFIX")) warn("config.h: pret's BUGFIX is on");
const constDir = join(SRC, "include/constants");
const headerFiles = readdirSync(constDir).filter((f) => f.endsWith(".h")).sort().map((f) => join(constDir, f));
loadHeaders(headerFiles, defines);
// Enums (pokedex.h numbers the national dex this way): each name is the previous one + 1, or its `= value`.
for (const f of headerFiles) {
  // (Read again without the preprocessor: the include guards are defined by now.)
  for (const m of stripComments(readFileSync(f, "utf8")).matchAll(/\benum\s*\w*\s*\{([^}]*)\}/g)) {
    let next = 0;
    for (const item of m[1].split(",").map((x) => x.trim()).filter(Boolean)) {
      const [name, expr] = item.split("=").map((x) => x.trim());
      const v = expr !== undefined ? defines.eval(expr) : next;
      if (!/^\w+$/.test(name) || Number.isNaN(v)) break;
      if (!defines.values.has(name)) defines.define(name, String(v));
      next = v + 1;
    }
  }
}
// gTypeEffectiveness's multipliers (pret's include/battle_main.h, not in the download).
const TYPE_MUL = { TYPE_MUL_NO_EFFECT: 0, TYPE_MUL_NOT_EFFECTIVE: 5, TYPE_MUL_NORMAL: 10, TYPE_MUL_SUPER_EFFECTIVE: 20 };
for (const [k, v] of Object.entries(TYPE_MUL)) if (!defines.values.has(k)) defines.define(k, String(v));

const read = (rel) => parseTables(loadC(join(SRC, rel), defines));
const num = (expr) => {
  const v = defines.eval(expr);
  if (Number.isNaN(v)) throw new Error(`Can't evaluate ${JSON.stringify(expr)}`);
  return v;
};
const rawStr = (v) => (v && typeof v === "object" && "str" in v ? v.str : String(v));
const flagList = (expr) =>
  !expr || expr === "0" ? [] : String(expr).split("|").map((s) => s.trim().replace(/^\(|\)$/g, "")).filter((s) => s && s !== "0");

/** Game text → plain text ("POKéMON" → "Pokémon"). */
const decodeText = (s) =>
  s.replace(/\{PKMN\}/g, "Pkmn").replace(/POKéMON/g, "Pokémon").replace(/POKé/g, "Poké")
    .replace(/\\n|\\l|\\p/g, " ").replace(/\s+/g, " ").trim();

/** The game's capitals → title case: "KING'S ROCK" → "King's Rock", "HO-OH" → "Ho-Oh", "TM01" stays. */
const KEEP_UPPER = new Set(["TM", "HM", "HP", "PP", "TV", "SS", "UFO", "EXP"]);
function titleText(s) {
  return decodeText(s).replace(/[A-Za-zé]+(?:'[A-Za-z]+)?[0-9]*/g, (w) =>
    KEEP_UPPER.has(w.replace(/[0-9]+$/, "").toUpperCase()) || /^(TM|HM)\d+$/.test(w) ? w : w[0].toUpperCase() + w.slice(1).toLowerCase());
}

/** TYPE_ELECTRIC → Electric. */
const title = (constName, prefix) =>
  constName.slice(prefix.length).toLowerCase().split("_").map((w) => w[0].toUpperCase() + w.slice(1)).join(" ");

// ---------- Gen 3 text encoding (for the trainer personality hash) ----------

/** Characters of pret's charmap.txt that trainer and species names use. */
const CHARMAP = new Map([[" ", 0x00], ["é", 0x1b], ["&", 0x2d], ["+", 0x2e], ["=", 0x35], [";", 0x36], ["%", 0x5b],
  ["(", 0x5c], [")", 0x5d], ["!", 0xab], ["?", 0xac], [".", 0xad], ["-", 0xae], ["…", 0xb0], ["“", 0xb1], ["”", 0xb2],
  ["‘", 0xb3], ["'", 0xb4], ["’", 0xb4], ["♂", 0xb5], ["♀", 0xb6], [",", 0xb8], ["/", 0xba], [":", 0xf0]]);
for (let i = 0; i < 10; i++) CHARMAP.set(String(i), 0xa1 + i);
for (let i = 0; i < 26; i++) { CHARMAP.set(String.fromCharCode(65 + i), 0xbb + i); CHARMAP.set(String.fromCharCode(97 + i), 0xd5 + i); }
/** Sum of a name's bytes in the game's encoding (up to its terminator). */
function charSum(s, what) {
  let sum = 0;
  for (const c of s) {
    const b = CHARMAP.get(c);
    if (b === undefined) throw new Error(`No Gen 3 character for ${JSON.stringify(c)} in ${what}`);
    sum += b;
  }
  return sum;
}

// ---------- Names ----------

const speciesNameRaw = read("src/data/text/species_names.h").gSpeciesNames;
const moveNameRaw = read("src/data/text/move_names.h").gMoveNames;
const abilityText = read("src/data/text/abilities.h");
const abilityDescStrings = {};
for (const m of stripComments(readFileSync(join(SRC, "src/data/text/abilities.h"), "utf8")).matchAll(
  /static const u8 (\w+)\[\]\s*=\s*_\("((?:[^"\\]|\\.)*)"\)/g,
)) abilityDescStrings[m[1]] = decodeText(m[2]);

// ---------- Abilities ----------

const abilities = {};
for (const [k, v] of Object.entries(abilityText.gAbilityNames)) {
  if (k === "ABILITY_NONE") continue;
  abilities[k] = { id: num(k), name: titleText(rawStr(v)), desc: abilityDescStrings[abilityText.gAbilityDescriptionPointers[k]] ?? "" };
}

// ---------- Types ----------

const typeConsts = [...defines.values.keys()]
  .filter((n) => /^TYPE_[A-Z]+$/.test(n) && !["TYPE_NONE", "TYPE_ENDTABLE", "TYPE_FORESIGHT"].includes(n))
  .map((n) => [n, num(n)]).filter(([, v]) => v < 32).sort((a, b) => a[1] - b[1]);
const typeNames = [];
for (const [n, v] of typeConsts) typeNames[v] = title(n, "TYPE_");
const typeName = (c) => {
  if (!defines.values.has(c)) throw new Error(`Unknown type ${c}`);
  return typeNames[num(c)];
};
// Gen 3 decides physical / special by type (IS_TYPE_PHYSICAL: below TYPE_MYSTERY).
const TYPE_MYSTERY = num("TYPE_MYSTERY");

// ---------- Moves ----------

const battleMoves = read("src/data/battle_moves.h").gBattleMoves;
const moves = {};
for (const [k, m] of Object.entries(battleMoves)) {
  if (k === "MOVE_NONE") continue;
  const power = num(m.power ?? 0);
  const type = num(m.type ?? "TYPE_NORMAL");
  moves[k] = {
    id: num(k),
    name: titleText(rawStr(moveNameRaw[k] ?? k.slice(5).replace(/_/g, " "))),
    type: typeNames[type],
    category: power === 0 ? "Status" : type < TYPE_MYSTERY ? "Physical" : "Special",
    power,
    accuracy: num(m.accuracy ?? 0),
    pp: num(m.pp ?? 0),
    priority: num(m.priority ?? 0),
    effect: m.effect ?? "EFFECT_HIT",
    secondaryEffectChance: num(m.secondaryEffectChance ?? 0),
    target: m.target ?? "MOVE_TARGET_SELECTED",
    flags: flagList(m.flags),
  };
  if (!moveNameRaw[k]) warn(`${k}: no name in move_names.h`);
}

// ---------- Species ----------

const speciesInfo = read("src/data/pokemon/species_info.h").gSpeciesInfo;
const evolutionTable = read("src/data/pokemon/evolution.h").gEvolutionTable;
const nationalDex = {};
for (const m of loadC(join(SRC, "src/pokemon.c"), defines).matchAll(/SPECIES_TO_NATIONAL\((\w+)\)/g)) {
  const v = defines.eval("NATIONAL_DEX_" + m[1]);
  if (!Number.isNaN(v)) nationalDex["SPECIES_" + m[1]] = v;
}
// Weights: national dex facts, from Inclement's generated data (same pret species constants).
const inclementSpecies = (() => {
  const p = join(ROOT, "data-source/generated/inclement/species.json");
  return existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : null;
})();
if (!inclementSpecies) warn("no data-source/generated/inclement/species.json: weights are 0 (run npm run data:build first)");
const weightByDex = {};
for (const s of Object.values(inclementSpecies ?? {})) if (s.dexNum && !s.baseSpecies && !(s.dexNum in weightByDex)) weightByDex[s.dexNum] = s.weight;

function genderRatio(expr) {
  const m = String(expr).match(/PERCENT_FEMALE\(\s*([\d.]+)\s*\)/);
  if (m) return Number(m[1]);
  if (expr === "MON_MALE") return 0;
  if (expr === "MON_FEMALE") return 100;
  if (expr === "MON_GENDERLESS") return null;
  throw new Error(`Unknown gender ratio ${expr}`);
}
const evoList = (k) => (Array.isArray(evolutionTable[k]) ? evolutionTable[k] : []).filter(Array.isArray).map((e) => e.map(String));

const species = {};
for (const [k, s] of Object.entries(speciesInfo)) {
  // SPECIES_NONE ({0}) and the unused Old Unown slots (a macro the parser leaves as text) are not Pokémon.
  if (k === "SPECIES_NONE" || !s || typeof s !== "object" || Array.isArray(s) || !s.baseHP) continue;
  const name = rawStr(speciesNameRaw[k] ?? "");
  if (!name || /^\?+$/.test(name)) continue;
  const types = (Array.isArray(s.types) ? s.types : [s.types]).map(typeName);
  const abil = (Array.isArray(s.abilities) ? s.abilities : [s.abilities]).map((a) => (a === "ABILITY_NONE" ? null : a));
  while (abil.length < 2) abil.push(null);
  const evos = evoList(k).filter((e) => e[2] && e[2] !== "SPECIES_NONE");
  const dexNum = nationalDex[k] ?? 0;
  species[k] = {
    id: num(k),
    name: titleText(name),
    types: types[0] === types[1] ? [types[0]] : types,
    baseStats: { hp: num(s.baseHP), atk: num(s.baseAttack), def: num(s.baseDefense), spa: num(s.baseSpAttack), spd: num(s.baseSpDefense), spe: num(s.baseSpeed) },
    // Two slots in Gen 3; slot 1 empty (null) → every one of them has slot 0's ability.
    abilities: abil,
    genderRatio: genderRatio(s.genderRatio),
    growthRate: s.growthRate,
    dexNum,
    weight: (inclementSpecies?.[k] && !inclementSpecies[k].baseSpecies ? inclementSpecies[k].weight : weightByDex[dexNum]) ?? 0,
    canEvolve: evos.length > 0,
    ...(evos.length ? {
      evolvesTo: [...new Set(evos.map((e) => e[2]))],
      evos: evos.map((e) => [e[0], e[0].startsWith("EVO_LEVEL") ? Number(e[1]) || 0 : 0, e[2]]),
    } : {}),
    catchRate: num(s.catchRate ?? 0),
    expYield: num(s.expYield ?? 0),
    // Wild held items (common 50%, rare 5%).
    heldItems: [s.itemCommon ?? "ITEM_NONE", s.itemRare ?? "ITEM_NONE"].map((i) => (i === "ITEM_NONE" ? null : i)),
    friendship: num(s.friendship ?? 0),
  };
  if (!species[k].weight) warn(`${k}: no weight`);
}

// ---------- Learnsets ----------

const learnsetTables = read("src/data/pokemon/level_up_learnsets.h");
const learnsetPtrs = read("src/data/pokemon/level_up_learnset_pointers.h").gLevelUpLearnsets;
const learnsets = {};
for (const [k, ptr] of Object.entries(learnsetPtrs)) {
  if (!species[k]) continue;
  learnsets[k] = (learnsetTables[ptr] ?? [])
    .map((e) => String(e).match(/^LEVEL_UP_MOVE\(\s*(\d+)\s*,\s*(\w+)\s*\)$/))
    .filter(Boolean)
    .map((m) => [Number(m[1]), m[2]]);
}
// TM/HM compatibility: gTMHMLearnsets[species].learnset.<MOVE> = TRUE.
const tmhmTable = read("src/data/pokemon/tmhm_learnsets.h").gTMHMLearnsets;
const tmhmLearnsets = {};
for (const [k, v] of Object.entries(tmhmTable)) {
  if (!species[k]) continue;
  tmhmLearnsets[k] = Object.entries(v?.learnset ?? {}).filter(([, on]) => on === "TRUE").map(([mv]) => "MOVE_" + mv)
    .filter((mv) => moves[mv] || (warn(`${k}: TM/HM ${mv} isn't a move`), false));
}

// ---------- Items ----------

const itemTable = read("src/data/items.h").gItems;
const items = {};
for (const [k, it] of Object.entries(itemTable)) {
  if (k === "ITEM_NONE") continue;
  items[k] = {
    id: num(k),
    name: titleText(rawStr(it.name)),
    ...(it.holdEffect && it.holdEffect !== "HOLD_EFFECT_NONE" ? { holdEffect: it.holdEffect } : {}),
    ...(it.holdEffectParam && num(it.holdEffectParam) ? { holdEffectParam: num(it.holdEffectParam) } : {}),
    ...(it.secondaryId && !Number.isNaN(defines.eval(it.secondaryId)) && num(it.secondaryId) ? { secondaryId: num(it.secondaryId) } : {}),
    ...(it.battleUsage ? { battleUsage: it.battleUsage } : {}),
    pocket: it.pocket,
  };
}

// ---------- Type chart (gTypeEffectiveness in battle_main.c) ----------

const typeChart = {}, inverseTypeChart = {};
// Entries after TYPE_FORESIGHT (Normal and Fighting on Ghost) are skipped once Foresight / Odor Sleuth is used;
// TYPE_ENDTABLE ends the table. Pairs it doesn't list are x1.
const foresightPairs = [];
{
  const src = loadC(join(SRC, "src/battle_main.c"), defines);
  const body = src.match(/gTypeEffectiveness\[[^\]]*\]\s*=\s*\{([\s\S]*?)\};/)[1];
  const words = body.split(",").map((s) => s.trim()).filter(Boolean);
  const names = typeNames.filter(Boolean);
  for (const a of names) { typeChart[a] = Object.fromEntries(names.map((d) => [d, 1])); }
  let foresight = false;
  for (let i = 0; i + 2 < words.length + 1; i += 3) {
    const [atk, def, mul] = words.slice(i, i + 3);
    if (atk === "TYPE_ENDTABLE") break;
    if (atk === "TYPE_FORESIGHT") { foresight = true; continue; }
    if (!(mul in TYPE_MUL)) throw new Error(`gTypeEffectiveness: unknown multiplier ${mul}`);
    typeChart[typeName(atk)][typeName(def)] = num(mul) / 10;
    if (foresight) foresightPairs.push([typeName(atk), typeName(def)]);
  }
  // No inverse battles in Gen 3; built as CFRU's ModulateDmgByType does, for the shared interface.
  for (const a of names) inverseTypeChart[a] = Object.fromEntries(names.map((d) => {
    const v = typeChart[a][d];
    return [d, v < 1 ? 2 : v > 1 ? 0.5 : 1];
  }));
}

// ---------- Natures ----------

const natureNames = [...defines.values.keys()].filter((n) => /^NATURE_[A-Z]+$/.test(n)).map((n) => [n, num(n)])
  .sort((a, b) => a[1] - b[1]).map(([n]) => title(n, "NATURE_"));
const natureStats = (() => {
  const src = loadC(join(SRC, "src/pokemon.c"), defines);
  const m = src.match(/gNatureStatTable\[[^\]]*\]\[[^\]]*\]\s*=\s*\{([\s\S]*?)\n\};/);
  const rows = parseTables("t[] = {" + m[1] + "};").t;
  return Object.fromEntries(Object.entries(rows).map(([k, v]) => [title(k, "NATURE_"), v.map((x) => Number(String(x).replace("+", "")))]));
})();

// ---------- Trainers ----------

/** Class names from the constants (src/data/text/trainer_class_names.h isn't in the download). */
const CLASS_NAMES = {
  TRAINER_CLASS_PKMN_TRAINER_1: "Pkmn Trainer", TRAINER_CLASS_PKMN_TRAINER_2: "Pkmn Trainer", TRAINER_CLASS_RS_PROTAG: "Pkmn Trainer",
  TRAINER_CLASS_COOLTRAINER: "Cooltrainer", TRAINER_CLASS_COOLTRAINER_2: "Cooltrainer", TRAINER_CLASS_SWIMMER_M: "Swimmer♂",
  TRAINER_CLASS_SWIMMER_F: "Swimmer♀", TRAINER_CLASS_TUBER_M: "Tuber", TRAINER_CLASS_TUBER_F: "Tuber",
  TRAINER_CLASS_POKEMANIAC: "Pokémaniac", TRAINER_CLASS_POKEFAN: "Pokéfan", TRAINER_CLASS_SR_AND_JR: "Sr. and Jr.",
  TRAINER_CLASS_SIS_AND_BRO: "Sis and Bro", TRAINER_CLASS_PKMN_BREEDER: "Pkmn Breeder", TRAINER_CLASS_PKMN_RANGER: "Pkmn Ranger",
};
const className = (c) => CLASS_NAMES[c] ?? title(c, "TRAINER_CLASS_");

// The party macros in trainers.h set partyFlags (pret's include/data.h, not in the download).
const PARTY_MACROS = {
  NO_ITEM_DEFAULT_MOVES: 0,
  NO_ITEM_CUSTOM_MOVES: num("F_TRAINER_PARTY_CUSTOM_MOVESET"),
  ITEM_DEFAULT_MOVES: num("F_TRAINER_PARTY_HELD_ITEM"),
  ITEM_CUSTOM_MOVES: num("F_TRAINER_PARTY_CUSTOM_MOVESET") | num("F_TRAINER_PARTY_HELD_ITEM"),
};
const STRUCT_FLAGS = {
  TrainerMonNoItemDefaultMoves: PARTY_MACROS.NO_ITEM_DEFAULT_MOVES, TrainerMonNoItemCustomMoves: PARTY_MACROS.NO_ITEM_CUSTOM_MOVES,
  TrainerMonItemDefaultMoves: PARTY_MACROS.ITEM_DEFAULT_MOVES, TrainerMonItemCustomMoves: PARTY_MACROS.ITEM_CUSTOM_MOVES,
};
const partiesSrc = loadC(join(SRC, "src/data/trainer_parties.h"), defines);
const parties = parseTables(partiesSrc);
const partyStruct = {};
for (const m of partiesSrc.matchAll(/struct\s+(\w+)\s+(\w+)\s*\[\]\s*=/g)) partyStruct[m[2]] = m[1];
const trainerTable = read("src/data/trainers.h").gTrainers;

const aiFlagBits = [...defines.values.keys()].filter((n) => n.startsWith("AI_SCRIPT_")).map((n) => [n, num(n)]);
const MAX_PER_STAT_IVS = num("MAX_PER_STAT_IVS");
const CUSTOM = num("F_TRAINER_PARTY_CUSTOM_MOVESET"), HELD = num("F_TRAINER_PARTY_HELD_ITEM");
const F_TRAINER_FEMALE = num("F_TRAINER_FEMALE");

/** The moves CreateMon gives a Pokémon without custom moves (GiveBoxMonInitialMoveset): each level-up move up to its
 *  level in order, skipping ones it knows, dropping the oldest once it has four. */
function initialMoves(sp, level) {
  const known = [];
  for (const [lv, mv] of learnsets[sp] ?? []) {
    if (lv > level) break;
    if (known.includes(mv)) continue;
    if (known.length === 4) known.shift();
    known.push(mv);
  }
  return known;
}

/**
 * The personality values CreateNPCTrainerParty gives a trainer's Pokémon, in party order. Our own code for the
 * game's rule: a base of 0x80 (double battle), 0x78 (female trainer) or 0x88; plus a running hash shifted left 8 bits.
 * The hash is never reset between Pokémon: before each one it adds the trainer name's bytes, then that Pokémon's
 * species name bytes (Gen 3 encoding), so later Pokémon carry the earlier ones' sums too.
 */
export function trainerPersonalities(trainerName, speciesNames, { double, female }) {
  let hash = 0;
  const nameSum = charSum(trainerName, "a trainer name");
  return speciesNames.map((spName) => {
    hash = (hash + nameSum + charSum(spName, "a species name")) >>> 0;
    const base = double ? 0x80 : female ? 0x78 : 0x88;
    return (base + ((hash << 8) >>> 0)) >>> 0;
  });
}

const trainers = {};
const aiFlagCounts = {};
let defaultMoveMons = 0;
for (const [k, t] of Object.entries(trainerTable)) {
  if (k === "TRAINER_NONE") continue;
  const pm = String(t.party ?? "").match(/^(\w+)\s*\(\s*(\w+)\s*\)$/);
  if (!pm || !(pm[1] in PARTY_MACROS)) { warn(`${k}: party ${JSON.stringify(t.party)} not understood`); continue; }
  const flags = PARTY_MACROS[pm[1]];
  const partyName = pm[2];
  if (STRUCT_FLAGS[partyStruct[partyName]] !== flags) warn(`${k}: ${pm[1]} with a ${partyStruct[partyName]} party`);
  const rawParty = Array.isArray(parties[partyName]) ? parties[partyName] : [];
  if (!parties[partyName]) warn(`${k}: no party ${partyName}`);
  const trainerName = rawStr(t.trainerName);
  const double = t.doubleBattle === "TRUE";
  const female = (num(t.encounterMusic_gender ?? 0) & F_TRAINER_FEMALE) !== 0;
  const personalities = trainerPersonalities(trainerName, rawParty.map((p) => rawStr(speciesNameRaw[p.species])), { double, female });
  const party = rawParty.map((p, i) => {
    const sp = species[p.species];
    if (!sp) warn(`${k}: unknown species ${p.species}`);
    const level = num(p.lvl);
    const iv = Math.trunc(num(p.iv ?? 0) * MAX_PER_STAT_IVS / 255);
    const personality = personalities[i];
    // CreateBoxMon sets the ability bit only when the species has a second ability.
    const abilityNum = sp?.abilities[1] ? personality & 1 : 0;
    let mvs;
    if (flags & CUSTOM) {
      mvs = (Array.isArray(p.moves) ? p.moves : p.moves ? [p.moves] : []).filter((m) => m !== "MOVE_NONE");
      for (const mv of mvs) if (!moves[mv]) warn(`${k}: unknown move ${mv}`);
    } else {
      mvs = initialMoves(p.species, level);
      defaultMoveMons++;
    }
    const item = flags & HELD && p.heldItem && p.heldItem !== "ITEM_NONE" ? p.heldItem : null;
    if (item && !items[item]) warn(`${k}: unknown item ${item}`);
    return {
      species: p.species,
      levelOffset: 0,
      level,
      item,
      abilityNum,
      ability: sp?.abilities[abilityNum] ?? sp?.abilities[0] ?? "ABILITY_NONE",
      nature: natureNames[personality % 25],
      ivs: { hp: iv, atk: iv, def: iv, spa: iv, spd: iv, spe: iv },
      evs: { hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0 },
      spread: `iv ${num(p.iv ?? 0)}`,
      moves: mvs,
      personality,
      ...(flags & CUSTOM ? {} : { defaultMoves: true }),
    };
  });
  const aiFlagsNum = num(t.aiFlags ?? 0) >>> 0;
  const aiFlags = aiFlagBits.filter(([, b]) => (aiFlagsNum & b) >>> 0 === b >>> 0 && b !== 0).map(([n]) => n);
  for (const f of aiFlags) aiFlagCounts[f] = (aiFlagCounts[f] ?? 0) + 1;
  if (!aiFlags.length) aiFlagCounts["(none)"] = (aiFlagCounts["(none)"] ?? 0) + 1;
  trainers[k] = {
    id: num(k),
    name: titleText(trainerName).replace(/&(\w)/g, (_, c) => "&" + c.toUpperCase()),
    class: className(t.trainerClass),
    trainerClass: t.trainerClass,
    difficulty: "all",
    double,
    aiFlags,
    aiFlagsValue: aiFlagsNum,
    items: (Array.isArray(t.items) ? t.items : t.items ? [t.items] : []).filter((i) => i && i !== "ITEM_NONE"),
    party,
    partyFlags: flags,
    female,
  };
}

// ---------- Areas (maps → trainers) ----------
// Only the map.json files were downloaded, not the scripts (scripts.inc) or the layouts, so:
//  - a trainer is tied to an object event by its script's name (Route102_EventScript_Calvin → the trainer named
//    CALVIN, its first version, not a rematch; Grunt3 on MagmaHideout → TRAINER_GRUNT_MAGMA_HIDEOUT_3; Rival on
//    Route103 → the May / Brendan versions for Route 103), and only when that leaves one battle;
//  - the order inside an area is the maps' order in map_groups.json, then the object events' order in each map,
//    with a Gym Leader / Elite Four / Champion last. No walking distances (no layouts).

const STORY = [
  "LITTLEROOT_TOWN", "ROUTE_101", "OLDALE_TOWN", "ROUTE_103", "ROUTE_102", "PETALBURG_CITY", "ROUTE_104",
  "PETALBURG_WOODS", "RUSTBORO_CITY", "ROUTE_116", "RUSTURF_TUNNEL", "DEWFORD_TOWN", "ROUTE_106", "GRANITE_CAVE",
  "ROUTE_107", "ROUTE_108", "ABANDONED_SHIP", "ROUTE_109", "SLATEPORT_CITY", "ROUTE_110", "MAUVILLE_CITY", "ROUTE_117",
  "VERDANTURF_TOWN", "ROUTE_111", "ROUTE_112", "FIERY_PATH", "ROUTE_113", "FALLARBOR_TOWN", "ROUTE_114", "METEOR_FALLS",
  "ROUTE_115", "MT_CHIMNEY", "JAGGED_PASS", "LAVARIDGE_TOWN", "ROUTE_105", "ROUTE_118", "ROUTE_119", "FORTREE_CITY",
  "ROUTE_120", "ROUTE_121", "SAFARI_ZONE", "ROUTE_122", "MT_PYRE", "ROUTE_123", "LILYCOVE_CITY", "MAGMA_HIDEOUT",
  "AQUA_HIDEOUT", "ROUTE_124", "MOSSDEEP_CITY", "ROUTE_125", "SHOAL_CAVE", "ROUTE_127", "ROUTE_128",
  "SEAFLOOR_CAVERN", "ROUTE_126", "SOOTOPOLIS_CITY", "CAVE_OF_ORIGIN", "ROUTE_129", "ROUTE_130", "ROUTE_131",
  "PACIFIDLOG_TOWN", "ROUTE_132", "ROUTE_133", "ROUTE_134", "EVER_GRANDE_CITY", "VICTORY_ROAD",
].map((s) => "MAPSEC_" + s);
const storyIndex = (sec) => { const i = STORY.indexOf(sec); return i < 0 ? STORY.length : i; };
const titleWords = (s) => s.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase()).replace(/\bMt\b/g, "Mt.").replace(/\bSs\b/g, "S.S.");
const mapsecTitle = (sec) => titleWords(sec.replace(/^MAPSEC_/, "").replace(/_/g, " "));
const mapTitle = (name) => name.replace(/_/g, " ").replace(/([a-z])([A-Z0-9])/g, "$1 $2").replace(/([0-9])([A-Z])(?![A-Z0-9 ]|$)/g, "$1 $2")
  .replace(/\bMt Pyre\b/, "Mt. Pyre").replace(/\bSS Tidal\b/i, "S.S. Tidal").replace(/\bRoute(\d)/, "Route $1").replace(/\bPokemon\b/g, "Pokémon");
/** "MagmaHideout_4F" → "MAGMA_HIDEOUT_4F"; "Route110" → "ROUTE_110". */
const snake = (s) => s.replace(/([a-z])([A-Z0-9])/g, "$1_$2").replace(/([0-9])([A-Z][a-z])/g, "$1_$2").toUpperCase();
const norm = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
const BOSS_CLASSES = new Set(["Leader", "Elite Four", "Champion"]);

const trainersByName = new Map();
for (const [k, t] of Object.entries(trainers)) {
  if (!t.party.length) continue;
  const n = norm(t.name);
  if (!trainersByName.has(n)) trainersByName.set(n, []);
  trainersByName.get(n).push(k);
}
/** A rematch (TRAINER_CALVIN_2..5) or a later version of a trainer met earlier. */
const isRematch = (k) => /_([2-9])$/.test(k) && trainers[k.replace(/_\d$/, "_1")] !== undefined;

/** How well a trainer constant names this map: the longest run of its parts that matches consecutive parts of the
 *  map's name (a constant part may shorten the map's: WEATHER_INST ~ WeatherInstitute). Single generic words
 *  (ROUTE, CITY...) don't count. */
const GENERIC = new Set(["ROUTE", "CITY", "TOWN", "CAVE", "HOUSE", "ROOM", "MT", "1F", "2F", "B1F", "B2F", "TRAINER"]);
function mapScore(k, mapParts) {
  // The trainer's own name doesn't say where it is (TRAINER_BRENDAN_… vs BrendansHouse).
  const own = new Set(trainers[k].name.toUpperCase().split(/[^A-Z0-9]+/));
  const parts = k.split("_").slice(1).filter((p) => !own.has(p));
  let best = 0;
  for (let i = 0; i < parts.length; i++) for (let j = 0; j < mapParts.length; j++) {
    let n = 0;
    while (i + n < parts.length && j + n < mapParts.length && parts[i + n].length >= 2 && mapParts[j + n].startsWith(parts[i + n])) n++;
    if (n === 1 && (GENERIC.has(parts[i]) || parts[i].length < 5 || /^\d+$/.test(parts[i]))) n = 0;
    best = Math.max(best, n);
  }
  return best;
}
const BOSS_ROOM = /Gym|ChampionsRoom|SidneysRoom|PhoebesRoom|GlaciasRoom|DrakesRoom/;

/** The trainer ids an object event's script fights, from its name alone; [] when it can't tell. */
function resolveScript(label, map, isTrainerEvent, trigger = false) {
  const m = /^(\w+?)_EventScript_(\w+)$/.exec(label ?? "");
  if (!m) return { ids: [] };
  const [, prefix, who] = m;
  const digits = who.match(/(\d+)$/)?.[1];
  const bare = norm(who.replace(/\d+$/, ""));
  const mapParts = [...new Set([...snake(prefix).split("_"), ...snake(map.name).split("_"),
    ...map.region_map_section.replace(/^MAPSEC_/, "").split("_")])];
  const sectionParts = map.region_map_section.replace(/^MAPSEC_/, "").split("_");
  const ownParts = mapParts.filter((p) => !sectionParts.includes(p));

  let cands = trainersByName.get(bare) ?? trainersByName.get(norm(who)) ?? trainersByName.get(bare.replace(/and/g, "")) ?? [];
  // Pairs (AMY & LIV) stand as two objects, each named after one of them.
  if (!cands.length) cands = [...trainersByName.entries()].filter(([, ids]) => / & |&/.test(trainers[ids[0]].name)
    && trainers[ids[0]].name.split("&").map(norm).includes(bare)).flatMap(([, ids]) => ids);
  if (/^(rival|may|brendan)$/.test(bare)) cands = [...(trainersByName.get("may") ?? []), ...(trainersByName.get("brendan") ?? [])];
  // Unused slots that kept a name (TRAINER_UNUSED_744 "BRYAN") only when nothing else has it.
  if (cands.some((k) => !k.startsWith("TRAINER_UNUSED"))) cands = cands.filter((k) => !k.startsWith("TRAINER_UNUSED"));
  if (!cands.length) return { ids: [] };
  // Trainers whose constant names this map (Route110_TrickHouse → …_TRICK_HOUSE), else its section: best match only.
  const scores = cands.map((k) => mapScore(k, ownParts) * 10 + mapScore(k, sectionParts));
  const top = Math.max(...scores);
  const local = top > 0 ? cands.filter((_, i) => scores[i] === top) : [];
  // Event objects that aren't trainers (an NPC who shares a trainer's name) count only for a trainer whose constant
  // names this map, or a Leader / Elite Four / Champion in a Gym or a League room.
  if (trigger && !local.length) return { ids: [] };
  if (!isTrainerEvent && !local.length && !(BOSS_ROOM.test(map.name) && cands.some((k) => BOSS_CLASSES.has(trainers[k].class)))) return { ids: [] };
  let pick = local.length ? local : cands.filter((k) => !isRematch(k));
  if (!isTrainerEvent && !local.length) pick = pick.filter((k) => BOSS_CLASSES.has(trainers[k].class));
  if (digits && pick.length > 1) {
    const d = pick.filter((k) => k.endsWith("_" + digits));
    if (d.length) pick = d;
  }
  if (pick.length > 1) {
    // Versions of one battle: the rival per starter (…_MUDKIP/_TREECKO/_TORCHIC), May or Brendan.
    const key = (k) => k.replace(/^TRAINER_(MAY|BRENDAN)_/, "TRAINER_RIVAL_").replace(/_(TREECKO|TORCHIC|MUDKIP)$/, "");
    if (pick.every((k) => key(k) === key(pick[0]))) return { ids: pick };
    // One trainer's first version (TRAINER_X_1) among later ones.
    const ones = pick.filter((k) => /_1$/.test(k) && pick.every((o) => o === k || o.startsWith(k.slice(0, -1))));
    if (ones.length === 1) return { ids: ones };
    // The plain one (TRAINER_WALLACE) among versions named after other places (TRAINER_WALLACE_TRICK_HOUSE).
    const plain = pick.filter((k) => k === "TRAINER_" + trainers[k].name.toUpperCase().replace(/[^A-Z0-9]+/g, "_"));
    if (plain.length === 1 && !local.length) return { ids: plain };
    return { ids: [], ambiguous: pick };
  }
  return { ids: pick };
}

const groups = JSON.parse(readFileSync(join(SRC, "data/maps/map_groups.json"), "utf8"));
const mapNames = groups.group_order.flatMap((g) => groups[g] ?? []);
const placed = new Map(); // trainer → map
const ambiguous = [];
const mapsWithSpots = [];
for (const name of mapNames) {
  const p = join(SRC, `data/maps/${name}/map.json`);
  if (!existsSync(p)) continue;
  const j = JSON.parse(readFileSync(p, "utf8"));
  // The Battle Frontier / Pyramid / Trainer Hill draw their trainers at random: no fixed spots.
  if (j.region_map_section === "MAPSEC_BATTLE_FRONTIER" || /^(Battle|TrainerHill)/.test(j.name)) continue;
  const spots = [];
  // Object events, then trigger tiles (Route110_EventScript_RivalTrigger1: the rival walks up when you step there).
  const events = [...(j.object_events ?? []), ...(j.coord_events ?? []).filter((e) => /Trigger\d*$/.test(e.script ?? ""))
    .map((e) => ({ ...e, script: e.script.replace(/(Battle)?Trigger\d*$/, ""), trigger: true }))];
  for (const e of events) {
    const isTrainerEvent = !!e.trainer_type && e.trainer_type !== "TRAINER_TYPE_NONE";
    const r = resolveScript(e.script, j, isTrainerEvent, e.trigger);
    if (r.ambiguous) { ambiguous.push(`${name}: ${e.script} → ${r.ambiguous.join(" / ")}`); continue; }
    const ids = r.ids.filter((t) => !placed.has(t));
    if (!ids.length) {
      if (isTrainerEvent && !r.ids.length) warn(`${name}: no trainer for ${e.script}`);
      continue;
    }
    ids.forEach((t) => placed.set(t, name));
    spots.push(ids);
  }
  if (spots.length || /_ChampionsRoom$/.test(j.name)) mapsWithSpots.push({ map: j, spots });
}
// The Champion's room has no objects (the Champion appears by script): the Champion-class trainers no other map
// names (after all maps, so the Trick House's Steven and Wallace are placed there first).
for (const { map, spots } of mapsWithSpots) {
  if (spots.length || !/_ChampionsRoom$/.test(map.name)) continue;
  const champs = Object.keys(trainers).filter((k) => trainers[k].class === "Champion" && trainers[k].party.length && !placed.has(k) && !isRematch(k));
  champs.forEach((t) => placed.set(t, map.name));
  if (champs.length) spots.push(champs);
}

// Areas: a map section's outdoor maps together; each building (its floors and rooms) on its own, as in
// scripts/lib/walk-order.mjs.
const isOutdoor = (m) => ["MAP_TYPE_TOWN", "MAP_TYPE_CITY", "MAP_TYPE_ROUTE", "MAP_TYPE_OCEAN_ROUTE"].includes(m.map_type);
const stem = (m) => m.name.startsWith("SSTidal") ? "SSTidal" : m.name.replace(/_(B?\d+F|\d+R|[A-Za-z]*Room\d*|Hall\w*)(_\w+)?$/, "");
const outdoorNames = new Set();
for (const name of mapNames) {
  const p = join(SRC, `data/maps/${name}/map.json`);
  if (existsSync(p) && isOutdoor(JSON.parse(readFileSync(p, "utf8")))) outdoorNames.add(name);
}
const areaMap = new Map();
for (const { map, spots } of mapsWithSpots) {
  const sec = map.region_map_section;
  if (!spots.length) continue;
  // Inside a town or on a route (RustboroCity_Gym, Route119_WeatherInstitute_1F); a dungeon's floors stay one area.
  const head = map.name.split("_")[0];
  const building = !isOutdoor(map) && map.name.includes("_") && outdoorNames.has(head) ? stem(map) : null;
  const key = map.name.startsWith("SSTidal") ? "SSTidal" : building ? `${sec}|${building}` : `${sec}|${isOutdoor(map) ? "out" : "cave"}`;
  if (!areaMap.has(key)) areaMap.set(key, { sec, building, spots: [], order: areaMap.size, maps: [] });
  areaMap.get(key).maps.push(map.name);
  areaMap.get(key).spots.push(...spots);
}
const boss = (ids) => (ids.some((t) => BOSS_CLASSES.has(trainers[t].class)) ? 1 : 0);
const areas = [...areaMap.values()]
  .sort((a, b) => storyIndex(a.sec) - storyIndex(b.sec) || a.order - b.order)
  .map((a) => ({
    // A building is named after itself (Sootopolis City Gym, Route 110 Trick House Puzzle 1), anything else after
    // its section.
    name: a.maps[0].startsWith("SSTidal") ? "S.S. Tidal"
      : a.building === "EverGrandeCity" || a.building?.startsWith("EverGrandeCity_PokemonLeague") ? "Pokémon League"
      : !a.building || mapTitle(a.building) === mapsecTitle(a.sec) ? mapsecTitle(a.sec)
      : mapTitle(a.building),
    // A stable sort keeps the map / event order; the leader goes last.
    spots: a.spots.map((s, i) => ({ s, i })).sort((x, y) => boss(x.s) - boss(y.s) || x.i - y.i).map((x) => x.s),
  }));
// Areas with the same name (two buildings of one name): merge.
const merged = [];
for (const a of areas) {
  const same = merged.find((m) => m.name === a.name);
  if (same) same.spots.push(...a.spots); else merged.push(a);
}
const unplaced = Object.entries(trainers).filter(([k, t]) => t.party.length && !placed.has(k) && !isRematch(k)).map(([k]) => k);

// ---------- Write ----------

const commit = readFileSync(join(SRC, "COMMIT"), "utf8").trim();
mkdirSync(OUT, { recursive: true });
const write = (name, data) => writeFileSync(join(OUT, name), JSON.stringify(data, null, 1) + "\n");
write("meta.json", {
  source: "https://github.com/CreamElDudJafar/Pokemon-Emerald-Kaizo",
  commit,
  gameVersion: "1.1",
  credits: [
    "Emerald Kaizo by SinisterHoodedFigure",
    "Decompilation port of Emerald Kaizo by Anastarawneh (CreamElDudJafar/Pokemon-Emerald-Kaizo)",
    "pret's pokeemerald decompilation",
  ],
  config: ["QOL", "AESTHETICS", "BUG_FIXES", "UPDATE1_1"].filter((f) => defines.has(f)),
  variant: "emeraldkaizo",
  // In id order. natureStats: [Atk, Def, Spe, SpA, SpD] each +1 / -1 / 0 (gNatureStatTable).
  natures: natureNames,
  natureStats,
  // Type names in id order (TYPE_NORMAL = 0 ... TYPE_MYSTERY = 9 ... TYPE_DARK = 17).
  types: typeNames,
  // Pairs listed after TYPE_FORESIGHT in gTypeEffectiveness: ignored once Foresight / Odor Sleuth hits the target.
  foresightPairs: foresightPairs,
  aiFlagBits: Object.fromEntries(aiFlagBits.map(([n, b]) => [n, b >>> 0])),
});
write("species.json", species);
write("moves.json", moves);
write("abilities.json", abilities);
write("items.json", items);
write("learnsets.json", learnsets);
write("tmhm-learnsets.json", tmhmLearnsets);
write("trainers.json", trainers);
write("typechart.json", typeChart);
write("typechart-inverse.json", inverseTypeChart);
write("areas.json", merged);

const count = (o) => Object.keys(o).length;
const withParty = Object.values(trainers).filter((t) => t.party.length).length;
console.log(
  `Emerald Kaizo → ${OUT}\n` +
    `species ${count(species)}, moves ${count(moves)}, abilities ${count(abilities)}, items ${count(items)}, ` +
    `learnsets ${count(learnsets)}, trainers ${count(trainers)} (${withParty} with a team, ` +
    `${Object.values(trainers).reduce((n, t) => n + t.party.length, 0)} mons, ${defaultMoveMons} with level-up moves)\n` +
    `areas ${merged.length} (${merged.reduce((n, a) => n + a.spots.length, 0)} spots, ${placed.size} trainers placed; ` +
    `${unplaced.length} first-version trainers with a team not placed, ${ambiguous.length} ambiguous scripts)`,
);
console.log("AI flags:", JSON.stringify(aiFlagCounts));
if (process.argv.includes("--verbose")) {
  for (const a of ambiguous) console.log("ambiguous:", a);
  console.log("unplaced:", unplaced.join(" "));
}
for (const w of warnings.slice(0, 30)) console.warn("warn:", w);
if (warnings.length > 30) console.warn(`…and ${warnings.length - 30} more warnings`);
