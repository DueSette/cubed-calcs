// CFRU's src/battle_util.c: the general battle helpers the AI calls (grounding, status immunities, move limitations,
// party ranges, field timers...), plus the defines_battle.h macros that need them (ITEM_EFFECT, SPLIT, ...).
// Same names, parameters and order as the C; reads and writes G like the game. Functions that only drive the real
// battle (text buffers, sprites, the Pickup stack, controller emits) are left out.

import {
  G, C, ABILITY, ITEM, SPECIES, SIDE, PARTNER, FOE, STAT_STAGE, BATTLER_ALIVE, BATTLER_MAX_HP,
  BATTLER_SEMI_INVULNERABLE, IS_DOUBLE_BATTLE, IS_SINGLE_BATTLE, IS_TRANSFORMED, IS_BEHIND_SUBSTITUTE, IS_BLANK_TYPE,
  CHOICED_MOVE, ABILITY_ON_FIELD, gBitTable, GetBattlerPosition, GetBattlerAtPosition, MAX_MON_MOVES, PARTY_SIZE,
  B_SIDE_PLAYER, B_SIDE_OPPONENT, BIT_SIDE, BIT_FLANK, STAT_ATK, STAT_SPATK, STAT_SPDEF, STAT_STAGE_MAX,
  MOVE_FFFF, udivsi,
  RADICAL_RED,
} from "./state.ts";
import type { Pokemon } from "./state.ts";
import {
  gBattleMoves, gSpecialMoveFlags, gSpecialAbilityFlags, gBaseStats, gStatStageRatios, ItemId_GetHoldEffect,
  ItemId_GetHoldEffectParam, moveId, speciesId, speciesData_, megasOf,
} from "./data.ts";
import { GetMoveTypeSpecial, CountAliveMonsInBattle } from "./bridge_damage.ts";
import {
  GetMonAbility, IsMonOfType, GetGenderFromSpeciesAndPersonality, IsBerry, GetPocketByItemId,
  PriorityCalc, FlagGet, VarGet,
} from "./bridge_misc.ts";
import {
  IsDynamaxed, GetDynamaxHPBoost, GetMaxMoveByMove, IsAnyMaxMove, IsRaidBattle, HasRaidShields,
  IsTargetAbilityIgnoredNoMove, IsMoldBreakerAbility, IsChoiceAbility, IsMultiscaleAbility, UnnerveOnOpposingField,
  IsMegaSpecies, IsPrimalSpecies, GetPrimalSpecies,
} from "./bridge_ability.ts";
import { LoadBattlersAndFoes } from "./switching.ts";

// ---------- Macros (src/defines_battle.h) ----------

/** ITEM_EFFECT(bank) */
export function ITEM_EFFECT(bank: number): string {
  return GetBankItemEffect(bank);
}
/** ITEM_QUALITY(bank): the hold-effect parameter of the battler's item. */
export function ITEM_QUALITY(bank: number): number {
  return ItemId_GetHoldEffectParam(G.battleMons[bank].item);
}
/** SPLIT(move) */
export function SPLIT(move: string): number {
  return gBattleMoves(move).split;
}
/** IS_MOLD_BREAKER(ability, move) */
export function IS_MOLD_BREAKER(ability: string, move: string): boolean {
  return IsMoldBreakerAbility(ability) || gSpecialMoveFlags(move).gMoldBreakerMoves;
}
/** NO_MOLD_BREAKERS(ability, move) */
export function NO_MOLD_BREAKERS(ability: string, move: string): boolean {
  return !IsMoldBreakerAbility(ability) && !gSpecialMoveFlags(move).gMoldBreakerMoves;
}
/** APPLY_STAT_MOD(var, mon, stat, statIndex): returns the new value of `var`. `mon` is a battler (gBattleMons[x]). */
export function APPLY_STAT_MOD(stat: number, mon: { statStages: number[] }, statIndex: number): number {
  const r = gStatStageRatios[mon.statStages[statIndex - 1]];
  return udivsi(stat * r[0], r[1]);
}
/** APPLY_QUICK_STAT_MOD(var, buff): returns the new value of `var`. */
export function APPLY_QUICK_STAT_MOD(value: number, buff: number): number {
  const r = gStatStageRatios[buff];
  return udivsi(value * r[0], r[1]);
}

/** IS_BATTLE_CIRCUS (local to battle_util.c) */
function IS_BATTLE_CIRCUS(): boolean {
  return (G.battleTypeFlags & C.BATTLE_TYPE_BATTLE_CIRCUS) !== 0;
}
/** WEATHER_HAS_EFFECT */
export function WEATHER_HAS_EFFECT(): boolean {
  return WeatherHasEffect();
}

// TODO(port): gHitMarker isn't in the state; HITMARKER_IGNORE_SAFEGUARD is only set while a move's effect runs, so
// it reads as unset during the AI's decision.
const gHitMarker = 0;

// ---------- Abilities and items ----------

export function GetFirstAliveActiveBattler(): number {
  for (let i = 0; i < G.battlersCount; ++i) if (BATTLER_ALIVE(i)) return i;
  return 1;
}

export function GetBankAbility(bank: number): string {
  if (IsAbilitySuppressed(bank)) return "ABILITY_NONE";
  return G.battleMons[bank].ability;
}

export function GetRecordedAbility(bank: number): string {
  if (IsAbilitySuppressed(bank)) return "ABILITY_NONE";
  if (G.battleHistory.abilities[bank] !== "ABILITY_NONE") return G.battleHistory.abilities[bank];
  const s = gBaseStats(SPECIES(bank));
  const ability1 = s.ability1, ability2 = s.ability2, hiddenAbility = s.hiddenAbility;
  // TODO(port): GetAbility1/2 and GetHiddenAbility may map slots (empty slot 2 → slot 1); read straight from the data.
  if (ability1 === ability2 && hiddenAbility === "ABILITY_NONE") return ability1;
  if (ability1 === ability2 && ability1 === hiddenAbility) return ability1;
  if (ability2 === "ABILITY_NONE" && hiddenAbility === "ABILITY_NONE") return ability1;
  return "ABILITY_NONE";
}

export function CopyAbility(bank: number): string {
  if (IsAbilitySuppressed(bank)) return G.newBS.SuppressedAbilities[bank];
  else if (G.newBS.neutralizingGasBlockedAbilities[bank] !== "ABILITY_NONE") return G.newBS.neutralizingGasBlockedAbilities[bank];
  else if (G.newBS.DisabledMoldBreakerAbilities[bank] !== "ABILITY_NONE") return G.newBS.DisabledMoldBreakerAbilities[bank];
  return G.battleMons[bank].ability;
}

/** Where a battler's real ability is stored (ability_t*). Read and write it through `.value`:
 * `*GetAbilityLocation(b)` → `GetAbilityLocation(b).value`; `*GetAbilityLocation(b) = x` → `GetAbilityLocation(b).value = x`. */
export interface AbilityLocation {
  value: string;
}
function abilitySlot(arr: string[], i: number): AbilityLocation {
  return {
    get value() { return arr[i]; },
    set value(v: string) { arr[i] = v; },
  };
}
export function GetAbilityLocation(bank: number): AbilityLocation {
  if (IsAbilitySuppressed(bank)) return abilitySlot(G.newBS.SuppressedAbilities, bank);
  else if (G.newBS.neutralizingGasBlockedAbilities[bank] !== "ABILITY_NONE") return abilitySlot(G.newBS.neutralizingGasBlockedAbilities, bank);
  else if (G.newBS.DisabledMoldBreakerAbilities[bank] !== "ABILITY_NONE") return abilitySlot(G.newBS.DisabledMoldBreakerAbilities, bank);
  const mon = G.battleMons[bank];
  return {
    get value() { return mon.ability; },
    set value(v: string) { mon.ability = v; },
  };
}

export function GetAbilityLocationIgnoreNeutralizingGas(bank: number): AbilityLocation {
  if (IsAbilitySuppressed(bank)) return abilitySlot(G.newBS.SuppressedAbilities, bank);
  else if (G.newBS.DisabledMoldBreakerAbilities[bank] !== "ABILITY_NONE") return abilitySlot(G.newBS.DisabledMoldBreakerAbilities, bank);
  const mon = G.battleMons[bank];
  return {
    get value() { return mon.ability; },
    set value(v: string) { mon.ability = v; },
  };
}

export function RecordAbilityBattle(bank: number, ability: string): void {
  G.battleHistory.abilities[bank] = ability;
}

export function ClearBattlerAbilityHistory(bank: number): void {
  G.battleHistory.abilities[bank] = "ABILITY_NONE";
}

/** GetBankItemEffect = ITEM_EFFECT: none under Klutz, Embargo or Magic Room. */
export function GetBankItemEffect(bank: number): string {
  if (ABILITY(bank) !== "ABILITY_KLUTZ" && !G.newBS.EmbargoTimers[bank] && !IsMagicRoomActive())
    return ItemId_GetHoldEffect(ITEM(bank));
  return "HOLD_EFFECT_NONE";
}

export function GetMonItemEffect(mon: Pokemon): string {
  if (GetMonAbility(mon) !== "ABILITY_KLUTZ" && !IsMagicRoomActive()) return ItemId_GetHoldEffect(mon.item);
  return "HOLD_EFFECT_NONE";
}

export function GetRecordedItemEffect(bank: number): string {
  if (ITEM_EFFECT(bank) === G.newBS.ai.itemEffects[bank]) return G.newBS.ai.itemEffects[bank];
  return "HOLD_EFFECT_NONE";
}

export function RecordItemEffectBattle(bank: number, itemEffect: string): void {
  G.newBS.ai.itemEffects[bank] = itemEffect;
}

export function ClearBattlerItemEffectHistory(bank: number): void {
  G.newBS.ai.itemEffects[bank] = "HOLD_EFFECT_NONE";
}

export function RecordLastUsedMoveByAttacker(move: string): void {
  const used = G.battleHistory.usedMoves[G.bankAttacker];
  for (let i = 0; i < MAX_MON_MOVES; i++) {
    if (used[i] === move) break;
    if (used[i] === "MOVE_NONE") {
      used[i] = move;
      return;
    }
  }
}

export function ClearBattlerMoveHistory(bank: number): void {
  for (let i = 0; i < MAX_MON_MOVES; i++) G.battleHistory.usedMoves[bank][i] = "MOVE_NONE";
}

// ---------- Party data and HP ----------

export function GetBankPartyData(bank: number): Pokemon {
  const index = G.battlerPartyIndexes[bank];
  return SIDE(bank) === B_SIDE_OPPONENT ? G.enemyParty[index] : G.playerParty[index];
}

