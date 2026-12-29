// Engine functions the AI calls that live in CFRU's smaller battle files: util.c, end_turn.c, switching.c,
// general_bs_commands.c, battle_script_util.c, accuracy_calc.c, attackcanceler.c, battle_start_turn_start.c,
// multi.c, frontier.c, item.c, build_pokemon.c, plus the vanilla FireRed helpers CFRU calls into the ROM for
// (GetMonData, CalculateMonStats...), event flags / vars and the controller's reply. Same names and parameters as the
// C; see PORTING.md for the conventions.

import { meta } from "../../cfru/data.ts";
import {
  ItemId_GetHoldEffect, ItemId_GetHoldEffectParam, ItemId_GetPocket, gBaseStats, gBattleMoves, gItemEffectTable,
  gSpecialMoveFlags, gStatStageRatios,
} from "./data.ts";
import {
  ABILITY, ABILITY_ON_OPPOSING_FIELD, B_SIDE_OPPONENT, B_SIDE_PLAYER, BATTLER_ALIVE, BATTLER_MAX_HP, BATTLER_SEMI_INVULNERABLE, C, FOE, G,
  GetBattlerPosition, IS_DOUBLE_BATTLE, IS_SINGLE_BATTLE, ITEM, MAX_MON_MOVES, PARTNER, PARTY_SIZE, SIDE, SPECIES,
  STAT_CAN_RISE, STAT_STAGE, STAT_STAGE_MAX, STAT_STAGE_MIN, gBitTable, idiv, toS8, toU16, typeId, udivsi,
  type Pokemon, RADICAL_RED,
} from "./state.ts";
import {
  APPLY_QUICK_STAT_MOD, BankHasTailwind, BypassesScreens, CalcMoveSplit, CanTransferItem,
  CheckGrounding, CheckMonGrounding, CheckSoundMove, GetBaseMaxHP, GetBaseMoveTarget, IsConfused,
  IsGravityActive, IsMonAffectedByHazards, IsOfType, IsTrickRoomActive, IsZMove, ITEM_EFFECT, ITEM_QUALITY,
  ItemEffectIgnoresSunAndRain, SPLIT,
} from "./bridge_battle.ts";
import {
  GetMonMoveTypeSpecial, GetMonType, GetMoveTypeSpecial, SplintersDamageCalc, TypeCalc,
  TypeDamageModificationPartyMon,
} from "./bridge_damage.ts";
import {
  GetProperAbilityPopUpSpecies, HasRaidShields, IsAnyMaxMove, IsDynamaxed, IsMaxMoveWithEffect, IsRaidBattle,
  IsSpecialZCrystal,
} from "./bridge_ability.ts";
import { GetMonAbilityAfterTrace } from "./util.ts";

export { GetBattlerPosition, GetBattlerAtPosition, IsDoubleBattle } from "./state.ts";
export { ItemId_GetHoldEffect } from "./data.ts";

// ---------- Event flags, vars, randomness, the controller's reply ----------

/** FlagGet(flag): event flags from the state (C.FLAG_X). */
export function FlagGet(flag: number): boolean {
  return G.flags.has(flag);
}

/** VarGet(var): game vars from the state (C.VAR_X); unset vars read 0. */
export function VarGet(v: number): number {
  return G.vars[v] ?? 0;
}

/** Random(): a u16. Every call branches the odds 65536 ways, so callers should not use it: write
 * `G.rng.below(n, k)` / `G.rng.mod(n)` for `Random() % n < k` / `Random() % n` instead (PORTING.md). */
export function Random(): number {
  return G.rng.mod(65536);
}

/** EmitTwoReturnValues(bufferId, action, param): the AI's answer to the controller, recorded in the state. */
export function EmitTwoReturnValues(_bufferId: number, action: number, param: number): void {
  G.emitted = { action, param };
}

// ---------- util.c ----------

export function MathMax(num1: number, num2: number): number {
  return num1 > num2 ? num1 : num2;
}

export function MathMin(num1: number, num2: number): number {
  return num1 < num2 ? num1 : num2;
}

/** CheckTableForMovesEffect(move, table): is the move's effect in the list (gSetStatusMoveEffects...)? */
export function CheckTableForMovesEffect(move: string, table: readonly string[]): boolean {
  const effect = gBattleMoves(move).effect;
  for (let i = 0; i < table.length; ++i) if (effect === table[i]) return true;
  return false;
}

/** FindMovePositionInMonMoveset: the slot of the move, or MAX_MON_MOVES. */
export function FindMovePositionInMonMoveset(move: string, mon: Pokemon): number {
  let i: number;
  for (i = 0; i < MAX_MON_MOVES; ++i) if (mon.moves[i] === move) break;
  return i;
}

export function IsMonOfType(mon: Pokemon, type: string): boolean {
  const type1 = GetMonType(mon, 0);
  const type2 = GetMonType(mon, 1);
  return type1 === type || type2 === type;
}

function CanPartyMonBeGeneralStatused(mon: Pokemon): boolean {
  const species = mon.species;
  const type1 = GetMonType(mon, 0);
  const type2 = GetMonType(mon, 1);
  if (species === "SPECIES_MINIOR_SHIELD") return false;
  switch (GetMonAbility(mon)) {
    case "ABILITY_COMATOSE":
      return false;
    case "ABILITY_FLOWERVEIL":
      if (type1 === "Grass" || type2 === "Grass") return false;
  }
  return true;
}

export function CanPartyMonBePoisoned(mon: Pokemon): boolean {
  const type1 = GetMonType(mon, 0);
  const type2 = GetMonType(mon, 1);
  if (!CanPartyMonBeGeneralStatused(mon)) return false;
  switch (GetMonAbility(mon)) {
    case "ABILITY_IMMUNITY":
    case "ABILITY_PASTELVEIL":
      return false;
  }
  if (type1 === "Poison" || type2 === "Poison" || type1 === "Steel" || type2 === "Steel") return false;
  return true;
}

// ---------- build_pokemon.c ----------

/** GetMonAbility: the hidden ability if the mon has it (and the species has one), else slot 1 or 2 by the
 * personality's low bit. Not modelled: the ability randomizer (FLAG_ABILITY_RANDOMIZER).
 * Not in the game: a scenario's forced ability (Pokemon.forcedAbility) wins while the species is unchanged. */
export function GetMonAbility(mon: Pokemon): string {
  const species = mon.species;
  if (mon.forcedAbility !== undefined && mon.forcedAbilitySpecies === species) return mon.forcedAbility;
  const base = gBaseStats(species);
  if (mon.hiddenAbility && base.hiddenAbility !== "ABILITY_NONE") return base.hiddenAbility;
  if ((mon.personality & 1) === 0 || base.ability2 === "ABILITY_NONE") return base.ability1;
  return base.ability2;
}

// ---------- pokemon.c (vanilla FireRed, called from the ROM) ----------

/** GetMonData(mon, C.MON_DATA_X): the field as a number, or a string id for species / item / moves.
 * Booleans read 0/1. Prefer reading the field directly (mon.hp) in ported code. */
export function GetMonData(mon: Pokemon, field: number): number | string {
  switch (field) {
    case C.MON_DATA_PERSONALITY: return mon.personality;
    case C.MON_DATA_OT_ID: return mon.otid;
    case C.MON_DATA_SPECIES: return mon.species;
    case C.MON_DATA_SPECIES2: return mon.isEgg ? "SPECIES_EGG" : mon.species;
    case C.MON_DATA_HELD_ITEM: return mon.item;
    case C.MON_DATA_MOVE1: case C.MON_DATA_MOVE2: case C.MON_DATA_MOVE3: case C.MON_DATA_MOVE4:
      return mon.moves[field - C.MON_DATA_MOVE1];
    case C.MON_DATA_PP1: case C.MON_DATA_PP2: case C.MON_DATA_PP3: case C.MON_DATA_PP4:
      return mon.pp[field - C.MON_DATA_PP1];
    case C.MON_DATA_PP_BONUSES: return mon.ppBonuses;
    case C.MON_DATA_EXP: return mon.experience;
    case C.MON_DATA_FRIENDSHIP: return mon.friendship;
    case C.MON_DATA_POKEBALL: return mon.pokeball;
    case C.MON_DATA_HP_EV: return mon.hpEv;
    case C.MON_DATA_ATK_EV: return mon.atkEv;
    case C.MON_DATA_DEF_EV: return mon.defEv;
    case C.MON_DATA_SPEED_EV: return mon.spdEv;
    case C.MON_DATA_SPATK_EV: return mon.spAtkEv;
    case C.MON_DATA_SPDEF_EV: return mon.spDefEv;
    case C.MON_DATA_HP_IV: return mon.hpIV;
    case C.MON_DATA_ATK_IV: return mon.attackIV;
    case C.MON_DATA_DEF_IV: return mon.defenseIV;
    case C.MON_DATA_SPEED_IV: return mon.speedIV;
    case C.MON_DATA_SPATK_IV: return mon.spAttackIV;
    case C.MON_DATA_SPDEF_IV: return mon.spDefenseIV;
    case C.MON_DATA_IS_EGG: return mon.isEgg ? 1 : 0;
    case C.MON_DATA_ALT_ABILITY: return mon.hiddenAbility ? 1 : 0;
    case C.MON_DATA_STATUS: return mon.condition;
    case C.MON_DATA_LEVEL: return mon.level;
    case C.MON_DATA_HP: return mon.hp;
    case C.MON_DATA_MAX_HP: return mon.maxHP;
    case C.MON_DATA_ATK: return mon.attack;
    case C.MON_DATA_DEF: return mon.defense;
    case C.MON_DATA_SPEED: return mon.speed;
    case C.MON_DATA_SPATK: return mon.spAttack;
    case C.MON_DATA_SPDEF: return mon.spDefense;
  }
  // TODO(port): other MON_DATA fields (ribbons, contest stats, met data...) aren't kept; the AI doesn't read them.
  return 0;
}

/** The nature's stat changes in stat order atk, def, speed, spAtk, spDef (+1 / -1 / 0). Accepts "Adamant" or
 * "NATURE_ADAMANT". */
function natureStatChanges(nature: string): readonly number[] {
  const stats = meta.natureStats as Record<string, number[]>;
  if (stats[nature]) return stats[nature];
  const name = nature.replace(/^NATURE_/, "");
  const key = name.charAt(0) + name.slice(1).toLowerCase();
  return stats[key] ?? [0, 0, 0, 0, 0];
}

/** ModifyStatByNature(nature, n, statIndex): ±10% for the nature's raised / lowered stat (statIndex STAT_ATK..
 * STAT_SPDEF), on a u16. */
