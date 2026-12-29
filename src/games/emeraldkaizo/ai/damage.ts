// The parts of vanilla Emerald's battle engine the AI calls, ported for the AI: CalculateBaseDamage (pokemon.c),
// AI_CalcDmg / TypeCalc / AI_TypeCalc (battle_script_commands.c), GetWhoStrikesFirst (battle_main.c) and
// CheckMoveLimitations (battle_util.c). The page's own damage engine (src/games/emeraldkaizo/engine) is separate; this
// follows the AI's calls exactly, quirks included (critMultiplier and dmgMultiplier are 1, gDynamicBasePower 0).

import {
  K, SCRIPTS, gBattleMoves, holdEffectOf, holdEffectParamOf, moveEffect, moveType, MOVE_TARGET_BOTH, moveTarget,
  TYPE_MYSTERY,
} from "./data.ts";
import { randomTurnBelow } from "./lazy.ts";
import { G, GET_BATTLER_SIDE, MAX_MON_MOVES, div, gBitTable, type BattleMon } from "./state.ts";

const TYPE_FORESIGHT = 0xfe;
const TYPE_ENDTABLE = 0xff;
const TYPE_MUL_NO_EFFECT = 0;
const TYPE_MUL_NOT_EFFECTIVE = 5;
const TYPE_MUL_SUPER_EFFECTIVE = 20;

export const MOVE_RESULT_MISSED = K.MOVE_RESULT_MISSED;
export const MOVE_RESULT_SUPER_EFFECTIVE = K.MOVE_RESULT_SUPER_EFFECTIVE;
export const MOVE_RESULT_NOT_VERY_EFFECTIVE = K.MOVE_RESULT_NOT_VERY_EFFECTIVE;
export const MOVE_RESULT_DOESNT_AFFECT_FOE = K.MOVE_RESULT_DOESNT_AFFECT_FOE;
const MOVE_RESULT_NO_EFFECT = K.MOVE_RESULT_MISSED | K.MOVE_RESULT_DOESNT_AFFECT_FOE | K.MOVE_RESULT_FAILED;

const STAT_STAGE_RATIOS: [number, number][] = [
  [10, 40], [10, 35], [10, 30], [10, 25], [10, 20], [10, 15], [10, 10],
  [15, 10], [20, 10], [25, 10], [30, 10], [35, 10], [40, 10],
];
export const applyStatMod = (stat: number, stage: number): number =>
  div(stat * STAT_STAGE_RATIOS[stage][0], STAT_STAGE_RATIOS[stage][1]);

export const IS_BATTLER_OF_TYPE = (b: number, type: number): boolean =>
  G.battleMons[b].types[0] === type || G.battleMons[b].types[1] === type;
const isPhysical = (type: number) => type < TYPE_MYSTERY;
const isSpecial = (type: number) => type > TYPE_MYSTERY;

/** ABILITYEFFECT_CHECK_ON_FIELD: a battler with HP has the ability (ABILITY_ON_FIELD, WEATHER_HAS_EFFECT). */
export function abilityOnField(ability: string): boolean {
  for (let i = 0; i < G.battlersCount; i++) if (G.battleMons[i].ability === ability && G.battleMons[i].hp !== 0) return true;
  return false;
}
/** ABILITYEFFECT_FIELD_SPORT's default case: any battler has the ability, fainted or not (ABILITY_ON_FIELD2,
 *  WEATHER_HAS_EFFECT2). */
export function abilityOnField2(ability: string): boolean {
  for (let i = 0; i < G.battlersCount; i++) if (G.battleMons[i].ability === ability) return true;
  return false;
}
/** ABILITYEFFECT_CHECK_OTHER_SIDE (ABILITY_ON_OPPOSING_FIELD): fainted battlers count too. */
export function abilityOnOpposingField(battler: number, ability: string): boolean {
  const side = GET_BATTLER_SIDE(battler);
  for (let i = 0; i < G.battlersCount; i++) if (GET_BATTLER_SIDE(i) !== side && G.battleMons[i].ability === ability) return true;
  return false;
}
const weatherHasEffect = () => !abilityOnField("ABILITY_CLOUD_NINE") && !abilityOnField("ABILITY_AIR_LOCK");
const weatherHasEffect2 = () => !abilityOnField2("ABILITY_CLOUD_NINE") && !abilityOnField2("ABILITY_AIR_LOCK");

