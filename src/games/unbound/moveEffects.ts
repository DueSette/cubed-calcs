// A damaging move's side effects in Pokémon Unbound, for the small icons next to its damage: status, confusion,
// flinch and stat changes. Same output as the Inclement version (src/moveEffects.ts).
//
// Rules from Complete Fire Red Upgrade (built as Unbound): which MOVE_EFFECT_* each EFFECT_* script sets, including
// the scripts' per-move branches (assembly/battle_scripts/general_attack_battle_scripts.s), and how
// atk15_seteffectwithchance / SetMoveEffect (src/set_effect.c) roll and block them. Our own code, not the source's.
// Effects specific to one odd move (Secret Power, Fling, Throat Chop, trapping, curing the target) are left out.
// Radical Red (cfruGame "radicalred"): its own Sheer Force table (see inTable) and frostbite in place of freeze (built
// with FROSTBITE); the rest is CFRU's.

import { cfruGame, moves } from "../cfru/data.ts";
import type { Battler } from "../../engine/battle.ts";
import type { FxKind, MoveFx } from "../../moveEffects.ts";
import { inTable, NONE } from "./engine/common.ts";
import { ABILITY_TABLES } from "./engine/tables.ts";

type Base = {
  kind: FxKind;
  label: string;
  what: string;
  /** Lands on the user rather than the target. */
  self?: boolean;
  /** Happens whenever the move connects (MOVE_EFFECT_CERTAIN, or a stat change the script makes itself). */
  certain?: boolean;
  /** Goes through seteffectwithchance, so Sheer Force (on a move it boosts) cancels it, the user's included. */
  sf: boolean;
  /** Shield Dust on the Pokémon it lands on stops it (sShieldDustIgnoredEffects). */
  sd: boolean;
};

// ---------- MOVE_EFFECT_* as the scripts set them ----------

type Status = "brn" | "par" | "frz" | "psn" | "tox" | "slp" | "cnf" | "flinch";
const STATUS: Record<Status, { label: string; what: string }> = {
  brn: { label: "BRN", what: "burn the target" },
  par: { label: "PAR", what: "paralyse the target" },
  frz: { label: "FRZ", what: "freeze the target" },
  psn: { label: "PSN", what: "poison the target" },
  tox: { label: "TOX", what: "badly poison the target" },
  slp: { label: "SLP", what: "put the target to sleep" },
  cnf: { label: "CNF", what: "confuse the target" },
  flinch: { label: "flinch", what: "make the target flinch (only if it hasn't moved yet this turn)" },
};

/** A status, confusion or flinch from setmoveeffect: Shield Dust stops all of them. */
const status = (s: Status, opts: { what?: string; certain?: boolean } = {}): Base =>
  ({ kind: s, label: STATUS[s].label, what: opts.what ?? STATUS[s].what, certain: opts.certain, sf: true, sd: true });

type Stat = "Atk" | "Def" | "SpA" | "SpD" | "Spe" | "Acc" | "Eva";
const STAT_NAME: Record<Stat, string> = {
  Atk: "Attack", Def: "Defense", SpA: "Sp. Atk", SpD: "Sp. Def", Spe: "Speed", Acc: "accuracy", Eva: "evasiveness",
};
const list = (xs: string[]) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

/** Stat changes of `n` stages (negative = drop) to the listed stats. */
function statText(stats: Stat[], n: number, self: boolean): { label: string; what: string } {
  const arrow = (n > 0 ? "▲" : "▼").repeat(Math.abs(n));
  return {
    label: stats.map((s) => s + arrow).join(" "),
    what: `${n > 0 ? "raise" : "lower"} the ${self ? "user" : "target"}'s ${list(stats.map((s) => STAT_NAME[s]))} by ${Math.abs(n)}`,
  };
}

/**
 * A stat change from setmoveeffect. Shield Dust only knows the one-stage drops (MOVE_EFFECT_*_MINUS_1), and checks
 * whoever the effect lands on, so it also stops a Shield Dust user's own one-stage drop.
 */
function statFx(stats: Stat[], n: number, self = false, certain = false): Base {
  const sd = n === -1 && stats.length === 1;
  return { kind: "stat", ...statText(stats, n, self), self, certain, sf: true, sd };
}

