// Builds the calculator's Platinum Kaizo data.
//
// Reads data-source/platinumkaizo/ (fetch it with scripts/download-platinumkaizo.sh):
// - pkcalc/: MarcinInDisguise/PKCalc (MIT; a Platinum Kaizo calc based on Smogon's damage calc). Its data files
//   (src/js/data/*.js, dex/*.js) are plain scripts (`const X = {...}`): each is run in an empty vm context and the
//   object read back, never imported. They give every trainer's sets (sets.js, keyed species → "Class Name #n"),
//   party order (party_order.js), AI flags (trainer_flags.js), battle types and map weather (flags.js), and the hack's
//   species, moves, items and abilities (dex/*.js). PKCalc's move `num` is the vanilla move id (the hack replaced
//   moves in place: Triple Axel is 149, vanilla Psywave).
// - planner/: Deriohig/kaizo-battle-planner (MIT). Its docs/ai-changes.md "### Effects" table lists, from the ROM, the
//   97 moves whose battle effect id the hack changed; we apply it to vanilla's ids. Nothing else is taken from it.
// - pokeplatinum/: pret/pokeplatinum (no licence: facts only, no code copied). generated/*.txt (constant names: a
//   constant's value is its line number), res/prebuilt/poketool/waza/waza_tbl.narc (vanilla's move table: each
//   move's effect id, range and flags; decoded below with our own reader of the NARC container), and
//   res/items/data/*.json (vanilla items' hold effects, Natural Gift and Fling data).
// - docs/: the hack's official docs (a Google Sheet), its ten "<Leader> Split" tabs saved as CSV. They give each
//   trainer's ROM id, location and field notes in the order you meet them; used for the areas, trainer ids and which
//   starter the player picked for each rival team. Optional: without them every trainer goes in one area per PKCalc
//   trainer, in PKCalc's order, and ids are invented.
//
// Writes JSON into data-source/generated/platinumkaizo/ (git-ignored), in the shapes of src/data/types.ts.
//
//   node scripts/build-platinumkaizo-data.mjs [--verbose]

import vm from "node:vm";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SRC = join(ROOT, "data-source/platinumkaizo");
const OUT = join(ROOT, "data-source/generated/platinumkaizo");
const PKC = join(SRC, "pkcalc/src/js/data");
const PRET = join(SRC, "pokeplatinum");

for (const d of ["pkcalc", "planner", "pokeplatinum"]) {
  if (!existsSync(join(SRC, d, "COMMIT"))) {
    console.error(`Missing data-source/platinumkaizo/${d}/. Run: sh scripts/download-platinumkaizo.sh`);
    process.exit(1);
  }
}

const warnings = [];
const warn = (w) => warnings.push(w);
const verbose = process.argv.includes("--verbose");

// ---------- Readers ----------

/** Runs one of PKCalc's data scripts in an empty context and returns the object it defines (`const NAME = {...}`). */
function loadPkcalc(rel, name) {
  const ctx = vm.createContext({});
  vm.runInContext(`${readFileSync(join(PKC, rel), "utf8")}\n;globalThis.__out = ${name};`, ctx, { timeout: 10000, filename: rel });
  // Through JSON: plain objects of this realm, and nothing callable left over.
  return JSON.parse(JSON.stringify(ctx.__out));
}
/** A pokeplatinum generated/*.txt enum: one constant per line, its value the line number. */
const enumList = (name) => readFileSync(join(PRET, "generated", name), "utf8").split("\n").map((s) => s.trim()).filter(Boolean);

