// Builds the calculator's Pokémon Unbound data.
//
// Reads data-source/unbound/ (fetch it with scripts/download-unbound.sh):
//   cfru/      Complete Fire Red Upgrade, the engine Unbound runs on: moves, type chart, constants, names.
//   dpe/       Dynamic Pokémon Expansion (Unbound branch): base stats, learnsets, evolutions, dex data.
//   trainers/  The community "Pokémon Unbound 2.1.1.1 Trainers Documentation" sheets (.xlsx): trainer teams.
// and writes JSON into data-source/generated/unbound/ (git-ignored, local only), in the shapes of src/data/types.ts.
// We take facts from the sources; we copy none of their code. CFRU code is read "as if UNBOUND is defined".
//
//   node scripts/build-unbound-data.mjs

import { mkdirSync, readdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { inflateRawSync } from "node:zlib";
import { Defines, loadC, parseTables, preprocess } from "./lib/cparse.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SRC = join(ROOT, "data-source/unbound");
const CFRU = join(SRC, "cfru");
const DPE = join(SRC, "dpe");
const OUT = join(ROOT, "data-source/generated/unbound");

if (!existsSync(join(CFRU, "COMMIT")) || !existsSync(join(DPE, "COMMIT")) || !existsSync(join(SRC, "trainers"))) {
  console.error("Missing data-source/unbound/. Run: sh scripts/download-unbound.sh");
  process.exit(1);
}

const warnings = [];
const warn = (w) => warnings.push(w);

// ---------- Constants ----------

// Unbound builds CFRU with UNBOUND defined; the rest of the switches come from CFRU's src/config.h.
const defines = new Defines({ UNBOUND: "" });
loadC(join(CFRU, "src/config.h"), defines);
for (const f of readdirSync(join(CFRU, "include/constants")).filter((f) => f.endsWith(".h")).sort()) {
  loadC(join(CFRU, "include/constants", f), defines);
}
loadC(join(CFRU, "include/battle.h"), defines); // TYPE_MUL_*, AI_SCRIPT_SEMI_SMART / CHECK_GOOD_MOVE, move flags
// DPE's Unbound branch owns the species list and the dex numbers (they override CFRU's copies).
for (const f of ["species.h", "pokedex.h", "evolution.h", "base_stats.h"]) loadC(join(DPE, "include", f), defines);

const num = (expr) => {
  const v = defines.eval(expr);
  if (Number.isNaN(v)) throw new Error(`Can't evaluate ${JSON.stringify(expr)}`);
  return v;
};
const tryNum = (expr) => defines.eval(expr);
const flagList = (expr) =>
  !expr || expr === "0"
    ? []
    : String(expr)
        .split("|")
        .map((s) => s.trim().replace(/^\(|\)$/g, ""))
        .filter((s) => s && s !== "0");

/** TYPE_ELECTRIC → Electric, SPLIT_PHYSICAL → Physical. */
const title = (constName, prefix = "") =>
  constName
    .slice(prefix.length)
    .toLowerCase()
    .split("_")
    .filter(Boolean)
    .map((w) => w[0].toUpperCase() + w.slice(1))
    .join(" ");

/** For name lookups: upper case, accents and punctuation dropped ("Farfetch'd" → FARFETCHD). */
const norm = (s) =>
  String(s)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/♀/g, "F")
    .replace(/♂/g, "M")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");

// ---------- String tables (.string files: "#org @LABEL" followed by the text) ----------

