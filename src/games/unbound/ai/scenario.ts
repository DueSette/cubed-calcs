// Builds the game state the Unbound AI reads (state.ts) from the calculator's shared Scenario: both parties, who is
// out, the field, and what the AI has seen of the player's Pokémon.

import type { Scenario, ScenarioMon, ScenarioSide } from "../../../ai/scenario.ts";
import { Rng } from "../../../ai/rng.ts";
import type { Status, WeatherKind, WeatherSource } from "../../../engine/battle.ts";
import {
  C, emptyBattlePokemon, emptyPokemon, emptyState, B_SIDE_PLAYER, B_SIDE_OPPONENT, PARTY_SIZE, RADICAL_RED, type BattlePokemon,
  type BattleState, type Pokemon, type SideTimer,
} from "./state.ts";
import { canon, gBaseStats, gBattleMoves, gTrainers, ItemId_GetHoldEffect, trainerData } from "./data.ts";
import { CalculateMonStats } from "./bridge_misc.ts";

const STAGE_KEYS = ["atk", "def", "spe", "spa", "spd", "acc", "eva"] as const; // statStages[STAT_ATK - 1 ..]

export function status1Bits(s: Status): number {
  switch (s) {
    case "slp": return 2; // two turns of sleep left
    case "psn": return C.STATUS1_POISON;
    case "tox": return C.STATUS1_TOXIC_POISON;
    case "brn": return C.STATUS1_BURN;
    case "frz": return C.STATUS1_FREEZE;
    case "par": return C.STATUS1_PARALYSIS;
    default: return 0;
  }
}

/** The trainer doc's difficulty as VAR_GAME_DIFFICULTY.
 * TODO(port): the mapping of Unbound's menu names onto CFRU's OPTIONS_*_DIFFICULTY values is a guess (Vanilla = Easy,
 * Difficult = Normal, Expert = Hard, Insane = Expert); trainers listed for every difficulty ("all") are run at Insane,
 * the calculator's default, since the Scenario doesn't say which difficulty the player picked. */
/** The trainer's own difficulty; a trainer shared by all difficulties takes the one picked on the page. */
export function gameDifficulty(trainer: string, picked?: string): number {
  const own = trainerData(trainer)?.difficulty;
  switch (own && own !== "all" ? own : picked) {
    case "vanilla": return C.OPTIONS_EASY_DIFFICULTY;
    case "difficult": return C.OPTIONS_NORMAL_DIFFICULTY;
    case "expert": return C.OPTIONS_HARD_DIFFICULTY;
    default: return C.OPTIONS_EXPERT_DIFFICULTY;
  }
}

/** A personality whose low bit picks the ability slot and whose low byte gives the gender. */
function personalityFor(m: ScenarioMon, abilityBit: number): number {
  const ratio = gBaseStats(m.species).genderRatio;
  if (ratio === C.MON_MALE || ratio === C.MON_FEMALE || ratio === C.MON_GENDERLESS) return abilityBit;
  // Mixed species: female if (personality & 0xFF) < ratio. With no gender given we assume male.
  return m.gender === "F" ? abilityBit : 0xfe | abilityBit;
}

function toPokemon(m: ScenarioMon): Pokemon {
  const mon = emptyPokemon();
  const base = gBaseStats(m.species);
  const ability = canon(m.ability);
  let abilityBit = 0;
  if (ability === canon(base.ability1)) abilityBit = 0;
  else if (ability === canon(base.ability2)) abilityBit = 1;
  else if (ability === canon(base.hiddenAbility)) mon.hiddenAbility = true;
  else {
    // An ability the species doesn't have (data quirks, scenarios built by hand): keep it while the species is the same.
    mon.forcedAbility = ability;
    mon.forcedAbilitySpecies = m.species;
  }
  mon.personality = personalityFor(m, abilityBit);
  mon.species = mon.backupSpecies = m.species;
  mon.item = m.item ?? "ITEM_NONE";
  mon.friendship = m.friendship ?? 255;
  mon.moves = [...m.moves.slice(0, 4).map((mv) => mv || "MOVE_NONE")];
  while (mon.moves.length < 4) mon.moves.push("MOVE_NONE");
  mon.pp = mon.moves.map((mv, i) => m.pp?.[i] ?? (mv === "MOVE_NONE" ? 0 : gBattleMoves(mv).pp));
  [mon.hpEv, mon.atkEv, mon.defEv, mon.spdEv, mon.spAtkEv, mon.spDefEv] = [m.evs.hp, m.evs.atk, m.evs.def, m.evs.spe, m.evs.spa, m.evs.spd];
  [mon.hpIV, mon.attackIV, mon.defenseIV, mon.speedIV, mon.spAttackIV, mon.spDefenseIV] = [m.ivs.hp, m.ivs.atk, m.ivs.def, m.ivs.spe, m.ivs.spa, m.ivs.spd];
  mon.level = m.level;
  mon.nature = m.nature;
  mon.hp = mon.maxHP = 0;
  CalculateMonStats(mon);
  mon.hp = Math.max(0, Math.min(m.hp, mon.maxHP));
  mon.condition = mon.hp > 0 ? status1Bits(m.status) : 0;
  return mon;
}