export function GetBaseCurrentHP(bank: number): number {
  if (IsDynamaxed(bank)) {
    const hp = G.battleMons[bank].hp;
    return Math.max(1, udivsi(hp, GetDynamaxHPBoost(bank)) + (hp & 1));
  }
  return G.battleMons[bank].hp;
}

export function GetBaseMaxHP(bank: number): number {
  if (IsDynamaxed(bank)) {
    const maxHP = G.battleMons[bank].maxHP;
    return Math.max(1, udivsi(maxHP, GetDynamaxHPBoost(bank)) + (maxHP & 1));
  }
  return G.battleMons[bank].maxHP;
}

/** The battler a party mon is out as, or PARTY_SIZE. Compares references. */
export function GetBankFromPartyData(mon: Pokemon): number {
  for (let i = 0; i < G.battlersCount; ++i) {
    if (SIDE(i) === B_SIDE_OPPONENT && G.enemyParty[G.battlerPartyIndexes[i]] === mon) return i;
    if (SIDE(i) === B_SIDE_PLAYER && G.playerParty[G.battlerPartyIndexes[i]] === mon) return i;
  }
  return PARTY_SIZE;
}

export function CanHitSemiInvulnerableTarget(bankAtk: number, bankDef: number, move: string): boolean {
  if (ABILITY(bankAtk) === "ABILITY_NOGUARD" || ABILITY(bankDef) === "ABILITY_NOGUARD") return true;
  if (move === "MOVE_TOXIC" && IsOfType(bankAtk, "Poison")) return true;
  return (G.statuses3[bankDef] & C.STATUS3_ALWAYS_HITS) !== 0 && G.disableStructs[bankDef].bankWithSureHit === bankAtk;
}

// ---------- Grounding ----------

/** GROUNDED (1) or IN_AIR (0). */
export function CheckGrounding(bank: number): number {
  if (BATTLER_SEMI_INVULNERABLE(bank)) return C.IN_AIR;

  if (IsGravityActive()
  || GetBankItemEffect(bank) === "HOLD_EFFECT_IRON_BALL"
  || (G.statuses3[bank] & (C.STATUS3_SMACKED_DOWN | C.STATUS3_ROOTED)))
    return C.GROUNDED;
  else if ((G.statuses3[bank] & (C.STATUS3_LEVITATING | C.STATUS3_TELEKINESIS | C.STATUS3_IN_AIR))
  || ITEM_EFFECT(bank) === "HOLD_EFFECT_AIR_BALLOON"
  || ABILITY(bank) === "ABILITY_LEVITATE"
  || IsFloatingWithMagnetism(bank)
  || G.battleMons[bank].type3 === "Flying"
  || G.battleMons[bank].type1 === "Flying"
  || G.battleMons[bank].type2 === "Flying")
    return C.IN_AIR;

  return C.GROUNDED;
}

export function NonInvasiveCheckGrounding(bank: number, defAbility: string, defType1: string, defType2: string, defType3: string): number {
  if (BATTLER_SEMI_INVULNERABLE(bank)) return C.IN_AIR;

  if (IsGravityActive()
  || GetRecordedItemEffect(bank) === "HOLD_EFFECT_IRON_BALL"
  || (G.statuses3[bank] & (C.STATUS3_SMACKED_DOWN | C.STATUS3_ROOTED)))
    return C.GROUNDED;
  else if ((G.statuses3[bank] & (C.STATUS3_LEVITATING | C.STATUS3_TELEKINESIS | C.STATUS3_IN_AIR))
  || GetRecordedItemEffect(bank) === "HOLD_EFFECT_AIR_BALLOON"
  || IsFloatingWithMagnetism(bank)
  || defAbility === "ABILITY_LEVITATE"
  || defType1 === "Flying"
  || defType2 === "Flying"
  || defType3 === "Flying")
    return C.IN_AIR;

  return C.GROUNDED;
}

export function CheckMonGrounding(mon: Pokemon): number {
  const species = mon.species;
  const item = mon.item;

  if (IsGravityActive()
  || (ItemId_GetHoldEffect(item) === "HOLD_EFFECT_IRON_BALL" && GetMonAbility(mon) !== "ABILITY_KLUTZ"))
    return C.GROUNDED;
  else if (GetMonAbility(mon) === "ABILITY_LEVITATE"
  || IsMonFloatingWithMagnetism(mon)
  || gBaseStats(species).type1 === "Flying"
  || gBaseStats(species).type2 === "Flying")
    return C.IN_AIR;

  return C.GROUNDED;
}

export function CheckGroundingByDetails(species: string, item: string, ability: string): number {
  if (ability !== "ABILITY_KLUTZ" && ItemId_GetHoldEffect(item) === "HOLD_EFFECT_IRON_BALL") return C.GROUNDED;
  else if (ability === "ABILITY_LEVITATE"
  || gBaseStats(species).type1 === "Flying"
  || gBaseStats(species).type2 === "Flying")
    return C.IN_AIR;
  return C.GROUNDED;
}

export function IsFloatingWithMagnetism(bank: number): boolean {
  return IsMagnetRiseBattle() && (IsOfType(bank, "Electric") || IsOfType(bank, "Steel"));
}

export function IsMonFloatingWithMagnetism(mon: Pokemon): boolean {
  return IsMagnetRiseBattle() && (IsMonOfType(mon, "Electric") || IsMonOfType(mon, "Steel"));
}

export function IsAffectedByPixies(bank: number): boolean {
  return IsPixieBattle() && IsOfType(bank, "Fairy");
}

export function IsMonAffectedByPixies(mon: Pokemon): boolean {
  return IsPixieBattle() && IsMonOfType(mon, "Fairy");
}

export function IsAffectedByShadowShieldBattle(bank: number): boolean {
  return IsShadowShieldBattle() && IsOfType(bank, "Ghost");
}

export function IsMonAffectedByShadowShieldBattle(mon: Pokemon): boolean {
  return IsShadowShieldBattle() && IsMonOfType(mon, "Ghost");
}

export function DoesShadowShieldPreventHazardDamage(bank: number): boolean {
  return IsAffectedByShadowShieldBattle(bank) && BATTLER_MAX_HP(bank);
}

export function DoesShadowShieldPreventMonHazardDamage(mon: Pokemon): boolean {
  return IsMonAffectedByShadowShieldBattle(mon) && mon.hp === mon.maxHP;
}

export function IsDamageHalvedDueToFullHP(bank: number, defAbility: string, move: string, atkAbility: string): boolean {
  if (BATTLER_MAX_HP(bank)) {
    if (IsMultiscaleAbility(defAbility))
      return NO_MOLD_BREAKERS(atkAbility, move) || !gSpecialAbilityFlags(defAbility).gMoldBreakerIgnoredAbilities;
    return IsAffectedByShadowShieldBattle(bank);
  }
  return false;
}

export function IsMonDamageHalvedDueToFullHP(mon: Pokemon, defAbility: string, move: string, atkAbility: string): boolean {
  if (mon.hp === mon.maxHP) {
    if (IsMultiscaleAbility(defAbility))
      return NO_MOLD_BREAKERS(atkAbility, move) || !gSpecialAbilityFlags(defAbility).gMoldBreakerIgnoredAbilities;
    return IsMonAffectedByShadowShieldBattle(mon);
  }
  return false;
}

// ---------- Hazards, party counts ----------

export function ItemEffectPreventsHazards(itemEffect: string): boolean {
  return itemEffect === "HOLD_EFFECT_HEAVY_DUTY_BOOTS";
}

export function IsAffectedByHazards(bank: number): boolean {
  return !ItemEffectPreventsHazards(ITEM_EFFECT(bank)) && !DoesShadowShieldPreventHazardDamage(bank);
}

export function IsMonAffectedByHazards(mon: Pokemon): boolean {
  return IsMonAffectedByHazardsByItemEffect(mon, GetMonItemEffect(mon));
}

export function IsMonAffectedByHazardsByItemEffect(mon: Pokemon, itemEffect: string): boolean {
  return !ItemEffectPreventsHazards(itemEffect) && !DoesShadowShieldPreventMonHazardDamage(mon);
}

/** util.c's ViableMonCount (a one-liner; kept here so this file doesn't need bridge_misc for it). */
function ViableMonCount(party: Pokemon[]): number {
  let count = 0;
  for (let i = 0; i < PARTY_SIZE; ++i) if (party[i].species !== "SPECIES_NONE" && party[i].hp > 0 && !party[i].isEgg) ++count;
  return count;
}

export function ViableMonCountFromBank(bank: number): number {
  return SIDE(bank) === B_SIDE_PLAYER ? ViableMonCount(G.playerParty) : ViableMonCount(G.enemyParty);
}

export function ViableMonCountFromBankLoadPartyRange(bank: number): number {
  let count = 0;
  const { party, firstId, lastId } = LoadPartyRange(bank);
  for (let i = firstId; i < lastId; ++i) {
    if (party[i].species !== "SPECIES_NONE" && !party[i].isEgg && party[i].hp !== 0) ++count;
  }
  return count;
}

export function HasMonToSwitchTo(bank: number): boolean {
  const { party, firstId, lastId } = LoadPartyRange(bank);

  const backupActiveBattler = G.activeBattler;
  G.activeBattler = bank;
  const { battlerIn1, battlerIn2 } = LoadBattlersAndFoes();
  G.activeBattler = backupActiveBattler;

  let i: number;
  for (i = firstId; i < lastId; ++i) {
    // MON_DATA_SPECIES2: an egg reads as SPECIES_EGG.
    const species = party[i].isEgg ? "SPECIES_EGG" : party[i].species;
    if (species !== "SPECIES_NONE"
    && species !== "SPECIES_EGG"
    && party[i].hp > 0
    && i !== G.battlerPartyIndexes[battlerIn1]
    && i !== G.battlerPartyIndexes[battlerIn2])
      break;
  }
  return i !== lastId;
}

// ---------- Contact, move kinds ----------

export function CheckContact(move: string, bankAtk: number, bankDef: number): boolean {
  return IsContactMove(move, bankAtk, bankDef) && !CanNeverMakeContact(bankAtk);
}

export function CheckContactByMon(move: string, mon: Pokemon): boolean {
  return (gBattleMoves(move).flags & C.FLAG_MAKES_CONTACT) !== 0 && !CanMonNeverMakeContact(mon);
}

export function IsContactMove(move: string, bankAtk: number, bankDef: number): boolean {
  if (move === "MOVE_SHELLSIDEARM" && bankAtk !== bankDef)
    return G.newBS.shellSideArmSplit[bankAtk][bankDef] === C.SPLIT_PHYSICAL;
  return (gBattleMoves(move).flags & C.FLAG_MAKES_CONTACT) !== 0;
}

export function CanNeverMakeContact(bank: number): boolean {
  return CanNeverMakeContactByAbilityItemEffect(ABILITY(bank), ITEM_EFFECT(bank));
}

