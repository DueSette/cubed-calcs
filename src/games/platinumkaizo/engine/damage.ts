// The Gen 4 damage formula, for Platinum Kaizo and Renegade Platinum (src/games/gen4/data.ts): vanilla Pokémon Platinum's (pret's pokeplatinum battle_lib.c: BattleSystem_CalcMoveDamage,
// BattleSystem_CalcDamageVariance, BattleSystem_ApplyTypeChart, BattleSystem_CalcCriticalMulti, the speed comparison),
// with the hack's data. The hack's overlay 16 (the battle code) differs from vanilla in four functions only (obedience,
// Hurricane's accuracy, the map weathers that start Gravity / sun / Trick Room), none of them in the damage or speed
// code (Deriohig/kaizo-battle-planner, docs/ai-changes.md "Overlay 16"). What the hack does change is data: moves with
// new battle effect ids (the engine reads the hack's ids, as the game does) and five rewritten effect scripts (48, 88,
// 104, 141, 182), plus the Plates' item parameter (50, so ×1.5). Renegade Platinum runs vanilla's effect scripts on
// its ROM's move data (effect 88 is Psywave there) and adds the Fairy type in ???'s slot (the type chart and type list
// come from the installed data).
// Our own code. The order and truncations were checked against pokeplatinum (read, not copied) and follow the planner's
// src/calc/gen4Damage.ts and docs/engine-model.md "Damage order" (MIT); PKCalc's calc/src/mechanics/gen4.ts (MIT) for
// the hack's move quirks.
//
// The order the game works in:
//   power: inPower or the move's × powerMul/10 (Facade, Brine, SmellingSalt, Wake-Up Slap, Pursuit, Revenge, a hidden
//     target, Reckless's 12), Charge, Helping Hand, Technician, the type item / Plate, Light Ball, the Orbs, Muscle Band /
//     Wise Glasses, Thick Fat, Mud / Water Sport, Overgrow & co., Heatproof, Dry Skin, Rivalry, Iron Fist (each floored);
//   stats: every item and ability term on the RAW stat, then the stage (Simple doubles, Unaware zeroes, a crit keeps only
//     a raised Attack and a lowered Defense); Explosion's effect halves physical Defense;
//   A × power × (L×2/5+2) / D / 50, burn, screens (2/3 in doubles with two foes up), spread ×3/4, weather, Flash Fire, +2;
//   × crit (2, Sniper 3), Life Orb, Metronome, Me First; the random roll (85–100%, at least 1);
//   then STAB (Adaptability ×2) and the type chart row by row (each Divide(d × m, 10), which never makes 0 of a non-zero),
//   Filter / Solid Rock, Expert Belt, Tinted Lens; then a resist berry halves.
//
// Vanilla quirks kept:
// - Light Ball doubles the move's power (any category), not Pikachu's Attack.
// - Explosion / Self-Destruct (and any move with effect 7: the hack's Memento, which is special) halve only the
//   PHYSICAL Defense, so the special Memento gets nothing from it.
// - The type chart is applied after the roll, in the chart's row order (Shadow Ball on Ghost/Dark gives even numbers).
// - Struggle skips the type step: no STAB, hits Ghosts.
// - Fire Fang's effect (273) gets past Wonder Guard (MoveIsOnDamagingTurn).
// - Solar Beam is halved in rain, sand, hail and deep fog by its move id (76): the hack's separate "Solar-Beam" (130) isn't.
// - Weather Ball in deep fog doubles but stays Normal.

import type { Battle, Battler, Field, MoveContext } from "../../../engine/battle.ts";
import type { DamageResult } from "../../../engine/damage.ts";
import { isPlatinumKaizo } from "../../gen4/data.ts";
import {
  abilityOf, applyStage, categoryOf, clampStage, div, divide, effectOf, flingPowerOf, fogOf, H, hasAbility, holdOf,
  ignorable, isOfType, isPlate, itemOf, moveNum, moveOf, present, rangeOf, rawHoldOf, RESIST_BERRY,
  speciesIs, speciesOf, stageOf, type PkMove, STAT_STAGE_RATIOS, TYPE_BOOST, TYPE_TABLE, typeName, TYPES, typesOf, weatherOf,
  type Weather,
} from "./common.ts";

export type { DamageResult };

/** Battle effect ids (generated/move_battle_effects.txt), the ones the damage reads. */
export const E = {
  HIT: 0, RECOVER_HALF_DAMAGE: 3, EXPLOSION: 7, DREAM_EATER: 8, BIDE: 26, MULTI_HIT: 29, OHKO: 38,
  RAZOR_WIND: 39, SUPER_FANG: 40, DRAGON_RAGE: 41, HIGH_CRITICAL: 43, HIT_TWICE: 44, CRASH: 45, RECOIL_HALF_HACK: 48,
  SKY_ATTACK: 75, TWINEEDLE: 77, LEVEL_DAMAGE: 87, PSYWAVE: 88, COUNTER: 89, SNORE: 92, FLAIL: 99, FALSE_SWIPE: 101,
  TRIPLE_KICK: 104, ROLLOUT: 117, FURY_CUTTER: 119, RETURN: 121, PRESENT: 122, FRUSTRATION: 123, MAGNITUDE: 126,
  PURSUIT: 128, SONIC_BOOM: 130, HIDDEN_POWER: 135, MIRROR_COAT: 144, GUST: 146, EARTHQUAKE: 147, FUTURE_SIGHT: 148,
  FLY_DOUBLE: 149, STOMP: 150, BEAT_UP: 154, SPIT_UP: 161, FACADE: 169, SMELLING_SALT: 171, REVENGE: 185,
  BRICK_BREAK: 186, ENDEAVOR: 189, ERUPTION: 190, LOW_KICK: 196, RECOIL_THIRD: 198, BLAZE_KICK: 200,
  WEATHER_BALL: 203, POISON_TAIL: 209, WAKE_UP_SLAP: 217, GYRO_BALL: 219, BRINE: 221, NATURAL_GIFT: 222,
  METAL_BURST: 227, PAYBACK: 230, ASSURANCE: 231, FLING: 233, TRUMP_CARD: 235, WRING_OUT: 237, PUNISHMENT: 245,
  RECOIL_BURN: 253, STRUGGLE: 254, SURF: 257, WHIRLPOOL: 261, RECOIL_PARALYZE: 262, JUDGMENT: 268, RECOIL_HALF: 269,
  FIRE_FANG: 273,
} as const;
/** Effect 88: vanilla's Psywave; Platinum Kaizo rewrote its script into a three-hit move (Triple Axel, Fury Cutter). */
const TRIPLE_HACK = E.PSYWAVE;

