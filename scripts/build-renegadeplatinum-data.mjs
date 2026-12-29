// Builds the calculator's Renegade Platinum data (Drayano's hack, v1.3.0 Complete).
//
// Reads data-source/renegadeplatinum/ (fetch it with scripts/download-renegadeplatinum.sh):
// - decomp/: Scrapper38-alt/renegade-platinum-decomp (no licence: facts only, no code copied), a reconstruction of the
//   hack's source on pret/pokeplatinum whose trainer, species and move data are byte-identical to the ROM:
//   - generated/*.txt: constant names (a constant's value is its line number, from 0);
//   - res/trainers/data/*.json: every trainer (name, class, bag items, AI flags, double battle, party), by ROM id in
//     generated/trainers.txt's order;
//   - res/pokemon/<species>/data.json and forms/<form>/data.json: the hack's stats, types, abilities, learnsets
//     (level-up, TM by number, tutor), evolutions, national dex name and weight;
//   - res/moves/<move>/data.json: the hack's move table, by vanilla's constant (Draining Kiss is in Barrage's slot,
//     res/moves/barrage). The prebuilt waza_tbl.narc is vanilla's (the build makes the real one from these files): we
//     read it only to say which effect ids the hack changed;
//   - res/items/data/*.json: item names, hold effects, Natural Gift / Fling / Pluck data, TMs' moves;
//   - res/text/ability_names.json, ability_descriptions.json, trainer_class_names.json;
//   - src/battle/type_matchups.inc: the hack's type chart (Fairy in the ??? slot; Steel no longer resists Ghost/Dark);
//   - src/trainer_data.c, src/math_util.c, include/data/trainer_class_genders.h: how the game builds trainer Pokémon
//     (read for the rule; trainerPersonality below is our own implementation of it).
// - docs/: Drayano's official documentation as HTML (KewaunC/Renegade-Platinum-Documentation). trainer-pokemon.html
//   lists every area's trainers in the order you meet them, and the full sets (natures, abilities) of the important
//   ones: used for the areas, keys of the hack's new trainers, and a cross-check of our natures and abilities.
//
// Writes JSON into data-source/generated/renegadeplatinum/ (git-ignored), in the shapes of
// data-source/generated/platinumkaizo/ (src/data/types.ts and src/data/platinumkaizo.ts).
//
//   node scripts/build-renegadeplatinum-data.mjs [--verbose]

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SRC = join(ROOT, "data-source/renegadeplatinum");
const OUT = join(ROOT, "data-source/generated/renegadeplatinum");
const DEC = join(SRC, "decomp");
const DOCS = join(SRC, "docs/Folder");

for (const d of ["decomp", "docs"]) {
  if (!existsSync(join(SRC, d, "COMMIT"))) {
    console.error(`Missing data-source/renegadeplatinum/${d}/. Run: sh scripts/download-renegadeplatinum.sh`);
    process.exit(1);
  }
}
for (const f of ["src/battle/type_matchups.inc", "include/data/trainer_class_genders.h", "res/moves/pound/data.json", "res/pokemon/rotom/forms/wash/data.json"]) {
  if (!existsSync(join(DEC, f))) {
    console.error(`Missing data-source/renegadeplatinum/decomp/${f}. Run: sh scripts/download-renegadeplatinum.sh`);
    process.exit(1);
  }
}

const warnings = [];
const warn = (w) => warnings.push(w);
const verbose = process.argv.includes("--verbose");

// ---------- Readers ----------