/** CountAliveMonsInBattle(BATTLE_ALIVE_DEF_SIDE): battlers present on gBattlerTarget's side. */
function aliveOnTargetSide(): number {
  let n = 0;
  for (let i = 0; i < 4; i++) if (GET_BATTLER_SIDE(i) === GET_BATTLER_SIDE(G.battlerTarget) && !(G.absentBattlerFlags & gBitTable(i))) n++;
  return n;
}

/** sHoldEffectToType */
const HOLD_EFFECT_TO_TYPE: [number, number][] = [
  ["BUG", "BUG"], ["STEEL", "STEEL"], ["GROUND", "GROUND"], ["ROCK", "ROCK"], ["GRASS", "GRASS"], ["DARK", "DARK"],
  ["FIGHTING", "FIGHTING"], ["ELECTRIC", "ELECTRIC"], ["WATER", "WATER"], ["FLYING", "FLYING"], ["POISON", "POISON"],
  ["ICE", "ICE"], ["GHOST", "GHOST"], ["PSYCHIC", "PSYCHIC"], ["FIRE", "FIRE"], ["DRAGON", "DRAGON"], ["NORMAL", "NORMAL"],
].map(([h, t]) => [K[`HOLD_EFFECT_${h}_POWER`], K[`TYPE_${t}`]]);

const he = (name: string): number => K[name] ?? -1;

/** ShouldGetStatBadgeBoost: the player's side, with the badge. */
function badgeBoost(badge: number, battler: number): boolean {
  return GET_BATTLER_SIDE(battler) === 0 && G.badges[badge - 1];
}