/** A stat change the script makes itself with statbuffchange: always on the user, untouched by Sheer Force and Shield Dust. */
function scriptStat(stats: Stat[], n: number, when = ""): Base {
  const t = statText(stats, n, true);
  return { kind: "stat", label: t.label, what: t.what + when, self: true, certain: true, sf: false, sd: false };
}

// ---------- By move effect (EFFECT_*), with the scripts' per-move branches ----------

const BY_EFFECT: Record<string, Base[]> = {
  EFFECT_POISON_HIT: [status("psn")],
  EFFECT_BURN_HIT: [status("brn")],
  EFFECT_FREEZE_HIT: [status("frz")],
  EFFECT_PARALYZE_HIT: [status("par")],
  EFFECT_BAD_POISON_HIT: [status("tox")],
  EFFECT_CONFUSE_HIT: [status("cnf")],
  EFFECT_RELIC_SONG: [status("slp")],
  EFFECT_FLINCH_HIT: [status("flinch")],
  EFFECT_TWISTER: [status("flinch")],
  EFFECT_SNORE: [status("flinch")],
  // The second turn of a two-turn move: Razor Wind flinches; Sky Attack's flinch is gone (see baseEffects).
  EFFECT_RAZOR_WIND: [status("flinch")],
  EFFECT_THUNDER: [status("par")],
  EFFECT_TRI_ATTACK: [{ kind: "tri", label: "BRN/PAR/FRZ", what: "burn, paralyse or freeze the target (one of the three at random)", sf: true, sd: true }],
  EFFECT_ATTACK_DOWN_HIT: [statFx(["Atk"], -1)],
  EFFECT_DEFENSE_DOWN_HIT: [statFx(["Def"], -1)],
  EFFECT_SPEED_DOWN_HIT: [statFx(["Spe"], -1)],
  EFFECT_SPECIAL_ATTACK_DOWN_HIT: [statFx(["SpA"], -1)],
  EFFECT_SPECIAL_DEFENSE_DOWN_HIT: [statFx(["SpD"], -1)],
  EFFECT_ACCURACY_DOWN_HIT: [statFx(["Acc"], -1)],
  EFFECT_EVASION_DOWN_HIT: [statFx(["Eva"], -1)],
  EFFECT_SPECIAL_DEFENSE_DOWN_2_HIT: [statFx(["SpD"], -2)],
  EFFECT_ATTACK_UP_HIT: [statFx(["Atk"], 1, true)],
  EFFECT_DEFENSE_UP_HIT: [statFx(["Def"], 1, true)],
  EFFECT_DEFENSE_UP_2_HIT: [statFx(["Def"], 2, true)],
  EFFECT_SPECIAL_ATTACK_UP_HIT: [statFx(["SpA"], 1, true)],
  EFFECT_SPEED_UP_1_HIT: [statFx(["Spe"], 1, true)],
  EFFECT_ALL_STATS_UP_HIT: [{ kind: "stat", label: "all▲", what: "raise all the user's stats by 1", self: true, sf: true, sd: false }],
  // Fake Out (First Impression has no flinch; see baseEffects).
  EFFECT_FAKE_OUT: [status("flinch", { certain: true, what: "make the target flinch (it only works on the user's first turn out)" })],
  EFFECT_OVERHEAT: [statFx(["SpA"], -2, true, true)],
  // Superpower itself; the other moves sharing the effect branch off in baseEffects.
  EFFECT_SUPERPOWER: [statFx(["Atk", "Def"], -1, true, true)],
  // Gen 8 Rapid Spin: the Speed boost is applied directly as a primary effect, so neither Sheer Force nor Shield Dust
  // matters (seteffectwithchance lets MOVE_EFFECT_RAPIDSPIN through Sheer Force).
  EFFECT_RAPID_SPIN: [{ ...scriptStat(["Spe"], 1), what: "raise the user's Speed by 1 (and clear hazards, binding and Leech Seed from its side)" }],
  // Charging turn: Skull Bash raises Defense (Meteor Beam branches off in baseEffects).
  EFFECT_SKULL_BASH: [scriptStat(["Def"], 1, " on its charging turn")],
};

