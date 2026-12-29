// What the trainer AI does before picking a move, and who it sends in after a faint, as vanilla Platinum runs it
// (Platinum Kaizo keeps it): TrainerAI_PickCommand (TrainerAI_ShouldSwitch and its reasons, TrainerAI_ShouldUseItem)
// and BattleAI_PostKOSwitchIn. Our own code, written from pret/pokeplatinum's rules (trainer_ai.c, battle_lib.c);
// the planner's src/ai/choose/{switch,items,postKo}.ts (Deriohig/kaizo-battle-planner, MIT) was read alongside.
//
// Vanilla bugs kept, each marked "Bug:" below:
// - AI_OnlyIneffectiveMoves gives up (no switch) when the Pokémon has fewer than two damaging moves;
// - AI_HasAbsorbAbilityInParty returns ABILITY_NONE (no switch) for move types other than Fire, Water and Electric;
// - TrainerAI_ShouldUseItem doesn't stop at the first item it uses: every later item the gate lets through is used up
//   too (the last one is the item reported);
// - X items and Guard Spec are only considered on a Pokémon's first turn out (fakeOutTurnNumber - totalTurns >= 0);
// - BattleAI_PostKOSwitchIn's scores are u8: the type score of two super-effective types overflows, the damage score
//   wraps past 255, and a move skipped (none, or power 1) still compares the previous move's score;
// - the post-KO damage estimate uses the fainted battler's stats, ability and item for the party Pokémon's moves.

import { K, itemData, k, moveData } from "./data.ts";
import {
  COUNT_ALL_BATTLERS_EXCEPT_ME, COUNT_ALL_BATTLERS_THEIR_SIDE, MOVE_STATUS_IMMUNE, MOVE_STATUS_INEFFECTIVE,
  MOVE_STATUS_NOT_VERY_EFFECTIVE, MOVE_STATUS_SUPER_EFFECTIVE, aiMoveType, applyTypeChart, battlerAbility, battlerType,
  calcEffectiveness, calcMoveDamage, countAbility, heldItemEffect, monHasType, partyMoveType, typeMatchupMultiplier,
} from "./damage.ts";
import { G, LEARNED_MOVES_MAX, NO_SLOT, div, partnerOf, sideOf, u8, type PartyMon } from "./state.ts";

const A = (n: string) => k(`ABILITY_${n}`);
const T = (n: string) => k(`TYPE_${n}`);

/** BattleSystem_RandomOpponent */
export function randomOpponent(attacker: number): number {
  if (!(G.battleType & K.BATTLE_TYPE_DOUBLES)) return attacker ^ 1;
  const opp = [attacker ^ 1, attacker ^ 3];
  const alive = opp.map((b) => G.battleMons[b].curHP !== 0);
  // Random() & 1 picks one; a fainted pick falls to the other, so the draw only matters with both alive.
  if (alive[0] && alive[1]) return opp[G.rng.chance(0.5) ? 0 : 1];
  return alive[0] ? opp[0] : opp[1];
}

const usable = (m: PartyMon): boolean => m.hp !== 0 && m.speciesId !== 0;
/** aiSlot2: the battler itself in tag / 2vs2 battles (its partner has its own party), else its partner. */
const slot2Of = (b: number): number => (G.battleType & (K.BATTLE_TYPE_TAG | K.BATTLE_TYPE_2vs2) ? b : partnerOf(b));
/** Party slots free to switch to: alive, not on the field, not already picked by the battler or its partner. */
function benchSlots(b: number): number[] {
  const s2 = slot2Of(b);
  const out: number[] = [];
  G.parties[b].forEach((m, i) => {
    if (usable(m) && i !== G.selectedPartySlot[b] && i !== G.selectedPartySlot[s2] && i !== G.aiSwitchedPartySlot[b] && i !== G.aiSwitchedPartySlot[s2]) out.push(i);
  });
  return out;
}
/** Random() % n < k as one choice. */
const below = (n: number, kk: number): boolean => G.rng.below(n, kk);
/** Random() % n == 0 */
const modZero = (n: number): boolean => G.rng.below(n, 1);