const MOVE_STRUGGLE = 165;
const MOVE_SOLAR_BEAM = 76;
/** sCriticalStageRates: 1 in N per stage. */
const CRIT_ODDS = [16, 8, 4, 3, 2];
/** The 2–5 hit odds (Gen 4): 2 and 3 hits 3/8 each, 4 and 5 hits 1/8 each. */
const MULTI_HIT_ODDS = [
  { count: 2, chance: 3 / 8 }, { count: 3, chance: 3 / 8 }, { count: 4, chance: 1 / 8 }, { count: 5, chance: 1 / 8 },
];
/** sPunchingMoves (Iron Fist), by move id. */
const PUNCHING = new Set([8, 7, 9, 183, 264, 146, 223, 359, 5, 4, 309, 325, 409, 418, 327]);
/** sSoundMoves (Soundproof), by move id. */
const SOUND_MOVES = new Set([45, 46, 47, 48, 103, 173, 253, 319, 320, 304, 405, 448]);
/** The effects with a raised crit stage (+1). */
const HIGH_CRIT = new Set<number>([E.HIGH_CRITICAL, E.RAZOR_WIND, E.SKY_ATTACK, E.BLAZE_KICK, E.POISON_TAIL]);
/** The recoil effects whose scripts set powerMul 12 for Reckless (the planner's RECKLESS_EFFECTS). */
const RECKLESS = new Set<number>([E.CRASH, E.RECOIL_HALF_HACK, E.RECOIL_THIRD, E.RECOIL_BURN, E.RECOIL_PARALYZE, E.RECOIL_HALF]);
/** sWeightToPower (Low Kick / Grass Knot): below this weight (hectograms) → power; 120 above them all. */
const LOW_KICK = [[100, 20], [250, 40], [500, 60], [1000, 80], [2000, 100]];
/** Flail / Reversal: HP pixels out of 64 → power (the planner's flailPower). */
const FLAIL = [[1, 200], [5, 150], [12, 100], [21, 80], [42, 40], [64, 20]];
const MAX_FRIENDSHIP = 255;

/** Hidden Power's type and power from the IVs' low bits (BtlCmd_CalcHiddenPowerParams). */
export function hiddenPower(ivs: Battler["ivs"]): { type: string; power: number } {
  const iv = ivs ?? { hp: 31, atk: 31, def: 31, spe: 31, spa: 31, spd: 31 };
  const order = [iv.hp, iv.atk, iv.def, iv.spe, iv.spa, iv.spd];
  const powerBits = order.reduce((t, v, i) => t | (((v >> 1) & 1) << i), 0);
  const typeBits = order.reduce((t, v, i) => t | ((v & 1) << i), 0);
  let t = div(15 * typeBits, 63) + 1;
  if (t >= 9) t++;
  return { type: TYPES[t], power: div(40 * powerBits, 63) + 30 };
}

/** The 16 rolls of BattleSystem_CalcDamageVariance, lowest (85%) first: d × (100 − r) / 100, at least 1 (0 stays 0). */
const variance = (dmg: number): number[] =>
  Array.from({ length: 16 }, (_, i) => (dmg === 0 ? 0 : Math.max(1, div(dmg * (85 + i), 100))));

// ---------- The type step ----------

interface TypeStep {
  /** The chart's multipliers ×10 the walk applies, in order. */
  mults: number[];
  se: boolean;
  nve: boolean;
  /** Why the move does nothing, if it doesn't. */
  block?: string;
  effectiveness: number;
}

/** BattleSystem_ApplyTypeChart's flags and multipliers for a move of `moveType` (BasicTypeMulApplies, the Foresight /
 *  Scrappy marker, Levitate, Magnet Rise, Wonder Guard). */
function typeStepOf(atk: Battler, def: Battler, field: Field, move: PkMove, moveType: string): TypeStep {
  const [t1, t2] = typesOf(def);
  const defHold = holdOf(def).effect;
  const ironBall = defHold === H.SPEED_DOWN_GROUNDED;
  if (moveType === "Ground" && ignorable(atk, def, "LEVITATE") && !ironBall && !field.gravity)
    return { mults: [], se: false, nve: false, block: "Levitate: Ground moves miss.", effectiveness: 0 };
  if (moveType === "Ground" && def.magnetRise && !def.rooted && !ironBall && !field.gravity)
    return { mults: [], se: false, nve: false, block: "Magnet Rise: Ground moves miss.", effectiveness: 0 };
  const revealed = !!def.foresight || abilityOf(atk) === "SCRAPPY";
  const mults: number[] = [];
  let se = false, nve = false, ineffective = false;
  const update = move.power !== 0;
  for (const [a, d, m] of TYPE_TABLE) {
    if (a === "Foresight") { if (revealed) break; continue; }
    if (a !== moveType) continue;
    // BasicTypeMulApplies
    if (d === "Flying" && m === 0 && (ironBall || def.rooted || field.gravity)) continue;
    if (d === "Dark" && m === 0 && def.miracleEye) continue;
    const hits = (d === t1 ? 1 : 0) + (d === t2 && t1 !== t2 ? 1 : 0);
    for (let i = 0; i < hits; i++) {
      mults.push(m);
      if (m === 0) { ineffective = true; se = false; nve = false; }
      else if (m === 5 && update) { if (se) se = false; else nve = true; }
      else if (m === 20 && update) { if (nve) nve = false; else se = true; }
    }
  }
  const effectiveness = mults.reduce((e, m) => (e * m) / 10, 1);
  if (ineffective) return { mults, se, nve, block: "Doesn't affect the target.", effectiveness: 0 };
  // Wonder Guard: only on the damaging turn (Fire Fang's effect never counts as one: a vanilla bug) and with power.
  if (ignorable(atk, def, "WONDERGUARD") && effectOf(move) !== E.FIRE_FANG && move.power !== 0 && (!se || (se && nve)))
    return { mults, se, nve, block: "Wonder Guard: only super-effective moves hit.", effectiveness: 0 };
  return { mults, se, nve, effectiveness };
}

