// Builds the calculator's Pokémon Radical Red 4.1 data.
//
// Reads data-source/radicalred/ (rr-calc, github.com/kvarflow/rr-calc, MIT; fetch it with
// scripts/download-radicalred.sh):
//   calc/src/data/*.ts            Showdown-style data; gen 9 there is Radical Red (SV + RR_PATCH): base stats, types,
//                                 weights, move types and flags, Mega Stones.
//   src/js/data/trainer_ai.js     RR's own move table from the ROM (effect, accuracy, chance, target, priority, flags,
//                                 split, power) and each fight's AI flags.
//   src/js/data/radical_red_save_data.js  RR's internal id tables (species, moves, items), each species' three
//                                 abilities and growth rate.
//   src/js/data/learnsets/radicalred.js   level-up moves, evolutions, PP.
//   src/js/data/ability_descriptions.js, encounters.js, trainer_walk/radicalred.js
//   src/js/data/trainers/{normal,hardcore}.js   boss fights in game order (variants, level caps, game trainer ids).
//   import/radical-red-trainers/*.json          the game's teams: boss tables per mode, gTrainers (route trainers).
// It also reads Pokémon Unbound's generated data (data-source/generated/unbound/, run `npm run data:unbound` first)
// for Complete Fire Red Upgrade's constant names, ids and hold effects, and CFRU's move-effect header
// (data-source/unbound/cfru/include/constants/battle_move_effects.h), since Radical Red runs on CFRU too.
// Writes JSON into data-source/generated/radicalred/ (git-ignored), in the shapes of src/data/types.ts and the same
// files as Unbound's. The .js/.ts inputs are parsed as data (JSON / object literals), never run.
//
//   node scripts/build-radicalred-data.mjs

import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SRC = join(ROOT, "data-source/radicalred");
const UNB = join(ROOT, "data-source/generated/unbound");
const CFRU = join(ROOT, "data-source/unbound/cfru");
const OUT = join(ROOT, "data-source/generated/radicalred");

if (!existsSync(join(SRC, "COMMIT"))) {
  console.error("Missing data-source/radicalred/. Run: sh scripts/download-radicalred.sh");
  process.exit(1);
}
if (!existsSync(join(UNB, "species.json")) || !existsSync(join(CFRU, "include/constants/battle_move_effects.h"))) {
  console.error("Radical Red's data reuses Unbound's (CFRU names and ids). Run: sh scripts/download-unbound.sh && npm run data:unbound");
  process.exit(1);
}

const warnings = [];
const warn = (w) => warnings.push(w);
const read = (p) => readFileSync(join(SRC, p), "utf8").normalize("NFC");
const readJson = (p) => JSON.parse(read(p));
const unbound = (f) => JSON.parse(readFileSync(join(UNB, f), "utf8"));

// ---------- Parsing the inputs as data ----------

/** A JS/TS value literal (objects, arrays, strings, numbers, true/false/null/undefined, comments, trailing commas)
 *  starting at `pos`. Throws on anything else (code), so nothing in the inputs is evaluated. */
function parseLiteral(src, pos) {
  let i = pos;
  const ws = () => {
    for (;;) {
      while (i < src.length && /\s/.test(src[i])) i++;
      if (src.startsWith("//", i)) { i = src.indexOf("\n", i); if (i < 0) i = src.length; continue; }
      if (src.startsWith("/*", i)) { i = src.indexOf("*/", i) + 2; continue; }
      return;
    }
  };
  const str = () => {
    const q = src[i++];
    let out = "";
    while (src[i] !== q) {
      if (i >= src.length) throw new Error("unterminated string");
      if (src[i] === "\\") {
        const c = src[i + 1];
        if (c === "u") { out += String.fromCharCode(parseInt(src.slice(i + 2, i + 6), 16)); i += 6; }
        else { out += c === "n" ? "\n" : c === "t" ? "\t" : c; i += 2; }
      } else out += src[i++];
    }
    i++;
    return out;
  };
  const value = () => {
    ws();
    const c = src[i];
    if (c === "{") {
      i++;
      const o = {};
      for (;;) {
        ws();
        if (src[i] === "}") { i++; return o; }
        let k;
        if (src[i] === "'" || src[i] === '"') k = str();
        else {
          const m = /^[\p{L}\p{M}\p{N}_$]+/u.exec(src.slice(i, i + 200));
          if (!m) throw new Error(`bad key at ${i}: ${src.slice(i, i + 40)}`);
          k = m[0];
          i += k.length;
        }
        ws();
        if (src[i] !== ":") throw new Error(`expected ":" at ${i}: ${src.slice(i, i + 40)}`);
        i++;
        o[k] = value();
        ws();
        if (src[i] === ",") i++;
      }
    }
    if (c === "[") {
      i++;
      const a = [];
      for (;;) {
        ws();
        if (src[i] === "]") { i++; return a; }
        a.push(value());
        ws();
        if (src[i] === ",") i++;
      }
    }
    if (c === "'" || c === '"') return str();
    const m = /^(-?\d+(\.\d+)?(e-?\d+)?|true|false|null|undefined)/.exec(src.slice(i, i + 40));
    if (!m) throw new Error(`bad value at ${i}: ${src.slice(i, i + 40)}`);
    i += m[0].length;
    if (m[0] === "true") return true;
    if (m[0] === "false") return false;
    if (m[0] === "null") return null;
    if (m[0] === "undefined") return undefined;
    return Number(m[0]);
  };
  return value();
}
/** The literal assigned by `const NAME... = ` in a source file. */
function constLiteral(src, name) {
  const m = new RegExp(`(?:const|let|var)\\s+${name}\\b[^=]*=\\s*`).exec(src);
  if (!m) throw new Error(`no ${name}`);
  return parseLiteral(src, m.index + m[0].length);
}
/** Every `var NAME = <JSON>` of a generated rr-calc data file. */
function jsVars(path) {
  const src = read(path);
  const out = {};
  for (const m of src.matchAll(/^var (\w+) = /gm)) out[m[1]] = parseLiteral(src, m.index + m[0].length);
  return out;
}
/** Deep merge the way the calc's util.extend (jQuery's) does it: arrays too are merged index by index. */
function extend(target, ...sources) {
  for (const s of sources) {
    for (const [k, v] of Object.entries(s)) {
      if (v && typeof v === "object") {
        const base = target[k] && typeof target[k] === "object" && Array.isArray(target[k]) === Array.isArray(v) ? target[k] : Array.isArray(v) ? [] : {};
        target[k] = extend(base, v);
      } else if (v !== undefined) target[k] = v;
    }
  }
  return target;
}
const clone = (o) => JSON.parse(JSON.stringify(o));

/** For name lookups: upper case, accents and punctuation dropped ("Farfetch’d" → FARFETCHD). */
const norm = (s) =>
  String(s).normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/♀/g, "F").replace(/♂/g, "M").toUpperCase().replace(/[^A-Z0-9]/g, "");
