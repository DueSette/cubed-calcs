// Emerald Kaizo's damage formula: vanilla Pokémon Emerald's, as in pret's pokeemerald (EK 1.1 @ 967905d changes nothing
// in the battle code: no UPDATE1_1 / BUG_FIXES blocks there, and pret's BUGFIX is off, so the vanilla bugs stay).
// Ported from CalculateBaseDamage (pokemon.c) and the battle script commands around it (battle_script_commands.c):
// critcalc, damagecalc, typecalc / typecalc2, adjustnormaldamage / adjustsetdamage, the power commands (Flail, Rollout,
// Fury Cutter, Return, Magnitude, Hidden Power, Eruption, Low Kick, Weather Ball, Spit Up, Beat Up...) and the
// battle scripts that set sDMG_MULTIPLIER (data/battle_scripts_1.s). Speed: GetWhoStrikesFirst (battle_main.c).
// Our own code: the rules are the game's, the code is not copied.
//
// The order the game works in:
//   base = CalculateBaseDamage + 2 (stats, items, abilities, burn, screens, spread halving, weather, Flash Fire)
//   × crit (2) × sDMG_MULTIPLIER (Facade, Revenge, Pursuit, Weather Ball, Stomp, Gust, Surf on Dive...)
//   × 2 Charge × 1.5 Helping Hand → STAB ×1.5 → each type-chart entry in table order (rounded down each time,
//   at least 1) → the random roll 85–100% last.
//
// Vanilla bugs and quirks kept (pret's BUGFIX is not defined in EK):
// - Light Ball doubles only Sp. Atk; Pikachu's physical moves get nothing.
// - Physical/special follows the move's type; Hidden Power and Weather Ball take their new type's side.
// - Charge doubles only moves whose listed type is Electric (not Hidden Power / Weather Ball turned Electric).
// - Plus / Minus look at every battler on the field, the foes included.
// - Explosion / Self-Destruct halve the target's Defense (and spread moves are only halved for MOVE_TARGET_BOTH:
//   Earthquake, Surf, Explosion and other moves that also hit the partner take no doubles cut).
// - Struggle skips the type step entirely: no STAB, and it hits Ghosts.
// - A crit ignores the attacker's lowered and the target's raised stages, and screens; nothing else.
// - Beat Up is typeless (no STAB, no type chart, Wonder Guard can't stop it) and uses base stats.
// - Future Sight / Doom Desire are typeless; Doom Desire is physical (Steel), so Reflect and Attack count.
// - Facade doubles but the burn still halves it.

import type { Battle, Battler, Field, MoveContext } from "../../../engine/battle.ts";
import type { DamageResult } from "../../../engine/damage.ts";
import {
  applyStage, badgesOf, div, holdOf, isOfType, isPhysicalType, isSpecialType, moveOf, present, speciesOf, stageOf,
  TYPE_POWER, TYPES, typeSteps, weatherOf, STAT_STAGE_RATIOS,
} from "./common.ts";

export type { DamageResult };

/** sCriticalHitChance: 1 in N per stage. */
const CRIT_ODDS = [16, 8, 4, 3, 2];
/** setmultihitcounter 0: Random() & 3 → 2 or 3 hits, else (Random() & 3) + 2 → 2, 3, 4 or 5. */
const MULTI_HIT_ODDS = [
  { count: 2, chance: 3 / 8 }, { count: 3, chance: 3 / 8 }, { count: 4, chance: 1 / 8 }, { count: 5, chance: 1 / 8 },
];
/** sFlailHpScaleToPowerTable: HP out of 48 → power. */
const FLAIL = [[1, 200], [4, 150], [9, 100], [16, 80], [32, 40], [48, 20]];
/** sWeightToDamageTable: below this weight (hectograms) → power; 120 above them all. */
const LOW_KICK = [[100, 20], [250, 40], [500, 60], [1000, 80], [2000, 100]];
/** sSoundMovesTable (battle_util.c). EK put Flash Cannon in Metal Sound's slot, so Soundproof blocks Flash Cannon. */
export const SOUND_MOVES = new Set([
  "MOVE_GROWL", "MOVE_ROAR", "MOVE_SING", "MOVE_SUPERSONIC", "MOVE_SCREECH", "MOVE_SNORE", "MOVE_UPROAR",
  "MOVE_FLASH_CANNON", "MOVE_METAL_SOUND", "MOVE_GRASS_WHISTLE", "MOVE_HYPER_VOICE",
]);