export function CanMonNeverMakeContact(mon: Pokemon): boolean {
  return CanNeverMakeContactByAbilityItemEffect(GetMonAbility(mon), GetMonItemEffect(mon));
}

export function CanNeverMakeContactByAbilityItemEffect(ability: string, itemEffect: string): boolean {
  return ability === "ABILITY_LONGREACH" || CanNeverMakeContactByItemEffect(itemEffect);
}

export function CanNeverMakeContactByItemEffect(itemEffect: string): boolean {
  return itemEffect === "HOLD_EFFECT_PROTECTIVE_PADS";
}

export function CheckHealingMove(move: string): boolean {
  return (gBattleMoves(move).flags & C.FLAG_TRIAGE_AFFECTED) !== 0;
}

export function CheckSoundMove(move: string): boolean {
  return gSpecialMoveFlags(move).gSoundMoves;
}

export function CheckRecoil(move: string): boolean {
  const f = gSpecialMoveFlags(move);
  return move === "MOVE_STRUGGLE"
    || f.gPercent25RecoilMoves
    || f.gPercent33RecoilMoves
    || f.gPercent50RecoilMoves
    || f.gHalfMaxHealthRecoilMoves;
}

export function SheerForceCheck(): boolean {
  return ABILITY(G.bankAttacker) === "ABILITY_SHEERFORCE" && gSpecialMoveFlags(G.currentMove).gSheerForceBoostedMoves;
}

export function IsOfType(bank: number, type: string): boolean {
  const { type1, type2, type3 } = G.battleMons[bank];
  if (!IS_BLANK_TYPE(type1) && type1 === type) return true;
  if (!IS_BLANK_TYPE(type2) && type2 === type) return true;
  if (!IS_BLANK_TYPE(type3) && type3 === type) return true;
  return false;
}

export function ProtectsAgainstZMoves(move: string, bankAtk: number, bankDef: number): boolean {
  const p = G.protectStructs[bankDef];
  const sideStatus = G.sideStatuses[SIDE(bankDef)];
  if (p.protected || p.SpikyShield || p.BanefulBunker || p.obstruct) return true;
  else if ((p.KingsShield || (sideStatus & C.SIDE_STATUS_MAT_BLOCK)) && SPLIT(move) !== C.SPLIT_STATUS) return true;
  else if ((sideStatus & C.SIDE_STATUS_CRAFTY_SHIELD) && bankAtk !== bankDef && SPLIT(move) === C.SPLIT_STATUS) return true;
  else if ((sideStatus & C.SIDE_STATUS_QUICK_GUARD) && PriorityCalc(bankAtk, C.ACTION_USE_MOVE, move) > 0) return true;
  else if ((sideStatus & C.SIDE_STATUS_WIDE_GUARD)
  && (GetBaseMoveTarget(move, bankAtk) & (C.MOVE_TARGET_BOTH | C.MOVE_TARGET_FOES_AND_ALLY)))
    return true;
  return false;
}

// ---------- Stat stages ----------

export function StatsMaxed(bank: number): boolean {
  for (let i = C.STAT_STAGE_ATK; i < C.BATTLE_STATS_NO; ++i) if (STAT_STAGE(bank, i) < STAT_STAGE_MAX) return false;
  return true;
}

export function MainStatsMaxed(bank: number): boolean {
  for (let i = C.STAT_STAGE_ATK; i <= STAT_SPDEF; ++i) if (STAT_STAGE(bank, i) < STAT_STAGE_MAX) return false;
  return true;
}

export function StatsMinned(bank: number): boolean {
  for (let i = C.STAT_STAGE_ATK; i < C.BATTLE_STATS_NO; ++i) if (STAT_STAGE(bank, i) > 0) return false;
  return true;
}

export function MainStatsMinned(bank: number): boolean {
  for (let i = C.STAT_STAGE_ATK; i <= STAT_SPDEF; ++i) if (STAT_STAGE(bank, i) > 0) return false;
  return true;
}

export function AnyStatGreaterThan(bank: number, amount: number): boolean {
  for (let i = C.STAT_STAGE_ATK; i < C.BATTLE_STATS_NO; ++i) if (STAT_STAGE(bank, i) > amount) return true;
  return false;
}

export function CountBoosts(bank: number): number {
  let sum = 0;
  for (let i = C.STAT_STAGE_ATK; i < C.BATTLE_STATS_NO; ++i) if (STAT_STAGE(bank, i) > 6) sum += STAT_STAGE(bank, i) - 6;
  return sum & 0xff;
}

export function AreDefensesHigherThanOffenses(bank: number): boolean {
  const m = G.battleMons[bank];
  return m.defense + m.spDefense > m.attack + m.spAttack;
}

// ---------- Move limitations ----------

export function CheckMoveLimitations(bank: number, unusableMoves: number, check: number): number {
  const ability = ABILITY(bank);
  const holdEffect = ITEM_EFFECT(bank);
  const choicedMove = CHOICED_MOVE(bank);

  for (let i = 0; i < MAX_MON_MOVES; ++i) {
    let move = G.battleMons[bank].moves[i];
    if (IsDynamaxed(bank)) move = GetMaxMoveByMove(bank, move);
    if (IsUnusableMove(move, bank, check, G.battleMons[bank].pp[i], ability, holdEffect, choicedMove))
      unusableMoves |= gBitTable(i);
  }
  return unusableMoves & 0xff;
}

/** Vanilla IsImprisoned (in the ROM, not in CFRU): how many opposing battlers with Imprison know the move. */
function IsImprisoned(bank: number, move: string): number {
  let imprisonedMoves = 0;
  const side = SIDE(bank);
  for (let i = 0; i < G.battlersCount; ++i) {
    if (side !== SIDE(i) && (G.statuses3[i] & C.STATUS3_IMPRISONED)) {
      let j: number;
      for (j = 0; j < MAX_MON_MOVES; ++j) if (move === G.battleMons[i].moves[j]) break;
      if (j < MAX_MON_MOVES) ++imprisonedMoves;
    }
  }
  return imprisonedMoves;
}

export function IsUnusableMove(move: string, bank: number, check: number, pp: number, ability: string, holdEffect: string, choicedMove: string): boolean {
  const isMaxMove = IsAnyMaxMove(move);

  if (move === "MOVE_NONE" && check & C.MOVE_LIMITATION_ZEROMOVE) return true;
  else if (pp === 0 && check & C.MOVE_LIMITATION_PP) return true;
  else if (!isMaxMove && move === G.disableStructs[bank].disabledMove && check & C.MOVE_LIMITATION_DISABLED) return true;
  else if (!isMaxMove && move === G.lastUsedMoves[bank] && check & C.MOVE_LIMITATION_TORMENTED && IsTormented(bank)) return true;
  else if (IsTaunted(bank) && check & C.MOVE_LIMITATION_TAUNT && SPLIT(move) === C.SPLIT_STATUS) return true;
  else if (!isMaxMove && IsImprisoned(bank, move) && check & C.MOVE_LIMITATION_IMPRISION) return true;
  else if (G.disableStructs[bank].encoreTimer && G.disableStructs[bank].encoredMove !== move && check & C.MOVE_LIMITATION_ENCORE) return true;
  else if (!isMaxMove
  && IsChoiceItemEffectOrAbility(holdEffect, ability)
  && choicedMove !== "MOVE_NONE" && choicedMove !== MOVE_FFFF && choicedMove !== move
  && check & C.MOVE_LIMITATION_CHOICE)
    return true;
  else if (holdEffect === "HOLD_EFFECT_ASSAULT_VEST" && IsMoveBannedByAssaultVest(move) && check & C.MOVE_LIMITATION_TAUNT) return true;
  else if (gSpecialMoveFlags(move).gSkyBattleBannedMoves && FlagGet(C.FLAG_SKY_BATTLE) && check & C.MOVE_LIMITATION_ENCORE) return true;
  // Not modelled: Ring Challenge (a Battle Frontier format).
  else if (gSpecialMoveFlags(move).gGravityBannedMoves && IsGravityActive() && check & C.MOVE_LIMITATION_DISABLED) return true;
  else if (CheckSoundMove(move) && CantUseSoundMoves(bank) && check & C.MOVE_LIMITATION_DISABLED) return true;
  else if (CheckHealingMove(move) && IsHealBlocked(bank) && check & C.MOVE_LIMITATION_DISABLED) return true;
  else if (IsRaidBattle() && bank !== BANK_RAID_BOSS() && gSpecialMoveFlags(move).gRaidBattleBannedMoves && check & C.MOVE_LIMITATION_ENCORE) return true;

  return false;
}

/** BANK_RAID_BOSS (include/new/dynamax.h) */
function BANK_RAID_BOSS(): number {
  return GetBattlerAtPosition(C.B_POSITION_OPPONENT_LEFT);
}

export function CheckMoveLimitationsFromParty(mon: Pokemon, unusableMoves: number, check: number): number {
  const holdEffect = GetMonItemEffect(mon);

  for (let i = 0; i < MAX_MON_MOVES; ++i) {
    const move = mon.moves[i];
    if (move === "MOVE_NONE" && check & C.MOVE_LIMITATION_ZEROMOVE) unusableMoves |= gBitTable(i);
    else if (mon.pp[i] === 0 && check & C.MOVE_LIMITATION_PP) unusableMoves |= gBitTable(i);
    else if (holdEffect === "HOLD_EFFECT_ASSAULT_VEST" && IsMoveBannedByAssaultVest(move)) unusableMoves |= gBitTable(i);
    else if (check & C.MOVE_LIMITATION_ENCORE && FlagGet(C.FLAG_SKY_BATTLE) && gSpecialMoveFlags(move).gSkyBattleBannedMoves) unusableMoves |= gBitTable(i);
    // Not modelled: Ring Challenge.
    else if (check & C.MOVE_LIMITATION_DISABLED && IsGravityActive() && gSpecialMoveFlags(move).gGravityBannedMoves) unusableMoves |= gBitTable(i);
    else if (check & C.MOVE_LIMITATION_ENCORE && IsRaidBattle() && gSpecialMoveFlags(move).gRaidBattleBannedMoves) unusableMoves |= gBitTable(i);
  }
  return unusableMoves & 0xff;
}

export function IsMoveBannedByAssaultVest(move: string): boolean {
  return SPLIT(move) === C.SPLIT_STATUS && move !== "MOVE_MEFIRST";
}

// ---------- Targets ----------

export function IsMoveRedirectedByFollowMe(move: string, bankAtk: number, defSide: number): boolean {
  const t = G.sideTimers[defSide];
  if (SIDE(bankAtk) === SIDE(t.followmeTarget)
  || IsMoveRedirectionPrevented(move, ABILITY(bankAtk))
  || t.followmeTimer === 0
  || !BATTLER_ALIVE(t.followmeTarget)
  || ((G.newBS.ragePowdered & gBitTable(defSide)) && !IsAffectedByPowder(bankAtk)))
    return false;
  return true;
}