/** The MOVE_STATUS_* bits of a battler's move on another (ApplyTypeChart on 0 damage, with the AI's move type). */
function battlerMoveFlags(att: number, move: number, def: number): number {
  const flags = { v: 0 };
  applyTypeChart(move, aiMoveType(att, move), att, def, 0, flags);
  return flags.v;
}
/** A party Pokémon's move against a battler (BattleSystem_CalcEffectiveness). */
function partyMoveFlags(mon: PartyMon, move: number, def: number): number {
  return calcEffectiveness(move, partyMoveType(mon, move), mon.ability, battlerAbility(def), heldItemEffect(def), battlerType(def, 1), battlerType(def, 2));
}

// ---------- The switch reasons ----------

/** AI_PerishSongKO */
function perishSongKO(b: number): boolean {
  const m = G.battleMons[b];
  if (m.moveEffectsMask & K.MOVE_EFFECT_PERISH_SONG && m.moveEffectsData.perishSongTurns === 0) {
    G.aiSwitchedPartySlot[b] = NO_SLOT;
    return true;
  }
  return false;
}

/** AI_CannotDamageWonderGuard (singles) */
function cannotDamageWonderGuard(b: number): boolean {
  if (G.battleType & K.BATTLE_TYPE_DOUBLES) return false;
  const opp = b ^ 1;
  if (G.battleMons[opp].ability !== A("WONDER_GUARD")) return false;
  for (const mv of G.battleMons[b].moves) {
    if (mv && battlerMoveFlags(b, mv, opp) & MOVE_STATUS_SUPER_EFFECTIVE) return false;
  }
  // (This party loop skips only the Pokémon on the field, not the partner's pick.)
  for (let i = 0; i < G.parties[b].length; i++) {
    const mon = G.parties[b][i];
    if (!usable(mon) || i === G.selectedPartySlot[b]) continue;
    for (const mv of mon.moves) {
      if (mv && partyMoveFlags(mon, mv, opp) & MOVE_STATUS_SUPER_EFFECTIVE && below(3, 2)) {
        G.aiSwitchedPartySlot[b] = i;
        return true;
      }
    }
  }
  return false;
}

/** AI_OnlyIneffectiveMoves */
function onlyIneffectiveMoves(b: number): boolean {
  const doubles = (G.battleType & K.BATTLE_TYPE_DOUBLES) !== 0;
  const d1 = 0;
  const d2 = doubles ? 2 : 0;
  let numMoves = 0;
  for (const mv of G.battleMons[b].moves) {
    if (!mv || !moveData(mv).power) continue;
    numMoves++;
    const f1 = G.battleMons[d1].curHP ? battlerMoveFlags(b, mv, d1) : 0;
    if (!(f1 & MOVE_STATUS_INEFFECTIVE)) return false;
    const f2 = G.battleMons[d2].curHP ? battlerMoveFlags(b, mv, d2) : 0;
    if (!(f2 & MOVE_STATUS_INEFFECTIVE)) return false;
  }
  // Bug (kept): fewer than two damaging moves, and it never switches for this reason.
  if (numMoves < 2) return false;
  const bench = benchSlots(b);
  const pass = (test: (flags: number) => boolean, roll: () => boolean): boolean => {
    for (const i of bench) {
      const mon = G.parties[b][i];
      for (const mv of mon.moves) {
        if (!mv || !moveData(mv).power) continue;
        for (const d of [d1, d2]) {
          const f = G.battleMons[d].curHP ? partyMoveFlags(mon, mv, d) : 0;
          if (test(f) && roll()) {
            G.aiSwitchedPartySlot[b] = i;
            return true;
          }
        }
      }
    }
    return false;
  };
  if (pass((f) => (f & MOVE_STATUS_SUPER_EFFECTIVE) !== 0, () => below(3, 2))) return true;
  return pass((f) => f === 0, () => modZero(2));
}

/** AI_HasSuperEffectiveMove: a super-effective move on the opponent in front (then, in doubles, its partner). */
export function aiHasSuperEffectiveMove(b: number, always: boolean): boolean {
  const check = (def: number): boolean | null => {
    if (G.battlersSwitchingMask & (1 << def)) return null;
    for (const mv of G.battleMons[b].moves) {
      if (!mv) continue;
      if (battlerMoveFlags(b, mv, def) & MOVE_STATUS_SUPER_EFFECTIVE) {
        if (always) return true;
        if (!modZero(10)) return true;
      }
    }
    return null;
  };
  const def = b ^ 1;
  if (check(def)) return true;
  if (!(G.battleType & K.BATTLE_TYPE_DOUBLES)) return false;
  return check(partnerOf(def)) === true;
}