const readJson = (p) => JSON.parse(readFileSync(p, "utf8"));
/** A generated/*.txt enum: one constant per line, its value the line number. */
const enumList = (name) => readFileSync(join(DEC, "generated", name), "utf8").split("\n").map((s) => s.trim()).filter(Boolean);
/** Lower-case a–z and 0–9 only ("Mud-Slap" = "Mud Slap", "Pokémon" = "pokemon", "Nidoran♀" = "nidoranf"). */
const norm = (s) => String(s).replaceAll("♂", "m").replaceAll("♀", "f").normalize("NFD").toLowerCase().replace(/[^a-z0-9]/g, "");
/** "Rotom-Wash" → "ROTOM_WASH", "Liv & Liz" → "LIV_LIZ". */
const snake = (s) => String(s).normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/['’.]/g, "")
  .replace(/[^A-Za-z0-9]+/g, "_").replace(/^_+|_+$/g, "").toUpperCase();
/** "TYPE_ELECTRIC" → "Electric". */
const titleConst = (c, prefix) => c.slice(prefix.length).toLowerCase().split("_").map((w) => w[0].toUpperCase() + w.slice(1)).join(" ");
/** A text bank entry: a string, or lines to join. */
const text = (m) => (Array.isArray(m) ? m.join("") : String(m ?? "")).replace(/\s*\n\s*/g, " ").replace(/\s+/g, " ").trim();
/** The game's characters: ₧₦ is "PKMN" in one glyph pair, full-width ＆. */
const gameText = (s) => String(s).replaceAll("₧₦", "Pokémon").replaceAll("＆", "&").replace(/[♂♀]$/, "").trim();

/** A NARC's members (our own reader of the container). */
function readNarc(path) {
  const b = readFileSync(path);
  if (b.toString("latin1", 0, 4) !== "NARC") throw new Error(`${path}: not a NARC`);
  const chunks = {};
  for (let off = b.readUInt16LE(12), i = 0; i < b.readUInt16LE(14); i++) {
    chunks[b.toString("latin1", off, off + 4)] = off;
    off += b.readUInt32LE(off + 4);
  }
  const fat = chunks.BTAF, img = chunks.GMIF + 8, count = b.readUInt32LE(fat + 8) & 0xffff;
  return Array.from({ length: count }, (_, i) => b.subarray(img + b.readUInt32LE(fat + 12 + i * 8), img + b.readUInt32LE(fat + 16 + i * 8)));
}

const ENUM = {
  species: enumList("species.txt"),
  moves: enumList("moves.txt"),
  items: enumList("items.txt"),
  abilities: enumList("abilities.txt"),
  types: enumList("pokemon_types.txt").filter((t) => t !== "NUM_POKEMON_TYPES"),
  natures: enumList("natures.txt").filter((n) => n !== "NATURE_COUNT"),
  effects: enumList("move_battle_effects.txt"),
  aiFlags: enumList("ai_flags.txt"),
  trainers: enumList("trainers.txt").filter((t) => t !== "MAX_TRAINERS"),
  classes: enumList("trainer_classes.txt"),
};
if (ENUM.types[9] !== "TYPE_FAIRY") warn(`type 9 is ${ENUM.types[9]}, not TYPE_FAIRY`);

// ---------- Types ----------

/** Type names in id order (TYPE_NORMAL = 0 … TYPE_FAIRY = 9, the ??? slot … TYPE_DARK = 17). */
const typeNames = ENUM.types.map((t) => titleConst(t, "TYPE_"));
const typeOf = (c) => {
  const i = ENUM.types.indexOf(c);
  if (i < 0) throw new Error(`Unknown type ${c}`);
  return typeNames[i];
};

// type_matchups.inc: { attacker, defender, multiplier×10 } rows (neutral ones too); after the { 0xFE, 0xFE } marker,
// the matchups Foresight / Odor Sleuth remove.
const typeChart = {}, inverseTypeChart = {};
for (const a of typeNames) typeChart[a] = Object.fromEntries(typeNames.map((d) => [d, 1]));
const MULTI = { TYPE_MULTI_IMMUNE: 0, TYPE_MULTI_NOT_VERY_EFF: 0.5, TYPE_MULTI_NORMAL: 1, TYPE_MULTI_SUPER_EFF: 2 };
const foresightPairs = [];
let chartRows = 0;
{
  let foresight = false;
  for (const m of readFileSync(join(DEC, "src/battle/type_matchups.inc"), "utf8").matchAll(/\{\s*(\w+)\s*,\s*(\w+)\s*,\s*(\w+)\s*\}/g)) {
    const [, a, d, v] = m;
    if (a === "0xFE") { foresight = true; continue; }
    if (a === "0xFF") break;
    if (!(v in MULTI)) throw new Error(`type_matchups.inc: ${v}`);
    typeChart[typeOf(a)][typeOf(d)] = MULTI[v];
    chartRows++;
    if (foresight) foresightPairs.push([typeOf(a), typeOf(d)]);
  }
}
if (typeChart.Fairy.Dragon !== 2 || typeChart.Dragon.Fairy !== 0 || typeChart.Ghost.Steel !== 1) warn("type chart: Fairy / Steel rows look wrong");
// No inverse battles in Gen 4: the inverted chart, for the shared interface.
for (const a of typeNames) inverseTypeChart[a] = Object.fromEntries(typeNames.map((d) => {
  const v = typeChart[a][d];
  return [d, v < 1 ? 2 : v > 1 ? 0.5 : 1];
}));

// ---------- Natures ----------

const natureNames = ENUM.natures.map((n) => titleConst(n, "NATURE_"));
// Gen 4's nature table: nature n raises stat n / 5 and lowers stat n % 5, in the order Atk, Def, Spe, SpA, SpD
// (equal: neutral). [Atk, Def, Spe, SpA, SpD] each +1 / -1 / 0.
const natureStats = Object.fromEntries(natureNames.map((n, i) => {
  const up = Math.floor(i / 5), down = i % 5;
  return [n, [0, 1, 2, 3, 4].map((s) => (up === down ? 0 : s === up ? 1 : s === down ? -1 : 0))];
}));

// ---------- Abilities ----------

const abilityNames = readJson(join(DEC, "res/text/ability_names.json")).messages;
const abilityDescs = readJson(join(DEC, "res/text/ability_descriptions.json")).messages;
const abilities = {};
ENUM.abilities.forEach((key, id) => {
  if (id === 0) return;
  abilities[key] = { id, name: text(abilityNames[id]?.en_US), desc: text(abilityDescs[id]?.en_US) };
});
const abilityByName = new Map(Object.entries(abilities).map(([k, a]) => [norm(a.name), k]));

// ---------- Moves ----------

// Vanilla's move table (the prebuilt waza_tbl.narc, unused by the hack's build): its effect ids, for `vanillaEffect`.
// Record: u16 effect, u8 class, u8 power, u8 type, ...
const vanillaEffects = readNarc(join(DEC, "res/prebuilt/poketool/waza/waza_tbl.narc")).map((r) => r.readUInt16LE(0));
if (vanillaEffects[1] !== 0 || vanillaEffects[52] !== 4) warn("waza_tbl.narc: Pound / Ember effects don't read as vanilla's");

const CATEGORY = { CLASS_PHYSICAL: "Physical", CLASS_SPECIAL: "Special", CLASS_STATUS: "Status" };
/** Hits per use, by effect (as Platinum Kaizo's moves count them). */
const HITS = { BATTLE_EFFECT_HIT_TWICE: 2, BATTLE_EFFECT_POISON_MULTI_HIT: 2, BATTLE_EFFECT_MULTI_HIT: [2, 5], BATTLE_EFFECT_HIT_THREE_TIMES: [1, 3] };
// Gen 4 has no punch / sound bits: Iron Fist and Soundproof check move lists. Kept as PUNCH / SOUND flags (as in the
// Platinum Kaizo data), by the moves' keys here.
const PUNCH = new Set(["MEGA_PUNCH", "FIRE_PUNCH", "ICE_PUNCH", "THUNDER_PUNCH", "DIZZY_PUNCH", "MACH_PUNCH", "DYNAMIC_PUNCH",
  "FOCUS_PUNCH", "METEOR_MASH", "SHADOW_PUNCH", "SKY_UPPERCUT", "HAMMER_ARM", "DRAIN_PUNCH", "BULLET_PUNCH", "COMET_PUNCH"].map((m) => "MOVE_" + m));
const SOUND = new Set(["GROWL", "ROAR", "SING", "SUPERSONIC", "SCREECH", "SNORE", "PERISH_SONG", "HEAL_BELL", "UPROAR", "HYPER_VOICE",
  "METAL_SOUND", "GRASS_WHISTLE", "HOWL", "BUG_BUZZ", "CHATTER", "DISARMING_VOICE"].map((m) => "MOVE_" + m));

const moves = {};
/** Vanilla's constant → our key (the hack's name for a slot it reused). */
const moveKey = {};
const moveStats = { renamed: [], effectsChanged: 0 };
ENUM.moves.forEach((vanillaKey, id) => {
  if (id === 0 || vanillaKey === "MAX_MOVES") return;
  const p = join(DEC, "res/moves", vanillaKey.slice(5).toLowerCase(), "data.json");
  if (!existsSync(p)) { warn(`move ${id} ${vanillaKey}: no res/moves data`); return; }
  const j = readJson(p);
  // A slot the hack gave another move is keyed by the new name ("Draining Kiss" in Barrage's: MOVE_DRAINING_KISS).
  // Spellings (Hi Jump Kick → High Jump Kick, Faint Attack → Feint Attack, Smelling Salt → Smelling Salts) keep
  // vanilla's constant.
  const spelling = (a, b) => a.startsWith(b) || b.startsWith(a) || a.replace("feint", "faint") === b || a.replace("high", "hi") === b;
  const renamed = norm(j.name) !== norm(vanillaKey.slice(5)) && !spelling(norm(j.name), norm(vanillaKey.slice(5)));
  const key = renamed ? "MOVE_" + snake(j.name) : vanillaKey;
  if (moves[key]) throw new Error(`Two moves with the key ${key}`);
  if (renamed) moveStats.renamed.push(`${id} ${vanillaKey} → ${key}`);
  moveKey[vanillaKey] = key;
  const effect = ENUM.effects.indexOf(j.effect.type);
  if (effect < 0) warn(`move ${key}: effect ${j.effect.type}`);
  if (effect !== vanillaEffects[id]) moveStats.effectsChanged++;
  const flags = [...(j.flags ?? [])];
  if (PUNCH.has(key)) flags.push("PUNCH");
  if (SOUND.has(key)) flags.push("SOUND");
  const move = {
    id,
    name: j.name,
    type: typeOf(j.type),
    category: CATEGORY[j.class],
    power: j.power,
    accuracy: j.accuracy,
    pp: j.pp,
    priority: j.priority,
    effect,
    effectName: j.effect.type,
    effectChance: j.effect.chance,
    secondaryEffectChance: j.effect.chance,
    target: j.range,
    flags,
    hits: HITS[j.effect.type] ?? 1,
    desc: text(j.description),
    ...(effect !== vanillaEffects[id] ? { vanillaEffect: vanillaEffects[id] } : {}),
    ...(renamed ? { vanilla: vanillaKey } : {}),
  };
  if (!move.category) warn(`move ${key}: class ${j.class}`);
  moves[key] = move;
});
const mv = (c) => moveKey[c] ?? (c in moves ? c : null);
const moveByName = new Map();
for (const [k, m] of Object.entries(moves)) moveByName.set(norm(m.name), k);

// ---------- Items ----------

const POCKETS = { POCKET_ITEMS: "Items", POCKET_MEDICINE: "Medicine", POCKET_BALLS: "Poké Balls", POCKET_TMHMS: "TMs & HMs",
  POCKET_BERRIES: "Berries", POCKET_MAIL: "Mail", POCKET_BATTLE_ITEMS: "Battle Items", POCKET_KEY_ITEMS: "Key Items" };
const items = {};
/** Vanilla's constant → our key. */
const itemKey = {};
/** TM / HM number ("TM55") → move key. */
const tmMoves = {};
const itemsRenamed = [];
ENUM.items.forEach((vanilla, id) => {
  if (id === 0 || vanilla === "MAX_ITEMS") return;
  const p = join(DEC, "res/items/data", vanilla.slice(5).toLowerCase() + ".json");
  if (!existsSync(p)) return; // ITEM_UNUSED_113…134
  const j = readJson(p);
  // Slots the hack gave another item (Loot Sack → Prism Scale, Contest Pass → Ice Stone…) are keyed by the new name.
  const n = norm(j.name), v = norm(vanilla.slice(5));
  const same = n === v || n.startsWith(v.slice(0, 5)) && (v.startsWith("x") || v.startsWith("poke"));
  const key = same ? vanilla : "ITEM_" + snake(j.name);
  if (!same) itemsRenamed.push(`${id} ${vanilla} → ${key}`);
  if (items[key]) { warn(`two items with the key ${key} (${id})`); return; }
  itemKey[vanilla] = key;
  if (j.teachesMove) tmMoves[j.name] = mv(j.teachesMove) ?? warn(`${j.name}: move ${j.teachesMove}`);
  items[key] = {
    id,
    name: j.name,
    ...(j.holdEffect && j.holdEffect !== "HOLD_EFFECT_NONE" ? { holdEffect: j.holdEffect } : {}),
    ...(j.effectParam ? { holdEffectParam: j.effectParam } : {}),
    ...(j.battleUseCategory && j.battleUseCategory !== "BATTLE_USE_CATEGORY_NONE" ? { battleUsage: j.battleUseCategory } : {}),
    pocket: POCKETS[j.fieldPocket] ?? j.fieldPocket ?? "",
    ...(j.naturalGiftType ? { naturalGift: { type: typeOf(j.naturalGiftType), power: j.naturalGiftPower } } : {}),
    flingPower: j.flingPower ?? 0,
    ...(j.flingEffect && j.flingEffect !== "FLING_EFFECT_NONE" ? { flingEffect: j.flingEffect } : {}),
    ...(j.pluckEffect && j.pluckEffect !== "PLUCK_EFFECT_NONE" ? { pluckEffect: j.pluckEffect } : {}),
    desc: text(j.description),
  };
});
const it = (c) => (!c || c === "ITEM_NONE" ? null : itemKey[c] ?? (warn(`item ${c}`), null));
const itemByName = new Map(Object.entries(items).map(([k, x]) => [norm(x.name), k]));

// ---------- Species ----------

const GENDER = { GENDER_RATIO_MALE_ONLY: 0, GENDER_RATIO_FEMALE_12_5: 12.5, GENDER_RATIO_FEMALE_25: 25, GENDER_RATIO_FEMALE_50: 50,
  GENDER_RATIO_FEMALE_75: 75, GENDER_RATIO_FEMALE_87_5: 87.5, GENDER_RATIO_FEMALE_ONLY: 100, GENDER_RATIO_NO_GENDER: null };
/** The byte the game compares with the personality's low byte: female when it's greater (0 male only, 254 female
 *  only, 255 genderless). */
const GENDER_BYTE = { GENDER_RATIO_MALE_ONLY: 0, GENDER_RATIO_FEMALE_12_5: 31, GENDER_RATIO_FEMALE_25: 63, GENDER_RATIO_FEMALE_50: 127,
  GENDER_RATIO_FEMALE_75: 191, GENDER_RATIO_FEMALE_87_5: 223, GENDER_RATIO_FEMALE_ONLY: 254, GENDER_RATIO_NO_GENDER: 255 };
/** Methods whose extra is a level (the rest: an item, a species, a move, a beauty value, or nothing). */
const LEVEL_EVOS = new Set(["EVO_LEVEL", "EVO_LEVEL_MAGNETIC_FIELD", "EVO_LEVEL_MOSS_ROCK", "EVO_LEVEL_ICE_ROCK",
  "EVO_LEVEL_ATK_LT_DEF", "EVO_LEVEL_ATK_GT_DEF", "EVO_LEVEL_ATK_EQ_DEF", "EVO_LEVEL_PID_LOW", "EVO_LEVEL_PID_HIGH",
  "EVO_LEVEL_NINJASK", "EVO_LEVEL_SHEDINJA", "EVO_LEVEL_FEMALE", "EVO_LEVEL_MALE"]);
// Forms with their own data, in the game's order after the species list (Pokemon_GetFormNarcIndex): ids 496+.
const FORMS = [["deoxys", ["attack", "defense", "speed"]], ["wormadam", ["sandy", "trash"]], ["giratina", ["origin"]],
  ["shaymin", ["sky"]], ["rotom", ["heat", "wash", "frost", "fan", "mow"]]];

const species = {};
const learnsets = {}, tmhmLearnsets = {}, tutorLearnsets = {};
/** Our key per species constant and form number (trainer data: "species", "form"). */
const formKey = {};
const speciesData = {};
function addSpecies(key, j, id, dexNum, base) {
  const abil = (j.abilities ?? []).slice(0, 2).map((a) => (a && a !== "ABILITY_NONE" ? a : null));
  while (abil.length < 2) abil.push(null);
  for (const a of abil) if (a && !abilities[a]) warn(`${key}: ability ${a}`);
  const evos = (j.evolutions ?? []).map((e) => {
    const [method, ...rest] = e;
    const to = rest.at(-1);
    const lv = LEVEL_EVOS.has(method) && typeof rest[0] === "number" ? rest[0] : 0;
    return [method, lv, to];
  });
  const dex = j.pokedex_data ?? base?.pokedex_data;
  species[key] = {
    id,
    name: base ? species[ENUM.species[dexNum]].name : dex?.en?.name ?? titleConst(key, "SPECIES_"),
    ...(base ? { baseSpecies: ENUM.species[dexNum], form: titleConst(key.slice(ENUM.species[dexNum].length + 1), "") } : {}),
    types: [...new Set(j.types.map(typeOf))],
    baseStats: { hp: j.base_stats.hp, atk: j.base_stats.attack, def: j.base_stats.defense, spa: j.base_stats.special_attack,
      spd: j.base_stats.special_defense, spe: j.base_stats.speed },
    abilities: abil,
    genderRatio: GENDER[j.gender_ratio],
    growthRate: j.exp_rate,
    dexNum,
    // Hectograms: the dex's pounds back to kilograms (Snorlax 1014.1 lb = 460.0 kg). Forms share their base form's,
    // as the game's weight table is per species.
    weight: Math.round(((base ?? j).pokedex_data?.weight_pounds ?? 0) * 4.5359237),
    canEvolve: evos.length > 0,
    ...(evos.length ? { evolvesTo: [...new Set(evos.map((e) => e[2]))], evos } : {}),
    catchRate: j.catch_rate,
    expYield: j.base_exp_reward,
  };
  if (j.gender_ratio === undefined || !(j.gender_ratio in GENDER)) warn(`${key}: gender ratio ${j.gender_ratio}`);
  speciesData[key] = j;
  const ls = j.learnset ?? {};
  learnsets[key] = (ls.by_level ?? []).map(([lv, m]) => [lv, mv(m) ?? (warn(`${key}: learnset ${m}`), null)]).filter((e) => e[1]);
  tmhmLearnsets[key] = [...new Set((ls.by_tm ?? []).map((t) => tmMoves[t] ?? (warn(`${key}: ${t}`), null)).filter(Boolean))];
  tutorLearnsets[key] = [...new Set((ls.by_tutor ?? []).map((m) => mv(m) ?? (warn(`${key}: tutor ${m}`), null)).filter(Boolean))];
}
ENUM.species.forEach((key, id) => {
  if (id === 0 || id > 493) return; // SPECIES_NONE, SPECIES_EGG, SPECIES_BAD_EGG
  const p = join(DEC, "res/pokemon", key.slice(8).toLowerCase(), "data.json");
  if (!existsSync(p)) { warn(`${key}: no data.json`); return; }
  addSpecies(key, readJson(p), id, id, null);
  formKey[`${key}:0`] = key;
});
{
  let id = ENUM.species.length;
  for (const [base, forms] of FORMS) {
    const baseKey = "SPECIES_" + base.toUpperCase();
    forms.forEach((f, i) => {
      const key = `${baseKey}_${f.toUpperCase()}`;
      addSpecies(key, readJson(join(DEC, "res/pokemon", base, "forms", f, "data.json")), id++, species[baseKey].dexNum, speciesData[baseKey]);
      (species[baseKey].forms ??= []).push(key);
      formKey[`${baseKey}:${i + 1}`] = key;
    });
  }
}
const speciesByName = new Map();
for (const [k, s] of Object.entries(species)) if (!s.baseSpecies) speciesByName.set(norm(s.name), k);
// The docs' spellings.
for (const [n, k] of [["hippowdown", "SPECIES_HIPPOWDON"], ["nakuhita", "SPECIES_MAKUHITA"]]) speciesByName.set(n, k);

/** The moves the game gives a Pokémon with no moves set (Pokemon_SetDefaultMoves): each level-up move up to its level in
 *  order, skipping known ones, dropping the oldest once it has four. */
function defaultMoves(sp, level) {
  const known = [];
  for (const [lv, m] of learnsets[sp] ?? []) {
    if (lv > level) break;
    if (known.includes(m)) continue;
    if (known.length === 4) known.shift();
    known.push(m);
  }
  return known;
}

// ---------- Trainer Pokémon: personality, nature, ability, gender, IVs ----------

// TrainerData_BuildParty: each Pokémon's personality comes from the game's LCRNG (seed × 1103515245 + 24691, the top 16
// bits out), seeded with ivScale + level + species + trainer id and advanced once per trainer class id (class 0: the
// seed itself). The personality is (last output << 8) + 120 for a female trainer class, else + 136. Nature =
// personality % 25; the ability is slot 1 when the personality is odd and the species has one, else slot 0 (both
// modifiers are even: always slot 0); gender compares the low byte (120 / 136) with the species' ratio byte. Every
// IV is ivScale × 31 / 255 (rounded down). No EVs.
const genderHeader = readFileSync(join(DEC, "include/data/trainer_class_genders.h"), "utf8");
const femaleClasses = new Set([...genderHeader.matchAll(/\[(TRAINER_CLASS_\w+)\]\s*=\s*GENDER_FEMALE/g)].map((m) => m[1]));
if (femaleClasses.size < 20) warn(`trainer_class_genders.h: only ${femaleClasses.size} female classes read`);
function trainerPersonality(trainerId, classId, speciesId, level, ivScale) {
  let state = (ivScale + level + speciesId + trainerId) >>> 0;
  let out = state;
  for (let i = 0; i < classId; i++) {
    state = (Math.imul(state, 1103515245) + 24691) >>> 0;
    out = state >>> 16;
  }
  return ((out << 8) >>> 0) + (femaleClasses.has(ENUM.classes[classId]) ? 120 : 136) >>> 0;
}

// ---------- The docs: areas, rosters, full sets ----------

const docText = readFileSync(join(DOCS, "trainer-pokemon.html"), "utf8").replace(/<[^>]*>/g, "")
  .replaceAll("&amp;", "&").replaceAll("&gt;", ">").replaceAll("&lt;", "<").replaceAll("&#39;", "'").replaceAll("&quot;", '"');
const docLines = docText.split("\n").map((l) => l.replace(/\s+$/, ""));
const docAreas = []; // { name, entries: [{ text, mark, mons: [{ name, sp, level }] }], details: [{ header, lines }] }
{
  let area = null, detail = null, inAreas = false;
  for (let i = 0; i < docLines.length; i++) {
    const l = docLines[i];
    if (/^=+$/.test(docLines[i + 1] ?? "") && l.trim() && !/^=+$/.test(l)) {
      if (l.trim() === "Area Changes") { inAreas = true; continue; }
      if (!inAreas) continue;
      area = { name: l.trim().replace(/\s*~\s*/g, " - "), entries: [], details: [] };
      docAreas.push(area);
      detail = null;
      continue;
    }
    if (!area || !l.trim() || /^=+$/.test(l)) { if (!l.trim()) detail = null; continue; }
    // A full set: "Nosepass (Lv. 15) @ Smooth Rock / Modest / Sturdy / Stealth Rock, Sandstorm, …".
    const set = l.match(/^(.+?) \(Lv\. (\d+)\) @ (.+?)\s*\/\s*(.+?)\s*\/\s*(.+?)\s*\/\s*(.+?)\s*(\(!\))?$/);
    if (set && detail) {
      const [, name, level, item, nature, ability, moveList] = set;
      detail.lines.push({ name: name.trim(), level: Number(level), item: item.trim(), nature: nature.trim(),
        ability: ability.replace(/\(!\)/, "").trim(), moves: moveList.split(",").map((s) => s.trim()) });
      continue;
    }
    // A roster line: "Leader Roark   Nosepass Lv. 15, Bonsly Lv. 15, …" (the name and the team split by 2+ spaces, or a
    // single one after a "(3)" mark).
    const roster = l.match(/^(.*?\S)(?:\s{2,}|(?<=\))\s)(\S.*?Lv\. \d+.*)$/);
    if (roster && !/ @ /.test(l)) {
      const who = roster[1].trim();
      const mons = roster[2].split(",").map((s) => s.trim().match(/^(.+?) Lv\. (\d+)$/)).filter(Boolean)
        .map(([, n, lv]) => ({ name: n, sp: speciesByName.get(norm(n)) ?? null, level: Number(lv) }));
      for (const m of mons) if (!m.sp) warn(`docs ${area.name}: species ${m.name}`);
      const mark = who.match(/\((\d|C|S)\)$/)?.[1] ?? null;
      area.entries.push({ text: who.replace(/\s*\((?:!|\d|C|S)\)\s*$/, "").replace(/\s*\*$/, "").trim(), mark, mons, raw: who });
      detail = null;
      continue;
    }
    // A full-set heading: a trainer's name alone ("Leader Roark", "(R1) Elite Four Aaron").
    if (!/Lv\./.test(l) && /^(\(R\d\) )?[A-Z][\w.'é& -]+$/.test(l.trim()) && / @ /.test(docLines[i + 1] ?? "")) {
      detail = { header: l.trim().replace(/^\(R\d\)\s*/, ""), lines: [] };
      area.details.push(detail);
    }
  }
}
const docEntryCount = docAreas.reduce((n, a) => n + a.entries.length, 0);

// ---------- Trainers ----------

const classNames = readJson(join(DEC, "res/text/trainer_class_names.json")).messages.map((m) => gameText(text(m.en_US)));
const AI_FLAGS = ENUM.aiFlags.slice(1, 12); // AI_FLAG_BASIC … AI_FLAG_HARRASSMENT
/** Bit of each flag: ai_flags.txt lists AI_FLAG_NONE first, then the flags from bit 0. */
const aiFlagBit = (name) => {
  const i = ENUM.aiFlags.indexOf(name);
  if (i < 1) throw new Error(`No ${name} in ai_flags.txt`);
  return 1 << (i - 1);
};
const STARTERS = { TURTWIG: ["TURTWIG", "GROTLE", "TORTERRA"], CHIMCHAR: ["CHIMCHAR", "MONFERNO", "INFERNAPE"], PIPLUP: ["PIPLUP", "PRINPLUP", "EMPOLEON"] };
const starterOf = (sp) => Object.keys(STARTERS).find((k) => STARTERS[k].includes(sp.replace(/^SPECIES_/, "")));
// Barry takes the starter strong against yours; Dawn and Lucas the one weak to it.
const BEATS = { TURTWIG: "PIPLUP", CHIMCHAR: "TURTWIG", PIPLUP: "CHIMCHAR" };
const BEATEN_BY = Object.fromEntries(Object.entries(BEATS).map(([a, b]) => [b, a]));

const rom = []; // every ROM trainer worth listing: { id, const, j, ... }
let skipped = 0;
ENUM.trainers.forEach((c, id) => {
  if (id === 0) return;
  const j = readJson(join(DEC, "res/trainers/data", c.slice(8).toLowerCase() + ".json"));
  if (!j.party?.length) { skipped++; return; }
  rom.push({ id, c, j, classId: ENUM.classes.indexOf(j.class) });
});

const trainers = {};
const aiFlagCounts = {};
// The hack's new partner teams fight under vanilla's partner trainer ids (the game seeds their personalities with
// those): the docs' natures for Cheryl's and Mira's teams (Modest Drifloon, Calm Porygon2…) come out only with ids 608
// and 612, and none with the teams' own ids. Riley's, Marley's and Buck's (natures "?" in the docs) are taken to work
// the same way.
const SEED_ID = { TRAINER_RENEGADE_1064_CHERYL: "TRAINER_CHERYL_ETERNA_FOREST", TRAINER_RENEGADE_1065_MIRA: "TRAINER_MIRA_WAYWARD_CAVE",
  TRAINER_RENEGADE_0970_RILEY: "TRAINER_RILEY_IRON_ISLAND", TRAINER_RENEGADE_0974_MARLEY: "TRAINER_MARLEY_VICTORY_ROAD",
  TRAINER_RENEGADE_1023_BUCK: "TRAINER_BUCK_STARK_MOUNTAIN" };
for (const [k, v] of Object.entries(SEED_ID)) if (!ENUM.trainers.includes(k) || !ENUM.trainers.includes(v)) warn(`seed id ${k} → ${v}: unknown trainer`);
const natureCheck = { agree: 0, disagree: 0, unknown: 0, abilityAgree: 0, abilityDisagree: 0, itemDisagree: 0, movesDisagree: 0, unmatched: 0, list: [] };
for (const r of rom) {
  const { id, j, classId } = r;
  if (classId < 0) warn(`${r.c}: class ${j.class}`);
  const party = j.party.map((p) => {
    const sp = formKey[`${p.species}:${p.form ?? 0}`] ?? formKey[`${p.species}:0`];
    if (!sp) { warn(`${r.c}: species ${p.species}`); return null; }
    const speciesId = ENUM.species.indexOf(p.species);
    const seedId = SEED_ID[r.c] ? ENUM.trainers.indexOf(SEED_ID[r.c]) : id;
    const pid = trainerPersonality(seedId, classId, speciesId, p.level, p.iv_scale);
    const abil = species[sp].abilities;
    const abilityNum = pid & 1 && abil[1] ? 1 : 0;
    const iv = Math.floor((p.iv_scale * 31) / 255);
    const ivs = { hp: iv, atk: iv, def: iv, spa: iv, spd: iv, spe: iv };
    const gb = GENDER_BYTE[speciesData[sp].gender_ratio];
    const gender = gb === 255 ? null : gb === 0 ? "Male" : gb === 254 ? "Female" : gb > (pid & 0xff) ? "Female" : "Male";
    const given = (p.moves ?? []).filter((m) => m && m !== "MOVE_NONE");
    const mvs = given.length ? given.map((m) => mv(m) ?? (warn(`${r.c}: move ${m}`), null)).filter(Boolean) : defaultMoves(sp, p.level);
    return {
      species: sp,
      levelOffset: 0,
      level: p.level,
      item: it(p.item),
      abilityNum,
      ability: abil[abilityNum],
      nature: natureNames[pid % 25],
      ivs,
      evs: { hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0 },
      spread: `${iv} IVs`,
      moves: mvs,
      ...(gender ? { gender } : {}),
    };
  }).filter(Boolean);
  const aiFlags = AI_FLAGS.filter((f) => j.ai_flags.includes(f));
  for (const f of j.ai_flags) if (!AI_FLAGS.includes(f)) warn(`${r.c}: AI flag ${f}`);
  for (const f of aiFlags) aiFlagCounts[f] = (aiFlagCounts[f] ?? 0) + 1;
  if (!aiFlags.length) aiFlagCounts["(none)"] = (aiFlagCounts["(none)"] ?? 0) + 1;
  const rival = j.class === "TRAINER_CLASS_RIVAL";
  const name = rival ? "Barry" : gameText(j.name);
  const cls = classNames[classId] ?? "";
  const starterMon = party.map((m) => starterOf(m.species)).find(Boolean);
  const rival2 = /^TRAINER_CLASS_(DP_)?PLAYER_(MALE|FEMALE)$/.test(j.class) && /^(Dawn|Lucas)$/.test(name);
  r.t = {
    id,
    name,
    class: cls,
    difficulty: "all",
    double: !!j.double_battle,
    aiFlags,
    aiFlagsValue: aiFlags.reduce((v, f) => v | aiFlagBit(f), 0) >>> 0,
    items: (j.items ?? []).map(it).filter(Boolean),
    party,
    pkcalcName: `${cls} ${name}`,
    romId: id,
    ...(j.double_battle ? { battleType: "double" } : {}),
    ...((rival || rival2) && starterMon ? {
      rivalStarter: species[party.find((m) => starterOf(m.species)).species].name,
      playerStarter: rival ? BEATS[starterMon] : BEATEN_BY[starterMon],
    } : {}),
    order: 0,
  };
  r.rival = rival ? "BARRY" : rival2 ? "DAWN_LUCAS" : null;
}

// Match the docs' roster lines to ROM trainers, in the docs' order. First pass: the same Pokémon and levels (any order;
// the docs list a few teams in another order than the party), preferring the personal name in the docs' text (the docs
// misspell a few: Bryon, Philip, Emma, and call two Ace Trainers Felix and Dana where the ROM says Butler and Diane).
// Second pass, for the rest: the name, and mostly the same Pokémon (the docs give a few rematches' levels or Pokémon
// wrong: Black Belt Philip, Artist William (C), Psychic Mitchell (8)).
const used = new Set();
const sig = (pairs) => pairs.map(([s, l]) => `${s}@${l}`).sort().join(",");
const romSig = new Map(rom.map((r) => [r, sig(r.j.party.map((p) => [formKey[`${p.species}:0`], p.level]))]));
const jaccard = (a, b) => {
  const left = [...b];
  let inter = 0;
  for (const x of a) { const i = left.indexOf(x); if (i >= 0) { inter++; left.splice(i, 1); } }
  return inter / (a.length + b.length - inter);
};
let docMatched = 0;
const entries = docAreas.flatMap((area) => area.entries.map((e) => ({ area, e })));
for (const pass of [1, 2]) {
  for (const { area, e } of entries) {
    if (e.match) continue;
    const want = sig(e.mons.map((m) => [m.sp, m.level]));
    const words = e.text.split(/\s+/).map(norm);
    const nameOk = (r) => {
      const n = norm(r.t.name);
      return words.some((w, i) => w === n || words.slice(i).join("") === n || (n.length > 3 && w.startsWith(n)));
    };
    let best = null, bestScore = 0;
    for (const r of rom) {
      if (used.has(r)) continue;
      let score;
      if (pass === 1) {
        if (romSig.get(r) !== want) continue;
        score = nameOk(r) ? 2 : 1;
      } else {
        if (!nameOk(r)) continue;
        score = 0.5 * jaccard(r.j.party.map((p) => formKey[`${p.species}:0`]), e.mons.map((m) => m.sp))
          + 0.5 * jaccard(romSig.get(r).split(","), want.split(","));
        if (score < 0.2) continue;
      }
      if (score > bestScore) { best = r; bestScore = score; }
    }
    if (!best) continue;
    used.add(best);
    e.match = best;
    best.doc = { area: area.name, entry: e };
    docMatched++;
    if (verbose && (pass === 2 || bestScore < 2)) console.log(`docs pass ${pass}: "${e.raw}" (${area.name}) → ${best.c} ${best.t.name}`);
  }
}
for (const { area, e } of entries) if (!e.match) warn(`docs ${area.name}: no trainer for "${e.raw}" (${e.mons.map((m) => m.name + " " + m.level).join(", ")})`);
// The ROM's unused and dummy slots: only those the docs list (Steven, the TV crew's first teams).
const junk = (r) => /^TRAINER_DUMMY_|_DUMMY$|_UNUSED/.test(r.c);
for (let i = rom.length - 1; i >= 0; i--) if (junk(rom[i]) && !rom[i].doc) { rom.splice(i, 1); skipped++; }

// Cross-check our natures and abilities with the docs' full sets: each set line against the Pokémon with the same species,
// level and moves among the trainers its heading names (in its area first).
for (const area of docAreas) {
  for (const d of area.details) {
    const words = d.header.split(/\s+/).map(norm);
    const named = rom.filter((r) => words.some((w) => w === norm(r.t.name)) || (r.rival === "BARRY" && words.includes("barry")));
    const here = named.filter((r) => r.doc?.area === area.name);
    const lines = d.lines.map((l) => ({ ...l, sp: speciesByName.get(norm(l.name)), docMoves: l.moves.map((m) => moveByName.get(norm(m)) ?? m).sort().join() }));
    const same = (l, m, withMoves) => m.level === l.level && (species[m.species].baseSpecies ?? m.species) === l.sp
      && (!withMoves || [...m.moves].sort().join() === l.docMoves);
    // How much of the block each trainer has: a block is one trainer's set (or a rival's, its last Pokémon per starter).
    const fit = new Map([...here, ...named].map((r) => [r, lines.filter((l) => r.t.party.some((m) => same(l, m, true))).length]));
    for (const l of lines) {
      const find = (rs, withMoves) => {
        const hits = rs.flatMap((r) => r.t.party.filter((m) => same(l, m, withMoves)).map((m) => [r, m]));
        const top = Math.max(...hits.map(([r]) => fit.get(r)));
        return hits.filter(([r]) => fit.get(r) === top);
      };
      let hits = find(here, true);
      if (!hits.length) hits = find(named, true);
      let movesOk = true;
      if (!hits.length) { hits = find(here.length ? here : named, false); movesOk = false; }
      if (!hits.length) { natureCheck.unmatched++; warn(`docs set ${area.name} / ${d.header}: no ${l.name} Lv. ${l.level}`); continue; }
      if (!movesOk) natureCheck.movesDisagree++;
      const natures = new Set(hits.map(([, m]) => m.nature));
      const abils = new Set(hits.map(([, m]) => abilities[m.ability]?.name));
      if (l.nature === "?" || !natureNames.includes(l.nature)) natureCheck.unknown++;
      else if (natures.size === 1 && natures.has(l.nature)) natureCheck.agree++;
      else {
        natureCheck.disagree++;
        natureCheck.list.push(`${area.name} / ${d.header} / ${l.name} Lv. ${l.level}: docs ${l.nature}, ours ${[...natures]} (${hits.map(([r]) => r.c).join(" ")})`);
      }
      if ([...abils].some((a) => norm(a) === norm(l.ability) || norm(l.ability) === norm(a).replace("ni", "n"))) natureCheck.abilityAgree++;
      else { natureCheck.abilityDisagree++; natureCheck.list.push(`ability ${area.name} / ${d.header} / ${l.name}: docs ${l.ability}, ours ${[...abils]} (${hits.map(([r]) => r.c).join(" ")})`); }
      const docItem = l.item === "None" ? null : itemByName.get(norm(l.item));
      if (!hits.some(([, m]) => m.item === docItem)) natureCheck.itemDisagree++;
    }
  }
}

// Keys: the ROM's constants (TRAINER_LEADER_ROARK), rivals as TRAINER_BARRY_<place>_<player's starter> (the ROM's
// TRAINER_RIVAL_ROUTE_203_PIPLUP: you picked Piplup, Barry has Turtwig) and the hack's new trainers (TRAINER_RENEGADE_
// 0934_HELEN) by class and name, with the docs' area or the id when that is taken. Teams per starter end in the
// PLAYER's starter, as in the ROM's.
const keyOf = new Map();
const generated = (r) => /^TRAINER_(RENEGADE|DUMMY)_/.test(r.c);
const taken = new Set(rom.map((r) => (generated(r) ? null : r.c)).filter(Boolean));
for (const r of rom) {
  let key;
  if (r.rival === "BARRY") key = r.c.replace(/^TRAINER_RIVAL_/, "TRAINER_BARRY_");
  else if (generated(r)) {
    const cls = r.j.class.replace(/^TRAINER_CLASS_/, "").replace(/^TRAINER_/, "").replace(/_(SNOW_)?(MALE|FEMALE)$/, "");
    const person = snake(r.t.name);
    const area = r.doc ? snake(r.doc.area.replace(/\bPokémon\b/, "Pokemon")) : null;
    if (r.rival === "DAWN_LUCAS") key = `TRAINER_${person}_${area ?? r.id}_${r.t.playerStarter}`;
    else {
      const base = `TRAINER_${/^(DP_)?PLAYER$/.test(cls) || cls.endsWith(person) ? cls.replace(/^(DP_)?PLAYER$/, person) : `${cls}_${person}`}`;
      key = base;
      if ((taken.has(key) || person === "GRUNT") && area) key = `${base}_${area}`;
      for (let n = 2; taken.has(key) && area; n++) key = `${base}_${area}_${n}`;
      if (taken.has(key)) key = `${base}_${r.id}`;
    }
  } else key = r.c;
  taken.add(key);
  keyOf.set(r, key);
  r.key = key;
  r.t.order = 0;
  if (r.doc) Object.assign(r.t, { location: r.doc.area, docsName: r.doc.entry.raw });
  trainers[key] = r.t;
}
const byConst = new Map(rom.map((r) => [r.c, r]));
const K = (c) => byConst.get(c)?.key;

// Tag battles (two trainers, a partner on your side) as the story has them; the partners' teams (the docs list them
// in their areas) fight on your side and have no spot. The hack's new partner teams (Cheryl, Riley, Marley, Buck,
// Mira: TRAINER_RENEGADE_10xx) are the ones the docs list; vanilla's slots are kept as partners too.
const partners = rom.filter((r) => /^TRAINER_CLASS_TRAINER_(CHERYL|RILEY|MARLEY|BUCK|MIRA)$/.test(r.j.class) && !/_BATTLEGROUND$/.test(r.c)
  || /^TRAINER_(LUCAS|DAWN)_(JUBILIFE|VEILSTONE)_CITY_/.test(r.c) || /^TRAINER_RIVAL_(SPEAR_PILLAR|FIGHT_AREA)_/.test(r.c));
for (const r of partners) r.t.partner = true;
const docPartner = (cls) => partners.find((r) => r.j.class === cls && r.doc)?.key;
const inDocArea = (area, re) => rom.filter((r) => r.doc?.area === area && re.test(r.c)).map((r) => r.key);
const TAGS = [
  { enemies: [K("TRAINER_GALACTIC_GRUNT_JUBILIFE_CITY_1"), K("TRAINER_GALACTIC_GRUNT_JUBILIFE_CITY_2")],
    allies: partners.filter((r) => /_JUBILIFE_CITY_/.test(r.c)).map((r) => r.key) },
  { enemies: inDocArea("Veilstone City", /GRUNT/), allies: partners.filter((r) => /_VEILSTONE_CITY_/.test(r.c)).map((r) => r.key) },
  { enemies: inDocArea("Iron Island", /GRUNT/), allies: [docPartner("TRAINER_CLASS_TRAINER_RILEY")] },
  { enemies: [K("TRAINER_COMMANDER_MARS_SPEAR_PILLAR"), K("TRAINER_COMMANDER_JUPITER_SPEAR_PILLAR")],
    allies: partners.filter((r) => /SPEAR_PILLAR/.test(r.c)).map((r) => r.key) },
  { enemies: [K("TRAINER_COMMANDER_MARS_STARK_MOUNTAIN"), K("TRAINER_COMMANDER_JUPITER_STARK_MOUNTAIN")],
    allies: [docPartner("TRAINER_CLASS_TRAINER_BUCK")] },
  { enemies: [K("TRAINER_LEADER_VOLKNER_FIGHT_AREA"), K("TRAINER_ELITE_FOUR_FLINT_FIGHT_AREA")],
    allies: partners.filter((r) => /FIGHT_AREA/.test(r.c)).map((r) => r.key) },
];
let tags = 0;
for (const { enemies, allies } of TAGS) {
  if (enemies.length !== 2 || enemies.some((k) => !trainers[k]) || !allies.length || allies.some((k) => !trainers[k])) {
    warn(`tag battle ${enemies.join(" + ")} with ${allies.join(", ")}: not found`);
    continue;
  }
  tags++;
  const [a, b] = enemies;
  for (const [k, o] of [[a, b], [b, a]]) Object.assign(trainers[k], { double: true, battleType: "tag", withTrainer: o, allies });
}

// ---------- Areas ----------
// The docs' areas in their order, each with its trainers in the docs' order (rematches after, as the docs list them).
// One spot per trainer; a rival's teams per starter (Dawn's and Lucas's together) and the Elite Four's / Champion's
// alternative first-round teams share one. Tag partners have none. A ROM trainer the docs don't list: a rematch goes
// after its first battle's area's trainers; the rest in "Other trainers" at the end.
const areaList = [];
const areaByName = new Map();
const areaOf = (name) => {
  if (!areaByName.has(name)) { areaByName.set(name, { name, spots: [] }); areaList.push(areaByName.get(name)); }
  return areaByName.get(name);
};
let order = 0;
for (const docArea of docAreas) {
  const area = areaOf(docArea.name);
  let prev = null;
  for (const e of docArea.entries) {
    const r = e.match;
    if (!r) continue;
    r.t.order = order++;
    if (r.t.partner) { prev = null; continue; }
    const maxLv = Math.max(...r.t.party.map((m) => m.level));
    const group = r.rival ? `${r.rival}@${maxLv}` : /^(Elite Four|Champion)$/.test(r.t.class) && !e.mark ? `${r.t.class}:${r.t.name}@${maxLv}:${e.raw}` : null;
    if (group && prev?.group === group) prev.ids.push(r.key);
    else { prev = { group, ids: [r.key] }; area.spots.push(prev); }
  }
}
const placedBy = new Map();
areaList.forEach((a, i) => a.spots.forEach((s) => s.ids.forEach((k) => placedBy.set(k, i))));
let unplaced = 0, rematchesPlaced = 0;
for (const r of rom) {
  if (r.t.partner || placedBy.has(r.key)) continue;
  r.t.order = order++;
  const base = r.c.replace(/_REMATCH(_\d+)?$/, "");
  const home = base !== r.c && byConst.get(base) && placedBy.get(byConst.get(base).key);
  if (home !== undefined && home !== false) { areaList[home].spots.push({ ids: [r.key] }); rematchesPlaced++; continue; }
  unplaced++;
  areaOf("Other trainers").spots.push({ ids: [r.key] });
}
const areas = areaList.map((a) => ({ name: a.name, spots: a.spots.map((s) => s.ids) }));

// ---------- Write ----------

const commit = (d) => readFileSync(join(SRC, d, "COMMIT"), "utf8").trim();
mkdirSync(OUT, { recursive: true });
const write = (name, data) => writeFileSync(join(OUT, name), JSON.stringify(data, null, 1) + "\n");
write("meta.json", {
  game: "renegadeplatinum",
  variant: "renegadeplatinum",
  source: "https://github.com/Scrapper38-alt/renegade-platinum-decomp",
  commit: commit("decomp"),
  sources: {
    decomp: { url: "https://github.com/Scrapper38-alt/renegade-platinum-decomp", commit: commit("decomp") },
    docs: { url: "https://github.com/KewaunC/Renegade-Platinum-Documentation", commit: commit("docs") },
  },
  credits: [
    "Pokémon Renegade Platinum by Drayano",
    "Renegade Platinum decompilation reconstruction by Scrapper38-alt (on pret's pokeplatinum): trainers, species, moves, items",
    "Drayano's Renegade Platinum documentation, as HTML by KewaunC: trainer areas and order, natures",
    "pret's pokeplatinum decompilation",
  ],
  // In id order. natureStats: [Atk, Def, Spe, SpA, SpD] each +1 / -1 / 0.
  natures: natureNames,
  natureStats,
  // Type names in id order (TYPE_NORMAL = 0 ... TYPE_FAIRY = 9, vanilla's ??? slot ... TYPE_DARK = 17).
  types: typeNames,
  // Hit once Foresight / Odor Sleuth is up (type_matchups.inc, after its marker).
  foresightPairs,
  aiFlagBits: Object.fromEntries(AI_FLAGS.map((n) => [n, aiFlagBit(n)])),
  battleEffects: ENUM.effects,
});
write("species.json", species);
write("moves.json", moves);
write("abilities.json", abilities);
write("items.json", items);
write("learnsets.json", learnsets);
write("tmhm-learnsets.json", tmhmLearnsets);
write("tutor-learnsets.json", tutorLearnsets);
write("trainers.json", trainers);
write("typechart.json", typeChart);
write("typechart-inverse.json", inverseTypeChart);
write("areas.json", areas);

const count = (o) => Object.keys(o).length;
const tv = Object.values(trainers);
const checked = natureCheck.agree + natureCheck.disagree;
console.log(
  `Renegade Platinum → ${OUT}\n` +
    `species ${count(species)}, moves ${count(moves)} (${moveStats.renamed.length} renamed slots, ${moveStats.effectsChanged} with an effect id ` +
    `other than vanilla's), abilities ${count(abilities)}, items ${count(items)} (${itemsRenamed.length} renamed slots); type chart ${chartRows} rows\n` +
    `trainers ${tv.length} of ${ENUM.trainers.length - 1} ROM ids (${skipped} dummies / empty skipped; ${tv.reduce((n, t) => n + t.party.length, 0)} mons; ` +
    `${tv.filter((t) => t.battleType === "double").length} double battles, ${tags} tag battles, ${tv.filter((t) => t.partner).length} partner teams)\n` +
    `docs: ${docEntryCount} roster lines, ${docMatched} matched; areas ${areas.length} (${areas.reduce((n, a) => n + a.spots.length, 0)} spots; ` +
    `${rematchesPlaced} rematches placed with their first battle, ${unplaced} trainers in "Other trainers")\n` +
    `natures vs the docs' sets: ${natureCheck.agree}/${checked} agree (${(100 * natureCheck.agree / Math.max(1, checked)).toFixed(1)}%), ` +
    `${natureCheck.unknown} "?"; abilities ${natureCheck.abilityAgree}/${natureCheck.abilityAgree + natureCheck.abilityDisagree}; ` +
    `${natureCheck.movesDisagree} sets matched without their moves, ${natureCheck.itemDisagree} items differ, ${natureCheck.unmatched} set lines unmatched`,
);
console.log("AI flags:", JSON.stringify(aiFlagCounts));
// The docs cross-check, for the tests (not read by the app).
write("docs-check.json", { natureAgree: natureCheck.agree, natureChecked: checked, natureUnknown: natureCheck.unknown, abilityAgree: natureCheck.abilityAgree, abilityChecked: natureCheck.abilityAgree + natureCheck.abilityDisagree, docsLines: docEntryCount, docsMatched: docMatched, unplaced });
if (verbose) {
  for (const l of moveStats.renamed) console.log("renamed move:", l);
  for (const l of itemsRenamed) console.log("renamed item:", l);
  for (const l of natureCheck.list) console.log("docs:", l);
  for (const r of rom) if (!r.doc && !r.t.partner) console.log("not in docs:", r.key, r.t.party.map((m) => m.species.slice(8) + m.level).join(","));
}
for (const w of warnings.slice(0, 60)) console.warn("warn:", w);
if (warnings.length > 60) console.warn(`…and ${warnings.length - 60} more warnings`);