/** CalculateBaseDamage (pokemon.c), with gCritMultiplier = 1 as every AI call sets it. */
export function CalculateBaseDamage(
  attacker: BattleMon, defender: BattleMon, move: string, sideStatus: number, powerOverride: number, typeOverride: number,
  battlerIdAtk: number, battlerIdDef: number,
): number {
  let damage = 0;
  let power = powerOverride ? powerOverride : gBattleMoves(move).power;
  const type = typeOverride ? typeOverride & 0x3f : moveType(move);
  // u16 stats
  let attack = attacker.attack;
  let defense = defender.defense;
  let spAttack = attacker.spAttack;
  let spDefense = defender.spDefense;
  const atkHold = holdEffectOf(attacker.item);
  const atkParam = holdEffectParamOf(attacker.item);
  const defHold = holdEffectOf(defender.item);

  if (attacker.ability === "ABILITY_HUGE_POWER" || attacker.ability === "ABILITY_PURE_POWER") attack *= 2;

  if (badgeBoost(1, battlerIdAtk)) attack = div(110 * attack, 100);
  if (badgeBoost(5, battlerIdDef)) defense = div(110 * defense, 100);
  if (badgeBoost(7, battlerIdAtk)) spAttack = div(110 * spAttack, 100);
  if (badgeBoost(7, battlerIdDef)) spDefense = div(110 * spDefense, 100);
  attack &= 0xffff; defense &= 0xffff; spAttack &= 0xffff; spDefense &= 0xffff;

  for (const [h, t] of HOLD_EFFECT_TO_TYPE) {
    if (atkHold === h && type === t) {
      if (isPhysical(type)) attack = div(attack * (atkParam + 100), 100) & 0xffff;
      else spAttack = div(spAttack * (atkParam + 100), 100) & 0xffff;
      break;
    }
  }

  if (atkHold === he("HOLD_EFFECT_CHOICE_BAND")) attack = div(150 * attack, 100) & 0xffff;
  // BATTLE_TYPE_FRONTIER is never set here.
  if (atkHold === he("HOLD_EFFECT_SOUL_DEW") && (attacker.species === "SPECIES_LATIAS" || attacker.species === "SPECIES_LATIOS"))
    spAttack = div(150 * spAttack, 100) & 0xffff;
  if (defHold === he("HOLD_EFFECT_SOUL_DEW") && (defender.species === "SPECIES_LATIAS" || defender.species === "SPECIES_LATIOS"))
    spDefense = div(150 * spDefense, 100) & 0xffff;
  if (atkHold === he("HOLD_EFFECT_DEEP_SEA_TOOTH") && attacker.species === "SPECIES_CLAMPERL") spAttack = (spAttack * 2) & 0xffff;
  if (defHold === he("HOLD_EFFECT_DEEP_SEA_SCALE") && defender.species === "SPECIES_CLAMPERL") spDefense = (spDefense * 2) & 0xffff;
  if (atkHold === he("HOLD_EFFECT_LIGHT_BALL") && attacker.species === "SPECIES_PIKACHU") spAttack = (spAttack * 2) & 0xffff;
  if (defHold === he("HOLD_EFFECT_METAL_POWDER") && defender.species === "SPECIES_DITTO") defense = (defense * 2) & 0xffff;
  if (atkHold === he("HOLD_EFFECT_THICK_CLUB") && (attacker.species === "SPECIES_CUBONE" || attacker.species === "SPECIES_MAROWAK"))
    attack = (attack * 2) & 0xffff;

  if (defender.ability === "ABILITY_THICK_FAT" && (type === K.TYPE_FIRE || type === K.TYPE_ICE)) spAttack = div(spAttack, 2);
  if (attacker.ability === "ABILITY_HUSTLE") attack = div(150 * attack, 100) & 0xffff;
  if (attacker.ability === "ABILITY_PLUS" && abilityOnField2("ABILITY_MINUS")) spAttack = div(150 * spAttack, 100) & 0xffff;
  if (attacker.ability === "ABILITY_MINUS" && abilityOnField2("ABILITY_PLUS")) spAttack = div(150 * spAttack, 100) & 0xffff;
  if (attacker.ability === "ABILITY_GUTS" && attacker.status1) attack = div(150 * attack, 100) & 0xffff;
  if (defender.ability === "ABILITY_MARVEL_SCALE" && defender.status1) defense = div(150 * defense, 100) & 0xffff;
  if (type === K.TYPE_ELECTRIC && G.statuses3.some((s, i) => i < G.battlersCount && s & K.STATUS3_MUDSPORT)) power = div(power, 2);
  if (type === K.TYPE_FIRE && G.statuses3.some((s, i) => i < G.battlersCount && s & K.STATUS3_WATERSPORT)) power = div(power, 2);
  const third = div(attacker.maxHP, 3);
  if (type === K.TYPE_GRASS && attacker.ability === "ABILITY_OVERGROW" && attacker.hp <= third) power = div(150 * power, 100);
  if (type === K.TYPE_FIRE && attacker.ability === "ABILITY_BLAZE" && attacker.hp <= third) power = div(150 * power, 100);
  if (type === K.TYPE_WATER && attacker.ability === "ABILITY_TORRENT" && attacker.hp <= third) power = div(150 * power, 100);
  if (type === K.TYPE_BUG && attacker.ability === "ABILITY_SWARM" && attacker.hp <= third) power = div(150 * power, 100);
  power &= 0xffff; // gBattleMovePower is a u16

  // Reads gCurrentMove, not `move` (they're the same in every AI call but one, see GetMostSuitableMonToSwitchInto).
  if (moveEffect(G.currentMove) === K.EFFECT_EXPLOSION) defense = div(defense, 2);

  const doubles = (G.battleTypeFlags & K.BATTLE_TYPE_DOUBLE) !== 0;
  if (isPhysical(type)) {
    damage = applyStatMod(attack, attacker.statStages[K.STAT_ATK]);
    damage = damage * power;
    damage *= div(2 * attacker.level, 5) + 2;
    const helper = applyStatMod(defense, defender.statStages[K.STAT_DEF]);
    damage = div(damage, helper);
    damage = div(damage, 50);
    if (attacker.status1 & K.STATUS1_BURN && attacker.ability !== "ABILITY_GUTS") damage = div(damage, 2);
    if (sideStatus & K.SIDE_STATUS_REFLECT) {
      if (doubles && aliveOnTargetSide() === 2) damage = 2 * div(damage, 3);
      else damage = div(damage, 2);
    }
    if (doubles && moveTarget(move) === MOVE_TARGET_BOTH && aliveOnTargetSide() === 2) damage = div(damage, 2);
    if (damage === 0) damage = 1;
  }

  if (type === TYPE_MYSTERY) damage = 0;

  if (isSpecial(type)) {
    damage = applyStatMod(spAttack, attacker.statStages[K.STAT_SPATK]);
    damage = damage * power;
    damage *= div(2 * attacker.level, 5) + 2;
    const helper = applyStatMod(spDefense, defender.statStages[K.STAT_SPDEF]);
    damage = div(damage, helper);
    damage = div(damage, 50);
    if (sideStatus & K.SIDE_STATUS_LIGHTSCREEN) {
      if (doubles && aliveOnTargetSide() === 2) damage = 2 * div(damage, 3);
      else damage = div(damage, 2);
    }
    if (doubles && moveTarget(move) === MOVE_TARGET_BOTH && aliveOnTargetSide() === 2) damage = div(damage, 2);
    if (weatherHasEffect2()) {
      // Only rain from a move (B_WEATHER_RAIN_TEMPORARY) changes Fire and Water damage: Drizzle's rain doesn't.
      if (G.battleWeather & K.B_WEATHER_RAIN_TEMPORARY) {
        if (type === K.TYPE_FIRE) damage = div(damage, 2);
        else if (type === K.TYPE_WATER) damage = div(15 * damage, 10);
      }
      if (G.battleWeather & (K.B_WEATHER_RAIN | K.B_WEATHER_SANDSTORM | K.B_WEATHER_HAIL) && G.currentMove === "MOVE_SOLAR_BEAM")
        damage = div(damage, 2);
      if (G.battleWeather & K.B_WEATHER_SUN) {
        if (type === K.TYPE_FIRE) damage = div(15 * damage, 10);
        else if (type === K.TYPE_WATER) damage = div(damage, 2);
      }
    }
    if (G.flashFire[battlerIdAtk] && type === K.TYPE_FIRE) damage = div(15 * damage, 10);
  }
  return damage + 2;
}

