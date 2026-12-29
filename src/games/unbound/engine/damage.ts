// Pokémon Unbound's damage formula: CFRU (Complete Fire Red Upgrade @ b637a27, built with UNBOUND defined).
// Follows src/damage_calc.c (critcalc, damagecalc → CalculateBaseDamage, GetBasePower, AdjustBasePower, typecalc /
// TypeCalc / ModulateDmgByType, GetMoveTypeSpecial, the random roll and AdjustDamage), with move blocking from
// ability_battle_effects.c / attackcanceler.c, fixed damage from general_bs_commands.c and speed from
// battle_start_turn_start.c. Our own code: the rules are CFRU's, the code is not copied.
//
// CFRU does its sums with plain integer percentages (x * 15 / 10, x * 13 / 10, x / 2...), in its own order: the base
// formula with every attack/defense change folded into the stats, then the final-damage changes, then the critical
// hit (x15/10), then STAB and type effectiveness (each type step at least 1), then the random roll (85-100%).
//
// Not modelled: Z-Moves, Dynamax / Max Moves, raids and raid shields, totem boosts, Unbound's special battle modes
// (Magnet Rise, Pixie, Shadow Shield, Bad Thoughts, Battle Circus...), Illusion, Fusion Flare / Fusion Bolt, Round,
// Pledge combinations, Swamp, Roost's typeless state, Substitute.
//
// Radical Red runs on CFRU too, built its own way (not as Unbound). When it is the installed game (cfruGame), the
// rules marked "RR:" apply: its build switches (OLD_EXPLOSION_BOOST, OLD_GEM_BOOST, FROSTBITE) and its reworked or new
// abilities, items and moves, as rr-calc (github.com/kvarflow/rr-calc @ b40777d, MIT; calc/src/mechanics/gen789.ts,
// util.ts) has them, per rr-calc. Its multipliers are written as CFRU-style integer percentages where rr-calc's 4096ths
// are a round factor; where they aren't, rr-calc's 4096ths are used as they are (a guess at the game's arithmetic).

import { cfruGame, items, moves, species as allSpecies } from "../../cfru/data.ts";
import type { Move } from "../../../data/types.ts";
import type { Battle, Battler, Field, MoveContext, Side } from "../../../engine/battle.ts";
import type { DamageResult } from "../../../engine/damage.ts";
import {
  applyStage, canTransferItem, dexNum, div, hasStatus, holdOfItem, inTable, isBerry, isOfType, isPoisoned, isSoundMove,
  NONE, rrMoveFlag, Scene, speciesOf, stageOf, typeMul, typesOf, type Hold,
} from "./common.ts";
import {
  FLING_POWER, RR_BONE_MOVES, RR_KICK_MOVES, RR_SLICING_MOVES, RR_TWO_STRIKES, RR_TWO_TO_FIVE_STRIKES, RR_WIND_MOVES,
} from "./tables.ts";

export type { DamageResult };

/** sCriticalHitChances (Gen 7 odds, the default): 1 in N per stage. */
const CRIT_ODDS = [24, 8, 2, 1, 1];

/** Random() % 3 picks 2, 3, or 4-5 (then a coin flip). */
const MULTI_HIT_ODDS = [
  { count: 2, chance: 1 / 3 },
  { count: 3, chance: 1 / 3 },
  { count: 4, chance: 1 / 6 },
  { count: 5, chance: 1 / 6 },
];

/** Two-turn moves: Parental Bond skips them. */
const TWO_TURN_EFFECTS = new Set([
  "EFFECT_SKULL_BASH", "EFFECT_RAZOR_WIND", "EFFECT_SKY_ATTACK", "EFFECT_SOLARBEAM", "EFFECT_SEMI_INVULNERABLE", "EFFECT_BIDE",
]);

const ABSORBS: Record<string, string> = {
  ABILITY_VOLTABSORB: "Electric",
  ABILITY_WATERABSORB: "Water",
  ABILITY_DRYSKIN: "Water",
  ABILITY_MOTORDRIVE: "Electric",
  ABILITY_LIGHTNINGROD: "Electric",
  ABILITY_STORMDRAIN: "Water", // also Magcargo's "Evaporate", the same ability number in CFRU
  ABILITY_SAPSIPPER: "Grass",
  ABILITY_FLASHFIRE: "Fire",
};

const ATE_TYPES: Record<string, string> = {
  ABILITY_REFRIGERATE: "Ice",
  ABILITY_PIXILATE: "Fairy",
  ABILITY_AERILATE: "Flying",
  ABILITY_GALVANIZE: "Electric",
};

const UNNERVE = new Set(["ABILITY_UNNERVE", "ABILITY_ASONE_GRIM", "ABILITY_ASONE_CHILLING"]);

const HIDDEN_POWER_TYPES = ["Fighting", "Flying", "Poison", "Ground", "Rock", "Bug", "Ghost", "Steel", "Fire", "Water",
  "Grass", "Electric", "Psychic", "Ice", "Dragon", "Dark"];

