// Builds the state the Platinum Kaizo AI reads (state.ts) from the calculator's shared Scenario (src/ai/scenario.ts):
// both parties, who is out, the field, and what the AI has seen of the player's Pokémon.
//
// Assumptions where the Scenario doesn't say:
// - battleTurn is battleCtx->totalTurns as given (0 on the battle's first turn, 1 after), and turnsOut[b] (0 = came in
//   this turn; default: 0 on the first turn, else 1) sets fakeOutTurnNumber = totalTurns - turnsOut, which gives the
//   AI's "turns on the field" (LoadBattlerTurnCount) and "first turn out" (LoadIsFirstTurnInBattle, X items) answers;
// - the AI's memory (AIContext): abilityKnown → battlerAbilities, itemKnown → battlerHeldItems, seenMoves →
//   battlerMoves, for the player's battlers; nothing is remembered of the AI's own partner;
// - lastLanded / lastHitBy are battleCtx->moveHit / moveHitBattler, lastMoves movePrevByBattler;
// - two opposing trainers (trainerB) are a BATTLE_TYPE_TAG double battle, each trainer with its own party (party slots
//   0-2 and 3-5) and bag; a partner beside the player is BATTLE_TYPE_TRAINER_WITH_AI_PARTNER, the player's Pokémon
//   being slots 0-2 and the partner's 3-5;
// - one trainer in a double battle: both of its battlers have a copy of its bag (trainerItems[battler >> 1]);
// - a Choice item holder that has been out a turn is locked into its last move;
// - a Pokémon of a mixed-gender species with no gender given is male; friendship 255 unless given.

import type { Scenario, ScenarioMon, ScenarioSide } from "../../../ai/scenario.ts";
import { Rng } from "../../../ai/rng.ts";
import type { Status } from "../../../engine/battle.ts";
import {
  K, abilityIdOf, itemData, itemIdOf, k, moveData, moveIdOf, natureMods, species, speciesIdOf, speciesTypes, trainerAiFlags,
  trainerItems,
} from "./data.ts";
import {
  NO_SLOT, PARTY_SIZE, div, emptyBattleMon, emptyState, type BattleMon, type BattleState, type PartyMon, type Stats6,
} from "./state.ts";

export function statusBits(s: Status): number {
  switch (s) {
    case "slp": return 2; // two turns of sleep left
    case "psn": return K.MON_CONDITION_POISON;
    case "tox": return K.MON_CONDITION_TOXIC;
    case "brn": return K.MON_CONDITION_BURN;
    case "frz": return K.MON_CONDITION_FREEZE;
    case "par": return K.MON_CONDITION_PARALYSIS;
    default: return 0;
  }
}

/** Pokemon_CalcStats with the nature. */
export function calcStats(sp: string, level: number, ivs: Stats6, evs: Stats6, nature: string): Stats6 {
  const b = species[sp]?.baseStats ?? { hp: 1, atk: 1, def: 1, spa: 1, spd: 1, spe: 1 };
  const mods = natureMods(nature);
  const order = ["atk", "def", "spe", "spa", "spd"] as const;
  const stat = (key: (typeof order)[number]) => {
    let n = div((2 * b[key] + ivs[key] + div(evs[key], 4)) * level, 100) + 5;
    const m = mods[order.indexOf(key)];
    if (m === 1) n = div(n * 110, 100);
    else if (m === -1) n = div(n * 90, 100);
    return n;
  };
  const hp = sp === "SPECIES_SHEDINJA" ? 1 : div((2 * b.hp + ivs.hp + div(evs.hp, 4)) * level, 100) + level + 10;
  return { hp, atk: stat("atk"), def: stat("def"), spa: stat("spa"), spd: stat("spd"), spe: stat("spe") };
}

function genderOf(m: ScenarioMon): number {
  const r = species[m.species]?.genderRatio;
  if (r === null || r === undefined || r < 0) return K.GENDER_NONE;
  if (r <= 0) return K.GENDER_MALE;
  if (r >= 100) return K.GENDER_FEMALE;
  return m.gender === "F" ? K.GENDER_FEMALE : K.GENDER_MALE;
}

function toParty(m: ScenarioMon): PartyMon {
  const stats = calcStats(m.species, m.level, m.ivs, m.evs, m.nature);
  const moves = [0, 1, 2, 3].map((i) => moveIdOf(m.moves[i]));
  const maxPP = moves.map((mv) => (mv ? moveData(mv).pp : 0));
  const hp = Math.max(0, Math.min(m.hp, stats.hp));
  const [t1, t2] = speciesTypes(m.species);
  return {
    species: m.species, speciesId: speciesIdOf(m.species), level: m.level, hp, maxHP: stats.hp, stats, ivs: m.ivs, moves,
    pp: moves.map((mv, i) => (mv ? m.pp?.[i] ?? maxPP[i] : 0)), maxPP, ability: abilityIdOf(m.ability),
    heldItem: itemIdOf(m.item), status: hp > 0 ? statusBits(m.status) : 0, type1: t1, type2: t2, gender: genderOf(m),
    friendship: m.friendship ?? 255,
  };
}

