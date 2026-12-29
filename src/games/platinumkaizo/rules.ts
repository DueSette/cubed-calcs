// The Gen 4 rules for what the move boxes show next to the damage: vanilla Platinum's (pret's pokeplatinum), with the
// installed game's battle effect ids (src/games/gen4/data.ts) and, in Platinum Kaizo, its rewritten effect scripts
// (Deriohig/kaizo-battle-planner, docs/ai-changes.md). Renegade Platinum runs vanilla's scripts. Our own code: the
// rules are the game's, the code is not copied.
// - priority: the move's own (the data; Gen 4 has no Prankster, Gale Wings or Triage);
// - drain: effects 3 and 8 (Absorb & co., Dream Eater; the hack's Heart Swap has effect 3): half the HP dealt, at least
//   1, Big Root ×1.3; Liquid Ooze turns it into damage;
// - recoil, by effect id: in Platinum Kaizo 48 a half (the hack rewrote its script: Hyper Beam, Giga Impact, Draco
//   Meteor, Outrage, Superpower, Hydro Cannon) and 182 a quarter (rewritten too: Take Down, Close Combat, Brave Bird);
//   in vanilla (Renegade Platinum) 48 a quarter and 182 Superpower's stat drop, no recoil; 198 / 253 / 262 a third, 269
//   a half (Head Smash), each at least 1; Rock Head and Magic Guard stop it. Struggle: a quarter of the max
//   HP (Magic Guard stops it, Rock Head doesn't);
// - Life Orb: a tenth of the max HP after a hit that dealt damage (not with Magic Guard); Shell Bell: an eighth of the HP
//   dealt (not at full HP);
// - side effects: by effect id; `Random() % 100 < chance`, so a 10% effect happens exactly 10% of the time;
//   Serene Grace doubles it; Shield Dust stops the target's (not the user's own stat changes).
import type { Battler, Terrain } from "../../engine/battle.ts";
import type { DamageResult } from "../../engine/damage.ts";
import type { MoveRules, SelfHp } from "../../game.ts";
import type { FxKind, MoveFx } from "../../moveEffects.ts";
import { abilityOf, divide, effectChanceOf, effectOf, H, holdOf, moveNum, moveOf } from "./engine/common.ts";
import { isPlatinumKaizo } from "../gen4/data.ts";

function movePriority(_b: Battler, move: string, _terrain: Terrain): { priority: number; why?: string } {
  return { priority: moveOf(move)?.priority ?? 0 };
}

/** HP the target actually loses: the damage, capped by its HP left. */
const dealtOf = (dmg: number, defender: Battler) => Math.max(0, Math.min(dmg, defender.hp));

function drainOf(move: string, r: DamageResult | null, attacker: Battler, defender: Battler): [number, number] | null {
  const m = moveOf(move);
  if (!m || !r || !r.rolls.length || r.effectiveness === 0) return null;
  const e = effectOf(m);
  if (e !== 3 && e !== 8) return null;
  const hold = holdOf(attacker);
  const heal = (dmg: number) => {
    let h = divide(dealtOf(dmg, defender), 2);
    if (hold.effect === H.LEECH_BOOST) h = Math.trunc((h * (100 + (hold.param || 30))) / 100);
    return Math.max(1, h);
  };
  const sign = abilityOf(defender) === "LIQUIDOOZE" ? -1 : 1;
  return [sign * heal(r.rolls[0]), sign * heal(r.rolls[r.rolls.length - 1])];
}

/** Recoil share (1/N of the HP dealt) by effect id: Platinum Kaizo's, else vanilla's. */
const RECOIL_PK: Record<number, number> = { 48: 2, 182: 4, 198: 3, 253: 3, 262: 3, 269: 2 };
const RECOIL_VANILLA: Record<number, number> = { 48: 4, 198: 3, 253: 3, 262: 3, 269: 2 };
const MOVE_STRUGGLE = 165;

/** Recoil, then Life Orb or Shell Bell, as the game applies them. */
function selfHpOf(move: string, r: DamageResult | null, attacker: Battler, defender: Battler, _magicRoom: boolean): SelfHp[] {
  const m = moveOf(move);
  const out: SelfHp[] = [];
  if (!m || !r || !r.rolls.length || r.effectiveness === 0) return out;
  const max = attacker.stats.hp;
  const lo = dealtOf(r.rolls[0], defender), hi = dealtOf(r.rolls[r.rolls.length - 1], defender);
  const ab = abilityOf(attacker);
  const guard = ab === "MAGICGUARD";
  let recoil: [number, number] = [0, 0];
  if (moveNum(m) === MOVE_STRUGGLE || effectOf(m) === 254) {
    if (!guard) {
      const q = Math.max(1, Math.trunc(max / 4));
      recoil = [q, q];
      out.push({ label: "recoil", hp: [-q, -q], title: `Struggle: loses a quarter of its max HP (${q} of ${max}); Rock Head doesn't stop it` });
    }
  } else {
    const share = (isPlatinumKaizo() ? RECOIL_PK : RECOIL_VANILLA)[effectOf(m)] ?? 0;
    if (share && ab !== "ROCKHEAD" && !guard) {
      recoil = [divide(lo, share) || 1, divide(hi, share) || 1];
      out.push({ label: "recoil", hp: [-recoil[0], -recoil[1]],
        title: `Recoil: ${recoil[0]}–${recoil[1]} of ${max} HP (1/${share} of the HP it takes off, which is capped by the target's HP left). Rock Head or Magic Guard would stop it` });
    }
  }
  const hold = holdOf(attacker);
  if (hold.effect === H.HP_DRAIN_ON_ATK && !guard) {
    const lifeOrb = Math.max(1, Math.trunc(max / 10));
    out.push({ label: "Life Orb", hp: [-lifeOrb, -lifeOrb], title: `Life Orb: loses ${lifeOrb} of ${max} HP (a tenth of its max HP) after a hit` });
  }
  if (hold.effect === H.HP_RESTORE_ON_DMG) {
    const d = hold.param || 8;
    const heal = (dealt: number, rec: number) => {
      const hp = attacker.hp - rec;
      if (hp <= 0 || hp >= max || dealt <= 0) return 0;
      return Math.max(1, Math.trunc(dealt / d));
    };
    const a = heal(lo, recoil[0]), b = heal(hi, recoil[1]);
    if (a || b) out.push({ label: "Shell Bell", hp: [Math.min(a, b), Math.max(a, b)],
      title: `Shell Bell: heals ${Math.min(a, b)}${a !== b ? `–${Math.max(a, b)}` : ""} of ${max} HP (1/${d} of the HP dealt; nothing at full HP)` });
  }
  return out;
}