export function calculateDamage(battle: Battle, moveId: string, ctx: MoveContext = {}): DamageResult {
  const { field, attacker: atk, defender: def, attackerSide, defenderSide } = battle;
  const move: Move | undefined = moves[moveId];
  const isCrit = !!ctx.isCrit;
  const empty = (extra: Partial<DamageResult>): DamageResult => ({
    rolls: [], moveType: move?.type ?? "Normal", effectiveness: 1, basePower: 0, attack: 0, defense: 0, isCrit, critChance: 0, ...extra,
  });
  if (!move) return empty({ note: "Unknown move." });
  if (move.category === "Status" || move.power === 0) return empty({ note: "Status move: no damage." });

  const alive = (b?: Battler) => (b && b.hp > 0 ? b : undefined);
  const atkAlly = field.doubles ? alive(battle.attackerAlly) : undefined;
  const defAlly = field.doubles ? alive(battle.defenderAlly) : undefined;
  const scene = new Scene(field, [atk, def, atkAlly, defAlly], atk, moveId);
  const ability = (b: Battler) => scene.ability(b);
  const atkAbility = ability(atk);
  const defAbility = ability(def);
  const atkHold = scene.hold(atk);
  const defHold = scene.hold(def);
  const effect = move.effect;
  const isStruggle = moveId === "MOVE_STRUGGLE";
  /** Radical Red's rules (see the top of the file). */
  const rr = cfruGame === "radicalred";

  // ---------- Moves that hit more than once with different damage: add the hits up ----------

  // Beat Up: one hit per party member that is alive and has no status; each hit's power comes from that member's
  // base Attack (baseAttack / 10 + 5), the rest of the formula uses the user.
  // RR: Beat Up is a plain 25-power move that hits 2-5 times (rr-calc's RR_PATCH), handled with the multi-hit moves.
  if (effect === "EFFECT_BEAT_UP" && !rr && ctx.beatUpPower === undefined && !ctx.formulaOnly) {
    const party = ctx.beatUpParty?.length ? ctx.beatUpParty : [atk.species];
    const each = party.map((sp) =>
      calculateDamage(battle, moveId, { ...ctx, beatUpPower: div(allSpecies[sp]?.baseStats.atk ?? 0, 10) + 5 }));
    const first = each[0];
    if (!first.rolls.length) return first;
    return {
      ...first,
      rolls: first.rolls.map((_, i) => each.reduce((t, r) => t + r.rolls[i], 0)),
      basePower: each.reduce((t, r) => t + r.basePower, 0),
      ...(party.length > 1 ? { hangsOn: undefined } : {}),
      note: `${party.length} hit${party.length > 1 ? "s" : ""} (powers ${each.map((r) => r.basePower).join(", ")}); totals add the same roll for every hit.`,
    };
  }

  // Triple Kick / Triple Axel: 3 hits; each hit adds 10 (Triple Axel 20) to the power before it lands, so 10/20/30 or
  // 20/40/60. Hits after the first check accuracy again unless the user has Skill Link, and a miss ends the move.
  if (effect === "EFFECT_TRIPLE_KICK" && ctx.tripleKickPower === undefined && !ctx.formulaOnly) {
    const n = ctx.hitCount && ctx.hitCount >= 1 && ctx.hitCount <= 3 ? ctx.hitCount : 3;
    // RR: Triple Kick goes up by 20 like Triple Axel (rr-calc gen789.ts: both are hit * 20).
    const step = moveId === "MOVE_TRIPLEAXEL" || rr ? 20 : 10;
    const each = [1, 2, 3].slice(0, n).map((k) => calculateDamage(battle, moveId, { ...ctx, tripleKickPower: step * k }));
    const first = each[0];
    if (!first.rolls.length) return first;
    const sure = atkAbility === "ABILITY_SKILLLINK" || atkAbility === "ABILITY_NOGUARD" || defAbility === "ABILITY_NOGUARD";
    const a = sure ? 1 : (move.accuracy || 100) / 100;
    return {
      ...first,
      rolls: first.rolls.map((_, i) => each.reduce((t, r) => t + r.rolls[i], 0)),
      basePower: each[n - 1].basePower,
      ...(n > 1 ? { hangsOn: undefined } : {}),
      tripleKick: {
        count: n,
        powers: each.map((r) => r.basePower),
        perHit: each.map((r) => [r.rolls[0], r.rolls[r.rolls.length - 1]] as [number, number]),
        odds: [1 - a, a * (1 - a), a * a],
        sure,
      },
      note: undefined,
    };
  }

  // Parental Bond: a second hit at a quarter of the damage.
  // RR: ORAORAORAORA gives punching moves a second hit at half the damage (rr-calc gen789.ts: the "child" hit at 2048/4096).
  const ora = rr && atkAbility === "ABILITY_ORAORAORAORA" && inTable(moveId, "gPunchingMoves");
  if (
    ctx.parentalBondSecondHit === undefined && !ctx.formulaOnly && (atkAbility === "ABILITY_PARENTALBOND" || ora) &&
    !inTable(moveId, "gParentalBondBannedMoves") && !TWO_TURN_EFFECTS.has(effect) &&
    !["EFFECT_0HKO", "EFFECT_MULTI_HIT", "EFFECT_TRIPLE_KICK", "EFFECT_DOUBLE_HIT"].includes(effect) &&
    !inTable(moveId, "gTwoToFiveStrikesMoves") && !inTable(moveId, "gTwoStrikesMoves") &&
    !(rr && (RR_TWO_TO_FIVE_STRIKES.has(moveId) || RR_TWO_STRIKES.has(moveId))) &&
    !(field.doubles && move.target === "MOVE_TARGET_BOTH" && !!defAlly) &&
    !(field.doubles && move.target === "MOVE_TARGET_FOES_AND_ALLY" && [def, defAlly, atkAlly].filter(alive).length >= 2)
  ) {
    const first = calculateDamage(battle, moveId, { ...ctx, parentalBondSecondHit: false });
    if (!first.rolls.length || first.fixed) return first;
    const second = calculateDamage(battle, moveId, { ...ctx, parentalBondSecondHit: true });
    return {
      ...first,
      rolls: first.rolls.map((d, i) => d + (second.rolls[i] ?? 0)),
      hangsOn: undefined,
      note: `${ora ? "ORAORAORAORA" : "Parental Bond"}: two hits, the second at ${ora ? "1/2" : "1/4"} (${first.rolls[0]}-${first.rolls[15]} + ${second.rolls[0]}-${second.rolls[15]}); totals add the same roll for both.`,
    };
  }

  // ---------- Move type ----------
  const isTypeException = inTable(moveId, "gTypeChangeExceptionMoves");
  // Whether an -ate ability or Normalize changes the type (and so boosts the power).
  const ateCanChange =
    !atk.electrified && !isTypeException &&
    ((move.type === "Normal" && !!ATE_TYPES[atkAbility]) || atkAbility === "ABILITY_NORMALIZE");
  const moveType = ((): string => {
    if (atk.electrified) return "Electric";
    if (isTypeException) {
      let t = move.type;
      switch (moveId) {
        case "MOVE_HIDDENPOWER": {
          const iv = atk.ivs ?? { hp: 31, atk: 31, def: 31, spe: 31, spa: 31, spd: 31 };
          const bits = (iv.hp & 1) | ((iv.atk & 1) << 1) | ((iv.def & 1) << 2) | ((iv.spe & 1) << 3) |
            ((iv.spa & 1) << 4) | ((iv.spd & 1) << 5);
          t = HIDDEN_POWER_TYPES[div(15 * bits, 63)];
          break;
        }
        case "MOVE_WEATHERBALL":
          if (scene.weatherHasEffect) {
            if (scene.rain && !scene.umbrella(atk)) t = "Water";
            else if (scene.sand) t = "Rock";
            else if (scene.sun && !scene.umbrella(atk)) t = "Fire";
            else if (scene.hail) t = "Ice";
          }
          break;
        case "MOVE_NATURALGIFT":
          t = isBerry(atk.item) ? (items[atk.item!]?.naturalGift?.type ?? "Normal") : "Normal";
          break;
        case "MOVE_JUDGMENT":
          t = atkHold.effect === "HOLD_EFFECT_PLATE" && atkHold.type ? atkHold.type : "Normal";
          break;
        case "MOVE_MULTIATTACK":
          t = atkHold.effect === "HOLD_EFFECT_MEMORY" && atkHold.type && dexNum(atk.species) === 773 ? atkHold.type : "Normal";
          break;
        case "MOVE_TECHNOBLAST":
          t = atkHold.effect === "HOLD_EFFECT_DRIVE" && atkHold.type ? atkHold.type : "Normal";
          break;
        case "MOVE_REVELATIONDANCE": {
          const [t1, t2, t3] = typesOf(atk);
          t = t1 !== "Mystery" ? t1 : t2 !== "Mystery" ? t2 : t3 !== "Mystery" && t3 !== "Blank" ? t3 : "Mystery";
          break;
        }
        case "MOVE_AURAWHEEL":
          if (atk.species === "SPECIES_MORPEKO_HANGRY") t = "Dark";
          break;
        case "MOVE_TERRAINPULSE":
          if (scene.touchesTerrain(atk)) {
            t = { none: "Normal", electric: "Electric", grassy: "Grass", misty: "Fairy", psychic: "Psychic" }[field.terrain];
          }
          break;
      }
      if (t === "Normal" && field.ionDeluge) t = "Electric";
      return t;
    }
    if (move.type === "Normal" && field.ionDeluge && !ateCanChange) return "Electric";
    if (move.type === "Normal" && ATE_TYPES[atkAbility]) return ATE_TYPES[atkAbility];
    if (atkAbility === "ABILITY_NORMALIZE") return "Normal";
    if (atkAbility === "ABILITY_LIQUIDVOICE" && isSoundMove(moveId)) return "Water";
    return move.type;
  })();

  /** Reflect / Light Screen / Aurora Veil: 2/3 in doubles with two targets standing, else 1/2. */
  const screens = (dmg: number, screenUp: boolean, crit: boolean): number => {
    if ((screenUp || defenderSide.auroraVeil) && !crit && atkAbility !== "ABILITY_INFILTRATOR") {
      if (field.doubles && [def, defAlly].filter(alive).length >= 2) return div(dmg * 2, 3);
      return div(dmg, 2);
    }
    return dmg;
  };

  // ---------- Physical or special ----------
  let split: "Physical" | "Special" = move.category === "Special" ? "Special" : "Physical";
  let splitNote: string | undefined;
  if (inTable(moveId, "gMovesThatChangePhysicality")) {
    // Photon Geyser: special unless the staged Attack is higher.
    split = applyStage(atk.stats.spa, stageOf(atk, "spa")) >= applyStage(atk.stats.atk, stageOf(atk, "atk")) ? "Special" : "Physical";
  } else if (moveId === "MOVE_SHELLSIDEARM") {
    // Worked out before the turn from raw stats with stat stages and screens.
    // Quirk: Wonder Room swaps only the target's stages here, not its stats.
    const lvl = div(2 * atk.level, 5) + 2;
    const atkS = applyStage(atk.stats.atk, stageOf(atk, "atk"));
    const spaS = applyStage(atk.stats.spa, stageOf(atk, "spa"));
    const defS = applyStage(def.stats.def, stageOf(def, field.wonderRoom ? "spd" : "def"));
    const spdS = applyStage(def.stats.spd, stageOf(def, field.wonderRoom ? "def" : "spd"));
    const physical = screens(div(div(lvl * move.power * atkS, Math.max(1, defS)), 50), !!defenderSide.reflect, false);
    const special = screens(div(div(lvl * move.power * spaS, Math.max(1, spdS)), 50), !!defenderSide.lightScreen, false);
    if (physical > special) split = "Physical";
    else if (special > physical) split = "Special";
    else splitNote = "Shell Side Arm: a tie is a coin flip (shown as special).";
  }
  const isPhysical = split === "Physical";
  const isSpecial = split === "Special";

  // Contact: the move's flag (Shell Side Arm when physical), not with Long Reach or Protective Pads.
  const contactMove = moveId === "MOVE_SHELLSIDEARM" ? isPhysical : move.flags.includes("FLAG_MAKES_CONTACT");
  const makesContact = contactMove && atkAbility !== "ABILITY_LONGREACH" && atkHold.effect !== "HOLD_EFFECT_PROTECTIVE_PADS";

  const atkGrounded = scene.grounded(atk);
  const defGrounded = scene.grounded(def);

  // ---------- Moves that fail or are blocked before any damage ----------
  const priority = priorityOf();
  // The Gem is used up just before the hit (and boosts it).
  const gemActive = atkHold.effect === "HOLD_EFFECT_GEM" && atkHold.type === moveType && effect !== "EFFECT_PLEDGE";
  if (!ctx.formulaOnly) {
    // RR (Gen 9): Hydro Steam still works in the extremely harsh sunlight.
    if (scene.weatherHasEffect && ((moveType === "Fire" && scene.primalRain) || (moveType === "Water" && scene.primalSun && !(rr && moveId === "MOVE_HYDROSTEAM"))))
      return empty({ moveType, effectiveness: 0, note: "Fails in this weather." });
    const wholeField = inTable(moveId, "gSpecialWholeFieldMoves") || move.target === "MOVE_TARGET_OPPONENTS_FIELD";
    if (
      (defAbility === "ABILITY_SOUNDPROOF" && isSoundMove(moveId)) ||
      (defAbility === "ABILITY_BULLETPROOF" && inTable(moveId, "gBallBombMoves")) ||
      (defAbility === "ABILITY_OVERCOAT" && inTable(moveId, "gPowderMoves")) ||
      (defAbility === "ABILITY_DAZZLING" && priority > 0 && !wholeField) ||
      (defAlly && ability(defAlly) === "ABILITY_DAZZLING" && priority > 0 && !wholeField) ||
      // RR (Gen 9 abilities, per rr-calc gen789.ts): Armor Tail blocks priority like Dazzling; Wind Rider takes wind moves.
      (rr && (defAbility === "ABILITY_ARMORTAIL" || (!!defAlly && ability(defAlly) === "ABILITY_ARMORTAIL")) && priority > 0 && !wholeField) ||
      (rr && defAbility === "ABILITY_WINDRIDER" && rrMoveFlag(moveId, "FLAG_WIND", RR_WIND_MOVES))
    )
      return empty({ moveType, effectiveness: 0, note: "Blocked by the target's ability." });
    if (field.terrain === "psychic" && defGrounded && priority > 0 && !wholeField)
      return empty({ moveType, effectiveness: 0, note: "Psychic Terrain blocks priority moves against a grounded target." });
    if (ABSORBS[defAbility] === moveType)
      return empty({ moveType, effectiveness: 0, note: "Absorbed by the target's ability." });
    // RR, per rr-calc gen789.ts: Earth Eater takes Ground moves, Well-Baked Body Fire moves, and Radical Red's
    // Mountaineer Rock moves. Quirk kept from rr-calc: Bone Zone doesn't get past Earth Eater.
    if (rr && ((defAbility === "ABILITY_EARTHEATER" && moveType === "Ground") ||
        (defAbility === "ABILITY_WELLBAKEDBODY" && moveType === "Fire") ||
        (defAbility === "ABILITY_MOUNTAINEER" && moveType === "Rock")))
      return empty({ moveType, effectiveness: 0, note: "Absorbed by the target's ability." });
  }

  // ---------- Type effectiveness ----------
  /** RR: Bone Zone with a bone move (rr-calc's isBone list). */
  const boneZone = rr && atkAbility === "ABILITY_BONEZONE" && rrMoveFlag(moveId, "FLAG_BONE", RR_BONE_MOVES);
  const type = typeCalc();
  if (type.noEffect || type.missed) return empty({ moveType, effectiveness: 0, note: type.why ?? "Doesn't affect the target." });
  const effectiveness = type.mults.reduce((e, m) => (e * m) / 10, 1);

  // ---------- What happens to a hit that would KO ----------
  const defFullHp = def.hp >= def.stats.hp;
  const survival: Partial<DamageResult> = {};
  const sash = def.item === "ITEM_FOCUS_SASH" || !!defHold.sash;
  if (defAbility === "ABILITY_STURDY" && defFullHp) survival.hangsOn = "Sturdy";
  else if (defHold.effect === "HOLD_EFFECT_FOCUS_BAND" && sash && defFullHp) survival.hangsOn = "Focus Sash";
  else if (defHold.effect === "HOLD_EFFECT_FOCUS_BAND" && !sash) survival.focusBand = defHold.quality || 10;
  let disguiseNote: string | undefined;
  if (!def.transformed && defAbility === "ABILITY_DISGUISE" && def.species === "SPECIES_MIMIKYU") {
    survival.disguise = true;
    // Quirk: the chip is 1/8 of its current HP, not its max HP.
    disguiseNote = `Disguise takes the hit; Mimikyu then loses 1/8 of its current HP (${Math.max(1, div(def.hp, 8))}).`;
  } else if (!def.transformed && defAbility === "ABILITY_ICEFACE" && def.species === "SPECIES_EISCUE" && isPhysical) {
    survival.disguise = true;
    disguiseNote = "Ice Face takes the hit.";
  }

  // ---------- Fixed damage (immunities and Wonder Guard still count, the formula doesn't) ----------
  const fixed = (rolls: number[], note: string, extra: Partial<DamageResult> = {}): DamageResult => ({
    rolls, moveType, effectiveness: 1, basePower: 0, attack: 0, defense: 0, isCrit: false, critChance: 0,
    fixed: true, note, ...survival, ...extra,
  });
  const returned = (mult: number, den: number, what: string): DamageResult =>
    ctx.damageTaken
      ? fixed([div(ctx.damageTaken * mult, den)], `${mult / den}x the ${what}damage the user took.`)
      : empty({ moveType, note: `Returns ${mult / den}x the ${what}damage the user took: enter that damage.` });
  if (!ctx.formulaOnly) {
    if (moveId === "MOVE_FINALGAMBIT") return fixed([atk.hp], "Damage equals the user's HP; the user faints.");
    if (moveId === "MOVE_METALBURST") return returned(15, 10, "");
    switch (effect) {
      case "EFFECT_LEVEL_DAMAGE":
        return fixed([atk.level], "Damage equals the user's level.");
      case "EFFECT_PSYWAVE":
        return fixed(Array.from({ length: 101 }, (_, r) => Math.max(1, div(atk.level * (r + 50), 100))),
          "50-150% of the user's level (101 equally likely values).");
      case "EFFECT_DRAGON_RAGE":
        return fixed([40], "Always 40 damage.");
      case "EFFECT_SONICBOOM":
        return fixed([20], "Always 20 damage.");
      case "EFFECT_SUPER_FANG":
        return fixed([Math.max(1, div(def.hp, 2))], "Half the target's current HP.");
      case "EFFECT_ENDEAVOR":
        if (def.hp <= atk.hp) return empty({ moveType, note: "Fails: the target's HP is not higher than the user's." });
        return fixed([def.hp - atk.hp], "Brings the target down to the user's HP.");
      case "EFFECT_COUNTER":
        return returned(2, 1, "physical ");
      case "EFFECT_MIRROR_COAT":
        return returned(2, 1, "special ");
      case "EFFECT_BIDE":
        return returned(2, 1, "");
      case "EFFECT_0HKO": {
        if (defAbility === "ABILITY_STURDY") return empty({ moveType, note: "Sturdy blocks one-hit KO moves." });
        if (atk.level < def.level) return empty({ moveType, note: "Fails: the target is a higher level." });
        if (moveId === "MOVE_SHEERCOLD" && isOfType(def, "Ice")) return empty({ moveType, note: "Sheer Cold fails against Ice types." });
        const noGuard = atkAbility === "ABILITY_NOGUARD" || defAbility === "ABILITY_NOGUARD";
        const baseAcc = moveId === "MOVE_SHEERCOLD" && !isOfType(atk, "Ice") ? 20 : move.accuracy;
        // Lands if a roll of 1-100 is below accuracy + level difference.
        const odds = baseAcc + atk.level - def.level;
        const hitChance = noGuard ? 1 : Math.min(100, Math.max(0, odds - 1)) / 100;
        return fixed([def.hp], "One-hit KO.", { hitChance, hangsOn: survival.hangsOn === "Sturdy" ? undefined : survival.hangsOn });
      }
    }
  }

  // ---------- Critical hit chance ----------
  const drillBeak = atk.species === "SPECIES_SPEAROW" || atk.species === "SPECIES_FEAROW"; // Merciless is "Drill Beak" on them
  let critChance: number;
  if (defAbility === "ABILITY_BATTLEARMOR" || defAbility === "ABILITY_SHELLARMOR" || defenderSide.luckyChant) critChance = 0;
  else if (
    atk.laserFocus ||
    (atkAbility === "ABILITY_MERCILESS" && !drillBeak && isPoisoned(def.status)) ||
    (atkAbility === "ABILITY_MERCILESS" && drillBeak && inTable(moveId, "gDrillMoves")) ||
    inTable(moveId, "gAlwaysCriticalMoves")
  ) {
    critChance = 1;
  } else {
    const dex = dexNum(atk.species);
    const stage =
      2 * Number(!!atk.focusEnergy) +
      Number(inTable(moveId, "gHighCriticalChanceMoves")) +
      Number(atkHold.effect === "HOLD_EFFECT_SCOPE_LENS") +
      Number(atkAbility === "ABILITY_SUPERLUCK") +
      2 * Number(atkHold.effect === "HOLD_EFFECT_LUCKY_PUNCH" && dex === 113) +
      2 * Number(atkHold.effect === "HOLD_EFFECT_STICK" && (dex === 83 || dex === 865)) +
      2 * Number(moveId === "MOVE_SPACIALREND" && atk.species === "SPECIES_PALKIA_ORIGIN");
    critChance = 1 / CRIT_ODDS[Math.min(stage, 4)];
  }

  // ---------- Number of hits ----------
  let hits: DamageResult["hits"];
  if (inTable(moveId, "gTwoToFiveStrikesMoves") || (rr && RR_TWO_TO_FIVE_STRIKES.has(moveId))) {
    if (moveId === "MOVE_SURGINGSTRIKES") hits = [{ count: 3, chance: 1 }];
    else if (atkAbility === "ABILITY_SKILLLINK") hits = [{ count: 5, chance: 1 }];
    else if (atkAbility === "ABILITY_BATTLEBOND" && moveId === "MOVE_WATERSHURIKEN" && atk.species === "SPECIES_ASHGRENINJA")
      hits = [{ count: 3, chance: 1 }];
    else if (ctx.hitCount && ctx.hitCount >= 2 && ctx.hitCount <= 5) hits = [{ count: ctx.hitCount, chance: 1 }];
    else hits = MULTI_HIT_ODDS;
  } else if (inTable(moveId, "gTwoStrikesMoves") || (rr && RR_TWO_STRIKES.has(moveId))) {
    hits = [{ count: 2, chance: 1 }];
  }

  if (!ctx.formulaOnly) {
    const itemUsable = !!atk.item && atkAbility !== "ABILITY_KLUTZ" && !atk.embargo && !field.magicRoom;
    if (moveId === "MOVE_NATURALGIFT" && !(itemUsable && isBerry(atk.item)))
      return empty({ moveType, note: "Fails: the user needs a usable berry." });
    if (moveId === "MOVE_FLING" && !canFling())
      return empty({ moveType, note: "Fails: the user has nothing it can throw." });
  }

  // ---------- The base formula, with every stat change folded in ----------
  const wonder = !!field.wonderRoom;
  let attack: number, spAttack: number, atkBuff: number, spAtkBuff: number;
  if (moveId === "MOVE_BODYPRESS") {
    attack = atk.stats.def;
    spAttack = atk.stats.spd;
    // Wonder Room swaps the Defense stages Body Press uses, not the stats.
    atkBuff = stageOf(atk, wonder ? "spd" : "def");
    spAtkBuff = stageOf(atk, wonder ? "def" : "spd");
  } else {
    attack = atk.stats.atk;
    spAttack = atk.stats.spa;
    atkBuff = stageOf(atk, "atk");
    spAtkBuff = stageOf(atk, "spa");
  }
  if (moveId === "MOVE_FOULPLAY") {
    attack = def.stats.atk;
    spAttack = def.stats.spa;
    atkBuff = stageOf(def, "atk");
    spAtkBuff = stageOf(def, "spa");
  }
  // RR, per rr-calc gen789.ts: Meteor Beam and Electro Shot hit with the Sp. Atk stage their charging turn gave
  // (+1; +2 with Simple, -1 with Contrary).
  if (rr && (moveId === "MOVE_METEORBEAM" || moveId === "MOVE_ELECTROSHOT")) {
    const raise = atkAbility === "ABILITY_SIMPLE" ? 2 : atkAbility === "ABILITY_CONTRARY" ? -1 : 1;
    spAtkBuff = Math.max(0, Math.min(12, spAtkBuff + raise));
  }
  let defense = wonder ? def.stats.spd : def.stats.def;
  let spDefense = wonder ? def.stats.def : def.stats.spd;
  const defBuff = stageOf(def, "def");
  const spDefBuff = stageOf(def, "spd");

  const atkPartnerAbility = atkAlly ? ability(atkAlly) : NONE;
  const defPartnerAbility = defAlly ? ability(defAlly) : NONE;
  const power = ctx.fixedBasePower ? ctx.fixedBasePower : adjustBasePower(getBasePower());

  // Attacker's ability
  const inSun = (b: Battler) => scene.weatherHasEffect && scene.sun && !scene.umbrella(b);
  switch (atkAbility) {
    case "ABILITY_HUGEPOWER": // Pure Power is the same ability in CFRU
      attack *= 2;
      break;
    case "ABILITY_FLOWERGIFT":
      if (inSun(atk)) attack = div(attack * 15, 10);
      break;
    case "ABILITY_PLUS":
    case "ABILITY_MINUS":
      if (atkPartnerAbility === "ABILITY_PLUS" || atkPartnerAbility === "ABILITY_MINUS") spAttack = div(spAttack * 15, 10);
      break;
    case "ABILITY_HUSTLE":
      attack = div(attack * 15, 10);
      break;
    case "ABILITY_GUTS":
      if (hasStatus(atk.status)) attack = div(attack * 15, 10);
      break;
    case "ABILITY_SOLARPOWER":
      if (inSun(atk)) spAttack = div(spAttack * 15, 10);
      break;
    case "ABILITY_SLOWSTART":
      if (atk.slowStartActive) attack = div(attack, 2);
      break;
    case "ABILITY_DEFEATIST":
      // RR: at a third of its HP or less, not half (rr-calc gen789.ts).
      if (atk.hp <= div(atk.stats.hp, rr ? 3 : 2)) {
        attack = div(attack, 2);
        spAttack = div(spAttack, 2);
      }
      break;
    case "ABILITY_FLASHFIRE":
      if (moveType === "Fire" && atk.flashFire) spAttack = div(spAttack * 15, 10);
      break;
    case "ABILITY_OVERGROW":
    case "ABILITY_BLAZE":
    case "ABILITY_TORRENT":
    case "ABILITY_SWARM": {
      const pinchType = { ABILITY_OVERGROW: "Grass", ABILITY_BLAZE: "Fire", ABILITY_TORRENT: "Water", ABILITY_SWARM: "Bug" }[atkAbility];
      if (moveType === pinchType && atk.hp <= div(atk.stats.hp, 3)) {
        attack = div(attack * 15, 10);
        spAttack = div(spAttack * 15, 10);
      }
      break;
    }
    case "ABILITY_GORILLATACTICS":
      attack = div(attack * 15, 10);
      break;
  }
  if (rr) {
    // RR's new abilities and Gen 9's, per rr-calc gen789.ts (calculateAtModsSMSSSV).
    switch (atkAbility) {
      case "ABILITY_FELINEPROWESS": // a special Huge Power
        spAttack *= 2;
        break;
      case "ABILITY_SAGEPOWER": // a special Gorilla Tactics
        spAttack = div(spAttack * 15, 10);
        break;
      case "ABILITY_BULLRUSH": // +20% physical attack on the turn it comes in (and +50% Speed)
      case "ABILITY_QUILLRUSH":
        if (atk.justSwitchedIn) attack = div(attack * 12, 10);
        break;
      case "ABILITY_ROCKYPAYLOAD":
        if (moveType === "Rock") {
          attack = div(attack * 15, 10);
          spAttack = div(spAttack * 15, 10);
        }
        break;
      case "ABILITY_ORICHALCUMPULSE": // x5461/4096 as rr-calc has it (the game's own factor is a guess)
        if (inSun(atk)) attack = div(attack * 5461, 4096);
        break;
      case "ABILITY_HADRONENGINE":
        if (field.terrain === "electric" && atkGrounded) spAttack = div(spAttack * 5461, 4096);
        break;
    }
  }
  if (atkPartnerAbility === "ABILITY_FLOWERGIFT" && atkAlly && inSun(atkAlly)) attack = div(attack * 15, 10);

  // Target's ability
  switch (defAbility) {
    case "ABILITY_MARVELSCALE":
      if (hasStatus(def.status)) defense = div(defense * 15, 10);
      break;
    case "ABILITY_GRASSPELT":
      if (field.terrain === "grassy") defense = div(defense * 15, 10);
      break;
    case "ABILITY_THICKFAT":
      if (moveType === "Fire" || moveType === "Ice") {
        attack = div(attack, 2);
        spAttack = div(spAttack, 2);
      }
      break;
    case "ABILITY_FURCOAT":
      defense *= 2;
      break;
  }
  if (rr) {
    // RR, per rr-calc gen789.ts: Water Compaction halves the attacker's stat for Water moves, Purifying Salt for Ghost
    // moves; the "of Ruin" abilities cut a stat of everyone else on the field to 3/4.
    if ((defAbility === "ABILITY_WATERCOMPACTION" && moveType === "Water") || (defAbility === "ABILITY_PURIFYINGSALT" && moveType === "Ghost")) {
      attack = div(attack, 2);
      spAttack = div(spAttack, 2);
    }
    if (scene.onField("ABILITY_TABLETSOFRUIN") && atkAbility !== "ABILITY_TABLETSOFRUIN") attack = div(attack * 3, 4);
    if (scene.onField("ABILITY_VESSELOFRUIN") && atkAbility !== "ABILITY_VESSELOFRUIN") spAttack = div(spAttack * 3, 4);
    if (scene.onField("ABILITY_SWORDOFRUIN") && defAbility !== "ABILITY_SWORDOFRUIN") defense = div(defense * 3, 4);
    if (scene.onField("ABILITY_BEADSOFRUIN") && defAbility !== "ABILITY_BEADSOFRUIN") spDefense = div(spDefense * 3, 4);
  }

  // Attacker's item
  switch (atkHold.effect) {
    case "HOLD_EFFECT_CHOICE_BAND":
      if (atkHold.choice === 0) attack = div(attack * 15, 10);
      else if (atkHold.choice === 1) spAttack = div(spAttack * 15, 10);
      break;
    case "HOLD_EFFECT_THICK_CLUB":
      if (["SPECIES_CUBONE", "SPECIES_MAROWAK", "SPECIES_MAROWAK_A"].includes(atk.species)) attack *= 2;
      break;
    case "HOLD_EFFECT_LIGHT_BALL":
      if (dexNum(atk.species) === 25) {
        attack *= 2;
        spAttack *= 2;
      }
      break;
    case "HOLD_EFFECT_DEEP_SEA_TOOTH":
      if (atk.species === "SPECIES_CLAMPERL") spAttack *= 2;
      break;
  }

  // Target's item
  switch (defHold.effect) {
    case "HOLD_EFFECT_METAL_POWDER":
      if (def.species === "SPECIES_DITTO" && !def.transformed) defense *= 2;
      break;
    case "HOLD_EFFECT_DEEP_SEA_SCALE":
      if (def.species === "SPECIES_CLAMPERL") spDefense *= 2;
      break;
    case "HOLD_EFFECT_EVIOLITE":
      if (speciesOf(def.species)?.canEvolve) {
        defense = div(defense * 15, 10);
        spDefense = div(spDefense * 15, 10);
      }
      break;
    case "HOLD_EFFECT_ASSAULT_VEST":
      spDefense = div(spDefense * 15, 10);
      break;
  }

  // Sandstorm: Rock types get 1.5x Sp. Def; in the primal sandstorm, Ground types too.
  if (scene.sand && scene.weatherHasEffect) {
    if (isOfType(def, "Rock") || (scene.primalSand && isOfType(def, "Ground"))) spDefense = div(spDefense * 15, 10);
  }
  // RR is built with OLD_EXPLOSION_BOOST (per rr-calc gen789.ts): Self-Destruct and Explosion halve the target's Defense,
  // Misty Explosion its Sp. Def, before stat stages (CFRU's damage_calc.c order).
  if (rr) {
    if (moveId === "MOVE_SELFDESTRUCT" || moveId === "MOVE_EXPLOSION") defense = div(defense, 2);
    else if (moveId === "MOVE_MISTYEXPLOSION") spDefense = div(spDefense, 2);
  }

  // Stat stages come last. A critical hit keeps only the attacker's raises and the target's drops.
  if (defAbility !== "ABILITY_UNAWARE") {
    if (!isCrit || atkBuff > 6) attack = applyStage(attack, atkBuff);
    if (!isCrit || spAtkBuff > 6) spAttack = applyStage(spAttack, spAtkBuff);
  }
  if (atkAbility !== "ABILITY_UNAWARE" && !inTable(moveId, "gIgnoreStatChangesMoves")) {
    if (!isCrit || defBuff < 6) defense = applyStage(defense, defBuff);
    if (!isCrit || spDefBuff < 6) spDefense = applyStage(spDefense, spDefBuff);
  }

  let usedAtk: number, usedDef: number;
  if (inTable(moveId, "gSpecialAttackPhysicalDamageMoves")) {
    usedAtk = spAttack; // Psyshock, Psystrike, Secret Sword: Sp. Atk against Defense
    usedDef = defense;
  } else if (isPhysical) {
    usedAtk = attack;
    usedDef = defense;
  } else {
    usedAtk = spAttack;
    usedDef = spDefense;
  }
  let dmg = div(2 * atk.level, 5) + 2;
  dmg *= power;
  dmg *= usedAtk;
  dmg = div(dmg, Math.max(1, usedDef));
  dmg = div(dmg, 50) + 2;

  // ---------- Final damage changes ----------
  switch (moveId) {
    case "MOVE_ASSURANCE":
      if (ctx.targetHurtThisTurn) dmg *= 2;
      break;
    case "MOVE_MAGNITUDE":
    case "MOVE_EARTHQUAKE":
      if (def.underground) dmg *= 2;
      break;
    case "MOVE_SURF":
      if (def.underwater) dmg *= 2;
      break;
    case "MOVE_KNOCKOFF":
      if (def.item && canTransferItem(def.species, def.item)) dmg = div(dmg * 15, 10);
      break;
    case "MOVE_SOLARBEAM":
    case "MOVE_SOLARBLADE":
      if (scene.weatherHasEffect && !scene.umbrella(atk) && (scene.rain || scene.sand || scene.hail || scene.fog || scene.strongWinds))
        dmg = div(dmg, 2);
      break;
  }
  if (def.minimized && inTable(moveId, "gAlwaysHitWhenMinimizedMoves")) dmg *= 2;
  if (ctx.meFirst) dmg = div(dmg * 15, 10);
  if (ctx.helpingHand) dmg = div(dmg * 15, 10);
  // Weather: the target's Utility Umbrella shields it (the attacker's doesn't matter here).
  // RR (Gen 9's Hydro Steam, per rr-calc gen789.ts): x1.5 in sun instead of halved, unless the user holds an umbrella.
  if (rr && moveId === "MOVE_HYDROSTEAM" && scene.weatherHasEffect && scene.sun && !scene.umbrella(atk)) {
    dmg = div(dmg * 15, 10);
  } else if (scene.weatherHasEffect && !scene.umbrella(def)) {
    if (scene.rain) {
      if (moveType === "Fire") dmg = div(dmg, 2);
      else if (moveType === "Water") dmg = div(dmg * 15, 10);
    } else if (scene.sun) {
      if (moveType === "Fire") dmg = div(dmg * 15, 10);
      else if (moveType === "Water") dmg = div(dmg, 2);
    }
  }
  if ((moveType === "Dark" && scene.onField("ABILITY_DARKAURA")) || (moveType === "Fairy" && scene.onField("ABILITY_FAIRYAURA"))) {
    dmg = scene.onField("ABILITY_AURABREAK") ? div(dmg * 75, 100) : div(dmg * 4, 3);
  }
  if (atkAbility === "ABILITY_TINTEDLENS" && type.nve) dmg *= 2;
  else if (atkAbility === "ABILITY_SNIPER" && isCrit) dmg = div(dmg * 15, 10);
  // RR, per rr-calc gen789.ts: Fatal Precision x1.2 on super-effective hits; Bone Zone doubles a resisted bone move.
  else if (rr && atkAbility === "ABILITY_FATALPRECISION" && type.se) dmg = div(dmg * 12, 10);
  else if (boneZone && type.nve) dmg *= 2;
  if (atkHold.effect === "HOLD_EFFECT_EXPERT_BELT" && type.se) dmg = div(dmg * 12, 10);
  switch (defAbility) {
    case "ABILITY_DRYSKIN":
      if (moveType === "Fire") dmg = div(dmg * 125, 100);
      break;
    case "ABILITY_FILTER": // Solid Rock is the same ability in CFRU
    case "ABILITY_PRISMARMOR":
      if (type.se) dmg = div(dmg * 75, 100);
      break;
    case "ABILITY_HEATPROOF":
    case "ABILITY_WATERBUBBLE":
    case "ABILITY_CASHSPLASH": // RR: a Water Bubble (rr-calc gen789.ts); never set in Unbound
      if (moveType === "Fire") dmg = div(dmg, 2);
      break;
    case "ABILITY_MULTISCALE":
    case "ABILITY_SHADOWSHIELD":
    case "ABILITY_BLUBBERDEFENSE": // RR: a Multiscale (rr-calc gen789.ts); never set in Unbound
      if (defFullHp) dmg = div(dmg, 2);
      break;
    case "ABILITY_PRIMALARMOR": // RR: super-effective hits halved, through Mold Breaker (rr-calc gen789.ts)
      if (type.se) dmg = div(dmg, 2);
      break;
    case "ABILITY_FLUFFY":
      if (moveType === "Fire") dmg *= 2;
      if (makesContact) dmg = div(dmg, 2);
      break;
    case "ABILITY_PUNKROCK":
      if (isSoundMove(moveId)) dmg = div(dmg, 2);
      break;
    case "ABILITY_ICESCALES":
      if (isSpecial) dmg = div(dmg, 2);
      break;
  }
  if (defPartnerAbility === "ABILITY_FRIENDGUARD") dmg = div(dmg * 75, 100);
  if (defHold.effect === "HOLD_EFFECT_WEAKNESS_BERRY") {
    const unnerved = UNNERVE.has(atkAbility) || (!!atkAlly && UNNERVE.has(ability(atkAlly)));
    if (!unnerved && ((type.se && defHold.type === moveType) || (defHold.type === "Normal" && moveType === "Normal"))) {
      dmg = defAbility === "ABILITY_RIPEN" ? div(dmg, 3) : div(dmg, 2);
    }
  }
  if (effect !== "EFFECT_BRICK_BREAK") dmg = screens(dmg, isPhysical ? !!defenderSide.reflect : !!defenderSide.lightScreen, isCrit);
  if (isPhysical && atk.status === "brn" && atkAbility !== "ABILITY_GUTS" && moveId !== "MOVE_FACADE") dmg = div(dmg, 2);
  // RR is built with FROSTBITE (freeze is frostbite there): special moves from a frostbitten user are halved.
  else if (rr && isSpecial && atk.status === "frz") dmg = div(dmg, 2);
  if (ctx.parentalBondSecondHit) dmg = ora ? div(dmg, 2) : div(dmg, 4);
  if (field.doubles) {
    if (move.target === "MOVE_TARGET_BOTH" && [def, defAlly].filter(alive).length >= 2) dmg = div(dmg * 75, 100);
    else if (move.target === "MOVE_TARGET_FOES_AND_ALLY" && [def, defAlly, atkAlly].filter(alive).length >= 2)
      dmg = div(dmg * 75, 100);
  }
  if (dmg === 0) dmg = 1;

  // ---------- Critical hit ----------
  if (isCrit) dmg = div(dmg * 15, 10);

  // ---------- STAB, then each of the target's types (each step at least 1). Struggle skips both. ----------
  if (!isStruggle) {
    const [a1, a2, a3] = typesOf(atk);
    // Protean turns the user into the move's type before it hits, so it always gets STAB.
    if (a1 === moveType || a2 === moveType || a3 === moveType || atkAbility === "ABILITY_PROTEAN") {
      dmg = atkAbility === "ABILITY_ADAPTABILITY" ? dmg * 2 : div(dmg * 15, 10);
    }
    for (const m of type.mults) dmg = Math.max(1, div(dmg * m, 10));
  }

  // ---------- The random roll: 85-100%, at least 1 ----------
  const rolls: number[] = [];
  for (let r = 15; r >= 0; r--) rolls.push(Math.max(1, div(dmg * (100 - r), 100)));

  const note = splitNote ?? disguiseNote;
  return {
    rolls, moveType, effectiveness: isStruggle ? 1 : effectiveness, basePower: power, attack: usedAtk, defense: usedDef, isCrit,
    critChance, ...survival, ...(hits ? { hits } : {}), ...(note ? { note } : {}),
  };

  // ======================================================================================================

  /** Priority, as far as a damaging move can change it. */
  function priorityOf(): number {
    let p = move!.priority;
    if (atkAbility === "ABILITY_GALEWINGS") {
      if (atk.species === "SPECIES_SUNFLORA") { if (moveType === "Grass") p++; } // Unbound's "Grass Dash"
      else if (atk.species === "SPECIES_SEVIPER") { if (inTable(moveId, "gTailMoves")) p++; } // Unbound's "Slippery Tail"
      else if (moveType === "Flying" && atk.hp >= atk.stats.hp) p++;
    } else if (atkAbility === "ABILITY_TRIAGE" && move!.flags.includes("FLAG_TRIAGE_AFFECTED")) p += 3;
    // RR: Blazing Soul is a Gale Wings for Fire moves (per rr-calc's description; its damage code spells it "Flaming Soul").
    else if (rr && atkAbility === "ABILITY_BLAZINGSOUL" && moveType === "Fire" && atk.hp >= atk.stats.hp) p++;
    if (moveId === "MOVE_GRASSYGLIDE" && field.terrain === "grassy" && atkGrounded) p++;
    return p;
  }

  /** Immunities, and the multiplier for each of the target's types (in tenths). */
  function typeCalc(): { se: boolean; nve: boolean; noEffect: boolean; missed: boolean; mults: number[]; why?: string } {
    const out = { se: false, nve: false, noEffect: false, missed: false, mults: [] as number[], why: undefined as string | undefined };
    if (isStruggle) return out;
    const modulate = (mulIn: number, mType: string, defType: string) => {
      let mul = mulIn;
      if (field.inverse) {
        if (mul === 1 || mul === 5) mul = 20;
        else if (mul === 20) mul = 5;
      }
      if (mul === 1) {
        if (defType === "Ghost" && (mType === "Normal" || mType === "Fighting") &&
            (def.foresight || atkAbility === "ABILITY_SCRAPPY" || (rr && atkAbility === "ABILITY_MINDSEYE"))) return;
        if (mType === "Psychic" && defType === "Dark" && def.miracleEye) return;
        // RR, per rr-calc util.ts: Corrosion's Poison moves hit Steel types normally; Bone Zone's bone moves ignore
        // immunities (and resistances, see the final damage).
        if (rr && atkAbility === "ABILITY_CORROSION" && mType === "Poison" && defType === "Steel") return;
        if (boneZone) return;
      }
      // RR: Draco Barrage hits Fairy types normally (rr-calc util.ts).
      if (rr && moveId === "MOVE_DRACOBARRAGE" && defType === "Fairy") return;
      if (moveId === "MOVE_FREEZEDRY" && defType === "Water") mul = 20; // even in an inverse battle
      if (mType === "Fire" && def.tarShot) mul = 20;
      if (defType === "Flying" && mul === 20 && scene.strongWinds && scene.weatherHasEffect) mul = 10;
      let skipFlags = false;
      if (mul === 1 && defHold.effect === "HOLD_EFFECT_RING_TARGET") mul = 10;
      else if (mul === 1 && mType === "Ground") {
        if (defGrounded) mul = 10;
        else if (moveId === "MOVE_THOUSANDARROWS") {
          mul = 10;
          if (defType === "Flying") {
            // Thousand Arrows on a Flying type: undo what the other type did, so the hit is neutral.
            if (out.se) { out.se = false; mul = 5; skipFlags = true; }
            else if (out.nve) { out.nve = false; mul = 20; skipFlags = true; }
          }
        }
      }
      if (!skipFlags) {
        if (mul === 1) { out.noEffect = true; out.se = false; out.nve = false; }
        else if (mul === 5) { if (out.se) out.se = false; else out.nve = true; }
        else if (mul === 20) { if (out.nve) out.nve = false; else out.se = true; }
      }
      if (mul !== 0 && mul !== 10) out.mults.push(mul === 1 ? 0 : mul);
    };
    const typeLoop = () => {
      const [t1, t2, t3] = typesOf(def);
      let mt = moveType;
      for (;;) {
        modulate(typeMul(mt, t1), mt, t1);
        if (t2 !== t1) modulate(typeMul(mt, t2), mt, t2);
        if (t3 !== "Blank" && t3 !== t1 && t3 !== t2) modulate(typeMul(mt, t3), mt, t3);
        if (moveId === "MOVE_FLYINGPRESS" && mt !== "Flying") { mt = "Flying"; continue; }
        break;
      }
    };
    if (moveType === "Ground" && !defGrounded && moveId !== "MOVE_THOUSANDARROWS" && !boneZone) {
      if (defAbility === "ABILITY_LEVITATE") { out.missed = out.noEffect = true; out.why = "Levitate: Ground moves miss."; }
      else if (defHold.effect === "HOLD_EFFECT_AIR_BALLOON") { out.noEffect = true; out.why = "Air Balloon: Ground moves miss."; }
      else if (def.magnetRise || def.telekinesis || scene.floatingWithMagnetism(def)) { out.noEffect = true; out.why = "Floating: Ground moves miss."; }
      else typeLoop();
    } else if (inTable(moveId, "gPowderMoves")) {
      if (defAbility === "ABILITY_OVERCOAT" || defHold.effect === "HOLD_EFFECT_SAFETY_GOGGLES" || isOfType(def, "Grass")) {
        out.noEffect = true;
        out.why = "Powder moves don't affect it.";
      } else typeLoop();
    } else if ((effect === "EFFECT_SKY_DROP" && isOfType(def, "Flying")) || (moveId === "MOVE_SYNCHRONOISE" && synchronoiseFails())) {
      out.noEffect = true;
    } else typeLoop();
    // RR (Gen 9's Tera Shell, per rr-calc gen789.ts): at full HP every hit is not very effective.
    if (rr && defAbility === "ABILITY_TERASHELL" && !out.noEffect && def.hp >= def.stats.hp) {
      out.mults = [5];
      out.se = false;
      out.nve = true;
    }
    // Wonder Guard: only super-effective moves get through.
    if (defAbility === "ABILITY_WONDERGUARD" && !out.noEffect && (!out.se || out.nve)) {
      out.missed = true;
      out.why = "Wonder Guard: only super-effective moves hit.";
    }
    return out;
  }

  function synchronoiseFails(): boolean {
    if (defHold.effect === "HOLD_EFFECT_RING_TARGET") return false;
    const dt = typesOf(def);
    return !typesOf(atk).some((t) => t !== "Blank" && t !== "Mystery" && dt.includes(t));
  }

  /** Whether Fling has something to throw. */
  function canFling(): boolean {
    const item = atk.item;
    if (!item || atkAbility === "ABILITY_KLUTZ" || field.magicRoom || atk.embargo) return false;
    if (!canTransferItem(atk.species, item)) return false;
    const h = holdOfItem(item).effect;
    if (["HOLD_EFFECT_PRIMAL_ORB", "HOLD_EFFECT_GEM", "HOLD_EFFECT_ABILITY_CAPSULE", "HOLD_EFFECT_RUSTED_SWORD", "HOLD_EFFECT_RUSTED_SHIELD"].includes(h))
      return false;
    if (isBerry(item) && [def, defAlly].some((b) => b && UNNERVE.has(ability(b)))) return false;
    if (/BALL/i.test(items[item]?.pocket ?? "")) return false;
    return true;
  }

  /** Weight in hectograms, after abilities, Float Stone and Autotomize. */
  function weightOf(b: Battler, ab: string, hold: Hold): number {
    let w = allSpecies[b.species]?.weight ?? 1;
    if (ab === "ABILITY_LIGHTMETAL") w = div(w, 2);
    else if (ab === "ABILITY_HEAVYMETAL") w *= 2;
    if (hold.effect === "HOLD_EFFECT_FLOAT_STONE") w = div(w, 2);
    for (let i = 0; i < (b.autotomizeCount ?? 0); i++) {
      // Quirk: Autotomize takes off 2200 (220 kg) per use, not 100 kg.
      if (w > 2200) w -= 2200;
      else { w = 1; break; }
    }
    return Math.max(1, w);
  }

  /** Every raised stage, accuracy and evasion included. */
  function countBoosts(b: Battler): number {
    let n = 0;
    for (const v of Object.values(b.stages ?? {})) if (v && v > 0) n += v;
    return n;
  }

  function speed(b: Battler, side: Side): number {
    return cfruSpeed(scene, b, side);
  }

  /** The move's power before modifiers. */
  function getBasePower(): number {
    let p = move!.power;
    switch (moveId) {
      case "MOVE_ACROBATICS":
        if (!atk.item || gemActive) p *= 2;
        break;
      case "MOVE_AVALANCHE":
      case "MOVE_REVENGE":
        if (ctx.hitByTargetThisTurn) p *= 2;
        break;
      case "MOVE_BRINE":
        if (def.hp < div(def.stats.hp, 2)) p *= 2; // strictly below half
        break;
      case "MOVE_ECHOEDVOICE":
        p = Math.min(200, p + 40 * Math.min(10, ctx.sameMoveTurns ?? 0));
        break;
      case "MOVE_FACADE":
        if (hasStatus(atk.status)) p *= 2;
        break;
      case "MOVE_FURYCUTTER": {
        const uses = Math.min(4, Math.max(0, (ctx.furyCutterCount ?? 1) - 1));
        for (let i = 0; i < uses; i++) p *= 2;
        p = Math.min(160, p);
        break;
      }
      case "MOVE_HEX":
        if (hasStatus(def.status)) p *= 2;
        break;
      case "MOVE_SONICSLASH": {
        // RR's own move, per rr-calc gen789.ts: 80, 120 at twice the target's Speed, 140 at three times.
        const ds = Math.max(1, speed(def, defenderSide));
        const ratio = div(speed(atk, attackerSide), ds);
        p = ratio >= 3 ? 140 : ratio >= 2 ? 120 : 80;
        break;
      }
      case "MOVE_HARDPRESS": // Gen 9, per rr-calc: like Wring Out with 100 at most
        if (rr) p = Math.max(1, div(def.hp * 100, def.stats.hp));
        break;
      case "MOVE_PSYBLADE": // Gen 9, per rr-calc: x1.5 in Electric Terrain
        if (rr && field.terrain === "electric") p = div(p * 15, 10);
        break;
      case "MOVE_PAYBACK":
        if (ctx.movesLast) p *= 2;
        break;
      case "MOVE_RETALIATE":
        if (ctx.allyFaintedLastTurn) p *= 2;
        break;
      case "MOVE_SMELLINGSALTS":
        if (def.status === "par") p *= 2;
        break;
      case "MOVE_STOMPINGTANTRUM":
        if (ctx.lastMoveFailed) p *= 2;
        break;
      case "MOVE_VENOSHOCK":
        if (isPoisoned(def.status)) p *= 2;
        break;
      case "MOVE_BARBBARRAGE":
        // RR: Barb Barrage, Infernal Parade and Bitter Malice double against any status, as Hex does (rr-calc gen789.ts).
        if (rr ? hasStatus(def.status) : isPoisoned(def.status)) p *= 2;
        break;
      case "MOVE_WAKEUPSLAP":
        if (def.status === "slp") p *= 2; // Quirk: not against Comatose
        break;
      case "MOVE_INFERNALPARADE":
        if (rr ? hasStatus(def.status) : def.status === "brn") p *= 2;
        break;
      case "MOVE_BITTERMALICE":
        if (rr ? hasStatus(def.status) : def.status === "frz") p *= 2;
        break;
      case "MOVE_WEATHERBALL":
        // Any weather but strong winds, fog included, even when the type stays Normal (Utility Umbrella in rain/sun).
        if (scene.anyWeather && scene.weatherHasEffect && !scene.strongWinds) p *= 2;
        break;
      case "MOVE_WHIRLPOOL":
        if (def.underwater) p *= 2;
        break;
      case "MOVE_GUST":
      case "MOVE_TWISTER":
        if (def.onAir) p *= 2;
        break;
      case "MOVE_ROLLOUT":
      case "MOVE_ICEBALL":
        if (atk.defenseCurl) p *= 2;
        for (let i = 1; i < Math.min(5, Math.max(1, ctx.rolloutHit ?? 1)); i++) p *= 2;
        break;
      case "MOVE_ELECTROBALL": {
        const ds = speed(def, defenderSide);
        const ratio = ds === 0 ? 4 : div(speed(atk, attackerSide), ds);
        p = ratio >= 4 ? 150 : ratio >= 3 ? 120 : ratio >= 2 ? 80 : 60;
        break;
      }
      case "MOVE_GYROBALL": {
        const as = Math.max(1, speed(atk, attackerSide));
        p = Math.min(150, div(speed(def, defenderSide) * 25, as) + 1);
        break;
      }
      case "MOVE_PUNISHMENT":
        p = Math.min(200, 60 + 20 * countBoosts(def));
        break;
      case "MOVE_LOWKICK":
      case "MOVE_GRASSKNOT": {
        const kg = div(weightOf(def, defAbility, defHold), 10);
        p = kg >= 200 ? 120 : kg >= 100 ? 100 : kg >= 50 ? 80 : kg >= 25 ? 60 : kg >= 10 ? 40 : 20;
        break;
      }
      case "MOVE_HEAVYSLAM":
      case "MOVE_HEATCRASH": {
        const ratio = div(weightOf(atk, atkAbility, atkHold), weightOf(def, defAbility, defHold));
        p = ratio <= 1 ? 40 : ratio === 2 ? 60 : ratio === 3 ? 80 : ratio === 4 ? 100 : 120;
        break;
      }
      case "MOVE_POWERTRIP":
      case "MOVE_STOREDPOWER":
        p = 20 * (1 + countBoosts(atk));
        break;
      case "MOVE_FLING":
        p = canFling() ? (FLING_POWER[atk.item!] ?? 30) : 0;
        break;
      case "MOVE_ERUPTION":
      case "MOVE_WATERSPOUT":
      case "MOVE_DRAGONENERGY":
        p = Math.max(1, div(150 * atk.hp, atk.stats.hp));
        break;
      case "MOVE_REVERSAL":
      case "MOVE_FLAIL": {
        const pct = div(48 * atk.hp, atk.stats.hp);
        p = pct <= 1 ? 200 : pct <= 4 ? 150 : pct <= 9 ? 100 : pct <= 16 ? 80 : pct <= 32 ? 40 : 20;
        break;
      }
      case "MOVE_WATERSHURIKEN":
        if (atk.species === "SPECIES_ASHGRENINJA" && atkAbility === "ABILITY_BATTLEBOND") p = 20;
        break;
      case "MOVE_CRUSHGRIP":
      case "MOVE_WRINGOUT":
        p = Math.max(1, div(def.hp * 120, def.stats.hp));
        break;
      case "MOVE_TRUMPCARD":
        p = 40; // PP isn't tracked: assume plenty left
        break;
      case "MOVE_SPITUP":
        p = 100 * (atk.stockpile ?? 0);
        break;
      case "MOVE_NATURALGIFT":
        p = isBerry(atk.item) ? (items[atk.item!]?.naturalGift?.power ?? 0) : 0;
        break;
      case "MOVE_PURSUIT":
        if (ctx.targetSwitchingOut) p *= 2;
        break;
      case "MOVE_RETURN":
        p = div(10 * (atk.friendship ?? 255), 25);
        break;
      case "MOVE_FRUSTRATION":
        p = div(10 * (255 - (atk.friendship ?? 255)), 25);
        break;
      case "MOVE_BEATUP":
        if (rr) break; // RR: its listed power, each of 2-5 hits
        p = ctx.beatUpPower ?? div(allSpecies[atk.species]?.baseStats.atk ?? 0, 10) + 5;
        break;
      case "MOVE_MAGNITUDE":
        p = ctx.magnitudePower ?? 71; // what the AI assumes
        break;
      case "MOVE_PRESENT":
        p = ctx.presentPower ?? 40;
        break;
      case "MOVE_BOLTBEAK":
      case "MOVE_FISHIOUSREND":
        if (ctx.movesFirst) p *= 2;
        break;
      case "MOVE_GRAVAPPLE":
        if (field.gravity) p = div(p * 15, 10);
        break;
      case "MOVE_TERRAINPULSE":
        if (field.terrain !== "none" && atkGrounded) p *= 2;
        break;
      case "MOVE_RISINGVOLTAGE":
        if (field.terrain === "electric" && scene.touchesTerrain(def)) p *= 2;
        break;
      case "MOVE_EXPANDINGFORCE":
        if (field.terrain === "psychic" && atkGrounded) p = div(p * 15, 10);
        break;
      case "MOVE_MISTYEXPLOSION":
        if (field.terrain === "misty" && atkGrounded) p = div(p * 15, 10);
        break;
      case "MOVE_LASHOUT":
        if (ctx.statFellThisTurn) p *= 2;
        break;
      case "MOVE_ROAROFTIME":
        if (atk.species === "SPECIES_DIALGA_ORIGIN") p = 170;
        break;
      case "MOVE_SPACIALREND":
        if (atk.species === "SPECIES_PALKIA_ORIGIN") p = 90;
        break;
      default:
        // Triple Kick / Triple Axel: the power built up by earlier hits. Without it (the AI's own estimate), 50 / 100.
        // RR: the AI counts these as six times the first hit (rr-calc's trainer_ai.js), so its estimate is the 20 of the first.
        if (effect === "EFFECT_TRIPLE_KICK") p = ctx.tripleKickPower ?? (rr ? 20 : moveId === "MOVE_TRIPLEAXEL" ? 100 : 50);
    }
    return p;
  }

  /** Ability, partner, item, terrain and sport changes to the power. */
  function adjustBasePower(pIn: number): number {
    let p = pIn;
    switch (atkAbility) {
      case "ABILITY_TECHNICIAN":
        // Quirk: checks the move list's power, so moves listed at 1 (Low Kick, Gyro Ball, Flail...) always get it.
        if (move!.power <= 60) p = div(p * 15, 10);
        break;
      case "ABILITY_RIVALRY": {
        const ga = atk.gender ?? "N";
        const gd = def.gender ?? "N";
        if (ga !== "N" && gd !== "N") p = ga === gd ? div(p * 125, 100) : div(p * 75, 100);
        break;
      }
      case "ABILITY_RECKLESS":
        if (effect === "EFFECT_RECOIL_IF_MISS" || inTable(moveId, "gPercent25RecoilMoves") ||
            inTable(moveId, "gPercent33RecoilMoves") || inTable(moveId, "gPercent50RecoilMoves") ||
            // RR: also the exploding moves (rr-calc gen789.ts)
            (rr && ["MOVE_EXPLOSION", "MOVE_SELFDESTRUCT", "MOVE_MISTYEXPLOSION"].includes(moveId)))
          p = div(p * 12, 10);
        break;
      case "ABILITY_IRONFIST":
        if (inTable(moveId, "gPunchingMoves")) p = div(p * 12, 10);
        break;
      case "ABILITY_TOXICBOOST":
        if (isPoisoned(atk.status) && isPhysical) p = div(p * 15, 10);
        break;
      case "ABILITY_FLAREBOOST":
        if (atk.status === "brn" && isSpecial) p = div(p * 15, 10);
        break;
      case "ABILITY_SANDFORCE":
        // Quirk: works through Cloud Nine.
        if (scene.sand && (moveType === "Rock" || moveType === "Ground" || moveType === "Steel")) p = div(p * 13, 10);
        break;
      case "ABILITY_SHEERFORCE":
        if (inTable(moveId, "gSheerForceBoostedMoves")) p = div(p * 13, 10);
        break;
      case "ABILITY_AERILATE":
      case "ABILITY_PIXILATE":
      case "ABILITY_REFRIGERATE":
      case "ABILITY_GALVANIZE":
      case "ABILITY_NORMALIZE":
        if (ateCanChange) p = div(p * 12, 10);
        break;
      case "ABILITY_MEGALAUNCHER":
        if (inTable(moveId, "gPulseAuraMoves")) p = div(p * 15, 10);
        break;
      case "ABILITY_STRONGJAW":
        if (inTable(moveId, "gBitingMoves")) p = div(p * 15, 10);
        break;
      case "ABILITY_TOUGHCLAWS":
        if (contactMove && atkHold.effect !== "HOLD_EFFECT_PROTECTIVE_PADS") p = div(p * 13, 10);
        break;
      case "ABILITY_NEUROFORCE":
        if (type.se) p = div(p * 125, 100);
        break;
      case "ABILITY_STAKEOUT":
        if (def.justSwitchedIn) p *= 2;
        break;
      case "ABILITY_STEELWORKER":
      case "ABILITY_STEELYSPIRIT":
        if (moveType === "Steel") p = div(p * 15, 10);
        break;
      case "ABILITY_WATERBUBBLE":
      case "ABILITY_CASHSPLASH": // RR (never set in Unbound)
        if (moveType === "Water") p *= 2;
        break;
      case "ABILITY_ANALYTIC":
        if (ctx.movesLast) p = div(p * 13, 10);
        break;
      case "ABILITY_PUNKROCK":
        if (isSoundMove(moveId)) p = div(p * 13, 10);
        break;
      case "ABILITY_TRANSISTOR":
        if (moveType === "Electric") p = div(p * 15, 10);
        break;
      case "ABILITY_DRAGONSMAW":
        if (moveType === "Dragon") p = div(p * 15, 10);
        break;
    }
    if (rr) {
      // RR, per rr-calc gen789.ts (calculateBPModsSMSSSV).
      switch (atkAbility) {
        case "ABILITY_LIQUIDVOICE": // and the Water type, above
          if (isSoundMove(moveId)) p = div(p * 12, 10);
          break;
        case "ABILITY_STRIKER":
          if (rrMoveFlag(moveId, "FLAG_KICK", RR_KICK_MOVES)) p = div(p * 13, 10);
          break;
        case "ABILITY_SHARPNESS":
          if (rrMoveFlag(moveId, "FLAG_SLICING", RR_SLICING_MOVES)) p = div(p * 15, 10);
          break;
      }
      // Collision Course and Electro Drift: x5461/4096 against a super-effective target.
      if ((moveId === "MOVE_COLLISIONCOURSE" || moveId === "MOVE_ELECTRODRIFT") && type.se) p = div(p * 5461, 4096);
    }
    switch (atkPartnerAbility) {
      case "ABILITY_BATTERY":
        if (isSpecial) p = div(p * 13, 10);
        break;
      case "ABILITY_STEELYSPIRIT":
        if (moveType === "Steel") p = div(p * 15, 10);
        break;
      case "ABILITY_POWERSPOT":
        p = div(p * 13, 10);
        break;
    }
    const dex = dexNum(atk.species);
    switch (atkHold.effect) {
      case "HOLD_EFFECT_MUSCLE_BAND":
        if (isPhysical) p = div(p * 11, 10);
        break;
      case "HOLD_EFFECT_WISE_GLASSES":
        if (isSpecial) p = div(p * 11, 10);
        break;
      case "HOLD_EFFECT_PLATE":
      case "HOLD_EFFECT_TYPE_BOOSTERS":
        if (atkHold.type === moveType) p = div(p * 12, 10);
        break;
      case "HOLD_EFFECT_ADAMANT_ORB":
        if (dex === 483 && (moveType === "Steel" || moveType === "Dragon")) p = div(p * 12, 10);
        break;
      case "HOLD_EFFECT_LUSTROUS_ORB":
        if (dex === 484 && (moveType === "Water" || moveType === "Dragon")) p = div(p * 12, 10);
        break;
      case "HOLD_EFFECT_GRISEOUS_ORB":
        if (dex === 487 && (moveType === "Ghost" || moveType === "Dragon")) p = div(p * 12, 10);
        break;
      case "HOLD_EFFECT_SOUL_DEW":
        if ((dex === 380 || dex === 381) && (moveType === "Psychic" || moveType === "Dragon")) p = div(p * 12, 10);
        break;
      case "HOLD_EFFECT_GEM":
        // RR is built with OLD_GEM_BOOST: x1.5 (rr-calc gen789.ts).
        if (gemActive) p = rr ? div(p * 15, 10) : div(p * 13, 10);
        break;
      case "HOLD_EFFECT_METRONOME": {
        // +20% for each use of the same move in a row, up to double.
        p = div(p * Math.min(200, 100 + 20 * (ctx.sameMoveTurns ?? 0)), 100);
        break;
      }
      case "HOLD_EFFECT_LIFE_ORB":
        p = div(p * 13, 10);
        break;
    }
    if (rr) {
      // RR's items, per rr-calc gen789.ts: Electivire's Electirizer powers up Fighting moves and Sunflora's Burnt Seed
      // Fire moves, x1.5; Gen 9's Punching Glove x1.1 on punching moves (4506/4096).
      const usable = atkAbility !== "ABILITY_KLUTZ" && !atk.embargo && !field.magicRoom;
      if (usable && ((atk.item === "ITEM_ELECTIRIZER" && dex === 466 && moveType === "Fighting") ||
          ((atk.item === "ITEM_BURNT_SEED" || atk.item === "ITEM_BURNTSEED") && dex === 192 && moveType === "Fire")))
        p = div(p * 15, 10);
      if (usable && atk.item === "ITEM_PUNCHING_GLOVE" && inTable(moveId, "gPunchingMoves")) p = div(p * 11, 10);
    }
    if (atk.charged && moveType === "Electric") p *= 2;
    switch (field.terrain) {
      case "electric":
        if (scene.touchesTerrain(atk) && moveType === "Electric") p = div(p * 13, 10);
        break;
      case "grassy":
        if (atkGrounded && moveType === "Grass") p = div(p * 13, 10);
        if ((moveId === "MOVE_MAGNITUDE" || moveId === "MOVE_EARTHQUAKE" || moveId === "MOVE_BULLDOZE") &&
            !(def.underground || def.underwater || def.onAir))
          p = div(p, 2);
        break;
      case "misty":
        if (defGrounded && moveType === "Dragon") p = div(p, 2);
        break;
      case "psychic":
        if (atkGrounded && moveType === "Psychic") p = div(p * 13, 10);
        break;
    }
    if (moveType === "Fire" && field.waterSport) p = div(p, 3);
    if (moveType === "Electric" && field.mudSport) p = div(p, 3);
    return p;
  }
}

