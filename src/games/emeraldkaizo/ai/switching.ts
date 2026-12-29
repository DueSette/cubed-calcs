// The AI's switch and item decisions (battle_ai_switch_items.c): ShouldSwitch and its checks,
// GetMostSuitableMonToSwitchInto, ShouldUseItem, AI_TrySwitchOrUseItem, and OpponentHandleChoosePokemon
// (battle_controller_opponent.c). Our own code: the rules are the game's.
//
// Vanilla quirks kept:
// - GetMostSuitableMonToSwitchInto first looks for the party Pokémon whose types take the MOST damage from the
//   opponent's types (applying a single-typed opponent's type twice), and keeps it if it has a super-effective move;
// - its fallback "most damage" pass computes the damage of gCurrentMove (whatever move was used last, not the party
//   Pokémon's) by the Pokémon on the field, only typed by each party move, and keeps the best in a u8 (so 256+ wraps);
// - in doubles it picks one opposing battler at random to judge against (the player's side only);
// - ABILITY_ON_OPPOSING_FIELD counts fainted battlers; Arena Trap traps Flying types and Levitate too;
// - GetAI_ItemType takes the item number as a u8.

import { K, gBattleMoves, itemEffects, speciesAbilities, speciesTypes } from "./data.ts";
import {
  AI_CalcDmg, AI_TypeCalc, IS_BATTLER_OF_TYPE, MOVE_RESULT_DOESNT_AFFECT_FOE, MOVE_RESULT_NOT_VERY_EFFECTIVE,
  MOVE_RESULT_SUPER_EFFECTIVE, TypeCalc, abilityOnField2, abilityOnOpposingField, modulateByTypeEffectiveness,
} from "./damage.ts";
import {
  BATTLE_OPPOSITE, BIT_FLANK, G, GET_BATTLER_SIDE, MAX_MON_MOVES, PARTY_SIZE, gBitTable, type PartyMon,
} from "./state.ts";

export type Action = { action: "switch"; partyIndex: number } | { action: "item"; item: string } | { action: "move" };

const B_FLANK_LEFT = 0;
const doubles = () => (G.battleTypeFlags & K.BATTLE_TYPE_DOUBLE) !== 0;
const partyOf = (b: number): PartyMon[] => (GET_BATTLER_SIDE(b) === 0 ? G.playerParty : G.enemyParty);
const usable = (p: PartyMon | undefined) => !!p && p.hp !== 0 && p.species !== "SPECIES_NONE" && p.species !== "SPECIES_EGG";
/** P(Random() % n == 0) */
const modZero = (n: number) => (Math.floor(65536 / n) + (65536 % n > 0 ? 1 : 0)) / 65536;

/** The party slots this battler's trainer owns. */
function partyRange(b: number): [number, number] {
  if (G.battleTypeFlags & K.BATTLE_TYPE_TWO_OPPONENTS) return (b & BIT_FLANK) === B_FLANK_LEFT ? [0, 3] : [3, 6];
  return [0, PARTY_SIZE];
}
/** battlerIn1 / battlerIn2: the battler and its partner (itself when there is none). */
function battlersIn(b: number): [number, number] {
  if (!doubles()) return [b, b];
  const partner = b ^ BIT_FLANK;
  return [b, G.absentBattlerFlags & gBitTable(partner) ? b : partner];
}
/** The ability a party Pokémon has (from its ability slot). */
const partyAbility = (p: PartyMon): string => speciesAbilities(p.species)[p.abilityNum !== 0 ? 1 : 0];

function ShouldSwitchIfPerishSong(): boolean {
  const a = G.activeBattler;
  if (G.statuses3[a] & K.STATUS3_PERISH_SONG && G.disableStructs[a].perishSongTimer === 0) {
    G.AI_monToSwitchIntoId[a] = PARTY_SIZE;
    return true;
  }
  return false;
}

function ShouldSwitchIfWonderGuard(): boolean {
  if (doubles()) return false;
  const a = G.activeBattler;
  const oppMon = G.battleMons[BATTLE_OPPOSITE(a)];
  if (oppMon.ability !== "ABILITY_WONDER_GUARD") return false;
  const oppTypes = speciesTypes(oppMon.species);
  for (const move of G.battleMons[a].moves) {
    if (move === "MOVE_NONE") continue;
    if (AI_TypeCalc(move, oppTypes, oppMon.ability) & MOVE_RESULT_SUPER_EFFECTIVE) return false;
  }
  const [first, last] = partyRange(a);
  const party = partyOf(a);
  for (let i = first; i < last; i++) {
    if (!usable(party[i]) || i === G.battlerPartyIndexes[a]) continue;
    for (const move of party[i].moves) {
      if (move === "MOVE_NONE") continue;
      if (AI_TypeCalc(move, oppTypes, oppMon.ability) & MOVE_RESULT_SUPER_EFFECTIVE && G.rng.below(3, 2)) {
        G.AI_monToSwitchIntoId[a] = i;
        return true;
      }
    }
  }
  return false;
}