function ModifyStatByNature(nature: string, n: number, statIndex: number): number {
  n = toU16(n);
  if (statIndex < 1 || statIndex > 5) return n;
  switch (natureStatChanges(nature)[statIndex - 1]) {
    case 1: return toU16(idiv(n * 110, 100));
    case -1: return toU16(idiv(n * 90, 100));
  }
  return n;
}

/** CalculateMonStats(mon): CFRU replaces the ROM's version with its own (CalculateMonStatsNew, build_pokemon.c),
 * ported here. Sets maxHP and the stats from the base stats, IVs, EVs, level and nature, then moves the current HP by
 * the change in max HP (a mon with 0 HP and 0 max HP starts at full HP). The level is mon.level (the game works it
 * out from the experience). Not modelled: Average Mons / 350 Cup / Scalemons formats.
 * The nature is mon.nature (the game derives it from the personality). Scenario code can use this to fill in a
 * fresh Pokemon: set species, level, IVs, EVs and nature, leave hp and maxHP at 0, and call it. */
export function CalculateMonStats(mon: Pokemon): void {
  const species = mon.species;
  const currentHP0 = mon.hp;
  const oldMaxHP = mon.maxHP;
  const level = mon.level;
  const base = gBaseStats(species);
  const baseHP = base.baseHP;
  let newMaxHP: number;
  if (species === "SPECIES_SHEDINJA") newMaxHP = 1;
  else {
    const n = 2 * baseHP + mon.hpIV;
    newMaxHP = MathMin(idiv((n + idiv(mon.hpEv, 4)) * level, 100) + level + 10, 0xffff);
  }
  mon.maxHP = newMaxHP;

  const nature = mon.nature;
  const calc = (b: number, iv: number, ev: number, statIndex: number) =>
    ModifyStatByNature(nature, idiv((2 * b + iv + idiv(ev, 4)) * level, 100) + 5, statIndex);
  mon.attack = calc(base.baseAttack, mon.attackIV, mon.atkEv, 1);
  mon.defense = calc(base.baseDefense, mon.defenseIV, mon.defEv, 2);
  mon.speed = calc(base.baseSpeed, mon.speedIV, mon.spdEv, 3);
  mon.spAttack = calc(base.baseSpAttack, mon.spAttackIV, mon.spAtkEv, 4);
  mon.spDefense = calc(base.baseSpDefense, mon.spDefenseIV, mon.spDefEv, 5);

  let currentHP = currentHP0;
  if (species === "SPECIES_SHEDINJA") {
    if (currentHP !== 0 || oldMaxHP === 0) currentHP = 1;
    else return;
  } else {
    if (currentHP === 0 && oldMaxHP === 0) currentHP = newMaxHP;
    else if (currentHP !== 0 && newMaxHP >= oldMaxHP) currentHP = toU16(currentHP + newMaxHP - oldMaxHP);
    else return;
    // (The game caps HP at max HP only outside battle.)
  }
  mon.hp = currentHP;
}

const PP_UP_MASK = [0x03, 0x0c, 0x30, 0xc0];
/** CalculatePPWithBonus(move, ppBonuses, moveIndex): base PP + 20% per PP Up applied to that slot. */
export function CalculatePPWithBonus(move: string, ppBonuses: number, moveIndex: number): number {
  const basePP = gBattleMoves(move).pp;
  return (basePP + idiv(basePP * 20 * ((PP_UP_MASK[moveIndex] & ppBonuses) >> (2 * moveIndex)), 100)) & 0xff;
}

/** GetGenderFromSpeciesAndPersonality: MON_MALE (0), MON_FEMALE (0xFE) or MON_GENDERLESS (0xFF). */
export function GetGenderFromSpeciesAndPersonality(species: string, personality: number): number {
  const ratio = gBaseStats(species).genderRatio;
  switch (ratio) {
    case C.MON_MALE:
    case C.MON_FEMALE:
    case C.MON_GENDERLESS:
      return ratio;
  }
  return ratio > (personality & 0xff) ? C.MON_FEMALE : C.MON_MALE;
}

/** IsMonShiny: the trainer id and personality halves XORed together fall under SHINY_ODDS. */
export function IsMonShiny(mon: Pokemon): boolean {
  const otId = mon.otid >>> 0;
  const pid = mon.personality >>> 0;
  const value = (otId >>> 16) ^ (otId & 0xffff) ^ (pid >>> 16) ^ (pid & 0xffff);
  return value < C.SHINY_ODDS;
}

/** GetItemEffectParamOffset(item, effectByte, effectBit): where in the item's effect bytes the parameter of that
 * effect bit sits (parameters start at byte 6, one per parameterised bit set before it), or 0 if none.
 * Only the byte-4 walk is ported in full (the AI asks for (4, ITEM4_HEAL_HP)). */
export function GetItemEffectParamOffset(item: string, effectByte: number, effectBit: number): number {
  let offset = 6;
  const itemEffect = gItemEffectTable(item);
  // TODO(port): the Enigma Berry reads its effect from the save; we have no data for it.
  if (!itemEffect) return 0;
  for (let i = 0; i < 6; i++) {
    switch (i) {
      case 0: case 1: case 2: case 3:
        if (i === effectByte) return 0;
        break;
      case 4: {
        let val = itemEffect[4] ?? 0;
        if (val & 0x20) val &= 0xdf;
        let j = 0;
        while (val) {
          if (val & 1) {
            // Bit 2 (heal HP) also clears bit 4 (heal one move's PP) before counting itself.
            if (j === 2 && val & 0x10) val &= 0xef;
            switch (j) {
              case 0:
              case 1:
              case 2:
              case 3:
                if (i === effectByte && (val & effectBit)) return offset;
                offset++;
                break;
              case 7:
                if (i === effectByte) return 0;
                break;
            }
          }
          j++;
          val >>= 1;
          if (i === effectByte) effectBit >>= 1;
        }
        break;
      }
      case 5: {
        let val = itemEffect[5] ?? 0;
        let j = 0;
        while (val) {
          if (val & 1) {
            switch (j) {
              case 0: case 1: case 2: case 3: case 5: case 6: case 7:
                if (i === effectByte && (val & effectBit)) return offset;
                offset++;
                break;
            }
          }
          j++;
          val >>= 1;
          if (i === effectByte) effectBit >>= 1;
        }
        break;
      }
    }
  }
  return offset;
}

// ---------- item.c ----------

/** GetPocketByItemId: POCKET_* number. */
export function GetPocketByItemId(item: string): number {
  return ItemId_GetPocket(item);
}

export function IsBerry(item: string): boolean {
  return GetPocketByItemId(item) === C.POCKET_BERRY_POUCH;
}

export function IsGem(item: string): boolean {
  return ItemId_GetHoldEffect(item) === "HOLD_EFFECT_GEM";
}

export function IsZCrystal(item: string): boolean {
  return ItemId_GetHoldEffect(item) === "HOLD_EFFECT_Z_CRYSTAL";
}

/** IsTypeZCrystal(item, moveType): the crystal's parameter is a type id. */
export function IsTypeZCrystal(item: string, moveType: string): boolean {
  return IsZCrystal(item) && ItemId_GetHoldEffectParam(item) === typeId(moveType) && !IsSpecialZCrystal(item);
}

export function IsPinchBerryItemEffect(itemEffect: string): boolean {
  switch (itemEffect) {
    case "HOLD_EFFECT_ATTACK_UP":
    case "HOLD_EFFECT_DEFENSE_UP":
    case "HOLD_EFFECT_SPEED_UP":
    case "HOLD_EFFECT_SP_ATTACK_UP":
    case "HOLD_EFFECT_SP_DEFENSE_UP":
    case "HOLD_EFFECT_CRITICAL_UP":
    case "HOLD_EFFECT_RANDOM_STAT_UP":
    case "HOLD_EFFECT_CUSTAP_BERRY":
    case "HOLD_EFFECT_MICLE_BERRY":
      return true;
  }
  return false;
}

// ---------- private helpers from battle_util.c / ability_util.c / ability_battle_effects.c / dynamax.c ----------

/** WEATHER_HAS_EFFECT: no Cloud Nine on the field (Air Lock isn't its own ability in Unbound). */
function WEATHER_HAS_EFFECT(): boolean {
  for (let i = 0; i < G.battlersCount; ++i) {
    if (ABILITY(i) === "ABILITY_CLOUDNINE" && BATTLER_ALIVE(i)) return false;
  }
  return true;
}

/** AbilityBattleEffects(ABILITYEFFECT_COUNT_OTHER_SIDE, bank, ability): battlers on the other side with it (fainted
 * or not). */
function CountAbilityOnOtherSide(bank: number, ability: string): number {
  if (G.battleTypeFlags & (C.BATTLE_TYPE_SAFARI | C.BATTLE_TYPE_OLD_MAN)) return 0;
  let effect = 0;
  for (let i = 0; i < G.battlersCount; i++) if (SIDE(i) !== SIDE(bank) && ABILITY(i) === ability) effect++;
  return effect;
}

/** IsBadThoughtsBattle. FLAG_BAD_THOUGHTS_BATTLE isn't defined in CFRU (it may be in Unbound's own build). */
function IsBadThoughtsBattle(): boolean {
  // TODO(port): Unbound may define FLAG_BAD_THOUGHTS_BATTLE; not known. Battle Circus: not modelled.
  return false;
}

const BankSideHasGMaxVineLash = (bank: number) => G.newBS.maxVineLashTimers[SIDE(bank)] > 0;
const BankSideHasGMaxWildfire = (bank: number) => G.newBS.maxWildfireTimers[SIDE(bank)] > 0;
const BankSideHasGMaxCannonade = (bank: number) => G.newBS.maxCannonadeTimers[SIDE(bank)] > 0;
const BankSideHasGMaxVolcalith = (bank: number) => G.newBS.maxVolcalithTimers[SIDE(bank)] > 0;
/** BankSideHasSeaOfFire (Battle Circus's permanent Sea of Fire: not modelled). */
const BankSideHasSeaOfFire = (bank: number) => G.newBS.SeaOfFireTimers[SIDE(bank)] !== 0;
const SideHasSwamp = (side: number) => G.newBS.SwampTimers[side] !== 0;
const BankSideHasSwamp = (bank: number) => SideHasSwamp(SIDE(bank));
/** MonHasTailwind (FLAG_TAILWIND_BATTLE isn't defined in CFRU). */
const MonHasTailwind = (_mon: Pokemon, side: number) => G.newBS.TailwindTimers[side] !== 0;