export function IsMoveRedirectionPrevented(move: string, atkAbility: string): boolean {
  // ABILITY_PROPELLERTAIL isn't defined in this build.
  return move === "MOVE_SNIPESHOT"
    || (move !== "MOVE_NONE" && gBattleMoves(move).effect === "EFFECT_SKY_DROP")
    || atkAbility === "ABILITY_STALWART";
}

/** Picks the move's target for gBankAttacker (and stores it in gBattleStruct->moveTarget). `useMoveTarget` is the
 * target kind + 1, or 0 for the move's own. */
export function GetMoveTarget(move: string, useMoveTarget: number): number {
  let moveTarget: number;
  const bankAtk = G.bankAttacker;
  let bankDef = 0;
  let defSide: number;
  let chosen = false;
  const atkAbility = ABILITY(bankAtk);

  if (useMoveTarget) moveTarget = (useMoveTarget - 1) & 0xff;
  else moveTarget = GetBaseMoveTarget(move, bankAtk);

  switch (moveTarget) {
    case C.MOVE_TARGET_SELECTED:
      defSide = SIDE(bankAtk) ^ BIT_SIDE;
      if (IsMoveRedirectedByFollowMe(move, bankAtk, defSide)) {
        bankDef = G.sideTimers[defSide].followmeTarget;
      } else {
        if (G.battleTypeFlags & C.BATTLE_TYPE_DOUBLE) {
          if (G.battleMons[defSide].hp === 0 && G.battleMons[defSide ^ BIT_FLANK].hp === 0) {
            bankDef = defSide;
            chosen = true;
          }
        } else if (G.battleMons[defSide].hp === 0) {
          bankDef = defSide;
          chosen = true;
        }

        if (!chosen) {
          // The game rerolls Random() % gBattlersCount until it hits a present foe. gBattlersCount is 2 or 4, so each
          // roll is uniform and the result is a uniform pick among the valid foes: draw that directly (a reroll loop
          // can't be enumerated).
          const atkSide = SIDE(bankAtk);
          const valid: number[] = [];
          for (let b = 0; b < G.battlersCount; ++b)
            if (b !== bankAtk && atkSide !== SIDE(b) && !(G.absentBattlerFlags & gBitTable(b))) valid.push(b);
          bankDef = valid.length > 0 ? valid[G.rng.mod(valid.length)] : defSide;
        }

        if (NO_MOLD_BREAKERS(atkAbility, move) && !IsMoveRedirectionPrevented(move, atkAbility)) {
          const moveType = GetMoveTypeSpecial(bankAtk, move);
          const redirect = (ability: string) => {
            if (ABILITY(bankDef) === ability) return;
            const foe = SIDE(bankAtk) ^ BIT_SIDE;
            let to = -1;
            if (ABILITY(foe) === ability) to = foe;
            else if (ABILITY(PARTNER(foe)) === ability) to = PARTNER(foe);
            else if (ABILITY(PARTNER(bankAtk)) === ability) to = PARTNER(bankAtk);
            if (to >= 0) {
              bankDef = to;
              RecordAbilityBattle(bankDef, ability);
              G.specialStatuses[bankDef].lightningRodRedirected = 1;
            }
          };
          if (moveType === "Water") redirect("ABILITY_STORMDRAIN");
          else if (moveType === "Electric") redirect("ABILITY_LIGHTNINGROD");
        }
      }
      break;

    case C.MOVE_TARGET_DEPENDS:
    case C.MOVE_TARGET_BOTH:
    case C.MOVE_TARGET_FOES_AND_ALLY:
    case C.MOVE_TARGET_OPPONENTS_FIELD:
      bankDef = GetBattlerAtPosition((GetBattlerPosition(bankAtk) & BIT_SIDE) ^ BIT_SIDE);
      if (G.absentBattlerFlags & gBitTable(bankDef)) bankDef ^= BIT_FLANK;
      break;

    case C.MOVE_TARGET_RANDOM:
      defSide = SIDE(bankAtk) ^ BIT_SIDE;
      if (IsMoveRedirectedByFollowMe(move, bankAtk, defSide)) {
        bankDef = G.sideTimers[defSide].followmeTarget;
      } else if (G.battleTypeFlags & C.BATTLE_TYPE_DOUBLE && moveTarget & 4) {
        if (SIDE(bankAtk) === B_SIDE_PLAYER) {
          if (IsRaidBattle() || G.rng.below(2, 1)) bankDef = GetBattlerAtPosition(C.B_POSITION_OPPONENT_LEFT);
          else bankDef = GetBattlerAtPosition(C.B_POSITION_OPPONENT_RIGHT);
        } else {
          if (G.rng.below(2, 1)) bankDef = GetBattlerAtPosition(C.B_POSITION_PLAYER_LEFT);
          else bankDef = GetBattlerAtPosition(C.B_POSITION_PLAYER_RIGHT);
        }
        if (G.absentBattlerFlags & gBitTable(bankDef)) bankDef ^= 2;
      } else bankDef = GetBattlerAtPosition((GetBattlerPosition(bankAtk) & BIT_SIDE) ^ BIT_SIDE);
      break;

    case C.MOVE_TARGET_USER_OR_PARTNER:
    case C.MOVE_TARGET_USER:
      bankDef = bankAtk;
      break;
  }

  // TODO(port): gNewBS->DancerInProgress / InstructInProgress aren't in the state (never set while choosing).
  G.battleStruct.moveTarget[bankAtk] = bankDef;
  return bankDef;
}

export function GetBaseMoveTarget(move: string, bankAtk: number): number {
  if (move === "MOVE_EXPANDINGFORCE"
  && IS_DOUBLE_BATTLE()
  && G.terrainType === C.PSYCHIC_TERRAIN
  && CheckGrounding(bankAtk))
    return C.MOVE_TARGET_BOTH;
  return gBattleMoves(move).target;
}

export function GetBaseMoveTargetByGrounding(move: string, atkIsGrounded: boolean): number {
  if (move === "MOVE_EXPANDINGFORCE"
  && IS_DOUBLE_BATTLE()
  && G.terrainType === C.PSYCHIC_TERRAIN
  && atkIsGrounded)
    return C.MOVE_TARGET_BOTH;
  return gBattleMoves(move).target;
}

export function IsBattlerAlive(bank: number): boolean {
  if (!BATTLER_ALIVE(bank) || bank >= G.battlersCount || G.absentBattlerFlags & gBitTable(bank)) return false;
  return true;
}

/** The party of a battler's side and the slots [firstId, lastId) that belong to its trainer. */
export function LoadPartyRange(bank: number): { party: Pokemon[]; firstId: number; lastId: number } {
  const party = SIDE(bank) === B_SIDE_OPPONENT ? G.enemyParty : G.playerParty;
  let firstId: number;
  let lastId: number;

  if (G.battleTypeFlags & C.BATTLE_TYPE_INGAME_PARTNER && SIDE(bank) === B_SIDE_PLAYER) {
    firstId = 0;
    if (GetBattlerPosition(bank) === C.B_POSITION_PLAYER_RIGHT) firstId = 3;
    lastId = firstId + 3;
  } else if (G.battleTypeFlags & C.BATTLE_TYPE_MULTI) {
    // Not modelled: link multi battles (which flank a linked trainer is on). Treated like the two-trainer split.
    firstId = 0;
    if (SIDE(bank) === B_SIDE_OPPONENT ? bank !== C.B_POSITION_OPPONENT_LEFT : GetBattlerPosition(bank) === C.B_POSITION_PLAYER_RIGHT)
      firstId = 3;
    lastId = firstId + 3;
  } else if (G.battleTypeFlags & C.BATTLE_TYPE_TWO_OPPONENTS && SIDE(bank) === B_SIDE_OPPONENT) {
    firstId = 0;
    if (GetBattlerPosition(bank) === C.B_POSITION_OPPONENT_RIGHT) firstId = 3;
    lastId = firstId + 3;
  } else {
    firstId = 0;
    lastId = PARTY_SIZE;
  }
  return { party, firstId, lastId };
}

export function IsUproarBeingMade(): boolean {
  for (let i = 0; i < G.battlersCount; ++i) if (G.battleMons[i].status2 & C.STATUS2_UPROAR) return true;
  return false;
}

/** The party slot a battler with Illusion is disguised as (writes gNewBS->disguisedAs like the game). */
export function GetIllusionPartyNumber(bank: number): number {
  if (G.statuses3[bank] & C.STATUS3_ILLUSION) {
    const side = SIDE(bank);
    if (!(G.battleTypeFlags & C.BATTLE_TYPE_TRAINER) && side === B_SIDE_OPPONENT) return G.battlerPartyIndexes[bank];
    if (G.newBS.disguisedAs[bank] > 0) return G.newBS.disguisedAs[bank] - 1;

    const { party, firstId, lastId } = LoadPartyRange(bank);
    // TODO(port): the player's side goes through the battle party order (GetBattlePartyIdFromPartyId /
    // GetPartyIdFromBattleSlot); the state keeps the party in battle order already, so the mapping is the identity.
    // Not modelled: tag battles.
    const illusionMonId = G.battlerPartyIndexes[bank];

    for (let i = lastId - 1; i >= firstId; --i) {
      const monId = i;
      if (monId === illusionMonId) return G.battlerPartyIndexes[bank];
      if (party[monId].species === "SPECIES_NONE"
      || party[monId].hp === 0
      || party[monId].isEgg
      || monId < firstId
      || monId >= lastId)
        continue;
      G.newBS.disguisedAs[bank] = monId + 1;
      return monId;
    }
  }
  return G.battlerPartyIndexes[bank];
}

export function GetIllusionPartyData(bank: number): Pokemon {
  const { party } = LoadPartyRange(bank);
  return party[GetIllusionPartyNumber(bank)];
}

/** Which party slot and side a party mon is (by reference); { monId: 0xFF, side: 0xFF } if it's in neither party. */
export function GetMonIdAndSideByMon(mon: Pokemon): { monId: number; side: number } {
  let i = G.playerParty.indexOf(mon);
  if (i >= 0) return { monId: i, side: B_SIDE_PLAYER };
  i = G.enemyParty.indexOf(mon);
  if (i >= 0) return { monId: i, side: B_SIDE_OPPONENT };
  return { monId: 0xff, side: 0xff };
}

export function GetWishHPRecovery(bank: number, ignoreWishTimer: boolean): number {
  let recovery = 0;
  if (G.wishFutureKnock.wishCounter[bank] > 0 || ignoreWishTimer) {
    const { party } = LoadPartyRange(bank);
    recovery = Math.max(1, udivsi(party[G.wishFutureKnock.wishMonId[bank]].maxHP, 2));
  }
  return recovery & 0xffff;
}