function HasSuperEffectiveMoveAgainstOpponents(noRng: boolean): boolean {
  const a = G.activeBattler;
  const oppPos = BATTLE_OPPOSITE(a);
  for (const opp of doubles() ? [oppPos, oppPos ^ BIT_FLANK] : [oppPos]) {
    if (G.absentBattlerFlags & gBitTable(opp)) continue;
    const oppMon = G.battleMons[opp];
    const types = speciesTypes(oppMon.species);
    for (const move of G.battleMons[a].moves) {
      if (move === "MOVE_NONE") continue;
      if (AI_TypeCalc(move, types, oppMon.ability) & MOVE_RESULT_SUPER_EFFECTIVE) {
        if (noRng) return true;
        if (!G.rng.chance(modZero(10))) return true; // Random() % 10 != 0
      }
    }
  }
  return false;
}

function FindMonThatAbsorbsOpponentsMove(): boolean {
  const a = G.activeBattler;
  if (HasSuperEffectiveMoveAgainstOpponents(true) && !G.rng.chance(modZero(3))) return false; // Random() % 3 != 0
  const last = G.lastLandedMoves[a];
  if (last === "MOVE_NONE" || last === "MOVE_UNAVAILABLE" || gBattleMoves(last).power === 0) return false;
  const [in1, in2] = battlersIn(a);
  const type = gBattleMoves(last).type;
  const absorbing = type === "Fire" ? "ABILITY_FLASH_FIRE" : type === "Water" ? "ABILITY_WATER_ABSORB" : type === "Electric" ? "ABILITY_VOLT_ABSORB" : null;
  if (!absorbing) return false;
  if (G.battleMons[a].ability === absorbing) return false;
  const [first, lastId] = partyRange(a);
  const party = partyOf(a);
  for (let i = first; i < lastId; i++) {
    if (!usable(party[i])) continue;
    if (i === G.battlerPartyIndexes[in1] || i === G.battlerPartyIndexes[in2]) continue;
    if (i === G.monToSwitchIntoId[in1] || i === G.monToSwitchIntoId[in2]) continue;
    if (partyAbility(party[i]) === absorbing && G.rng.chance(0.5)) {
      G.AI_monToSwitchIntoId[a] = i;
      return true;
    }
  }
  return false;
}

function ShouldSwitchIfNaturalCure(): boolean {
  const a = G.activeBattler;
  const mon = G.battleMons[a];
  if (!(mon.status1 & K.STATUS1_SLEEP)) return false;
  if (mon.ability !== "ABILITY_NATURAL_CURE") return false;
  if (mon.hp < Math.floor(mon.maxHP / 2)) return false;
  const last = G.lastLandedMoves[a];
  if ((last === "MOVE_NONE" || last === "MOVE_UNAVAILABLE") && G.rng.chance(0.5)) {
    G.AI_monToSwitchIntoId[a] = PARTY_SIZE;
    return true;
  } else if (gBattleMoves(last).power === 0 && G.rng.chance(0.5)) {
    G.AI_monToSwitchIntoId[a] = PARTY_SIZE;
    return true;
  }
  if (FindMonWithFlagsAndSuperEffective(MOVE_RESULT_DOESNT_AFFECT_FOE, 1)) return true;
  if (FindMonWithFlagsAndSuperEffective(MOVE_RESULT_NOT_VERY_EFFECTIVE, 1)) return true;
  if (G.rng.chance(0.5)) {
    G.AI_monToSwitchIntoId[a] = PARTY_SIZE;
    return true;
  }
  return false;
}

function AreStatsRaised(): boolean {
  let buffed = 0;
  for (const st of G.battleMons[G.activeBattler].statStages) if (st > 6) buffed += st - 6;
  return buffed > 3;
}