/** AI_HasAbsorbAbilityInParty */
function hasAbsorbAbilityInParty(b: number): boolean {
  if (aiHasSuperEffectiveMove(b, true) && !modZero(3)) return false;
  const hit = G.moveHit[b];
  if (!hit || moveData(hit).power === 0) return false;
  const type = moveData(hit).type;
  let check: number;
  if (type === T("FIRE")) check = A("FLASH_FIRE");
  else if (type === T("WATER")) check = A("WATER_ABSORB");
  else if (type === T("ELECTRIC")) check = A("VOLT_ABSORB");
  else return false; // Bug (kept): returns ABILITY_NONE, read as "no".
  if (battlerAbility(b) === check) return false;
  for (const i of benchSlots(b)) {
    if (G.parties[b][i].ability === check && G.rng.chance(0.5)) {
      G.aiSwitchedPartySlot[b] = i;
      return true;
    }
  }
  return false;
}

/** AI_HasPartyMemberWithSuperEffectiveMove: a bench Pokémon that the move that last hit takes `mask`-ly and that has a
 *  super-effective move on its user, each taken if Random() % rand == 0. */
function partyMemberWithSuperEffectiveMove(b: number, mask: number, rand: number): boolean {
  const hit = G.moveHit[b];
  const hitter = G.moveHitBattler[b];
  if (!hit || hitter === 0xff) return false;
  if (moveData(hit).power === 0) return false;
  for (const i of benchSlots(b)) {
    const mon = G.parties[b][i];
    const f = calcEffectiveness(hit, aiMoveType(hitter, hit), battlerAbility(hitter), mon.ability, itemData(mon.heldItem).holdEffect, mon.type1, mon.type2);
    if (!(f & mask)) continue;
    for (const mv of mon.moves) {
      if (mv && partyMoveFlags(mon, mv, hitter) & MOVE_STATUS_SUPER_EFFECTIVE && modZero(rand)) {
        G.aiSwitchedPartySlot[b] = i;
        return true;
      }
    }
  }
  return false;
}

/** AI_IsAsleepWithNaturalCure */
function asleepWithNaturalCure(b: number): boolean {
  const m = G.battleMons[b];
  if (!(m.status & K.MON_CONDITION_SLEEP) || battlerAbility(b) !== A("NATURAL_CURE") || m.curHP < div(m.maxHP, 2)) return false;
  const hit = G.moveHit[b];
  if (hit === 0 && G.rng.chance(0.5)) {
    G.aiSwitchedPartySlot[b] = NO_SLOT;
    return true;
  }
  if (moveData(hit).power === 0 && G.rng.chance(0.5)) {
    G.aiSwitchedPartySlot[b] = NO_SLOT;
    return true;
  }
  if (partyMemberWithSuperEffectiveMove(b, MOVE_STATUS_INEFFECTIVE, 1)) return true;
  if (partyMemberWithSuperEffectiveMove(b, MOVE_STATUS_NOT_VERY_EFFECTIVE, 1)) return true;
  if (G.rng.chance(0.5)) {
    G.aiSwitchedPartySlot[b] = NO_SLOT;
    return true;
  }
  return false;
}

const heavilyBoosted = (b: number): boolean => u8(G.battleMons[b].statBoosts.reduce((s, x) => s + (x > 6 ? x - 6 : 0), 0)) >= 4;

export type SwitchReason = "perish song" | "wonder guard" | "only ineffective moves" | "absorb ability" | "natural cure" | "super effective";

/** TrainerAI_ShouldSwitch: the reason, or null. Sets aiSwitchedPartySlot (6 = pick as after a faint). */
export function shouldSwitch(b: number): SwitchReason | null {
  const m = G.battleMons[b];
  if (m.statusVolatile & K.VOLATILE_CONDITION_TRAPPED || m.moveEffectsMask & K.MOVE_EFFECT_INGRAIN
    || countAbility(COUNT_ALL_BATTLERS_THEIR_SIDE, b, A("SHADOW_TAG")) || countAbility(COUNT_ALL_BATTLERS_THEIR_SIDE, b, A("ARENA_TRAP"))
    || (countAbility(COUNT_ALL_BATTLERS_EXCEPT_ME, b, A("MAGNET_PULL")) && monHasType(b, T("STEEL")))) return null;
  if (benchSlots(b).length === 0) return null;
  if (perishSongKO(b)) return "perish song";
  if (cannotDamageWonderGuard(b)) return "wonder guard";
  if (onlyIneffectiveMoves(b)) return "only ineffective moves";
  if (hasAbsorbAbilityInParty(b)) return "absorb ability";
  if (asleepWithNaturalCure(b)) return "natural cure";
  if (aiHasSuperEffectiveMove(b, false)) return null;
  if (heavilyBoosted(b)) return null;
  if (partyMemberWithSuperEffectiveMove(b, MOVE_STATUS_INEFFECTIVE, 2)) return "super effective";
  if (partyMemberWithSuperEffectiveMove(b, MOVE_STATUS_NOT_VERY_EFFECTIVE, 3)) return "super effective";
  return null;
}