/** Unbound's custom abilities that share Gale Wings' slot. */
const SpeciesHasGrassDash = (species: string) => species === "SPECIES_SUNFLORA";
const SpeciesHasSlipperyTail = (species: string) => species === "SPECIES_SEVIPER";

function UnnerveOnOpposingField(bank: number): boolean {
  return ABILITY_ON_OPPOSING_FIELD(bank, "ABILITY_UNNERVE") !== 0
    || ABILITY_ON_OPPOSING_FIELD(bank, "ABILITY_ASONE_GRIM") !== 0
    || ABILITY_ON_OPPOSING_FIELD(bank, "ABILITY_ASONE_CHILLING") !== 0;
}

/** IsContactMove: the move's contact flag (Shell Side Arm: its precalculated split). Protective Pads don't count. */
function IsContactMove(move: string, bankAtk: number, bankDef: number): boolean {
  if (move === "MOVE_SHELLSIDEARM" && bankAtk !== bankDef)
    return G.newBS.shellSideArmSplit[bankAtk][bankDef] === C.SPLIT_PHYSICAL;
  return (gBattleMoves(move).flags & C.FLAG_MAKES_CONTACT) !== 0;
}

/** BankMovedBefore(bank1, bank2): who comes first in gBanksByTurnOrder. */
function BankMovedBefore(bank1: number, bank2: number): boolean {
  for (let i = 0; i < G.battlersCount; ++i) {
    if (G.banksByTurnOrder[i] === bank1) return true;
    else if (G.banksByTurnOrder[i] === bank2) return false;
  }
  return false;
}

/** BypassesFog (Unbound): screen-bypassing abilities, Keen Eye, Utility Umbrella-like items. */
function BypassesFog(ability: string, itemEffect: string): boolean {
  if (RADICAL_RED()) return false; // the rule is UNBOUND-only
  return BypassesScreens(ability) || ability === "ABILITY_KEENEYE" || ItemEffectIgnoresSunAndRain(itemEffect);
}

/** ProtectedByMaxGuard (dynamax.c). */
function ProtectedByMaxGuard(bankDef: number, move: string): boolean {
  if (G.protectStructs[bankDef].protected && IsDynamaxed(bankDef)
    && move !== "MOVE_FEINT"
    && move !== "MOVE_MEANLOOK"
    && !IsMaxMoveWithEffect(move, C.MAX_EFFECT_BYPASS_PROTECT)) {
    const m = gBattleMoves(move);
    if (m.target & (C.MOVE_TARGET_DEPENDS | C.MOVE_TARGET_OPPONENTS_FIELD))
      return (m.flags & C.FLAG_PROTECT_AFFECTED) !== 0;
    // Quirk: checks the whole-field list for gCurrentMove, not the move asked about.
    if (m.target & C.MOVE_TARGET_ALL && gSpecialMoveFlags(G.currentMove).gSpecialWholeFieldMoves) return false;
    return true;
  }
  return false;
}

// ---------- end_turn.c ----------

export function GetLeechSeedDamage(bank: number): number {
  let damage = 0;
  if (G.statuses3[bank] & C.STATUS3_LEECHSEED && ABILITY(bank) !== "ABILITY_MAGICGUARD")
    damage = MathMax(1, idiv(GetBaseMaxHP(bank), 8));
  return damage;
}

/** GetPoisonDamage(bank, aiCalc): with aiCalc, bad poison counts the next turn's step, and Poison Heal gives 0. */
export function GetPoisonDamage(bank: number, aiCalc: boolean): number {
  let damage = 0;
  const ability = ABILITY(bank);
  if (ability !== "ABILITY_MAGICGUARD" && ability !== "ABILITY_POISONHEAL") {
    if (G.battleMons[bank].status1 & C.STATUS1_POISON) {
      damage = MathMax(1, idiv(GetBaseMaxHP(bank), 8));
    } else if (G.battleMons[bank].status1 & C.STATUS1_TOXIC_POISON) {
      let status = G.battleMons[bank].status1 & C.STATUS1_TOXIC_COUNTER;
      if (aiCalc && status < (15 << 8)) status += 0x100;
      damage = MathMax(1, idiv(GetBaseMaxHP(bank), 16));
      damage *= status >> 8;
    }
  } else if (ability === "ABILITY_POISONHEAL" && !aiCalc) damage = MathMax(1, idiv(GetBaseMaxHP(bank), 8));
  return damage >>> 0;
}

export function GetBurnDamage(bank: number): number {
  let damage = 0;
  const ability = ABILITY(bank);
  if (G.battleMons[bank].status1 & C.STATUS1_BURN && ability !== "ABILITY_MAGICGUARD") {
    if (ability === "ABILITY_HEATPROOF") damage = MathMax(1, idiv(GetBaseMaxHP(bank), 32));
    else damage = MathMax(1, idiv(GetBaseMaxHP(bank), 16));
  }
  return damage;
}

/** GetFrostbiteDamage: FROSTBITE is off in CFRU's config (Unbound: always 0) but on in Radical Red: 1/16 max HP
 * (OLD_BURN_DAMAGE is off), not with Magic Guard. */
export function GetFrostbiteDamage(bank: number): number {
  if (!RADICAL_RED()) return 0;
  if (G.battleMons[bank].status1 & C.STATUS1_FREEZE && ABILITY(bank) !== "ABILITY_MAGICGUARD")
    return MathMax(1, idiv(GetBaseMaxHP(bank), 16));
  return 0;
}

export function GetNightmareDamage(bank: number): number {
  let damage = 0;
  if (G.battleMons[bank].status2 & C.STATUS2_NIGHTMARE
    && G.battleMons[bank].status1 & C.STATUS1_SLEEP
    && ABILITY(bank) !== "ABILITY_MAGICGUARD")
    damage = MathMax(1, idiv(GetBaseMaxHP(bank), 4));
  return damage;
}

export function GetCurseDamage(bank: number): number {
  let damage = 0;
  if (G.battleMons[bank].status2 & C.STATUS2_CURSED && ABILITY(bank) !== "ABILITY_MAGICGUARD")
    damage = MathMax(1, idiv(GetBaseMaxHP(bank), 4));
  return damage;
}

export function GetTrapDamage(bank: number): number {
  let damage = 0;
  // TODO(port): gNewBS->brokeFreeMessage (the trap is about to end) isn't in the state; read as 0.
  const brokeFreeMessage = 0;
  if (G.battleMons[bank].status2 & C.STATUS2_WRAPPED
    && !(brokeFreeMessage & gBitTable(bank))
    && ABILITY(bank) !== "ABILITY_MAGICGUARD") {
    // Quirk: the Binding Band bit is read for gActiveBattler, not the trapped battler.
    if ((G.newBS.sandblastCentiferno[G.activeBattler] & 2)
      || ITEM_EFFECT(G.battleStruct.wrappedBy[bank]) === "HOLD_EFFECT_BINDING_BAND")
      damage = MathMax(1, idiv(GetBaseMaxHP(bank), 6));
    else damage = MathMax(1, idiv(GetBaseMaxHP(bank), 8));
  }
  return damage;
}

export function GetSeaOfFireDamage(bank: number): number {
  let damage = 0;
  if (BankSideHasSeaOfFire(bank) && !IsOfType(bank, "Fire") && ABILITY(bank) !== "ABILITY_MAGICGUARD")
    damage = MathMax(1, idiv(GetBaseMaxHP(bank), 8));
  return damage;
}

export function GetBadDreamsDamage(bank: number): number {
  let damage = 0;
  if (G.battleMons[bank].status1 & C.STATUS1_SLEEP && ABILITY(bank) !== "ABILITY_MAGICGUARD") {
    damage = MathMax(1, idiv(GetBaseMaxHP(bank), 8));
    damage *= CountAbilityOnOtherSide(bank, "ABILITY_BADDREAMS");
  }
  return damage;
}

export function GetSplintersDamage(bank: number): number {
  let damage = 0;
  if (G.newBS.splinterTimer[bank] > 0 && ABILITY(bank) !== "ABILITY_MAGICGUARD")
    damage = SplintersDamageCalc(G.newBS.splinterAttackerBank[bank], bank, G.newBS.splinterMove[bank]);
  return damage;
}

export function GetBadThoughtsDamage(bank: number): number {
  let damage = 0;
  let divisor: number;
  const ability = ABILITY(bank);
  if (IsBadThoughtsBattle()
    && !IsOfType(bank, "Dark")
    && !IsOfType(bank, "Ghost")
    && !IsOfType(bank, "Psychic")
    && ability !== "ABILITY_MAGICGUARD"
    && ability !== "ABILITY_OBLIVIOUS"
    && ability !== "ABILITY_UNAWARE") {
    if (G.battleTypeFlags & C.BATTLE_TYPE_FRONTIER) divisor = 12;
    else {
      switch (VarGet(C.VAR_GAME_DIFFICULTY)) {
        case C.OPTIONS_EASY_DIFFICULTY:
        case C.OPTIONS_NORMAL_DIFFICULTY:
          divisor = 16;
          break;
        case C.OPTIONS_HARD_DIFFICULTY:
          divisor = 12;
          break;
        default:
          divisor = 7;
          break;
      }
    }
    damage = MathMax(1, idiv(GetBaseMaxHP(bank), divisor));
  }
  return damage;
}

export function GetGMaxVineLashDamage(bank: number): number {
  let damage = 0;
  if (BankSideHasGMaxVineLash(bank) && !IsOfType(bank, "Grass") && ABILITY(bank) !== "ABILITY_MAGICGUARD")
    damage = MathMax(1, idiv(GetBaseMaxHP(bank), 6));
  return damage;
}

export function GetGMaxWildfireDamage(bank: number): number {
  let damage = 0;
  if (BankSideHasGMaxWildfire(bank) && !IsOfType(bank, "Fire") && ABILITY(bank) !== "ABILITY_MAGICGUARD")
    damage = MathMax(1, idiv(GetBaseMaxHP(bank), 6));
  return damage;
}

export function GetGMaxCannonadeDamage(bank: number): number {
  let damage = 0;
  if (BankSideHasGMaxCannonade(bank) && !IsOfType(bank, "Water") && ABILITY(bank) !== "ABILITY_MAGICGUARD")
    damage = MathMax(1, idiv(GetBaseMaxHP(bank), 6));
  return damage;
}

export function GetGMaxVolcalithDamage(bank: number): number {
  let damage = 0;
  if (BankSideHasGMaxVolcalith(bank) && ABILITY(bank) !== "ABILITY_MAGICGUARD")
    damage = MathMax(1, idiv(GetBaseMaxHP(bank), 6));
  return damage;
}

// ---------- switching.c ----------