function toBattleMon(p: Pokemon, m: ScenarioMon): BattlePokemon {
  const b = emptyBattlePokemon();
  const base = gBaseStats(p.species);
  Object.assign(b, {
    species: p.species, attack: p.attack, defense: p.defense, speed: p.speed, spAttack: p.spAttack, spDefense: p.spDefense,
    moves: [...p.moves], hpIV: p.hpIV, attackIV: p.attackIV, defenseIV: p.defenseIV, speedIV: p.speedIV,
    spAttackIV: p.spAttackIV, spDefenseIV: p.spDefenseIV, altAbility: p.hiddenAbility, type3: "Blank",
    ability: canon(m.ability), type1: base.type1, type2: base.type2, pp: [...p.pp], hp: p.hp, level: p.level,
    friendship: p.friendship, maxHP: p.maxHP, item: p.item, personality: p.personality, status1: p.condition,
  });
  b.statStages = STAGE_KEYS.map((k) => 6 + Math.max(-6, Math.min(6, m.stages?.[k] ?? 0)));
  return b;
}

function weatherBits(w: WeatherKind, src: WeatherSource): number {
  const pick = (temp: number, perm: number, primal: number) => (src === "move" ? temp : src === "ability" ? perm : primal);
  switch (w) {
    case "rain": return pick(C.WEATHER_RAIN_TEMPORARY, C.WEATHER_RAIN_PERMANENT, C.WEATHER_RAIN_PRIMAL);
    case "sun": return pick(C.WEATHER_SUN_TEMPORARY, C.WEATHER_SUN_PERMANENT, C.WEATHER_SUN_PRIMAL);
    case "sand": return pick(C.WEATHER_SANDSTORM_TEMPORARY, C.WEATHER_SANDSTORM_PERMANENT, C.WEATHER_SANDSTORM_PRIMAL);
    case "hail": return src === "move" ? C.WEATHER_HAIL_TEMPORARY : C.WEATHER_HAIL_PERMANENT;
    case "strongWinds": return C.WEATHER_AIR_CURRENT_PRIMAL;
    default: return 0;
  }
}

/** Side status bits and timers. CFRU sets SIDE_STATUS_SPIKES for any entry hazard. Aurora Veil, Tailwind and Lucky
 * Chant live in gNewBS (set by the caller). */
function sideState(s: ScenarioSide["side"]): { bits: number; timer: SideTimer } {
  let bits = 0;
  const timer: SideTimer = {
    reflectTimer: 0, reflectBank: 0, lightscreenTimer: 0, lightscreenBank: 0, mistTimer: 0, mistBank: 0,
    safeguardTimer: 0, safeguardBank: 0, followmeTimer: 0, followmeTarget: 0, spikesAmount: 0, tspikesAmount: 0,
    srAmount: 0, stickyWeb: 0, steelsurge: 0, stickyWebBank: 0,
  };
  if (s.reflect) { bits |= C.SIDE_STATUS_REFLECT; timer.reflectTimer = 5; }
  if (s.lightScreen) { bits |= C.SIDE_STATUS_LIGHTSCREEN; timer.lightscreenTimer = 5; }
  if (s.safeguard) { bits |= C.SIDE_STATUS_SAFEGUARD; timer.safeguardTimer = 5; }
  if (s.mist) { bits |= C.SIDE_STATUS_MIST; timer.mistTimer = 5; }
  timer.spikesAmount = s.spikes ?? 0;
  timer.tspikesAmount = s.toxicSpikes ?? 0;
  timer.srAmount = s.stealthRock ? 1 : 0;
  timer.stickyWeb = s.stickyWeb ? 1 : 0;
  timer.steelsurge = s.steelsurge ? 1 : 0;
  if (timer.spikesAmount || timer.tspikesAmount || timer.srAmount || timer.stickyWeb || timer.steelsurge) bits |= C.SIDE_STATUS_SPIKES;
  return { bits, timer };
}

function party(side: ScenarioSide): Pokemon[] {
  const out = side.party.slice(0, PARTY_SIZE).map(toPokemon);
  while (out.length < PARTY_SIZE) out.push(emptyPokemon());
  return out;
}

