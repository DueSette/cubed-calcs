// Emerald Kaizo's rules for what the move boxes show next to the damage: vanilla Emerald's (pret's pokeemerald, which
// EK 1.1 is built on). Our own code: the rules are the game's, the code is not copied.
// - priority: the move's own (Gen 3 has no Prankster, Gale Wings or Triage);
// - drain: Cmd_negativedamage (half the HP dealt, at least 1) and the Absorb script's Liquid Ooze check;
// - recoil: SetMoveEffect's MOVE_EFFECT_RECOIL_25 / _33 (a quarter or a third of the HP dealt, at least 1) and
//   BattleScript_MoveEffectRecoil (Rock Head stops it, except for Struggle);
// - Shell Bell: ItemBattleEffects(ITEMEFFECT_MOVE_END) (an eighth, the item's parameter, of the HP dealt; at least 1).
//   Gen 3 has no Life Orb.
// - side effects: Cmd_seteffectwithchance (Random() % 100 < chance, so a 10% effect happens exactly 10% of the time;
//   Serene Grace doubles it) and SetMoveEffect (Shield Dust and Safeguard stop status, confusion and flinch: move
//   effects up to MOVE_EFFECT_TRI_ATTACK; stat changes still happen).
import type { Battler, Terrain } from "../../engine/battle.ts";
import type { DamageResult } from "../../engine/damage.ts";
import type { MoveRules, SelfHp } from "../../game.ts";
import type { FxKind, MoveFx } from "../../moveEffects.ts";
import { holdOf, holdParamOf, moveOf } from "./engine/common.ts";

function movePriority(_b: Battler, move: string, _terrain: Terrain): { priority: number; why?: string } {
  return { priority: moveOf(move)?.priority ?? 0 };
}

/** HP the target actually loses (gHpDealt): the damage, capped by its HP left. */
const dealtOf = (dmg: number, defender: Battler) => Math.max(0, Math.min(dmg, defender.hp));

/** Absorb, Mega Drain, Giga Drain, Leech Life: half the HP dealt, at least 1; Liquid Ooze turns it into damage.
 *  Dream Eater heals the same, but its script has no Liquid Ooze check (vanilla quirk). */
function drainOf(move: string, r: DamageResult | null, _attacker: Battler, defender: Battler): [number, number] | null {
  const m = moveOf(move);
  if (!m || !r || !r.rolls.length || r.effectiveness === 0 || (m.effect !== "EFFECT_ABSORB" && m.effect !== "EFFECT_DREAM_EATER")) return null;
  const heal = (dmg: number) => Math.max(1, Math.floor(dealtOf(dmg, defender) / 2));
  const sign = m.effect === "EFFECT_ABSORB" && defender.ability === "ABILITY_LIQUID_OOZE" ? -1 : 1;
  return [sign * heal(r.rolls[0]), sign * heal(r.rolls[r.rolls.length - 1])];
}