function FindMonWithFlagsAndSuperEffective(flags: number, moduloPercent: number): boolean {
  const a = G.activeBattler;
  const last = G.lastLandedMoves[a];
  if (last === "MOVE_NONE" || last === "MOVE_UNAVAILABLE") return false;
  if (G.lastHitBy[a] === 0xff) return false;
  if (gBattleMoves(last).power === 0) return false;
  const [in1, in2] = battlersIn(a);
  const [first, lastId] = partyRange(a);
  const party = partyOf(a);
  for (let i = first; i < lastId; i++) {
    if (!usable(party[i])) continue;
    if (i === G.battlerPartyIndexes[in1] || i === G.battlerPartyIndexes[in2]) continue;
    if (i === G.monToSwitchIntoId[in1] || i === G.monToSwitchIntoId[in2]) continue;
    const p = party[i];
    if (AI_TypeCalc(last, speciesTypes(p.species), partyAbility(p)) & flags) {
      const hitter = G.battleMons[G.lastHitBy[a]];
      for (const move of p.moves) {
        if (move === "MOVE_NONE") continue;
        if (AI_TypeCalc(move, speciesTypes(hitter.species), hitter.ability) & MOVE_RESULT_SUPER_EFFECTIVE
          && (moduloPercent === 1 || G.rng.chance(modZero(moduloPercent)))) {
          G.AI_monToSwitchIntoId[a] = i;
          return true;
        }
      }
    }
  }
  return false;
}

function ShouldSwitch(): boolean {
  const a = G.activeBattler;
  const mon = G.battleMons[a];
  if (mon.status2 & (K.STATUS2_WRAPPED | K.STATUS2_ESCAPE_PREVENTION)) return false;
  if (G.statuses3[a] & K.STATUS3_ROOTED) return false;
  if (abilityOnOpposingField(a, "ABILITY_SHADOW_TAG")) return false;
  if (abilityOnOpposingField(a, "ABILITY_ARENA_TRAP")) return false; // no Flying / Levitate check
  if (abilityOnField2("ABILITY_MAGNET_PULL") && IS_BATTLER_OF_TYPE(a, K.TYPE_STEEL)) return false;

  const [in1, in2] = battlersIn(a);
  const [first, last] = partyRange(a);
  const party = partyOf(a);
  let available = 0;
  for (let i = first; i < last; i++) {
    if (!usable(party[i])) continue;
    if (i === G.battlerPartyIndexes[in1] || i === G.battlerPartyIndexes[in2]) continue;
    if (i === G.monToSwitchIntoId[in1] || i === G.monToSwitchIntoId[in2]) continue;
    available++;
  }
  if (available === 0) return false;
  if (ShouldSwitchIfPerishSong()) return true;
  if (ShouldSwitchIfWonderGuard()) return true;
  if (FindMonThatAbsorbsOpponentsMove()) return true;
  if (ShouldSwitchIfNaturalCure()) return true;
  if (HasSuperEffectiveMoveAgainstOpponents(false)) return false;
  if (AreStatsRaised()) return false;
  if (FindMonWithFlagsAndSuperEffective(MOVE_RESULT_DOESNT_AFFECT_FOE, 2) || FindMonWithFlagsAndSuperEffective(MOVE_RESULT_NOT_VERY_EFFECTIVE, 3))
    return true;
  return false;
}

