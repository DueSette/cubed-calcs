// Builds the state the Emerald Kaizo AI reads (state.ts) from the calculator's shared Scenario (src/ai/scenario.ts):
// both parties, who is out, the field, and what the AI has seen of the player's Pokémon.
//
// Assumptions where the Scenario doesn't say:
// - badges: `scenario.badges` (how many of the 8 the player has, in order) if given, else none. Badges 1, 5 and 7
//   raise the player's Attack, Defense and both Sp. stats by 10% in the damage formula, badge 3 Speed;
// - gCurrentMove (read by GetMostSuitableMonToSwitchInto's damage fallback): the last move of the player's battler
//   in front of the AI (lastMoves), else the AI's own, else MOVE_NONE;
// - a Choice Band holder that has been out a turn is locked into its last move;
// - a Pokémon of a mixed-gender species with no gender given is male.

import type { Scenario, ScenarioMon, ScenarioSide } from "../../../ai/scenario.ts";
import { Rng } from "../../../ai/rng.ts";
import type { Status, WeatherKind, WeatherSource } from "../../../engine/battle.ts";
import { K, gBattleMoves, holdEffectOf, natureMods, species, speciesAbilities, speciesTypes, trainerItems } from "./data.ts";
import {
  PARTY_SIZE, div, emptyBattleMon, emptyPartyMon, emptyState, type BattleMon, type BattleState, type PartyMon, type Stats6,
} from "./state.ts";

export type EkScenario = Scenario & { badges?: number };

export function status1Bits(s: Status): number {
  switch (s) {
    case "slp": return 2; // two turns of sleep left
    case "psn": return K.STATUS1_POISON;
    case "tox": return K.STATUS1_TOXIC_POISON;
    case "brn": return K.STATUS1_BURN;
    case "frz": return K.STATUS1_FREEZE;
    case "par": return K.STATUS1_PARALYSIS;
    default: return 0;
  }
}

/** CalculateMonStats with the nature (pokemon.c). */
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
  if (r === null || r === undefined) return K.MON_GENDERLESS;
  if (r <= 0) return K.MON_MALE;
  if (r >= 100) return K.MON_FEMALE;
  return m.gender === "F" ? K.MON_FEMALE : K.MON_MALE;
}

function fourMoves(list: string[]): string[] {
  const out = list.slice(0, 4).map((mv) => mv || "MOVE_NONE");
  while (out.length < 4) out.push("MOVE_NONE");
  return out;
}

function toParty(m: ScenarioMon): PartyMon {
  const stats = calcStats(m.species, m.level, m.ivs, m.evs, m.nature);
  const moves = fourMoves(m.moves);
  const [a0, a1] = speciesAbilities(m.species);
  const abilityNum = m.abilityNum ?? (m.ability && m.ability === a1 && m.ability !== a0 ? 1 : 0);
  const hp = Math.max(0, Math.min(m.hp, stats.hp));
  return {
    species: m.species, level: m.level, hp, maxHP: stats.hp, stats, moves,
    pp: moves.map((mv, i) => m.pp?.[i] ?? (mv === "MOVE_NONE" ? 0 : gBattleMoves(mv).pp)), abilityNum,
    ability: m.ability, item: m.item ?? "ITEM_NONE", status: hp > 0 ? status1Bits(m.status) : 0, gender: genderOf(m),
    friendship: m.friendship ?? 255,
  };
}

const STAGE_KEYS = ["atk", "def", "spe", "spa", "spd", "acc", "eva"] as const; // statStages[1..7]

function toBattleMon(p: PartyMon, m: ScenarioMon): BattleMon {
  const b = emptyBattleMon();
  Object.assign(b, {
    species: p.species, attack: p.stats.atk, defense: p.stats.def, speed: p.stats.spe, spAttack: p.stats.spa,
    spDefense: p.stats.spd, moves: [...p.moves], pp: [...p.pp], ability: p.ability, types: speciesTypes(p.species),
    hp: p.hp, maxHP: p.maxHP, level: p.level, item: p.item, status1: p.status, gender: p.gender, friendship: p.friendship,
  });
  STAGE_KEYS.forEach((k, i) => (b.statStages[i + 1] = 6 + Math.max(-6, Math.min(6, m.stages?.[k] ?? 0))));
  return b;
}

function weatherBits(w: WeatherKind, src: WeatherSource): number {
  const temp = src === "move";
  switch (w) {
    case "rain": return temp ? K.B_WEATHER_RAIN_TEMPORARY : K.B_WEATHER_RAIN_PERMANENT;
    case "sun": return temp ? K.B_WEATHER_SUN_TEMPORARY : K.B_WEATHER_SUN_PERMANENT;
    case "sand": return temp ? K.B_WEATHER_SANDSTORM_TEMPORARY : K.B_WEATHER_SANDSTORM_PERMANENT;
    case "hail": return K.B_WEATHER_HAIL_TEMPORARY;
    default: return 0;
  }
}