/** AI_CalcDmg: gBattleMoveDamage for gCurrentMove (gDynamicBasePower, crit and dmgMultiplier as the AI leaves them). */
export function AI_CalcDmg(attacker: number, defender: number): void {
  const sideStatus = G.sideStatuses[GET_BATTLER_SIDE(defender)];
  let dmg = CalculateBaseDamage(G.battleMons[attacker], G.battleMons[defender], G.currentMove, sideStatus, 0, 0, attacker, defender);
  if (G.statuses3[attacker] & K.STATUS3_CHARGED_UP && moveType(G.currentMove) === K.TYPE_ELECTRIC) dmg *= 2;
  if (G.helpingHand[attacker]) dmg = div(dmg * 15, 10);
  G.battleMoveDamage = dmg;
}

/** The type table entries for an attacking type, in order, up to the Foresight marker (or past it). */
const TE = SCRIPTS.typeEffectiveness;

/** ModulateDmgByType2: scales gBattleMoveDamage and updates the flags. */
function modulate2(multiplier: number, move: string, flags: number): number {
  G.battleMoveDamage = div(G.battleMoveDamage * multiplier, 10);
  if (G.battleMoveDamage === 0 && multiplier !== 0) G.battleMoveDamage = 1;
  const power = gBattleMoves(move).power;
  switch (multiplier) {
    case TYPE_MUL_NO_EFFECT:
      flags |= MOVE_RESULT_DOESNT_AFFECT_FOE;
      flags &= ~MOVE_RESULT_NOT_VERY_EFFECTIVE;
      flags &= ~MOVE_RESULT_SUPER_EFFECTIVE;
      break;
    case TYPE_MUL_NOT_EFFECTIVE:
      if (power && !(flags & MOVE_RESULT_NO_EFFECT)) {
        if (flags & MOVE_RESULT_SUPER_EFFECTIVE) flags &= ~MOVE_RESULT_SUPER_EFFECTIVE;
        else flags |= MOVE_RESULT_NOT_VERY_EFFECTIVE;
      }
      break;
    case TYPE_MUL_SUPER_EFFECTIVE:
      if (power && !(flags & MOVE_RESULT_NO_EFFECT)) {
        if (flags & MOVE_RESULT_NOT_VERY_EFFECTIVE) flags &= ~MOVE_RESULT_NOT_VERY_EFFECTIVE;
        else flags |= MOVE_RESULT_SUPER_EFFECTIVE;
      }
      break;
  }
  return flags & 0xff;
}