export function BankMovedBefore(bank1: number, bank2: number): boolean {
  for (let i = 0; i < G.battlersCount; ++i) {
    if (G.banksByTurnOrder[i] === bank1) return true;
    else if (G.banksByTurnOrder[i] === bank2) return false;
  }
  return false;
}

export function BankMovedBeforeIgnoreSwitch(bank1: number, bank2: number): boolean {
  for (let i = 0; i < G.battlersCount; ++i) {
    if (G.chosenActionByBank[G.banksByTurnOrder[i]] === C.ACTION_SWITCH) continue;
    if (G.banksByTurnOrder[i] === bank1) return true;
    else if (G.banksByTurnOrder[i] === bank2) return false;
  }
  return false;
}

// ---------- Items ----------

/** Vanilla IsMail: the mail items. */
function IsMail(item: string): boolean {
  return item.endsWith("_MAIL");
}

const NATIONAL_DEX_GIRATINA = 487, NATIONAL_DEX_ARCEUS = 493, NATIONAL_DEX_GENESECT = 649, NATIONAL_DEX_SILVALLY = 773,
  NATIONAL_DEX_ZACIAN = 888, NATIONAL_DEX_ZAMAZENTA = 889;

export function CanTransferItem(species: string, item: string): boolean {
  const dexNum = speciesData_(species)?.dexNum ?? 0;
  const effect = ItemId_GetHoldEffect(item);

  if (item === "ITEM_NONE" || IsMail(item)) return false;

  switch (effect) {
    case "HOLD_EFFECT_Z_CRYSTAL":
      return false;
    case "HOLD_EFFECT_GRISEOUS_ORB":
      if (dexNum === NATIONAL_DEX_GIRATINA) return false;
      break;
    // PLA_HELD_ORIGIN_ORBS is off: Adamant / Lustrous Orb can be moved.
    case "HOLD_EFFECT_PLATE":
      if (dexNum === NATIONAL_DEX_ARCEUS) return false;
      break;
    case "HOLD_EFFECT_MEMORY":
      if (dexNum === NATIONAL_DEX_SILVALLY) return false;
      break;
    case "HOLD_EFFECT_DRIVE":
      if (dexNum === NATIONAL_DEX_GENESECT) return false;
      break;
    case "HOLD_EFFECT_RUSTED_SWORD":
      if (dexNum === NATIONAL_DEX_ZACIAN) return false;
      break;
    case "HOLD_EFFECT_RUSTED_SHIELD":
      if (dexNum === NATIONAL_DEX_ZAMAZENTA) return false;
      break;
    case "HOLD_EFFECT_MEGA_STONE":
      // TODO(port): the game walks gEvolutionTable for a Mega entry with this stone (or a Mega's own entry); the data
      // has the species' stone → Mega map, and IsMegaSpecies / IsPrimalSpecies for "is a Mega already".
      if (megasOf(species)[item] !== undefined || IsMegaSpecies(species) || IsPrimalSpecies(species)) return false;
      break;
    case "HOLD_EFFECT_PRIMAL_ORB":
      return !IsPrimalSpecies(species) && GetPrimalSpecies(species, item) === "SPECIES_NONE";
  }
  return true;
}

/** `bankOnSide` is any battler on the holder's side. */
export function CanFling(item: string, species: string, ability: string, bankOnSide: number, embargoTimer: number): boolean {
  const itemEffect = ItemId_GetHoldEffect(item);
  if (item === "ITEM_NONE"
  || ability === "ABILITY_KLUTZ"
  || IsMagicRoomActive()
  || embargoTimer !== 0
  || !CanTransferItem(species, item)
  || itemEffect === "HOLD_EFFECT_PRIMAL_ORB"
  || itemEffect === "HOLD_EFFECT_GEM"
  || itemEffect === "HOLD_EFFECT_ABILITY_CAPSULE"
  || itemEffect === "HOLD_EFFECT_RUSTED_SWORD"
  || itemEffect === "HOLD_EFFECT_RUSTED_SHIELD"
  || (IsBerry(item) && UnnerveOnOpposingField(bankOnSide))
  || GetPocketByItemId(item) === C.POCKET_POKE_BALLS)
    return false;
  return true;
}

export function SymbiosisCanActivate(giverBank: number, receiverBank: number): boolean {
  const item = ITEM(giverBank);
  if (!(G.battleTypeFlags & C.BATTLE_TYPE_DOUBLE)
  || ABILITY(giverBank) !== "ABILITY_SYMBIOSIS"
  || ITEM(receiverBank) !== "ITEM_NONE"
  || ITEM(giverBank) === "ITEM_NONE"
  || !CanTransferItem(G.battleMons[giverBank].species, item)
  || !CanTransferItem(G.battleMons[receiverBank].species, item)
  || (G.newBS.corrodedItems[SIDE(receiverBank)] & gBitTable(G.battlerPartyIndexes[receiverBank])))
    return false;
  return true;
}

export function CanKnockOffItem(bank: number): boolean {
  const item = ITEM(bank);
  if (item === "ITEM_NONE") return false;
  if (!(G.battleTypeFlags & C.BATTLE_TYPE_TRAINER) && SIDE(bank) === B_SIDE_PLAYER) return false;
  if (!CanTransferItem(SPECIES(bank), item)) return false;
  return true;
}

export function CanKnockOffMonItem(mon: Pokemon, side: number): boolean {
  const item = mon.item;
  if (item === "ITEM_NONE") return false;
  if (!(G.battleTypeFlags & C.BATTLE_TYPE_TRAINER) && side === B_SIDE_PLAYER) return false;
  if (!CanTransferItem(mon.species, item)) return false;
  return true;
}

// TODO(port): the game tells Focus Sash from Focus Band by the item's mystery2 byte (ROM item table); the data keeps
// both as HOLD_EFFECT_FOCUS_BAND, so Focus Sash is recognised by its id.
export function IsBankHoldingFocusSash(bank: number): boolean {
  return ITEM_EFFECT(bank) === "HOLD_EFFECT_FOCUS_BAND" && ITEM(bank) === "ITEM_FOCUS_SASH";
}

export function IsMonHoldingFocusSash(mon: Pokemon): boolean {
  return GetMonItemEffect(mon) === "HOLD_EFFECT_FOCUS_BAND" && mon.item === "ITEM_FOCUS_SASH";
}

export function IsAffectedByFocusSash(bank: number): boolean {
  return BATTLER_MAX_HP(bank) && IsBankHoldingFocusSash(bank);
}

export function IsMonAffectedByFocusSash(mon: Pokemon): boolean {
  return mon.hp === mon.maxHP && IsMonHoldingFocusSash(mon);
}

export function CanBeTrapped(bank: number): boolean {
  return !IsOfType(bank, "Ghost") && ITEM_EFFECT(bank) !== "HOLD_EFFECT_SHED_SHELL";
}

export function IsAffectedByPowder(bank: number): boolean {
  const m = G.battleMons[bank];
  return IsAffectedByPowderByDetails(m.type1, m.type2, m.type3, ABILITY(bank), ITEM_EFFECT(bank));
}

export function IsAffectedByPowderByDetails(type1: string, type2: string, type3: string, ability: string, itemEffect: string): boolean {
  return ability !== "ABILITY_OVERCOAT"
    && itemEffect !== "HOLD_EFFECT_SAFETY_GOGGLES"
    && type1 !== "Grass"
    && type2 !== "Grass"
    && type3 !== "Grass";
}

// ---------- Substitute, screens ----------

export function MoveIgnoresSubstitutes(move: string, atkAbility: string): boolean {
  return CheckSoundMove(move)
    || (BypassesScreens(atkAbility) && move !== "MOVE_TRANSFORM" && gBattleMoves(move).effect !== "EFFECT_SKY_DROP")
    || gSpecialMoveFlags(move).gSubstituteBypassMoves;
}

export function MoveBlockedBySubstitute(move: string, bankAtk: number, bankDef: number): boolean {
  return IS_BEHIND_SUBSTITUTE(bankDef) && !MoveIgnoresSubstitutes(move, ABILITY(bankAtk));
}

export function MonMoveBlockedBySubstitute(move: string, monAtk: Pokemon, bankDef: number): boolean {
  return IS_BEHIND_SUBSTITUTE(bankDef) && !MoveIgnoresSubstitutes(move, GetMonAbility(monAtk));
}

export function BypassesScreens(ability: string): boolean {
  return ability === "ABILITY_INFILTRATOR";
}

export function BypassesFog(ability: string, itemEffect: string): boolean {
  if (RADICAL_RED()) return false; // the rule is UNBOUND-only
  return BypassesScreens(ability) || ability === "ABILITY_KEENEYE" || ItemEffectIgnoresSunAndRain(itemEffect);
}

export function IsAuraBoss(bank: number): boolean {
  return !(G.battleTypeFlags & C.BATTLE_TYPE_TRAINER) && VarGet(C.VAR_TOTEM + bank) !== 0;
}

export function IsMockBattle(): boolean {
  return (G.battleTypeFlags & C.BATTLE_TYPE_MOCK_BATTLE) !== 0;
}

export function IsPlayerInControl(bank: number): boolean {
  if (SIDE(bank) === B_SIDE_OPPONENT || IsMockBattle()) return false;
  // Not modelled: tag battles (the partner trainer controls the right slot).
  return true;
}

/** Vanilla IsTwoTurnsMove (in the ROM). */
function IsTwoTurnsMove(move: string): boolean {
  const effect = gBattleMoves(move).effect;
  return effect === "EFFECT_SKULL_BASH"
    || effect === "EFFECT_RAZOR_WIND"
    || effect === "EFFECT_SKY_ATTACK"
    || effect === "EFFECT_SOLARBEAM"
    || effect === "EFFECT_SEMI_INVULNERABLE"
    || effect === "EFFECT_BIDE";
}

export function IsMoveAffectedByParentalBond(move: string, bankAtk: number): boolean {
  const effect = gBattleMoves(move).effect;
  if (SPLIT(move) !== C.SPLIT_STATUS
  && !IsAnyMaxMove(move)
  && !gSpecialMoveFlags(move).gParentalBondBannedMoves
  && !IsTwoTurnsMove(move)
  && effect !== "EFFECT_0HKO"
  && effect !== "EFFECT_MULTI_HIT"
  && effect !== "EFFECT_TRIPLE_KICK"
  && effect !== "EFFECT_DOUBLE_HIT") {
    if (IS_DOUBLE_BATTLE()) {
      switch (GetBaseMoveTarget(move, bankAtk)) {
        case C.MOVE_TARGET_BOTH:
          if (CountAliveMonsInBattle(C.BATTLE_ALIVE_DEF_SIDE, 0, FOE(bankAtk)) >= 2) return false;
          break;
        case C.MOVE_TARGET_FOES_AND_ALLY:
          if (CountAliveMonsInBattle(C.BATTLE_ALIVE_EXCEPT_ACTIVE, bankAtk, 0) >= 2) return false;
          break;
      }
    }
    return true;
  }
  return false;
}