/** Recoil, then Shell Bell (MOVEEND), as the game applies them. */
function selfHpOf(move: string, r: DamageResult | null, attacker: Battler, defender: Battler, _magicRoom: boolean): SelfHp[] {
  const m = moveOf(move);
  const out: SelfHp[] = [];
  if (!m || !r || !r.rolls.length || r.effectiveness === 0) return out;
  const max = attacker.stats.hp;
  const lo = dealtOf(r.rolls[0], defender), hi = dealtOf(r.rolls[r.rolls.length - 1], defender);
  const share = m.effect === "EFFECT_RECOIL" ? 4 : m.effect === "EFFECT_DOUBLE_EDGE" ? 3 : 0;
  const struggle = move === "MOVE_STRUGGLE";
  let recoil: [number, number] = [0, 0];
  if (share && (struggle || attacker.ability !== "ABILITY_ROCK_HEAD")) {
    recoil = [Math.max(1, Math.floor(lo / share)), Math.max(1, Math.floor(hi / share))];
    out.push({ label: "recoil", hp: [-recoil[0], -recoil[1]],
      title: `Recoil: ${recoil[0]}–${recoil[1]} of ${max} HP (1/${share} of the HP it takes off, which is capped by the target's HP left).`
        + (struggle ? " Rock Head doesn't stop Struggle's" : " Rock Head would stop it") });
  }
  if (holdOf(attacker).effect === "HOLD_EFFECT_SHELL_BELL") {
    const d = holdParamOf(attacker.item) || 8;
    // No heal at full HP (checked after the recoil) or if the recoil made it faint.
    const heal = (dealt: number, rec: number) => {
      const hp = attacker.hp - rec;
      if (hp <= 0 || hp >= max || dealt <= 0) return 0;
      return Math.max(1, Math.floor(dealt / d));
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

/** Which MOVE_EFFECT_* each damaging EFFECT_* sets (data/battle_scripts_1.s). */
const BY_EFFECT: Record<string, Base[]> = {
  EFFECT_POISON_HIT: [S.psn], EFFECT_POISON_TAIL: [S.psn],
  EFFECT_TWINEEDLE: [{ ...S.psn, what: "poison the target (rolled on each hit)" }],
  EFFECT_BURN_HIT: [S.brn], EFFECT_BLAZE_KICK: [S.brn], EFFECT_THAW_HIT: [S.brn],
  EFFECT_FREEZE_HIT: [S.frz],
  EFFECT_PARALYZE_HIT: [S.par], EFFECT_THUNDER: [S.par],
  EFFECT_POISON_FANG: [S.tox],
  EFFECT_CONFUSE_HIT: [S.cnf],
  EFFECT_FLINCH_HIT: [S.flinch], EFFECT_FLINCH_MINIMIZE_HIT: [S.flinch], EFFECT_TWISTER: [S.flinch],
  EFFECT_SNORE: [S.flinch], EFFECT_SKY_ATTACK: [S.flinch],
  EFFECT_FAKE_OUT: [{ ...S.flinch, certain: true, what: "make the target flinch (it only works on the user's first turn out)" }],
  EFFECT_TRI_ATTACK: [{ kind: "tri", label: "BRN/PAR/FRZ", what: "burn, paralyse or freeze the target (one of the three at random)" }],
  EFFECT_ATTACK_DOWN_HIT: [stat("Atk▼", "lower the target's Attack by 1")],
  EFFECT_DEFENSE_DOWN_HIT: [stat("Def▼", "lower the target's Defense by 1")],
  EFFECT_SPEED_DOWN_HIT: [stat("Spe▼", "lower the target's Speed by 1")],
  EFFECT_SPECIAL_ATTACK_DOWN_HIT: [stat("SpA▼", "lower the target's Sp. Atk by 1")],
  EFFECT_SPECIAL_DEFENSE_DOWN_HIT: [stat("SpD▼", "lower the target's Sp. Def by 1")],
  EFFECT_ACCURACY_DOWN_HIT: [stat("Acc▼", "lower the target's accuracy by 1")],
  EFFECT_ATTACK_UP_HIT: [stat("Atk▲", "raise the user's Attack by 1", true)],
  EFFECT_DEFENSE_UP_HIT: [stat("Def▲", "raise the user's Defense by 1", true)],
  EFFECT_ALL_STATS_UP_HIT: [stat("all▲", "raise all the user's stats by 1", true)],
  // MOVE_EFFECT_CERTAIN: always, on the user.
  EFFECT_SUPERPOWER: [stat("Atk▼ Def▼", "lower the user's Attack and Defense by 1", true, true)],
  EFFECT_OVERHEAT: [stat("SpA▼▼", "lower the user's Sp. Atk by 2", true, true)],
};

function moveEffects(move: string, attacker: Battler, defender: Battler | null): MoveFx[] {
  const m = moveOf(move);
  if (!m || m.power <= 0) return [];
  const out: MoveFx[] = [];
  for (const b of BY_EFFECT[m.effect] ?? []) {
    // Shield Dust: status, confusion, flinch and Tri Attack (MOVE_EFFECT_* up to 9), not stat changes.
    if (!b.self && b.kind !== "stat" && defender?.ability === "ABILITY_SHIELD_DUST") continue;
    let chance: number | null = null;
    let note = "";
    if (!b.certain) {
      chance = m.secondaryEffectChance ?? 0;
      if (attacker.ability === "ABILITY_SERENE_GRACE") { chance *= 2; note = " (Serene Grace doubles it)"; }
      if (chance <= 0) continue;
      if (chance >= 100) chance = null;
    }
    out.push({ kind: b.kind, label: b.label, chance, self: !!b.self,
      title: chance === null ? `Always: ${b.what}${note}` : `${chance}% chance to ${b.what}${note}` });
  }
  return out;
}

export const rules: MoveRules = { movePriority, drainOf, selfHpOf, moveEffects };