/** Charging turn of a two-turn move (AttacksThisTurn): never at AI time (HITMARKER_CHARGING is clear), so 2. */
const attacksThisTurn = (): number => 2;

/**
 * TypeCalc: STAB and type effectiveness on gBattleMoveDamage, returning the move result flags. It doesn't set
 * gMoveResultFlags, which the AI commands read afterwards (they always find it 0: the "dual non-immunity" glitch).
 */
export function TypeCalc(move: string, attacker: number, defender: number): number {
  let flags = 0;
  if (move === "MOVE_STRUGGLE") return 0;
  const type = moveType(move);
  if (IS_BATTLER_OF_TYPE(attacker, type)) {
    G.battleMoveDamage = G.battleMoveDamage * 15;
    G.battleMoveDamage = div(G.battleMoveDamage, 10);
  }
  const def = G.battleMons[defender];
  if (def.ability === "ABILITY_LEVITATE" && type === K.TYPE_GROUND) {
    flags |= MOVE_RESULT_MISSED | MOVE_RESULT_DOESNT_AFFECT_FOE;
  } else {
    for (let i = 0; TE[i] !== TYPE_ENDTABLE; i += 3) {
      if (TE[i] === TYPE_FORESIGHT) {
        if (def.status2 & K.STATUS2_FORESIGHT) break;
        continue;
      }
      if (TE[i] === type) {
        if (TE[i + 1] === def.types[0]) flags = modulate2(TE[i + 2], move, flags);
        if (TE[i + 1] === def.types[1] && def.types[0] !== def.types[1]) flags = modulate2(TE[i + 2], move, flags);
      }
    }
  }
  if (
    def.ability === "ABILITY_WONDER_GUARD" && !(flags & MOVE_RESULT_MISSED) && attacksThisTurn() === 2
    && (!(flags & MOVE_RESULT_SUPER_EFFECTIVE)
      || (flags & (MOVE_RESULT_SUPER_EFFECTIVE | MOVE_RESULT_NOT_VERY_EFFECTIVE)) === (MOVE_RESULT_SUPER_EFFECTIVE | MOVE_RESULT_NOT_VERY_EFFECTIVE))
    && gBattleMoves(move).power
  ) {
    flags |= MOVE_RESULT_MISSED;
  }
  return flags;
}

/** AI_TypeCalc: effectiveness against a species' types and an ability (ignores Foresight). */
export function AI_TypeCalc(move: string, types: [number, number], targetAbility: string): number {
  let flags = 0;
  if (move === "MOVE_STRUGGLE") return 0;
  const type = moveType(move);
  const [type1, type2] = types;
  if (targetAbility === "ABILITY_LEVITATE" && type === K.TYPE_GROUND) {
    flags = MOVE_RESULT_MISSED | MOVE_RESULT_DOESNT_AFFECT_FOE;
  } else {
    for (let i = 0; TE[i] !== TYPE_ENDTABLE; i += 3) {
      if (TE[i] === TYPE_FORESIGHT) continue;
      if (TE[i] === type) {
        if (TE[i + 1] === type1) flags = modulate2(TE[i + 2], move, flags);
        if (TE[i + 1] === type2 && type1 !== type2) flags = modulate2(TE[i + 2], move, flags);
      }
    }
  }
  if (
    targetAbility === "ABILITY_WONDER_GUARD"
    && (!(flags & MOVE_RESULT_SUPER_EFFECTIVE)
      || (flags & (MOVE_RESULT_SUPER_EFFECTIVE | MOVE_RESULT_NOT_VERY_EFFECTIVE)) === (MOVE_RESULT_SUPER_EFFECTIVE | MOVE_RESULT_NOT_VERY_EFFECTIVE))
    && gBattleMoves(move).power
  ) {
    flags |= MOVE_RESULT_DOESNT_AFFECT_FOE;
  }
  return flags;
}