const STAGE_KEYS = ["atk", "def", "spe", "spa", "spd", "acc", "eva"] as const; // statBoosts[1..7]

function toBattleMon(p: PartyMon, m: ScenarioMon): BattleMon {
  const b = emptyBattleMon();
  Object.assign(b, {
    species: p.species, speciesId: p.speciesId, moves: [...p.moves], ppCur: [...p.pp], attack: p.stats.atk,
    defense: p.stats.def, speed: p.stats.spe, spAttack: p.stats.spa, spDefense: p.stats.spd, ivs: p.ivs,
    ability: p.ability, heldItem: p.heldItem, type1: p.type1, type2: p.type2, curHP: p.hp, maxHP: p.maxHP, level: p.level,
    friendship: p.friendship, gender: p.gender, weight: species[p.species]?.weight ?? 0, status: p.status,
  });
  STAGE_KEYS.forEach((key, i) => (b.statBoosts[i + 1] = 6 + Math.max(-6, Math.min(6, m.stages?.[key] ?? 0))));
  return b;
}

function weatherBits(sc: Scenario): number {
  const temp = sc.weatherSource === "move";
  switch (sc.weather) {
    case "rain": return temp ? K.FIELD_CONDITION_RAINING_TEMP : K.FIELD_CONDITION_RAINING_PERM;
    case "sun": return temp ? K.FIELD_CONDITION_SUNNY_TEMP : K.FIELD_CONDITION_SUNNY_PERM;
    case "sand": return temp ? K.FIELD_CONDITION_SANDSTORM_TEMP : K.FIELD_CONDITION_SANDSTORM_PERM;
    case "hail": return temp ? K.FIELD_CONDITION_HAILING_TEMP : K.FIELD_CONDITION_HAILING_PERM;
    default: return 0;
  }
}

function sideBits(s: ScenarioSide["side"]): number {
  let b = 0;
  if (s.reflect) b |= K.SIDE_CONDITION_REFLECT;
  if (s.lightScreen) b |= K.SIDE_CONDITION_LIGHT_SCREEN;
  if (s.safeguard) b |= K.SIDE_CONDITION_SAFEGUARD;
  if (s.mist) b |= K.SIDE_CONDITION_MIST;
  if (s.spikes) b |= K.SIDE_CONDITION_SPIKES;
  if (s.toxicSpikes) b |= K.SIDE_CONDITION_TOXIC_SPIKES;
  if (s.stealthRock) b |= K.SIDE_CONDITION_STEALTH_ROCK;
  if (s.tailwind) b |= K.SIDE_CONDITION_TAILWIND_0;
  if (s.luckyChant) b |= K.SIDE_CONDITION_LUCKY_CHANT_0;
  return b;
}

const CHOICE = new Set([K.HOLD_EFFECT_CHOICE_ATK, K.HOLD_EFFECT_CHOICE_SPEED, K.HOLD_EFFECT_CHOICE_SPATK]);