/** GetMostSuitableMonToSwitchInto: a party index, or PARTY_SIZE when there is none. */
export function GetMostSuitableMonToSwitchInto(): number {
  const a = G.activeBattler;
  if (G.monToSwitchIntoId[a] !== PARTY_SIZE) return G.monToSwitchIntoId[a];
  const [in1, in2] = battlersIn(a);
  let opp: number;
  if (doubles()) {
    // UB in the game: only the player's side is considered.
    opp = G.rng.chance(0.5) ? BIT_FLANK : 0; // Random() & BIT_FLANK
    if (G.absentBattlerFlags & gBitTable(opp)) opp ^= BIT_FLANK;
  } else {
    opp = BATTLE_OPPOSITE(a);
  }
  const [first, last] = partyRange(a);
  const party = partyOf(a);
  const oppMon = G.battleMons[opp];
  const valid = (i: number) =>
    !!party[i] && party[i].species !== "SPECIES_NONE" && party[i].hp !== 0
    && G.battlerPartyIndexes[in1] !== i && G.battlerPartyIndexes[in2] !== i
    && i !== G.monToSwitchIntoId[in1] && i !== G.monToSwitchIntoId[in2];

  let invalid = 0;
  while (invalid !== (1 << PARTY_SIZE) - 1) {
    let bestDmg = 0; // TYPE_MUL_NO_EFFECT
    let bestMon = PARTY_SIZE;
    for (let i = first; i < last; i++) {
      if (valid(i) && !(gBitTable(i) & invalid)) {
        const [t1, t2] = speciesTypes(party[i].species);
        let typeDmg = 10;
        typeDmg = modulateByTypeEffectiveness(oppMon.types[0], t1, t2, typeDmg);
        typeDmg = modulateByTypeEffectiveness(oppMon.types[1], t1, t2, typeDmg);
        // The type that takes the most damage wins.
        if (bestDmg < typeDmg) {
          bestDmg = typeDmg;
          bestMon = i;
        }
      } else {
        invalid |= gBitTable(i);
      }
    }
    if (bestMon !== PARTY_SIZE) {
      const hasSE = party[bestMon].moves.some((m) => m !== "MOVE_NONE" && TypeCalc(m, a, opp) & MOVE_RESULT_SUPER_EFFECTIVE);
      if (hasSE) return bestMon;
      invalid |= gBitTable(bestMon);
    } else {
      invalid = (1 << PARTY_SIZE) - 1;
    }
  }

  // The "most damage" fallback. bestDmg is a u8; AI_CalcDmg computes gCurrentMove's damage by the battler on the
  // field, and TypeCalc then applies the party move's type (STAB from the battler on the field).
  let bestDmg = 0;
  let bestMon = PARTY_SIZE;
  for (let i = first; i < last; i++) {
    if (!valid(i)) continue;
    for (let j = 0; j < MAX_MON_MOVES; j++) {
      const move = party[i].moves[j];
      G.battleMoveDamage = 0;
      if (move !== "MOVE_NONE" && gBattleMoves(move).power !== 1) {
        AI_CalcDmg(a, opp);
        TypeCalc(move, a, opp);
      }
      if (bestDmg < G.battleMoveDamage) {
        bestDmg = G.battleMoveDamage & 0xff;
        bestMon = i;
      }
    }
  }
  return bestMon;
}

const AI_ITEM_FULL_RESTORE = 1;
const AI_ITEM_HEAL_HP = 2;
const AI_ITEM_CURE_CONDITION = 3;
const AI_ITEM_X_STAT = 4;
const AI_ITEM_GUARD_SPEC = 5;
const AI_ITEM_NOT_RECOGNIZABLE = 6;

function GetAI_ItemType(item: string, eff: number[]): number {
  // The item number is taken as a u8; ITEM_FULL_RESTORE is below 256.
  if (item === "ITEM_FULL_RESTORE") return AI_ITEM_FULL_RESTORE;
  if (eff[4] & K.ITEM4_HEAL_HP) return AI_ITEM_HEAL_HP;
  if (eff[3] & K.ITEM3_STATUS_ALL) return AI_ITEM_CURE_CONDITION;
  if (eff[0] & (K.ITEM0_DIRE_HIT | K.ITEM0_X_ATTACK) || eff[1] !== 0 || eff[2] !== 0) return AI_ITEM_X_STAT;
  if (eff[3] & K.ITEM3_GUARD_SPEC) return AI_ITEM_GUARD_SPEC;
  return AI_ITEM_NOT_RECOGNIZABLE;
}

/** GetItemEffectParamOffset(item, 4, ITEM4_HEAL_HP): the byte holding the HP amount, 0 when there is none.
 *  Parameters follow byte 5 in bit order; field 4's EV_HP and EV_ATK come before HEAL_HP. */
function healParamOffset(eff: number[]): number {
  if (!(eff[4] & K.ITEM4_HEAL_HP)) return 0;
  let offset = 6;
  if (eff[4] & K.ITEM4_EV_HP) offset++;
  if (eff[4] & K.ITEM4_EV_ATK) offset++;
  return offset;
}