const withWhat = (b: Base, what: string): Base => ({ ...b, what });

function baseEffects(move: string, attacker: Battler): Base[] {
  const m = moves[move];
  switch (m.effect) {
    case "EFFECT_BURN_HIT":
      if (move === "MOVE_BURNINGJEALOUSY") return [status("brn", { what: "burn the target (only if it raised a stat this turn)" })];
      break;
    case "EFFECT_FLINCH_HIT": // Thunder / Fire / Ice Fang: flinch, then the status, rolled separately
      if (move === "MOVE_THUNDERFANG") return [status("flinch"), status("par")];
      if (move === "MOVE_FIREFANG") return [status("flinch"), status("brn")];
      if (move === "MOVE_ICEFANG") return [status("flinch"), status("frz")];
      break;
    case "EFFECT_TRI_ATTACK":
      // Dire Claw picks sleep, poison or (in place of burn) paralysis.
      if (move === "MOVE_DIRECLAW") return [{ kind: "tri", label: "SLP/PSN/PAR", what: "put the target to sleep, poison or paralyse it (one of the three at random)", sf: true, sd: true }];
      break;
    case "EFFECT_THUNDER":
      if (move === "MOVE_HURRICANE") return [status("cnf")];
      break;
    case "EFFECT_SKY_ATTACK":
      if (move === "MOVE_FREEZESHOCK") return [status("par")];
      if (move === "MOVE_ICEBURN") return [status("brn")];
      // Quirk: Sky Attack's second turn clears the move-effect byte (clearstatus) and never sets a flinch again,
      // so its listed 30% flinch never happens.
      return [];
    case "EFFECT_SEMI_INVULNERABLE":
      // Only Bounce has an effect on the hit (paralysis); Fly, Dig, Dive, Phantom / Shadow Force have none.
      return move === "MOVE_BOUNCE" ? [status("par")] : [];
    case "EFFECT_SPRINGTIDE_STORM":
      // Therian Enamorus runs the Sp. Def-lowering script; any other user (Incarnate) the all-stats-up one.
      return attacker.species === "SPECIES_ENAMORUS_THERIAN" ? BY_EFFECT.EFFECT_SPECIAL_DEFENSE_DOWN_HIT : BY_EFFECT.EFFECT_ALL_STATS_UP_HIT;
    case "EFFECT_SPEED_UP_1_HIT":
      if (move === "MOVE_AURAWHEEL") return [withWhat(statFx(["Spe"], 1, true), "raise the user's Speed by 1 (Morpeko only: the move fails for anyone else)")];
      break;
    case "EFFECT_ATTACK_UP_HIT":
      // Fell Stinger: +3 Attack, made by the script itself, only when it knocks the target out.
      if (move === "MOVE_FELLSTINGER") return [scriptStat(["Atk"], 3, " if it knocks the target out")];
      break;
    case "EFFECT_HIGHER_OFFENSES_DEFENSES_UP_HIT": {
      // Mystical Power: Defense and Sp. Def when their raw stats add up to more than Attack + Sp. Atk.
      const s = attacker.stats;
      const defenses = !!s && s.def + s.spd > s.atk + s.spa;
      const t = statText(defenses ? ["Def", "SpD"] : ["Atk", "SpA"], 1, true);
      return [{ kind: "stat", label: t.label, what: `${t.what} (Defense and Sp. Def instead when they add up higher than Attack and Sp. Atk)`, self: true, sf: true, sd: false }];
    }
    case "EFFECT_FAKE_OUT":
      if (move === "MOVE_FIRSTIMPRESSION") return [];
      break;
    case "EFFECT_SUPERPOWER":
      switch (move) {
        case "MOVE_CLOSECOMBAT": case "MOVE_DRAGONASCENT": case "MOVE_HEADLONGRUSH":
          return [scriptStat(["Def", "SpD"], -1)];
        case "MOVE_VCREATE":
          return [scriptStat(["Def", "SpD", "Spe"], -1)];
        case "MOVE_HAMMERARM": case "MOVE_ICEHAMMER":
          return [statFx(["Spe"], -1, true, true)];
        case "MOVE_CLANGINGSCALES": case "MOVE_HYPERSPACEFURY":
          return [statFx(["Def"], -1, true, true)];
      }
      break;
    case "EFFECT_SKULL_BASH":
      if (move === "MOVE_METEORBEAM") return [scriptStat(["SpA"], 1, " on its charging turn")];
      break;
    case "EFFECT_MULTI_HIT":
      // Scale Shot: after its last hit, +1 Speed and -1 Defense for the user, unless Sheer Force applies.
      if (move === "MOVE_SCALESHOT") {
        return [{ kind: "stat", label: "Spe▲ Def▼", what: "raise the user's Speed by 1 and lower its Defense by 1, after the last hit", self: true, certain: true, sf: true, sd: false }];
      }
      return [];
  }
  return BY_EFFECT[m.effect] ?? [];
}