/** Lower-case a–z and 0–9 only ("Mud-Slap" = "Mud Slap", "Pokémon" = "pokemon"). */
const norm = (s) => String(s).replaceAll("♂", "m").replaceAll("♀", "f").normalize("NFD").toLowerCase().replace(/[^a-z0-9]/g, "");
/** "Rotom-Wash" → "ROTOM_WASH", "Liv & Liz" → "LIV_LIZ", "J.J" → "JJ". */
const snake = (s) => String(s).normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/['’.]/g, "")
  .replace(/[^A-Za-z0-9]+/g, "_").replace(/^_+|_+$/g, "").toUpperCase();
/** "TYPE_ELECTRIC" → "Electric". */
const titleConst = (c, prefix) => c.slice(prefix.length).toLowerCase().split("_").map((w) => w[0].toUpperCase() + w.slice(1)).join(" ");
const titleWord = (s) => s.toLowerCase().replace(/(^|[\s(/-])([a-zé])/g, (_, a, b) => a + b.toUpperCase());

// ---------- Sources ----------

const PK = {
  species: loadPkcalc("dex/species.js", "SPECIES"),
  moves: loadPkcalc("dex/moves.js", "MOVES"),
  items: loadPkcalc("dex/items.js", "ITEMS"),
  abilities: loadPkcalc("dex/abilities.js", "ABILITIES"),
  types: loadPkcalc("dex/types.js", "TYPES"),
  sets: loadPkcalc("sets.js", "SETDEX_PK"),
  partyOrder: loadPkcalc("party_order.js", "PARTY_ORDER_PK"),
  aiFlags: loadPkcalc("trainer_flags.js", "TRAINER_AI_FLAGS_PK"),
  flags: loadPkcalc("flags.js", "FLAGS_PK"),
};
const ENUM = {
  species: enumList("species.txt"),
  moves: enumList("moves.txt"),
  items: enumList("items.txt"),
  abilities: enumList("abilities.txt"),
  types: enumList("pokemon_types.txt").filter((t) => t !== "NUM_POKEMON_TYPES"),
  natures: enumList("natures.txt").filter((n) => n !== "NATURE_COUNT"),
  effects: enumList("move_battle_effects.txt"),
  ranges: enumList("move_ranges.txt"),
  moveFlags: enumList("move_flags.txt"),
  aiFlags: enumList("ai_flags.txt"),
};

// ---------- Types ----------

/** Type names in id order (TYPE_NORMAL = 0 … TYPE_MYSTERY = 9 … TYPE_DARK = 16). */
const typeNames = ENUM.types.map((t) => titleConst(t, "TYPE_"));
/** PKCalc's lower-case type ids ("electric", "mystery" / "???") → our names. */
const typeName = (t) => {
  const n = typeNames.find((x) => norm(x) === norm(t === "???" ? "mystery" : t));
  if (!n) throw new Error(`Unknown type ${t}`);
  return n;
};

const typeChart = {}, inverseTypeChart = {};
for (const a of typeNames) typeChart[a] = Object.fromEntries(typeNames.map((d) => [d, 1]));
for (const [id, def] of Object.entries(PK.types)) {
  if (id === "???") continue;
  const d = typeName(id);
  for (const a of def.weak ?? []) typeChart[typeName(a)][d] = 2;
  for (const a of def.resist ?? []) typeChart[typeName(a)][d] = 0.5;
  for (const a of def.immune ?? []) typeChart[typeName(a)][d] = 0;
}
// No inverse battles in Gen 4: the inverted chart, for the shared interface (as in the Emerald Kaizo build).
for (const a of typeNames) inverseTypeChart[a] = Object.fromEntries(typeNames.map((d) => {
  const v = typeChart[a][d];
  return [d, v < 1 ? 2 : v > 1 ? 0.5 : 1];
}));

// ---------- Natures ----------

const natureNames = ENUM.natures.map((n) => titleConst(n, "NATURE_"));
// Gen 4's nature table: nature n raises stat n / 5 and lowers stat n % 5, in the order Atk, Def, Spe, SpA, SpD
// (equal: neutral). [Atk, Def, Spe, SpA, SpD] each +1 / -1 / 0, as in the Emerald Kaizo meta.
const natureStats = Object.fromEntries(natureNames.map((n, i) => {
  const up = Math.floor(i / 5), down = i % 5;
  return [n, [0, 1, 2, 3, 4].map((s) => (up === down ? 0 : s === up ? 1 : s === down ? -1 : 0))];
}));

// ---------- Abilities ----------

const abilities = {};
const abilityKeyByPk = {};
for (const a of Object.values(PK.abilities)) {
  if (!a.num) continue;
  const vanilla = ENUM.abilities[a.num];
  const key = vanilla && norm(vanilla.slice(8)) === norm(a.name) ? vanilla : "ABILITY_" + snake(a.name);
  if (key !== vanilla) warn(`ability ${a.num} ${a.name}: not vanilla's ${vanilla}; key ${key}`);
  abilityKeyByPk[a.id] = key;
  abilities[key] = { id: a.num, name: a.name, desc: a.desc?.battle || a.desc?.overworld || "" };
}
const abilityByName = new Map();
for (const a of Object.values(PK.abilities)) {
  if (!abilityKeyByPk[a.id]) continue;
  for (const n of [a.name, a.calcName, a.id]) if (n) abilityByName.set(norm(n), abilityKeyByPk[a.id]);
}

// ---------- Moves ----------

/** Vanilla's move table (waza_tbl.narc): a NARC whose files are one 16-byte record per move id. */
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
// Record: u16 effect, u8 class, u8 power, u8 type, u8 accuracy, u8 pp, u8 effect chance, u16 range, s8 priority,
// u8 flags, u8 contest effect, u8 contest type, 2 bytes padding.
const vanillaMoves = readNarc(join(PRET, "res/prebuilt/poketool/waza/waza_tbl.narc")).map((r) => ({
  effect: r.readUInt16LE(0), cls: r[2], power: r[3], type: r[4], accuracy: r[5], pp: r[6], chance: r[7],
  range: r.readUInt16LE(8), priority: r.readInt8(10), flags: r[11],
}));
if (vanillaMoves[1].power !== 40 || vanillaMoves[1].pp !== 35) throw new Error("waza_tbl.narc: Pound doesn't read as 40 power / 35 PP");

/** The planner's ai-changes.md tables, by move id: the hack's effect ids, and its power / type / class / accuracy /
 *  PP / priority where they changed (both read from the ROM). */
const aiDoc = readFileSync(join(SRC, "planner/docs/ai-changes.md"), "utf8");
function docTable(heading) {
  const start = aiDoc.indexOf(`\n${heading}\n`);
  if (start < 0) throw new Error(`ai-changes.md: no "${heading}"`);
  const rows = [];
  for (const line of aiDoc.slice(start + heading.length + 2).split("\n")) {
    if (line.startsWith("#")) break;
    if (!/^\|\s*\d+\s*\|/.test(line)) continue;
    rows.push(line.split("|").slice(1, -1).map((c) => c.trim()));
  }
  return rows;
}
const hackEffects = new Map(); // id → { vanilla, hack }
for (const r of docTable("### Effects")) {
  const id = Number(r[0]);
  const v = Number(r[2].match(/\((\d+)\)$/)?.[1]), h = Number(r[4].match(/\((\d+)\)$/)?.[1]);
  if (Number.isNaN(v) || Number.isNaN(h)) { warn(`ai-changes.md Effects: row ${id} not understood`); continue; }
  hackEffects.set(id, { vanilla: v, hack: h, docName: r[1] });
}
if (hackEffects.size !== 97) warn(`ai-changes.md Effects: ${hackEffects.size} rows (the doc says 97)`);
const romFields = new Map(); // id → { power?, type?, class?, accuracy?, pp?, priority? } (the hack's values)
for (const r of docTable("### Power, type, class, accuracy, PP and priority")) {
  const id = Number(r[0]);
  const after = (c) => (c.includes("→") ? c.split("→")[1].trim() : undefined);
  const f = {};
  const [power, type, cls, acc, pp, prio] = r.slice(2, 8).map(after);
  if (power !== undefined) f.power = Number(power);
  if (type !== undefined) f.type = titleConst(type, "TYPE_");
  if (cls !== undefined) f.category = cls;
  if (acc !== undefined) f.accuracy = Number(acc);
  if (pp !== undefined) f.pp = Number(pp);
  if (prio !== undefined) f.priority = Number(prio);
  romFields.set(id, f);
}

const CATEGORY = { physical: "Physical", special: "Special", status: "Status" };
const VANILLA_CATEGORY = ["Physical", "Special", "Status"];
// PKCalc's (Showdown's) targets → Gen 4 ranges (move_ranges.txt). Vanilla's range is kept when it is one of these.
const TARGET_RANGES = {
  normal: ["RANGE_SINGLE_TARGET", "RANGE_SINGLE_TARGET_SPECIAL", "RANGE_SINGLE_TARGET_ME_FIRST", "RANGE_ALLY", "RANGE_USER_OR_ALLY"],
  scripted: ["RANGE_SINGLE_TARGET_SPECIAL", "RANGE_SINGLE_TARGET"],
  randomNormal: ["RANGE_RANDOM_OPPONENT"],
  allAdjacentFoes: ["RANGE_ADJACENT_OPPONENTS"],
  allAdjacent: ["RANGE_ALL_ADJACENT"],
  self: ["RANGE_USER", "RANGE_USER_OR_ALLY", "RANGE_ALLY"],
  allySide: ["RANGE_USER_SIDE", "RANGE_USER"], // Magnet Rise: PKCalc "allySide", vanilla user: kept
  foeSide: ["RANGE_OPPONENT_SIDE"],
  all: ["RANGE_FIELD", "RANGE_ALL"],
};
/** Renamed move slots whose new name's constant is taken by another move. */
const MOVE_KEY_OVERRIDES = { 130: "MOVE_SOLAR_BEAM_NO_CHARGE" }; // the hack's Solar-Beam (vanilla Skull Bash): no charging turn

const moves = {};
const moveKeyByPk = {};
const moveStats = { effectsChanged: 0, renamed: [], romMismatch: [], targetChanged: [], contactChanged: [] };
for (const m of Object.values(PK.moves)) {
  if (!m.num) continue;
  const v = vanillaMoves[m.num];
  const vanillaKey = ENUM.moves[m.num];
  if (!v || !vanillaKey) { warn(`move ${m.num} ${m.name}: no vanilla record`); continue; }
  const renamed = norm(vanillaKey.slice(5)) !== norm(m.id) && norm(vanillaKey.slice(5)) !== norm(m.calcName ?? m.name);
  const key = MOVE_KEY_OVERRIDES[m.num] ?? (renamed ? "MOVE_" + snake(m.calcName ?? m.name) : vanillaKey);
  if (renamed) moveStats.renamed.push(`${m.num} ${vanillaKey} → ${key}`);
  if (moves[key]) throw new Error(`Two moves with the key ${key}`);
  moveKeyByPk[m.id] = key;
  const doc = hackEffects.get(m.num);
  if (doc && doc.vanilla !== v.effect) warn(`move ${m.num}: ai-changes.md's vanilla effect ${doc.vanilla}, waza_tbl.narc's ${v.effect}`);
  const effect = doc ? doc.hack : v.effect;
  if (doc) moveStats.effectsChanged++;
  // Range: vanilla's unless PKCalc's target says the hack changed what the move hits.
  // move_ranges.txt is a bit list: RANGE_SINGLE_TARGET is 0, each next constant the next bit (1 << (line - 1)).
  const vanillaRange = v.range === 0 ? ENUM.ranges[0] : ENUM.ranges[Math.log2(v.range) + 1];
  if (!vanillaRange) warn(`move ${m.num}: vanilla range ${v.range} isn't one bit`);
  const ranges = TARGET_RANGES[m.target];
  if (!ranges) warn(`move ${key}: PKCalc target ${m.target} not mapped`);
  const range = !ranges || ranges.includes(vanillaRange) ? vanillaRange : ranges[0];
  if (range !== vanillaRange) moveStats.targetChanged.push(`${key} ${vanillaRange} → ${range}`);
  // Flags: vanilla's bits; contact as PKCalc has it (the hack's). PKCalc's Punch and Sound kept as PUNCH / SOUND
  // (Gen 4 has no such bits: Iron Fist and Soundproof check move lists).
  const flags = ENUM.moveFlags.filter((_, bit) => v.flags & (1 << bit));
  const contact = (m.flags ?? []).includes("Contact");
  if (contact !== flags.includes("MOVE_FLAG_MAKES_CONTACT")) {
    moveStats.contactChanged.push(`${key} ${contact ? "+" : "-"}contact`);
    if (contact) flags.unshift("MOVE_FLAG_MAKES_CONTACT"); else flags.splice(flags.indexOf("MOVE_FLAG_MAKES_CONTACT"), 1);
  }
  if ((m.flags ?? []).includes("Punch")) flags.push("PUNCH");
  if ((m.flags ?? []).includes("Sound")) flags.push("SOUND");
  const move = {
    id: m.num,
    name: m.name,
    type: typeName(m.type),
    category: CATEGORY[m.category],
    power: m.basePower ?? 0,
    accuracy: m.accuracy === true ? 0 : m.accuracy ?? 0,
    pp: m.pp ?? 0,
    priority: m.priority ?? 0,
    effect,
    effectName: ENUM.effects[effect] ?? `BATTLE_EFFECT_${effect}`,
    effectChance: m.secondaryChance ?? 0,
    secondaryEffectChance: m.secondaryChance ?? 0,
    target: range,
    flags,
    hits: m.hits ?? 1,
    desc: m.effect ?? "",
    ...(effect !== v.effect ? { vanillaEffect: v.effect } : {}),
    ...(renamed || MOVE_KEY_OVERRIDES[m.num] ? { vanilla: vanillaKey } : {}),
    ...(m.available === false ? { unavailable: true } : {}),
  };
  if (!move.category) warn(`move ${key}: category ${m.category}`);
  // Cross-check with the ROM: the doc's changed fields, else vanilla's.
  const rom = {
    power: v.power, type: typeNames[v.type], category: VANILLA_CATEGORY[v.cls], accuracy: v.accuracy, pp: v.pp,
    priority: v.priority, ...romFields.get(m.num),
  };
  // Where PKCalc differs (its stand-ins for variable power, a few PP; Constrict, which no trainer has, is 255-power
  // priority -1 Psychic in the ROM and 100 Ice in PKCalc and the docs): the ROM's values, which the game runs, with
  // PKCalc's kept in `pkcalc`.
  for (const f of ["power", "type", "category", "accuracy", "pp", "priority"]) {
    if (rom[f] === move[f]) continue;
    moveStats.romMismatch.push(`${key}.${f}: ROM ${rom[f]} (PKCalc ${move[f]})`);
    (move.pkcalc ??= {})[f] = move[f];
    move[f] = rom[f];
  }
  moves[key] = move;
}
for (const id of hackEffects.keys()) if (!Object.values(moves).some((m) => m.id === id)) warn(`ai-changes.md changes move ${id}'s effect; PKCalc has no move ${id}`);

const moveByName = new Map();
for (const m of Object.values(PK.moves)) {
  if (!moveKeyByPk[m.id]) continue;
  for (const n of [m.id, m.calcName, m.name]) if (n && !moveByName.has(norm(n))) moveByName.set(norm(n), moveKeyByPk[m.id]);
}
// Names the sets spell differently from either of PKCalc's names ("Solar-Beam" is move 130 by its own name).
for (const [n, k] of [["solarbeam", "MOVE_SOLAR_BEAM"]]) moveByName.set(n, k);

// ---------- Items ----------

const itemJsonDir = join(PRET, "res/items/data");
const itemJson = new Map();
if (existsSync(itemJsonDir)) {
  for (const f of readdirSync(itemJsonDir).filter((f) => f.endsWith(".json"))) {
    const j = JSON.parse(readFileSync(join(itemJsonDir, f), "utf8"));
    itemJson.set(norm(f.replace(/\.json$/, "")), j);
    if (j.name) itemJson.set("name:" + norm(j.name), j);
  }
} else warn("no pokeplatinum res/items/data/: items have no hold effects");
const POCKETS = { POCKET_ITEMS: "Items", POCKET_MEDICINE: "Medicine", POCKET_BALLS: "Poké Balls", POCKET_TMHMS: "TMs & HMs",
  POCKET_BERRIES: "Berries", POCKET_MAIL: "Mail", POCKET_BATTLE_ITEMS: "Battle Items", POCKET_KEY_ITEMS: "Key Items" };
const items = {};
const itemKeyByPk = {};
const itemsRenamed = [];
for (const it of Object.values(PK.items)) {
  if (!it.num) continue;
  const vanilla = ENUM.items[it.num];
  const same = vanilla && (norm(vanilla.slice(5)) === norm(it.name) || norm(vanilla.slice(5)) === norm(it.calcName ?? ""));
  const key = same ? vanilla : "ITEM_" + snake(it.calcName ?? it.name);
  if (!same) itemsRenamed.push(`${it.num} ${vanilla} → ${key}`);
  if (items[key]) { warn(`two items with the key ${key} (${it.num})`); continue; }
  itemKeyByPk[it.id] = key;
  // Vanilla's data only where the slot still holds vanilla's item.
  const j = same ? itemJson.get(norm(vanilla.slice(5))) ?? itemJson.get("name:" + norm(it.name)) : null;
  if (same && !j && itemJson.size) warn(`item ${key}: no res/items/data json`);
  items[key] = {
    id: it.num,
    name: it.name,
    ...(j?.holdEffect && j.holdEffect !== "HOLD_EFFECT_NONE" ? { holdEffect: j.holdEffect } : {}),
    ...(j?.effectParam ? { holdEffectParam: j.effectParam } : {}),
    ...(j?.battleUseCategory && j.battleUseCategory !== "BATTLE_USE_CATEGORY_NONE" ? { battleUsage: j.battleUseCategory } : {}),
    pocket: POCKETS[j?.fieldPocket] ?? j?.fieldPocket ?? "",
    ...(j?.naturalGiftType ? { naturalGift: { type: titleConst(j.naturalGiftType, "TYPE_"), power: j.naturalGiftPower } } : {}),
    ...(j ? { flingPower: j.flingPower ?? 0, ...(j.flingEffect && j.flingEffect !== "FLING_EFFECT_NONE" ? { flingEffect: j.flingEffect } : {}) } : {}),
    ...(j?.pluckEffect && j.pluckEffect !== "PLUCK_EFFECT_NONE" ? { pluckEffect: j.pluckEffect } : {}),
    desc: String(it.desc ?? "").replace(/<[^>]+>/g, ""),
  };
}
const itemByName = new Map();
for (const it of Object.values(PK.items)) {
  if (!itemKeyByPk[it.id]) continue;
  for (const n of [it.id, it.calcName, it.name]) if (n && !itemByName.has(norm(n))) itemByName.set(norm(n), itemKeyByPk[it.id]);
}

// ---------- Species ----------

// Weights (kg) from PKCalc's calc/src/data/species.ts (Smogon's, exact to 0.1 kg); dex/species.js gives pounds.
const weightKg = new Map();
{
  const p = join(SRC, "pkcalc/calc/src/data/species.ts");
  let cur = null;
  for (const line of existsSync(p) ? readFileSync(p, "utf8").split("\n") : []) {
    const m = line.match(/^ {2}(?:'([^']+)'|"([^"]+)"|([A-Za-z][\w]*)):\s*\{/);
    if (m) cur = (m[1] ?? m[2] ?? m[3]).replace(/\\u([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
    const w = line.match(/weightkg:\s*([\d.]+)/);
    if (cur && w && !weightKg.has(norm(cur))) weightKg.set(norm(cur), Number(w[1]));
  }
  if (!weightKg.size) warn("no weights in pkcalc/calc/src/data/species.ts: converted from dex/species.js's pounds");
}
const EVO_METHODS = {
  "Level": "EVO_LEVEL", "Item": "EVO_USE_ITEM", "Item (Day)": "EVO_LEVEL_WITH_HELD_ITEM_DAY",
  "Item (Night)": "EVO_LEVEL_WITH_HELD_ITEM_NIGHT", "Party Pokemon": "EVO_LEVEL_SPECIES_IN_PARTY",
  "Magnetic Field": "EVO_LEVEL_MAGNETIC_FIELD", "Move learned": "EVO_LEVEL_KNOW_MOVE", "Friendship": "EVO_LEVEL_HAPPINESS",
  "Moss Rock": "EVO_LEVEL_MOSS_ROCK", "Ice Rock": "EVO_LEVEL_ICE_ROCK", "Atk < Def": "EVO_LEVEL_ATK_LT_DEF",
  "Atk > Def": "EVO_LEVEL_ATK_GT_DEF", "Atk = Def": "EVO_LEVEL_ATK_EQ_DEF", "Random": "EVO_LEVEL_PID",
  "Level (Party slot)": "EVO_LEVEL_SHEDINJA", "Beauty": "EVO_LEVEL_BEAUTY", "Item (Female)": "EVO_USE_ITEM_FEMALE",
  "Level (Female)": "EVO_LEVEL_FEMALE", "Level (Male)": "EVO_LEVEL_MALE",
};
/** Methods whose extra is a level (the rest: an item, a species, a move, a beauty value). */
const LEVEL_EVOS = new Set(["EVO_LEVEL", "EVO_LEVEL_MAGNETIC_FIELD", "EVO_LEVEL_MOSS_ROCK", "EVO_LEVEL_ICE_ROCK",
  "EVO_LEVEL_ATK_LT_DEF", "EVO_LEVEL_ATK_GT_DEF", "EVO_LEVEL_ATK_EQ_DEF", "EVO_LEVEL_PID", "EVO_LEVEL_SHEDINJA",
  "EVO_LEVEL_FEMALE", "EVO_LEVEL_MALE"]);
const GROWTH = { "Medium Slow": "EXP_RATE_MEDIUM_SLOW", "Medium Fast": "EXP_RATE_MEDIUM_FAST", "Fast": "EXP_RATE_FAST",
  "Slow": "EXP_RATE_SLOW", "Fluctuating": "EXP_RATE_FLUCTUATING", "Erratic": "EXP_RATE_ERRATIC" };
function genderRatio(s) {
  if (!s || s === "Genderless") return null;
  const f = s.match(/([\d.]+)% Female/);
  if (f) return Number(f[1]);
  if (/100% Male/.test(s)) return 0;
  throw new Error(`Gender ratio ${s}`);
}

const speciesKeyByPk = {};
const pkSpecies = Object.values(PK.species).filter((s) => s.num);
// Keys first (evolutions name species by PKCalc id). Forms (Rotom-Wash) get ids after vanilla's species list
// (SPECIES_EGG and SPECIES_BAD_EGG at 494 and 495), in PKCalc's order.
let nextFormId = ENUM.species.length;
for (const s of pkSpecies) {
  const base = ENUM.species[s.num];
  if (!base) { warn(`species ${s.name}: no vanilla species ${s.num}`); continue; }
  if (!s.baseSpecies) {
    if (norm(base.slice(8)) !== norm(s.name)) warn(`species ${s.num} ${s.name}: vanilla constant ${base}`);
    speciesKeyByPk[s.id] = base;
  } else {
    const form = s.name.slice(s.name.indexOf("-") + 1);
    speciesKeyByPk[s.id] = `${base}_${snake(form)}`;
  }
}
const species = {};
const learnsets = {}, tmhmLearnsets = {}, tutorLearnsets = {};
for (const s of pkSpecies) {
  const key = speciesKeyByPk[s.id];
  if (!key) continue;
  const base = s.baseSpecies ? PK.species[s.baseSpecies] : null;
  const pick = (f) => s[f] ?? base?.[f];
  const types = [...new Set((s.types ?? []).map(typeName))];
  const abil = (s.abilities ?? []).map((a) => abilityKeyByPk[a] ?? (warn(`${key}: ability ${a}`), null));
  while (abil.length < 2) abil.push(null);
  const evos = (s.evos ?? []).map((e) => {
    const method = EVO_METHODS[e.method];
    if (!method) warn(`${key}: evolution method ${e.method}`);
    const lv = LEVEL_EVOS.has(method) && /^\d+$/.test(String(e.extra)) ? Number(e.extra) : 0;
    return [method ?? e.method, lv, speciesKeyByPk[e.species] ?? (warn(`${key}: evolves into ${e.species}`), e.species)];
  });
  const kg = weightKg.get(norm(s.name));
  if (kg === undefined) warn(`${key}: no weight in species.ts (from pounds)`);
  species[key] = {
    id: s.baseSpecies ? nextFormId++ : s.num,
    name: base ? base.name : s.name,
    ...(base ? { baseSpecies: speciesKeyByPk[base.id], form: s.name.slice(s.name.indexOf("-") + 1) } : {}),
    types,
    baseStats: { ...s.baseStats },
    abilities: abil,
    genderRatio: genderRatio(pick("genderRatio")),
    growthRate: GROWTH[pick("growthRate")] ?? pick("growthRate") ?? "",
    dexNum: s.num,
    // Hectograms.
    weight: kg !== undefined ? Math.round(kg * 10) : Math.round((s.weight ?? 0) / 2.20462 * 10),
    canEvolve: evos.length > 0,
    ...(evos.length ? { evolvesTo: [...new Set(evos.map((e) => e[2]))], evos } : {}),
    catchRate: pick("catchRate") ?? 0,
    expYield: pick("expYield") ?? 0,
    ...(s.available === false ? { unavailable: true } : {}),
  };
  const ls = s.learnset ?? [];
  const mv = (id) => moveKeyByPk[id] ?? (warn(`${key}: learnset move ${id}`), null);
  learnsets[key] = ls.filter((e) => e.method === "level").map((e) => [e.level, mv(e.move)]).filter((e) => e[1]);
  tmhmLearnsets[key] = [...new Set(ls.filter((e) => e.method === "tm").map((e) => mv(e.move)).filter(Boolean))];
  tutorLearnsets[key] = [...new Set(ls.filter((e) => e.method === "tutor").map((e) => mv(e.move)).filter(Boolean))];
}
// Base forms list their forms.
for (const [k, s] of Object.entries(species)) if (s.baseSpecies) (species[s.baseSpecies].forms ??= []).push(k);
const speciesByName = new Map();
for (const s of pkSpecies) if (speciesKeyByPk[s.id]) { speciesByName.set(norm(s.name), speciesKeyByPk[s.id]); speciesByName.set(norm(s.id), speciesKeyByPk[s.id]); }

// ---------- The docs' split tabs (locations, ROM ids, the player's starter for rival teams) ----------

const DOC_SPLITS = ["Roark", "Gardenia", "Fantina", "Maylene", "Wake", "Byron", "Candice", "Volkner", "Galactic", "Elite Four"]
  .map((s) => `${s} Split`);
/** RFC 4180 CSV. */
function parseCsv(s) {
  const rows = [];
  let row = [], f = "", q = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {
      if (c === '"') { if (s[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c;
    } else if (c === '"') q = true;
    else if (c === ",") { row.push(f); f = ""; }
    else if (c === "\n") { row.push(f); rows.push(row); row = []; f = ""; }
    else if (c !== "\r") f += c;
  }
  if (f || row.length) { row.push(f); rows.push(row); }
  return rows;
}
// Move names, to tell a fourth move's row from a location heading (the docs write Hidden Power Fire "HP Fire").
const moveNames = new Set([...moveByName.keys(), ...typeNames.map((t) => norm("HP " + t))]);
const docEntries = [];
const docsDir = join(SRC, "docs");
const haveDocs = DOC_SPLITS.every((t) => existsSync(join(docsDir, `${t}.csv`)));
if (!haveDocs) warn("no docs split tabs in data-source/platinumkaizo/docs/: areas are PKCalc's trainers in its order, ids invented");
for (const tab of haveDocs ? DOC_SPLITS : []) {
  const rows = parseCsv(readFileSync(join(docsDir, `${tab}.csv`), "utf8")).map((r) => r.map((c) => c.trim()));
  // The heading column: where "Lv 5 Zigzagoon ♂" cells start.
  let col = -1;
  for (const r of rows) { col = r.findIndex((c) => /^lv\s*\d+\s+\S/i.test(c)); if (col >= 0) break; }
  if (col < 0) { warn(`docs ${tab}: no party rows`); continue; }
  const isParty = (r) => r && /^lv\s*\d+/i.test(r[col] ?? "");
  // A trainer: its ROM id in column 1 and a party row next. (The Elite Four and Champion have no name there: the
  // heading above names them.)
  const isTrainer = (i) => /^\d+$/.test(rows[i]?.[1] ?? "") && isParty(rows[i + 1]);
  let location = null, locationNote = "", locationRaw = "";
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (isTrainer(i)) {
      const species = [];
      for (let c = col; c < rows[i + 1].length; c++) {
        const m = rows[i + 1][c].match(/^lv\s*([\d/]+)\s+(.+?)(?:\s+(?:♂|♀|♀\/♂))?$/i); // "Lv 16/15 Chimchar ♂"
        if (m) species.push(m[2]);
      }
      docEntries.push({ split: tab, location, locationNote, rom: Number(r[1]), raw: r[col] || locationRaw, species, used: false });
      continue;
    }
    const cells = r.map((c, j) => [j, c]).filter(([, c]) => c);
    if (cells.length !== 1 || cells[0][0] !== col) continue;
    const text = cells[0][1];
    if (moveNames.has(norm(text)) || /^(PLATINUM KAIZO|AI Flag Key)/i.test(text)) continue;
    // A heading: the next non-empty row is a trainer.
    let j = i + 1;
    while (j < rows.length && !rows[j].some(Boolean)) j++;
    if (!isTrainer(j)) continue;
    const pieces = [...text.matchAll(/\(([^)]*)\)/g)].map((m) => m[1].trim());
    locationRaw = text.replace(/\([^)]*\)/g, "").replaceAll("*", "").trim();
    location = locationRaw;
    locationNote = pieces.join(", ");
  }
}

/** A docs location → an area name: rooms, floors and sides of one place together, the League in one area. */
function areaName(loc) {
  let s = loc.replace(/\s+-\s+.*$/, "").replace(/\s*-?\s*Room\s*#?\d+$/i, "").trim();
  if (/^(Elite Four|Champion)\b/i.test(s)) return "Pokémon League";
  if (s === s.toUpperCase()) s = titleWord(s);
  s = s.replace(/\b(Outside|Room)\s*\d+$/i, "").replace(/\bPokemon\b/g, "Pokémon").replace(/^Mount\b/, "Mt.").trim();
  return s;
}

// ---------- Trainers ----------

const CLASSES = [
  "Pokémon Trainer", "Youngster", "Lass", "Bug Catcher", "Clown", "Camper", "Picnicker", "Worker", "Scientist",
  "Ruin Maniac", "Leader", "Galactic Squad", "Galactic Boss", "Galactic", "Commander", "Twins", "Aroma Lady", "Hiker",
  "Battle Girl", "Fisherman", "Artist", "Cyclist", "Roughneck", "Pokéfan", "Black Belt", "Dragon Tamer", "Ninja Boy",
  "Policeman", "Psychic", "Idol", "Pokémon Breeder", "Jogger", "Poké Kid", "Cowgirl", "Young Couple", "Rancher",
  "Belle & Pa", "Waitress", "Gambler", "Beauty", "Double Team", "Bird Keeper", "Collector", "Interviewers", "Sailor",
  "Guitarist", "Tuber", "Swimmer", "Parasol Lady", "Pokémon Ranger", "Lady", "Rich Boy", "Socialite", "Gentleman",
  "Waiter", "Maid", "Skier", "Ace Trainer", "Veteran", "Sis and Bro", "Castle Valet", "Cameraman", "Elite Four",
  "Champion", "School Kid", "Reporter",
].sort((a, b) => b.length - a.length);
const STARTERS = { TURTWIG: ["turtwig", "grotle", "torterra"], CHIMCHAR: ["chimchar", "monferno", "infernape"], PIPLUP: ["piplup", "prinplup", "empoleon"] };
const starterOf = (name) => Object.keys(STARTERS).find((k) => STARTERS[k].includes(norm(name)));

/** PKCalc's trainer name → its parts. "Pokémon Trainer Barry #1 [Chimchar]", "Pokémon Trainer Dawn @ Jubilife City
 *  [Prinplup]", "Galactic Squad Deimos #2", "Leader Fantina?". */
function parseTrainerName(full) {
  const m = full.match(/^(.*?)(?: #(\d+))?(?: @ ([^[]+?))?(?: \[([^\]]+)\])?$/);
  const [, who, num, place, bracket] = m;
  const cls = CLASSES.find((c) => who.startsWith(c + " "));
  return { cls: cls ?? "", person: cls ? who.slice(cls.length + 1) : who, num, place, bracket };
}

const DOUBLE_PAIRS = PK.flags.battleType.double;
const TAGS = PK.flags.battleType.tag;
const TRUE_DOUBLE = new Set(Object.keys(PK.flags.battleType.trueDouble));
const WEATHER = {};
for (const [w, names] of Object.entries(PK.flags.weather ?? {})) for (const n of names ?? []) if (w && w !== "clear") (WEATHER[n] ??= []).push(w);
/** A tag partner's template ("Pokémon Trainer {RIVAL2_NAME} @ Jubilife City [{RIVAL2_STARTER_2}]") → its trainers. */
const partnerKeys = (template, all) => {
  const re = new RegExp("^" + template.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
    .replace(/\\\{RIVAL2_NAME\\\}/g, "(?:Dawn|Lucas)").replace(/\\\{RIVAL2?_STARTER_\d\\\}/g, "[^\\]]+") + "$");
  return all.filter((k) => re.test(k));
};

const pkTrainerNames = Object.keys(PK.partyOrder).filter((k) => PK.partyOrder[k].length);
const partnerNames = new Set(TAGS.flatMap((t) => partnerKeys(t.partner, pkTrainerNames)));
const AI_FLAG_NAMES = { Basic: "AI_FLAG_BASIC", EvaluateAttack: "AI_FLAG_EVAL_ATTACK", Expert: "AI_FLAG_EXPERT",
  Setup: "AI_FLAG_SETUP_FIRST_TURN", Risky: "AI_FLAG_RISKY", DamagePriority: "AI_FLAG_PRIORITIZE_EXTREMES",
  BatonPass: "AI_FLAG_BATON_PASS", TagStrategy: "AI_FLAG_TAG_STRATEGY", CheckHP: "AI_FLAG_CHECK_HP",
  Weather: "AI_FLAG_WEATHER", Harassment: "AI_FLAG_HARRASSMENT" };
/** Bit of each flag: ai_flags.txt lists AI_FLAG_NONE first, then the flags from bit 0. */
const aiFlagBit = (name) => {
  const i = ENUM.aiFlags.indexOf(name);
  if (i < 1) throw new Error(`No ${name} in ai_flags.txt`);
  return 1 << (i - 1);
};
const STAT = { hp: "hp", at: "atk", df: "def", sa: "spa", sd: "spd", sp: "spe" };

// Match each PKCalc trainer (in party order, which is the docs' order) to a docs entry: the same personal name and
// mostly the same species (compared without forms: the docs write Gastrodon-East), the best one near the last match.
// A team per starter must have that starter (the docs and PKCalc disagree on some rivals' other Pokémon). The docs'
// "Dawn/Lucas" entries serve both.
let lastMatch = 0;
const baseName = (n) => norm(String(n).split("-")[0]);
function matchDoc(parts, speciesNames) {
  if (!docEntries.length) return null;
  const person = norm(parts.person.split(" ").pop());
  const mine = new Set(speciesNames.map(baseName));
  const mustHave = starterOf(parts.bracket ?? "") ? baseName(parts.bracket) : null;
  const jaccard = (e) => {
    const b = new Set(e.species.map(baseName));
    return [...mine].filter((x) => b.has(x)).length / new Set([...mine, ...b]).size;
  };
  const nameOk = (e) => e.raw.replace(/\([^)]*\)/g, "").split(/[\s/,]+/).some((w) => norm(w) === person || norm(w).endsWith("f" + person) || (person.length > 3 && norm(w).endsWith(person)));
  const shared = (e) => /Dawn\/Lucas/.test(e.raw);
  const pickFrom = (from, to, min) => {
    let best = null, bestScore = min;
    for (let i = Math.max(0, from); i < Math.min(to, docEntries.length); i++) {
      const e = docEntries[i];
      if ((e.used && !shared(e)) || !nameOk(e)) continue;
      if (mustHave && !e.species.map(baseName).includes(mustHave)) continue;
      const s = jaccard(e);
      if (s > bestScore) { best = i; bestScore = s; }
    }
    return best;
  };
  let i = pickFrom(lastMatch - 20, lastMatch + 60, mustHave ? 0.3 : 0.49);
  if (i === null) i = pickFrom(0, docEntries.length, 0.79);
  if (i === null) return null;
  docEntries[i].used = true;
  lastMatch = i;
  return docEntries[i];
}

const trainers = {};
const keyByPk = {};
const info = []; // per trainer, in party order: { key, pkName, doc, partner }
const aiFlagCounts = {};
const usedRom = new Set();
const unknownStarters = [];
for (const [order, pkName] of pkTrainerNames.entries()) {
  const parts = parseTrainerName(pkName);
  const party = PK.partyOrder[pkName].map((spName) => {
    const set = PK.sets[spName]?.[pkName];
    const sp = speciesByName.get(norm(spName));
    if (!set || !sp) { warn(`${pkName}: no set for ${spName}`); return null; }
    let ability = set.ability && set.ability.trim() !== "-" ? abilityByName.get(norm(set.ability)) : species[sp].abilities[0];
    if (!ability) { warn(`${pkName} ${spName}: ability ${set.ability}`); ability = species[sp].abilities[0]; }
    const abilityNum = Math.max(0, species[sp].abilities.indexOf(ability));
    if (!species[sp].abilities.includes(ability)) warn(`${pkName} ${spName}: ${ability} isn't one of its abilities`);
    const item = set.item ? itemByName.get(norm(set.item)) ?? (warn(`${pkName} ${spName}: item ${set.item}`), null) : null;
    const mvs = (set.moves ?? []).filter((m) => m && m !== "-" && m !== "(No Move)")
      .map((m) => moveByName.get(norm(m)) ?? (warn(`${pkName} ${spName}: move ${m}`), null)).filter(Boolean);
    const ivs = Object.fromEntries(Object.entries(STAT).map(([a, b]) => [b, set.ivs?.[a] ?? 31]));
    const evs = Object.fromEntries(Object.entries(STAT).map(([a, b]) => [b, set.evs?.[a] ?? 0]));
    if (!natureNames.includes(set.nature)) warn(`${pkName} ${spName}: nature ${set.nature}`);
    return {
      species: sp,
      levelOffset: 0,
      level: set.level,
      item,
      abilityNum,
      ability,
      nature: set.nature ?? null,
      ivs,
      evs,
      spread: `${ivs.hp} IVs`,
      moves: mvs,
      ...(set.gender && set.gender !== "N" ? { gender: set.gender } : {}),
    };
  }).filter(Boolean);

  const doc = matchDoc(parts, PK.partyOrder[pkName]);
  // The player's starter, for teams that depend on it: what the docs say, else from the rival's own starter below.
  let playerStarter = doc?.raw.match(/player (?:picked|chose|selected) (\w+)/i)?.[1]?.toUpperCase();
  if (playerStarter && !STARTERS[playerStarter]) playerStarter = undefined;
  const variant = !!starterOf(parts.bracket ?? "");
  if (variant && !playerStarter) unknownStarters.push(pkName);

  const flagsSrc = PK.aiFlags[pkName] ?? {};
  const aiFlags = Object.entries(AI_FLAG_NAMES).filter(([n]) => flagsSrc[n]).map(([, c]) => c);
  for (const n of Object.keys(flagsSrc)) if (!(n in AI_FLAG_NAMES)) warn(`${pkName}: AI flag ${n}`);
  if (!PK.aiFlags[pkName]) warn(`${pkName}: no AI flags`);
  const aiFlagsValue = aiFlags.reduce((v, f) => v | aiFlagBit(f), 0) >>> 0;
  for (const f of aiFlags) aiFlagCounts[f] = (aiFlagCounts[f] ?? 0) + 1;
  if (!aiFlags.length) aiFlagCounts["(none)"] = (aiFlagCounts["(none)"] ?? 0) + 1;

  const notes = [doc?.locationNote, doc?.raw.match(/\(([^)]*)\)/g)?.map((p) => p.slice(1, -1)).join(", ")].filter(Boolean).join("; ");
  const fieldText = `${doc?.locationNote ?? ""} ${doc?.raw ?? ""}`;
  const t = {
    id: 0,
    name: parts.person,
    class: parts.cls,
    difficulty: "all",
    double: false,
    aiFlags,
    aiFlagsValue,
    items: [],
    party,
    pkcalcName: pkName,
    ...(doc?.location ? { location: doc.location } : {}),
    ...(notes ? { notes } : {}),
    ...(doc ? { romId: doc.rom, docsName: doc.raw, split: doc.split } : {}),
    ...(WEATHER[pkName]?.some((w) => w !== "fog") ? { weather: WEATHER[pkName].find((w) => w !== "fog") } : {}),
    ...(WEATHER[pkName]?.includes("fog") ? { fog: true } : {}),
    ...(/TRICK ROOM/i.test(fieldText) ? { trickRoom: true } : {}),
    ...(/GRAVITY/i.test(fieldText) ? { gravity: true } : {}),
    ...(variant ? { rivalStarter: parts.bracket } : {}),
    ...(playerStarter ? { playerStarter } : {}),
    order,
  };
  info.push({ pkName, parts, doc, t, partner: partnerNames.has(pkName) });
}

// The player's starter for rival teams the docs don't have (Barry's first team): the rival starter → player starter
// pairs the docs give for that trainer's other teams.
const starterPairs = {};
for (const { t, parts } of info) if (t.rivalStarter && t.playerStarter) {
  const k = `${norm(parts.person)}:${starterOf(t.rivalStarter) ?? t.rivalStarter}`;
  if (starterPairs[k] && starterPairs[k] !== t.playerStarter) warn(`rival ${k}: player starter ${starterPairs[k]} and ${t.playerStarter}`);
  starterPairs[k] = t.playerStarter;
}
for (const { t, parts } of info) if (t.rivalStarter && !t.playerStarter) {
  const ps = starterPairs[`${norm(parts.person)}:${starterOf(t.rivalStarter) ?? t.rivalStarter}`];
  if (ps) t.playerStarter = ps; else warn(`${t.pkcalcName}: the player's starter is unknown`);
}

// Keys: TRAINER_<CLASS>_<NAME>[_<n>] from PKCalc's name; named characters ("Pokémon Trainer") without the class;
// "@ Place" as _PLACE; teams per starter end in the PLAYER's starter (as Emerald Kaizo's rival ids do).
for (const x of info) {
  const { parts, t } = x;
  let base = parts.cls === "Pokémon Trainer" ? snake(parts.person) : snake(`${parts.cls} ${parts.person}`);
  if (parts.person.endsWith("?")) base += "_MYSTERY"; // "Leader Fantina?": the second Fantina in Hearthome Gym
  let key = "TRAINER_" + base + (parts.num ? `_${parts.num}` : "") + (parts.place ? `_${snake(parts.place)}` : "");
  if (parts.bracket) key += `_${t.playerStarter ?? snake(parts.bracket)}`; // Swimmer Wang [A]…[D]: four Wangs
  if (trainers[key]) { warn(`two trainers with the key ${key}`); key += `_${t.order}`; }
  // Ids: the ROM's (from the docs) when known and not taken, else 2000 + PKCalc's order.
  t.id = x.doc && !usedRom.has(x.doc.rom) ? x.doc.rom : 2000 + t.order;
  if (x.doc) usedRom.add(x.doc.rom);
  x.key = key;
  keyByPk[x.pkName] = key;
  trainers[key] = t;
}

// Battle types: one trainer's double battle (trueDouble), two trainers at once (double), and tag battles (two
// trainers, with a partner on your side; allies: each version of the partner).
/** A name in flags.js → our key; a name PKCalc spells differently there ("Pokémon Trainer Caitlin" for "Lady Caitlin")
 *  by its person and number, when that finds one trainer. */
function resolveName(n) {
  if (keyByPk[n]) return keyByPk[n];
  const p = parseTrainerName(n);
  const hits = info.filter((x) => x.parts.person === p.person && x.parts.num === p.num && x.parts.place === p.place);
  if (hits.length === 1) { warn(`flags.js names ${hits[0].pkName} "${n}"`); return hits[0].key; }
  return undefined;
}
let pairs = 0, tags = 0;
for (const name of TRUE_DOUBLE) {
  const k = resolveName(name);
  if (k) { trainers[k].double = true; trainers[k].battleType = "double"; }
  else warn(`flags.js trueDouble: no trainer ${name}`);
}
for (const p of DOUBLE_PAIRS) {
  const [a, b] = [resolveName(p.enemy1), resolveName(p.enemy2)];
  if (!a || !b) { warn(`flags.js double: ${p.enemy1} / ${p.enemy2} not found`); continue; }
  pairs++;
  for (const [k, o] of [[a, b], [b, a]]) Object.assign(trainers[k], { double: true, battleType: "twoTrainers", withTrainer: o });
}
for (const p of TAGS) {
  const [a, b] = [resolveName(p.enemy1), resolveName(p.enemy2)];
  const allies = partnerKeys(p.partner, pkTrainerNames).map((n) => keyByPk[n]);
  if (!a || !b || !allies.length) { warn(`flags.js tag: ${p.enemy1} / ${p.enemy2} / ${p.partner} not found`); continue; }
  tags++;
  for (const [k, o] of [[a, b], [b, a]]) Object.assign(trainers[k], { double: true, battleType: "tag", withTrainer: o, allies });
}
for (const x of info) if (x.partner) x.t.partner = true;

// ---------- Areas ----------
// From the docs: each trainer's location heading, in the docs' order (PKCalc's party order follows it). A trainer the
// docs don't have goes where the trainer before it is. Tag partners fight on your side: no spot. A trainer's versions
// per starter share one spot.
const areaList = [];
const areaByName = new Map();
let lastArea = null;
let unplacedByDocs = 0;
for (const x of info) {
  if (x.partner) continue;
  let name = x.doc?.location ? areaName(x.doc.location) : null;
  if (!name) { unplacedByDocs++; name = lastArea ?? (x.t.location ? areaName(x.t.location) : "Route 201"); }
  if (!haveDocs) name = "All trainers";
  lastArea = name;
  if (!areaByName.has(name)) { areaByName.set(name, { name, spots: [] }); areaList.push(areaByName.get(name)); }
  const area = areaByName.get(name);
  const group = starterOf(x.parts.bracket ?? "") ? `${x.parts.cls}|${x.parts.person}|${x.parts.num}|${x.parts.place}` : null;
  const prev = area.spots.at(-1);
  if (group && prev && prev.group === group) prev.ids.push(x.key);
  else area.spots.push({ group, ids: [x.key] });
}
const areas = areaList.map((a) => ({ name: a.name, spots: a.spots.map((s) => s.ids) }));

// ---------- Write ----------

const commit = (d) => readFileSync(join(SRC, d, "COMMIT"), "utf8").trim();
mkdirSync(OUT, { recursive: true });
const write = (name, data) => writeFileSync(join(OUT, name), JSON.stringify(data, null, 1) + "\n");
write("meta.json", {
  game: "platinumkaizo",
  variant: "platinumkaizo",
  source: "https://github.com/MarcinInDisguise/PKCalc",
  commit: commit("pkcalc"),
  sources: {
    pkcalc: { url: "https://github.com/MarcinInDisguise/PKCalc", commit: commit("pkcalc"), licence: "MIT" },
    planner: { url: "https://github.com/Deriohig/kaizo-battle-planner", commit: commit("planner"), licence: "MIT" },
    pokeplatinum: { url: "https://github.com/pret/pokeplatinum", commit: commit("pokeplatinum") },
    docs: haveDocs ? "https://docs.google.com/spreadsheets/d/1y95UYKY9HNgZjUlbeZbQ3BWf5IqcFqAkmstC-OSa6vc" : null,
  },
  credits: [
    "Platinum Kaizo by SinisterHoodedFigure",
    "PKCalc by MarcinInDisguise (MIT), based on Smogon's damage calculator: trainer sets, species, moves, items",
    "kaizo-battle-planner by Deriohig (MIT): the hack's move effect changes (docs/ai-changes.md)",
    "pret's pokeplatinum decompilation: vanilla move effects, constants, item data",
  ],
  // In id order. natureStats: [Atk, Def, Spe, SpA, SpD] each +1 / -1 / 0.
  natures: natureNames,
  natureStats,
  // Type names in id order (TYPE_NORMAL = 0 ... TYPE_MYSTERY = 9 ... TYPE_DARK = 16).
  types: typeNames,
  // Normal and Fighting on Ghost: hit once Foresight / Odor Sleuth is up.
  foresightPairs: [["Normal", "Ghost"], ["Fighting", "Ghost"]],
  aiFlagBits: Object.fromEntries(Object.values(AI_FLAG_NAMES).map((n) => [n, aiFlagBit(n)])),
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
const docMatched = info.filter((x) => x.doc).length;
console.log(
  `Platinum Kaizo → ${OUT}\n` +
    `species ${count(species)}, moves ${count(moves)} (${moveStats.effectsChanged} with the hack's effect id, ` +
    `${moveStats.renamed.length} renamed slots), abilities ${count(abilities)}, items ${count(items)} (${itemsRenamed.length} renamed slots)\n` +
    `trainers ${count(trainers)} (${Object.values(trainers).reduce((n, t) => n + t.party.length, 0)} mons; ` +
    `${[...TRUE_DOUBLE].length} double battles, ${pairs} two-trainer pairs, ${tags} tag battles; ${partnerNames.size} tag partners)\n` +
    `docs: ${docEntries.length} trainers read, ${docMatched} PKCalc trainers matched; ` +
    `areas ${areas.length} (${areas.reduce((n, a) => n + a.spots.length, 0)} spots, ${unplacedByDocs} trainers placed after the one before)`,
);
console.log("AI flags:", JSON.stringify(aiFlagCounts));
console.log(`PKCalc against the ROM (ai-changes.md + waza_tbl.narc): ${moveStats.romMismatch.length} move fields taken from the ROM over PKCalc; ` +
  `${moveStats.targetChanged.length} ranges and ${moveStats.contactChanged.length} contact flags changed from vanilla per PKCalc`);
if (verbose) {
  for (const l of moveStats.renamed) console.log("renamed move:", l);
  for (const l of itemsRenamed) console.log("renamed item:", l);
  for (const l of moveStats.romMismatch) console.log("from the ROM:", l);
  for (const l of moveStats.targetChanged) console.log("range:", l);
  for (const l of moveStats.contactChanged) console.log("contact:", l);
  for (const x of info.filter((x) => !x.doc)) console.log("not in docs:", x.pkName);
  for (const e of docEntries.filter((e) => !e.used)) console.log("docs entry unmatched:", e.split, e.rom, e.raw);
}
for (const w of warnings.slice(0, 40)) console.warn("warn:", w);
if (warnings.length > 40) console.warn(`…and ${warnings.length - 40} more warnings`);