/** ModulateByTypeEffectiveness (battle_ai_switch_items.c): a u8 multiplier, ×10. */
export function modulateByTypeEffectiveness(atkType: number, defType1: number, defType2: number, v: number): number {
  for (let i = 0; TE[i] !== TYPE_ENDTABLE; i += 3) {
    if (TE[i] === TYPE_FORESIGHT) continue;
    if (TE[i] === atkType) {
      if (TE[i + 1] === defType1) v = div(v * TE[i + 2], 10) & 0xff;
      if (TE[i + 1] === defType2 && defType1 !== defType2) v = div(v * TE[i + 2], 10) & 0xff;
    }
  }
  return v;
}

// ---------- Turn order ----------

function speedOf(b: number): number {
  const mon = G.battleMons[b];
  let mult = 1;
  if (weatherHasEffect()) {
    if ((mon.ability === "ABILITY_SWIFT_SWIM" && G.battleWeather & K.B_WEATHER_RAIN)
      || (mon.ability === "ABILITY_CHLOROPHYLL" && G.battleWeather & K.B_WEATHER_SUN)) mult = 2;
  }
  const st = mon.statStages[K.STAT_SPEED];
  let speed = div(mon.speed * mult * STAT_STAGE_RATIOS[st][0], STAT_STAGE_RATIOS[st][1]);
  const hold = holdEffectOf(mon.item);
  const param = holdEffectParamOf(mon.item);
  if (G.badges[2] && GET_BATTLER_SIDE(b) === 0) speed = div(speed * 110, 100);
  if (hold === he("HOLD_EFFECT_MACHO_BRACE")) speed = div(speed, 2);
  if (mon.status1 & K.STATUS1_PARALYSIS) speed = div(speed, 4);
  // gRandomTurnNumber is drawn once per turn: both battlers' Quick Claws read the same number.
  if (hold === he("HOLD_EFFECT_QUICK_CLAW") && randomTurnBelow(div(0xffff * param, 100))) speed = 0xffffffff;
  return speed;
}

/**
 * GetWhoStrikesFirst(battler1, battler2, TRUE): 0 = battler1 first, 1 = battler2 first, and on a speed tie half the
 * time 2 (neither, as the game's Random() & 1 branch returns it) and otherwise 0.
 */
export function GetWhoStrikesFirst(b1: number, b2: number): number {
  const s1 = speedOf(b1);
  const s2 = speedOf(b2);
  // With chosen moves ignored both "moves" are MOVE_NONE, priority 0.
  if (s1 === s2 && G.rng.chance(0.5)) return 2;
  if (s1 < s2) return 1;
  return 0;
}

// ---------- Move limitations ----------

/** GetImprisonedMovesCount: an opposing battler under Imprison knows the move. */
function imprisoned(battler: number, move: string): boolean {
  const side = GET_BATTLER_SIDE(battler);
  for (let i = 0; i < G.battlersCount; i++) {
    if (GET_BATTLER_SIDE(i) === side || !(G.statuses3[i] & K.STATUS3_IMPRISONED_OTHERS)) continue;
    if (G.battleMons[i].moves.includes(move)) return true;
  }
  return false;
}

/** CheckMoveLimitations(battler, unusable, MOVE_LIMITATIONS_ALL) */
export function CheckMoveLimitations(battler: number, unusable: number): number {
  const mon = G.battleMons[battler];
  const d = G.disableStructs[battler];
  const hold = holdEffectOf(mon.item);
  const choiced = G.choicedMove[battler];
  for (let i = 0; i < MAX_MON_MOVES; i++) {
    const m = mon.moves[i];
    if (m === "MOVE_NONE") unusable |= gBitTable(i);
    if (mon.pp[i] === 0) unusable |= gBitTable(i);
    if (m === d.disabledMove) unusable |= gBitTable(i);
    if (m === G.lastMoves[battler] && mon.status2 & K.STATUS2_TORMENT) unusable |= gBitTable(i);
    if (d.tauntTimer && gBattleMoves(m).power === 0) unusable |= gBitTable(i);
    if (imprisoned(battler, m)) unusable |= gBitTable(i);
    if (d.encoreTimer && d.encoredMove !== m) unusable |= gBitTable(i);
    if (hold === he("HOLD_EFFECT_CHOICE_BAND") && choiced !== "MOVE_NONE" && choiced !== m) unusable |= gBitTable(i);
  }
  return unusable;
}
