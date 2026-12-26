// Inclement's rules for what the move boxes show next to the damage: a move's priority for this Pokémon, and the
// HP the attacker gets back or loses after hitting (drain, recoil, Life Orb, Shell Bell).
import { items, moves, species } from "../../data/inclement.ts";
import type { Battler, Terrain } from "../../engine/battle.ts";
import type { DamageResult } from "../../engine/damage.ts";
import type { MoveRules, SelfHp } from "../../game.ts";
import { moveEffects } from "../../moveEffects.ts";

const TRIAGE_EFFECTS = new Set(["EFFECT_RESTORE_HP", "EFFECT_REST", "EFFECT_MORNING_SUN", "EFFECT_MOONLIGHT", "EFFECT_SYNTHESIS",
  "EFFECT_HEAL_PULSE", "EFFECT_HEALING_WISH", "EFFECT_SWALLOW", "EFFECT_WISH", "EFFECT_SOFTBOILED", "EFFECT_ABSORB", "EFFECT_ROOST"]);

/** The move's priority for this Pokémon, and what raised it (GetMovePriority: only the first rule that applies counts). */
export function movePriority(b: Battler, move: string, terrain: Terrain): { priority: number; why?: string } {
  const mv = moves[move];
  const base = mv.priority;
  const types = b.types ?? species[b.species]?.types ?? [];
  // Gale Wings has no full-HP condition in Inclement (B_GALE_WINGS is GEN_6).
  if (b.ability === "ABILITY_GALE_WINGS" && mv.type === "Flying") return { priority: base + 1, why: "Gale Wings" };
  if (b.ability === "ABILITY_PRANKSTER" && mv.category === "Status") return { priority: base + 1, why: "Prankster" };
  if (mv.effect === "EFFECT_GRASSY_GLIDE" && terrain === "grassy" && !types.includes("Flying")
    && b.ability !== "ABILITY_LEVITATE" && b.item !== "ITEM_AIR_BALLOON") return { priority: base + 1, why: "Grassy Terrain" };
  if (b.ability === "ABILITY_TRIAGE") return TRIAGE_EFFECTS.has(mv.effect) ? { priority: base + 3, why: "Triage" } : { priority: base };
  if (b.ability === "ABILITY_BLITZ_BOXER" && mv.flags.includes("FLAG_IRON_FIST_BOOST")) return { priority: base + 1, why: "Blitz Boxer" };
  return { priority: base };
}

/** HP a draining move gives back (Cmd_setdrainedhp: argument % of the HP dealt, else half; Big Root ×1.5).
 * Returns [min, max] healed, negative with Liquid Ooze, or null for other moves. */
export function drainOf(move: string, r: DamageResult | null, attacker: Battler, defender: Battler): [number, number] | null {
  const m = moves[move];
  if (!r || !r.rolls.length || (m.effect !== "EFFECT_ABSORB" && m.effect !== "EFFECT_DREAM_EATER")) return null;
  const bigRoot = attacker.item && !attacker.embargo && items[attacker.item]?.holdEffect === "HOLD_EFFECT_BIG_ROOT";
  const heal = (dmg: number) => {
    const dealt = Math.min(dmg, defender.hp);
    const pct = typeof m.argument === "number" ? m.argument : 0;
    let h = Math.max(1, pct ? Math.floor((dealt * pct) / 100) : Math.floor(dealt / 2));
    if (bigRoot) h = Math.floor((h * 3) / 2);
    return Math.max(1, h);
  };
  const sign = defender.ability === "ABILITY_LIQUID_OOZE" ? -1 : 1;
  return [sign * heal(r.rolls[0]), sign * heal(r.rolls[r.rolls.length - 1])];
}

/** HP the attacker loses or gets back after a hit, apart from draining: a short label, [min, max] HP
 * (negative = lost) and a tooltip. Order as in Cmd_moveend: recoil (MOVEEND_RECOIL), then Life Orb or Shell Bell. */