const MAX_FRIENDSHIP = 255;

/** Cmd_hiddenpowercalc: type and power from the IVs' low bits. */
export function hiddenPower(ivs: Battler["ivs"]): { type: string; power: number } {
  const iv = ivs ?? { hp: 31, atk: 31, def: 31, spe: 31, spa: 31, spd: 31 };
  const bit = (v: number, n: number) => (v >> n) & 1;
  const order = [iv.hp, iv.atk, iv.def, iv.spe, iv.spa, iv.spd];
  const powerBits = order.reduce((t, v, i) => t | (bit(v, 1) << i), 0);
  const typeBits = order.reduce((t, v, i) => t | (bit(v, 0) << i), 0);
  // 18 types less Normal and Mystery: +1 skips Normal, and Mystery (9) is stepped over.
  let t = div(15 * typeBits, 63) + 1;
  if (t >= 9) t++;
  return { type: TYPES[t], power: div(40 * powerBits, 63) + 30 };
}

/** The 16 rolls of ApplyRandomDmgMultiplier: dmg × (100 - Random() % 16) / 100, at least 1 (0 stays 0). */
const randomRolls = (dmg: number): number[] =>
  Array.from({ length: 16 }, (_, i) => (dmg === 0 ? 0 : Math.max(1, div(dmg * (85 + i), 100))));

