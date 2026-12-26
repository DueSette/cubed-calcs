// Unbound's rules for what the move boxes show next to the damage, from CFRU @ b637a27 (UNBOUND defined):
// - priority: PriorityCalc (battle_start_turn_start.c);
// - drain: atk88_negativedamage (general_bs_commands.c) and the DrainHP battle script (Liquid Ooze);
// - recoil: ATK49_MOVE_RECOIL (cmd49.c);
// - Life Orb and Shell Bell: ItemBattleEffects, ItemEffects_ContactAttacker (item_battle_effects.c).
import { items, moves, species } from "../../data/unbound.ts";
import type { Battler, Terrain } from "../../engine/battle.ts";
import type { DamageResult } from "../../engine/damage.ts";
import type { MoveRules, SelfHp } from "../../game.ts";
import { inTable } from "./engine/common.ts";
import { moveEffects } from "./moveEffects.ts";

const HALF_MAX_HP_RECOIL = new Set(["MOVE_MINDBLOWN", "MOVE_STEELBEAM", "MOVE_CHLOROBLAST"]); // gHalfMaxHealthRecoilMoves

const abilityOf = (b: Battler) => (b.gastroAcid ? "ABILITY_NONE" : b.ability);
const holdOf = (b: Battler, magicRoom = false) =>
  b.embargo || magicRoom || abilityOf(b) === "ABILITY_KLUTZ" ? "" : (b.item && items[b.item]?.holdEffect) || "";

/** PriorityCalc: only the first ability rule that applies counts; Grassy Glide adds on top. */
function movePriority(b: Battler, move: string, terrain: Terrain): { priority: number; why?: string } {
  const mv = moves[move];
  let priority = mv.priority;
  let why: string | undefined;
  const abil = abilityOf(b);
  if (abil === "ABILITY_PRANKSTER" && mv.category === "Status") { priority++; why = "Prankster"; }
  else if (abil === "ABILITY_GALEWINGS") {
    // Unbound gives Gale Wings other effects on two species: Grass Dash (Sunflora), Slippery Tail (Seviper).
    // Not modelled: the move's type after -ate abilities (GetMoveTypeSpecial); the listed type is used.
    if (b.species === "SPECIES_SUNFLORA") { if (mv.type === "Grass") { priority++; why = "Grass Dash"; } }
    else if (b.species === "SPECIES_SEVIPER") { if (inTable(move, "gTailMoves")) { priority++; why = "Slippery Tail"; } }
    else if (mv.type === "Flying" && b.hp >= b.stats.hp) { priority++; why = "Gale Wings (full HP)"; }
  } else if (abil === "ABILITY_TRIAGE" && mv.flags.includes("FLAG_TRIAGE_AFFECTED")) { priority += 3; why = "Triage"; }
  if (move === "MOVE_GRASSYGLIDE" && terrain === "grassy") {
    const types = b.types ?? species[b.species]?.types ?? [];
    const grounded = !types.includes("Flying") && abil !== "ABILITY_LEVITATE" && b.item !== "ITEM_AIR_BALLOON";
    if (grounded) { priority++; why = why ? `${why} + Grassy Terrain` : "Grassy Terrain"; }
  }
  return { priority, why };
}

/** atk88_negativedamage. Quirk: its "Oblivion Wing or Draining Kiss" test is always true, so every draining move
 * heals 75% of the HP dealt, not half. Big Root ×1.3. Liquid Ooze turns the heal into damage. */
function drainOf(move: string, r: DamageResult | null, attacker: Battler, defender: Battler): [number, number] | null {
  const m = moves[move];
  if (!r || !r.rolls.length || (m.effect !== "EFFECT_ABSORB" && m.effect !== "EFFECT_DREAM_EATER")) return null;
  const bigRoot = holdOf(attacker) === "HOLD_EFFECT_BIG_ROOT";
  const heal = (dmg: number) => {
    let h = Math.floor((Math.min(dmg, defender.hp) * 75) / 100);
    if (bigRoot) h = Math.floor((h * 13) / 10);
    return Math.max(1, h);
  };
  const sign = abilityOf(defender) === "ABILITY_LIQUIDOOZE" ? -1 : 1;
  return [sign * heal(r.rolls[0]), sign * heal(r.rolls[r.rolls.length - 1])];
}