// ---------- Speed ----------

function cfruSpeed(scene: Scene, b: Battler, side: { tailwind?: boolean }): number {
  if (b.hp <= 0) return 0;
  const w = scene.field.weather;
  const ability = scene.ability(b);
  return speedStat(b, side, ability, scene.holdEffect(b), scene.weatherHasEffect,
    { rainAny: w === "rain", sunAny: w === "sun", sandAny: w === "sand", hailAny: w === "hail" }, scene.field.terrain,
    ability !== "ABILITY_KLUTZ" && !b.embargo && !scene.field.magicRoom);
}

/**
 * Speed in battle: stat stages first, then weather abilities, Unburden / Slow Start / Surge Surfer, the item, Tailwind,
 * and last Quick Feet or paralysis. `hold` is the hold effect after Klutz / Embargo / Magic Room.
 */
export function speedStat(
  b: Battler,
  side: { tailwind?: boolean },
  ability: string,
  hold: string,
  weatherHasEffect: boolean,
  weather: { rainAny: boolean; sunAny: boolean; sandAny: boolean; hailAny: boolean },
  terrain: string,
  /** The held item works (no Klutz, Embargo or Magic Room); only read for Radical Red's items. */
  itemUsable = true,
): number {
  const rr = cfruGame === "radicalred";
  let speed = applyStage(b.stats.spe, stageOf(b, "spe"));
  const umbrella = hold === "HOLD_EFFECT_UTILITY_UMBRELLA";
  if (weatherHasEffect) {
    if (ability === "ABILITY_SWIFTSWIM" && weather.rainAny && !umbrella) speed *= 2;
    else if (ability === "ABILITY_CHLOROPHYLL" && weather.sunAny && !umbrella) speed *= 2;
    else if (ability === "ABILITY_SANDRUSH" && weather.sandAny) speed *= 2;
    else if (ability === "ABILITY_SLUSHRUSH" && weather.hailAny) speed *= 2;
  }
  if (ability === "ABILITY_UNBURDEN" && b.unburden && !b.item) speed *= 2;
  else if (ability === "ABILITY_SLOWSTART" && b.slowStartActive) speed = div(speed, 2);
  else if (ability === "ABILITY_SURGESURFER" && terrain === "electric") speed *= 2;
  // RR: Bull Rush and Quill Rush give +50% Speed on the turn the Pokémon comes in (rr-calc util.ts getFinalSpeed).
  else if (rr && (ability === "ABILITY_BULLRUSH" || ability === "ABILITY_QUILLRUSH") && b.justSwitchedIn) speed = div(speed * 15, 10);
  switch (hold) {
    case "HOLD_EFFECT_MACHO_BRACE": // power items too
    case "HOLD_EFFECT_POWER_ITEM":
    case "HOLD_EFFECT_IRON_BALL":
      speed = div(speed, 2);
      break;
    case "HOLD_EFFECT_CHOICE_SCARF":
      speed = div(speed * 15, 10);
      break;
    case "HOLD_EFFECT_CHOICE_BAND":
      if (holdOfItem(b.item).choice === 2) speed = div(speed * 15, 10);
      break;
    case "HOLD_EFFECT_QUICK_POWDER":
      if (b.species === "SPECIES_DITTO") speed *= 2; // Quirk: even when transformed
      break;
  }
  // RR's items (rr-calc util.ts getFinalSpeed): Farfetch'd's Leek and Porygon-Z's Up-Grade give +50% Speed.
  if (rr && itemUsable && ((b.item === "ITEM_LEEK" && dexNum(b.species) === 83) || (b.item === "ITEM_UP_GRADE" && dexNum(b.species) === 474)))
    speed = div(speed * 15, 10);
  if (side.tailwind) speed *= 2;
  if (hasStatus(b.status) && ability === "ABILITY_QUICKFEET") speed = div(speed * 15, 10);
  else if (b.status === "par") speed = div(speed, 2);
  return speed;
}

/** A battler's Speed in battle. `others`: the other battlers on the field (Cloud Nine, Neutralizing Gas). */
export function battleSpeed(b: Battler, side: { tailwind?: boolean }, field: Field, others: (Battler | undefined)[]): number {
  return cfruSpeed(new Scene(field, [b, ...others]), b, side);
}