export function calculateDamage(battle: Battle, moveId: string, ctx: MoveContext = {}): DamageResult {
  const { field, attacker: atk, defender: def } = battle;
  const move = moveOf(moveId);
  const isCrit = !!ctx.isCrit;
  const empty = (extra: Partial<DamageResult>): DamageResult => ({
    rolls: [], moveType: move?.type ?? "Normal", effectiveness: 1, basePower: 0, attack: 0, defense: 0, isCrit, critChance: 0, ...extra,
  });
  if (!move) return empty({ note: "Unknown move." });
  if (move.power === 0) return empty({ note: "Status move: no damage." });

  const alive = (b?: Battler) => (b && b.hp > 0 ? b : undefined);
  const atkAlly = field.doubles ? alive(battle.attackerAlly) : undefined;
  const defAlly = field.doubles ? alive(battle.defenderAlly) : undefined;
  const everyone = present([atk, def, atkAlly, defAlly]);
  const effect = move.effect;
  const formulaOnly = !!ctx.formulaOnly;
  const atkHold = holdOf(atk);
  const defHold = holdOf(def);
  const weather = weatherOf(field, everyone);

  // ---------- Moves whose hits each run the formula with a different power: add the hits up ----------

  if (!formulaOnly && effect === "EFFECT_TRIPLE_KICK" && ctx.tripleKickPower === undefined) {
    // 10, 20, 30 power; each hit checks accuracy again and a miss ends the move.
    const n = ctx.hitCount && ctx.hitCount >= 1 && ctx.hitCount <= 3 ? ctx.hitCount : 3;
    const each = [1, 2, 3].slice(0, n).map((k) => calculateDamage(battle, moveId, { ...ctx, tripleKickPower: 10 * k }));
    const first = each[0];
    if (!first.rolls.length) return first;
    const a = (move.accuracy || 100) / 100;
    return {
      ...first,
      rolls: first.rolls.map((_, i) => each.reduce((t, r) => t + r.rolls[i], 0)),
      basePower: each[n - 1].basePower,
      tripleKick: {
        count: n, powers: each.map((r) => r.basePower),
        perHit: each.map((r) => [r.rolls[0], r.rolls[r.rolls.length - 1]] as [number, number]),
        odds: [1 - a, a * (1 - a), a * a], sure: false,
      },
      note: undefined,
    };
  }

  // ---------- Move type (GET_MOVE_TYPE: gBattleStruct->dynamicMoveType, else the listed type) ----------
  let moveType = move.type;
  let power = move.power;
  if (!formulaOnly) {
    if (effect === "EFFECT_HIDDEN_POWER") {
      const hp = hiddenPower(atk.ivs);
      moveType = hp.type;
      power = hp.power;
    } else if (effect === "EFFECT_WEATHER_BALL") {
      if (weather === "rain") moveType = "Water";
      else if (weather === "sand") moveType = "Rock";
      else if (weather === "sun") moveType = "Fire";
      else if (weather === "hail") moveType = "Ice";
    }
  }

  // ---------- Blocked before any damage ----------
  if (!formulaOnly) {
    if (def.ability === "ABILITY_SOUNDPROOF" && SOUND_MOVES.has(moveId))
      return empty({ moveType, effectiveness: 0, note: "Soundproof blocks it." });
    // ABILITYEFFECT_ABSORBING
    if ((def.ability === "ABILITY_VOLT_ABSORB" && moveType === "Electric") || (def.ability === "ABILITY_WATER_ABSORB" && moveType === "Water"))
      return empty({ moveType, effectiveness: 0, note: "Absorbed by the target's ability (heals a quarter of its max HP)." });
    if (def.ability === "ABILITY_FLASH_FIRE" && moveType === "Fire" && def.status !== "frz")
      return empty({ moveType, effectiveness: 0, note: "Flash Fire takes it (and powers up its Fire moves)." });
    if (effect === "EFFECT_DREAM_EATER" && def.status !== "slp")
      return empty({ moveType, effectiveness: 0, note: "Fails: the target is not asleep." });
    if (effect === "EFFECT_SNORE" && atk.status !== "slp")
      return empty({ moveType, effectiveness: 0, note: "Fails: the user is not asleep." });
  }

  // ---------- Type step (typecalc), worked out once: STAB, Levitate, the chart, Wonder Guard ----------
  const steps = typeSteps(moveType, def);
  const levitated = def.ability === "ABILITY_LEVITATE" && moveType === "Ground";
  const effectiveness = steps.reduce((e, m) => (e * m) / 10, 1);
  /** ModulateDmgByType's result flags: super effective / not very effective cancel each other out. */
  const flags = (() => {
    let se = false, nve = false, none = false;
    for (const m of steps) {
      if (m === 0) { none = true; se = false; nve = false; }
      else if (m === 5 && !none) { if (se) se = false; else nve = true; }
      else if (m === 20 && !none) { if (nve) nve = false; else se = true; }
    }
    return { se, nve, none };
  })();
  const wonderGuarded = def.ability === "ABILITY_WONDER_GUARD" && !flags.se && move.power > 0;
  /** Why the type step stops the move, if it does. */
  const typeBlock = (): string | undefined => {
    if (levitated) return "Levitate: Ground moves miss.";
    if (flags.none) return "Doesn't affect the target.";
    if (wonderGuarded) return "Wonder Guard: only super-effective moves hit.";
    return undefined;
  };
  /** STAB, then each type-chart entry (Cmd_typecalc). */
  const applyType = (dmg: number): number => {
    if (isOfType(atk, moveType)) dmg = div(dmg * 15, 10);
    for (const m of steps) {
      dmg = div(dmg * m, 10);
      if (dmg === 0 && m !== 0) dmg = 1;
    }
    return dmg;
  };

  // ---------- Focus Band (the only "hang on" in Gen 3: Sturdy only stops one-hit KO moves) ----------
  const survival: Partial<DamageResult> = {};
  if (defHold.effect === "HOLD_EFFECT_FOCUS_BAND") survival.focusBand = defHold.param || 10;

  // ---------- Fixed damage: typecalc still runs (immunities, Levitate, Wonder Guard), the formula doesn't ----------
  const fixed = (rolls: number[], note: string, extra: Partial<DamageResult> = {}): DamageResult => ({
    rolls, moveType, effectiveness: 1, basePower: 0, attack: 0, defense: 0, isCrit: false, critChance: 0,
    fixed: true, note, ...survival, ...extra,
  });
  /** typecalc2 (Counter, Mirror Coat): the listed type; an immunity or Wonder Guard stops it, the damage stays. */
  const returned = (what: string): DamageResult => {
    const block = typeBlock();
    if (block) return empty({ moveType, effectiveness: 0, note: block });
    return ctx.damageTaken
      ? fixed([ctx.damageTaken * 2], `Twice the ${what}damage the user took.`)
      : empty({ moveType, note: `Returns twice the ${what}damage the user took: enter that damage.` });
  };
  if (!formulaOnly) {
    const setDamage = (dmg: number, note: string, extra: Partial<DamageResult> = {}): DamageResult => {
      const block = typeBlock();
      if (block) return empty({ moveType, effectiveness: 0, note: block });
      return fixed([dmg], note, extra);
    };
    switch (effect) {
      case "EFFECT_LEVEL_DAMAGE":
        return setDamage(atk.level, "Damage equals the user's level.");
      case "EFFECT_SONICBOOM":
        return setDamage(20, "Always 20 damage.");
      case "EFFECT_DRAGON_RAGE":
        return setDamage(40, "Always 40 damage.");
      case "EFFECT_PSYWAVE": {
        // Random() % 16 redrawn until it's 0..10: level × (50, 60 ... 150) / 100, 11 equally likely values.
        const block = typeBlock();
        if (block) return empty({ moveType, effectiveness: 0, note: block });
        return fixed(Array.from({ length: 11 }, (_, r) => div(atk.level * (r * 10 + 50), 100)),
          "50–150% of the user's level in steps of 10% (11 equally likely values).");
      }
      case "EFFECT_SUPER_FANG":
        return setDamage(Math.max(1, div(def.hp, 2)), "Half the target's current HP.");
      case "EFFECT_ENDEAVOR":
        if (def.hp <= atk.hp) return empty({ moveType, note: "Fails: the target's HP is not higher than the user's." });
        return setDamage(def.hp - atk.hp, "Brings the target down to the user's HP.");
      case "EFFECT_COUNTER":
        return returned("physical ");
      case "EFFECT_MIRROR_COAT":
        return returned("special ");
      case "EFFECT_BIDE":
        return ctx.damageTaken
          ? fixed([ctx.damageTaken * 2], "Twice the damage the user took while biding.")
          : empty({ moveType, note: "Returns twice the damage the user took over two turns: enter that damage." });
      case "EFFECT_OHKO": {
        const block = typeBlock();
        if (block) return empty({ moveType, effectiveness: 0, note: block });
        if (def.ability === "ABILITY_STURDY") return empty({ moveType, note: "Sturdy blocks one-hit KO moves." });
        if (atk.level < def.level) return empty({ moveType, note: "Fails: the target is a higher level." });
        // Lands if Random() % 100 + 1 < accuracy + level difference.
        const odds = move.accuracy + atk.level - def.level;
        return fixed([def.hp], "One-hit KO (Focus Band can still leave it at 1 HP).", { hitChance: Math.min(100, Math.max(0, odds - 1)) / 100 });
      }
    }
  }

  // ---------- Crit (Cmd_critcalc) ----------
  const critStage =
    2 * (atk.focusEnergy ? 1 : 0) +
    (["EFFECT_HIGH_CRITICAL", "EFFECT_SKY_ATTACK", "EFFECT_BLAZE_KICK", "EFFECT_POISON_TAIL"].includes(effect) ? 1 : 0) +
    (atkHold.effect === "HOLD_EFFECT_SCOPE_LENS" ? 1 : 0) +
    (atkHold.effect === "HOLD_EFFECT_LUCKY_PUNCH" && atk.species === "SPECIES_CHANSEY" ? 2 : 0) +
    (atkHold.effect === "HOLD_EFFECT_STICK" && atk.species === "SPECIES_FARFETCHD" ? 2 : 0);
  const critChance = def.ability === "ABILITY_BATTLE_ARMOR" || def.ability === "ABILITY_SHELL_ARMOR"
    ? 0 : 1 / CRIT_ODDS[Math.min(4, critStage)];
  const crit = isCrit && critChance > 0;

  // ---------- Power and sDMG_MULTIPLIER ----------
  let dmgMultiplier = 1;
  const notes: string[] = [];
  if (ctx.fixedBasePower) power = ctx.fixedBasePower;
  else if (ctx.tripleKickPower !== undefined) power = ctx.tripleKickPower;
  else if (!formulaOnly) {
    switch (effect) {
      case "EFFECT_FLAIL": {
        let frac = div(atk.hp * 48, atk.stats.hp); // GetScaledHPFraction
        if (frac === 0 && atk.hp > 0) frac = 1;
        power = (FLAIL.find(([t]) => frac <= t) ?? FLAIL[FLAIL.length - 1])[1];
        break;
      }
      case "EFFECT_ERUPTION":
        power = Math.max(1, div(atk.hp * move.power, atk.stats.hp));
        break;
      case "EFFECT_RETURN":
        power = div(10 * (atk.friendship ?? MAX_FRIENDSHIP), 25);
        break;
      case "EFFECT_FRUSTRATION":
        power = div(10 * (MAX_FRIENDSHIP - (atk.friendship ?? MAX_FRIENDSHIP)), 25);
        break;
      case "EFFECT_MAGNITUDE":
        power = ctx.magnitudePower ?? 70;
        if (ctx.magnitudePower === undefined) notes.push("Magnitude 7 (70 power) assumed; 10–150 power at random.");
        break;
      case "EFFECT_PRESENT":
        power = ctx.presentPower ?? 40;
        if (ctx.presentPower === undefined) notes.push("40 power assumed (40/80/120 power or a heal, at random).");
        break;
      case "EFFECT_ROLLOUT": {
        const hit = Math.max(1, Math.min(5, ctx.rolloutHit ?? 1));
        power = move.power * 2 ** (hit - 1) * (atk.defenseCurl ? 2 : 1);
        break;
      }
      case "EFFECT_FURY_CUTTER": {
        const n = Math.max(1, Math.min(5, ctx.furyCutterCount ?? 1));
        power = move.power * 2 ** (n - 1);
        break;
      }
      case "EFFECT_LOW_KICK": {
        const w = speciesOf(def.species)?.weight ?? 0;
        power = (LOW_KICK.find(([t]) => t > w) ?? [0, 120])[1];
        break;
      }
    }
    // The battle scripts' sDMG_MULTIPLIER doublings.
    const status = atk.status;
    if (effect === "EFFECT_FACADE" && (status === "psn" || status === "tox" || status === "brn" || status === "par")) dmgMultiplier = 2;
    else if (effect === "EFFECT_SMELLINGSALT" && def.status === "par") dmgMultiplier = 2;
    else if (effect === "EFFECT_REVENGE" && ctx.hitByTargetThisTurn) dmgMultiplier = 2;
    else if (effect === "EFFECT_PURSUIT" && ctx.targetSwitchingOut) dmgMultiplier = 2;
    else if (effect === "EFFECT_WEATHER_BALL" && weather !== "none") dmgMultiplier = 2;
    else if (effect === "EFFECT_FLINCH_MINIMIZE_HIT" && def.minimized) dmgMultiplier = 2;
    else if ((effect === "EFFECT_GUST" || effect === "EFFECT_TWISTER") && def.onAir) dmgMultiplier = 2;
    else if ((effect === "EFFECT_EARTHQUAKE" || effect === "EFFECT_MAGNITUDE") && def.underground) dmgMultiplier = 2;
    else if (moveId === "MOVE_SURF" && def.underwater) dmgMultiplier = 2;
    else if (moveId === "MOVE_WHIRLPOOL" && def.underwater) dmgMultiplier = 2;
  }
  if (effect === "EFFECT_SPIT_UP" && !formulaOnly && !(atk.stockpile && atk.stockpile > 0))
    return empty({ moveType, note: "Fails: nothing stockpiled." });

  // ---------- Beat Up (Cmd_trydobeatup): its own typeless formula ----------
  if (effect === "EFFECT_BEAT_UP" && !formulaOnly) {
    const party = ctx.beatUpParty?.length ? ctx.beatUpParty : [atk.species];
    const defBase = speciesOf(def.species)?.baseStats.def || 1;
    const per = party.map((sp) => {
      const baseAtk = speciesOf(sp)?.baseStats.atk ?? 0;
      let d = div(div(baseAtk * move.power * (div(atk.level * 2, 5) + 2), defBase), 50) + 2;
      if (ctx.helpingHand) d = div(d * 15, 10);
      if (crit) d *= 2;
      return randomRolls(d);
    });
    return {
      rolls: per[0].map((_, i) => per.reduce((t, r) => t + r[i], 0)),
      moveType, effectiveness: 1, basePower: move.power, attack: 0, defense: defBase, isCrit: crit, critChance, ...survival,
      note: `${party.length} hit${party.length > 1 ? "s" : ""}, each from a party member's base Attack against the target's base Defense (the user's level is used for all); typeless. Totals add the same roll for every hit.`,
    };
  }

  // ---------- CalculateBaseDamage ----------
  const base = baseDamage(battle, moveId, moveType, power, crit, everyone, weather);
  if (base.mystery) return empty({ moveType, effectiveness: 0, note: "???-type: no damage." });
  let dmg = base.damage;

  // Spit Up (Cmd_stockpiletobasedamage): base × stockpile, no crit, no roll; Helping Hand; then typecalc.
  if (effect === "EFFECT_SPIT_UP" && !formulaOnly) {
    const block = typeBlock();
    if (block) return empty({ moveType, effectiveness: 0, note: block });
    dmg *= atk.stockpile ?? 1;
    if (ctx.helpingHand) dmg = div(dmg * 15, 10);
    return fixed([applyType(dmg)], `Stockpiled ${atk.stockpile} time${atk.stockpile === 1 ? "" : "s"}: no crit and no random roll.`,
      { effectiveness, basePower: base.power, attack: base.attack, defense: base.defense });
  }
  // Future Sight / Doom Desire: the base damage when used (Helping Hand), then the roll two turns later; typeless.
  if ((effect === "EFFECT_FUTURE_SIGHT") && !formulaOnly) {
    if (ctx.helpingHand) dmg = div(dmg * 15, 10);
    return {
      rolls: randomRolls(dmg), moveType, effectiveness: 1, basePower: base.power, attack: base.attack, defense: base.defense,
      isCrit: false, critChance: 0, ...survival,
      note: "Hits two turns later with the damage worked out now: no crit, no STAB, no type effectiveness.",
    };
  }

  // Cmd_damagecalc
  dmg = dmg * (crit ? 2 : 1) * dmgMultiplier;
  if (atk.charged && move.type === "Electric") dmg *= 2;
  if (ctx.helpingHand) dmg = div(dmg * 15, 10);

  // Cmd_typecalc (skipped for Struggle)
  if (moveId !== "MOVE_STRUGGLE") {
    if (formulaOnly) {
      // TypeCalc (the AI's): Levitate and Wonder Guard only set flags, the damage stays (Levitate skips the chart).
      dmg = levitated ? (isOfType(atk, moveType) ? div(dmg * 15, 10) : dmg) : applyType(dmg);
    } else {
      const block = typeBlock();
      if (block) return empty({ moveType, effectiveness: 0, note: block, critChance });
      dmg = applyType(dmg);
    }
  }

  let rolls = randomRolls(dmg);
  if (effect === "EFFECT_FALSE_SWIPE" && !formulaOnly) {
    rolls = rolls.map((d) => Math.min(d, Math.max(0, def.hp - 1)));
    notes.push("False Swipe leaves the target at 1 HP at least.");
  }
  if (base.notes.length) notes.push(...base.notes);

  const result: DamageResult = {
    rolls, moveType, effectiveness: moveId === "MOVE_STRUGGLE" ? 1 : effectiveness, basePower: base.power,
    attack: base.attack, defense: base.defense, isCrit: crit, critChance, ...survival,
    ...(notes.length ? { note: notes.join(" ") } : {}),
  };
  if (!formulaOnly) {
    if (effect === "EFFECT_MULTI_HIT" || effect === "EFFECT_DOUBLE_HIT" || effect === "EFFECT_TWINEEDLE") {
      const fixedCount = effect === "EFFECT_MULTI_HIT" ? 0 : 2;
      if (fixedCount) result.hits = [{ count: 2, chance: 1 }];
      else if (ctx.hitCount && ctx.hitCount >= 2 && ctx.hitCount <= 5) result.hits = [{ count: ctx.hitCount, chance: 1 }];
      else result.hits = MULTI_HIT_ODDS;
    }
  }
  return result;
}