/** ATK49_MOVE_RECOIL, then Shell Bell / Life Orb. */
function selfHpOf(move: string, r: DamageResult | null, attacker: Battler, defender: Battler, magicRoom: boolean): SelfHp[] {
  const out: SelfHp[] = [];
  const max = attacker.stats.hp;
  const abil = abilityOf(attacker);
  const magicGuard = abil === "ABILITY_MAGICGUARD";
  // Mind Blown, Steel Beam, Chloroblast: half the max HP, rounded up, even on a miss; Magic Guard stops it.
  if (HALF_MAX_HP_RECOIL.has(move) && !magicGuard) {
    let h = Math.max(1, Math.floor(max / 2));
    if (max % 2 === 1 && max >= 3) h++;
    out.push({ label: "costs", hp: [-h, -h], title: `Costs ${h} of ${max} HP (half its max HP, rounded up), even if it misses. Magic Guard would stop it` });
  }
  const dealt = !!r && r.rolls.length > 0 && r.effectiveness > 0 && !r.disguise;
  if (!dealt) return out;
  const lost = (dmg: number) => {
    const cap = r!.hangsOn && defender.hp === defender.stats.hp ? defender.hp - 1 : defender.hp;
    return Math.max(0, Math.min(dmg, cap));
  };
  const lo = lost(r!.rolls[0]), hi = lost(r!.rolls[r!.rolls.length - 1]);
  if (move === "MOVE_STRUGGLE") {
    const h = Math.max(1, Math.floor(max / 4));
    out.push({ label: "recoil", hp: [-h, -h], title: `Recoil: ${h} of ${max} HP (a quarter of its max HP; Rock Head and Magic Guard don't stop it)` });
  } else if (!HALF_MAX_HP_RECOIL.has(move)) {
    const share = inTable(move, "gPercent25RecoilMoves") ? 4 : inTable(move, "gPercent33RecoilMoves") ? 3 : inTable(move, "gPercent50RecoilMoves") ? 2 : 0;
    if (share && !magicGuard && abil !== "ABILITY_ROCKHEAD") {
      const a = Math.max(1, Math.floor(lo / share)), b = Math.max(1, Math.floor(hi / share));
      out.push({ label: "recoil", hp: [-a, -b], title: `Recoil: ${a}–${b} of ${max} HP (1/${share} of the HP it takes off). Rock Head or Magic Guard would stop it` });
    }
  }
  const hold = holdOf(attacker, magicRoom);
  const sheerForce = abil === "ABILITY_SHEERFORCE" && inTable(move, "gSheerForceBoostedMoves");
  if (sheerForce || attacker.hp <= 0) return out;
  if (hold === "HOLD_EFFECT_SHELL_BELL" && attacker.hp < max) {
    // Shell Bell: an eighth (the item's parameter) of the damage dealt, at least 1; nothing at full HP.
    const div = Number(items[attacker.item!]?.holdEffectParam) || 8;
    const a = Math.max(1, Math.floor(lo / div)), b = Math.max(1, Math.floor(hi / div));
    out.push({ label: "Shell Bell", hp: [a, b], title: `Shell Bell: heals ${a}${a !== b ? `–${b}` : ""} of ${max} HP (1/${div} of the damage dealt)` });
  } else if (hold === "HOLD_EFFECT_LIFE_ORB" && !magicGuard) {
    const h = Math.max(1, Math.floor(max / 10));
    out.push({ label: "Life Orb", hp: [-h, -h], title: `Life Orb: loses ${h} of ${max} HP (a tenth of its max HP) after hitting` });
  }
  return out;
}

export const rules: MoveRules = { movePriority, drainOf, selfHpOf, moveEffects };