// ---------- Abilities as the effect code reads them ----------

/** ABILITY(bank) for the two battlers: Gastro Acid and Neutralizing Gas blank it; the attacker's Mold Breaker (or a
 * move that acts like it) blanks the defender's breakable ability for the move. */
function abilitiesOf(move: string, attacker: Battler, defender: Battler | null): { atk: string; def: string } {
  const ng = [attacker, defender].some((b) => !!b && !b.gastroAcid && b.ability === "ABILITY_NEUTRALIZINGGAS");
  const read = (b: Battler) =>
    b.gastroAcid || (ng && !ABILITY_TABLES.gNeutralizingGasBannedAbilities.has(b.ability)) ? NONE : b.ability;
  const atk = read(attacker);
  let def = defender ? read(defender) : NONE;
  const moldBreaking = atk === "ABILITY_MOLDBREAKER" || inTable(move, "gMoldBreakerMoves");
  if (moldBreaking && ABILITY_TABLES.gMoldBreakerIgnoredAbilities.has(def)) def = NONE;
  return { atk, def };
}

/**
 * The side effects shown for `move` from `attacker` against `defender`.
 *
 * Chance: the move's secondaryEffectChance, doubled by Serene Grace, then one point more — the game rolls
 * Random() % 100 against it with <=, so a listed 10% succeeds on 11 of 100 numbers. 100 or more is certain.
 * Sheer Force (on a move in gSheerForceBoostedMoves) cancels everything that goes through seteffectwithchance,
 * the user's own stat changes included. Shield Dust stops status, confusion, flinch, Tri Attack and one-stage
 * stat drops on whoever has it.
 */
export function moveEffects(move: string, attacker: Battler, defender: Battler | null): MoveFx[] {
  const m = moves[move];
  if (!m || m.power <= 0) return [];
  const { atk, def } = abilitiesOf(move, attacker, defender);
  const sheerForce = atk === "ABILITY_SHEERFORCE" && inTable(move, "gSheerForceBoostedMoves");
  const out: MoveFx[] = [];
  for (const b of baseEffects(move, attacker)) {
    if (b.sf && sheerForce) continue;
    if (b.sd && (b.self ? atk : def) === "ABILITY_SHIELDDUST") continue;
    let chance: number | null = null;
    let note = "";
    if (!b.certain) {
      const listed = m.secondaryEffectChance ?? 0;
      const serene = atk === "ABILITY_SERENEGRACE";
      // Quirk: the roll is "Random() % 100 <= chance", one point more likely than listed (a 0% effect still has 1%).
      const rolled = (serene ? listed * 2 : listed) + 1;
      chance = rolled >= 100 ? null : rolled;
      const sg = serene ? `Serene Grace doubles the listed ${listed}%` : "";
      note = chance === null
        ? (sg ? ` (${sg})` : "")
        : ` (${sg || `listed ${listed}%`}; the game's roll adds 1 point)`;
    }
    // RR is built with FROSTBITE: the freeze effects give frostbite.
    const what = cfruGame === "radicalred" ? b.what.replace("freeze the target", "inflict frostbite on the target") : b.what;
    const title = chance === null ? `Always: ${what}${note}` : `${chance}% chance to ${what}${note}`;
    out.push({ kind: b.kind, label: b.label, chance, self: !!b.self, title });
  }
  return out;
}