export function selfHpOf(move: string, r: DamageResult | null, attacker: Battler, defender: Battler, magicRoom: boolean): SelfHp[] {
  const m = moves[move];
  const out: SelfHp[] = [];
  const max = attacker.stats.hp;
  const abil = attacker.gastroAcid ? "ABILITY_NONE" : attacker.ability;
  // Mind Blown costs half the user's max HP whether it hits or not (manipulatedamage DMG_1_2_ATTACKER_HP, no Magic Guard check).
  if (m.effect === "EFFECT_MIND_BLOWN") {
    const h = Math.floor(max / 2);
    out.push({ label: "costs", hp: [-h, -h], title: `Costs ${h} of ${max} HP (half its max HP), even if it misses. Magic Guard doesn't stop it in Inclement` });
  }
  const dealt = !!r && r.rolls.length > 0 && r.effectiveness > 0 && !r.disguise;
  if (!dealt) return out;
  // HP the target actually loses: capped by its HP left, Sturdy / Focus Sash keep it at 1.
  const lost = (dmg: number) => {
    const cap = r!.hangsOn && defender.hp === defender.stats.hp ? defender.hp - 1 : defender.hp;
    return Math.max(0, Math.min(dmg, cap));
  };
  const lo = r!.rolls[0], hi = r!.rolls[r!.rolls.length - 1];
  // Recoil: a share of the HP dealt (gBattleScripting.savedDmg), at least 1. Rock Head stops it, except for Struggle
  // (1/4 of max HP). Magic Guard doesn't stop recoil in Inclement (BattleScript_MoveEffectRecoil has no check).
  const share = ({ EFFECT_RECOIL_25: 4, EFFECT_RECOIL_33: 3, EFFECT_RECOIL_33_STATUS: 3, EFFECT_RECOIL_50: 2 } as Record<string, number>)[m.effect];
  let recoil: [number, number] = [0, 0];
  if (m.effect === "EFFECT_RECOIL_HP_25") {
    const h = Math.max(1, Math.floor(max / 4));
    recoil = [h, h];
    out.push({ label: "recoil", hp: [-h, -h], title: `Recoil: ${h} of ${max} HP (a quarter of its max HP; Rock Head doesn't stop it)` });
  } else if (share && abil !== "ABILITY_ROCK_HEAD") {
    recoil = [Math.max(1, Math.floor(lost(lo) / share)), Math.max(1, Math.floor(lost(hi) / share))];
    out.push({ label: "recoil", hp: [-recoil[0], -recoil[1]],
      title: `Recoil: ${recoil[0]}–${recoil[1]} of ${max} HP (1/${share} of the HP it takes off, which is capped by the target's HP left).`
        + (abil === "ABILITY_MAGIC_GUARD" ? " Magic Guard doesn't stop recoil in Inclement" : " Rock Head would stop it") });
  }
  // Life Orb / Shell Bell (ITEMEFFECT_LIFEORB_SHELLBELL): not with Sheer Force on a move it boosts, nor without the item's effect.
  const hold = attacker.embargo || magicRoom || abil === "ABILITY_KLUTZ" ? "" : (attacker.item && items[attacker.item]?.holdEffect) || "";
  const sheerForce = abil === "ABILITY_SHEER_FORCE" && m.flags.includes("FLAG_SHEER_FORCE_BOOST");
  if (sheerForce || attacker.hp <= 0) return out;
  if (hold === "HOLD_EFFECT_LIFE_ORB" && abil !== "ABILITY_MAGIC_GUARD") {
    const h = Math.max(1, Math.floor(max / 10));
    out.push({ label: "Life Orb", hp: [-h, -h], title: `Life Orb: loses ${h} of ${max} HP (a tenth of its max HP) after hitting` });
  } else if (hold === "HOLD_EFFECT_SHELL_BELL") {
    // Inclement's Shell Bell heals a third of the HP the holder is missing (after recoil), not a share of the damage.
    // No heal at full HP or if the recoil made it faint.
    // A draining move heals first (during the move), so Shell Bell works on what's still missing after that.
    const drain = drainOf(move, r, attacker, defender) ?? [0, 0];
    const heal = (rec: number, dr: number) => {
      const hp = Math.min(max, attacker.hp + dr) - rec;
      if (hp <= 0 || hp >= max) return 0;
      return Math.max(1, Math.floor((max - hp) / 3));
    };
    const a = heal(recoil[0], drain[0]), b = heal(recoil[1], drain[1]);
    if (a || b) out.push({ label: "Shell Bell", hp: [Math.min(a, b), Math.max(a, b)],
      title: `Shell Bell: heals ${Math.min(a, b)}${a !== b ? `–${Math.max(a, b)}` : ""} of ${max} HP. In Inclement it heals a third of the HP it's missing${recoil[1] ? " (after recoil)" : drain[1] > 0 ? " (after the drain heals)" : ""}, not a share of the damage` });
  }
  return out;
}

export const rules: MoveRules = { movePriority, drainOf, selfHpOf, moveEffects };