function sideBits(s: ScenarioSide["side"]): number {
  let b = 0;
  if (s.reflect) b |= K.SIDE_STATUS_REFLECT;
  if (s.lightScreen) b |= K.SIDE_STATUS_LIGHTSCREEN;
  if (s.safeguard) b |= K.SIDE_STATUS_SAFEGUARD;
  if (s.mist) b |= K.SIDE_STATUS_MIST;
  if (s.spikes) b |= K.SIDE_STATUS_SPIKES;
  return b;
}

function party(side: ScenarioSide): PartyMon[] {
  const out = side.party.slice(0, PARTY_SIZE).map(toParty);
  while (out.length < PARTY_SIZE) out.push(emptyPartyMon());
  return out;
}

/** A fresh state for one AI run. */
export function buildState(sc: EkScenario): BattleState {
  const s = emptyState();
  s.rng = new Rng();
  s.playerParty = party(sc.player);
  s.enemyParty = party(sc.enemy);
  s.battlersCount = sc.doubles ? 4 : 2;
  s.battleTypeFlags = K.BATTLE_TYPE_TRAINER | (sc.doubles ? K.BATTLE_TYPE_DOUBLE : 0)
    | (sc.enemy.trainerB ? K.BATTLE_TYPE_TWO_OPPONENTS : 0)
    | (sc.player.partner ? K.BATTLE_TYPE_INGAME_PARTNER | K.BATTLE_TYPE_MULTI : 0);
  s.trainerA = sc.enemy.trainer;
  s.trainerB = sc.enemy.trainerB ?? "";
  s.battleTurnCounter = sc.battleTurn ?? 1; // 0 on the battle's first turn (the panel's "first turn out")
  const badges = Math.max(0, Math.min(8, sc.badges ?? 0));
  for (let i = 0; i < 8; i++) s.badges[i] = i < badges;

  for (let b = 0; b < 4; b++) {
    const side = b & 1 ? sc.enemy : sc.player;
    const pty = b & 1 ? s.enemyParty : s.playerParty;
    const idx = side.active[b >> 1];
    if (b >= s.battlersCount || idx === undefined || !side.party[idx] || pty[idx].hp === 0) {
      if (b < s.battlersCount) s.absentBattlerFlags |= 1 << b;
      continue;
    }
    s.battlerPartyIndexes[b] = idx;
    s.battleMons[b] = toBattleMon(pty[idx], side.party[idx]);
  }

  sc.knowledge.forEach((k, slot) => {
    const b = slot * 2;
    if (b >= s.battlersCount || s.absentBattlerFlags & (1 << b)) return;
    const mon = s.battleMons[b];
    if (k.abilityKnown) s.history.abilities[b] = mon.ability;
    if (k.itemKnown) s.history.itemEffects[b] = holdEffectOf(mon.item);
    k.seenMoves.slice(0, 4).forEach((m, i) => (s.history.usedMoves[b][i] = m));
  });
  // BattleAI_HandleItemUseBeforeAISetup: opponent A's items, not with an in-game partner.
  if (!sc.player.partner) {
    const its = trainerItems(sc.enemy.trainer).filter((i) => i && i !== "ITEM_NONE");
    its.forEach((it, i) => (s.history.trainerItems[i] = it));
    s.history.itemsNo = its.length;
  }

  const turnsOut = sc.turnsOut ?? [1, 1, 1, 1];
  const none4 = () => ["MOVE_NONE", "MOVE_NONE", "MOVE_NONE", "MOVE_NONE"];
  const lastMoves = sc.lastMoves ?? none4();
  for (let b = 0; b < 4; b++) {
    const d = s.disableStructs[b];
    d.isFirstTurn = turnsOut[b] === 0 ? 2 : 0;
    const mon = s.battleMons[b];
    const enc = sc.encored?.[b];
    if (enc && mon.moves.includes(enc)) {
      d.encoredMove = enc;
      d.encoreTimer = 3;
    }
    const dis = sc.disabled?.[b];
    if (dis) d.disabledMove = dis;
    if (holdEffectOf(mon.item) === K.HOLD_EFFECT_CHOICE_BAND && turnsOut[b] > 0 && mon.moves.includes(lastMoves[b]))
      s.choicedMove[b] = lastMoves[b];
  }

  s.sideStatuses = [sideBits(sc.player.side), sideBits(sc.enemy.side)];
  s.mistTimers = [sc.player.side.mist ? 5 : 0, sc.enemy.side.mist ? 5 : 0];
  s.battleWeather = weatherBits(sc.weather, sc.weatherSource);
  s.lastMoves = [...lastMoves];
  s.lastLandedMoves = [...(sc.lastLanded ?? none4())];
  s.lastHitBy = [...(sc.lastHitBy ?? [0xff, 0xff, 0xff, 0xff])];
  s.currentMove = [lastMoves[0], lastMoves[1]].find((m) => m && m !== "MOVE_NONE") ?? "MOVE_NONE";
  return s;
}