// ---------- Speed ----------

/** The speed the turn order compares (BattleSystem_CompareBattlerSpeed): stat × stage (Simple doubles it), Swift Swim /
 *  Chlorophyll ×2, the speed-halving items (Macho Brace, Iron Ball, the Power items: even under Klutz), Choice Scarf
 *  ×1.5, Quick Powder on Ditto ×2, Quick Feet ×1.5 with a status (else paralysis ¼), Slow Start ½, Unburden ×2, Tailwind
 *  ×2. Quick Claw, Custap and Lagging Tail (turn order, not speed) aren't included; Trick Room is the page's. */
export function speedStat(b: Battler, weather: Weather, tailwind = false): number {
  let st = stageOf(b, "spe");
  if (abilityOf(b) === "SIMPLE") st = clampStage(st * 2);
  let s = div(b.stats.spe * STAT_STAGE_RATIOS[st + 6][0], STAT_STAGE_RATIOS[st + 6][1]);
  const ab = abilityOf(b);
  if ((ab === "SWIFTSWIM" && weather === "rain") || (ab === "CHLOROPHYLL" && weather === "sun")) s *= 2;
  const raw = rawHoldOf(b.item).effect;
  if (raw === H.EVS_UP_SPEED_DOWN || raw === H.SPEED_DOWN_GROUNDED || (raw >= H.LVLUP_ATK_EV_UP && raw <= H.LVLUP_HP_EV_UP)) s = div(s, 2);
  const hold = holdOf(b).effect;
  if (hold === H.CHOICE_SPEED) s = div(s * 15, 10);
  if (hold === H.DITTO_SPEED_UP && speciesIs(b, 132, "DITTO")) s *= 2;
  if (ab === "QUICKFEET" && b.status !== "none") s = div(s * 15, 10);
  else if (b.status === "par") s = div(s, 4);
  if (ab === "SLOWSTART" && b.slowStartActive) s = div(s, 2);
  if (ab === "UNBURDEN" && b.unburden && !b.item) s *= 2;
  if (tailwind) s *= 2;
  return s;
}

export function battleSpeed(b: Battler, side: { tailwind?: boolean }, field: Field, others: (Battler | undefined)[]): number {
  return speedStat(b, weatherOf(field, [b, ...others]), !!side.tailwind);
}

// ---------- The damage ----------