// ---------- Move split, moveset ----------

export function CalcMoveSplit(move: string, bankAtk: number, bankDef: number): number {
  if (gSpecialMoveFlags(move).gMovesThatChangePhysicality && SPLIT(move) !== C.SPLIT_STATUS) {
    let attack = G.battleMons[bankAtk].attack;
    let spAttack = G.battleMons[bankAtk].spAttack;
    attack = APPLY_QUICK_STAT_MOD(attack, STAT_STAGE(bankAtk, STAT_ATK));
    spAttack = APPLY_QUICK_STAT_MOD(spAttack, STAT_STAGE(bankAtk, STAT_SPATK));
    return spAttack >= attack ? C.SPLIT_SPECIAL : C.SPLIT_PHYSICAL;
  } else if (move === "MOVE_SHELLSIDEARM" && bankAtk !== bankDef) {
    return G.newBS.shellSideArmSplit[bankAtk][bankDef];
  }
  // OLD_MOVE_SPLIT is off.
  return SPLIT(move);
}

export function CalcMoveSplitFromParty(move: string, mon: Pokemon): number {
  if (gSpecialMoveFlags(move).gMovesThatChangePhysicality)
    return mon.spAttack >= mon.attack ? C.SPLIT_SPECIAL : C.SPLIT_PHYSICAL;
  return SPLIT(move);
}

export function FindMovePositionInMoveset(move: string, bank: number): number {
  let i: number;
  for (i = 0; i < MAX_MON_MOVES; ++i) if (G.battleMons[bank].moves[i] === move) break;
  return i;
}

export function MoveInMoveset(move: string, bank: number): boolean {
  return FindMovePositionInMoveset(move, bank) < MAX_MON_MOVES;
}

/** 1 if this is the charging turn of a two-turn move, else 2. */
export function AttacksThisTurn(bank: number, move: string): number {
  const moveEffect = gBattleMoves(move).effect;
  if (ITEM_EFFECT(bank) === "HOLD_EFFECT_POWER_HERB") return 2;
  if (moveEffect === "EFFECT_SOLARBEAM" && (G.battleWeather & C.WEATHER_SUN_ANY) && WEATHER_HAS_EFFECT()) return 2;
  if (moveEffect === "EFFECT_SKULL_BASH"
  || moveEffect === "EFFECT_RAZOR_WIND"
  || moveEffect === "EFFECT_SKY_ATTACK"
  || moveEffect === "EFFECT_SOLARBEAM"
  || moveEffect === "EFFECT_SEMI_INVULNERABLE"
  || moveEffect === "EFFECT_SKY_DROP"
  || moveEffect === "EFFECT_BIDE"
  || move === "MOVE_GEOMANCY") {
    if (G.battleMons[bank].status2 & C.STATUS2_MULTIPLETURNS) return 2;
    return 1;
  }
  return 2;
}

export function IsZMove(move: string): boolean {
  const id = moveId(move);
  return id >= C.FIRST_Z_MOVE && id <= C.LAST_Z_MOVE;
}

export function WillPoltergeistFail(item: string, ability: string): boolean {
  return item === "ITEM_NONE" || ability === "ABILITY_KLUTZ" || IsMagicRoomActive();
}

export function WillSyncronoiseFail(bankAtk: number, bankDef: number): boolean {
  const a = G.battleMons[bankAtk], d = G.battleMons[bankDef];
  return WillSyncronoiseFailByAttackerTypesAnd3DefTypesAndItemEffect(a.type1, a.type2, a.type3, d.type1, d.type2, d.type3, ITEM_EFFECT(bankDef));
}

export function WillSyncronoiseFailByAttackerTypesAndBank(atkType1: string, atkType2: string, atkType3: string, bankDef: number): boolean {
  const d = G.battleMons[bankDef];
  return WillSyncronoiseFailByAttackerTypesAnd3DefTypesAndItemEffect(atkType1, atkType2, atkType3, d.type1, d.type2, d.type3, ITEM_EFFECT(bankDef));
}

export function WillSyncronoiseFailByAttackerAnd3DefTypesAndItemEffect(bankAtk: number, defType1: string, defType2: string, defType3: string, defItemEffect: string): boolean {
  const a = G.battleMons[bankAtk];
  return WillSyncronoiseFailByAttackerTypesAnd3DefTypesAndItemEffect(a.type1, a.type2, a.type3, defType1, defType2, defType3, defItemEffect);
}

export function WillSyncronoiseFailByAttackerTypesAnd2DefTypesAndItemEffect(atkType1: string, atkType2: string, atkType3: string, defType1: string, defType2: string, defItemEffect: string): boolean {
  return WillSyncronoiseFailByAttackerTypesAnd3DefTypesAndItemEffect(atkType1, atkType2, atkType3, defType1, defType2, "Blank", defItemEffect);
}

export function WillSyncronoiseFailByAttackerTypesAnd3DefTypesAndItemEffect(atkType1: string, atkType2: string, atkType3: string, defType1: string, defType2: string, defType3: string, defItemEffect: string): boolean {
  if (defItemEffect === "HOLD_EFFECT_RING_TARGET") return false;
  for (const t of [atkType1, atkType2, atkType3]) {
    if (!IS_BLANK_TYPE(t) && (t === defType1 || t === defType2 || t === defType3)) return false;
  }
  return true;
}

// ---------- Terrain, weather ----------

export function IsAffectedByElectricTerrain(bank: number): boolean {
  return Boolean(CheckGrounding(bank)) || IsFloatingWithMagnetism(bank);
}

export function IsMonAffectedByElectricTerrain(mon: Pokemon): boolean {
  return Boolean(CheckMonGrounding(mon)) || IsMonFloatingWithMagnetism(mon);
}

export function WeatherHasEffect(): boolean {
  for (let i = 0; i < G.battlersCount; ++i) {
    // ABILITY_AIRLOCK isn't a separate ability in this build (it is Cloud Nine).
    if (ABILITY(i) === "ABILITY_CLOUDNINE" && BATTLER_ALIVE(i)) return false;
  }
  return true;
}

export function RainCanBeEvaporated(): boolean {
  return (G.battleWeather & C.WEATHER_RAIN_ANY) !== 0 && !(G.battleWeather & (C.WEATHER_PRIMAL_ANY | C.WEATHER_CIRCUS));
}

export function ItemEffectIgnoresSunAndRain(itemEffect: string): boolean {
  return itemEffect === "HOLD_EFFECT_UTILITY_UMBRELLA";
}

export function IgnoresSunAndRain(bank: number): boolean {
  return ItemEffectIgnoresSunAndRain(ITEM_EFFECT(bank));
}

export function AffectedBySun(bank: number): boolean {
  return !IgnoresSunAndRain(bank);
}

export function AffectedByRain(bank: number): boolean {
  return !IgnoresSunAndRain(bank);
}

export function IsChoiceItemEffectOrAbility(itemEffect: string, ability: string): boolean {
  return itemEffect === "HOLD_EFFECT_CHOICE_BAND" || IsChoiceAbility(ability);
}

// ---------- Imposter ----------

export function GetImposterBank(bank: number): number {
  if (IS_SINGLE_BATTLE()) return FOE(bank);
  else if (IsRaidBattle()) {
    if (SIDE(bank) === B_SIDE_PLAYER) return BANK_RAID_BOSS();
    return GetBattlerAtPosition(C.B_POSITION_PLAYER_LEFT);
  }
  // The battler directly in front: BATTLE_OPPOSITE flips the side, PARTNER flips the flank.
  return GetBattlerAtPosition(PARTNER(GetBattlerPosition(bank) ^ BIT_SIDE));
}

export function ImposterWorks(bankAtk: number, checkingMonAtk: boolean): boolean {
  const targetBank = GetImposterBank(bankAtk);
  const targetSpeciesId = speciesId(SPECIES(targetBank));
  return BATTLER_ALIVE(targetBank)
    && !(G.battleMons[targetBank].status2 & (C.STATUS2_TRANSFORMED | C.STATUS2_SUBSTITUTE))
    && !(G.statuses3[targetBank] & (C.STATUS3_SEMI_INVULNERABLE | C.STATUS3_ILLUSION))
    && (checkingMonAtk || !IS_TRANSFORMED(bankAtk))
    // UNBOUND only: the Shadow Warrior, and the species between Celebi and Treecko (Unbound's Fakemon bosses).
    && (RADICAL_RED() || SPECIES(targetBank) !== "SPECIES_SHADOW_WARRIOR")
    && (RADICAL_RED() || targetSpeciesId < speciesId("SPECIES_CELEBI") || targetSpeciesId > speciesId("SPECIES_TREECKO"))
    && !HasRaidShields(targetBank)
    && !ABILITY_ON_FIELD("ABILITY_NEUTRALIZINGGAS");
}

// ---------- Status immunities ----------

export function IsSleepClauseInEffect(bankToPutToSleep: number): boolean {
  if (G.battleTypeFlags & C.BATTLE_TYPE_FRONTIER) {
    // Not modelled: Battle Frontier tiers (VAR_BATTLE_FACILITY_TIER).
  } else if (VarGet(C.VAR_GAME_DIFFICULTY) >= C.OPTIONS_EXPERT_DIFFICULTY) {
    // Insane: only the player's Pokémon are covered by the clause.
    if (SIDE(bankToPutToSleep) === B_SIDE_OPPONENT) return true;
  }
  return false;
}

export function DoesSleepClausePrevent(bankToPutToSleep: number): boolean {
  if (IsSleepClauseInEffect(bankToPutToSleep)) {
    const { party } = LoadPartyRange(bankToPutToSleep);
    for (let i = 0; i < PARTY_SIZE; ++i) {
      const species = party[i].isEgg ? "SPECIES_EGG" : party[i].species;
      if (species !== "SPECIES_NONE" && species !== "SPECIES_EGG" && party[i].hp > 0 && party[i].condition & C.STATUS1_SLEEP)
        return true;
    }
  }
  return false;
}