/** GetStealthRockDivisor: reads the type-scaled gBattleMoveDamage (40 = neutral) back as a max-HP divisor. */
function GetStealthRockDivisor(): number {
  switch (G.battleMoveDamage) {
    case 5: return 64;
    case 10: return 32;
    case 20: return 16;
    case 40: return 8;
    case 80: return 4;
    case 160: return 2;
    case 320: return 1;
  }
  return 1;
}

export function CalcMonStealthRockDamage(mon: Pokemon): number {
  G.battleMoveDamage = 40;
  TypeDamageModificationPartyMon("ABILITY_NONE", mon, "MOVE_STEALTHROCK", "Rock", 0);
  const divisor = GetStealthRockDivisor();
  return MathMax(1, idiv(mon.maxHP, divisor));
}

export function CalcSpikesDamagePartyMon(mon: Pokemon, side: number): number {
  if (!IsMonAffectedByHazards(mon)) return 0;
  const dmg = (5 - G.sideTimers[side].spikesAmount) * 2;
  return MathMax(1, idiv(mon.maxHP, dmg));
}

export function CalcSteelsurgeDamagePartyMon(mon: Pokemon): number {
  G.battleMoveDamage = 40;
  if (!IsMonAffectedByHazards(mon)) return 0;
  TypeDamageModificationPartyMon("ABILITY_NONE", mon, "MOVE_IRONHEAD", "Steel", 0);
  const divisor = GetStealthRockDivisor();
  return MathMax(1, idiv(mon.maxHP, divisor));
}

/** GetMonEntryHazardDamage(mon, side). Quirk: only runs when SIDE_STATUS_SPIKES is set on that side (CFRU sets it for
 * any hazard). */
export function GetMonEntryHazardDamage(mon: Pokemon, side: number): number {
  let dmg = 0;
  if (G.sideStatuses[side] & C.SIDE_STATUS_SPIKES
    && GetMonAbility(mon) !== "ABILITY_MAGICGUARD"
    && IsMonAffectedByHazards(mon)) {
    if (G.sideTimers[side].srAmount > 0) dmg += CalcMonStealthRockDamage(mon);
    if (G.sideTimers[side].steelsurge > 0) dmg += CalcSteelsurgeDamagePartyMon(mon);
    if (G.sideTimers[side].spikesAmount > 0) dmg += CalcSpikesDamagePartyMon(mon, side);
  }
  return dmg;
}

export function WillFaintFromEntryHazards(mon: Pokemon, side: number): boolean {
  return GetMonEntryHazardDamage(mon, side) >= mon.hp;
}

// ---------- general_bs_commands.c ----------

function TakesGeneralWeatherDamage(bank: number): boolean {
  const ability = ABILITY(bank);
  const effect = ITEM_EFFECT(bank);
  // Pokémon in Shadow / Phantom Force still take weather damage: only Dig and Dive hide them.
  return WEATHER_HAS_EFFECT()
    && ability !== "ABILITY_MAGICGUARD"
    && ability !== "ABILITY_OVERCOAT"
    && effect !== "HOLD_EFFECT_SAFETY_GOGGLES"
    && !(G.statuses3[bank] & (C.STATUS3_UNDERGROUND | C.STATUS3_UNDERWATER));
}

export function SandstormHurts(bank: number): boolean {
  const ability = ABILITY(bank);
  if (TakesGeneralWeatherDamage(bank)) {
    if (!IsOfType(bank, "Rock") && !IsOfType(bank, "Ground") && !IsOfType(bank, "Steel")
      && ability !== "ABILITY_SANDVEIL" && ability !== "ABILITY_SANDRUSH" && ability !== "ABILITY_SANDFORCE")
      return true;
  }
  return false;
}

export function TakesDamageFromSandstorm(bank: number): boolean {
  if (WEATHER_HAS_EFFECT() && G.battleWeather & C.WEATHER_SANDSTORM_ANY) return SandstormHurts(bank);
  return false;
}

export function HailHurts(bank: number): boolean {
  const ability = ABILITY(bank);
  if (TakesGeneralWeatherDamage(bank)) {
    if (!IsOfType(bank, "Ice") && ability !== "ABILITY_ICEBODY" && ability !== "ABILITY_SNOWCLOAK") return true;
  }
  return false;
}

export function TakesDamageFromHail(bank: number): boolean {
  if (WEATHER_HAS_EFFECT() && G.battleWeather & C.WEATHER_HAIL_ANY) return HailHurts(bank);
  return false;
}

export function GetSandstormDamage(bank: number): number {
  let damage = 0;
  if (TakesDamageFromSandstorm(bank)) {
    if (G.battleWeather & C.WEATHER_SANDSTORM_PRIMAL) damage = MathMax(1, idiv(GetBaseMaxHP(bank), 8));
    else damage = MathMax(1, idiv(GetBaseMaxHP(bank), 16));
  }
  return damage;
}

export function GetHailDamage(bank: number): number {
  let damage = 0;
  if (TakesDamageFromHail(bank)) damage = MathMax(1, idiv(GetBaseMaxHP(bank), 16));
  return damage;
}

export function CanLastMoveNotBeEncored(bank: number): boolean {
  const lastUsedMove = G.lastUsedMoves[bank];
  const lastPrintedMove = G.lastPrintedMoves[bank];
  return lastUsedMove === "MOVE_STRUGGLE"
    || lastUsedMove === "MOVE_ENCORE"
    || lastUsedMove === "MOVE_DYNAMAXCANNON"
    || gSpecialMoveFlags(lastUsedMove).gMovesThatCallOtherMoves
    || IsZMove(lastUsedMove)
    || IsAnyMaxMove(lastUsedMove)
    || IsZMove(lastPrintedMove)
    || IsAnyMaxMove(lastPrintedMove)
    || IsDynamaxed(bank);
}

export function CanSwapItems(bankAtk: number, bankDef: number): boolean {
  const atkItem = ITEM(bankAtk);
  const defItem = ITEM(bankDef);
  const atkSpecies = SPECIES(bankAtk);
  const defSpecies = SPECIES(bankDef);
  // Quirk: the defender's item is checked against the attacker's species twice in effect (both orders are tested).
  if ((atkItem === "ITEM_NONE" && defItem === "ITEM_NONE")
    || (atkItem !== "ITEM_NONE" && !CanTransferItem(atkSpecies, atkItem))
    || (defItem !== "ITEM_NONE" && !CanTransferItem(atkSpecies, defItem))
    || (defItem !== "ITEM_NONE" && !CanTransferItem(defSpecies, defItem))
    || (atkItem !== "ITEM_NONE" && !CanTransferItem(defSpecies, atkItem))
    || (G.newBS.corrodedItems[SIDE(bankAtk)] & gBitTable(G.battlerPartyIndexes[bankAtk]))
    || (G.newBS.corrodedItems[SIDE(bankDef)] & gBitTable(G.battlerPartyIndexes[bankDef])))
    return false;
  return true;
}

/** gTerrainTable (src/Tables/terrain_tables.c) as built for Unbound: camouflage type, Secret Power's MOVE_EFFECT_*,
 * Nature Power's move. Indexes 0-3 are the field terrains (Electric, Grassy, Misty, Psychic); battle backgrounds
 * are at BATTLE_TERRAIN_X + 4. Entries not listed are all zero (Normal / 0 / MOVE_NONE). */