export function calculateDamage(battle: Battle, moveId: string, ctx: MoveContext = {}): DamageResult {
  const { field, attacker: atk, defender: def } = battle;
  const move = moveOf(moveId);
  const isCrit = !!ctx.isCrit;
  const empty = (extra: Partial<DamageResult>): DamageResult => ({
    rolls: [], moveType: typeName(move?.type), effectiveness: 1, basePower: 0, attack: 0, defense: 0, isCrit, critChance: 0, ...extra,
  });
  if (!move) return empty({ note: "Unknown move." });
  if (categoryOf(move) === "status" || move.power === 0) return empty({ note: "Status move: no damage." });
  if (ctx.formulaOnly) return formulaDamage(battle, move, ctx);

  const effect = effectOf(move);
  const num = moveNum(move);

  // ---------- Three-hit moves: each hit runs the formula with its own power; add them up ----------
  // Effect 104 (Triple Kick, Rock Wrecker) and Platinum Kaizo's effect 88 (Triple Axel, Fury Cutter): each hit checks
  // accuracy again and a miss ends the move; the power goes up by 10 a hit (the docs' text; PKCalc's numbers).
  if ((effect === E.TRIPLE_KICK || (effect === TRIPLE_HACK && isPlatinumKaizo())) && ctx.tripleKickPower === undefined) {
    const n = ctx.hitCount && ctx.hitCount >= 1 && ctx.hitCount <= 3 ? ctx.hitCount : 3;
    const each = [0, 1, 2].slice(0, n).map((k) => calculateDamage(battle, moveId, { ...ctx, tripleKickPower: move.power + 10 * k }));
    const first = each[0];
    if (!first.rolls.length) return first;
    const a = (move.accuracy || 100) / 100;
    const sure = !move.accuracy || abilityOf(atk) === "NOGUARD" || abilityOf(def) === "NOGUARD";
    return {
      ...first,
      rolls: first.rolls.map((_, i) => each.reduce((t, r) => t + r.rolls[i], 0)),
      basePower: each[n - 1].basePower,
      tripleKick: {
        count: n, powers: each.map((r) => r.basePower),
        perHit: each.map((r) => [r.rolls[0], r.rolls[r.rolls.length - 1]] as [number, number]),
        odds: sure ? [0, 0, 1] : [1 - a, a * (1 - a), a * a], sure,
      },
      note: undefined,
    };
  }

  const alive = (b?: Battler) => (b && b.hp > 0 ? b : undefined);
  const atkAlly = field.doubles ? alive(battle.attackerAlly) : undefined;
  const defAlly = field.doubles ? alive(battle.defenderAlly) : undefined;
  const everyone = present([atk, def, atkAlly, defAlly]);
  const weather = weatherOf(field, everyone);
  const fog = fogOf(field, everyone);
  const atkHold = holdOf(atk);
  const defHold = holdOf(def);
  const notes: string[] = [];

  // ---------- The move's type and input power (inType / inPower) ----------
  let moveType = typeName(move.type);
  let inPower = 0;
  switch (effect) {
    case E.HIDDEN_POWER: {
      const hp = hiddenPower(atk.ivs);
      moveType = hp.type;
      inPower = hp.power;
      break;
    }
    case E.WEATHER_BALL:
      if (weather !== "none" || fog) {
        inPower = move.power * 2;
        if (weather === "rain") moveType = "Water";
        else if (weather === "sand") moveType = "Rock";
        else if (weather === "sun") moveType = "Fire";
        else if (weather === "hail") moveType = "Ice";
      }
      break;
    case E.JUDGMENT:
      if (isPlate(atkHold.effect)) moveType = TYPE_BOOST[atkHold.effect];
      break;
    case E.NATURAL_GIFT: {
      const gift = atk.item && !atk.embargo && abilityOf(atk) !== "KLUTZ" ? itemOf(atk.item)?.naturalGift : undefined;
      if (!gift) return empty({ note: "Fails: the user holds no berry." });
      moveType = typeName(gift.type);
      inPower = gift.power;
      break;
    }
    case E.FLING: {
      if (!atk.item || atk.embargo || abilityOf(atk) === "KLUTZ") return empty({ note: "Fails: the user has no usable item." });
      const p = flingPowerOf(atk.item);
      if (!p) return empty({ note: "Fling: this item's fling power isn't known." });
      inPower = p;
      break;
    }
  }
  if (abilityOf(atk) === "NORMALIZE") moveType = "Normal";

  // ---------- Blocked before any damage (BattleSystem_TriggerImmunityAbility, the move's own checks) ----------
  if (ignorable(atk, def, "SOUNDPROOF") && SOUND_MOVES.has(num))
    return empty({ moveType, effectiveness: 0, note: "Soundproof blocks it." });
  if ((ignorable(atk, def, "VOLTABSORB") && moveType === "Electric") || (ignorable(atk, def, "WATERABSORB") && moveType === "Water")
      || (ignorable(atk, def, "DRYSKIN") && moveType === "Water"))
    return empty({ moveType, effectiveness: 0, note: "Absorbed by the target's ability (heals a quarter of its max HP)." });
  if (ignorable(atk, def, "MOTORDRIVE") && moveType === "Electric")
    return empty({ moveType, effectiveness: 0, note: "Motor Drive takes it (and raises the target's Speed)." });
  if (ignorable(atk, def, "FLASHFIRE") && moveType === "Fire" && def.status !== "frz")
    return empty({ moveType, effectiveness: 0, note: "Flash Fire takes it (and powers up its Fire moves)." });
  if (effect === E.DREAM_EATER && def.status !== "slp")
    return empty({ moveType, effectiveness: 0, note: "Fails: the target is not asleep." });
  if (effect === E.SNORE && atk.status !== "slp")
    return empty({ moveType, effectiveness: 0, note: "Fails: the user is not asleep." });

  // ---------- The type step, worked out once ----------
  const struggle = num === MOVE_STRUGGLE;
  const ts = typeStepOf(atk, def, field, move, moveType);
  const stab = isOfType(atk, moveType);
  /** STAB, the chart, Filter / Solid Rock, Expert Belt, Tinted Lens, then a resist berry (on one roll). */
  const applyType = (d: number): number => {
    if (struggle) return d;
    if (stab) d = abilityOf(atk) === "ADAPTABILITY" ? d * 2 : div(d * 15, 10);
    for (const m of ts.mults) if (d) d = divide(d * m, 10);
    if (ts.se) {
      if (ignorable(atk, def, "FILTER") || ignorable(atk, def, "SOLIDROCK")) d = divide(d * 3, 4);
      if (atkHold.effect === H.POWER_UP_SE) d = div(d * (100 + atkHold.param), 100);
    }
    if (ts.nve && abilityOf(atk) === "TINTEDLENS") d *= 2;
    if ((RESIST_BERRY[defHold.effect] === moveType && ts.se) || (defHold.effect === H.WEAKEN_NORMAL && moveType === "Normal")) d = divide(d, 2);
    return d;
  };
  const berry = !struggle && !ts.block &&
    ((RESIST_BERRY[defHold.effect] === moveType && ts.se) || (defHold.effect === H.WEAKEN_NORMAL && moveType === "Normal"));
  if (berry) notes.push("The target's berry halves this hit (then it's eaten).");

  // ---------- Hanging on: Focus Sash at full HP, Focus Band (Sturdy only stops one-hit KO moves in Gen 4) ----------
  const survival: Partial<DamageResult> = {};
  if (defHold.effect === H.ENDURE && def.hp === def.stats.hp) survival.hangsOn = "Focus Sash";
  else if (defHold.effect === H.MAYBE_ENDURE) survival.focusBand = defHold.param || 10;

  // ---------- Fixed damage: the type step still checks immunities and Wonder Guard ----------
  const fixed = (rolls: number[], note: string, extra: Partial<DamageResult> = {}): DamageResult => ({
    rolls, moveType, effectiveness: 1, basePower: 0, attack: 0, defense: 0, isCrit: false, critChance: 0,
    fixed: true, note, ...survival, ...extra,
  });
  const setDamage = (dmg: number, note: string, extra: Partial<DamageResult> = {}): DamageResult =>
    ts.block ? empty({ moveType, effectiveness: 0, note: ts.block }) : fixed([dmg], note, extra);
  switch (effect) {
    case E.LEVEL_DAMAGE: return setDamage(atk.level, "Damage equals the user's level.");
    case E.SONIC_BOOM: return setDamage(20, "Always 20 damage.");
    case E.PSYWAVE: {
      if (isPlatinumKaizo()) break; // the three-hit move above
      // level × (Random() % 11 × 10 + 50) / 100: 11 equally likely values.
      if (ts.block) return empty({ moveType, effectiveness: 0, note: ts.block });
      return fixed(Array.from({ length: 11 }, (_, r) => div(atk.level * (r * 10 + 50), 100)),
        "50–150% of the user's level in steps of 10% (11 equally likely values).");
    }
    case E.DRAGON_RAGE: return setDamage(40, "Always 40 damage.");
    case E.SUPER_FANG: return setDamage(Math.max(1, div(def.hp, 2)), "Half the target's current HP.");
    case E.ENDEAVOR:
      if (def.hp <= atk.hp) return empty({ moveType, note: "Fails: the target's HP is not higher than the user's." });
      return setDamage(def.hp - atk.hp, "Brings the target down to the user's HP.");
    case E.COUNTER:
    case E.MIRROR_COAT:
    case E.METAL_BURST: {
      if (ts.block) return empty({ moveType, effectiveness: 0, note: ts.block });
      const what = effect === E.COUNTER ? "physical " : effect === E.MIRROR_COAT ? "special " : "";
      const k = effect === E.METAL_BURST ? 1.5 : 2;
      return ctx.damageTaken
        ? fixed([Math.trunc(ctx.damageTaken * k)], `${k === 2 ? "Twice" : "1.5×"} the ${what}damage the user took this turn.`)
        : empty({ moveType, note: `Returns ${k === 2 ? "twice" : "1.5×"} the ${what}damage the user took: enter that damage.` });
    }
    case E.BIDE:
      return ctx.damageTaken
        ? fixed([ctx.damageTaken * 2], "Twice the damage the user took while biding.")
        : empty({ moveType, note: "Returns twice the damage the user took over two turns: enter that damage." });
    case E.OHKO: {
      if (ts.block) return empty({ moveType, effectiveness: 0, note: ts.block });
      if (ignorable(atk, def, "STURDY")) return empty({ moveType, note: "Sturdy blocks one-hit KO moves." });
      if (atk.level < def.level) return empty({ moveType, note: "Fails: the target is a higher level." });
      const odds = (move.accuracy || 100) + atk.level - def.level;
      const sure = abilityOf(atk) === "NOGUARD" || abilityOf(def) === "NOGUARD";
      return fixed([def.hp], "One-hit KO: the damage is the target's HP (Focus Sash / Focus Band can still leave it at 1 HP).",
        { hitChance: sure ? 1 : Math.min(100, Math.max(0, odds)) / 100 });
    }
  }

  // ---------- Crit (BattleSystem_CalcCriticalMulti) ----------
  const critStage = 2 * (atk.focusEnergy ? 1 : 0) + (atkHold.effect === H.CRITRATE_UP ? 1 : 0) + (HIGH_CRIT.has(effect) ? 1 : 0)
    + (abilityOf(atk) === "SUPERLUCK" ? 1 : 0)
    + (atkHold.effect === H.CHANSEY_CRITRATE_UP && speciesIs(atk, 113, "CHANSEY") ? 2 : 0)
    + (atkHold.effect === H.FARFETCHD_CRITRATE_UP && speciesIs(atk, 83, "FARFETCHD") ? 2 : 0);
  const noCrit = ignorable(atk, def, "BATTLEARMOR") || ignorable(atk, def, "SHELLARMOR") || !!battle.defenderSide.luckyChant;
  const critChance = noCrit ? 0 : 1 / CRIT_ODDS[Math.min(4, critStage)];
  const crit = isCrit && critChance > 0;
  const critMul = crit ? (abilityOf(atk) === "SNIPER" ? 3 : 2) : 1;

  // ---------- Power (inPower, powerMul) ----------
  // Explosion's effect script makes the user faint before the damage is worked out (its HP counts as 0).
  const atkHp = effect === E.EXPLOSION ? 0 : atk.hp;
  let powerMul = 10;
  if (ctx.fixedBasePower) inPower = ctx.fixedBasePower;
  else if (ctx.tripleKickPower !== undefined) inPower = ctx.tripleKickPower;
  else {
    switch (effect) {
      case E.FLAIL: {
        let px = div(atk.hp * 64, atk.stats.hp);
        if (px === 0 && atk.hp > 0) px = 1;
        inPower = (FLAIL.find(([t]) => px <= t) ?? FLAIL[FLAIL.length - 1])[1];
        break;
      }
      case E.ERUPTION: inPower = Math.max(1, div(move.power * atk.hp, atk.stats.hp)); break;
      case E.RETURN: inPower = div(10 * (atk.friendship ?? MAX_FRIENDSHIP), 25); break;
      case E.FRUSTRATION: inPower = div(10 * (MAX_FRIENDSHIP - (atk.friendship ?? MAX_FRIENDSHIP)), 25); break;
      case E.MAGNITUDE:
        inPower = ctx.magnitudePower ?? 70;
        if (ctx.magnitudePower === undefined) notes.push("Magnitude 7 (70 power) assumed; 10–150 power at random.");
        break;
      case E.PRESENT:
        inPower = ctx.presentPower ?? 40;
        if (ctx.presentPower === undefined) notes.push("40 power assumed (40/80/120 power or a heal, at random).");
        break;
      case E.ROLLOUT: {
        const hit = Math.max(1, Math.min(5, ctx.rolloutHit ?? 1));
        inPower = move.power * 2 ** (hit - 1) * (atk.defenseCurl ? 2 : 1);
        break;
      }
      case E.FURY_CUTTER: {
        const n = Math.max(1, Math.min(5, ctx.furyCutterCount ?? 1));
        inPower = Math.min(160, move.power * 2 ** (n - 1));
        break;
      }
      case E.LOW_KICK: {
        const w = speciesOf(def.species)?.weight ?? 0;
        inPower = (LOW_KICK.find(([t]) => t > w) ?? [0, 120])[1];
        break;
      }
      case E.GYRO_BALL: {
        const us = Math.max(1, speedStat(atk, weather, !!battle.attackerSide.tailwind));
        inPower = Math.min(150, 1 + div(25 * speedStat(def, weather, !!battle.defenderSide.tailwind), us));
        break;
      }
      case E.WRING_OUT: inPower = div(def.hp * 120, def.stats.hp) + 1; break;
      case E.PUNISHMENT: {
        const up = (["atk", "def", "spa", "spd", "spe", "acc", "eva"] as const).reduce((t, s) => t + Math.max(0, stageOf(def, s)), 0);
        inPower = Math.min(200, 60 + 20 * up);
        break;
      }
      case E.TRUMP_CARD:
        inPower = 40;
        notes.push("40 power assumed (Trump Card's power depends on its PP left: 40 with 5 or more).");
        break;
      case E.SPIT_UP:
        if (!(atk.stockpile && atk.stockpile > 0)) return empty({ moveType, note: "Fails: nothing stockpiled." });
        inPower = 100 * atk.stockpile;
        break;
      case E.PAYBACK: if (ctx.movesLast) inPower = move.power * 2; break;
      case E.ASSURANCE: if (ctx.targetHurtThisTurn) inPower = move.power * 2; break;
    }
    // powerMul, which the effect scripts write.
    const st = atk.status;
    if (effect === E.FACADE && (st === "psn" || st === "tox" || st === "brn" || st === "par")) powerMul = 20;
    else if (effect === E.BRINE && !(def.hp > div(def.stats.hp, 2))) powerMul = 20;
    else if (effect === E.SMELLING_SALT && def.status === "par") powerMul = 20;
    else if (effect === E.WAKE_UP_SLAP && def.status === "slp") powerMul = 20;
    else if (effect === E.REVENGE && ctx.hitByTargetThisTurn) powerMul = 20;
    else if (effect === E.PURSUIT && ctx.targetSwitchingOut) powerMul = 20;
    else if ((effect === E.GUST || effect === E.FLY_DOUBLE) && def.onAir) powerMul = 20;
    else if ((effect === E.EARTHQUAKE || effect === E.MAGNITUDE) && def.underground) powerMul = 20;
    else if ((effect === E.SURF || effect === E.WHIRLPOOL) && def.underwater) powerMul = 20;
    else if (effect === E.STOMP && def.minimized) powerMul = 20;
    if (RECKLESS.has(effect) && abilityOf(atk) === "RECKLESS") powerMul = 12;
  }

  // ---------- Beat Up: its own typeless formula per party member ----------
  if (effect === E.BEAT_UP) {
    const party = ctx.beatUpParty?.length ? ctx.beatUpParty : [atk.species];
    const defBase = speciesOf(def.species)?.baseStats.def || 1;
    const per = party.map((sp) => {
      const baseAtk = speciesOf(sp)?.baseStats.atk ?? 0;
      let d = div(div(baseAtk * move.power * (div(atk.level * 2, 5) + 2), defBase), 50) + 2;
      if (ctx.helpingHand) d = div(d * 15, 10);
      d *= critMul;
      return variance(d);
    });
    return {
      rolls: per[0].map((_, i) => per.reduce((t, r) => t + r[i], 0)),
      moveType, effectiveness: 1, basePower: move.power, attack: 0, defense: defBase, isCrit: crit, critChance, ...survival,
      note: `${party.length} hit${party.length > 1 ? "s" : ""}, each from a party member's base Attack against the target's base Defense; typeless. Totals add the same roll for every hit.`,
    };
  }

  // ---------- BattleSystem_CalcMoveDamage ----------
  const base = baseDamage(battle, move, moveType, inPower, powerMul, critMul, atkHp, atkAlly, defAlly, weather, fog, ctx);
  notes.push(...base.notes);

  // Future Sight / Doom Desire: worked out when used, no crit; the hit two turns later is typeless.
  if (effect === E.FUTURE_SIGHT) {
    return {
      rolls: variance(base.damage), moveType, effectiveness: 1, basePower: base.power, attack: base.attack, defense: base.defense,
      isCrit: false, critChance: 0, ...survival,
      note: "Hits two turns later with the damage worked out now: no crit, no STAB, no type effectiveness.",
    };
  }

  if (!struggle && ts.block) return empty({ moveType, effectiveness: 0, note: ts.block, critChance });

  // BattleScript_CalcMoveDamage: crit, Life Orb, Metronome, Me First.
  let dmg = base.damage * critMul;
  if (atkHold.effect === H.HP_DRAIN_ON_ATK) dmg = div(dmg * (100 + atkHold.param), 100);
  if (atkHold.effect === H.BOOST_REPEATED) dmg = div(dmg * (10 + Math.max(0, Math.min(10, ctx.sameMoveTurns ?? 0))), 10);
  if (ctx.meFirst) dmg = div(dmg * 15, 10);

  let rolls = variance(dmg).map(applyType);
  if (effect === E.FALSE_SWIPE) {
    rolls = rolls.map((d) => Math.min(d, Math.max(0, def.hp - 1)));
    notes.push("False Swipe leaves the target at 1 HP at least.");
  }

  const result: DamageResult = {
    rolls, moveType, effectiveness: struggle ? 1 : ts.effectiveness, basePower: base.power,
    attack: base.attack, defense: base.defense, isCrit: crit, critChance, ...survival,
    ...(notes.length ? { note: notes.join(" ") } : {}),
  };
  if (effect === E.MULTI_HIT) {
    if (abilityOf(atk) === "SKILLLINK") result.hits = [{ count: 5, chance: 1 }];
    else if (ctx.hitCount && ctx.hitCount >= 2 && ctx.hitCount <= 5) result.hits = [{ count: ctx.hitCount, chance: 1 }];
    else result.hits = MULTI_HIT_ODDS;
  } else if (effect === E.HIT_TWICE || effect === E.TWINEEDLE) {
    result.hits = [{ count: 2, chance: 1 }];
  }
  return result;
}