function readStrings(path) {
  // "#org" isn't a preprocessor directive: hide it from preprocess, which drops directive lines.
  const src = preprocess(readFileSync(path, "utf8").replace(/^#org\b/gm, "@@org"), defines).replace(/^@@org\b/gm, "#org");
  const out = [];
  let cur = null;
  for (const line of src.split(/\r?\n/)) {
    const m = line.match(/^#org\s+@(\S+)/);
    if (m) {
      cur = { label: m[1], lines: [] };
      out.push(cur);
    } else if (cur && line.trim() && !/^[A-Z_]+=/.test(line)) {
      cur.lines.push(line.trim());
    } else if (cur && !line.trim() && cur.lines.length) {
      cur = null; // a blank line ends the entry
    }
  }
  return out
    .filter((e) => e.lines.length)
    .map((e) => ({
      label: e.label,
      text: e.lines.join(" ").replace(/\\e/g, "é").replace(/\\[nlp]/g, " ").replace(/\s+/g, " ").trim(),
    }));
}

// ---------- Moves ----------

const battleMoves = parseTables(loadC(join(CFRU, "src/Tables/battle_moves.c"), defines)).gBattleMoves;
// Z-Moves and Max Moves come after the regular moves; the calculator doesn't model them.
const FIRST_Z_MOVE = num("FIRST_Z_MOVE");
// gMoveNames is in move id order (names cut to 12 characters, as the game shows them: "Petal Storm" is Petal Blizzard).
const moveNameById = readStrings(join(CFRU, "strings/attack_name_table.string")).map((e) => e.text);
// CFRU keeps several move properties in lists (assembly/data/move_tables.json) instead of the flags byte. We add them
// as extra flags, named like Inclement's so the shared UI can read them; CFRU's own FLAG_ names are kept as they are.
const moveTables = JSON.parse(readFileSync(join(CFRU, "assembly/data/move_tables.json"), "utf8"));
const listFlags = {
  gSheerForceBoostedMoves: "FLAG_SHEER_FORCE_BOOST",
  gPunchingMoves: "FLAG_IRON_FIST_BOOST",
  gBitingMoves: "FLAG_STRONG_JAW_BOOST",
  gPulseAuraMoves: "FLAG_MEGA_LAUNCHER_BOOST",
  gBallBombMoves: "FLAG_BALLISTIC",
  gDanceMoves: "FLAG_DANCE",
  gPowderMoves: "FLAG_POWDER",
  gSoundMoves: "FLAG_SOUND",
  gHighCriticalChanceMoves: "FLAG_HIGH_CRIT",
  gAlwaysCriticalMoves: "FLAG_ALWAYS_CRIT",
  gTwoStrikesMoves: "FLAG_TWO_STRIKES",
  gTwoToFiveStrikesMoves: "FLAG_TWO_TO_FIVE_STRIKES",
  gAlwaysHitWhenMinimizedMoves: "FLAG_DMG_MINIMIZE",
  gMoldBreakerMoves: "FLAG_TARGET_ABILITY_IGNORED",
  gIgnoreStatChangesMoves: "FLAG_STAT_STAGES_IGNORED",
  gSubstituteBypassMoves: "FLAG_HIT_IN_SUBSTITUTE",
  gMovesCanUnfreezeAttacker: "FLAG_THAW_USER",
  gPercent25RecoilMoves: "FLAG_RECKLESS_BOOST",
  gPercent33RecoilMoves: "FLAG_RECKLESS_BOOST",
  gPercent50RecoilMoves: "FLAG_RECKLESS_BOOST",
};
const extraFlags = {};
for (const [list, flag] of Object.entries(listFlags)) {
  for (const k of moveTables[list] ?? []) (extraFlags[k] ??= new Set()).add(flag);
}

const moves = {};
for (const [k, m] of Object.entries(battleMoves)) {
  const id = num(k);
  if (id >= FIRST_Z_MOVE) continue;
  if (!moveNameById[id]) warn(`${k}: no name in attack_name_table.string`);
  moves[k] = {
    id,
    name: moveNameById[id] ?? title(k, "MOVE_"),
    type: title(m.type ?? "TYPE_NORMAL", "TYPE_"),
    category: title(m.split ?? "SPLIT_PHYSICAL", "SPLIT_"),
    power: num(m.power ?? 0),
    accuracy: num(m.accuracy ?? 0),
    pp: num(m.pp ?? 0),
    priority: num(m.priority ?? 0),
    effect: !m.effect || m.effect === "0" ? "EFFECT_HIT" : m.effect, // .effect = 0 is EFFECT_HIT
    secondaryEffectChance: num(m.secondaryEffectChance ?? 0),
    target: m.target ?? "MOVE_TARGET_SELECTED",
    flags: [...new Set([...flagList(m.flags), ...(extraFlags[k] ?? [])])],
  };
}

// ---------- Abilities ----------

const abilityDefs = new Defines({ UNBOUND: "" });
loadC(join(CFRU, "include/constants/abilities.h"), abilityDefs);
const abilityKeys = [...abilityDefs.values.entries()]
  .filter(([k, v]) => k.startsWith("ABILITY_") && !/^ABILITY_[A-Z]/.test(v.trim())) // skip aliases (= another ability)
  .map(([k]) => k)
  .filter((k) => k !== "ABILITIES_COUNT" && Number.isFinite(tryNum(k)));
const abilityKeyByNorm = {};
for (const k of abilityKeys) abilityKeyByNorm[norm(k.slice(8))] ??= k;
// gAbilityNames is in ability id order; after it come extra names (gText_AbilityName_*) for "clone" abilities.
const abilityStrings = readStrings(join(CFRU, "strings/ability_name_table.string"));
const abilityNameById = abilityStrings.filter((e) => e.label.startsWith("NAME_")).map((e) => e.text);
// Clone abilities (GetAbilityNameOverride, ability_util.c): some species show another name for an ability ("Solid Rock"
// is Filter on Carracosta). They are the same ability in battle; map each extra name to the ability it shows for.
const cloneAbility = {};
{
  const src = readFileSync(join(CFRU, "src/ability_util.c"), "utf8");
  const body = src.slice(src.indexOf("GetAbilityNameOverride("), src.indexOf("\n}\n", src.indexOf("GetAbilityNameOverride(")));
  let cur = null;
  for (const line of body.split("\n")) {
    const c = line.match(/case\s+(ABILITY_\w+)\s*:/);
    if (c) cur = c[1];
    const r = line.match(/return\s+gText_AbilityName_(\w+)/);
    if (r && cur) {
      const text = abilityStrings.find((e) => e.label === "gText_AbilityName_" + r[1])?.text ?? r[1];
      cloneAbility[norm(text)] = cur;
    }
  }
}
for (const [alias, v] of abilityDefs.values) if (/^ABILITY_[A-Z]/.test(v.trim()) && alias.startsWith("ABILITY_")) cloneAbility[norm(alias.slice(8))] = v.trim();
const abilityDescs = {};
for (const e of readStrings(join(CFRU, "strings/ability_descriptions.string"))) {
  if (!e.label.startsWith("DESC_")) continue;
  const k = abilityKeyByNorm[norm(e.label.slice(5))];
  if (k) abilityDescs[k] ??= e.text;
}
const abilities = {};
for (const k of abilityKeys.sort((a, b) => num(a) - num(b))) {
  const id = num(k);
  if (!abilityNameById[id]) warn(`${k}: no name in ability_name_table.string`);
  // Only the abilities CFRU added have descriptions in its source; Fire Red's own are in the ROM.
  abilities[k] = { id, name: abilityNameById[id] ?? title(k, "ABILITY_"), desc: abilityDescs[k] ?? "" };
}

// ---------- Species ----------

const baseStats = parseTables(loadC(join(DPE, "src/Base_Stats.c"), defines)).gBaseStats;
// One entry uses GNU C's old "[index] value" designator, without the "=": add it.
const evolutionTable = parseTables(
  loadC(join(DPE, "src/Evolution Table.c"), defines).replace(/(\[SPECIES_\w+\])\s*\{/g, "$1 = {"),
).gEvolutionTable;
const dexEntries = parseTables(loadC(join(DPE, "src/Pokedex_Data_Table.c"), defines)).gPokedexEntries;
const speciesNameList = readStrings(join(DPE, "strings/Pokemon_Name_Table.string")).map((e) => e.text);

// Forms whose constant doesn't start with the base name.
const FORM_OF = { SPECIES_DARMANITANZEN: "SPECIES_DARMANITAN", SPECIES_ASHGRENINJA: "SPECIES_GRENINJA" };
/** National dex number: NATIONAL_DEX_<name>, else the longest name prefix that has one (forms, Megas). */
function dexOf(k) {
  const parts = (FORM_OF[k] ?? k).slice(8).split("_");
  for (let n = parts.length; n > 0; n--) {
    const v = tryNum("NATIONAL_DEX_" + parts.slice(0, n).join("_"));
    if (Number.isFinite(v) && defines.values.has("NATIONAL_DEX_" + parts.slice(0, n).join("_"))) return v;
  }
  return 0;
}
const dexWeight = {};
for (const [k, e] of Object.entries(dexEntries)) {
  const n = tryNum(k);
  if (Number.isFinite(n)) dexWeight[n] = num(e.weight ?? 0);
}

function genderRatio(expr) {
  const m = String(expr).match(/PERCENT_FEMALE\(\s*([\d.]+)\s*\)/);
  if (m) return Number(m[1]);
  const v = num(expr);
  if (v === 255) return null;
  if (v === 254) return 100;
  if (v === 0) return 0;
  return Math.round((v * 1000) / 254) / 10;
}

const MEGA_METHODS = new Set(["EVO_MEGA", "EVO_GIGANTAMAX"]);
const evolutions = {};
for (const [k, list] of Object.entries(evolutionTable)) {
  evolutions[k] = (Array.isArray(list) ? list : []).filter(Array.isArray).map((e) => e.map(String)).filter((e) => e[0] !== "EVO_NONE");
}
// Evolution methods whose parameter is a level (the rest hold an item, a move, a type...).
const LEVEL_PARAM_METHODS = new Set([
  "EVO_LEVEL", "EVO_LEVEL_ATK_GT_DEF", "EVO_LEVEL_ATK_EQ_DEF", "EVO_LEVEL_ATK_LT_DEF", "EVO_LEVEL_SILCOON",
  "EVO_LEVEL_CASCOON", "EVO_LEVEL_NINJASK", "EVO_LEVEL_SHEDINJA", "EVO_RAINY_FOGGY_OW", "EVO_TYPE_IN_PARTY",
  "EVO_MALE_LEVEL", "EVO_FEMALE_LEVEL", "EVO_LEVEL_NIGHT", "EVO_LEVEL_DAY", "EVO_LEVEL_SPECIFIC_TIME_RANGE",
  "EVO_NATURE_HIGH", "EVO_NATURE_LOW", "EVO_LEVEL_HOLD_ITEM",
]);

const species = {};
for (const [k, s] of Object.entries(baseStats)) {
  if (k === "SPECIES_NONE" || k === "SPECIES_EGG" || Array.isArray(s) || !s.baseHP) continue;
  if (k.endsWith("_GIGA")) continue; // Gigantamax forms: Dynamax isn't modelled
  const id = num(k);
  const types = [title(s.type1 ?? "TYPE_NORMAL", "TYPE_"), title(s.type2 ?? "TYPE_NORMAL", "TYPE_")];
  const evos = evolutions[k] ?? [];
  const normalEvos = evos.filter((e) => !MEGA_METHODS.has(e[0]));
  const megaEvos = evos.filter((e) => e[0] === "EVO_MEGA" && e[1] !== "ITEM_NONE" && e[3] === "MEGA_VARIANT_STANDARD");
  const dexNum = dexOf(k);
  species[k] = {
    id,
    name: speciesNameList[id] ?? title(k, "SPECIES_"),
    types: types[0] === types[1] ? [types[0]] : types,
    baseStats: {
      hp: num(s.baseHP),
      atk: num(s.baseAttack ?? 0),
      def: num(s.baseDefense ?? 0),
      spa: num(s.baseSpAttack ?? 0),
      spd: num(s.baseSpDefense ?? 0),
      spe: num(s.baseSpeed ?? 0),
    },
    // Slots 0, 1 and 2 (hidden). An empty slot falls back to slot 0 in the game.
    abilities: [s.ability1, s.ability2, s.hiddenAbility].map((a) => (!a || a === "ABILITY_NONE" ? null : a)),
    genderRatio: genderRatio(s.genderRatio ?? "MON_GENDERLESS"),
    growthRate: s.growthRate ?? "GROWTH_MEDIUM_FAST",
    dexNum,
    // Hectograms, from the national dex entry (forms and Megas share their base form's).
    weight: dexWeight[dexNum] ?? 0,
    // Has an evolution other than Mega / Gigantamax (CanSpeciesEvolve, used by Eviolite).
    canEvolve: normalEvos.length > 0,
    ...(normalEvos.length
      ? {
          evolvesTo: [...new Set(normalEvos.map((e) => e[2]))],
          evos: normalEvos.map((e) => [e[0], LEVEL_PARAM_METHODS.has(e[0]) ? Number(tryNum(e[1])) || 0 : 0, e[2]]),
        }
      : {}),
    ...(megaEvos.length ? { megas: Object.fromEntries(megaEvos.map((e) => [e[1], e[2]])) } : {}),
  };
  if (!dexNum) warn(`${k}: no national dex number found`);
}
// The name table is in species id order: check it lines up.
if (species.SPECIES_CHARIZARD?.name !== "Charizard" || species.SPECIES_FLOETTE?.name !== "Floette") {
  throw new Error("Pokemon_Name_Table.string doesn't line up with the species ids");
}

// Forms: a species whose constant extends another's (SPECIES_CHARIZARD_MEGA_X → SPECIES_CHARIZARD) with the same dex
// number is a form of it. DPE has no form tables, so the names are the link.
const FORM_SUFFIX = { A: "Alola", G: "Galar", H: "Hisui", P: "Primal" };
for (const [k, base] of Object.entries(FORM_OF)) {
  if (!species[k] || !species[base]) continue;
  const { id, name, ...rest } = species[k];
  species[k] = { id, name, baseSpecies: base, form: title(k.slice(8).replace(base.slice(8), "")), ...rest };
  (species[base].forms ??= []).push(k);
}
for (const k of Object.keys(species)) {
  if (species[k].baseSpecies) continue;
  const parts = k.slice(8).split("_");
  for (let n = parts.length - 1; n > 0; n--) {
    const base = "SPECIES_" + parts.slice(0, n).join("_");
    if (species[base] && species[base].dexNum === species[k].dexNum && species[k].dexNum) {
      const suffix = parts.slice(n).join("_");
      const { id, name, ...rest } = species[k];
      species[k] = { id, name, baseSpecies: base, form: FORM_SUFFIX[suffix] ?? title(suffix), ...rest };
      (species[base].forms ??= []).push(k);
      break;
    }
  }
}

// ---------- Level-up learnsets ----------

const learnsetDefines = new Defines(Object.fromEntries(defines.values));
learnsetDefines.define("EXPAND_LEARNSETS", "");
const learnsetTables = parseTables(loadC(join(DPE, "src/Learnsets.c"), learnsetDefines));
const learnsets = {};
for (const [k, ptr] of Object.entries(learnsetTables.gLevelUpLearnsets ?? {})) {
  if (!species[k]) continue;
  learnsets[k] = (learnsetTables[ptr] ?? [])
    .filter((e) => typeof e === "string")
    .map((e) => e.match(/^LEVEL_UP_MOVE\(\s*(\d+)\s*,\s*(\w+)\s*\)$/))
    .filter(Boolean)
    .map((m) => [Number(m[1]), m[2]]);
  for (const [, mv] of learnsets[k]) if (!moves[mv]) warn(`${k}: learnset move ${mv} unknown`);
}

// ---------- Items ----------

const itemDefs = new Defines({ UNBOUND: "" });
loadC(join(CFRU, "include/constants/items.h"), itemDefs);
const itemKeys = [...itemDefs.values.keys()].filter(
  (k) =>
    k.startsWith("ITEM_") &&
    k !== "ITEM_NONE" &&
    !/^ITEM_[0-9A-F]{3}$/.test(k) && // unused slots
    !/^ITEM_(TABLES_|TO_)/.test(k) &&
    Number.isFinite(tryNum(k)),
);

const ITEM_NAME_FIX = {
  ITEM_KINGS_ROCK: "King's Rock", ITEM_NEVER_MELT_ICE: "Never-Melt Ice", ITEM_UP_GRADE: "Up-Grade",
  ITEM_X_SP_ATK: "X Sp. Atk", ITEM_X_SP_DEF: "X Sp. Def", ITEM_HP_UP: "HP Up", ITEM_PP_UP: "PP Up",
  ITEM_PP_MAX: "PP Max", ITEM_SS_TICKET: "S.S. Ticket", ITEM_HEAVY_DUTY_BOOTS: "Heavy-Duty Boots",
  ITEM_DNA_SPLICERS: "DNA Splicers", ITEM_N_SOLARIZER: "N-Solarizer", ITEM_N_LUNARIZER: "N-Lunarizer",
  ITEM_OAKS_PARCEL: "Oak's Parcel", ITEM_ENIGMA_BERRY_OLD: "Enigma Berry (old)", ITEM_ULTRANECROZIUM_Z: "Ultranecrozium Z",
  ITEM_POKE_BALL: "Poké Ball", ITEM_POKE_DOLL: "Poké Doll", ITEM_POKE_FLUTE: "Poké Flute", ITEM_TM_CASE: "TM Case",
  ITEM_BRIGHT_POWDER: "Bright Powder", ITEM_SILVER_POWDER: "Silver Powder", ITEM_SMOOTH_ROCK: "Smooth Rock",
  ITEM_LUMIOSE_GALETTE: "Lumiose Galette", ITEM_CASTELIACONE: "Casteliacone", ITEM_MEGA_EARING: "Mega Earring",
  ITEM_POKE_BALL_KEY_ITEM: "Poké Ball (key item)",
};

// Hold effects. CFRU doesn't hold the item table (it's in the ROM), so this is hand-made from the item names, using
// CFRU's ITEM_EFFECT_X names written as HOLD_EFFECT_X. The parameter is the item's "quality" byte as CFRU's battle
// code reads it (ItemId_GetHoldEffectParam): checked uses are noted, the rest follow Fire Red's / the main games' values.
//  - TYPE_BOOSTERS / PLATE / GEM / MEMORY / DRIVE / WEAKNESS_BERRY: the parameter is a TYPE id (damage_calc.c compares
//    it with the move's type; the ×1.2 / ×1.3 is fixed in the code). We also set secondaryId to that type id.
//    The old Fire Red effects (HOLD_EFFECT_FIRE_POWER...) are never read by CFRU, so Charcoal etc. are TYPE_BOOSTERS.
//  - CHOICE_BAND: 0 Band, 1 Specs, 2 Scarf. MACHO_BRACE: 0 Macho Brace, 1-6 Power Weight/Bracer/Belt/Anklet/Lens/Band.
//  - SEEDS: 1 Electric, 2 Grassy, 3 Misty, 4 Psychic. JABOCA_ROWAP_BERRY: 0 physical (Jaboca), 1 special (Rowap).
//  - PRIMAL_ORB: 0 Red Orb, 1 Blue Orb. WIDE_LENS / ZOOM_LENS: % accuracy boost (accuracy_calc.c).
//  - FOCUS_BAND: % chance; Focus Sash is FOCUS_BAND with 100 (CFRU tells it apart by a second item byte: check the id).
//  - RESTORE_HP: flat HP (Sitrus Berry is hard-coded to 1/4 max HP in item_battle_effects.c; 30 is Fire Red's byte).
//  - FLINCH: % chance. SHELL_BELL: divisor of damage dealt. RESTORE_PP: PP restored.
const T = (t) => num("TYPE_" + t.toUpperCase());
const HOLD = {};
const hold = (items, effect, param, secondaryId) => {
  for (const it of [].concat(items)) HOLD["ITEM_" + it] = { effect: "HOLD_EFFECT_" + effect, param, secondaryId };
};
// Status / HP berries and herbs
hold("CHERI_BERRY", "CURE_PAR"); hold("CHESTO_BERRY", "CURE_SLP"); hold("PECHA_BERRY", "CURE_PSN");
hold("RAWST_BERRY", "CURE_BRN"); hold("ASPEAR_BERRY", "CURE_FRZ"); hold("LEPPA_BERRY", "RESTORE_PP", 10);
hold("ORAN_BERRY", "RESTORE_HP", 10); hold("BERRY_JUICE", "RESTORE_HP", 20); hold("SITRUS_BERRY", "RESTORE_HP", 30);
hold("PERSIM_BERRY", "CURE_CONFUSION"); hold("LUM_BERRY", "CURE_STATUS"); hold("MENTAL_HERB", "CURE_ATTRACT");
hold("WHITE_HERB", "RESTORE_STATS");
// Confusion berries (heal 1/3 max HP below 1/4 HP unless OLD_CONFUSION_HEAL_BERRIES; the byte is Fire Red's 8)
hold("FIGY_BERRY", "CONFUSE_SPICY", 8); hold("WIKI_BERRY", "CONFUSE_DRY", 8); hold("MAGO_BERRY", "CONFUSE_SWEET", 8);
hold("AGUAV_BERRY", "CONFUSE_BITTER", 8); hold("IAPAPA_BERRY", "CONFUSE_SOUR", 8);
// Pinch berries (threshold fixed in PINCH_BERRY_CHECK: 1/4 HP, 1/2 with Gluttony; the byte is Fire Red's 4)
hold("LIECHI_BERRY", "ATTACK_UP", 4); hold("GANLON_BERRY", "DEFENSE_UP", 4); hold("SALAC_BERRY", "SPEED_UP", 4);
hold("PETAYA_BERRY", "SP_ATTACK_UP", 4); hold("APICOT_BERRY", "SP_DEFENSE_UP", 4); hold("LANSAT_BERRY", "CRITICAL_UP", 4);
hold("STARF_BERRY", "RANDOM_STAT_UP", 4); hold("MICLE_BERRY", "MICLE_BERRY", 4); hold("CUSTAP_BERRY", "CUSTAP_BERRY", 4);
hold(["ENIGMA_BERRY", "ENIGMA_BERRY_OLD"], "ENIGMA_BERRY"); hold("KEE_BERRY", "KEE_BERRY"); hold("MARANGA_BERRY", "MARANGA_BERRY");
hold("JABOCA_BERRY", "JABOCA_ROWAP_BERRY", 0); hold("ROWAP_BERRY", "JABOCA_ROWAP_BERRY", 1);
// Type-resist berries: the type they weaken (Chilan: Normal, works even when not super effective)
for (const [b, t] of Object.entries({
  OCCA: "Fire", PASSHO: "Water", WACAN: "Electric", RINDO: "Grass", YACHE: "Ice", CHOPLE: "Fighting", KEBIA: "Poison",
  SHUCA: "Ground", COBA: "Flying", PAYAPA: "Psychic", TANGA: "Bug", CHARTI: "Rock", KASIB: "Ghost", HABAN: "Dragon",
  COLBUR: "Dark", BABIRI: "Steel", CHILAN: "Normal", ROSELI: "Fairy",
})) hold(b + "_BERRY", "WEAKNESS_BERRY", T(t), T(t));
// Type boosters (×1.2, Gen 4+): parameter = type
for (const [it, t] of Object.entries({
  SILK_SCARF: "Normal", BLACK_BELT: "Fighting", SHARP_BEAK: "Flying", POISON_BARB: "Poison", SOFT_SAND: "Ground",
  HARD_STONE: "Rock", SILVER_POWDER: "Bug", SPELL_TAG: "Ghost", METAL_COAT: "Steel", CHARCOAL: "Fire",
  MYSTIC_WATER: "Water", MIRACLE_SEED: "Grass", MAGNET: "Electric", TWISTED_SPOON: "Psychic", NEVER_MELT_ICE: "Ice",
  DRAGON_FANG: "Dragon", BLACK_GLASSES: "Dark", SEA_INCENSE: "Water", WAVE_INCENSE: "Water", ROSE_INCENSE: "Grass",
  ODD_INCENSE: "Psychic", ROCK_INCENSE: "Rock",
})) hold(it, "TYPE_BOOSTERS", T(t), T(t));
// Plates, Gems, Memories, Drives: parameter = type
for (const [it, t] of Object.entries({
  FIST: "Fighting", SKY: "Flying", TOXIC: "Poison", EARTH: "Ground", STONE: "Rock", INSECT: "Bug", SPOOKY: "Ghost",
  IRON: "Steel", FLAME: "Fire", SPLASH: "Water", MEADOW: "Grass", ZAP: "Electric", MIND: "Psychic", ICICLE: "Ice",
  DRACO: "Dragon", DREAD: "Dark", PIXIE: "Fairy",
})) hold(it + "_PLATE", "PLATE", T(t), T(t));
for (const t of ["Normal", "Fighting", "Flying", "Poison", "Ground", "Rock", "Bug", "Ghost", "Steel", "Fire", "Water",
  "Grass", "Electric", "Psychic", "Ice", "Dragon", "Dark", "Fairy"]) {
  hold(t.toUpperCase() + "_GEM", "GEM", T(t), T(t));
  if (t !== "Normal") hold(t.toUpperCase() + "_MEMORY", "MEMORY", T(t), T(t));
}
hold("BURN_DRIVE", "DRIVE", T("Fire"), T("Fire")); hold("DOUSE_DRIVE", "DRIVE", T("Water"), T("Water"));
hold("SHOCK_DRIVE", "DRIVE", T("Electric"), T("Electric")); hold("CHILL_DRIVE", "DRIVE", T("Ice"), T("Ice"));
// Stat and damage items
hold("CHOICE_BAND", "CHOICE_BAND", 0); hold("CHOICE_SPECS", "CHOICE_BAND", 1); hold("CHOICE_SCARF", "CHOICE_BAND", 2);
hold("MACHO_BRACE", "MACHO_BRACE", 0); hold("POWER_WEIGHT", "MACHO_BRACE", 1); hold("POWER_BRACER", "MACHO_BRACE", 2);
hold("POWER_BELT", "MACHO_BRACE", 3); hold("POWER_ANKLET", "MACHO_BRACE", 4); hold("POWER_LENS", "MACHO_BRACE", 5);
hold("POWER_BAND", "MACHO_BRACE", 6);
hold("LIFE_ORB", "LIFE_ORB"); hold("EXPERT_BELT", "EXPERT_BELT"); hold("MUSCLE_BAND", "MUSCLE_BAND");
hold("WISE_GLASSES", "WISE_GLASSES"); hold("METRONOME", "METRONOME"); hold("EVIOLITE", "EVIOLITE");
hold("ASSAULT_VEST", "ASSAULT_VEST"); hold("LIGHT_BALL", "LIGHT_BALL"); hold("THICK_CLUB", "THICK_CLUB");
hold("METAL_POWDER", "METAL_POWDER"); hold("QUICK_POWDER", "QUICK_POWDER"); hold("DEEP_SEA_TOOTH", "DEEP_SEA_TOOTH");
hold("DEEP_SEA_SCALE", "DEEP_SEA_SCALE"); hold("SOUL_DEW", "SOUL_DEW"); hold("ADAMANT_ORB", "ADAMANT_ORB");
hold("LUSTROUS_ORB", "LUSTROUS_ORB"); hold("GRISEOUS_ORB", "GRISEOUS_ORB"); hold("LUCKY_PUNCH", "LUCKY_PUNCH");
hold("LEEK", "STICK"); hold(["SCOPE_LENS", "RAZOR_CLAW"], "SCOPE_LENS");
hold(["BRIGHT_POWDER", "LAX_INCENSE"], "EVASION_UP", 10); hold("WIDE_LENS", "WIDE_LENS", 10); hold("ZOOM_LENS", "ZOOM_LENS", 20);
hold("QUICK_CLAW", "QUICK_CLAW", 20); hold(["KINGS_ROCK", "RAZOR_FANG"], "FLINCH", 10); hold("SHELL_BELL", "SHELL_BELL", 8);
hold("FOCUS_BAND", "FOCUS_BAND", 10); hold("FOCUS_SASH", "FOCUS_BAND", 100);
hold("LEFTOVERS", "LEFTOVERS"); hold("BLACK_SLUDGE", "BLACK_SLUDGE"); hold("ROCKY_HELMET", "ROCKY_HELMET");
hold("TOXIC_ORB", "TOXIC_ORB"); hold("FLAME_ORB", "FLAME_ORB"); hold("STICKY_BARB", "STICKY_BARB");
hold("IRON_BALL", "IRON_BALL"); hold("LAGGING_TAIL", "LAGGING_TAIL"); hold(["FULL_INCENSE"], "LAGGING_TAIL");
hold("AIR_BALLOON", "AIR_BALLOON"); hold("FLOAT_STONE", "FLOAT_STONE"); hold("RING_TARGET", "RING_TARGET");
hold("SAFETY_GOGGLES", "SAFETY_GOGGLES"); hold("PROTECTIVE_PADS", "PROTECTIVE_PADS"); hold("HEAVY_DUTY_BOOTS", "HEAVY_DUTY_BOOTS");
hold("UTILITY_UMBRELLA", "UTILITY_UMBRELLA"); hold("WEAKNESS_POLICY", "WEAKNESS_POLICY"); hold("BLUNDER_POLICY", "BLUNDER_POLICY");
hold("ABSORB_BULB", "ABSORB_BULB"); hold("CELL_BATTERY", "CELL_BATTERY"); hold("LUMINOUS_MOSS", "LUMINOUS_MOSS");
hold("SNOWBALL", "SNOWBALL"); hold("ADRENALINE_ORB", "ADRENALINE_ORB"); hold("THROAT_SPRAY", "THROAT_SPRAY");
hold("EJECT_BUTTON", "EJECT_BUTTON"); hold("EJECT_PACK", "EJECT_PACK"); hold("RED_CARD", "RED_CARD");
hold("ROOM_SERVICE", "ROOM_SERVICE"); hold("POWER_HERB", "POWER_HERB"); hold("SHED_SHELL", "SHED_SHELL");
hold("BIG_ROOT", "BIG_ROOT"); hold("BINDING_BAND", "BINDING_BAND"); hold("GRIP_CLAW", "GRIP_CLAW");
hold("LIGHT_CLAY", "LIGHT_CLAY"); hold("TERRAIN_EXTENDER", "TERRAIN_EXTENDER"); hold("SMOOTH_ROCK", "SMOOTH_ROCK");
hold("DAMP_ROCK", "DAMP_ROCK"); hold("HEAT_ROCK", "HEAT_ROCK"); hold("ICY_ROCK", "ICY_ROCK"); hold("DESTINY_KNOT", "DESTINY_KNOT");
hold("ELECTRIC_SEED", "SEEDS", 1); hold("GRASSY_SEED", "SEEDS", 2); hold("MISTY_SEED", "SEEDS", 3); hold("PSYCHIC_SEED", "SEEDS", 4);
hold("RED_ORB", "PRIMAL_ORB", 0); hold("BLUE_ORB", "PRIMAL_ORB", 1); hold("RUSTED_SWORD", "RUSTED_SWORD");
hold("RUSTED_SHIELD", "RUSTED_SHIELD");
// Out-of-battle effects (kept so the item shows up with its effect)
hold("EXP_SHARE", "EXP_SHARE"); hold("LUCKY_EGG", "LUCKY_EGG"); hold(["AMULET_COIN", "LUCK_INCENSE"], "DOUBLE_PRIZE", 10);
hold(["CLEANSE_TAG", "PURE_INCENSE"], "REPEL"); hold("SMOKE_BALL", "CAN_ALWAYS_RUN"); hold("SOOTHE_BELL", "HAPPINESS_UP");
hold("EVERSTONE", "PREVENT_EVOLVE"); hold("UP_GRADE", "UP_GRADE"); hold("DRAGON_SCALE", "DRAGON_SCALE");
hold("ABILITY_CAPSULE", "ABILITY_CAPSULE");

const items = {};
for (const k of itemKeys.sort((a, b) => num(a) - num(b))) {
  const h = HOLD[k];
  const evoMega = /ITE(_X|_Y)?$/.test(k) && Object.values(species).some((s) => s.megas?.[k]);
  const effect = h?.effect ?? (evoMega ? "HOLD_EFFECT_MEGA_STONE" : undefined);
  items[k] = {
    id: num(k),
    name: ITEM_NAME_FIX[k] ?? title(k, "ITEM_"),
    ...(effect ? { holdEffect: effect } : {}),
    ...(h?.param !== undefined ? { holdEffectParam: h.param } : {}),
    ...(h?.secondaryId !== undefined ? { secondaryId: h.secondaryId } : {}),
    pocket: k.endsWith("_BERRY") || k === "ITEM_ENIGMA_BERRY_OLD" ? "POCKET_BERRIES"
      : /_BALL$/.test(k) && !["ITEM_IRON_BALL", "ITEM_LIGHT_BALL", "ITEM_SMOKE_BALL"].includes(k) ? "POCKET_POKE_BALLS"
      : "POCKET_ITEMS",
  };
}
for (const k of Object.keys(HOLD)) if (!items[k]) warn(`hold-effect table: ${k} isn't an item constant`);

// Natural Gift: assembly/data/item_tables.s lists `.hword ITEM_X` then `.byte TYPE_Y, power`.
{
  const s = readFileSync(join(CFRU, "assembly/data/item_tables.s"), "utf8");
  const ng = s.slice(s.indexOf("gNaturalGiftTable:"));
  let n = 0;
  for (const m of ng.matchAll(/\.hword\s+(ITEM_\w+)\s*\n\s*\.byte\s+(TYPE_\w+)\s*,\s*(\d+)/g)) {
    if (!items[m[1]]) continue;
    items[m[1]].naturalGift = { type: title(m[2], "TYPE_"), power: Number(m[3]) };
    n++;
  }
  if (n < 60) warn(`Natural Gift: only ${n} berries found`);
}

// ---------- Types, type chart ----------

const NUMBER_OF_MON_TYPES = num("NUMBER_OF_MON_TYPES");
const typeConsts = [...defines.values.keys()]
  .filter((n) => /^TYPE_[A-Z]+$/.test(n) && !["TYPE_NONE", "TYPE_ROOSTLESS", "TYPE_BLANK", "TYPE_FORESIGHT", "TYPE_ENDTABLE"].includes(n))
  .map((n) => [n, num(n)])
  .filter(([, v]) => v < NUMBER_OF_MON_TYPES)
  .sort((a, b) => a[1] - b[1]);
// Type names by id. Ids with no real type (Roostless, Blank, unused) hold placeholders so indexes line up.
const typeNames = Array.from({ length: NUMBER_OF_MON_TYPES }, (_, i) =>
  i === num("TYPE_ROOSTLESS") ? "Roostless" : i === num("TYPE_BLANK") ? "Blank" : "???");
for (const [n, v] of typeConsts) typeNames[v] = title(n, "TYPE_");

const typeTable = parseTables(loadC(join(CFRU, "src/Tables/type_tables.h"), defines)).gTypeEffectiveness;
const MUL = { TYPE_MUL_NO_EFFECT: 0, TYPE_MUL_NOT_EFFECTIVE: 0.5, TYPE_MUL_NORMAL: 1, TYPE_MUL_SUPER_EFFECTIVE: 2 };
const typeChart = {};
const inverseTypeChart = {};
for (const [atk] of typeConsts) {
  const row = typeTable[atk] ?? {};
  typeChart[title(atk, "TYPE_")] = {};
  inverseTypeChart[title(atk, "TYPE_")] = {};
  for (const [def] of typeConsts) {
    // A pair left out of the table is TYPE_MUL_NO_DATA, which changes nothing (×1).
    const m = row[def] ? MUL[row[def]] : 1;
    if (m === undefined) throw new Error(`type chart: ${atk} vs ${def} = ${row[def]}`);
    typeChart[title(atk, "TYPE_")][title(def, "TYPE_")] = m;
    // Inverse battles (ModulateDmgByType): immune and resisted become super effective, super effective becomes resisted.
    inverseTypeChart[title(atk, "TYPE_")][title(def, "TYPE_")] = m === 0 || m === 0.5 ? 2 : m === 2 ? 0.5 : 1;
  }
}

// ---------- Natures ----------

// Natures in id order. natureStats: [Atk, Def, Spe, SpA, SpD] each +1 / -1 / 0: nature n raises stat n / 5 and lowers
// stat n % 5 (neutral when they're the same), as in the main games' table.
const NATURES = ["Hardy", "Lonely", "Brave", "Adamant", "Naughty", "Bold", "Docile", "Relaxed", "Impish", "Lax", "Timid",
  "Hasty", "Serious", "Jolly", "Naive", "Modest", "Mild", "Quiet", "Bashful", "Rash", "Calm", "Gentle", "Sassy",
  "Careful", "Quirky"];
const natureStats = Object.fromEntries(NATURES.map((n, i) => {
  const v = [0, 0, 0, 0, 0];
  if (Math.floor(i / 5) !== i % 5) { v[Math.floor(i / 5)] = 1; v[i % 5] = -1; }
  return [n, v];
}));

// ---------- Trainer sheets (.xlsx = zip of XML) ----------

/** The files of a zip archive, by name (stored or deflated entries; no zip64). */
function unzip(buf) {
  let eocd = buf.length - 22;
  while (eocd >= 0 && buf.readUInt32LE(eocd) !== 0x06054b50) eocd--;
  if (eocd < 0) throw new Error("not a zip file");
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const files = {};
  for (let i = 0; i < count; i++) {
    const method = buf.readUInt16LE(p + 10);
    const size = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const offset = buf.readUInt32LE(p + 42);
    const name = buf.toString("utf8", p + 46, p + 46 + nameLen);
    const start = offset + 30 + buf.readUInt16LE(offset + 26) + buf.readUInt16LE(offset + 28);
    const data = buf.subarray(start, start + size);
    files[name] = method === 8 ? inflateRawSync(data) : data;
    p += 46 + nameLen + extraLen + commentLen;
  }
  return files;
}

const xmlText = (s) =>
  s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d))).replace(/&amp;/g, "&");

/** Sheets of an .xlsx workbook in order: { name, rows } with rows[r][c] = cell text (sparse). */
function readXlsx(path) {
  const f = unzip(readFileSync(path));
  const str = (name) => f[name]?.toString("utf8") ?? "";
  const shared = [...str("xl/sharedStrings.xml").matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) =>
    xmlText([...m[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join("")));
  const rels = {};
  for (const m of str("xl/_rels/workbook.xml.rels").matchAll(/<Relationship [^>]*>/g)) {
    rels[m[0].match(/Id="([^"]+)"/)[1]] = m[0].match(/Target="([^"]+)"/)[1].replace(/^\/?(xl\/)?/, "xl/");
  }
  return [...str("xl/workbook.xml").matchAll(/<sheet [^>]*>/g)].map((m) => {
    const name = xmlText(m[0].match(/name="([^"]+)"/)[1]);
    const xml = str(rels[m[0].match(/r:id="([^"]+)"/)[1]]);
    const rows = [];
    for (const r of xml.matchAll(/<row [^>]*?r="(\d+)"[^>]*?(?:\/>|>([\s\S]*?)<\/row>)/g)) {
      const row = [];
      for (const c of (r[2] ?? "").matchAll(/<c ([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const ref = c[1].match(/r="([A-Z]+)\d+"/)[1];
        let col = 0;
        for (const ch of ref) col = col * 26 + ch.charCodeAt(0) - 64;
        const type = c[1].match(/t="(\w+)"/)?.[1];
        const body = c[2] ?? "";
        let v;
        if (type === "s") v = shared[Number(body.match(/<v>([\s\S]*?)<\/v>/)?.[1])];
        else if (type === "inlineStr") v = xmlText([...body.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join(""));
        else v = body.match(/<v>([\s\S]*?)<\/v>/) ? xmlText(body.match(/<v>([\s\S]*?)<\/v>/)[1]) : undefined;
        if (v !== undefined && String(v).trim() !== "") row[col - 1] = String(v).trim();
      }
      rows[Number(r[1]) - 1] = row;
    }
    return { name, rows };
  });
}

// ---------- Name lookups for the sheets ----------

const speciesByName = {};
for (const [k, s] of Object.entries(species)) {
  if (!s.baseSpecies) speciesByName[norm(s.name)] ??= k;
  speciesByName[norm(k.slice(8))] ??= k;
}
const moveByName = {};
for (const [k, m] of Object.entries(moves)) {
  moveByName[norm(k.slice(5))] ??= k;
  moveByName[norm(m.name)] ??= k;
}
const abilityByName = {};
for (const [k, a] of Object.entries(abilities)) {
  abilityByName[norm(k.slice(8))] ??= k;
  abilityByName[norm(a.name)] ??= k;
}
const itemByName = {};
for (const [k, it] of Object.entries(items)) {
  itemByName[norm(k.slice(5))] ??= k;
  itemByName[norm(it.name)] ??= k;
}
// Spellings the doc uses that differ from the source's constants.
// Guess: a plain "Nidoran" (Picnicker Nancy) is taken as the female one.
const SPECIES_ALIAS = { NIDORANF: "SPECIES_NIDORAN_F", NIDORANM: "SPECIES_NIDORAN_M", NIDORAN: "SPECIES_NIDORAN_F" };
const MOVE_ALIAS = { VISEGRIP: "MOVE_VICEGRIP", HEATTWAVE: "MOVE_HEATWAVE" };
const ITEM_ALIAS = {
  STICK: "ITEM_LEEK", KANGASKHITE: "ITEM_KANGASKHANITE", AERODACTITE: "ITEM_AERODACTYLITE", HOUNDOOMITE: "ITEM_HOUNDOOMINITE",
  WEAKMESSPOLICY: "ITEM_WEAKNESS_POLICY", XDEFENSE: "ITEM_X_DEFEND", XSPATK: "ITEM_X_SP_ATK", XSPDEF: "ITEM_X_SP_DEF",
};
const unknown = { species: new Map(), moves: new Map(), abilities: new Map(), items: new Map() };
const miss = (kind, name, where) => {
  if (!unknown[kind].has(name)) unknown[kind].set(name, where);
};

const REGIONAL = { ALOLAN: "A", GALARIAN: "G", HISUIAN: "H" };
/** "Mega Absol" → { species: SPECIES_ABSOL, mega: true }; "Alolan Ninetales" → SPECIES_NINETALES_A; notes dropped. */
function lookupSpecies(raw, where) {
  const clean = raw.replace(/\[[^\]]*\]|\([^)]*\)/g, "").replace(/\s+/g, " ").trim();
  let name = clean;
  let mega = false;
  if (SPECIES_ALIAS[norm(name)]) return { species: SPECIES_ALIAS[norm(name)], mega, clean };
  if (/^Mega /i.test(name)) { mega = true; name = name.slice(5).replace(/ [XY]$/i, ""); }
  if (/^Primal /i.test(name)) { mega = true; name = name.slice(7); }
  name = name.replace(/^A[.,]\s*/, "Alolan ").replace(/^G[.,]\s*/, "Galarian ").replace(/^H[.,]\s*/, "Hisuian ");
  name = name.replace(/^(\S+) M$/, "$1"); // "Meowstic M": the male form is the base species
  const reg = name.match(/^(Alolan|Galarian|Hisuian) (.+)$/i);
  let k;
  if (reg) {
    const regional = `${speciesByName[norm(reg[2])]}_${REGIONAL[reg[1].toUpperCase()]}`;
    if (species[regional]) k = regional;
  }
  k ??= SPECIES_ALIAS[norm(name)] ?? speciesByName[norm(name)];
  if (!k) {
    // "Rotom-Wash", "Lycanroc Dusk", "Darmanitan-Galar": base name plus a form word
    const m = name.match(/^(.+?)[\s-]+(.+)$/);
    if (m && speciesByName[norm(m[1])]) {
      const base = speciesByName[norm(m[1])];
      const formNorm = norm(m[2]);
      k = (species[base].forms ?? []).find((f) => norm(f.slice(base.length + 1)) === formNorm || norm(species[f].form) === formNorm || norm(species[f].form).startsWith(formNorm));
    }
  }
  if (!k) miss("species", raw, where);
  return { species: k ?? null, mega, clean };
}
function lookupMove(raw, where) {
  const n = norm(raw);
  const k = MOVE_ALIAS[n] ?? moveByName[n];
  if (!k) miss("moves", raw, where);
  return k ?? null;
}
function lookupAbility(raw, where) {
  const k = abilityByName[norm(raw)] ?? cloneAbility[norm(raw)];
  if (!k) miss("abilities", raw, where);
  return k ?? null;
}
function lookupItem(raw, where) {
  if (!raw || /^(none|-|n\/a)$/i.test(raw.trim())) return null;
  const n = norm(raw);
  const k = ITEM_ALIAS[n] ?? itemByName[n] ?? itemByName[n.replace(/BERRY$/, "") + "BERRY"];
  if (!k) miss("items", raw, where);
  return k ?? null;
}
/** "X Speed x2, Full Restore" → [ITEM_X_SPEED, ITEM_X_SPEED, ITEM_FULL_RESTORE]. */
function trainerItems(raw, where) {
  if (!raw || /^none$/i.test(raw.trim())) return [];
  const out = [];
  for (const part of raw.split(/[,;\/]| and /)) {
    const m = part.trim().match(/^(.*?)(?:\s*[x×]\s*(\d+))?$/i);
    if (!m || !m[1]) continue;
    const k = lookupItem(m[1], where);
    if (k) for (let i = 0; i < Number(m[2] ?? 1); i++) out.push(k);
  }
  return out;
}

/** The moves a Pokémon knows when the game creates it without custom moves: its level-up moves up to its level, in
 *  order, keeping the last four (Fire Red's initial-moveset rule, which CFRU keeps). */
function defaultMoves(sp, level) {
  const known = [];
  for (const [lv, mv] of learnsets[sp] ?? []) {
    if (lv > level) break;
    if (known.includes(mv)) continue;
    if (known.length === 4) known.shift();
    known.push(mv);
  }
  return known;
}

// ---------- Trainer helpers ----------

const STAT6 = (hp, atk, def, spa, spd, spe) => ({ hp, atk, def, spe, spa, spd });
const IV31 = STAT6(31, 31, 31, 31, 31, 31);
const EV0 = STAT6(0, 0, 0, 0, 0, 0);
const DIFFICULTIES = ["insane", "expert", "difficult"];
const DIFF_TITLE = { insane: "Insane", expert: "Expert", difficult: "Difficult" };
// AI flags (CFRU's bits: CHECK_BAD_MOVE 1, SEMI_SMART 2, CHECK_GOOD_MOVE 4). Trainers' own flags are in the ROM. Guess:
// bosses get the "smart trainer" value 7, as Fire Red's gym leaders have; regular trainers get CHECK_BAD_MOVE, to which
// GetAIFlags adds SEMI_SMART on Expert and Insane difficulty.
const BOSS_AI = ["AI_SCRIPT_CHECK_BAD_MOVE", "AI_SCRIPT_SEMI_SMART", "AI_SCRIPT_CHECK_GOOD_MOVE"];
const REGULAR_AI = ["AI_SCRIPT_CHECK_BAD_MOVE"];
const WILD_AI = ["AI_SCRIPT_CHECK_BAD_MOVE", "AI_SCRIPT_SEMI_SMART"];
// Classes that build_pokemon.c scales as bosses (IsBossTrainerClassForLevelScaling: Leader, Elite Four, Champion,
// Rival 2, Boss, Successor, Light of Ruin leader), recognised from the names in the doc.
const BOSS_NAME = /^(Leader|Sinnoh Leader|Elite Four|Champion|Boss|Successor|Sucessor|Rival|Battleground|Light of Ruin Aklove|Title Defense (Zeph|Jax|Rival))\b/i;

/** "Leader Mirskle" → LEADER_MIRSKLE. */
const keyOf = (s) =>
  s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/&/g, " and ").toUpperCase()
    .replace(/[^A-Z0-9]+/g, "_").replace(/^_|_$/g, "");

const trainers = {};
const areas = [];
let nextId = 1;
function addTrainer(key, t) {
  let k = key;
  for (let n = 2; trainers[k]; n++) k = `${key}_${n}`;
  trainers[k] = { id: nextId++, ...t };
  return k;
}

// Hidden Power's type comes from the IVs' lowest bits (HP, Atk, Def, Spe, SpA, SpD), as in the main games. For a doc
// entry "Hidden Power Fire" we give the Pokémon the 30/31 IVs that make that type with the most 31s.
const HP_TYPES = ["Fighting", "Flying", "Poison", "Ground", "Rock", "Bug", "Ghost", "Steel", "Fire", "Water", "Grass",
  "Electric", "Psychic", "Ice", "Dragon", "Dark"];
const HP_IVS = {};
for (let mask = 63; mask >= 0; mask--) {
  const bits = [0, 1, 2, 3, 4, 5].map((i) => (mask >> i) & 1); // hp, atk, def, spe, spa, spd
  const t = HP_TYPES[Math.floor(((bits[0] + 2 * bits[1] + 4 * bits[2] + 8 * bits[3] + 16 * bits[4] + 32 * bits[5]) * 15) / 63)];
  const ones = bits.reduce((a, b) => a + b, 0);
  if (!HP_IVS[t] || ones > HP_IVS[t].ones) {
    const iv = bits.map((b) => 30 + b);
    HP_IVS[t] = { ones, ivs: STAT6(iv[0], iv[1], iv[2], iv[4], iv[5], iv[3]) };
  }
}

/** One boss Pokémon from a sheet column. */
function bossMon(get, c, where) {
  const name = get("Pokemon Names", c) ?? get("Pokemon Name", c);
  const { species: sp, clean } = lookupSpecies(name, where);
  const levelRaw = get("Level", c);
  const level = Math.round(Number(levelRaw));
  if (!Number.isFinite(level) || level <= 0) warn(`${where}: ${clean}: no level (${levelRaw})`);
  // "Pressure → Magic Bounce": the ability before Mega Evolving. "Flower Veil / Aroma Veil": the first one.
  const abilityRaw = (get("Ability", c) ?? "").split("→")[0].split("/")[0].trim();
  let ability = abilityRaw ? lookupAbility(abilityRaw, where) : null;
  const slots = sp ? species[sp].abilities : [];
  let abilityNum = ability ? slots.indexOf(ability) : 0;
  // A Mega / Primal listed with only its new ability ("Desolate Land"): before it changes, it has its base ability.
  const formHas = sp && ability && abilityNum < 0 && (species[sp].forms ?? []).some((f) => species[f].abilities.includes(ability));
  if (formHas) {
    abilityNum = 0;
    ability = slots[0];
  } else if (ability && abilityNum < 0) {
    warn(`${where}: ${clean} has ${abilities[ability]?.name}, not one of its abilities`);
    abilityNum = 0;
  }
  const movesRaw = get("Moves", c, true);
  let mvs = movesRaw.filter(Boolean);
  let hpType = null;
  // "default moveset" (or nothing): the game's level-up moves at that level.
  if (!mvs.length || mvs.some((m) => /default/i.test(m))) mvs = sp ? defaultMoves(sp, level) : [];
  else {
    mvs = mvs.map((m) => {
      const hp = m.match(/^Hidden Power\s*\(?\s*([A-Za-z]+)\s*\??\s*\)?$/i);
      if (hp && HP_IVS[title(hp[1].toUpperCase())]) { hpType = title(hp[1].toUpperCase()); return "MOVE_HIDDENPOWER"; }
      return lookupMove(m, where);
    }).filter(Boolean);
  }
  const ev = (label) => Math.round(Number(get(label, c) ?? 0)) || 0;
  const nature = get("Nature", c)?.replace(/\?/g, "");
  return {
    species: sp,
    level,
    item: lookupItem(get("Held Item", c), where),
    abilityNum,
    ability: ability ?? slots[0] ?? "ABILITY_NONE",
    nature: nature && NATURES.includes(nature.trim()) ? nature.trim() : (nature ? (warn(`${where}: nature ${nature}`), null) : null),
    // IVs aren't in the doc. Insane gives every trainer 31s; bosses' spreads likely do too on the other difficulties.
    ivs: hpType ? { ...HP_IVS[hpType].ivs } : { ...IV31 },
    evs: STAT6(ev("HP EVs"), ev("Attack EVs"), ev("Defense EVs"), ev("Special Attack EVs"), ev("Special Defense EVs"), ev("Speed EVs")),
    spread: "Trainer doc",
    moves: mvs,
    note: [/\(([^)]*)\)/.exec(name)?.[1], hpType ? `Hidden Power ${hpType}` : ""].filter(Boolean).join(", ") || undefined,
  };
}

/** Scaling fields for a team: see trainerMonLevel in src/data/unbound.ts. */
function withScaling(party, scaling) {
  const lv = party.map((m) => m.level);
  const max = Math.max(...lv);
  const min = Math.min(...lv);
  return party.map((m) => {
    const { level, note, ...rest } = m;
    // boss: ModifySpeciesAndLevelForBossBattle, highest + (level - team max) + 1. pseudoBoss: the generic rule for a
    // trainer with custom moves (no level subtractor), average + (level - team min). wild: GetScaledWildBossLevel,
    // average + 1. All never go below the doc's level.
    const levelOffset = scaling === "boss" ? level - max + 1 : scaling === "wild" ? 1 : level - min;
    const { species: sp, ...others } = rest;
    return { species: sp, levelOffset, level, scaling, ...others };
  });
}

// ---------- Boss sheets (one file per difficulty) ----------

const BLOCK_START = new Set(["Name", "Location", "Name (event)", "Location / Event"]);
const SKIP_SHEETS = new Set(["Template", "EV Spreads", "Abilities", "Abilities2"]);
const parsedBossSheets = {}; // difficulty → sheet name → count
const skippedPartners = [];

for (const diff of DIFFICULTIES) {
  const sheets = readXlsx(join(SRC, "trainers", diff + ".xlsx"));
  for (const sheet of sheets) {
    if (SKIP_SHEETS.has(sheet.name)) continue;
    const isWild = sheet.name === "Boss Wild Battles";
    const rows = sheet.rows;
    // Columns from a "YOUR PARTNERS' TEAMS" heading on: the player's partner, not an opponent.
    let partnerCol = Infinity;
    // Rival sheet: "PLAYER CHOSE X" headings over each starter's version.
    const groupHeads = {};
    rows.forEach((r) => (r ?? []).forEach((v, c) => {
      if (c > 0 && !r[0] && /PARTNER/i.test(v)) partnerCol = Math.min(partnerCol, c);
      if (c > 0 && !r[0] && /^PLAYER CHOSE /i.test(v)) groupHeads[c] = title(v.replace(/^PLAYER CHOSE /i, "").toUpperCase());
    }));
    const starts = [];
    // A block starts at its first header row ("Name" followed by "Location" is one block).
    rows.forEach((r, i) => r && BLOCK_START.has(r[0]) && !BLOCK_START.has(rows[i - 1]?.[0]) && starts.push(i));
    const spotsByBlock = [];
    starts.forEach((start, bi) => {
      const end = starts[bi + 1] ?? rows.length;
      const block = rows.slice(start, end);
      const labelRow = {};
      block.forEach((r, i) => { if (r?.[0] && !(r[0] in labelRow)) labelRow[r[0]] = i; });
      const levelLabel = Object.keys(labelRow).find((l) => /^(Level|Minimum Level)/i.test(l));
      const get = (label, c, four = false) => {
        const key = label === "Level" ? levelLabel : label;
        const i = labelRow[key];
        if (i === undefined) return four ? [] : undefined;
        if (four) return [0, 1, 2, 3].map((d) => block[i + d]?.[c]);
        return block[i]?.[c];
      };
      const nameRowLabel = labelRow["Pokemon Names"] !== undefined ? "Pokemon Names" : "Pokemon Name";
      const nameRow = block[labelRow[nameRowLabel]] ?? [];
      const cols = [];
      // A Pokémon column has a name and a level (side notes, like the auras' blocked moves, have no level).
      nameRow.forEach((v, c) => {
        if (c <= 0 || !v) return;
        if (Number(get("Level", c)) > 0) cols.push(c);
        else if (get("Ability", c)) warn(`${diff}/${sheet.name}/${block[0][1]}: ${v} has no level; skipped`);
      });
      // The row under the EVs (or Boosts) names each column's trainer: "Leader Mirskle - Insane".
      const lastIdx = Math.max(labelRow["Speed EVs"] ?? -1, labelRow["Boosts"] ?? -1);
      const tagRow = block[lastIdx + 1]?.[0] ? [] : (block[lastIdx + 1] ?? []);
      const head = block[0][1] ?? "";
      const gimmicks = get("Fight Gimmicks", 1) ?? "";
      const location = get("Location", 1) ?? get("Location / Event", 1);
      const where = `${diff}/${sheet.name}/${head}`;
      // Group the columns into trainers: by the tag row when it names them, else by runs of adjacent columns.
      const groups = [];
      for (const c of cols) {
        if (c >= partnerCol) { skippedPartners.push(`${where} col ${c}`); continue; }
        const tag = (tagRow[c] ?? "")
          .replace(/\s*[-–]\s*(Insane|Expert|Difficult)\s*$/i, "").replace(/\s*\[(Insane|Expert|Difficult)\]\s*$/i, "")
          .replace(/:\s*\S+\s*\d+\s*$/, "").replace(/^\d+(\.0)?$/, "").trim();
        const prev = groups[groups.length - 1];
        const adjacent = prev && c === prev.cols[prev.cols.length - 1] + 1;
        const sameTag = prev && (norm(tag) === norm(prev.tag) || !tag);
        if (prev && adjacent && sameTag && !(c in groupHeads)) prev.cols.push(c);
        else groups.push({ tag, cols: [c], head: groupHeads[c] ?? groupHeads[Object.keys(groupHeads).filter((h) => Number(h) <= c).pop()] });
      }
      const spot = [];
      for (const g of groups) {
        let name;
        if (isWild) name = `Wild ${lookupSpecies(nameRow[g.cols[0]], where).clean}`;
        else if (sheet.name === "Rival") name = g.tag || `Rival ${bi + 1} (Player Chose ${g.head ?? "?"})`;
        else if (g.tag && !/^Rival$/i.test(g.tag)) name = g.tag;
        else name = head.replace(/^\d+\.\s*/, "").replace(/\s*\[[^\]]*\]/g, "").replace(/\s*\((?!Player)[^)]*\)/g, "").replace(/NOT UPDATED.*$/i, "").trim();
        name = name.replace(/\[Player Chose (\w+)\]/i, "(Player Chose $1)").replace(/\bSucessor\b/, "Successor").replace(/\bSwitzer\b/, "Switzer").replace(/\s+/g, " ").trim();
        // Gym sheet headers are "1. Mirskle (Grass)": the tag row has the class ("Leader Mirskle").
        const party = g.cols.map((c) => bossMon(get, c, where)).filter((m) => m.species);
        if (!party.length) continue;
        const scaling = isWild ? "wild" : BOSS_NAME.test(name) ? "boss" : "pseudoBoss";
        const cls = isWild ? "Wild Boss" : (name.match(/^(Leader|Sinnoh Leader|Elite Four|Champion|Successor|Boss|Rival|Mega Trainer|Ace Trainer|Breeder|Pokemon Breeder|Shadow Admin|Shadow Grunt|Team Shadow Admin|Light of Ruin Admin|Light of Ruin Grunt|Light of Ruin|Black Emboar|Terror Granbull|Black Ferrothorn Boss|Black Ferrothorn|Science Society Scientist|Burglar|Expert|Title Defense|Battleground|Pokemon Trainer)\b/i)?.[1] ?? sheet.name);
        const notes = [gimmicks, isWild ? `Boosts: ${get("Boosts", g.cols[0]) ?? "none"}` : "",
          ...party.map((m) => (m.note ? `${species[m.species].name}: ${m.note}` : ""))]
          .map((s) => s.replace(/\s+/g, " ").trim()).filter((s) => s && !/^(none|Boosts: none)$/i.test(s));
        const key = addTrainer(`${keyOf(isWild ? `${name} ${head.split("(")[0]}` : name.replace(/^(Leader|Elite Four|Champion|Successor) /i, ""))}_${diff.toUpperCase()}`, {
          name: withoutClass(name, cls),
          difficulty: diff,
          class: cls,
          double: /double battle|tag battle/i.test(gimmicks + " " + (isWild ? "" : head)) || (groups.length > 1 && sheet.name !== "Rival" && !isWild),
          aiFlags: isWild ? WILD_AI : BOSS_AI,
          items: trainerItems(get("Trainer Items", 1), where),
          ...(notes.length ? { notes: notes.join(" · ") } : {}),
          ...((isWild ? head : location) ? { location: (isWild ? head : location).replace(/\s+/g, " ").trim() } : {}),
          party: withScaling(party, scaling),
        });
        spot.push(key);
      }
      if (spot.length) spotsByBlock.push(spot);
    });
    if (spotsByBlock.length) {
      areas.push({ name: `${sheet.name} (${DIFF_TITLE[diff]})`, spots: spotsByBlock });
      (parsedBossSheets[diff] ??= {})[sheet.name] = spotsByBlock.flat().length;
    }
  }
}

// ---------- Regular trainers (same on every difficulty) ----------

// The game's text encoding, for the name hash the game builds natures and abilities from (Fire Red's charmap).
const CHARMAP = { " ": 0x00, "é": 0x1b, "!": 0xab, "?": 0xac, ".": 0xad, "-": 0xae, "…": 0xb0, "“": 0xb1, "”": 0xb2,
  "‘": 0xb3, "’": 0xb4, "'": 0xb4, "♂": 0xb5, "♀": 0xb6, ",": 0xb8, "/": 0xba, ":": 0xf0, "&": 0x2d };
const encode = (s) => [...s].map((ch) => {
  if (ch >= "0" && ch <= "9") return 0xa1 + ch.charCodeAt(0) - 48;
  if (ch >= "A" && ch <= "Z") return 0xbb + ch.charCodeAt(0) - 65;
  if (ch >= "a" && ch <= "z") return 0xd5 + ch.charCodeAt(0) - 97;
  return CHARMAP[ch] ?? 0;
});
const charSum = (s) => encode(s).reduce((a, b) => a + b, 0);

/** Nature and ability slot of a regular trainer's Pokémon, as CreateNPCTrainerParty derives them from the trainer's
 *  name: a gender byte (0x88 / 0x78, flipped every third Pokémon and by the name's length) xor the name length, plus a
 *  running sum of the trainer's and the species' name characters shifted left 8. Nature = that % 25; ability slot =
 *  its lowest bit, which is the name length's (CreateMon). Unverified against the game. */
function regularPersonalities(trainerName, speciesList) {
  const len = [...trainerName].length;
  const even = len % 2 === 0;
  let hash = 0;
  return speciesList.map((sp, i) => {
    const offset = (i + 1) % 3 === 0 ? (even ? 0x78 : 0x88) : (even ? 0x88 : 0x78);
    let personality = (offset ^ len) >>> 0;
    hash = (hash + charSum(trainerName)) >>> 0;
    hash = (hash + charSum(species[sp]?.name ?? "")) >>> 0;
    personality = (personality + ((hash << 8) >>> 0)) >>> 0;
    return { nature: NATURES[personality % 25], abilityBit: personality & 1 };
  });
}
// Classes whose Pokémon all get the trainer's gender (GetTrainerMonGender): their natures depend on that gender,
// which the doc doesn't give.
const FIXED_GENDER_CLASS = /^(Team Shadow|Shadow|Grunt|Light of Ruin|Agent)\b/i;

/** Level offsets for the generic rule (ModifySpeciesAndLevelForGenericBattle, no custom moves), by difficulty. */
function genericOffsets(range, partySize) {
  // Insane: the level subtractor is 2. Difficult / Expert: it grows with the party size.
  const sub = [3, 3, 5, 6, 7, 8, 8][partySize] ?? 8;
  return { insane: range - 2, expert: range - sub, difficult: range - sub };
}

let regularCount = 0;
for (const sheet of readXlsx(join(SRC, "trainers/regular.xlsx"))) {
  const rows = sheet.rows;
  const starts = [];
  rows.forEach((r, i) => r?.[0] === "Name" && starts.push(i));
  const spots = [];
  for (const [bi, start] of starts.entries()) {
    const block = rows.slice(start, starts[bi + 1] ?? rows.length);
    const labelRow = {};
    block.forEach((r, i) => { if (r?.[0] && !(r[0] in labelRow)) labelRow[r[0]] = i; });
    const get = (label) => block[labelRow[label]] ?? [];
    const fullName = block[0][1] ?? "";
    const where = `regular/${sheet.name}/${fullName}`;
    const names = get("Evo Names");
    const levels = get("Minimum Level");
    const held = get("Held Item");
    const cols = [];
    names.forEach((v, c) => { if (c > 0 && v) cols.push(c); });
    if (!cols.length) { warn(`${where}: no Pokémon`); continue; }
    const double = /double battle/i.test(fullName);
    const displayName = fullName.replace(/\s*\[[^\]]*\]/g, "").replace(/\s+/g, " ").trim();
    // Two trainers fighting together ("Picknicker Kelsey & Camper Chad"): each builds their own party, so the name hash
    // restarts. "[Kelsey's lead]" marks where each one's Pokémon start; without marks, the first half is the first's.
    const people = displayName.split(/\s*&\s*/).map((p) => {
      const w = p.split(" ");
      return { cls: w.slice(0, -1).join(" ") || p, name: w[w.length - 1] };
    });
    const owner = {};
    if (people.length > 1) {
      let cur = 0;
      cols.forEach((c, i) => {
        const lead = names[c].match(/\[(\w+)'s lead\]/i)?.[1];
        if (lead) cur = Math.max(0, people.findIndex((p) => norm(p.name) === norm(lead)));
        else if (!cols.some((cc) => /'s lead\]/i.test(names[cc]))) cur = i < cols.length / 2 ? 0 : 1;
        owner[c] = cur;
      });
    } else cols.forEach((c) => (owner[c] = 0));
    const mons = cols.map((c) => {
      const { species: sp } = lookupSpecies(names[c], where);
      const level = Math.round(Number(levels[c]));
      if (!Number.isFinite(level) || level <= 0) warn(`${where}: ${names[c]}: no level`);
      return { c, sp, level, item: lookupItem(held[c], where) };
    }).filter((m) => m.sp);
    if (!mons.length) continue;
    // Natures / abilities per owner (each owner's party is built on its own).
    const derived = {};
    people.forEach((p, pi) => {
      const own = mons.filter((m) => owner[m.c] === pi);
      const res = regularPersonalities(p.name, own.map((m) => m.sp));
      own.forEach((m, i) => (derived[m.c] = FIXED_GENDER_CLASS.test(p.cls) ? { nature: null, abilityBit: 0 } : res[i]));
    });
    const minL = Math.min(...mons.map((m) => m.level));
    const party = mons.map((m) => {
      const slots = species[m.sp].abilities;
      const abilityNum = derived[m.c].abilityBit && slots[1] ? 1 : 0;
      const offsets = genericOffsets(m.level - minL, mons.length);
      return {
        species: m.sp,
        levelOffset: offsets.insane,
        level: m.level,
        scaling: "generic",
        levelOffsetByDifficulty: offsets,
        item: m.item,
        abilityNum,
        ability: slots[abilityNum] ?? slots[0] ?? "ABILITY_NONE",
        nature: derived[m.c].nature,
        // Insane gives every trainer 31 IVs; on Difficult / Expert regular trainers use their class's IVs (a ROM table).
        ivs: { ...IV31 },
        evs: { ...EV0 },
        spread: "Default",
        // No custom moves: the last four level-up moves at its level (recomputed when it scales: trainerMonAt).
        moves: defaultMoves(m.sp, m.level),
      };
    });
    regularCount++;
    const key = addTrainer(keyOf(`${sheet.name} ${displayName}`), {
      name: people.length > 1 ? displayName : withoutClass(displayName, people[0].cls),
      difficulty: "all",
      class: people.length > 1 ? people.map((p) => p.cls).join(" & ") : people[0].cls,
      double,
      aiFlags: REGULAR_AI,
      items: trainerItems(get("Trainer Items")[1], where),
      location: sheet.name,
      party,
    });
    spots.push([key]);
  }
  if (spots.length) areas.push({ name: sheet.name, spots });
}

// ---------- Write ----------

const count = (o) => Object.keys(o).length;
const cfruCommit = readFileSync(join(CFRU, "COMMIT"), "utf8").trim();
const dpeCommit = readFileSync(join(DPE, "COMMIT"), "utf8").trim();
/** The page shows "class name" ("Leader Mirskle"): drop the class if the doc's name starts with it. */
function withoutClass(name, cls) {
  return cls && name.toLowerCase().startsWith(cls.toLowerCase() + " ") ? name.slice(cls.length + 1) : name;
}

// ---------- Per-species ability names (GetAbilityNameOverride / GetAbilityDescriptionOverride, ability_util.c) ----------
// Some species show another name (and description) for an ability: Solid Rock is Filter on Carracosta, Grass Dash is
// Gale Wings on Sunflora. Each rule: the ability, the name, and who it applies to (national dex numbers, species, or
// a type). Read by abilityName() in src/data/unbound.ts.
const abilityOverrides = [];
{
  const src = readFileSync(join(CFRU, "src/ability_util.c"), "utf8");
  const bodyOf = (fn) => {
    const at = src.indexOf(fn + "(");
    const start = src.indexOf("{", at);
    return src.slice(start, src.indexOf("\n}\n", start));
  };
  const dexList = (body) => [...body.matchAll(/case\s+NATIONAL_DEX_(\w+)\s*:/g)].map((m) => num("NATIONAL_DEX_" + m[1]));
  const speciesList = (body) => [...body.matchAll(/species\s*==\s*(SPECIES_\w+)/g)].map((m) => m[1]);
  const who = (pred) => {
    if (/^Is(VitalSpirit|WhiteSmoke)Ability$/.test(pred)) return { dex: dexList(bodyOf("bool8 " + pred)) };
    if (/^SpeciesHas\w+$/.test(pred)) return { species: speciesList(bodyOf("bool8 " + pred)) };
    const t = pred.match(/^IsSpeciesOfType:(TYPE_\w+)$/);
    if (t) return { type: title(t[1], "TYPE_") };
    throw new Error(`ability override: unknown condition ${pred}`);
  };
  const descStrings = readStrings(join(CFRU, "strings/ability_descriptions.string"));
  const walk = (fn, prefix, strings, onRule) => {
    let ability = null, dex = [], pred = null;
    for (const line of bodyOf(fn).split("\n")) {
      const a = line.match(/case\s+(ABILITY_\w+)\s*:/);
      if (a) { ability = a[1]; dex = []; pred = null; continue; }
      const d = line.match(/case\s+NATIONAL_DEX_(\w+)\s*:/);
      if (d) { dex.push(num("NATIONAL_DEX_" + d[1])); continue; }
      const c = line.match(/if\s*\(\s*(\w+)\(([^)]*)\)/);
      if (c) { pred = c[1] === "IsSpeciesOfType" ? `IsSpeciesOfType:${c[2].split(",")[1].trim()}` : c[1]; continue; }
      const r = line.match(new RegExp(`return\\s+gText_${prefix}_(\\w+)`));
      if (r && ability) {
        const text = strings.find((e) => e.label === `gText_${prefix}_${r[1]}`)?.text;
        if (!text) warn(`ability override: no string gText_${prefix}_${r[1]}`);
        else onRule(ability, text, pred ? who(pred) : { dex: [...dex] });
        dex = []; pred = null;
        continue;
      }
      if (/\bbreak\s*;/.test(line)) { dex = []; pred = null; }
    }
  };
  walk("GetAbilityNameOverride", "AbilityName", abilityStrings, (ability, name, w) => abilityOverrides.push({ ability, name, ...w }));
  walk("GetAbilityDescriptionOverride", "AbilityDescription", descStrings, (ability, desc, w) => {
    const key = JSON.stringify(w);
    const rule = abilityOverrides.find((o) => o.ability === ability && JSON.stringify({ dex: o.dex, species: o.species, type: o.type }) === JSON.stringify({ dex: w.dex, species: w.species, type: w.type }));
    if (rule) rule.desc = desc;
    else warn(`ability override: description without a name for ${ability} ${key}`);
  });
  for (const o of abilityOverrides) for (const k of Object.keys(o)) if (o[k] === undefined) delete o[k];
}

const trainerDocDate = existsSync(join(SRC, "trainers/DATE")) ? readFileSync(join(SRC, "trainers/DATE"), "utf8").trim() : "";
mkdirSync(OUT, { recursive: true });
const write = (name, data) => writeFileSync(join(OUT, name), JSON.stringify(data, null, 1) + "\n");
write("meta.json", {
  source: "https://github.com/Skeli789/Complete-Fire-Red-Upgrade",
  commit: cfruCommit,
  dpeSource: "https://github.com/Skeli789/Dynamic-Pokemon-Expansion",
  dpeCommit,
  trainerDoc: "Pokémon Unbound 2.1.1.1 Trainers Documentation (community)",
  trainerDocDate,
  variant: "unbound",
  // In id order. natureStats: [Atk, Def, Spe, SpA, SpD] each +1 / -1 / 0.
  natures: NATURES,
  natureStats,
  // Type names by id (TYPE_NORMAL = 0 ... TYPE_FAIRY = 23), for item params that hold a type id.
  types: typeNames,
});
write("species.json", species);
write("moves.json", moves);
write("abilities.json", abilities);
write("ability-overrides.json", abilityOverrides);
write("items.json", items);
write("learnsets.json", learnsets);
write("trainers.json", trainers);
write("typechart.json", typeChart);
write("typechart-inverse.json", inverseTypeChart);
write("areas.json", areas);

const byDiff = {};
for (const t of Object.values(trainers)) byDiff[t.difficulty] = (byDiff[t.difficulty] ?? 0) + 1;
console.log(
  `unbound → ${OUT}\n` +
    `species ${count(species)}, moves ${count(moves)}, abilities ${count(abilities)}, items ${count(items)} ` +
    `(${Object.values(items).filter((i) => i.holdEffect).length} with hold effects), learnsets ${count(learnsets)}\n` +
    `trainers ${count(trainers)} (${Object.entries(byDiff).map(([d, n]) => `${d} ${n}`).join(", ")}), ` +
    `${Object.values(trainers).reduce((n, t) => n + t.party.length, 0)} mons; areas ${areas.length}`,
);
for (const [kind, m] of Object.entries(unknown)) {
  if (m.size) console.warn(`unmatched ${kind} (${m.size}): ${[...m].slice(0, 40).map(([n, w]) => `${n} [${w}]`).join("; ")}`);
}
if (skippedPartners.length) console.log(`skipped ${skippedPartners.length} partner columns (the player's ally, not an opponent)`);
for (const w of warnings.slice(0, 40)) console.warn("warn:", w);
if (warnings.length > 40) console.warn(`…and ${warnings.length - 40} more warnings`);