interface TerrainEntry { camouflageType: string; secretPowerEffect: number; naturePowerMove: string }
const TERRAIN_TABLE: Map<number, TerrainEntry> = (() => {
  const t = new Map<number, TerrainEntry>();
  const add = (index: number, camouflageType: string, effect: number, move: string) =>
    t.set(index, { camouflageType, secretPowerEffect: effect, naturePowerMove: move });
  const E = (name: string) => C[name] ?? 0;
  const bg = (name: string) => (C[name] ?? -100) + 4;
  add(C.ELECTRIC_TERRAIN - 1, "Electric", E("MOVE_EFFECT_PARALYSIS"), "MOVE_THUNDERBOLT");
  add(C.GRASSY_TERRAIN - 1, "Grass", E("MOVE_EFFECT_SLEEP"), "MOVE_ENERGYBALL");
  add(C.MISTY_TERRAIN - 1, "Fairy", E("MOVE_EFFECT_SP_ATK_MINUS_1"), "MOVE_MOONBLAST");
  add(C.PSYCHIC_TERRAIN - 1, "Psychic", E("MOVE_EFFECT_SPD_MINUS_1"), "MOVE_PSYCHIC");
  const rows: [string, string, number, string][] = [
    ["BATTLE_TERRAIN_GRASS", "Grass", E("MOVE_EFFECT_SLEEP"), "MOVE_ENERGYBALL"],
    ["BATTLE_TERRAIN_LONG_GRASS", "Grass", E("MOVE_EFFECT_SLEEP"), "MOVE_ENERGYBALL"],
    ["BATTLE_TERRAIN_SAND", "Ground", E("MOVE_EFFECT_ACC_MINUS_1"), "MOVE_EARTHPOWER"],
    ["BATTLE_TERRAIN_UNDERWATER", "Water", E("MOVE_EFFECT_ATK_MINUS_1"), "MOVE_HYDROPUMP"],
    ["BATTLE_TERRAIN_WATER", "Water", E("MOVE_EFFECT_ATK_MINUS_1"), "MOVE_HYDROPUMP"],
    ["BATTLE_TERRAIN_POND", "Water", E("MOVE_EFFECT_ATK_MINUS_1"), "MOVE_HYDROPUMP"],
    ["BATTLE_TERRAIN_MOUNTAIN", "Ground", E("MOVE_EFFECT_ACC_MINUS_1"), "MOVE_EARTHPOWER"],
    ["BATTLE_TERRAIN_CAVE", "Rock", E("MOVE_EFFECT_FLINCH"), "MOVE_POWERGEM"],
    ["BATTLE_TERRAIN_INSIDE", "Normal", E("MOVE_EFFECT_PARALYSIS"), "MOVE_TRIATTACK"],
    ["BATTLE_TERRAIN_PLAIN", "Normal", E("MOVE_EFFECT_PARALYSIS"), "MOVE_TRIATTACK"],
    ["BATTLE_TERRAIN_INSIDE_2", "Normal", E("MOVE_EFFECT_PARALYSIS"), "MOVE_TRIATTACK"],
    ["BATTLE_TERRAIN_INSIDE_3", "Normal", E("MOVE_EFFECT_PARALYSIS"), "MOVE_TRIATTACK"],
    ["BATTLE_TERRAIN_INSIDE_4", "Normal", E("MOVE_EFFECT_PARALYSIS"), "MOVE_TRIATTACK"],
    ["BATTLE_TERRAIN_INSIDE_5", "Normal", E("MOVE_EFFECT_PARALYSIS"), "MOVE_TRIATTACK"],
    ["BATTLE_TERRAIN_INSIDE_6", "Normal", E("MOVE_EFFECT_PARALYSIS"), "MOVE_TRIATTACK"],
    ["BATTLE_TERRAIN_MOLEMAN", "Ground", E("MOVE_EFFECT_ACC_MINUS_1"), "MOVE_EARTHPOWER"],
    ["BATTLE_TERRAIN_ELIAS", "Ghost", E("MOVE_EFFECT_EVS_MINUS_1"), "MOVE_SHADOWBALL"],
    ["BATTLE_TERRAIN_ANABELLE", "Fairy", E("MOVE_EFFECT_SP_ATK_MINUS_1"), "MOVE_MOONBLAST"],
    ["BATTLE_TERRAIN_PENNY", "Dragon", E("MOVE_EFFECT_ALL_STATS_UP") | E("MOVE_EFFECT_AFFECTS_USER"), "MOVE_DRAGONPULSE"],
    ["BATTLE_TERRAIN_CHAMPION", "Normal", E("MOVE_EFFECT_PARALYSIS"), "MOVE_HYPERBEAM"],
    ["BATTLE_TERRAIN_SNOW_FIELD", "Ice", E("MOVE_EFFECT_FREEZE"), "MOVE_ICEBEAM"],
    ["BATTLE_TERRAIN_VOLCANO", "Fire", E("MOVE_EFFECT_BURN"), "MOVE_LAVAPLUME"],
    ["BATTLE_TERRAIN_DARK_CAVE", "Rock", E("MOVE_EFFECT_FLINCH"), "MOVE_POWERGEM"],
    ["BATTLE_TERRAIN_DARK_CAVE_WATER", "Water", E("MOVE_EFFECT_ATK_MINUS_1"), "MOVE_HYDROPUMP"],
    ["BATTLE_TERRAIN_CRYSTAL_PEAK", "Rock", E("MOVE_EFFECT_DEF_PLUS_1") | E("MOVE_EFFECT_AFFECTS_USER"), "MOVE_POWERGEM"],
    ["BATTLE_TERRAIN_CRYSTAL_PEAK_WATER", "Water", E("MOVE_EFFECT_ATK_MINUS_1"), "MOVE_HYDROPUMP"],
    ["BATTLE_TERRAIN_SNOW_CAVE", "Ice", E("MOVE_EFFECT_FREEZE"), "MOVE_FROSTBREATH"],
    ["BATTLE_TERRAIN_FOREST", "Bug", E("MOVE_EFFECT_POISON"), "MOVE_BUGBUZZ"],
    ["BATTLE_TERRAIN_ICE_IN_CAVE", "Ice", E("MOVE_EFFECT_FREEZE"), "MOVE_ICEBEAM"],
    ["BATTLE_TERRAIN_RUINS_OF_VOID", "Rock", E("MOVE_EFFECT_FLINCH"), "MOVE_POWERGEM"],
    ["BATTLE_TERRAIN_DISTORTION_WORLD", "Ghost", E("MOVE_EFFECT_DEF_MINUS_1"), "MOVE_SHADOWBALL"],
    ["BATTLE_TERRAIN_DISTORTION_WORLD_FULL", "Ghost", E("MOVE_EFFECT_DEF_MINUS_1"), "MOVE_SHADOWBALL"],
    ["BATTLE_TERRAIN_GRASS_GYM", "Grass", E("MOVE_EFFECT_SLEEP"), "MOVE_ENERGYBALL"],
    ["BATTLE_TERRAIN_DESERT", "Ground", E("MOVE_EFFECT_ACC_MINUS_1"), "MOVE_EARTHPOWER"],
    ["BATTLE_TERRAIN_WATER_IN_CAVE", "Water", E("MOVE_EFFECT_ATK_MINUS_1"), "MOVE_HYDROPUMP"],
    ["BATTLE_TERRAIN_WATER_IN_SNOW_CAVE", "Water", E("MOVE_EFFECT_ATK_MINUS_1"), "MOVE_HYDROPUMP"],
    ["BATTLE_TERRAIN_LAVA_IN_VOLCANO", "Fire", E("MOVE_EFFECT_BURN"), "MOVE_LAVAPLUME"],
    ["BATTLE_TERRAIN_WATER_IN_FOREST", "Water", E("MOVE_EFFECT_ATK_MINUS_1"), "MOVE_HYDROPUMP"],
    ["BATTLE_TERRAIN_AUTUMN_GRASS", "Grass", E("MOVE_EFFECT_SLEEP"), "MOVE_ENERGYBALL"],
    ["BATTLE_TERRAIN_AUTUMN_PLAIN", "Normal", E("MOVE_EFFECT_PARALYSIS"), "MOVE_TRIATTACK"],
    ["BATTLE_TERRAIN_SNOW_GRASS", "Ice", E("MOVE_EFFECT_FREEZE"), "MOVE_ICEBEAM"],
    ["BATTLE_TERRAIN_NIGHTMARE", "Dark", E("MOVE_EFFECT_SLEEP"), "MOVE_NIGHTDAZE"],
    ["BATTLE_TERRAIN_ANTISIS_CITY", "Steel", E("MOVE_EFFECT_DEF_MINUS_1"), "MOVE_FLASHCANNON"],
    ["BATTLE_TERRAIN_ANTISIS_SEWERS", "Poison", E("MOVE_EFFECT_TOXIC"), "MOVE_SLUDGEBOMB"],
    ["BATTLE_TERRAIN_ANTISIS_SEWERS_WATER", "Poison", E("MOVE_EFFECT_TOXIC"), "MOVE_SLUDGEWAVE"],
    ["BATTLE_TERRAIN_SKY_BATTLE", "Flying", E("MOVE_EFFECT_FLINCH"), "MOVE_AIRSLASH"],
    ["BATTLE_TERRAIN_BOG", "Ground", E("MOVE_EFFECT_SPD_MINUS_1"), "MOVE_MUDBOMB"],
    ["BATTLE_TERRAIN_BOG_WATER", "Ground", E("MOVE_EFFECT_ACC_MINUS_1"), "MOVE_MUDDYWATER"],
    ["BATTLE_TERRAIN_CUBE_SPACE", "Steel", E("MOVE_EFFECT_FREEZE"), "MOVE_SHIFTGEAR"],
  ];
  for (const [name, type, effect, move] of rows) add(bg(name), type, effect, move);
  return t;
})();
const EMPTY_TERRAIN: TerrainEntry = { camouflageType: "Normal", secretPowerEffect: 0, naturePowerMove: "MOVE_NONE" };

/** IsTerrainMoveIndoors (battle_terrain.c). */
function IsTerrainMoveIndoors(): boolean {
  return (G.battleTypeFlags & (C.BATTLE_TYPE_FRONTIER | C.BATTLE_TYPE_LINK | C.BATTLE_TYPE_TRAINER_TOWER
    | C.BATTLE_TYPE_EREADER_TRAINER)) !== 0;
}

/** GetBattleTerrainOverride (battle_terrain.c): the battle background. The game picks it from the map (map battle
 * scenes, the Champion's room...). TODO(port): we take gBattleTerrain from the state as the final background. */
function GetBattleTerrainOverride(): number {
  return G.battleTerrain;
}

/** The gTerrainTable row for the current field terrain or battle background. */
function currentTerrainEntry(): TerrainEntry {
  let index: number;
  switch (G.terrainType) {
    case C.ELECTRIC_TERRAIN: index = 0; break;
    case C.GRASSY_TERRAIN: index = 1; break;
    case C.MISTY_TERRAIN: index = 2; break;
    case C.PSYCHIC_TERRAIN: index = 3; break;
    default:
      index = IsTerrainMoveIndoors() ? C.BATTLE_TERRAIN_INSIDE + 4 : GetBattleTerrainOverride() + 4;
  }
  return TERRAIN_TABLE.get(index) ?? EMPTY_TERRAIN;
}

/** GetCamouflageType: a type name. */
export function GetCamouflageType(): string {
  return currentTerrainEntry().camouflageType;
}

/** GetNaturePowerMove */
export function GetNaturePowerMove(): string {
  return currentTerrainEntry().naturePowerMove;
}

/** GetSecretPowerEffect: a MOVE_EFFECT_* number (possibly with MOVE_EFFECT_AFFECTS_USER). */
export function GetSecretPowerEffect(): number {
  return currentTerrainEntry().secretPowerEffect;
}

// ---------- battle_script_util.c ----------

/** CalcStrengthSapHealAmount: minus the target's staged Attack (Big Root: ×1.3), as the HP the user gains. */
export function CalcStrengthSapHealAmount(bankAtk: number, bankDef: number): number {
  let attack = G.battleMons[bankDef].attack;
  attack = toU16(APPLY_QUICK_STAT_MOD(attack, STAT_STAGE(bankDef, C.STAT_STAGE_ATK)));
  attack = MathMax(1, attack);
  if (ITEM_EFFECT(bankAtk) === "HOLD_EFFECT_BIG_ROOT") attack = toU16(idiv(13 * attack, 10));
  return attack * -1;
}

export function CanUseLastResort(bank: number): boolean {
  let i: number;
  let knowsLastResort = false;
  for (i = 0; i < MAX_MON_MOVES && G.battleMons[bank].moves[i] !== "MOVE_NONE"; ++i) {
    const move = G.battleMons[bank].moves[i];
    if (gBattleMoves(move).effect === "EFFECT_LAST_RESORT") knowsLastResort = true;
    else if (!(G.newBS.usedMoveIndices[bank] & gBitTable(i))) return false;
  }
  if (i === 1 || !knowsLastResort) return false;
  return true;
}

export function IsSpringtideStormSpDefDown(bank: number): boolean {
  return SPECIES(bank) === "SPECIES_ENAMORUS_THERIAN";
}

export function ShouldJungleHealingFail(bankAtk: number): boolean {
  if (!BATTLER_MAX_HP(bankAtk) || G.battleMons[bankAtk].status1 !== 0) return false;
  if (IS_DOUBLE_BATTLE() && BATTLER_ALIVE(PARTNER(bankAtk))) {
    const partner = PARTNER(bankAtk);
    if (!BATTLER_MAX_HP(partner) || G.battleMons[partner].status1 !== 0) return false;
  }
  return true;
}