function CanBeGeneralStatused(bankDef: number, defAbility: string, atkAbility: string, checkFlowerVeil: boolean): boolean {
  if (!IsTargetAbilityIgnoredNoMove(defAbility, atkAbility)) {
    switch (defAbility) {
      case "ABILITY_COMATOSE":
        return false;
      case "ABILITY_PURIFYINGSALT": // Radical Red (per rr-calc): no status conditions
        if (RADICAL_RED()) return false;
        break;
      case "ABILITY_LEAFGUARD":
        if (G.battleWeather & C.WEATHER_SUN_ANY && WEATHER_HAS_EFFECT() && AffectedBySun(bankDef)) return false;
        break;
      case "ABILITY_FLOWERVEIL":
        if (checkFlowerVeil && IsOfType(bankDef, "Grass")) return false;
        break;
      case "ABILITY_SHIELDSDOWN":
        if (GetBankPartyData(bankDef).species === "SPECIES_MINIOR_SHIELD") return false;
        break;
    }
  }

  if (checkFlowerVeil
  && IS_DOUBLE_BATTLE()
  && ABILITY(PARTNER(bankDef)) === "ABILITY_FLOWERVEIL"
  && IsOfType(bankDef, "Grass")
  && !IsTargetAbilityIgnoredNoMove("ABILITY_FLOWERVEIL", atkAbility)
  && !(gHitMarker & C.HITMARKER_IGNORE_SAFEGUARD))
    return false;

  if (G.terrainType === C.MISTY_TERRAIN && CheckGrounding(bankDef)) return false;
  if (G.battleMons[bankDef].status1 !== C.STATUS1_NONE) return false;
  if (checkFlowerVeil && BankSideHasSafeguard(bankDef) && !BypassesScreens(atkAbility) && !(gHitMarker & C.HITMARKER_IGNORE_SAFEGUARD))
    return false;
  return true;
}

export function CanBePutToSleep(bankDef: number, bankAtk: number, checkFlowerVeil: boolean): boolean {
  const atkAbility = ABILITY(bankAtk);
  const defAbility = ABILITY(bankDef);

  if (!CanBeGeneralStatused(bankDef, defAbility, atkAbility, checkFlowerVeil)) return false;
  if (!IsTargetAbilityIgnoredNoMove(defAbility, atkAbility)) {
    // ABILITY_VITALSPIRIT isn't a separate ability in this build (it is Insomnia).
    if (defAbility === "ABILITY_INSOMNIA" || defAbility === "ABILITY_SWEETVEIL") return false;
  }
  if (G.terrainType === C.ELECTRIC_TERRAIN && IsAffectedByElectricTerrain(bankDef)) return false;
  if (IS_DOUBLE_BATTLE() && ABILITY(PARTNER(bankDef)) === "ABILITY_SWEETVEIL" && !IsTargetAbilityIgnoredNoMove("ABILITY_SWEETVEIL", atkAbility))
    return false;
  if (DoesSleepClausePrevent(bankDef)) return false;
  if (IsUproarBeingMade()) return false;
  return true;
}

export function CanBeYawned(bankDef: number, bankAtk: number): boolean {
  if (G.terrainType === C.ELECTRIC_TERRAIN && IsAffectedByElectricTerrain(bankDef)) return false;
  if (G.battleMons[bankDef].status1 !== C.STATUS1_NONE) return false;
  if (!(G.statuses3[bankDef] & C.STATUS3_YAWN)) return false;

  const atkAbility = ABILITY(bankAtk);
  if (BankSideHasSafeguard(bankDef) && !BypassesScreens(atkAbility) && !(gHitMarker & C.HITMARKER_IGNORE_SAFEGUARD)) return false;

  const defAbility = ABILITY(bankDef);
  if (!IsTargetAbilityIgnoredNoMove(defAbility, atkAbility)) {
    switch (defAbility) {
      case "ABILITY_INSOMNIA":
      case "ABILITY_SWEETVEIL":
      case "ABILITY_COMATOSE":
        return false;
      case "ABILITY_PURIFYINGSALT": // Radical Red (per rr-calc): no status conditions
        if (RADICAL_RED()) return false;
        break;
      case "ABILITY_LEAFGUARD":
        if (G.battleWeather & C.WEATHER_SUN_ANY && WEATHER_HAS_EFFECT() && AffectedBySun(bankDef)) return false;
        break;
      case "ABILITY_FLOWERVEIL":
        if (IsOfType(bankDef, "Grass")) return false;
        break;
      case "ABILITY_SHIELDSDOWN":
        if (GetBankPartyData(bankDef).species === "SPECIES_MINIOR_SHIELD") return false;
        break;
    }
  }

  if (IS_DOUBLE_BATTLE()) {
    const defPartnerAbility = ABILITY(PARTNER(bankDef));
    if (!IsTargetAbilityIgnoredNoMove(defPartnerAbility, atkAbility)) {
      // Quirk: the partner's Sweet Veil / Flower Veil returns TRUE (can be yawned) instead of FALSE.
      switch (defPartnerAbility) {
        case "ABILITY_SWEETVEIL":
          return true;
        case "ABILITY_FLOWERVEIL":
          if (IsOfType(bankDef, "Grass") && !(gHitMarker & C.HITMARKER_IGNORE_SAFEGUARD)) return true;
          break;
      }
    }
  }
  return true;
}

export function CanRest(bank: number): boolean {
  if (BATTLER_MAX_HP(bank)) return false;
  if (G.terrainType === C.ELECTRIC_TERRAIN && IsAffectedByElectricTerrain(bank)) return false;
  if (G.terrainType === C.MISTY_TERRAIN && CheckGrounding(bank)) return false;
  if (G.battleMons[bank].status1 & C.STATUS1_SLEEP) return false;
  if (DoesSleepClausePrevent(bank)) return false;
  if (IsUproarBeingMade()) return false;

  if (IS_DOUBLE_BATTLE()) {
    // Quirk: an ally's Sweet Veil / Flower Veil makes Rest count as usable.
    switch (ABILITY(PARTNER(bank))) {
      case "ABILITY_SWEETVEIL":
        return true;
      case "ABILITY_FLOWERVEIL":
        if (IsOfType(bank, "Grass")) return true;
        break;
    }
  }

  switch (ABILITY(bank)) {
    case "ABILITY_INSOMNIA":
    case "ABILITY_SWEETVEIL":
    case "ABILITY_COMATOSE":
      return false;
    case "ABILITY_LEAFGUARD":
      if (G.battleWeather & C.WEATHER_SUN_ANY && WEATHER_HAS_EFFECT() && AffectedBySun(bank)) return false;
      break;
    case "ABILITY_FLOWERVEIL":
      if (IsOfType(bank, "Grass")) return false;
      break;
    case "ABILITY_SHIELDSDOWN":
      if (GetBankPartyData(bank).species === "SPECIES_MINIOR_SHIELD") return false;
      break;
  }
  return true;
}

/** bankAtk 0xFF = no attacker (Toxic Spikes). */
export function CanBePoisoned(bankDef: number, bankAtk: number, checkFlowerVeil: boolean): boolean {
  // Quirk: the "no attacker" test is bankAtk > gBattlersCount, so bankAtk == gBattlersCount would read past the
  // battlers in the game; here it reads as no ability.
  const atkAbility = bankAtk > G.battlersCount || bankAtk >= G.battleMons.length ? "ABILITY_NONE" : ABILITY(bankAtk);
  const defAbility = ABILITY(bankDef);

  if (!CanBeGeneralStatused(bankDef, defAbility, atkAbility, checkFlowerVeil)) return false;
  if (!IsTargetAbilityIgnoredNoMove(defAbility, atkAbility)) {
    if (defAbility === "ABILITY_IMMUNITY" || defAbility === "ABILITY_PASTELVEIL") return false;
  }
  if (IS_DOUBLE_BATTLE() && ABILITY(PARTNER(bankDef)) === "ABILITY_PASTELVEIL" && !IsTargetAbilityIgnoredNoMove("ABILITY_PASTELVEIL", atkAbility))
    return false;
  if (atkAbility !== "ABILITY_CORROSION") {
    if (IsOfType(bankDef, "Poison") || IsOfType(bankDef, "Steel")) return false;
  }
  return true;
}

export function CanBeParalyzed(bankDef: number, bankAtk: number, checkFlowerVeil: boolean): boolean {
  const atkAbility = ABILITY(bankAtk);
  const defAbility = ABILITY(bankDef);
  if (!CanBeGeneralStatused(bankDef, defAbility, atkAbility, checkFlowerVeil)) return false;
  if (IsOfType(bankDef, "Electric")) return false;
  if (!IsTargetAbilityIgnoredNoMove(defAbility, atkAbility) && defAbility === "ABILITY_LIMBER") return false;
  return true;
}

export function CanBeBurned(bankDef: number, bankAtk: number, checkFlowerVeil: boolean): boolean {
  const atkAbility = ABILITY(bankAtk);
  const defAbility = ABILITY(bankDef);
  if (!CanBeGeneralStatused(bankDef, defAbility, atkAbility, checkFlowerVeil)) return false;
  if (IsOfType(bankDef, "Fire")) return false;
  if (!RADICAL_RED() && SPECIES(bankDef) === "SPECIES_SHADOW_WARRIOR") return false; // UNBOUND only
  if (!IsTargetAbilityIgnoredNoMove(defAbility, atkAbility)) {
    if (defAbility === "ABILITY_WATERVEIL" || defAbility === "ABILITY_WATERBUBBLE") return false;
    // Radical Red's Thermal Exchange can't be burned (per rr-calc).
    if (RADICAL_RED() && defAbility === "ABILITY_THERMALEXCHANGE") return false;
  }
  return true;
}

export function CanBeFrozen(bankDef: number, bankAtk: number, checkFlowerVeil: boolean): boolean {
  const atkAbility = ABILITY(bankAtk);
  const defAbility = ABILITY(bankDef);
  if (!CanBeGeneralStatused(bankDef, defAbility, atkAbility, checkFlowerVeil)) return false;
  if (IsOfType(bankDef, "Ice")) return false;
  if (!RADICAL_RED() && SPECIES(bankDef) === "SPECIES_SHADOW_WARRIOR") return false; // UNBOUND only
  if (!IsTargetAbilityIgnoredNoMove(defAbility, atkAbility) && defAbility === "ABILITY_MAGMAARMOR") return false;
  if (G.battleWeather & C.WEATHER_SUN_ANY && WEATHER_HAS_EFFECT() && AffectedBySun(bankDef)) return false;
  return true;
}

export function CanBeConfused(bankDef: number, bankAtk: number, checkSafeguard: boolean | number): boolean {
  if (IsConfused(bankDef)) return false;
  if (G.terrainType === C.MISTY_TERRAIN && CheckGrounding(bankDef)) return false;
  const atkAbility = ABILITY(bankAtk);
  const defAbility = ABILITY(bankDef);
  if (!IsTargetAbilityIgnoredNoMove(defAbility, atkAbility) && defAbility === "ABILITY_OWNTEMPO") return false;
  if (checkSafeguard && BankSideHasSafeguard(bankDef) && !BypassesScreens(atkAbility) && !(gHitMarker & C.HITMARKER_IGNORE_SAFEGUARD))
    return false;
  return true;
}