// ---------- Side effects ----------

type Base = { kind: FxKind; label: string; self?: boolean; certain?: boolean; what: string };
const S: Record<string, Base> = {
  brn: { kind: "brn", label: "BRN", what: "burn the target" },
  par: { kind: "par", label: "PAR", what: "paralyse the target" },
  frz: { kind: "frz", label: "FRZ", what: "freeze the target" },
  psn: { kind: "psn", label: "PSN", what: "poison the target" },
  tox: { kind: "tox", label: "TOX", what: "badly poison the target" },
  cnf: { kind: "cnf", label: "CNF", what: "confuse the target" },
  flinch: { kind: "flinch", label: "flinch", what: "make the target flinch (only if it hasn't moved yet this turn)" },
};
const stat = (label: string, what: string, self = false, certain = false): Base => ({ kind: "stat", label, self, certain, what });

/** The side effect each damaging battle effect id sets: vanilla's meanings (BY_EFFECT_VANILLA adds 182, Superpower's),
 *  but in Platinum Kaizo 141 (the hack's Hurricane) confuses, and 48 and 182 are the hack's recoil scripts, with no
 *  side effect. */
const BY_EFFECT: Record<number, Base[]> = {
  2: [S.psn], 4: [S.brn], 5: [S.frz], 6: [S.par], 31: [S.flinch],
  36: [{ kind: "tri", label: "BRN/PAR/FRZ", what: "burn, paralyse or freeze the target (one of the three at random)" }],
  68: [stat("Atk▼", "lower the target's Attack by 1")],
  69: [stat("Def▼", "lower the target's Defense by 1")],
  70: [stat("Spe▼", "lower the target's Speed by 1")],
  71: [stat("SpA▼", "lower the target's Sp. Atk by 1")],
  72: [stat("SpD▼", "lower the target's Sp. Def by 1")],
  73: [stat("Acc▼", "lower the target's accuracy by 1")],
  74: [stat("Eva▼", "lower the target's evasion by 1")],
  76: [S.cnf], 77: [{ ...S.psn, what: "poison the target (rolled on each hit)" }],
  125: [S.brn], 138: [stat("Def▲", "raise the user's Defense by 1", true)],
  139: [stat("Atk▲", "raise the user's Attack by 1", true)],
  140: [stat("all▲", "raise all the user's stats by 1", true)],
  141: [S.cnf], 146: [S.flinch], 150: [S.flinch], 152: [S.par],
  158: [{ ...S.flinch, certain: true, what: "make the target flinch (it only works on the user's first turn out)" }],
  200: [S.brn], 202: [S.tox], 209: [S.psn], 253: [S.brn], 260: [S.frz], 262: [S.par], 263: [S.par],
  204: [stat("SpA▼▼", "lower the user's Sp. Atk by 2", true, true)],
  218: [stat("Spe▼", "lower the user's Speed by 1", true, true)],
  229: [stat("Def▼ SpD▼", "lower the user's Defense and Sp. Def by 1", true, true)],
  271: [stat("SpD▼▼", "lower the target's Sp. Def by 2")],
  273: [S.brn, S.flinch], 274: [S.frz, S.flinch], 275: [S.par, S.flinch],
  276: [stat("SpA▲", "raise the user's Sp. Atk by 1", true)],
};
const BY_EFFECT_PK: Record<number, Base[]> = BY_EFFECT;
const BY_EFFECT_VANILLA: Record<number, Base[]> = {
  ...Object.fromEntries(Object.entries(BY_EFFECT).filter(([e]) => e !== "141")),
  182: [stat("Atk▼ Def▼", "lower the user's Attack and Defense by 1", true, true)],
};

function moveEffects(move: string, attacker: Battler, defender: Battler | null): MoveFx[] {
  const m = moveOf(move);
  if (!m || m.power <= 0) return [];
  const out: MoveFx[] = [];
  for (const b of (isPlatinumKaizo() ? BY_EFFECT_PK : BY_EFFECT_VANILLA)[effectOf(m)] ?? []) {
    if (!b.self && defender && abilityOf(defender) === "SHIELDDUST") continue;
    let chance: number | null = null;
    let note = "";
    if (!b.certain) {
      chance = effectChanceOf(m);
      if (abilityOf(attacker) === "SERENEGRACE") { chance *= 2; note = " (Serene Grace doubles it)"; }
      if (chance <= 0) continue;
      if (chance >= 100) chance = null;
    }
    out.push({ kind: b.kind, label: b.label, chance, self: !!b.self,
      title: chance === null ? `Always: ${b.what}${note}` : `${chance}% chance to ${b.what}${note}` });
  }
  return out;
}

export const rules: MoveRules = { movePriority, drainOf, selfHpOf, moveEffects };