/** CFRU-style constant body with underscores ("Iron Thorns" → IRON_THORNS), for species and items. */
const snake = (s) =>
  String(s).normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/♀/g, "_F").replace(/♂/g, "_M").replace(/['’.%:]/g, "")
    .toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_|_$/g, "");
/** The calc's move-table key: lower-case letters and digits. */
const toKey = (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, "");
const title = (constName, prefix = "") =>
  constName.slice(prefix.length).toLowerCase().split("_").filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join(" ");

// ---------- Inputs ----------

const commit = read("COMMIT").trim();
const save = jsVars("src/js/data/radical_red_save_data.js").RADICAL_RED_SAVE_DATA;
const { TRAINER_AI_FLAGS, TRAINER_AI_MOVES } = jsVars("src/js/data/trainer_ai.js");
const { LEARNSETS, EVOLUTIONS, MOVE_INFO } = jsVars("src/js/data/learnsets/radicalred.js");
const { ABILITY_DESCRIPTIONS } = jsVars("src/js/data/ability_descriptions.js");
const { TRAINER_WALK } = jsVars("src/js/data/trainer_walk/radicalred.js");

const uSpecies = unbound("species.json");
const uMoves = unbound("moves.json");
const uAbilities = unbound("abilities.json");
const uItems = unbound("items.json");
const uMeta = unbound("meta.json");

// Showdown-style data: gen 9 is SV with Radical Red's patch on top. SV_VANILLA (without RR_PATCH) is kept to match
// forms against Unbound's by their unchanged stats.
const speciesSrc = read("calc/src/data/species.ts");
const SPECIES_BLOCKS = ["RBY", "GSC_PATCH", "ADV_PATCH", "DPP_PATCH", "BW_PATCH", "XY_PATCH", "SM_PATCH", "SS_PATCH", "SV_PATCH", "PLA_PATCH"];
const sdVanilla = {};
for (const b of SPECIES_BLOCKS) extend(sdVanilla, constLiteral(speciesSrc, b));
const sdSpecies = extend(clone(sdVanilla), constLiteral(speciesSrc, "RR_PATCH"));
const movesSrc = read("calc/src/data/moves.ts");
const sdMoves = {};
for (const b of ["RBY", "GSC_PATCH", "ADV_PATCH", "DPP_PATCH", "BW_PATCH", "XY_PATCH", "SM_PATCH", "SS_PATCH", "SV_PATCH", "RR_PATCH"]) {
  extend(sdMoves, constLiteral(movesSrc, b));
}
const MEGA_STONES = constLiteral(read("calc/src/data/items.ts"), "MEGA_STONES"); // stone → species
MEGA_STONES.Duraludonite = "Duraludon"; // the calc's table says "Duraludonite"

const invented = { species: [], moves: [], abilities: [], items: [] };

// ---------- Species ----------

// Unbound's (DPE's) constant for a Showdown name: explicit forms, then the name with regional suffixes spelled out,
// then the base species' Unbound form with the same (vanilla) stats and types.
const SPECIES_ALIAS = {
  "Basculin": "SPECIES_BASCULIN_RED", "Basculin-Blue-Striped": "SPECIES_BASCULIN_BLUE", "Basculin-White-Striped": "SPECIES_BASCULIN_H",
  "Aegislash-Shield": "SPECIES_AEGISLASH", "Meowstic-F": "SPECIES_MEOWSTIC_FEMALE", "Indeedee-F": "SPECIES_INDEEDEE_FEMALE",
  "Greninja-Ash": "SPECIES_ASHGRENINJA", "Minior-Meteor": "SPECIES_MINIOR_SHIELD", "Urshifu": "SPECIES_URSHIFU_SINGLE",
  "Urshifu-Rapid-Strike": "SPECIES_URSHIFU_RAPID", "Alcremie": "SPECIES_ALCREMIE_STRAWBERRY", "Darmanitan-Galar-Zen": "SPECIES_DARMANITAN_G_ZEN",
  "Calyrex-Ice": "SPECIES_CALYREX_ICE_RIDER", "Calyrex-Shadow": "SPECIES_CALYREX_SHADOW_RIDER", "Lycanroc-Midnight": "SPECIES_LYCANROC_N",
  "Oricorio-Pom-Pom": "SPECIES_ORICORIO_Y", "Oricorio-Pa'u": "SPECIES_ORICORIO_P", "Oricorio-Sensu": "SPECIES_ORICORIO_S",
  "Wishiwashi-School": "SPECIES_WISHIWASHI_S", "Cherrim-Sunshine": "SPECIES_CHERRIM_SUN", "Basculegion": "SPECIES_BASCULEGION_M",
  "Basculegion-F": "SPECIES_BASCULEGION_F", "Arceus-Fighting": "SPECIES_ARCEUS_FIGHT", "Silvally-Fighting": "SPECIES_SILVALLY_FIGHT",
};
for (const cap of ["Original", "Hoenn", "Sinnoh", "Unova", "Kalos", "Alola", "Partner"]) SPECIES_ALIAS[`Pikachu-${cap}`] = `SPECIES_PIKACHU_CAP_${cap.toUpperCase()}`;
const REGION_SUFFIX = { A: "ALOLA", G: "GALAR", H: "HISUI" };
const uSpeciesByNorm = {};
for (const k of Object.keys(uSpecies)) {
  const body = k.slice(8);
  uSpeciesByNorm[norm(body)] ??= k;
  const parts = body.split("_");
  for (let n = parts.length - 1; n > 0; n--) {
    if (REGION_SUFFIX[parts[n]]) uSpeciesByNorm[norm([...parts.slice(0, n), REGION_SUFFIX[parts[n]], ...parts.slice(n + 1)].join(""))] ??= k;
  }
}
const sameStats = (bs, s) => bs && s.baseStats.hp === bs.hp && s.baseStats.atk === bs.at && s.baseStats.def === bs.df
  && s.baseStats.spa === bs.sa && s.baseStats.spd === bs.sd && s.baseStats.spe === bs.sp;
// RR keeps DPE's species ids for the species it shares with it (it reuses a few slots: Klawf is where DPE has Shadow
// Warrior), so the first test is the Unbound species with the same id and the same (12-letter) name.
const uSpeciesById = {};
for (const [k, s] of Object.entries(uSpecies)) uSpeciesById[s.id] ??= k;
function unboundSpeciesKey(name, id, taken) {
  const byId = uSpeciesById[id];
  const baseName = sdSpecies[name]?.baseSpecies ?? name;
  const direct = SPECIES_ALIAS[name] ?? uSpeciesByNorm[norm(name)];
  if (byId && byId === direct) return byId;
  // The slot's species when it is the same species and form (same vanilla stats) and the name has no other match:
  // RR names Unown's letters, Minior's cores and some female forms like the base, and reuses some slots for other
  // species (Klawf, Dialga-Primal...), which this keeps apart.
  const sameBase = byId && ((norm(uSpecies[byId].name) && norm(baseName).startsWith(norm(uSpecies[byId].name))) || byId.startsWith(`SPECIES_${snake(baseName)}`));
  if (sameBase && sameStats(sdVanilla[name]?.bs, uSpecies[byId]) && (!direct || taken(direct))) return byId;
  if (direct && !taken(direct)) return direct;
  const v = sdVanilla[name];
  if (!sdSpecies[name]?.baseSpecies || !v) return null;
  const prefix = (uSpeciesByNorm[norm(baseName)] ?? "SPECIES_" + snake(baseName)) + "_";
  const hits = Object.keys(uSpecies).filter((u) => u.startsWith(prefix) && !taken(u) && sameStats(v.bs, uSpecies[u])
    && uSpecies[u].types.join() === [...new Set(v.types)].join());
  return hits.length === 1 ? hits[0] : null;
}

const GROWTH = { 1: "GROWTH_SLOW", 2: "GROWTH_MEDIUM_FAST", 3: "GROWTH_FAST", 4: "GROWTH_MEDIUM_SLOW", 5: "GROWTH_ERRATIC", 6: "GROWTH_FLUCTUATING" };

const speciesKeyByName = {}; // Showdown name → key (first id for a repeated name)
const speciesKeyByNorm = {};
const species = {};
// Slots the save table names like another species. 1261 sits among the new Megas (after Copperajah-Mega) and the calc
// has a Duraludon-Mega; 1214 and 1224 sit among the Galarian forms (between Farfetch'd-Galar and Weezing-Galar, and
// after Linoone-Galar): unused Galarian Koffing / Mime Jr. slots, the base species' data under a slot key.
const SLOT_NAME = { 1261: "Duraludon-Mega" };
const SLOT_KEY = { 1214: "SPECIES_KOFFING_G", 1224: "SPECIES_MIME_JR_G" };
save.species.forEach((rawName, id) => {
  if (!rawName) return;
  const name = SLOT_NAME[id] ?? rawName.normalize("NFC");
  const sd = sdSpecies[name];
  if (!sd) { warn(`species ${id} ${name}: not in the calc's species data`); return; }
  let key = SLOT_KEY[id] ?? unboundSpeciesKey(name, id, (k) => !!species[k]);
  if (SLOT_KEY[id]) invented.species.push(key);
  if (!key) {
    key = "SPECIES_" + snake(name);
    for (let n = 2; species[key]; n++) key = `SPECIES_${snake(name)}_${n}`;
    invented.species.push(key);
  }
  speciesKeyByName[name] ??= key;
  speciesKeyByNorm[norm(name)] ??= key;
  const u = uSpecies[key];
  const types = [...new Set(sd.types)];
  // A renamed slot's save entry copies its base's abilities; the calc's are the Mega's.
  const abil = SLOT_NAME[id] ? [sd.abilities?.[0] ?? null, sd.abilities?.[1] ?? null, sd.abilities?.H ?? null]
    : (save.abilities[id] ?? []).map((a) => a || null);
  species[key] = {
    id,
    name: sd.baseSpecies ?? name,
    _sd: name,
    types,
    baseStats: { hp: sd.bs.hp, atk: sd.bs.at, def: sd.bs.df, spa: sd.bs.sa, spd: sd.bs.sd, spe: sd.bs.sp },
    _abilityNames: abil,
    // Unbound's gender ratio (not in the calc's data, which only marks fixed genders).
    genderRatio: u ? u.genderRatio : sd.gender === "N" ? null : sd.gender === "F" ? 100 : sd.gender === "M" ? 0 : 50,
    growthRate: GROWTH[save.growthRates[id]] ?? "GROWTH_MEDIUM_FAST",
    dexNum: u?.dexNum ?? 0,
    weight: Math.round(sd.weightkg * 10),
    canEvolve: false,
  };

});

const sd = (s) => sdSpecies[s._sd];
// Forms: the calc's baseSpecies links a form to its base. The national dex number is the base's.
for (const [k, s] of Object.entries(species)) {
  const base = sdSpecies[s._sd].baseSpecies;
  if (!base) continue;
  const bk = speciesKeyByName[base];
  if (!bk || bk === k) continue;
  const { id, name, ...rest } = s;
  species[k] = { id, name, baseSpecies: bk, form: s._sd.slice(base.length + 1).replace(/-/g, " "), ...rest };
  if (!species[k].dexNum) species[k].dexNum = species[bk].dexNum;
  // Gender ratio: a form Unbound lacks (Sevii forms, new Megas) has its base's.
  if (!uSpecies[k] && !sd(s).gender) species[k].genderRatio = species[bk].genderRatio;
  (species[bk].forms ??= []).push(k);
}
// A second id under a name RR already uses (Koffing, Mime Jr., Duraludon: their meaning isn't in the data) shares
// the first one's dex number.
for (const [k, s] of Object.entries(species)) {
  const first = speciesKeyByName[s._sd];
  if (first !== k && !s.dexNum) s.dexNum = species[first].dexNum;
}
const noDex = Object.keys(species).filter((k) => !species[k].dexNum);
const genderGuess = Object.entries(species).filter(([k, s]) => !uSpecies[k] && !sd(s).gender && !s.baseSpecies).map(([k]) => k);
// A matched Unbound species should have the same stats as the calc's vanilla (pre-RR) entry: a check on the match.
const statMismatch = Object.entries(species).filter(([k]) => uSpecies[k]).filter(([k, s]) => !sameStats(sdVanilla[s._sd]?.bs, uSpecies[k])).map(([k, s]) => `${s._sd}=${k}`);

// ---------- Moves ----------

const effectNames = {};
for (const m of readFileSync(join(CFRU, "include/constants/battle_move_effects.h"), "utf8").matchAll(/#define\s+(EFFECT_\w+)\s+(\d+)/g)) {
  effectNames[Number(m[2])] ??= m[1];
}
// RR's target and flag numbers are CFRU's (include/constants/battle.h / battle_ai.h).
const TARGETS = { 0: "MOVE_TARGET_SELECTED", 1: "MOVE_TARGET_DEPENDS", 2: "MOVE_TARGET_USER_OR_PARTNER", 4: "MOVE_TARGET_RANDOM",
  8: "MOVE_TARGET_BOTH", 16: "MOVE_TARGET_USER", 32: "MOVE_TARGET_FOES_AND_ALLY", 64: "MOVE_TARGET_OPPONENTS_FIELD" };
const FLAG_BITS = { 1: "FLAG_MAKES_CONTACT", 2: "FLAG_PROTECT_AFFECTED", 4: "FLAG_MAGIC_COAT_AFFECTED", 8: "FLAG_SNATCH_AFFECTED",
  16: "FLAG_MIRROR_MOVE_AFFECTED", 32: "FLAG_KINGS_ROCK_AFFECTED", 64: "FLAG_TRIAGE_AFFECTED" };
const SPLITS = ["Physical", "Special", "Status"];
// CFRU keeps some move properties in lists, which the Unbound data writes as extra flags. RR's own lists are in the
// ROM; the calc's data has RR's version of most of them (punch, bite, pulse, ball, sound, secondary effects, recoil,
// multi-hit, always-crit), which we take. The rest come from CFRU's lists (Unbound's flags), for moves Unbound has.
const CFRU_LIST_FLAGS = new Set(["FLAG_HIGH_CRIT", "FLAG_DANCE", "FLAG_POWDER", "FLAG_DMG_MINIMIZE", "FLAG_TARGET_ABILITY_IGNORED",
  "FLAG_STAT_STAGES_IGNORED", "FLAG_HIT_IN_SUBSTITUTE", "FLAG_THAW_USER"]);
const uMoveByNorm = {};
for (const k of Object.keys(uMoves)) uMoveByNorm[norm(k.slice(5))] ??= k;
const MOVE_ALIAS = { "Vise Grip": "MOVE_VICEGRIP" };

const moves = {};
const moveKeyByName = {};
const ppGuess = [];
const effectFallback = [];
save.moves.forEach((rawName, id) => {
  if (!rawName) return;
  const name = rawName.normalize("NFC");
  const sd = sdMoves[name];
  if (sd?.isZ || sd?.isMax) return; // Z-Moves and Max Moves aren't modelled (as in the Unbound data)
  const rom = TRAINER_AI_MOVES[toKey(name)];
  let key = MOVE_ALIAS[name] ?? uMoveByNorm[norm(name)];
  if (!key) { key = "MOVE_" + norm(name); invented.moves.push(key); }
  moveKeyByName[name] = key;
  const u = uMoves[key];
  if (!sd) warn(`${key}: not in the calc's move data (type unknown)`);
  if (!rom) warn(`${key}: not in RR's move table`);
  let effect = rom ? effectNames[rom[0]] : undefined;
  if (rom && !effect) {
    effect = u?.effect ?? "EFFECT_HIT";
    effectFallback.push(`${name} (RR effect ${rom[0]} → ${effect})`);
  }
  // PP: RR's (the learnset file's move info), else Unbound's, else the main games' (four Gen 9 moves no Pokémon
  // learns by level-up or TM in RR: a guess, listed in the report).
  const pp = MOVE_INFO[name]?.[2] ?? u?.pp ?? { "Revival Blessing": 1, "Chilling Water": 20, "Hard Press": 10, "Dragon Cheer": 15 }[name];
  if (MOVE_INFO[name] === undefined) ppGuess.push(`${name}: ${pp ?? "?"}`);
  const flags = [];
  for (const [bit, f] of Object.entries(FLAG_BITS)) if (rom && rom[5] & Number(bit)) flags.push(f);
  if (!rom && u) flags.push(...u.flags.filter((f) => Object.values(FLAG_BITS).includes(f)));
  if (sd?.secondaries) flags.push("FLAG_SHEER_FORCE_BOOST");
  if (sd?.isPunch) flags.push("FLAG_IRON_FIST_BOOST");
  if (sd?.isBite) flags.push("FLAG_STRONG_JAW_BOOST");
  if (sd?.isPulse) flags.push("FLAG_MEGA_LAUNCHER_BOOST");
  if (sd?.isBullet) flags.push("FLAG_BALLISTIC");
  if (sd?.isSound) flags.push("FLAG_SOUND");
  if (sd?.recoil || sd?.hasCrashDamage) flags.push("FLAG_RECKLESS_BOOST");
  if (sd?.multihit === 2) flags.push("FLAG_TWO_STRIKES");
  if (Array.isArray(sd?.multihit) && sd.multihit[0] === 2 && sd.multihit[1] === 5) flags.push("FLAG_TWO_TO_FIVE_STRIKES");
  if (sd?.willCrit) flags.push("FLAG_ALWAYS_CRIT");
  for (const f of u?.flags ?? []) if (CFRU_LIST_FLAGS.has(f)) flags.push(f);
  // Properties CFRU has no list for, which RR's own abilities read (Sharpness, Striker, Bone Zone, Wind Rider...).
  if (sd?.isSlicing) flags.push("FLAG_SLICING");
  if (sd?.isKick) flags.push("FLAG_KICK");
  if (sd?.isBone) flags.push("FLAG_BONE");
  if (sd?.isWind) flags.push("FLAG_WIND");
  moves[key] = {
    id,
    name,
    type: sd?.type ?? u?.type ?? "Normal",
    category: rom ? SPLITS[rom[6]] : sd?.category ?? u?.category ?? "Physical",
    power: rom ? rom[7] : sd?.bp ?? 0,
    accuracy: rom ? rom[1] : u?.accuracy ?? 0,
    pp: pp ?? 0,
    priority: rom ? rom[4] : sd?.priority ?? 0,
    effect: effect ?? u?.effect ?? "EFFECT_HIT",
    secondaryEffectChance: rom ? rom[2] : u?.secondaryEffectChance ?? 0,
    target: rom ? TARGETS[rom[3]] ?? (warn(`${key}: target ${rom[3]}`), "MOVE_TARGET_SELECTED") : u?.target ?? "MOVE_TARGET_SELECTED",
    flags: [...new Set(flags)],
  };
  if (pp === undefined) warn(`${key}: PP unknown`);
});
const moveKey = (name) => {
  if (!name) return null;
  if (/^Hidden Power/.test(name)) return "MOVE_HIDDENPOWER";
  return moveKeyByName[String(name).normalize("NFC")] ?? moveKeyByName[Object.keys(moveKeyByName).find((n) => norm(n) === norm(name))] ?? null;
};

// ---------- Abilities ----------

// CFRU shows some abilities under other names for some species ("clones": Vital Spirit is Insomnia, Solid Rock is
// Filter...): the same ability in battle. Unbound's data keeps one constant per real ability; so does this one, and
// the name RR shows on each species goes into ability-overrides.json (as Unbound's per-species names do).
const cloneOf = {};
{
  const src = readFileSync(join(CFRU, "src/ability_util.c"), "utf8");
  const at = src.indexOf("GetAbilityNameOverride(");
  const body = src.slice(at, src.indexOf("\n}\n", at));
  let cur = null;
  for (const line of body.split("\n")) {
    const c = line.match(/case\s+(ABILITY_\w+)\s*:/);
    if (c) cur = c[1];
    const r = line.match(/return\s+gText_AbilityName_(\w+)/);
    if (r && cur) cloneOf[norm(r[1])] = cur;
  }
  for (const m of readFileSync(join(CFRU, "include/constants/abilities.h"), "utf8").matchAll(/#define\s+ABILITY_(\w+)\s+(ABILITY_\w+)/g)) {
    cloneOf[norm(m[1])] = m[2];
  }
}
const uAbilityByNorm = {};
for (const [k, a] of Object.entries(uAbilities)) {
  uAbilityByNorm[norm(k.slice(8))] ??= k;
  uAbilityByNorm[norm(a.name)] ??= k;
}
const abilityNames = new Set();
save.abilities.forEach((list) => (list ?? []).forEach((a) => a && abilityNames.add(a.normalize("NFC"))));
for (const a of Object.keys(ABILITY_DESCRIPTIONS)) abilityNames.add(a.normalize("NFC"));
const abilities = {};
const abilityKeyByName = {};
const clonedNames = [];
let nextAbilityId = Math.max(...Object.values(uAbilities).map((a) => a.id)) + 1;
for (const name of [...abilityNames].sort()) {
  let key = uAbilityByNorm[norm(name)];
  if (!key && cloneOf[norm(name)]) { key = cloneOf[norm(name)]; clonedNames.push(`${name} = ${key}`); }
  if (!key) {
    key = "ABILITY_" + norm(name);
    invented.abilities.push(key);
  }
  abilityKeyByName[name] = key;
  const direct = !cloneOf[norm(name)] || uAbilityByNorm[norm(name)] === key;
  // RR's name for the ability itself (whole: Unbound's are cut to 12 letters); a clone's name only if nothing better.
  if (abilities[key]) { if (direct) abilities[key].name = name; continue; }
  const u = uAbilities[key];
  const canonicalName = direct ? name : u?.name ?? name;
  abilities[key] = {
    id: u?.id ?? nextAbilityId++,
    name: canonicalName,
    desc: ABILITY_DESCRIPTIONS[canonicalName] ?? ABILITY_DESCRIPTIONS[name] ?? u?.desc ?? "",
  };
}
abilities.ABILITY_NONE ??= { id: 0, name: "None", desc: "" };
const abilityKey = (name) => (name ? abilityKeyByName[String(name).normalize("NFC")] ?? uAbilityByNorm[norm(name)] ?? cloneOf[norm(name)] ?? null : null);

// Species' abilities, and the names RR shows where they differ from the ability's own (clones).
const abilityOverrides = [];
const addOverride = (ability, name, sp) => {
  let rule = abilityOverrides.find((o) => o.ability === ability && o.name === name);
  if (!rule) {
    rule = { ability, name, ...(ABILITY_DESCRIPTIONS[name] ? { desc: ABILITY_DESCRIPTIONS[name] } : {}), species: [] };
    abilityOverrides.push(rule);
  }
  rule.species.push(sp);
};
const abilityGaps = [];
for (const [k, s] of Object.entries(species)) {
  const names = s._abilityNames;
  if (!names.length || !names[0]) abilityGaps.push(k);
  const keys = names.map((n) => (n ? abilityKey(n) : null));
  // An empty second slot (or one repeating the first) falls back to slot 0 in CFRU: written null, as Unbound does.
  if (keys[1] && keys[1] === keys[0] && names[1] === names[0]) keys[1] = null;
  s.abilities = [keys[0] ?? null, keys[1] ?? null, keys[2] ?? null];
  names.forEach((n, i) => { if (n && keys[i] && abilities[keys[i]].name !== n) addOverride(keys[i], n, k); });
  delete s._abilityNames;
}

// ---------- Items ----------

const uItemByNorm = {};
for (const [k, it] of Object.entries(uItems)) {
  uItemByNorm[norm(k.slice(5))] ??= k;
  uItemByNorm[norm(it.name)] ??= k;
}
const ITEM_ALIAS = { "Poke Ball": "ITEM_POKE_BALL" };
const items = {};
const itemKeyByName = {};
save.items.forEach((rawName, id) => {
  if (!rawName) return;
  const name = rawName.normalize("NFC");
  let key = ITEM_ALIAS[name] ?? uItemByNorm[norm(name)];
  if (!key || items[key]) {
    key = "ITEM_" + snake(name);
    if (items[key]) { warn(`item ${id} ${name}: repeated`); return; }
    invented.items.push(key);
  }
  itemKeyByName[name] = key;
  const { id: _uid, name: _uname, ...rest } = uItems[key] ?? {};
  items[key] = {
    id,
    name: name === "Poke Ball" ? "Poké Ball" : name,
    ...rest,
    pocket: rest.pocket ?? (/ Berry$/.test(name) ? "POCKET_BERRIES" : / Ball$/.test(name) && !/^(Iron|Light|Smoke) Ball$/.test(name) ? "POCKET_POKE_BALLS" : "POCKET_ITEMS"),
  };
});
const itemKey = (name) => (name ? itemKeyByName[String(name).normalize("NFC")] ?? itemKeyByName[Object.keys(itemKeyByName).find((n) => norm(n) === norm(name))] ?? null : null);

// ---------- Evolutions, Megas, learnsets ----------

const EVO_RULES = [
  [/^Level (\d+) by day$/, "EVO_LEVEL_DAY"], [/^Level (\d+) at night$/, "EVO_LEVEL_NIGHT"],
  [/^Level (\d+) \(female\)$/, "EVO_FEMALE_LEVEL"], [/^Level (\d+) \(male\)$/, "EVO_MALE_LEVEL"],
  [/^Level (\d+) with Attack higher than Defense$/, "EVO_LEVEL_ATK_GT_DEF"], [/^Level (\d+) with Attack equal to Defense$/, "EVO_LEVEL_ATK_EQ_DEF"],
  [/^Level (\d+) with Attack lower than Defense$/, "EVO_LEVEL_ATK_LT_DEF"], [/^Level (\d+) in rain or fog$/, "EVO_RAINY_FOGGY_OW"],
  [/^Level (\d+) with a .*-type Pokémon in the party$/, "EVO_TYPE_IN_PARTY"], [/^Level (\d+) with a free party slot/, "EVO_LEVEL_SHEDINJA"],
  [/^Level (\d+) from /, "EVO_LEVEL_SPECIFIC_TIME_RANGE"], [/^Level (\d+) with an? .* nature$/, "EVO_LEVEL"],
  [/^Level (\d+)( \(by personality\))?$/, "EVO_LEVEL"],
  // RR adds a level to the move-based evolutions ("Level up knowing Rollout or level 33"): the level is what scaling uses.
  [/or level (\d+)/, "EVO_LEVEL"], [/^Level (\d+) or /, "EVO_LEVEL"],
  [/^High friendship by day$/, "EVO_FRIENDSHIP_DAY"], [/^High friendship at night$/, "EVO_FRIENDSHIP_NIGHT"], [/^High friendship$/, "EVO_FRIENDSHIP"],
  [/^Trade holding /, "EVO_TRADE_ITEM"], [/^[Uu]se /, "EVO_ITEM"], [/^Level up knowing a .*-type move$/, "EVO_MOVE_TYPE"],
  [/^Level up knowing /, "EVO_MOVE"],
];
const unknownEvos = new Set();
for (const [from, list] of Object.entries(EVOLUTIONS)) {
  const k = speciesKeyByName[from.normalize("NFC")];
  if (!k) { warn(`evolutions: ${from} unknown`); continue; }
  for (const [to, how] of list) {
    const tk = speciesKeyByName[to.normalize("NFC")];
    if (!tk) { warn(`evolutions: ${from} → ${to} unknown`); continue; }
    const mega = how.match(/^Mega Evolves holding (.+)$/);
    if (mega) {
      const it = itemKey(mega[1]);
      if (it) (species[k].megas ??= {})[it] = tk;
      else warn(`${from}: Mega Stone ${mega[1]} unknown`);
      continue;
    }
    const rule = EVO_RULES.find(([re]) => re.test(how));
    if (!rule) unknownEvos.add(how);
    const lv = rule ? Number(how.match(rule[0])[1] ?? 0) || 0 : 0;
    (species[k].evos ??= []).push([rule?.[1] ?? "EVO_NONE", lv, tk]);
  }
}
// Mega Stones the evolution list leaves out (the calc's stone → species table, for species with one Mega).
const megasAdded = [];
for (const [stone, sp] of Object.entries(MEGA_STONES)) {
  const it = itemKey(stone);
  const base = speciesKeyByName[sp];
  const mega = speciesKeyByName[`${sp}-Mega`];
  if (!it || !base || !mega || species[base].megas?.[it] || Object.values(species[base].megas ?? {}).includes(mega)) continue;
  (species[base].megas ??= {})[it] = mega;
  megasAdded.push(`${stone} → ${sp}-Mega`);
}
for (const [k, s] of Object.entries(species)) {
  const sd = sdSpecies[s._sd];
  delete s._sd;
  if (s.evos?.length) {
    s.evolvesTo = [...new Set(s.evos.map((e) => e[2]))];
    s.canEvolve = true;
  }
  // The calc's "not fully evolved" (Eviolite), for evolutions the list lacks.
  if (sd.nfe) s.canEvolve = true;
  // Key order like Unbound's.
  const { id, name, baseSpecies, form, forms, types, baseStats, abilities: ab, genderRatio, growthRate, dexNum, weight, canEvolve, evolvesTo, evos, megas } = s;
  species[k] = { id, name, ...(baseSpecies ? { baseSpecies, form } : {}), ...(forms ? { forms } : {}), types, baseStats, abilities: ab,
    genderRatio, growthRate, dexNum, weight, canEvolve, ...(evolvesTo ? { evolvesTo, evos } : {}), ...(megas ? { megas } : {}) };
}
// Mega Stones are Mega Stones (Unbound's rule: an item some species Mega Evolves with).
for (const s of Object.values(species)) for (const it of Object.keys(s.megas ?? {})) items[it].holdEffect ??= "HOLD_EFFECT_MEGA_STONE";
const noHoldEffect = Object.entries(items).filter(([k, it]) => !it.holdEffect && !uItems[k]).map(([, it]) => it.name);

const learnsets = {};
for (const [sp, list] of Object.entries(LEARNSETS)) {
  const k = speciesKeyByName[sp.normalize("NFC")];
  if (!k) { warn(`learnset: ${sp} unknown`); continue; }
  learnsets[k] = list.map(([lv, mv]) => [lv, moveKey(mv) ?? (warn(`learnset ${sp}: ${mv} unknown`), null)]).filter((e) => e[1]);
}

// ---------- Type chart ----------

// RR's chart is the Gen 6+ one CFRU has; the calc's gen 9 chart (types.ts) is checked against Unbound's.
const typeChart = unbound("typechart.json");
const inverseTypeChart = unbound("typechart-inverse.json");
{
  const src = read("calc/src/data/types.ts");
  const chart = extend({}, constLiteral(src, "RBY"));
  for (const m of src.matchAll(/extend\(true, \{\}, (?:RBY|GSC), \{/g)) extend(chart, parseLiteral(src, m.index + m[0].length - 1));
  let diffs = 0;
  for (const [a, row] of Object.entries(typeChart)) for (const [d, v] of Object.entries(row)) {
    if (chart[a]?.[d] !== undefined && chart[a][d] !== v) { diffs++; warn(`type chart: ${a} → ${d} is ${chart[a][d]} in the calc, ${v} in CFRU`); }
  }
  if (diffs) warn(`type chart: ${diffs} differences from CFRU's (CFRU's kept)`);
}

// ---------- Trainers ----------

const STAT6 = (hp, atk, def, spa, spd, spe) => ({ hp, atk, def, spe, spa, spd });
const statsOf = (o, fill = 0) => STAT6(o?.hp ?? fill, o?.at ?? fill, o?.df ?? fill, o?.sa ?? fill, o?.sd ?? fill, o?.sp ?? fill);
const AI_BITS = { 1: "AI_SCRIPT_CHECK_BAD_MOVE", 2: "AI_SCRIPT_SEMI_SMART", 4: "AI_SCRIPT_CHECK_GOOD_MOVE", 8: "AI_SCRIPT_SETUP_FIRST_TURN",
  16: "AI_SCRIPT_RISKY", 32: "AI_SCRIPT_PREFER_STRONGEST_MOVE", 64: "AI_SCRIPT_PREFER_BATON_PASS", 128: "AI_SCRIPT_DOUBLE_BATTLE",
  256: "AI_SCRIPT_HP_AWARE" };
const aiFlagList = (n) => Object.entries(AI_BITS).filter(([b]) => n & Number(b)).map(([, f]) => f);
const keyOf = (s) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/&/g, " and ").toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_|_$/g, "");
const titleCase = (s) => String(s || "").toLowerCase().replace(/(^|[\s.&(-])(\w)/g, (m, p, c) => p + c.toUpperCase());

const bossTeams = readJson("import/radical-red-trainers/boss_teams.json");
const routeTrainers = readJson("import/radical-red-trainers/route_trainers.json");
const routeById = new Map(routeTrainers.map((t) => [t.id, t]));
const { LOCATION_ORDER, LOCATION_ALIASES } = (() => {
  const src = read("import/radical-red-trainers/locations.js");
  return { LOCATION_ORDER: constLiteral(src, "LOCATION_ORDER"), LOCATION_ALIASES: constLiteral(src, "LOCATION_ALIASES") };
})();
const place = (name) => LOCATION_ALIASES[name] ?? name;

const trainers = {};
let nextId = 1;
const unknownNames = { species: new Map(), moves: new Map(), items: new Map(), abilities: new Map() };
const miss = (kind, name, where) => { if (!unknownNames[kind].has(name)) unknownNames[kind].set(name, where); };
const levelConflicts = [];
const skippedFights = [];
const aiFlagSource = { fight: 0, gTrainers: 0, default: 0 };

/** One game Pokémon (a boss table entry or a gTrainers one) as a TrainerMon. */
function trainerMon(m, mode, where, below, preMega, fromBossTable) {
  const sp = speciesKeyByName[m.species?.normalize("NFC")] ?? speciesKeyByNorm[norm(m.species)];
  if (!sp) { miss("species", m.species, where); return null; }
  const slots = species[sp].abilities;
  let ability = abilityKey(preMega ?? m.ability);
  if ((preMega ?? m.ability) && !ability) miss("abilities", preMega ?? m.ability, where);
  let abilityNum = typeof m.abilitySlot === "number" ? m.abilitySlot : ability ? slots.indexOf(ability) : 0;
  if (abilityNum < 0) abilityNum = 0;
  ability ??= slots[abilityNum] ?? slots[0] ?? "ABILITY_NONE";
  const moveNames = mode === "hardcore" && m.hardcoreMoves ? m.hardcoreMoves : m.moves;
  const mvs = moveNames.map((n) => moveKey(n) ?? (miss("moves", n, where), null)).filter(Boolean);
  const item = m.item ? itemKey(m.item) : null;
  if (m.item && !item) miss("items", m.item, where);
  // IVs: a boss table gives each stat; gTrainers one number (the spread's, else the class's).
  const iv = typeof m.ivs === "number" ? m.ivs : undefined;
  const ivs = m.ivs && typeof m.ivs === "object" ? statsOf(m.ivs, 31) : STAT6(...Array(6).fill(iv ?? m._classIV ?? 0));
  // Hardcore always runs with Minimal Grinding, and the game then gives trainers' Pokémon no EVs (rr-calc's finding).
  const evs = mode === "hardcore" ? statsOf({}) : statsOf(m.evs);
  // Level: N below the player's highest (scales), else the fixed level. Over 100 without a relative level (the
  // Creator's 250): taken as 100.
  const fixed = below === null || below === undefined;
  if (fixed && m.level > 100) warn(`${where}: ${m.species} level ${m.level} with no relative level; taken as 100`);
  return {
    species: sp,
    levelOffset: fixed ? 0 : -below,
    ...(fixed ? { level: Math.min(100, m.level) } : {}),
    item,
    abilityNum,
    ability,
    nature: m.nature ?? null,
    ivs,
    evs,
    spread: fromBossTable ? "Game (boss table)" : m.item || m.evs ? "Game (custom spread)" : "Default",
    moves: mvs,
  };
}

// The game's class names, where its text is cut or misspelt.
const CLASS_NAMES = { "Ruin Mamoac": "Ruin Maniac", SwimmerM: "Swimmer", SwimmerF: "Swimmer", "Sis And Bro": "Sis and Bro" };
const parseCap = (c) => (c === null || c === undefined ? undefined : parseInt(c, 10) || undefined);
const built = { normal: [], hardcore: [] }; // per mode: { t, v, key, trainer, spotKey }

for (const mode of ["normal", "hardcore"]) {
  const { TRAINER_ORDER: order } = jsVars(`src/js/data/trainers/${mode}.js`);
  const bt = bossTeams[mode];
  const seen = {};
  order.forEach((t, index) => {
    if (t.duplicate) return;
    const fight = `${t.name}|${t.location}`;
    seen[fight] = (seen[fight] ?? 0) + 1;
    t.variants.forEach((v) => {
      const where = `${mode}/${t.name}/${t.location}/${v.label}`;
      const ids = v.trainerIds ?? [];
      if (!ids.length) { skippedFights.push(`${mode}: ${t.name} (${t.location || "no place"}), ${v.label}: no game trainer id, no team`); return; }
      // The team: each trainer id's from the mode's boss table, else its gTrainers party.
      const team = [];
      for (const id of ids) {
        if (bt[id]) team.push(...bt[id].map((m) => ({ ...m, _boss: true })));
        else if (routeById.get(id)) team.push(...routeById.get(id).team.filter((m) => m.species).map((m) => ({ ...m, _classIV: routeById.get(id).classIV })));
        else warn(`${where}: trainer ${id} not found`);
      }
      // The variant's per-set notes (relative levels, the ability before Mega Evolving) are in its sets' order:
      // match each game Pokémon to a set by species.
      const setSpecies = v.sets.map((s) => s.slice(0, s.lastIndexOf(" (")));
      const baseOf = (n) => sdSpecies[n]?.baseSpecies ?? n;
      const usedSlots = new Set();
      const party = team.map((m) => {
        let slot = setSpecies.findIndex((s, i) => !usedSlots.has(i) && s === m.species);
        if (slot < 0) slot = setSpecies.findIndex((s, i) => !usedSlots.has(i) && baseOf(s) === baseOf(m.species));
        if (slot >= 0) usedSlots.add(slot);
        const docBelow = slot >= 0 ? v.levelBelowHighest?.[slot] : undefined;
        const gameBelow = m.levelBelowHighest;
        if (docBelow !== undefined && docBelow !== null && gameBelow !== undefined && docBelow !== gameBelow) {
          levelConflicts.push(`${mode} ${t.name} (${v.label}) ${m.species}: doc ${docBelow}, boss table ${gameBelow}`);
        }
        const below = docBelow ?? gameBelow ?? null;
        return trainerMon(m, mode, where, below, slot >= 0 ? v.preMega?.[slot] : undefined, m._boss);
      }).filter(Boolean);
      if (!party.length) { skippedFights.push(`${where}: empty team`); return; }
      const rec = routeById.get(ids[0]);
      // Class: the game's, or the document's prefix where the game only says "PkMn Trainer" ("Ace Cole").
      const words = t.name.split(" ");
      let cls = rec?.className && rec.className !== "PkMn Trainer" ? rec.className : "";
      let name = t.name;
      if (!t.route && !/&/.test(t.name)) {
        if (!cls && words.length > 1) cls = words.slice(0, -1).join(" ");
        if (cls && name.toLowerCase().startsWith(cls.toLowerCase() + " ")) name = name.slice(cls.length + 1);
        else if (cls && rec?.name && name.endsWith(" " + rec.name)) name = rec.name; // "Dumass Jojo Fan": class Dumbass
        if (name === cls) name = rec?.name || name; // "Rival": the game's name for him
      } else if (t.route) {
        cls = rec?.className ?? "";
        name = rec?.name || t.name;
      }
      cls = CLASS_NAMES[cls || rec?.className] ?? (cls || rec?.className || "");
      const label = t.variants.length > 1 ? v.label.replace(new RegExp(`^${t.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s+`, "i"), "") : "";
      const fightAi = TRAINER_AI_FLAGS[mode]?.[`${t.name}|${t.location}|${t.levelCap}`];
      const ai = fightAi ?? (t.route && rec ? rec.aiFlags : t.optional ? 1 : 7);
      aiFlagSource[fightAi !== undefined ? "fight" : t.route && rec ? "gTrainers" : "default"]++;
      const cap = parseCap(t.levelCap);
      const notes = [
        v.battleEffect,
        t.route ? "" : t.levelCap ? `Level cap ${t.levelCap}` : "",
        !t.route && t.optional ? "Optional" : "",
        t.parallel ? `Can be fought before or after ${t.parallel.gate} (level cap ${t.parallel.capAfter} after)` : "",
        t.randomTeams ? "The game picks one of these teams at random" : "",
        v.thunderBadge === true ? "With the Thunder Badge" : v.thunderBadge === false ? "Before the Thunder Badge" : "",
      ].filter(Boolean);
      const location = rec?.locations?.[0]?.location ?? (t.location ? place(titleCase(t.location)) : undefined);
      const trainer = {
        name: label ? `${name} (${label})` : name,
        class: cls,
        double: /doubles/i.test(v.battleEffect ?? "") || !!rec?.doubleBattle || ids.length > 1,
        aiFlags: aiFlagList(ai),
        // RR's AI never uses trainer items (rr-calc's reading of its switching code).
        items: [],
        party,
        ...(notes.length ? { notes: notes.join(" · ") } : {}),
        ...(location ? { location } : {}),
        ...(cap ? { levelCap: cap } : {}),
      };
      // Keys: a boss by its fight (name, place, variant; a second fight with all three the same gets _2), a route
      // trainer by its class, name, place and game id. Both modes build the same key, before the mode suffix.
      const key = t.route
        ? keyOf(`${cls} ${name} ${location ?? ""} ${ids[0]}`)
        : keyOf(`${t.name} ${t.location} ${label}`) + (seen[fight] > 1 ? `_${seen[fight]}` : "");
      // The spot this fight stands in, shared by its variants and by the other mode's version of it.
      const spotKey = t.route ? `id:${ids[0]}` : `${fight}#${seen[fight]}`;
      built[mode].push({ t, v, ids, key, trainer, spotKey, index, walk: Math.min(...ids.map((id) => TRAINER_WALK[id] ?? Infinity)) });
    });
  });
}

// Route trainers whose team is the same in both modes are one trainer for "all" (as Unbound's regular trainers);
// the rest get one per mode, with the mode in the key (the page swaps _NORMAL / _HARDCORE when the mode changes).
const sameTeam = (a, b) => JSON.stringify({ ...a.trainer, notes: undefined }) === JSON.stringify({ ...b.trainer, notes: undefined });
const keyFor = {};
const addTrainer = (key, t) => {
  let k = key;
  for (let n = 2; trainers[k]; n++) k = `${key}_${n}`;
  trainers[k] = { id: nextId++, ...t };
  return k;
};
const hardcoreBySpot = new Map(built.hardcore.map((b) => [b.spotKey + "|" + b.v.label, b]));
const merged = new Set();
for (const b of built.normal) {
  const h = hardcoreBySpot.get(b.spotKey + "|" + b.v.label);
  if (b.t.route && h && sameTeam(b, h)) {
    keyFor[`normal|${b.spotKey}|${b.v.label}`] = keyFor[`hardcore|${h.spotKey}|${h.v.label}`] = addTrainer(b.key, { ...b.trainer, difficulty: "all" });
    merged.add(h);
  }
}
for (const mode of ["normal", "hardcore"]) {
  for (const b of built[mode]) {
    if (keyFor[`${mode}|${b.spotKey}|${b.v.label}`]) continue;
    const { name, ...rest } = b.trainer;
    keyFor[`${mode}|${b.spotKey}|${b.v.label}`] = addTrainer(`${b.key}_${mode.toUpperCase()}`, { name, difficulty: mode, ...rest });
  }
}
// The page's sibling swap needs the same key in both modes: give a hardcore trainer the normal one's key body.
// (Keys are built from the same names and places, so they match unless a name is spelt differently between documents.)

// ---------- Areas ----------

// First the boss fights in game order (one area per mode, as rr-calc's Previous / Next go), then every place in the
// game's order with its trainers in the order you walk into them (rr-rom's walk of the maps; the bosses of a place
// after them when the walk doesn't have them). A spot lists a fight's versions: its variants (the rival's team per
// starter) in both modes.
const areas = [];
for (const mode of ["normal", "hardcore"]) {
  const spots = [];
  const bySpot = new Map();
  for (const b of built[mode].filter((x) => !x.t.route)) {
    const k = keyFor[`${mode}|${b.spotKey}|${b.v.label}`];
    if (!bySpot.has(b.spotKey)) { bySpot.set(b.spotKey, []); spots.push(bySpot.get(b.spotKey)); }
    if (!bySpot.get(b.spotKey).includes(k)) bySpot.get(b.spotKey).push(k);
  }
  areas.push({ name: `Boss fights (${mode === "normal" ? "Normal" : "Hardcore"})`, spots });
}
const placeSpots = new Map(); // place → spotKey → { walk, index, keys }
for (const mode of ["normal", "hardcore"]) {
  for (const b of built[mode]) {
    const k = keyFor[`${mode}|${b.spotKey}|${b.v.label}`];
    const where = trainers[k].location ?? "Elsewhere";
    if (!placeSpots.has(where)) placeSpots.set(where, new Map());
    const m = placeSpots.get(where);
    if (!m.has(b.spotKey)) m.set(b.spotKey, { walk: b.walk, index: b.index, keys: [] });
    const s = m.get(b.spotKey);
    s.walk = Math.min(s.walk, b.walk);
    if (!s.keys.includes(k)) s.keys.push(k);
  }
}
const rank = (p) => { const r = LOCATION_ORDER.indexOf(p); return r < 0 ? Infinity : r; };
for (const p of [...placeSpots.keys()].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b))) {
  const spots = [...placeSpots.get(p).values()].sort((a, b) => a.walk - b.walk || a.index - b.index).map((s) => s.keys);
  areas.push({ name: p, spots });
}

// ---------- Write ----------

const natures = uMeta.natures;
mkdirSync(OUT, { recursive: true });
const write = (name, data) => writeFileSync(join(OUT, name), JSON.stringify(data, null, 1) + "\n");
write("meta.json", {
  source: "https://github.com/kvarflow/rr-calc",
  commit,
  license: "MIT",
  gameVersion: "4.1",
  cfruSource: uMeta.source,
  cfruCommit: uMeta.commit,
  trainerDoc: "Radical Red 4.1 Normal and Hardcore boss documents (community), with the game's own teams, via rr-calc",
  variant: "radicalred",
  natures,
  natureStats: uMeta.natureStats,
  // CFRU's type ids (RR uses them too), for item params that hold a type id.
  types: uMeta.types,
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

const count = (o) => Object.keys(o).length;
const byDiff = {};
for (const t of Object.values(trainers)) byDiff[t.difficulty] = (byDiff[t.difficulty] ?? 0) + 1;
console.log(
  `radicalred → ${OUT}\n` +
    `species ${count(species)}, moves ${count(moves)}, abilities ${count(abilities)} (${abilityOverrides.length} per-species names), ` +
    `items ${count(items)} (${Object.values(items).filter((i) => i.holdEffect).length} with hold effects), learnsets ${count(learnsets)}\n` +
    `trainers ${count(trainers)} (${Object.entries(byDiff).map(([d, n]) => `${d} ${n}`).join(", ")}), ` +
    `${Object.values(trainers).reduce((n, t) => n + t.party.length, 0)} mons; areas ${areas.length}; ` +
    `AI flags from the fight table ${aiFlagSource.fight}, gTrainers ${aiFlagSource.gTrainers}, default ${aiFlagSource.default}`,
);
if (process.argv.includes("--report")) {
  const list = (label, xs) => xs.length && console.log(`${label} (${xs.length}): ${xs.join(", ")}`);
  list("invented species ids", invented.species);
  list("invented move ids", invented.moves);
  list("invented ability ids", invented.abilities);
  list("invented item ids", invented.items);
  list("abilities shown under a clone's name", clonedNames);
  list("items with no hold effect (new to RR)", noHoldEffect);
  list("species with no dex number", noDex);
  list("species with no abilities", abilityGaps);
  list("species with a 50% gender ratio assumed (not in Unbound or the calc)", genderGuess);
  list("moves with no PP in RR's data (Unbound's taken)", ppGuess);
  list("move effects RR numbers differently", effectFallback);
  list("moves on an effect slot CFRU leaves blank (RR's own effects)", Object.values(moves).filter((m) => /^EFFECT_BLANK/.test(m.effect)).map((m) => `${m.name} (${m.effect})`));
  list("unparsed evolution methods", [...unknownEvos]);
  list("Mega Stones added from the calc's table", megasAdded);
  list("species whose vanilla stats differ from Unbound's (check the match)", statMismatch);
  list("relative-level conflicts", levelConflicts);
  list("fights skipped", skippedFights);
}
for (const [kind, m] of Object.entries(unknownNames)) {
  if (m.size) console.warn(`unmatched ${kind} (${m.size}): ${[...m].slice(0, 40).map(([n, w]) => `${n} [${w}]`).join("; ")}`);
}
for (const w of warnings.slice(0, 40)) console.warn("warn:", w);
if (warnings.length > 40) console.warn(`…and ${warnings.length - 40} more warnings`);