export function ShouldLunarBlessingFail(bankAtk: number): boolean {
  if (!BATTLER_MAX_HP(bankAtk) || G.battleMons[bankAtk].status1 !== 0) return false;
  // Quirk: "would work" if the user's evasion can still rise.
  if (STAT_CAN_RISE(bankAtk, C.STAT_STAGE_EVASION)) return false;
  return true;
}

// ---------- accuracy_calc.c ----------

/** ProtectAffects(move, bankAtk, bankDef, set): 1 if a protection on the target blocks the move.
 * The `set` side effects (Spiky Shield / King's Shield recoil flags, the miss message ids) aren't kept: the AI only
 * asks with set = FALSE. */
export function ProtectAffects(move: string, bankAtk: number, bankDef: number, _set: boolean): number {
  let effect = 0;
  let protectFlag = gBattleMoves(move).flags & C.FLAG_PROTECT_AFFECTED;
  const split = SPLIT(move);
  // (The game also checks contact here, for the recoil flags only.)
  const target = GetBaseMoveTarget(move, bankAtk);
  const defSide = SIDE(bankDef);
  const ps = G.protectStructs[bankDef];

  if (protectFlag && IsContactMove(move, bankAtk, bankDef) && ABILITY(bankAtk) === "ABILITY_UNSEENFIST") protectFlag = 0;

  if (ProtectedByMaxGuard(bankDef, move)) effect = 1;
  if (ps.protected && protectFlag) effect = 1;
  else if (ps.KingsShield && protectFlag && split !== C.SPLIT_STATUS) effect = 1;
  else if (ps.SpikyShield && protectFlag) effect = 1;
  else if (ps.BanefulBunker && protectFlag) effect = 1;
  else if (ps.obstruct && protectFlag) effect = 1;
  else if (G.sideStatuses[defSide] & C.SIDE_STATUS_CRAFTY_SHIELD
    && !(target & (C.MOVE_TARGET_USER | C.MOVE_TARGET_OPPONENTS_FIELD)) && split === C.SPLIT_STATUS) effect = 1;
  else if (G.sideStatuses[defSide] & C.SIDE_STATUS_MAT_BLOCK && protectFlag && split !== C.SPLIT_STATUS) effect = 1;
  else if (G.sideStatuses[defSide] & C.SIDE_STATUS_QUICK_GUARD && protectFlag
    && PriorityCalc(bankAtk, C.ACTION_USE_MOVE, move) > 0) effect = 1;
  else if (G.sideStatuses[defSide] & C.SIDE_STATUS_WIDE_GUARD && protectFlag
    && (target === C.MOVE_TARGET_BOTH || target === C.MOVE_TARGET_FOES_AND_ALLY)) effect = 1;
  else if (split === C.SPLIT_STATUS
    && G.bankAttacker !== bankDef
    && HasRaidShields(bankDef)
    && !gSpecialMoveFlags(move).gMovesThatCallOtherMoves) effect = 1;

  return effect;
}

/** DoesProtectionMoveBlockMove(bankAtk, bankDef, atkMove, protectMove): would that protection move block it? */
export function DoesProtectionMoveBlockMove(bankAtk: number, bankDef: number, atkMove: string, protectMove: string): boolean {
  const protectFlag = gBattleMoves(atkMove).flags & C.FLAG_PROTECT_AFFECTED;
  const split = SPLIT(atkMove);
  const target = GetBaseMoveTarget(atkMove, bankAtk);

  if (!gSpecialMoveFlags(atkMove).gMovesThatLiftProtectTable && ABILITY(bankAtk) !== "ABILITY_UNSEENFIST") {
    switch (protectMove) {
      case "MOVE_PROTECT":
      case "MOVE_SPIKYSHIELD":
      case "MOVE_BANEFULBUNKER":
        return protectFlag !== 0;
      case "MOVE_KINGSSHIELD":
      case "MOVE_OBSTRUCT":
        return protectFlag !== 0 && split !== C.SPLIT_STATUS;
      case "MOVE_MATBLOCK":
        return G.disableStructs[bankDef].isFirstTurn !== 0 && protectFlag !== 0 && split !== C.SPLIT_STATUS;
      case "MOVE_CRAFTYSHIELD":
        return target !== C.MOVE_TARGET_USER && split === C.SPLIT_STATUS;
      case "MOVE_QUICKGUARD":
        return protectFlag !== 0 && PriorityCalc(bankAtk, C.ACTION_USE_MOVE, atkMove) > 0;
      case "MOVE_WIDEGUARD":
        return protectFlag !== 0 && (target & (C.MOVE_TARGET_BOTH | C.MOVE_TARGET_FOES_AND_ALLY)) !== 0;
    }
  }
  return false;
}

/** gAccuracyStageRatios (vanilla FireRed): [dividend, divisor] for accuracy stages 0..12. */
const ACCURACY_STAGE_RATIOS: readonly (readonly [number, number])[] = [
  [33, 100], [36, 100], [43, 100], [50, 100], [60, 100], [75, 100], [1, 1], [133, 100], [166, 100], [2, 1],
  [233, 100], [133, 50], [3, 1],
];

function TryAdjustAccuracyForOriginForms(moveAcc: number, move: string, bankAtk: number): number {
  switch (move) {
    case "MOVE_ROAROFTIME":
      if (SPECIES(bankAtk) === "SPECIES_DIALGA_ORIGIN") moveAcc = 75;
      break;
    case "MOVE_SPACIALREND":
      if (SPECIES(bankAtk) === "SPECIES_PALKIA_ORIGIN") moveAcc = 85;
      break;
  }
  return moveAcc;
}

/** AccuracyCalc(move, bankAtk, bankDef): the move's hit chance in percent (0xFFFF for never-miss moves). */
export function AccuracyCalc(move: string, bankAtk: number, bankDef: number): number {
  return AccuracyCalcPassDefAbilityItemEffect(move, bankAtk, bankDef, ABILITY(bankDef), ITEM_EFFECT(bankDef));
}

function AccuracyCalcPassDefAbilityItemEffect(
  move: string, bankAtk: number, bankDef: number, defAbility: string, defEffect: string,
): number {
  let moveAcc: number;
  let buff: number;
  let calc: number;
  const atkEffect = ITEM_EFFECT(bankAtk);
  const atkQuality = ITEM_QUALITY(bankAtk);
  const defQuality = ITEM_QUALITY(bankDef);
  const atkAbility = ABILITY(bankAtk);
  const moveSplit = CalcMoveSplit(move, bankAtk, bankDef);

  let acc: number;
  if (defAbility === "ABILITY_UNAWARE") acc = 6;
  else acc = STAT_STAGE(bankAtk, C.STAT_STAGE_ACC);

  if (atkAbility === "ABILITY_UNAWARE"
    || (G.battleMons[bankDef].status2 & C.STATUS2_FORESIGHT)
    // Quirk: tests a status-3 bit against status2.
    || (G.battleMons[bankDef].status2 & C.STATUS3_MIRACLE_EYED)
    || gSpecialMoveFlags(move).gIgnoreStatChangesMoves) {
    buff = acc;
  } else if (atkAbility === "ABILITY_KEENEYE") {
    if (STAT_STAGE(bankDef, C.STAT_STAGE_EVASION) > 6) buff = acc;
    else buff = acc + 6 - STAT_STAGE(bankDef, C.STAT_STAGE_EVASION);
  } else buff = acc + 6 - STAT_STAGE(bankDef, C.STAT_STAGE_EVASION);
  buff = toS8(buff);

  if (buff < STAT_STAGE_MIN) buff = STAT_STAGE_MIN;
  if (buff > STAT_STAGE_MAX) buff = STAT_STAGE_MAX;

  moveAcc = gBattleMoves(move).accuracy;
  moveAcc = TryAdjustAccuracyForOriginForms(moveAcc, move, bankAtk);

  // Thunder / Hurricane in sun
  if (WEATHER_HAS_EFFECT()
    && (G.battleWeather & C.WEATHER_SUN_ANY)
    && !ItemEffectIgnoresSunAndRain(defEffect)
    && gSpecialMoveFlags(move).gAlwaysHitInRainMoves)
    moveAcc = 50;

  if (defAbility === "ABILITY_WONDERSKIN" && moveSplit === C.SPLIT_STATUS && moveAcc > 50) moveAcc = 50;

  calc = ACCURACY_STAGE_RATIOS[buff][0] * moveAcc;
  calc = udivsi(calc, ACCURACY_STAGE_RATIOS[buff][1]);

  switch (atkAbility) {
    case "ABILITY_COMPOUNDEYES":
      calc = udivsi(calc * 130, 100);
      break;
    case "ABILITY_HUSTLE":
      if (moveSplit === C.SPLIT_PHYSICAL) calc = udivsi(calc * 80, 100);
      break;
    case "ABILITY_VICTORYSTAR":
      calc = udivsi(calc * 110, 100);
  }

  if (IS_DOUBLE_BATTLE() && ABILITY(PARTNER(bankAtk)) === "ABILITY_VICTORYSTAR") calc = udivsi(calc * 110, 100);

  if (WEATHER_HAS_EFFECT()) {
    switch (defAbility) {
      case "ABILITY_SANDVEIL":
        if (G.battleWeather & C.WEATHER_SANDSTORM_ANY) calc = udivsi(calc * 80, 100);
        break;
      case "ABILITY_SNOWCLOAK":
        if (G.battleWeather & C.WEATHER_HAIL_ANY) calc = udivsi(calc * 80, 100);
    }

    if (G.battleWeather & C.WEATHER_FOG_ANY) {
      if (!BypassesFog(atkAbility, atkEffect)) {
        if (VarGet(C.VAR_GAME_DIFFICULTY) === C.OPTIONS_EASY_DIFFICULTY
          && !FlagGet(C.FLAG_SYS_GAME_CLEAR)
          && !(G.battleTypeFlags & C.BATTLE_TYPE_FRONTIER))
          calc = idiv(calc * 8, 10);
        else calc = idiv(calc * 6, 10);
      }
    }
  }

  if (defAbility === "ABILITY_TANGLEDFEET" && IsConfused(bankDef)) calc = idiv(calc, 2);

  switch (atkEffect) {
    case "HOLD_EFFECT_WIDE_LENS":
      calc = udivsi(calc * (100 + atkQuality), 100);
      break;
    case "HOLD_EFFECT_ZOOM_LENS":
      if (BankMovedBefore(bankDef, bankAtk)) calc = udivsi(calc * (100 + atkQuality), 100);
  }

  if (IsGravityActive()) calc = udivsi(calc * 5, 3);

  if (defEffect === "HOLD_EFFECT_EVASION_UP") calc = udivsi(calc * (100 - defQuality), 100);

  if (G.newBS.MicleBerryBits & gBitTable(bankAtk)) {
    if (ABILITY(bankAtk) === "ABILITY_RIPEN") calc = idiv(calc * 14, 10);
    else calc = idiv(calc * 12, 10);
  }

  if (gBattleMoves(move).accuracy === 0) calc = 0xffff;

  return calc >>> 0;
}