interface Base {
  damage: number;
  power: number;
  /** The attacking and defending stats after items, abilities and stages, as the formula used them. */
  attack: number;
  defense: number;
  notes: string[];
}

/** BattleSystem_CalcMoveDamage, "+ 2" included. */
function baseDamage(battle: Battle, move: PkMove, moveType: string, inPower: number, powerMul: number, critMul: number,
  atkHp: number, atkAlly: Battler | undefined, defAlly: Battler | undefined, weather: Weather,
  fog: boolean, ctx: MoveContext): Base {
  const { field, attacker: a, defender: d, defenderSide } = battle;
  const notes: string[] = [];
  const ah = holdOf(a), dh = holdOf(d);
  const aAb = abilityOf(a);
  const effect = effectOf(move);
  const num = moveNum(move);
  const physical = categoryOf(move) === "physical";
  const ig = (ab: string) => ignorable(a, d, ab);

  let power = inPower === 0 ? move.power : inPower;
  power = div(power * powerMul, 10);
  if (a.charged && moveType === "Electric") power *= 2;
  if (ctx.helpingHand) power = div(power * 15, 10);
  if (aAb === "TECHNICIAN" && num !== MOVE_STRUGGLE && power <= 60) power = div(power * 15, 10);

  let attack = a.stats.atk, defense = d.stats.def, spAttack = a.stats.spa, spDefense = d.stats.spd;
  if (aAb === "HUGEPOWER" || aAb === "PUREPOWER") attack *= 2;
  if (aAb === "SLOWSTART" && a.slowStartActive) attack = div(attack, 2);
  if (TYPE_BOOST[ah.effect] === moveType) power = div(power * (100 + ah.param), 100);
  if (ah.effect === H.CHOICE_ATK) attack = div(attack * 150, 100);
  if (ah.effect === H.CHOICE_SPATK) spAttack = div(spAttack * 150, 100);
  const lati = (b: Battler) => speciesIs(b, 380, "LATIAS") || speciesIs(b, 381, "LATIOS");
  if (ah.effect === H.LATI_SPECIAL && lati(a)) spAttack = div(spAttack * 150, 100);
  if (dh.effect === H.LATI_SPECIAL && lati(d)) spDefense = div(spDefense * 150, 100);
  if (ah.effect === H.CLAMPERL_SPATK && speciesIs(a, 366, "CLAMPERL")) spAttack *= 2;
  if (dh.effect === H.CLAMPERL_SPDEF && speciesIs(d, 366, "CLAMPERL")) spDefense *= 2;
  if (ah.effect === H.PIKA_SPATK_UP && speciesIs(a, 25, "PIKACHU")) power *= 2;
  if (dh.effect === H.DITTO_DEF_UP && speciesIs(d, 132, "DITTO")) defense *= 2;
  if (ah.effect === H.CUBONE_ATK_UP && (speciesIs(a, 104, "CUBONE") || speciesIs(a, 105, "MAROWAK"))) attack *= 2;
  const orb = (effect: number, dex: number, name: string, types: string[]) => {
    if (ah.effect === effect && types.includes(moveType) && speciesIs(a, dex, name) && (effect !== H.GIRATINA_BOOST || !a.transformed))
      power = div(power * (100 + ah.param), 100);
  };
  orb(H.DIALGA_BOOST, 483, "DIALGA", ["Dragon", "Steel"]);
  orb(H.PALKIA_BOOST, 484, "PALKIA", ["Dragon", "Water"]);
  orb(H.GIRATINA_BOOST, 487, "GIRATINA", ["Dragon", "Ghost"]);
  if (ah.effect === H.POWER_UP_PHYS && physical) power = div(power * (100 + ah.param), 100);
  if (ah.effect === H.POWER_UP_SPEC && !physical) power = div(power * (100 + ah.param), 100);
  if (ig("THICKFAT") && (moveType === "Fire" || moveType === "Ice")) power = div(power, 2);
  if (aAb === "HUSTLE") attack = div(attack * 150, 100);
  if (aAb === "GUTS" && a.status !== "none") attack = div(attack * 150, 100);
  if (ig("MARVELSCALE") && d.status !== "none") defense = div(defense * 150, 100);
  const ourSide = [a, atkAlly].filter((b): b is Battler => !!b && b.hp > 0);
  const theirSide = [d, defAlly].filter((b): b is Battler => !!b && b.hp > 0);
  if (aAb === "PLUS" && ourSide.some((b) => hasAbility(b, "MINUS"))) spAttack = div(spAttack * 150, 100);
  if (aAb === "MINUS" && ourSide.some((b) => hasAbility(b, "PLUS"))) spAttack = div(spAttack * 150, 100);
  if (moveType === "Electric" && field.mudSport) power = div(power, 2);
  if (moveType === "Fire" && field.waterSport) power = div(power, 2);
  const pinch = atkHp <= div(a.stats.hp, 3);
  if (pinch && ((moveType === "Grass" && aAb === "OVERGROW") || (moveType === "Fire" && aAb === "BLAZE")
      || (moveType === "Water" && aAb === "TORRENT") || (moveType === "Bug" && aAb === "SWARM")))
    power = div(power * 150, 100);
  if (moveType === "Fire" && ig("HEATPROOF")) power = div(power, 2);
  if (moveType === "Fire" && ig("DRYSKIN")) power = div(power * 125, 100);

  let atkStage = stageOf(a, physical ? "atk" : "spa");
  let defStage = stageOf(d, physical ? "def" : "spd");
  if (aAb === "SIMPLE") atkStage = clampStage(atkStage * 2);
  if (ig("SIMPLE")) defStage = clampStage(defStage * 2);
  if (ig("UNAWARE")) atkStage = 0;
  if (aAb === "UNAWARE") defStage = 0;

  if (aAb === "RIVALRY" && a.gender && d.gender && a.gender !== "N" && d.gender !== "N")
    power = div(power * (a.gender === d.gender ? 125 : 75), 100);
  if (aAb === "IRONFIST" && PUNCHING.has(num)) power = div(power * 12, 10);

  // NO_CLOUD_NINE: `weather` is already "none" under Cloud Nine / Air Lock.
  if (weather === "sun" && aAb === "SOLARPOWER") spAttack = div(spAttack * 15, 10);
  if (weather === "sand" && isOfType(d, "Rock")) spDefense = div(spDefense * 15, 10);
  if (weather === "sun" && ourSide.some((b) => hasAbility(b, "FLOWERGIFT"))) attack = div(attack * 15, 10);
  if (weather === "sun" && aAb !== "MOLDBREAKER" && theirSide.some((b) => hasAbility(b, "FLOWERGIFT"))) spDefense = div(spDefense * 15, 10);
  if (effect === E.EXPLOSION) defense = div(defense, 2);

  const crit = critMul > 1;
  const A = physical ? attack : spAttack;
  const D = physical ? defense : spDefense;
  const usedAtk = crit && atkStage <= 0 ? A : applyStage(A, atkStage);
  const usedDef = crit && defStage >= 0 ? D : applyStage(D, defStage);
  let damage = usedAtk * power * (div(a.level * 2, 5) + 2);
  damage = div(damage, Math.max(1, usedDef));
  damage = div(damage, 50);

  const doubles = !!field.doubles;
  const defSideUp = theirSide.length;
  if (physical && a.status === "brn" && aAb !== "GUTS") damage = div(damage, 2);
  const screen = physical ? defenderSide.reflect : defenderSide.lightScreen;
  if (screen && !crit && effect !== E.BRICK_BREAK) damage = doubles && defSideUp === 2 ? div(damage * 2, 3) : div(damage, 2);
  const range = rangeOf(move);
  if (doubles && range === "adjacentOpponents" && defSideUp === 2) {
    damage = div(damage * 3, 4);
    notes.push("Hits both foes: ×0.75.");
  }
  // RANGE_ALL_ADJACENT: two or more battlers up besides the target (the user counts, unless Explosion felled it).
  const othersUp = [a.hp > 0 && atkHp > 0 ? a : undefined, atkAlly, defAlly].filter((b) => b && b.hp > 0).length;
  if (doubles && range === "allAdjacent" && othersUp >= 2) {
    damage = div(damage * 3, 4);
    notes.push("Hits everyone around: ×0.75.");
  }
  if (weather === "rain") {
    if (moveType === "Fire") damage = div(damage, 2);
    else if (moveType === "Water") damage = div(damage * 15, 10);
  }
  if ((weather === "rain" || weather === "sand" || weather === "hail" || fog) && num === MOVE_SOLAR_BEAM) damage = div(damage, 2);
  if (weather === "sun") {
    if (moveType === "Fire") damage = div(damage * 15, 10);
    else if (moveType === "Water") damage = div(damage, 2);
  }
  if (a.flashFire && moveType === "Fire") damage = div(damage * 15, 10);
  return { damage: damage + 2, power, attack: usedAtk, defense: usedDef, notes };
}