interface Base {
  damage: number;
  power: number;
  /** The attacking and defending stats after items, abilities and stages, as the formula used them. */
  attack: number;
  defense: number;
  mystery: boolean;
  notes: string[];
}

/** CalculateBaseDamage (pokemon.c), "+ 2" included. */
function baseDamage(battle: Battle, moveId: string, type: string, power: number, crit: boolean, everyone: Battler[], weather: string): Base {
  const { field, attacker: a, defender: d, defenderSide } = battle;
  const move = moveOf(moveId)!;
  const notes: string[] = [];
  const u16 = (n: number) => n & 0xffff;
  let attack = a.stats.atk, defense = d.stats.def, spAttack = a.stats.spa, spDefense = d.stats.spd;
  const ah = holdOf(a), dh = holdOf(d);

  if (a.ability === "ABILITY_HUGE_POWER" || a.ability === "ABILITY_PURE_POWER") attack = u16(attack * 2);
  // Badges (player's side only): Stone (1) Attack, Balance (5) Defense, Mind (7) Sp. Atk and Sp. Def.
  if (badgesOf(a) >= 1) attack = div(110 * attack, 100);
  if (badgesOf(d) >= 5) defense = div(110 * defense, 100);
  if (badgesOf(a) >= 7) spAttack = div(110 * spAttack, 100);
  if (badgesOf(d) >= 7) spDefense = div(110 * spDefense, 100);

  if (TYPE_POWER[ah.effect] === type) {
    if (isPhysicalType(type)) attack = u16(div(attack * (ah.param + 100), 100));
    else spAttack = u16(div(spAttack * (ah.param + 100), 100));
  }
  if (ah.effect === "HOLD_EFFECT_CHOICE_BAND") attack = u16(div(150 * attack, 100));
  const lati = (sp: string) => sp === "SPECIES_LATIAS" || sp === "SPECIES_LATIOS";
  if (ah.effect === "HOLD_EFFECT_SOUL_DEW" && lati(a.species)) spAttack = u16(div(150 * spAttack, 100));
  if (dh.effect === "HOLD_EFFECT_SOUL_DEW" && lati(d.species)) spDefense = u16(div(150 * spDefense, 100));
  if (ah.effect === "HOLD_EFFECT_DEEP_SEA_TOOTH" && a.species === "SPECIES_CLAMPERL") spAttack = u16(spAttack * 2);
  if (dh.effect === "HOLD_EFFECT_DEEP_SEA_SCALE" && d.species === "SPECIES_CLAMPERL") spDefense = u16(spDefense * 2);
  if (ah.effect === "HOLD_EFFECT_LIGHT_BALL" && a.species === "SPECIES_PIKACHU") spAttack = u16(spAttack * 2);
  if (dh.effect === "HOLD_EFFECT_METAL_POWDER" && d.species === "SPECIES_DITTO") defense = u16(defense * 2);
  if (ah.effect === "HOLD_EFFECT_THICK_CLUB" && (a.species === "SPECIES_CUBONE" || a.species === "SPECIES_MAROWAK")) attack = u16(attack * 2);

  if (d.ability === "ABILITY_THICK_FAT" && (type === "Fire" || type === "Ice")) spAttack = div(spAttack, 2);
  if (a.ability === "ABILITY_HUSTLE") attack = u16(div(150 * attack, 100));
  // ABILITY_ON_FIELD2: any battler, either side.
  const onField = (ab: string) => everyone.some((b) => b.ability === ab);
  if (a.ability === "ABILITY_PLUS" && onField("ABILITY_MINUS")) spAttack = u16(div(150 * spAttack, 100));
  if (a.ability === "ABILITY_MINUS" && onField("ABILITY_PLUS")) spAttack = u16(div(150 * spAttack, 100));
  if (a.ability === "ABILITY_GUTS" && a.status !== "none") attack = u16(div(150 * attack, 100));
  if (d.ability === "ABILITY_MARVEL_SCALE" && d.status !== "none") defense = u16(div(150 * defense, 100));
  if (type === "Electric" && field.mudSport) power = div(power, 2);
  if (type === "Fire" && field.waterSport) power = div(power, 2);
  const pinch = a.hp <= div(a.stats.hp, 3);
  if (pinch && ((type === "Grass" && a.ability === "ABILITY_OVERGROW") || (type === "Fire" && a.ability === "ABILITY_BLAZE") ||
      (type === "Water" && a.ability === "ABILITY_TORRENT") || (type === "Bug" && a.ability === "ABILITY_SWARM")))
    power = div(150 * power, 100);
  // Self-Destruct / Explosion halve the target's Defense (gCurrentMove's effect).
  if (move.effect === "EFFECT_EXPLOSION") defense = div(defense, 2);

  const doubles = !!field.doubles;
  // CountAliveMonsInBattle(BATTLE_ALIVE_DEF_SIDE) == 2: the target and its partner both standing.
  const twoTargets = doubles && d.hp > 0 && !!battle.defenderAlly && battle.defenderAlly.hp > 0;
  const spread = doubles && move.target === "MOVE_TARGET_BOTH" && twoTargets;
  const levelFactor = div(2 * a.level, 5) + 2;
  let damage = 0;
  let usedAtk = 0, usedDef = 0;

  if (isPhysicalType(type)) {
    usedAtk = crit && stageOf(a, "atk") <= 6 ? attack : applyStage(attack, stageOf(a, "atk"));
    usedDef = crit && stageOf(d, "def") >= 6 ? defense : applyStage(defense, stageOf(d, "def"));
    damage = usedAtk * power * levelFactor;
    damage = div(div(damage, Math.max(1, usedDef)), 50);
    if (a.status === "brn" && a.ability !== "ABILITY_GUTS") damage = div(damage, 2);
    if (defenderSide.reflect && !crit) damage = twoTargets ? 2 * div(damage, 3) : div(damage, 2);
    if (spread) damage = div(damage, 2);
    if (damage === 0) damage = 1;
  }
  const mystery = type === "Mystery";
  if (mystery) damage = 0;
  if (isSpecialType(type)) {
    usedAtk = crit && stageOf(a, "spa") <= 6 ? spAttack : applyStage(spAttack, stageOf(a, "spa"));
    usedDef = crit && stageOf(d, "spd") >= 6 ? spDefense : applyStage(spDefense, stageOf(d, "spd"));
    damage = usedAtk * power * levelFactor;
    damage = div(div(damage, Math.max(1, usedDef)), 50);
    if (defenderSide.lightScreen && !crit) damage = twoTargets ? 2 * div(damage, 3) : div(damage, 2);
    if (spread) damage = div(damage, 2);
    if (weather === "rain") {
      if (type === "Fire") damage = div(damage, 2);
      else if (type === "Water") damage = div(15 * damage, 10);
    }
    if ((weather === "rain" || weather === "sand" || weather === "hail") && moveId === "MOVE_SOLAR_BEAM") damage = div(damage, 2);
    if (weather === "sun") {
      if (type === "Fire") damage = div(15 * damage, 10);
      else if (type === "Water") damage = div(damage, 2);
    }
    if (a.flashFire && type === "Fire") damage = div(15 * damage, 10);
    // Quirk: no "at least 1" on the special side (the +2 below covers it).
  }
  if (spread) notes.push("Hits both foes: halved.");
  return { damage: damage + 2, power, attack: usedAtk, defense: usedDef, mystery, notes };
}

// ---------- Speed (GetWhoStrikesFirst) ----------

/** The speed the turn order compares: stat × Swift Swim / Chlorophyll × stage, the Dynamo Badge (player's side, ×1.1),
 *  Macho Brace (½) and paralysis (¼). Quick Claw's 20% jump to the front isn't included. */
export function speedStat(b: Battler, weather: string): number {
  const mult = (b.ability === "ABILITY_SWIFT_SWIM" && weather === "rain") || (b.ability === "ABILITY_CHLOROPHYLL" && weather === "sun") ? 2 : 1;
  const st = stageOf(b, "spe");
  let s = div(b.stats.spe * mult * STAT_STAGE_RATIOS[st][0], STAT_STAGE_RATIOS[st][1]);
  if (badgesOf(b) >= 3) s = div(s * 110, 100);
  if (holdOf(b).effect === "HOLD_EFFECT_MACHO_BRACE") s = div(s, 2);
  if (b.status === "par") s = div(s, 4);
  return s;
}

export function battleSpeed(b: Battler, _side: { tailwind?: boolean }, field: Field, others: (Battler | undefined)[]): number {
  return speedStat(b, weatherOf(field, [b, ...others]));
}