/** A fresh state for one AI run (a new Rng each time). */
export function buildState(sc: Scenario): BattleState {
  const s = emptyState(new Rng());
  s.playerParty = party(sc.player);
  s.enemyParty = party(sc.enemy);
  s.battlersCount = sc.doubles ? 4 : 2;
  s.battleTypeFlags = C.BATTLE_TYPE_TRAINER | (sc.doubles ? C.BATTLE_TYPE_DOUBLE : 0)
    | (sc.enemy.trainerB ? C.BATTLE_TYPE_TWO_OPPONENTS : 0)
    | (sc.player.partner ? C.BATTLE_TYPE_INGAME_PARTNER | C.BATTLE_TYPE_MULTI : 0);
  s.trainerBattleOpponent_A = sc.enemy.trainer;
  s.trainerBattleOpponent_B = sc.enemy.trainerB ?? "";
  // Radical Red has no VAR_GAME_DIFFICULTY (its Normal / Hardcore modes are separate teams in the data): left unset.
  if (!RADICAL_RED()) s.vars[C.VAR_GAME_DIFFICULTY] = gameDifficulty(sc.enemy.trainer, sc.difficulty);
  if (sc.inverse) s.flags.add(C.FLAG_INVERSE);
  s.battleResults.battleTurnCounter = sc.battleTurn ?? 1; // 0 on the battle's first turn (the panel's "first turn out")

  // Battlers: 0 player left, 1 opponent left, 2 player right, 3 opponent right.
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

  // What the AI has seen of the player's battlers (it reads the real moves, ability and item anyway: REALLY_SMART_AI;
  // the recorded item matters for resist berries below Expert).
  sc.knowledge.forEach((k, slot) => {
    const b = slot * 2;
    if (b >= s.battlersCount || s.absentBattlerFlags & (1 << b)) return;
    const mon = s.battleMons[b];
    if (k.abilityKnown) s.battleHistory.abilities[b] = mon.ability;
    if (k.itemKnown) s.newBS.ai.itemEffects[b] = ItemId_GetHoldEffect(mon.item);
    k.seenMoves.slice(0, 4).forEach((m, i) => (s.battleHistory.usedMoves[b][i] = m));
  });
  const trainer = gTrainers(sc.enemy.trainer);
  s.battleHistory.trainerItems = [...trainer.items];
  s.battleHistory.itemsNo = trainer.items.filter((i) => i !== "ITEM_NONE").length;

  const turnsOut = sc.turnsOut ?? [1, 1, 1, 1];
  for (let b = 0; b < 4; b++) {
    const d = s.disableStructs[b];
    d.isFirstTurn = turnsOut[b] === 0 ? 2 : 0;
    const mon = s.battleMons[b];
    const enc = sc.encored?.[b];
    if (enc) {
      const pos = mon.moves.indexOf(enc);
      if (pos >= 0) {
        d.encoredMove = enc;
        d.encoredMovePos = pos;
        d.encoreTimer = d.encoreTimerStartValue = 3;
      }
    }
    const dis = sc.disabled?.[b];
    if (dis) {
      d.disabledMove = dis;
      d.disableTimer1 = d.disableTimer2 = 4;
    }
  }

  const sides = [sc.player.side, sc.enemy.side];
  for (const side of [B_SIDE_PLAYER, B_SIDE_OPPONENT]) {
    const { bits, timer } = sideState(sides[side]);
    s.sideStatuses[side] = bits;
    s.sideTimers[side] = timer;
    if (sides[side].auroraVeil) s.newBS.AuroraVeilTimers[side] = 5;
    if (sides[side].tailwind) s.newBS.TailwindTimers[side] = 4;
    if (sides[side].luckyChant) s.newBS.LuckyChantTimers[side] = 5;
  }

  s.battleWeather = weatherBits(sc.weather, sc.weatherSource);
  if (sc.weather !== "none" && sc.weatherSource === "move") s.wishFutureKnock.weatherDuration = 5;
  s.terrainType = { none: 0, electric: C.ELECTRIC_TERRAIN, grassy: C.GRASSY_TERRAIN, misty: C.MISTY_TERRAIN, psychic: C.PSYCHIC_TERRAIN }[sc.terrain];
  if (sc.terrain !== "none") s.newBS.TerrainTimer = 5;
  if (sc.trickRoom) s.newBS.TrickRoomTimer = 5;
  if (sc.gravity) s.newBS.GravityTimer = 5;

  const none4 = () => ["MOVE_NONE", "MOVE_NONE", "MOVE_NONE", "MOVE_NONE"];
  const lastMoves = sc.lastMoves ?? none4();
  s.lastUsedMoves = [...lastMoves];
  s.lastPrintedMoves = [...lastMoves];
  s.lastResultingMoves = [...lastMoves];
  s.lastLandedMoves = [...(sc.lastLanded ?? none4())];
  s.lastHitBy = [...(sc.lastHitBy ?? [0xff, 0xff, 0xff, 0xff])];
  return s;
}