// ---------- Items ----------

/** TrainerAI_ShouldUseItem: the item used (ITEM_NONE if none). Consumes it from the bag. */
export function shouldUseItem(b: number): number {
  const ai = G.ai;
  const pos = b >> 1;
  ai.usedItemCondition[pos] = 0;
  let result = false;
  const AI_PARTNER = K.BATTLE_TYPE_TRAINER | K.BATTLE_TYPE_DOUBLES | K.BATTLE_TYPE_2vs2 | K.BATTLE_TYPE_AI;
  if ((G.battleType & AI_PARTNER) === AI_PARTNER && b === 2) return 0;
  const m = G.battleMons[b];
  if (m.moveEffectsMask & K.MOVE_EFFECT_EMBARGO) return 0;
  const aliveMons = G.parties[b].filter(usable).length;
  for (let i = 0; i < 4; i++) {
    if (!(i === 0 || aliveMons <= ai.trainerItemCounts[pos] - i + 1)) continue;
    const item = ai.trainerItems[pos][i];
    if (!item) continue;
    const d = itemData(item);
    if (item === K.ITEM_FULL_RESTORE) {
      if (m.curHP < div(m.maxHP, 4) && m.curHP) {
        ai.usedItemType[pos] = K.ITEM_AI_CATEGORY_FULL_RESTORE;
        result = true;
      }
    } else if (d.hpRestore) {
      const restore = u8(d.hpRestored ?? 0);
      if (restore && m.curHP && (m.curHP < div(m.maxHP, 4) || m.maxHP - m.curHP > restore)) {
        ai.usedItemType[pos] = K.ITEM_AI_CATEGORY_RECOVER_HP;
        result = true;
      }
    } else if (d.healSleep) {
      if (m.status & K.MON_CONDITION_SLEEP) result = recoverStatus(pos, 5);
    } else if (d.healPoison) {
      if (m.status & (K.MON_CONDITION_POISON | K.MON_CONDITION_TOXIC)) result = recoverStatus(pos, 4);
    } else if (d.healBurn) {
      if (m.status & K.MON_CONDITION_BURN) result = recoverStatus(pos, 3);
    } else if (d.healFreeze) {
      if (m.status & K.MON_CONDITION_FREEZE) result = recoverStatus(pos, 2);
    } else if (d.healParalysis) {
      if (m.status & K.MON_CONDITION_PARALYSIS) result = recoverStatus(pos, 1);
    } else if (d.healConfusion) {
      if (m.statusVolatile & K.VOLATILE_CONDITION_CONFUSION) result = recoverStatus(pos, 0);
    } else if (m.moveEffectsData.fakeOutTurnNumber - G.totalTurns >= 0) {
      // Bug (kept): only on the Pokémon's first turn out.
      const boost = (stat: number) => {
        ai.usedItemCondition[pos] = stat;
        ai.usedItemType[pos] = K.ITEM_AI_CATEGORY_STAT_BOOSTER;
        result = true;
      };
      if (d.atkStages) boost(K.BATTLE_STAT_ATTACK);
      else if (d.defStages) boost(K.BATTLE_STAT_DEFENSE);
      else if (d.spAtkStages) boost(K.BATTLE_STAT_SP_ATTACK);
      else if (d.spDefStages) boost(K.BATTLE_STAT_SP_DEFENSE);
      else if (d.speedStages) boost(K.BATTLE_STAT_SPEED);
      else if (d.accStages) boost(K.BATTLE_STAT_ACCURACY);
      else if (d.guardSpec && !(G.sideConditionsMask[1] & K.SIDE_CONDITION_MIST)) {
        ai.usedItemType[pos] = K.ITEM_AI_CATEGORY_GUARD_SPEC;
        result = true;
      }
    } else {
      ai.usedItemType[pos] = K.ITEM_AI_CATEGORY_MAX;
    }
    // Bug (kept): no break; once true, every later item through the gate is used up as well.
    if (result) {
      ai.usedItem[pos] = item;
      ai.trainerItems[pos][i] = 0;
    }
  }
  return result ? ai.usedItem[pos] : 0;
}
function recoverStatus(pos: number, bit: number): boolean {
  G.ai.usedItemCondition[pos] |= 1 << bit;
  G.ai.usedItemType[pos] = K.ITEM_AI_CATEGORY_RECOVER_STATUS;
  return true;
}