// ---------- The AI's estimate (TrainerAI_CalcDamage) ----------

/** `formulaOnly`: the damage as the trainer AI estimates it (trainer_ai.c TrainerAI_CalcDamage): the input power and
 *  type its move-id switch gives (Natural Gift, Judgment, Hidden Power, Gyro Ball, Return, Frustration, Low Kick, Grass
 *  Knot; `ctx.fixedBasePower` overrides the power, e.g. for its Magnitude draw), CalcMoveDamage with no crit and
 *  powerMul 10, then ApplyTypeChart (an immunity, Levitate, Magnet Rise or Wonder Guard makes it 0). Dragon Rage,
 *  Sonic Boom, Seismic Toss and Night Shade are fixed and skip STAB and the chart. Psywave's id (149; Platinum Kaizo's
 *  Triple Axel) is estimated from a random draw: not done here; nor is Magnitude's (222; Platinum Kaizo's Bulldoze) unless
 *  `ctx.fixedBasePower` gives the drawn power. No absorbing abilities, no move-specific failures, no berries.
 *  The 16 rolls are the AI's variance, applied LAST: Divide(d × (85 + i), 100). */
function formulaDamage(battle: Battle, move: PkMove, ctx: MoveContext): DamageResult {
  const { field, attacker: atk, defender: def } = battle;
  const num = moveNum(move);
  const empty = (note: string): DamageResult => ({
    rolls: [], moveType: typeName(move.type), effectiveness: 1, basePower: 0, attack: 0, defense: 0, isCrit: false, critChance: 0, note,
  });
  if (num === 149) return empty("The AI estimates this move id (Psywave's) as level × (rand % 11 + 5) / 10.");
  if (num === 222 && !ctx.fixedBasePower) return empty("The AI estimates this move id (Magnitude's) with a random Magnitude power (10–150).");
  const itemOn = !!atk.item && !atk.embargo && abilityOf(atk) !== "KLUTZ";
  let power = 0;
  let type = "";
  let fixedDmg = 0;
  switch (num) {
    case 363: { // Natural Gift
      const gift = itemOn ? itemOf(atk.item)?.naturalGift : undefined;
      if (gift) { power = gift.power; type = typeName(gift.type); }
      break;
    }
    case 449: { // Judgment
      const h = holdOf(atk).effect;
      if (isPlate(h)) type = TYPE_BOOST[h];
      break;
    }
    case 237: { const hp = hiddenPower(atk.ivs); power = hp.power; type = hp.type; break; }
    case 360: {
      const w = weatherOf(field, [atk, def]);
      power = Math.min(150, 1 + div(25 * speedStat(def, w, !!battle.defenderSide.tailwind), Math.max(1, speedStat(atk, w, !!battle.attackerSide.tailwind))));
      break;
    }
    case 82: fixedDmg = 40; break;
    case 49: fixedDmg = 20; break;
    case 69: case 101: fixedDmg = atk.level; break;
    case 216: power = div((atk.friendship ?? MAX_FRIENDSHIP) * 10, 25); break;
    case 218: power = div((MAX_FRIENDSHIP - (atk.friendship ?? MAX_FRIENDSHIP)) * 10, 25); break;
    case 67: case 447: {
      const w = speciesOf(def.species)?.weight ?? 0;
      power = (LOW_KICK.find(([t]) => t >= w) ?? [0, 120])[1];
      break;
    }
  }
  if (ctx.fixedBasePower) power = ctx.fixedBasePower;
  let moveType = type || typeName(move.type);
  if (abilityOf(atk) === "NORMALIZE") moveType = "Normal";
  const everyone = present([atk, def, field.doubles ? battle.attackerAlly : undefined, field.doubles ? battle.defenderAlly : undefined]);
  const alive = (b?: Battler) => (b && b.hp > 0 ? b : undefined);
  const base = fixedDmg ? undefined : baseDamage(battle, move, moveType, power, 10, 1, effectOf(move) === E.EXPLOSION ? 0 : atk.hp,
    field.doubles ? alive(battle.attackerAlly) : undefined, field.doubles ? alive(battle.defenderAlly) : undefined,
    weatherOf(field, everyone), fogOf(field, everyone), ctx);
  const ts = typeStepOf(atk, def, field, move, moveType);
  let d = fixedDmg || base!.damage;
  if (!fixedDmg && num !== MOVE_STRUGGLE) {
    if (isOfType(atk, moveType)) d = abilityOf(atk) === "ADAPTABILITY" ? d * 2 : div(d * 15, 10);
    for (const m of ts.mults) if (d) d = divide(d * m, 10);
    const h = holdOf(atk);
    if (ts.se && !ts.block) {
      if (ignorable(atk, def, "FILTER") || ignorable(atk, def, "SOLIDROCK")) d = divide(d * 3, 4);
      if (h.effect === H.POWER_UP_SE) d = div(d * (100 + h.param), 100);
    }
    if (ts.nve && !ts.block && abilityOf(atk) === "TINTEDLENS") d *= 2;
  }
  if (ts.block && num !== MOVE_STRUGGLE) d = 0;
  return {
    rolls: Array.from({ length: 16 }, (_, i) => divide(d * (85 + i), 100)),
    moveType, effectiveness: num === MOVE_STRUGGLE ? 1 : ts.effectiveness, basePower: base?.power ?? 0,
    attack: base?.attack ?? 0, defense: base?.defense ?? 0, isCrit: false, critChance: 0, ...(fixedDmg ? { fixed: true } : {}),
  };
}