function ShouldUseItem(): boolean {
  const a = G.activeBattler;
  if (G.battleTypeFlags & K.BATTLE_TYPE_INGAME_PARTNER && a === 2) return false; // B_POSITION_PLAYER_RIGHT
  const party = partyOf(a);
  let validMons = 0;
  for (let i = 0; i < PARTY_SIZE; i++) if (usable(party[i])) validMons++;
  const mon = G.battleMons[a];
  const h = G.history;
  for (let i = 0; i < 4; i++) {
    if (i !== 0 && validMons > h.itemsNo - i + 1) continue;
    const item = h.trainerItems[i];
    if (!item || item === "ITEM_NONE") continue;
    const eff = itemEffects(item);
    if (!eff) continue;
    let shouldUse = false;
    switch (GetAI_ItemType(item, eff)) {
      case AI_ITEM_FULL_RESTORE:
        if (mon.hp >= Math.floor(mon.maxHP / 4)) break;
        if (mon.hp === 0) break;
        shouldUse = true;
        break;
      case AI_ITEM_HEAL_HP: {
        const off = healParamOffset(eff);
        if (off === 0) break;
        if (mon.hp === 0) break;
        if (mon.hp < Math.floor(mon.maxHP / 4) || mon.maxHP - mon.hp > (eff[off] ?? 0)) shouldUse = true;
        break;
      }
      case AI_ITEM_CURE_CONDITION:
        if (eff[3] & K.ITEM3_SLEEP && mon.status1 & K.STATUS1_SLEEP) shouldUse = true;
        if (eff[3] & K.ITEM3_POISON && mon.status1 & (K.STATUS1_POISON | K.STATUS1_TOXIC_POISON)) shouldUse = true;
        if (eff[3] & K.ITEM3_BURN && mon.status1 & K.STATUS1_BURN) shouldUse = true;
        if (eff[3] & K.ITEM3_FREEZE && mon.status1 & K.STATUS1_FREEZE) shouldUse = true;
        if (eff[3] & K.ITEM3_PARALYSIS && mon.status1 & K.STATUS1_PARALYSIS) shouldUse = true;
        if (eff[3] & K.ITEM3_CONFUSION && mon.status2 & K.STATUS2_CONFUSION) shouldUse = true;
        break;
      case AI_ITEM_X_STAT:
        if (G.disableStructs[a].isFirstTurn === 0) break;
        shouldUse = true;
        break;
      case AI_ITEM_GUARD_SPEC:
        if (G.disableStructs[a].isFirstTurn !== 0 && G.mistTimers[GET_BATTLER_SIDE(a)] === 0) shouldUse = true;
        break;
      case AI_ITEM_NOT_RECOGNIZABLE:
        return false;
    }
    if (shouldUse) {
      G.chosenItem[a >> 1] = item;
      h.trainerItems[i] = "ITEM_NONE";
      return true;
    }
  }
  return false;
}

/** AI_TrySwitchOrUseItem: the action the AI picks before choosing a move. */
export function AI_TrySwitchOrUseItem(): Action {
  const a = G.activeBattler;
  if (G.battleTypeFlags & K.BATTLE_TYPE_TRAINER) {
    if (ShouldSwitch()) {
      if (G.AI_monToSwitchIntoId[a] === PARTY_SIZE) {
        let id = GetMostSuitableMonToSwitchInto();
        if (id === PARTY_SIZE) {
          const [in1, in2] = doubles() ? [a, a ^ BIT_FLANK] : [a, a];
          const [first, last] = partyRange(a);
          const party = partyOf(a);
          for (id = first; id < last; id++) {
            if (!party[id] || party[id].hp === 0) continue;
            if (id === G.battlerPartyIndexes[in1] || id === G.battlerPartyIndexes[in2]) continue;
            if (id === G.monToSwitchIntoId[in1] || id === G.monToSwitchIntoId[in2]) continue;
            break;
          }
        }
        G.AI_monToSwitchIntoId[a] = id;
      }
      G.monToSwitchIntoId[a] = G.AI_monToSwitchIntoId[a];
      return { action: "switch", partyIndex: G.AI_monToSwitchIntoId[a] };
    } else if (ShouldUseItem()) {
      return { action: "item", item: G.chosenItem[a >> 1] };
    }
  }
  return { action: "move" };
}

/** OpponentHandleChoosePokemon: who comes in when the battler's Pokémon faints. */
export function OpponentHandleChoosePokemon(): number {
  const a = G.activeBattler;
  let id: number;
  if (G.AI_monToSwitchIntoId[a] === PARTY_SIZE) {
    id = GetMostSuitableMonToSwitchInto();
    if (id === PARTY_SIZE) {
      const [b1, b2] = doubles() ? [1, 3] : [1, 1];
      let first = 0;
      let last = PARTY_SIZE;
      if (G.battleTypeFlags & K.BATTLE_TYPE_TWO_OPPONENTS) [first, last] = a === 1 ? [0, 3] : [3, 6];
      for (id = first; id < last; id++) {
        if (G.enemyParty[id] && G.enemyParty[id].hp !== 0 && id !== G.battlerPartyIndexes[b1] && id !== G.battlerPartyIndexes[b2]) break;
      }
    }
  } else {
    id = G.AI_monToSwitchIntoId[a];
    G.AI_monToSwitchIntoId[a] = PARTY_SIZE;
  }
  G.monToSwitchIntoId[a] = id;
  return id;
}