// ---------- attackcanceler.c ----------

/** DoesTargetHaveAbilityImmunity: AbilityBattleEffects' MOVES_BLOCK and ABSORBING cases for gBankTarget and
 * gCurrentMove (type: gBattleStruct->dynamicMoveType). Absorbing counts even when it would do nothing. */
function DoesTargetHaveAbilityImmunity(): boolean {
  if (G.battleTypeFlags & (C.BATTLE_TYPE_SAFARI | C.BATTLE_TYPE_OLD_MAN)) return false;
  const bank = G.bankTarget;
  const ability = ABILITY(bank);
  const move = G.currentMove;
  // Not modelled: ghost battles (the opponent's abilities don't activate).

  // Blocking abilities
  if (G.bankAttacker !== bank) {
    switch (ability) {
      case "ABILITY_SOUNDPROOF":
        if (CheckSoundMove(move)) return true;
        break;
      case "ABILITY_BULLETPROOF":
        if (gSpecialMoveFlags(move).gBallBombMoves) return true;
        break;
      case "ABILITY_OVERCOAT":
        if (gSpecialMoveFlags(move).gPowderMoves) return true;
        break;
      case "ABILITY_DAZZLING":
        if (PriorityCalc(G.bankAttacker, C.ACTION_USE_MOVE, move) > 0
          && !gSpecialMoveFlags(move).gSpecialWholeFieldMoves
          && !(gBattleMoves(move).target & C.MOVE_TARGET_OPPONENTS_FIELD)
          && (IS_SINGLE_BATTLE() || bank !== PARTNER(G.bankAttacker)))
          return true;
        break;
      case "ABILITY_TELEPATHY":
        if (IS_DOUBLE_BATTLE() && G.bankAttacker === PARTNER(bank)) return true;
        break;
    }
  }

  // Absorbing abilities
  if (move === "MOVE_NONE") return false;
  const moveType = G.battleStruct.dynamicMoveType;
  switch (ability) {
    case "ABILITY_VOLTABSORB":
    case "ABILITY_MOTORDRIVE":
    case "ABILITY_LIGHTNINGROD":
      return moveType === "Electric";
    case "ABILITY_WATERABSORB":
    case "ABILITY_DRYSKIN":
    case "ABILITY_STORMDRAIN":
      return moveType === "Water";
    case "ABILITY_SAPSIPPER":
      return moveType === "Grass";
    case "ABILITY_FLASHFIRE":
      return moveType === "Fire";
  }
  return false;
}

/** TargetFullyImmuneToCurrMove(bankDef): gCurrentMove from gBankAttacker can't touch bankDef. Quirk: the ability
 * check looks at gBankTarget, not bankDef. */
export function TargetFullyImmuneToCurrMove(bankDef: number): boolean {
  return (TypeCalc(G.currentMove, G.bankAttacker, bankDef, null) & C.MOVE_RESULT_NO_EFFECT) !== 0
    || ProtectAffects(G.currentMove, G.bankAttacker, bankDef, false) !== 0
    || BATTLER_SEMI_INVULNERABLE(bankDef)
    || DoesTargetHaveAbilityImmunity();
}

// ---------- battle_start_turn_start.c ----------

/** PriorityCalc(bank, action, move): the move's priority after Prankster / Gale Wings (and Unbound's Grass Dash /
 * Slippery Tail) / Triage / Grassy Glide. Not modelled: FLAG_WEIGHT_SPEED_BATTLE (not defined in CFRU). */
export function PriorityCalc(bank: number, action: number, move: string): number {
  let priority = 0;
  if (!BATTLER_ALIVE(bank)) return 0;
  if (action === C.ACTION_USE_MOVE) {
    if (G.protectStructs[bank].onlyStruggle) move = "MOVE_STRUGGLE";
    priority = gBattleMoves(move).priority;
    if (move !== "MOVE_BIDE" && G.battleMons[bank].status2 & C.STATUS2_BIDE) priority = 1;

    switch (ABILITY(bank)) {
      case "ABILITY_PRANKSTER":
        if (SPLIT(move) === C.SPLIT_STATUS) ++priority;
        break;
      case "ABILITY_GALEWINGS": {
        const species = GetProperAbilityPopUpSpecies(bank);
        if (SpeciesHasGrassDash(species)) {
          if (GetMoveTypeSpecial(bank, move) === "Grass") ++priority;
        } else if (SpeciesHasSlipperyTail(species)) {
          if (gSpecialMoveFlags(move).gTailMoves) ++priority;
        } else if (GetMoveTypeSpecial(bank, move) === "Flying" && BATTLER_MAX_HP(bank)) {
          ++priority;
        }
        break;
      }
      case "ABILITY_TRIAGE":
        if (gBattleMoves(move).flags & C.FLAG_TRIAGE_AFFECTED) priority += 3;
        break;
    }

    // Radical Red doesn't check that the user is grounded (per rr-calc).
    if (move === "MOVE_GRASSYGLIDE" && G.terrainType === C.GRASSY_TERRAIN && (RADICAL_RED() || CheckGrounding(bank))) ++priority;
  }
  return toS8(priority);
}

/** PriorityCalcMon(mon, move): PriorityCalc for a party member. */
export function PriorityCalcMon(mon: Pokemon, move: string): number {
  let priority = gBattleMoves(move).priority;
  switch (GetMonAbility(mon)) {
    case "ABILITY_PRANKSTER":
      if (SPLIT(move) === C.SPLIT_STATUS) ++priority;
      break;
    case "ABILITY_GALEWINGS":
      if (SpeciesHasGrassDash(mon.species)) {
        if (GetMonMoveTypeSpecial(mon, move) === "Grass") ++priority;
      } else if (SpeciesHasSlipperyTail(mon.species)) {
        if (gSpecialMoveFlags(move).gTailMoves) ++priority;
      } else if (GetMonMoveTypeSpecial(mon, move) === "Flying" && mon.hp === mon.maxHP) {
        ++priority;
      }
      break;
    case "ABILITY_TRIAGE":
      if (gBattleMoves(move).flags & C.FLAG_TRIAGE_AFFECTED) priority += 3;
      break;
  }
  return toS8(priority);
}

function QuickClawActivatesThisTurn(bank: number): boolean {
  return G.newBS.quickClawRandomNumber[bank] < ITEM_QUALITY(bank);
}

const PINCH_BERRY_CHECK = (bank: number) =>
  G.battleMons[bank].hp <= idiv(G.battleMons[bank].maxHP, 4)
  || (ABILITY(bank) === "ABILITY_GLUTTONY" && G.battleMons[bank].hp <= idiv(G.battleMons[bank].maxHP, 2));

/** BracketCalc(bank, action, move): the speed bracket inside a priority (Quick Claw / Custap / Quick Draw +1,
 * Stall -1, Lagging Tail -2). Uses the per-turn random numbers stored in the state (quickClawRandomNumber,
 * quickDrawRandomNumber) and updates the indicator bits like the game. */
export function BracketCalc(bank: number, action: number, move: string): number {
  const itemEffect = ITEM_EFFECT(bank);
  const ability = ABILITY(bank);

  G.newBS.quickClawCustapIndicator &= ~gBitTable(bank);
  G.newBS.quickDrawIndicator &= ~gBitTable(bank);
  if (BATTLER_ALIVE(bank)) {
    if (G.newBS.ateCustapBerry & gBitTable(bank)) return 1;
    else {
      if (ability === "ABILITY_QUICKDRAW"
        && G.newBS.quickDrawRandomNumber[bank] < 30
        && action === C.ACTION_USE_MOVE
        && SPLIT(move) !== C.SPLIT_STATUS) {
        G.newBS.quickDrawIndicator |= gBitTable(bank);
        return 1;
      }
      switch (itemEffect) {
        case "HOLD_EFFECT_QUICK_CLAW":
          if (QuickClawActivatesThisTurn(bank)) {
            G.newBS.quickClawCustapIndicator |= gBitTable(bank);
            return 1;
          }
          break;
        case "HOLD_EFFECT_CUSTAP_BERRY":
          if (PINCH_BERRY_CHECK(bank) && !UnnerveOnOpposingField(bank)) {
            G.newBS.quickClawCustapIndicator |= gBitTable(bank);
            return 1;
          }
          break;
        case "HOLD_EFFECT_LAGGING_TAIL":
          return -2;
      }
    }
    if (ability === "ABILITY_STALL") return -1;
  }
  return 0;
}

function BoostSpeedInWeather(ability: string, itemEffect: string, speed: number): number {
  if (WEATHER_HAS_EFFECT()) {
    switch (ability) {
      case "ABILITY_SWIFTSWIM":
        if (G.battleWeather & C.WEATHER_RAIN_ANY && !ItemEffectIgnoresSunAndRain(itemEffect)) speed *= 2;
        break;
      case "ABILITY_CHLOROPHYLL":
        if (G.battleWeather & C.WEATHER_SUN_ANY && !ItemEffectIgnoresSunAndRain(itemEffect)) speed *= 2;
        break;
      case "ABILITY_SANDRUSH":
        if (G.battleWeather & C.WEATHER_SANDSTORM_ANY) speed *= 2;
        break;
      case "ABILITY_SLUSHRUSH":
        if (G.battleWeather & C.WEATHER_HAIL_ANY) speed *= 2;
        break;
    }
  }
  return speed;
}

function BoostSpeedByItemEffect(itemEffect: string, itemQuality: number, species: string, speed: number, isDynamaxed: boolean): number {
  switch (itemEffect) {
    case "HOLD_EFFECT_MACHO_BRACE":
      speed = idiv(speed, 2);
      break;
    case "HOLD_EFFECT_CHOICE_BAND":
      if (!isDynamaxed && itemQuality === C.QUALITY_CHOICE_SCARF) speed = idiv(speed * 15, 10);
      break;
    case "HOLD_EFFECT_IRON_BALL":
      speed = idiv(speed, 2);
      break;
    case "HOLD_EFFECT_QUICK_POWDER":
      if (species === "SPECIES_DITTO") speed *= 2;
  }
  return speed;
}