// ---------- After a faint ----------

/** BattleAI_PostKOSwitchIn: the party slot to send in (6 if none). */
export function postKOSwitchIn(b: number): number {
  const s2 = slot2Of(b);
  const defender = randomOpponent(b);
  const party = G.parties[b];
  const free = (i: number): boolean => usable(party[i]) && G.selectedPartySlot[b] !== i && G.selectedPartySlot[s2] !== i
    && i !== G.aiSwitchedPartySlot[b] && i !== G.aiSwitchedPartySlot[s2];
  const d1 = battlerType(defender, 1);
  const d2 = battlerType(defender, 2);
  let disregarded = 0;
  while (disregarded !== 0x3f) {
    let maxScore = 0;
    let picked = NO_SLOT;
    for (let i = 0; i < party.length; i++) {
      if (!free(i) || disregarded & (1 << i)) {
        disregarded |= 1 << i;
        continue;
      }
      // Bug (kept): a u8, so two super-effective types (160 + 160) overflow.
      const score = u8(typeMatchupMultiplier(party[i].type1, d1, d2) + typeMatchupMultiplier(party[i].type2, d1, d2));
      if (maxScore < score) {
        maxScore = score;
        picked = i;
      }
    }
    // Slots past the party's end count as disregarded too.
    for (let i = party.length; i < 6; i++) disregarded |= 1 << i;
    if (picked === NO_SLOT) break;
    const mon = party[picked];
    if (mon.moves.some((mv) => mv && partyMoveFlags(mon, mv, defender) & MOVE_STATUS_SUPER_EFFECTIVE)) return picked;
    disregarded |= 1 << picked;
  }
  let maxScore = 0;
  let picked = NO_SLOT;
  let score = 0;
  const side = G.sideConditionsMask[sideOf(defender)];
  for (let i = 0; i < party.length; i++) {
    if (!free(i)) continue;
    const mon = party[i];
    for (let j = 0; j < LEARNED_MOVES_MAX; j++) {
      const mv = mon.moves[j];
      if (mv && moveData(mv).power !== 1) {
        // Bug (kept): the fainted battler's stats, ability and item; u8 scores.
        score = u8(calcMoveDamage(mv, side, G.fieldConditionsMask, 0, 0, b, defender));
        const flags = { v: 0 };
        score = u8(applyTypeChart(mv, partyMoveType(mon, mv), b, defender, score, flags));
        if (flags.v & MOVE_STATUS_IMMUNE) score = 0;
      }
      // Bug (kept): compared even for a skipped move, with the previous move's score.
      if (maxScore < score) {
        maxScore = score;
        picked = i;
      }
    }
  }
  return picked;
}

/** TrainerAI_PickCommand: a switch (party slot), an item, or a move. */
export type Command = { kind: "switch"; slot: number; reason: SwitchReason } | { kind: "item"; item: number } | { kind: "fight" };
export function pickCommand(b: number): Command {
  const reason = shouldSwitch(b);
  if (reason) {
    if (G.aiSwitchedPartySlot[b] === NO_SLOT) {
      let i = postKOSwitchIn(b);
      if (i === NO_SLOT) {
        const s2 = slot2Of(b);
        const party = G.parties[b];
        for (i = 0; i < party.length; i++) {
          if (party[i].hp !== 0 && i !== G.selectedPartySlot[b] && i !== G.selectedPartySlot[s2] && i !== G.aiSwitchedPartySlot[b] && i !== G.aiSwitchedPartySlot[s2]) break;
        }
      }
      G.aiSwitchedPartySlot[b] = i;
    }
    return { kind: "switch", slot: G.aiSwitchedPartySlot[b], reason };
  }
  const item = shouldUseItem(b);
  if (item) return { kind: "item", item };
  return { kind: "fight" };
}