/** A fresh state for one AI run. */
export function buildState(sc: Scenario): BattleState {
  const s = emptyState();
  s.rng = new Rng();
  const doubles = sc.doubles;
  const tag = !!sc.enemy.trainerB && !sc.player.partner;
  const aiPartner = !!sc.player.partner;
  s.battleType = k("BATTLE_TYPE_TRAINER") | (doubles ? k("BATTLE_TYPE_DOUBLES") : 0)
    | (tag ? k("BATTLE_TYPE_TAG") : 0) | (aiPartner ? k("BATTLE_TYPE_2vs2") | k("BATTLE_TYPE_AI") : 0);
  s.maxBattlers = doubles ? 4 : 2;
  s.totalTurns = sc.battleTurn ?? 1;

  const playerAll = sc.player.party.slice(0, PARTY_SIZE).map(toParty);
  const enemyAll = sc.enemy.party.slice(0, PARTY_SIZE).map(toParty);
  const splitPlayer = doubles && aiPartner;
  const splitEnemy = doubles && !!sc.enemy.trainerB;
  for (let b = 0; b < 4; b++) {
    const all = b & 1 ? enemyAll : playerAll;
    const split = b & 1 ? splitEnemy : splitPlayer;
    const base = split && b >= 2 ? 3 : 0;
    s.partyBase[b] = base;
    s.parties[b] = split ? all.slice(base, base + 3) : all;
  }

  for (let b = 0; b < s.maxBattlers; b++) {
    const side = b & 1 ? sc.enemy : sc.player;
    const idx = side.active[b >> 1];
    const local = idx === undefined ? -1 : idx - s.partyBase[b];
    const p = s.parties[b][local];
    if (idx === undefined || !p || p.hp === 0) {
      s.selectedPartySlot[b] = local >= 0 ? local : 0;
      continue;
    }
    s.selectedPartySlot[b] = local;
    s.battleMons[b] = toBattleMon(p, side.party[idx]);
  }
  // In singles battlers 2 and 3 don't exist; their party slot mirrors 0 and 1 (unused).
  if (!doubles) {
    s.selectedPartySlot[2] = s.selectedPartySlot[0];
    s.selectedPartySlot[3] = s.selectedPartySlot[1];
  }

  sc.knowledge.forEach((kn, slot) => {
    const b = slot * 2;
    if (b >= s.maxBattlers || s.battleMons[b].curHP === 0) return;
    const mon = s.battleMons[b];
    if (kn.abilityKnown) s.ai.battlerAbilities[b] = mon.ability & 0xff;
    if (kn.itemKnown) s.ai.battlerHeldItems[b] = mon.heldItem;
    kn.seenMoves.slice(0, 4).forEach((m, i) => (s.ai.battlerMoves[b][i] = moveIdOf(m)));
  });

  const itemsA = trainerItems(sc.enemy.trainer);
  const itemsB = sc.enemy.trainerB ? trainerItems(sc.enemy.trainerB) : itemsA;
  s.ai.trainerItems = [[0, 1, 2, 3].map((i) => itemsA[i] ?? 0), [0, 1, 2, 3].map((i) => itemsB[i] ?? 0)];
  s.ai.trainerItemCounts = [itemsA.length, itemsB.length];
  const flagsA = trainerAiFlags(sc.enemy.trainer);
  const flagsB = sc.enemy.trainerB ? trainerAiFlags(sc.enemy.trainerB) : flagsA;
  s.trainerAiMask = [0, flagsA, 0, flagsB];

  const none4 = () => ["MOVE_NONE", "MOVE_NONE", "MOVE_NONE", "MOVE_NONE"];
  const lastMoves = sc.lastMoves ?? none4();
  const turnsOut = sc.turnsOut ?? (s.totalTurns === 0 ? [0, 0, 0, 0] : [1, 1, 1, 1]);
  for (let b = 0; b < 4; b++) {
    s.movePrevByBattler[b] = moveIdOf(lastMoves[b]);
    s.moveHit[b] = moveIdOf(sc.lastLanded?.[b]);
    const hitBy = sc.lastHitBy?.[b];
    s.moveHitBattler[b] = hitBy === undefined || hitBy < 0 || hitBy > 3 ? 0xff : hitBy;
    const mon = s.battleMons[b];
    const e = mon.moveEffectsData;
    e.fakeOutTurnNumber = s.totalTurns - (turnsOut[b] ?? 1);
    e.slowStartTurnNumber = e.fakeOutTurnNumber;
    const enc = moveIdOf(sc.encored?.[b]);
    if (enc && mon.moves.includes(enc)) {
      e.encoredMove = enc;
      e.encoredTurns = 3;
    }
    const dis = moveIdOf(sc.disabled?.[b]);
    if (dis) {
      e.disabledMove = dis;
      e.disabledTurns = 4;
    }
    if (CHOICE.has(itemData(mon.heldItem).holdEffect) && (turnsOut[b] ?? 1) > 0 && mon.moves.includes(s.movePrevByBattler[b]))
      e.choiceLockedMove = s.movePrevByBattler[b];
  }

  s.sideConditionsMask = [sideBits(sc.player.side), sideBits(sc.enemy.side)];
  s.spikesLayers = [sc.player.side.spikes ?? 0, sc.enemy.side.spikes ?? 0];
  s.toxicSpikesLayers = [sc.player.side.toxicSpikes ?? 0, sc.enemy.side.toxicSpikes ?? 0];
  s.fieldConditionsMask = weatherBits(sc) | (sc.trickRoom ? K.FIELD_CONDITION_TRICK_ROOM_INIT : 0)
    | (sc.gravity ? K.FIELD_CONDITION_GRAVITY_INIT : 0);
  s.aiSwitchedPartySlot = [NO_SLOT, NO_SLOT, NO_SLOT, NO_SLOT];
  return s;
}