/** SpeedCalc(bank): the battler's speed for turn order. Not modelled: weight-speed battles, badge boosts (off). */
export function SpeedCalc(bank: number): number {
  if (!BATTLER_ALIVE(bank)) return 0;
  const ability = ABILITY(bank);
  const itemEffect = ITEM_EFFECT(bank);
  const itemQuality = ITEM_QUALITY(bank);
  const rawSpeed = G.battleMons[bank].speed;
  const stage = G.battleMons[bank].statStages[C.STAT_STAGE_SPEED - 1];
  let speed = idiv(rawSpeed * gStatStageRatios[stage][0], gStatStageRatios[stage][1]);

  speed = BoostSpeedInWeather(ability, itemEffect, speed);

  switch (ability) {
    case "ABILITY_UNBURDEN":
      if (G.newBS.UnburdenBoosts & gBitTable(bank) && ITEM(bank) === "ITEM_NONE") speed *= 2;
      break;
    case "ABILITY_SLOWSTART":
      if (G.newBS.SlowStartTimers[bank]) speed = idiv(speed, 2);
      break;
    case "ABILITY_SURGESURFER":
      if (G.terrainType === C.ELECTRIC_TERRAIN) speed *= 2;
      break;
  }

  speed = BoostSpeedByItemEffect(itemEffect, itemQuality, SPECIES(bank), speed, IsDynamaxed(bank));

  if (BankHasTailwind(bank)) speed *= 2;
  if (BankSideHasSwamp(bank)) speed = idiv(speed, 4);

  if (G.battleMons[bank].status1 & C.STATUS1_ANY && ability === "ABILITY_QUICKFEET") speed = idiv(speed * 15, 10);
  else if (G.battleMons[bank].status1 & C.STATUS1_PARALYSIS) speed = idiv(speed, 2);

  return speed >>> 0;
}

/** SpeedCalcMon(side, mon): the speed a party member would have on switching in to that side (Sticky Web counted). */
export function SpeedCalcMon(side: number, mon: Pokemon): number {
  if (mon.isEgg) return 0;
  const ability = GetMonAbilityAfterTrace(mon, FOE(side));
  const itemEffect = ability !== "ABILITY_KLUTZ" ? ItemId_GetHoldEffect(mon.item) : "HOLD_EFFECT_NONE";
  const itemQuality = ItemId_GetHoldEffectParam(mon.item);
  let statVal = 6;
  let speed = mon.speed;

  if (G.sideTimers[side].stickyWeb
    && IsMonAffectedByHazards(mon)
    && ability !== "ABILITY_CLEARBODY"
    && CheckMonGrounding(mon)) {
    if (ability === "ABILITY_CONTRARY") statVal += 1;
    else if (ability === "ABILITY_SIMPLE") statVal -= 2;
    else statVal -= 1;
  }

  if (IsTrickRoomActive() && itemEffect === "HOLD_EFFECT_ROOM_SERVICE") statVal -= 1;

  speed = idiv(speed * gStatStageRatios[statVal][0], gStatStageRatios[statVal][1]);

  speed = BoostSpeedInWeather(ability, itemEffect, speed);

  switch (ability) {
    // Quirk: Slow Start always halves here, whether or not it would still be active.
    case "ABILITY_SLOWSTART":
      speed = idiv(speed, 2);
      break;
    case "ABILITY_SURGESURFER":
      if (G.terrainType === C.ELECTRIC_TERRAIN) speed *= 2;
      break;
  }

  speed = BoostSpeedByItemEffect(itemEffect, itemQuality, mon.species, speed, false);

  if (MonHasTailwind(mon, side)) speed *= 2;
  if (SideHasSwamp(side)) speed = idiv(speed, 4);

  // Quirk: Quick Feet doubles here, but is ×1.5 in SpeedCalc.
  if (mon.condition & C.STATUS1_ANY && ability === "ABILITY_QUICKFEET") speed *= 2;
  else if (mon.condition & C.STATUS1_PARALYSIS) speed = idiv(speed, 2);

  return speed >>> 0;
}

// ---------- multi.c ----------

function IsTwoOpponentBattle(): boolean {
  const flags = C.BATTLE_TYPE_DOUBLE | C.BATTLE_TYPE_TWO_OPPONENTS;
  return (G.battleTypeFlags & flags) === flags;
}

export function IsTagBattle(): boolean {
  const flags = C.BATTLE_TYPE_DOUBLE | C.BATTLE_TYPE_INGAME_PARTNER;
  return (G.battleTypeFlags & flags) === flags;
}

export function BankSideHasTwoTrainers(bank: number): boolean {
  const side = SIDE(bank);
  return (side === B_SIDE_OPPONENT && IsTwoOpponentBattle()) || (side === B_SIDE_PLAYER && IsTagBattle());
}

// ---------- frontier.c (not modelled formats read as "off") ----------

export function GetAIFlagsInBattleFrontier(_bank: number): number {
  return C.AI_SCRIPT_CHECK_BAD_MOVE | C.AI_SCRIPT_CHECK_GOOD_MOVE;
}

/** GetCamomonsTypeByMon(mon, whichType): a type name from the mon's first / second move. */
export function GetCamomonsTypeByMon(mon: Pokemon, whichType: number): string {
  if (whichType === 0) return gBattleMoves(mon.moves[0]).type;
  const move2 = mon.moves[1];
  if (move2 !== "MOVE_NONE") return gBattleMoves(move2).type;
  return gBattleMoves(mon.moves[0]).type;
}

/** IsFrontierTrainerId: trainers here are data keys (strings), never the frontier's reserved ids. */
export function IsFrontierTrainerId(trainerId: number | string): boolean {
  if (typeof trainerId !== "number") return false;
  switch (trainerId) {
    case C.BATTLE_TOWER_TID:
    case C.BATTLE_TOWER_SPECIAL_TID:
    case C.FRONTIER_BRAIN_TID:
    case C.BATTLE_FACILITY_MULTI_TRAINER_TID:
    case C.RAID_BATTLE_MULTI_TRAINER_TID:
      return true;
  }
  return false;
}

export function IsMegaZMoveBannedBattle(): boolean {
  if (G.battleTypeFlags & C.BATTLE_TYPE_RING_CHALLENGE && G.battleTypeFlags & C.BATTLE_TYPE_BATTLE_TOWER) return true;
  // Not modelled: Battle Facility tiers (FLAG_BATTLE_FACILITY) and the Battle Circus.
  return false;
}

/** ShouldReplaceTypesWithCamomons (we're always in battle; the Camomons tier check is not modelled). */
export function ShouldReplaceTypesWithCamomons(): boolean {
  return (G.battleTypeFlags & C.BATTLE_TYPE_CAMOMONS) !== 0;
}

export function UpdateTypesForCamomons(bank: number): void {
  const mon = G.battleMons[bank];
  mon.type1 = gBattleMoves(mon.moves[0]).type;
  if (mon.moves[1] !== "MOVE_NONE") mon.type2 = gBattleMoves(mon.moves[1]).type;
  else mon.type2 = mon.type1;
}

// ---------- catching.c, move_menu.c, overworld, vanilla AI ----------

export function CantCatchBecauseFlag(): boolean {
  return FlagGet(C.FLAG_NO_CATCHING) || FlagGet(C.FLAG_NO_CATCHING_AND_RUNNING);
}

/** IsBagDisabled (move_menu.c): in trainer battles, Hard allows 4 player items and Expert ("Insane") none; the AI
 * mirrors this for its own items. TODO(port): Unbound's item-restriction option (VAR_ITEM_RESTRICTIONS, not defined
 * in CFRU) and gNewBS->playerItemUsedCount aren't in the state; both read as 0. */
export function IsBagDisabled(): boolean {
  const itemRestrictions = 0;
  const playerItemUsedCount = 0;
  const difficulty = VarGet(C.VAR_GAME_DIFFICULTY) & 0xff;

  if (G.battleTypeFlags & C.BATTLE_TYPE_TRAINER) {
    if (itemRestrictions >= C.OPTIONS_ITEM_RESTRICTIONS_NO_ITEMS) return true;
    else if (itemRestrictions === C.OPTIONS_ITEM_RESTRICTIONS_4_ITEMS && playerItemUsedCount >= 4) return true;

    if (difficulty === C.OPTIONS_HARD_DIFFICULTY) {
      if (playerItemUsedCount >= 4) return true;
    } else if (difficulty >= C.OPTIONS_EXPERT_DIFFICULTY) return true;
  } else {
    if (!IsRaidBattle()
      && CantCatchBecauseFlag()
      && (difficulty >= C.OPTIONS_EXPERT_DIFFICULTY || itemRestrictions >= C.OPTIONS_ITEM_RESTRICTIONS_NO_ITEMS))
      return true;
  }

  return FlagGet(C.FLAG_DISABLE_BAG)
    || (G.battleTypeFlags & (C.BATTLE_TYPE_LINK | C.BATTLE_TYPE_EREADER_TRAINER | C.BATTLE_TYPE_FRONTIER)) !== 0;
}

/** GetCurrentRegionMapSectionId: the map section the battle is on. TODO(port): not in the state; reads 0. The AI
 * compares it with MAPSEC_SS_MARINE (Unbound's own constant, not in CFRU), so the S.S. Marine shift-switch rule
 * never fires. */
export function GetCurrentRegionMapSectionId(): number {
  return 0;
}

/** ShouldSwitchIfPerishSong (vanilla FireRed AI): switch when Perish Song is about to KO. Quirk: the vanilla code
 * stores "pick later" (PARTY_SIZE) in the field CFRU calls switchoutIndex, indexed by position / 2 (the flank), not
 * by side. TODO(port): the field and index come from FireRed's layout (pokefirered's AI_monToSwitchIntoId); the
 * vanilla source isn't in the downloads. */
export function ShouldSwitchIfPerishSong(): boolean {
  if (G.statuses3[G.activeBattler] & C.STATUS3_PERISH_SONG && G.disableStructs[G.activeBattler].perishSongTimer === 0) {
    G.battleStruct.switchoutIndex[GetBattlerPosition(G.activeBattler) >> 1] = PARTY_SIZE;
    EmitTwoReturnValues(1, C.ACTION_SWITCH, 0);
    return true;
  }
  return false;
}

// ---------- Unbound's own functions (not in CFRU) ----------

/** AISaveSweeperForLaterDifficultyCheck: Unbound-only (no source). TODO(port): guess: Hard ("Expert") and above. */
export function AISaveSweeperForLaterDifficultyCheck(): boolean {
  return VarGet(C.VAR_GAME_DIFFICULTY) >= C.OPTIONS_HARD_DIFFICULTY;
}

/** GetChanceOfPredictingPlayerNormalSwitch: Unbound-only (no source), a percentage. TODO(port): guess: 50. */
export function GetChanceOfPredictingPlayerNormalSwitch(): number {
  return 50;
}