export function CanBeTormented(bank: number): boolean {
  return !(G.battleMons[bank].status2 & C.STATUS2_TORMENT) && !IsDynamaxed(bank);
}

export function CanBeInfatuated(bankDef: number, bankAtk: number): boolean {
  const monAttacker = GetBankPartyData(bankAtk);
  const monTarget = GetBankPartyData(bankDef);
  const genderAtk = GetGenderFromSpeciesAndPersonality(monAttacker.species, monAttacker.personality);
  const genderDef = GetGenderFromSpeciesAndPersonality(monTarget.species, monTarget.personality);

  return BATTLER_ALIVE(bankDef)
    && !(G.battleMons[bankDef].status2 & C.STATUS2_INFATUATION)
    && (ABILITY(bankDef) !== "ABILITY_OBLIVIOUS" || IsTargetAbilityIgnoredNoMove("ABILITY_OBLIVIOUS", ABILITY(bankAtk)))
    && genderAtk !== genderDef
    && genderAtk !== C.MON_GENDERLESS
    && genderDef !== C.MON_GENDERLESS
    && !abilityOnBankSide(bankDef, "ABILITY_AROMAVEIL");
}

/** AbilityBattleEffects(ABILITYEFFECT_CHECK_BANK_SIDE, bank, ability): any battler on the bank's side (alive or not). */
function abilityOnBankSide(bank: number, ability: string): boolean {
  const side = SIDE(bank);
  for (let i = 0; i < G.battlersCount; i++) if (SIDE(i) === side && ABILITY(i) === ability) return true;
  return false;
}

export function CanFlinch(bank: number, ability: string): boolean {
  return ability !== "ABILITY_INNERFOCUS" && !IsDynamaxed(bank);
}

export function CanBeChoiceLocked(bank: number): boolean {
  return IsChoiceItemEffectOrAbility(ITEM_EFFECT(bank), ABILITY(bank));
}

// ---------- Field and side states ----------
// FLAG_TRICK_ROOM_BATTLE, FLAG_DELTA_STREAM_BATTLE, FLAG_MAGNET_RISE_BATTLE, FLAG_BAD_THOUGHTS_BATTLE,
// FLAG_SHADOW_SHIELD_BATTLE, FLAG_PIXIE_BATTLE, FLAG_TAILWIND_BATTLE and FLAG_RAINBOW_BATTLE aren't defined in this
// build, so only the Battle Circus half of those checks is left. FLAG_INVERSE is defined.

export function IsTrickRoomActive(): boolean {
  return G.newBS.TrickRoomTimer > 0 || (IS_BATTLE_CIRCUS() && (G.battleCircusFlags & C.BATTLE_CIRCUS_TRICK_ROOM) !== 0);
}

export function IsTrickRoomOnLastTurn(): boolean {
  if (IS_BATTLE_CIRCUS() && G.battleCircusFlags & C.BATTLE_CIRCUS_TRICK_ROOM) return false;
  return G.newBS.TrickRoomTimer === 1;
}

export function IsMagicRoomActive(): boolean {
  return G.newBS.MagicRoomTimer > 0 || (IS_BATTLE_CIRCUS() && (G.battleCircusFlags & C.BATTLE_CIRCUS_MAGIC_ROOM) !== 0);
}

export function IsWonderRoomActive(): boolean {
  return G.newBS.WonderRoomTimer > 0 || (IS_BATTLE_CIRCUS() && (G.battleCircusFlags & C.BATTLE_CIRCUS_WONDER_ROOM) !== 0);
}

export function IsGravityActive(): boolean {
  return G.newBS.GravityTimer > 0 || (IS_BATTLE_CIRCUS() && (G.battleCircusFlags & C.BATTLE_CIRCUS_GRAVITY) !== 0);
}

export function IsIonDelugeActive(): boolean {
  return G.newBS.IonDelugeTimer > 0;
}

export function IsFairyLockActive(): boolean {
  return G.newBS.FairyLockTimer > 0 || (IS_BATTLE_CIRCUS() && (G.battleCircusFlags & C.BATTLE_CIRCUS_FAIRY_LOCK) !== 0);
}

export function IsMudSportActive(): boolean {
  return G.newBS.MudSportTimer > 0;
}

export function IsWaterSportActive(): boolean {
  return G.newBS.WaterSportTimer > 0;
}

export function IsDeltaStreamBattle(): boolean {
  return IS_BATTLE_CIRCUS() && (G.battleCircusFlags & C.BATTLE_CIRCUS_DELTA_STREAM) !== 0;
}

export function IsMagnetRiseBattle(): boolean {
  return IS_BATTLE_CIRCUS() && (G.battleCircusFlags & C.BATTLE_CIRCUS_MAGNET_RISE) !== 0;
}

export function IsBadThoughtsBattle(): boolean {
  return IS_BATTLE_CIRCUS() && (G.battleCircusFlags & C.BATTLE_CIRCUS_BAD_THOUGHTS) !== 0;
}

export function IsShadowShieldBattle(): boolean {
  return false;
}

export function IsPixieBattle(): boolean {
  return IS_BATTLE_CIRCUS() && (G.battleCircusFlags & C.BATTLE_CIRCUS_PIXIES) !== 0;
}

export function IsInverseBattle(): boolean {
  return FlagGet(C.FLAG_INVERSE) || (IS_BATTLE_CIRCUS() && (G.battleCircusFlags & C.BATTLE_CIRCUS_INVERSE) !== 0);
}

export function BankSideHasSafeguard(bank: number): boolean {
  return (G.sideStatuses[SIDE(bank)] & C.SIDE_STATUS_SAFEGUARD) !== 0
    || (IS_BATTLE_CIRCUS() && (G.battleCircusFlags & C.BATTLE_CIRCUS_SAFEGUARD) !== 0);
}

export function BankSideHasMist(bank: number): boolean {
  const side = SIDE(bank);
  return (G.sideStatuses[side] & C.SIDE_STATUS_MIST) !== 0
    || G.sideTimers[side].mistTimer > 0
    || (IS_BATTLE_CIRCUS() && (G.battleCircusFlags & C.BATTLE_CIRCUS_MIST) !== 0);
}

export function BankHasTailwind(bank: number): boolean {
  return BankSideHasTailwind(bank);
}

export function BankSideHasTailwind(bank: number): boolean {
  return G.newBS.TailwindTimers[SIDE(bank)] !== 0;
}

export function MonHasTailwind(_mon: Pokemon, side: number): boolean {
  return G.newBS.TailwindTimers[side] !== 0;
}

export function BankSideHasSeaOfFire(bank: number): boolean {
  return G.newBS.SeaOfFireTimers[SIDE(bank)] !== 0
    || (IS_BATTLE_CIRCUS() && (G.battleCircusFlags & C.BATTLE_CIRCUS_SEA_OF_FIRE) !== 0);
}

export function BankHasRainbow(bank: number): boolean {
  return BankSideHasRainbow(bank);
}

export function BankSideHasRainbow(bank: number): boolean {
  return G.newBS.RainbowTimers[SIDE(bank)] !== 0
    || (IS_BATTLE_CIRCUS() && (G.battleCircusFlags & C.BATTLE_CIRCUS_RAINBOW) !== 0);
}

export function BankSideHasSwamp(bank: number): boolean {
  return SideHasSwamp(SIDE(bank));
}

export function SideHasSwamp(side: number): boolean {
  return G.newBS.SwampTimers[side] !== 0;
}

export function BankSideHasGMaxVineLash(bank: number): boolean {
  return G.newBS.maxVineLashTimers[SIDE(bank)] > 0;
}

export function BankSideHasGMaxWildfire(bank: number): boolean {
  return G.newBS.maxWildfireTimers[SIDE(bank)] > 0;
}

export function BankSideHasGMaxCannonade(bank: number): boolean {
  return G.newBS.maxCannonadeTimers[SIDE(bank)] > 0;
}

export function BankSideHasGMaxVolcalith(bank: number): boolean {
  return G.newBS.maxVolcalithTimers[SIDE(bank)] > 0;
}

// ---------- Battler states ----------

export function IsConfused(bank: number): boolean {
  return (G.battleMons[bank].status2 & C.STATUS2_CONFUSION) !== 0
    || (IS_BATTLE_CIRCUS() && (G.battleCircusFlags & C.BATTLE_CIRCUS_CONFUSED) !== 0 && ABILITY(bank) !== "ABILITY_OWNTEMPO");
}

export function IsTaunted(bank: number): boolean {
  return G.disableStructs[bank].tauntTimer > 0
    || (IS_BATTLE_CIRCUS() && (G.battleCircusFlags & C.BATTLE_CIRCUS_TAUNT) !== 0 && ABILITY(bank) !== "ABILITY_OBLIVIOUS");
}

export function IsTormented(bank: number): boolean {
  return (G.battleMons[bank].status2 & C.STATUS2_TORMENT) !== 0
    || (IS_BATTLE_CIRCUS() && (G.battleCircusFlags & C.BATTLE_CIRCUS_TORMENT) !== 0);
}

export function IsHealBlocked(bank: number): boolean {
  return G.newBS.HealBlockTimers[bank] > 0
    || (IS_BATTLE_CIRCUS() && (G.battleCircusFlags & C.BATTLE_CIRCUS_HEAL_BLOCK) !== 0);
}

export function CantUseSoundMoves(bank: number): boolean {
  return G.newBS.ThroatChopTimers[bank] > 0
    || (IS_BATTLE_CIRCUS() && (G.battleCircusFlags & C.BATTLE_CIRCUS_THROAT_CHOP) !== 0);
}

export function IsLaserFocused(bank: number): boolean {
  return G.newBS.LaserFocusTimers[bank] > 0
    || (IS_BATTLE_CIRCUS() && (G.battleCircusFlags & C.BATTLE_CIRCUS_ALWAYS_CRIT) !== 0);
}

export function IsAbilitySuppressed(bank: number): boolean {
  return (G.statuses3[bank] & C.STATUS3_ABILITY_SUPPRESS) !== 0 || AreAbilitiesSuppressed();
}

export function AreAbilitiesSuppressed(): boolean {
  return IS_BATTLE_CIRCUS() && (G.battleCircusFlags & C.BATTLE_CIRCUS_ABILITY_SUPPRESSION) !== 0;
}

export function CantScoreACrit(bank: number, mon: Pokemon | null): boolean {
  if (mon !== null) return false;
  return (G.statuses3[bank] & C.STATUS3_CANT_SCORE_A_CRIT) !== 0
    || (IS_BATTLE_CIRCUS() && (G.battleCircusFlags & C.BATTLE_CIRCUS_NO_CRITS) !== 0);
}
