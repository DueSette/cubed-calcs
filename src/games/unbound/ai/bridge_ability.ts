// Engine functions the AI calls, from CFRU's ability_util.c, stat_buffs.c, form_change.c, mega.c, dynamax.c and
// set_z_effect.c (built as if UNBOUND is defined, with MEGA_EVOLUTION_FEATURE and DYNAMAX_FEATURE on).
// Names and parameters follow the C; see PORTING.md.

import { species as allSpecies } from "../../cfru/data.ts";
import {
  G, C, ABILITY, SPECIES, ITEM, SIDE, PARTNER, STAT_STAGE, STAT_STAGE_MIN, STAT_STAGE_MAX, BATTLER_ALIVE,
  BATTLER_MAX_HP, IS_SINGLE_BATTLE, IS_TRANSFORMED, MON_CAN_BATTLE, MOVE_FFFF, B_SIDE_PLAYER,
  B_SIDE_OPPONENT, MAX_MON_MOVES, gBitTable, typeId, gRandomTurnNumberMod, idiv, ABILITY_ON_OPPOSING_FIELD,
  type Pokemon,
  RADICAL_RED,
} from "./state.ts";
import {
  gBattleMoves, gBaseStats, gSpecialAbilityFlags, ItemId_GetHoldEffect, ItemId_GetHoldEffectParam, megasOf, moveId,
  moveById, gTrainers, abilityId,
  trainerData,
} from "./data.ts";
import {
  SPLIT, IS_MOLD_BREAKER, GetBankPartyData, IsAbilitySuppressed, GetAbilityLocation, CanBeTrapped, CheckGrounding,
  IsOfType, BankSideHasMist, BypassesScreens, AffectedByRain, CalcMoveSplit, CalcMoveSplitFromParty, LoadPartyRange,
} from "./bridge_battle.ts";
import { GetMoveTypeSpecial, GetMoveTypeSpecialPreAbility, GetMoveTypeSpecialPostAbility } from "./bridge_damage.ts";
import {
  GetMonAbility, IsZCrystal, IsMegaZMoveBannedBattle, IsFrontierTrainerId, GetBattlerPosition, GetBattlerAtPosition,
  IsTagBattle, FlagGet,
} from "./bridge_misc.ts";

// ---------- ability_util.c ----------

/** gNewBS->tookAbilityFrom[bank] is a species. */
// TODO(port): state.ts types tookAbilityFrom as abilities and fills it with "ABILITY_NONE"; both count as "none" here.
const tookAbilityFromNone = (s: string) => s === "SPECIES_NONE" || s === "ABILITY_NONE" || s === "";

export function GetProperAbilityPopUpSpecies(bank: number): string {
  const took = G.newBS.tookAbilityFrom[bank];
  if (!tookAbilityFromNone(took)) return took;
  return SPECIES(bank);
}

export function IsTargetAbilityIgnored(defAbility: string, atkAbility: string, move: string): boolean {
  return IS_MOLD_BREAKER(atkAbility, move) && gSpecialAbilityFlags(defAbility).gMoldBreakerIgnoredAbilities;
}

export function IsTargetAbilityIgnoredNoMove(defAbility: string, atkAbility: string): boolean {
  return IsMoldBreakerAbility(atkAbility) && gSpecialAbilityFlags(defAbility).gMoldBreakerIgnoredAbilities;
}

/** Unbound's own Drill Beak lives on Spearow and Fearow. */
export function SpeciesHasDrillBeak(species: string): boolean {
  return species === "SPECIES_SPEAROW" || species === "SPECIES_FEAROW";
}

/** Unbound's own Evaporate lives on Magcargo. */
function SpeciesHasEvaporate(species: string): boolean {
  return species === "SPECIES_MAGCARGO";
}

// Ability constants that CFRU only has when Unbound defines them: Full Metal Body yes; White Smoke, Turboblaze,
// Teravolt and Chilling Neigh are reused slots (not defined), so those branches drop out.
export function IsClearBodyAbility(ability: string): boolean {
  return ability === "ABILITY_CLEARBODY" || ability === "ABILITY_FULLMETALBODY";
}

export function IsMoldBreakerAbility(ability: string): boolean {
  return ability === "ABILITY_MOLDBREAKER";
}

export function IsMoxieAbility(ability: string): boolean {
  switch (ability) {
    case "ABILITY_ASONE_GRIM":
    case "ABILITY_ASONE_CHILLING":
      return !RADICAL_RED(); // Radical Red's list has no As One (per rr-calc)
    case "ABILITY_MOXIE":
    case "ABILITY_GRIMNEIGH":
    case "ABILITY_BEASTBOOST":
    case "ABILITY_SOULHEART":
    case "ABILITY_BATTLEBOND":
      return true;
    default:
      return false;
  }
}

export function IsHPAbsorptionAbility(ability: string): boolean {
  // Radical Red: Earth Eater heals too (per rr-calc).
  if (RADICAL_RED() && ability === "ABILITY_EARTHEATER") return true;
  return ability === "ABILITY_WATERABSORB" || ability === "ABILITY_VOLTABSORB";
}

export function IsElectricAbsorptionAblity(ability: string): boolean {
  return ability === "ABILITY_VOLTABSORB" || ability === "ABILITY_MOTORDRIVE" || ability === "ABILITY_LIGHTNINGROD";
}

export function IsPlusMinusAbility(ability: string): boolean {
  return ability === "ABILITY_PLUS" || ability === "ABILITY_MINUS";
}

/** statId is a STAT_STAGE_* id (STAT_STAGE_ATK = 1...). */
export function AbilityPreventsLoweringStat(ability: string, statId: number): boolean {
  switch (ability) {
    case "ABILITY_HYPERCUTTER":
      return statId === C.STAT_STAGE_ATK;
    case "ABILITY_BIGPECKS":
      return statId === C.STAT_STAGE_DEF;
    case "ABILITY_KEENEYE":
      return statId === C.STAT_STAGE_ACC;
    default:
      return false;
  }
}

export function AbilityRaisesOneStatWhenSomeStatIsLowered(ability: string): boolean {
  return ability === "ABILITY_DEFIANT" || ability === "ABILITY_COMPETITIVE";
}

export function IsAffectedBySturdy(defAbility: string, bankDef: number): boolean {
  return defAbility === "ABILITY_STURDY" && BATTLER_MAX_HP(bankDef);
}

export function IsAffectedByDisguse(defAbility: string, defSpecies: string, moveSplit: number): boolean {
  if (defAbility === "ABILITY_DISGUISE" && defSpecies === "SPECIES_MIMIKYU") return true;
  if (defAbility === "ABILITY_ICEFACE" && defSpecies === "SPECIES_EISCUE" && moveSplit === C.SPLIT_PHYSICAL) return true;
  return false;
}

export function IsTrappedByAbility(bankDef: number, trapAbility: string): boolean {
  if (!CanBeTrapped(bankDef)) return false;

  switch (trapAbility) {
    case "ABILITY_SHADOWTAG":
      return ABILITY(bankDef) !== "ABILITY_SHADOWTAG";
    case "ABILITY_ARENATRAP":
      return CheckGrounding(bankDef) === C.GROUNDED;
    case "ABILITY_MAGNETPULL":
      return IsOfType(bankDef, "Steel");
    default:
      return false;
  }
}

/** ABILITY_EVAPORATE is Storm Drain's slot, given to Magcargo. */
export function BankHasEvaporate(bank: number): boolean {
  return ABILITY(bank) === "ABILITY_STORMDRAIN" && SpeciesHasEvaporate(GetProperAbilityPopUpSpecies(bank));
}

/** 1 + the first battler (in turn order) whose Evaporate works in rain, or 0. */
export function BankOnFieldHasEvaporate(): number {
  for (let i = 0; i < G.battlersCount; ++i) {
    const bank = G.banksByTurnOrder[i];
    if (BATTLER_ALIVE(bank) && BankHasEvaporate(bank) && AffectedByRain(bank)) return bank + 1;
  }
  return 0;
}

// ---------- stat_buffs.c ----------

function CanStatNotBeLowered(statId: number, bankDef: number, bankAtk: number, defAbility: string): number {
  if (!BATTLER_ALIVE(bankDef)) return C.STAT_FAINTED;

  if (defAbility === "ABILITY_CONTRARY") {
    if (STAT_STAGE(bankDef, statId) >= STAT_STAGE_MAX) return C.STAT_AT_MAX;
    return C.STAT_CAN_BE_LOWERED;
  }

  if (STAT_STAGE(bankDef, statId) === STAT_STAGE_MIN) return C.STAT_AT_MIN;
  else if (BankSideHasMist(bankDef) && bankDef !== bankAtk && !BypassesScreens(ABILITY(bankAtk)))
    return C.STAT_PROTECTED_BY_MIST;

  if (IsClearBodyAbility(defAbility) || (defAbility === "ABILITY_FLOWERVEIL" && IsOfType(bankDef, "Grass")))
    return C.STAT_PROTECTED_BY_GENERAL_ABILITY;
  else if (ABILITY(PARTNER(bankDef)) === "ABILITY_FLOWERVEIL" && IsOfType(bankDef, "Grass"))
    return C.STAT_PROTECTED_BY_PARTNER_ABILITY;
  else if (AbilityPreventsLoweringStat(defAbility, statId)) return C.STAT_PROTECTED_BY_SPECIFIC_ABILITY;

  return C.STAT_CAN_BE_LOWERED;
}

export function CanStatBeLowered(statId: number, bankDef: number, bankAtk: number, defAbility: string): boolean {
  return CanStatNotBeLowered(statId, bankDef, bankAtk, defAbility) === C.STAT_CAN_BE_LOWERED;
}

// ---------- form_change.c ----------

const MINIOR_CORES = new Set([
  "SPECIES_MINIOR_RED", "SPECIES_MINIOR_BLUE", "SPECIES_MINIOR_ORANGE", "SPECIES_MINIOR_YELLOW",
  "SPECIES_MINIOR_INDIGO", "SPECIES_MINIOR_GREEN", "SPECIES_MINIOR_VIOLET",
]);
export function IsMiniorCore(species: string): boolean {
  return MINIOR_CORES.has(species);
}

// ---------- mega.c ----------

/** One EVO_MEGA entry of gEvolutionTable (the forward ones; reversions only matter as "is a Mega" below). */
export interface MegaEvolution {
  /** The held item, or for the Wish variant (Rayquaza) the move it must know. */
  param: string;
  targetSpecies: string;
  /** MEGA_VARIANT_* */
  unknown: "STANDARD" | "WISH" | "PRIMAL" | "ULTRA_BURST";
}

// The shared data only lists standard Mega Stones (Species.megas). The other variants are DPE's few special entries.
const SPECIAL_MEGA_EVOS: Record<string, MegaEvolution[]> = {
  SPECIES_KYOGRE: [{ param: "ITEM_BLUE_ORB", targetSpecies: "SPECIES_KYOGRE_PRIMAL", unknown: "PRIMAL" }],
  SPECIES_GROUDON: [{ param: "ITEM_RED_ORB", targetSpecies: "SPECIES_GROUDON_PRIMAL", unknown: "PRIMAL" }],
  SPECIES_RAYQUAZA: [{ param: "MOVE_DRAGONASCENT", targetSpecies: "SPECIES_RAYQUAZA_MEGA", unknown: "WISH" }],
  SPECIES_NECROZMA_DUSK_MANE: [
    { param: "ITEM_ULTRANECROZIUM_Z", targetSpecies: "SPECIES_NECROZMA_ULTRA", unknown: "ULTRA_BURST" },
  ],
  SPECIES_NECROZMA_DAWN_WINGS: [
    { param: "ITEM_ULTRANECROZIUM_Z", targetSpecies: "SPECIES_NECROZMA_ULTRA", unknown: "ULTRA_BURST" },
  ],
};

const megaEvoCache = new Map<string, MegaEvolution[]>();
function megaEvolutions(species: string): MegaEvolution[] {
  let r = megaEvoCache.get(species);
  if (!r) {
    r = [
      ...Object.entries(megasOf(species)).map(([item, target]) => ({
        param: item, targetSpecies: target, unknown: "STANDARD" as const,
      })),
      ...(SPECIAL_MEGA_EVOS[species] ?? []),
    ];
    megaEvoCache.set(species, r);
  }
  return r;
}

// Species that are the result of a standard or Wish Mega Evolution (they hold the reversion entry).
let megaSpeciesSet: Set<string> | null = null;
function megaSpecies(): Set<string> {
  if (!megaSpeciesSet) {
    megaSpeciesSet = new Set(["SPECIES_RAYQUAZA_MEGA"]);
    for (const s of Object.values(allSpecies)) for (const t of Object.values(s.megas ?? {})) megaSpeciesSet.add(t);
  }
  return megaSpeciesSet;
}

/** The Mega (or, with CheckUBInstead, the Ultra Burst) the battler can do now, or null. */
export function CanMegaEvolve(bank: number, CheckUBInstead: boolean): MegaEvolution | null {
  if (!CheckUBInstead && !MegaEvolutionEnabled(bank)) return null;

  if (IsMegaZMoveBannedBattle() || (!(G.battleTypeFlags & C.BATTLE_TYPE_TRAINER) && SIDE(bank) === B_SIDE_OPPONENT))
    return null;

  const mon = GetBankPartyData(bank);
  for (const evo of megaEvolutions(mon.species)) {
    if ((!CheckUBInstead && evo.unknown === "STANDARD") || (CheckUBInstead && evo.unknown === "ULTRA_BURST")) {
      if (evo.param === mon.item) return evo;
    } else if (evo.unknown === "WISH" && !CheckUBInstead && !IsZCrystal(mon.item)) {
      // Not modelled: Frontier battles (RayquazaCanMegaEvolveInFrontierBattle).
      if (!(G.battleTypeFlags & C.BATTLE_TYPE_FRONTIER)) {
        for (let j = 0; j < MAX_MON_MOVES; ++j) if (evo.param === mon.moves[j]) return evo;
      }
    }
  }
  return null;
}

/** Ignores Wish evolutions unless moves are given. */
export function GetMegaSpecies(species: string, item: string, moves: readonly string[] | null): string {
  for (const evo of megaEvolutions(species)) {
    if (evo.unknown === "STANDARD" || evo.unknown === "ULTRA_BURST") {
      if (evo.param === item) return evo.targetSpecies;
    } else if (evo.unknown === "WISH" && moves !== null) {
      for (let j = 0; j < MAX_MON_MOVES; ++j) if (evo.param === moves[j]) return evo.targetSpecies;
    }
  }
  return "SPECIES_NONE";
}

/** The ability the battler will have after Mega Evolving (or Ultra Bursting); Trace shows what it would copy. */
export function GetBankMegaFormAbility(megaBank: number, foe: number): string {
  let ability = "ABILITY_NONE";

  if (!IsAbilitySuppressed(megaBank)) {
    let evos = CanMegaEvolve(megaBank, false);
    if (evos !== null) ability = gBaseStats(evos.targetSpecies).ability1;
    else {
      evos = CanMegaEvolve(megaBank, true);
      if (evos !== null) ability = gBaseStats(evos.targetSpecies).ability1;
    }

    if (ability === "ABILITY_TRACE" && IS_SINGLE_BATTLE()) {
      const foeAbility = GetAbilityLocation(foe).value;
      if (!gSpecialAbilityFlags(foeAbility).gTraceBannedAbilities) ability = foeAbility;
    }
  }

  return ability;
}

const KEYSTONES = new Set([
  "ITEM_MEGA_RING", "ITEM_MEGA_BRACELET", "ITEM_MEGA_CUFF", "ITEM_MEGA_CHARM", "ITEM_MEGA_BONNET", "ITEM_MEGA_EARING",
  "ITEM_MEGA_ANKLET", "ITEM_MEGA_PENDANT",
]);

function FindTrainerKeystone(trainerId: string): string {
  if (G.battleTypeFlags & (C.BATTLE_TYPE_FRONTIER | C.BATTLE_TYPE_LINK) || IsFrontierTrainerId(trainerId))
    return "ITEM_MEGA_RING";

  const items = gTrainers(trainerId).items;
  for (let i = 0; i < 4; ++i) if (KEYSTONES.has(items[i])) return items[i];

  // TODO(port): trainers' bag items are in the ROM, so the data's item lists rarely name a keystone. A trainer whose
  // team holds a Mega Stone is taken to carry one.
  if (trainerId !== "" && G.enemyParty.some((m) => ItemId_GetHoldEffect(m.item) === "HOLD_EFFECT_MEGA_STONE"))
    return "ITEM_MEGA_RING";
  return "ITEM_NONE";
}

function FindPlayerKeystone(): string {
  // TODO(port): Unbound reads the player's keystone from its own VAR_KEYSTONE (not in CFRU's config). The
  // calculator assumes the player has one.
  return "ITEM_MEGA_RING";
}

function FindBankKeystone(bank: number): string {
  if (G.battleTypeFlags & C.BATTLE_TYPE_LINK) return "ITEM_MEGA_RING";

  if (SIDE(bank) === B_SIDE_OPPONENT) {
    if (G.battleTypeFlags & C.BATTLE_TYPE_TWO_OPPONENTS) {
      if (GetBattlerPosition(bank) === C.B_POSITION_OPPONENT_LEFT) return FindTrainerKeystone(G.trainerBattleOpponent_A);
      return FindTrainerKeystone(G.trainerBattleOpponent_B);
    }
    return FindTrainerKeystone(G.trainerBattleOpponent_A);
  }
  // Not modelled: an in-game partner's keystone (VAR_PARTNER).
  return FindPlayerKeystone();
}

export function MegaEvolutionEnabled(bank: number): boolean {
  if (G.battleTypeFlags & C.BATTLE_TYPE_LINK) return true;
  return FindBankKeystone(bank) !== "ITEM_NONE";
}

export function BankMegaEvolved(bank: number, checkUB: boolean): boolean {
  if ((SIDE(bank) === B_SIDE_PLAYER && G.battleTypeFlags & C.BATTLE_TYPE_INGAME_PARTNER) ||
    (SIDE(bank) === B_SIDE_OPPONENT && G.battleTypeFlags & C.BATTLE_TYPE_TWO_OPPONENTS)) {
    if (checkUB) return !!G.newBS.ultraData.done[bank];
    return !!G.newBS.megaData.done[bank];
  }

  if (checkUB) {
    if (G.newBS.ultraData.done[bank] || G.newBS.ultraData.done[PARTNER(bank)]) return true;
  } else if (G.newBS.megaData.done[bank] || G.newBS.megaData.done[PARTNER(bank)]) return true;

  return false;
}

export function IsMegaSpecies(species: string): boolean {
  return megaSpecies().has(species);
}

export function IsBluePrimalSpecies(species: string): boolean {
  return species === "SPECIES_KYOGRE_PRIMAL";
}

export function IsRedPrimalSpecies(species: string): boolean {
  return species === "SPECIES_GROUDON_PRIMAL";
}

export function IsMega(bank: number): boolean {
  return IsMegaSpecies(GetBankPartyData(bank).species);
}

function IsBluePrimal(bank: number): boolean {
  return IsBluePrimalSpecies(GetBankPartyData(bank).species);
}

function IsRedPrimal(bank: number): boolean {
  return IsRedPrimalSpecies(GetBankPartyData(bank).species);
}

export function IsUltraNecrozmaSpecies(species: string): boolean {
  return species === "SPECIES_NECROZMA_ULTRA";
}

// ---------- item.c helpers used here ----------

function IsMegaStone(item: string): boolean {
  return ItemId_GetHoldEffect(item) === "HOLD_EFFECT_MEGA_STONE";
}

function IsPrimalOrb(item: string): boolean {
  return ItemId_GetHoldEffect(item) === "HOLD_EFFECT_PRIMAL_ORB";
}

// ---------- dynamax.c ----------

/** Not modelled: raids. FLAG_RAID_BATTLE is never set by the calculator. */
export function IsRaidBattle(): boolean {
  return false;
}

/** BANK_RAID_BOSS */
const BANK_RAID_BOSS = () => GetBattlerAtPosition(C.B_POSITION_OPPONENT_LEFT);

function IsBannedHeldItemForDynamax(item: string): boolean {
  if (IsMegaZMoveBannedBattle()) return false;
  return IsMegaStone(item) || IsZCrystal(item) || IsPrimalOrb(item);
}

function IsBannedDynamaxBaseSpecies(species: string): boolean {
  switch (species) {
    case "SPECIES_NONE":
    case "SPECIES_ZACIAN":
    case "SPECIES_ZAMAZENTA":
    case "SPECIES_ZACIAN_CROWNED":
    case "SPECIES_ZAMAZENTA_CROWNED":
    case "SPECIES_ETERNATUS":
      return true;
  }
  return false;
}

function IsBannedDynamaxSpecies(species: string): boolean {
  return IsBannedDynamaxBaseSpecies(species) || IsMegaSpecies(species) || IsRedPrimalSpecies(species) ||
    IsBluePrimalSpecies(species) || IsUltraNecrozmaSpecies(species);
}

// DPE's EVO_GIGANTAMAX entries: species → its Gigantamax form (for mons with the G-Max factor).
const GIGANTAMAX_FORMS: Record<string, string> = {
  SPECIES_VENUSAUR: "SPECIES_VENUSAUR_GIGA", SPECIES_CHARIZARD: "SPECIES_CHARIZARD_GIGA",
  SPECIES_BLASTOISE: "SPECIES_BLASTOISE_GIGA", SPECIES_BUTTERFREE: "SPECIES_BUTTERFREE_GIGA",
  SPECIES_PIKACHU: "SPECIES_PIKACHU_GIGA", SPECIES_PIKACHU_SURFING: "SPECIES_PIKACHU_GIGA",
  SPECIES_PIKACHU_FLYING: "SPECIES_PIKACHU_GIGA", SPECIES_PIKACHU_COSPLAY: "SPECIES_PIKACHU_GIGA",
  SPECIES_PIKACHU_LIBRE: "SPECIES_PIKACHU_GIGA", SPECIES_PIKACHU_POP_STAR: "SPECIES_PIKACHU_GIGA",
  SPECIES_PIKACHU_ROCK_STAR: "SPECIES_PIKACHU_GIGA", SPECIES_PIKACHU_BELLE: "SPECIES_PIKACHU_GIGA",
  SPECIES_PIKACHU_PHD: "SPECIES_PIKACHU_GIGA", SPECIES_PIKACHU_CAP_ORIGINAL: "SPECIES_PIKACHU_GIGA",
  SPECIES_PIKACHU_CAP_HOENN: "SPECIES_PIKACHU_GIGA", SPECIES_PIKACHU_CAP_SINNOH: "SPECIES_PIKACHU_GIGA",
  SPECIES_PIKACHU_CAP_UNOVA: "SPECIES_PIKACHU_GIGA", SPECIES_PIKACHU_CAP_KALOS: "SPECIES_PIKACHU_GIGA",
  SPECIES_PIKACHU_CAP_ALOLA: "SPECIES_PIKACHU_GIGA", SPECIES_PIKACHU_CAP_PARTNER: "SPECIES_PIKACHU_GIGA",
  SPECIES_MEOWTH: "SPECIES_MEOWTH_GIGA", SPECIES_MACHAMP: "SPECIES_MACHAMP_GIGA", SPECIES_GENGAR: "SPECIES_GENGAR_GIGA",
  SPECIES_KINGLER: "SPECIES_KINGLER_GIGA", SPECIES_LAPRAS: "SPECIES_LAPRAS_GIGA", SPECIES_EEVEE: "SPECIES_EEVEE_GIGA",
  SPECIES_SNORLAX: "SPECIES_SNORLAX_GIGA", SPECIES_GARBODOR: "SPECIES_GARBODOR_GIGA",
  SPECIES_MELMETAL: "SPECIES_MELMETAL_GIGA", SPECIES_RILLABOOM: "SPECIES_RILLABOOM_GIGA",
  SPECIES_CINDERACE: "SPECIES_CINDERACE_GIGA", SPECIES_INTELEON: "SPECIES_INTELEON_GIGA",
  SPECIES_CORVIKNIGHT: "SPECIES_CORVIKNIGHT_GIGA", SPECIES_ORBEETLE: "SPECIES_ORBEETLE_GIGA",
  SPECIES_DREDNAW: "SPECIES_DREDNAW_GIGA", SPECIES_COALOSSAL: "SPECIES_COALOSSAL_GIGA",
  SPECIES_FLAPPLE: "SPECIES_FLAPPLE_GIGA", SPECIES_APPLETUN: "SPECIES_APPLETUN_GIGA",
  SPECIES_SANDACONDA: "SPECIES_SANDACONDA_GIGA", SPECIES_TOXTRICITY: "SPECIES_TOXTRICITY_GIGA",
  SPECIES_CENTISKORCH: "SPECIES_CENTISKORCH_GIGA", SPECIES_HATTERENE: "SPECIES_HATTERENE_GIGA",
  SPECIES_GRIMMSNARL: "SPECIES_GRIMMSNARL_GIGA", SPECIES_ALCREMIE_STRAWBERRY: "SPECIES_ALCREMIE_GIGA",
  SPECIES_COPPERAJAH: "SPECIES_COPPERAJAH_GIGA", SPECIES_DURALUDON: "SPECIES_DURALUDON_GIGA",
  SPECIES_URSHIFU_SINGLE: "SPECIES_URSHIFU_SINGLE_GIGA", SPECIES_TOXTRICITY_LOW_KEY: "SPECIES_TOXTRICITY_LOW_KEY_GIGA",
  SPECIES_ALCREMIE_BERRY: "SPECIES_ALCREMIE_GIGA", SPECIES_ALCREMIE_LOVE: "SPECIES_ALCREMIE_GIGA",
  SPECIES_ALCREMIE_CLOVER: "SPECIES_ALCREMIE_GIGA", SPECIES_ALCREMIE_FLOWER: "SPECIES_ALCREMIE_GIGA",
  SPECIES_ALCREMIE_RIBBON: "SPECIES_ALCREMIE_GIGA", SPECIES_ALCREMIE_STAR: "SPECIES_ALCREMIE_GIGA",
  SPECIES_URSHIFU_RAPID: "SPECIES_URSHIFU_RAPID_GIGA",
};
const GIGANTAMAX_SPECIES = new Set(Object.values(GIGANTAMAX_FORMS));

function GetGigantamaxSpecies(species: string, canGigantamax: boolean): string {
  if (canGigantamax) return GIGANTAMAX_FORMS[species] ?? "SPECIES_NONE";
  return "SPECIES_NONE";
}

function IsGigantamaxSpecies(species: string): boolean {
  return GIGANTAMAX_SPECIES.has(species);
}

/** The species if the battler can Dynamax (checkGMaxInstead: its Gigantamax form), else SPECIES_NONE. */
function GetDynamaxSpecies(bank: number, checkGMaxInstead: boolean): string {
  const species = SPECIES(bank);

  if (IsBannedHeldItemForDynamax(ITEM(bank))) return "SPECIES_NONE";

  if (!checkGMaxInstead) {
    if (IsBannedDynamaxSpecies(species)) return "SPECIES_NONE";
    return species;
  }
  const mon = GetBankPartyData(bank);
  return GetGigantamaxSpecies(mon.species, mon.gigantamax);
}

export function CanDynamax(bank: number): boolean {
  if (G.battleTypeFlags & C.BATTLE_TYPE_DYNAMAX && !G.newBS.dynamaxData.used[bank])
    return GetDynamaxSpecies(bank, false) !== "SPECIES_NONE";
  return false;
}

export function IsDynamaxed(bank: number): boolean {
  return G.newBS.dynamaxData.timer[bank] !== 0;
}

// G-Max moves by Gigantamax species and move type (Physical; the Special version is the next move id).
const GMAX_MOVES: [string, string, string][] = [
  ["SPECIES_VENUSAUR_GIGA", "Grass", "MOVE_G_MAX_VINE_LASH_P"],
  ["SPECIES_CHARIZARD_GIGA", "Fire", "MOVE_G_MAX_WILDFIRE_P"],
  ["SPECIES_BLASTOISE_GIGA", "Water", "MOVE_G_MAX_CANNONADE_P"],
  ["SPECIES_BUTTERFREE_GIGA", "Bug", "MOVE_G_MAX_BEFUDDLE_P"],
  ["SPECIES_PIKACHU_GIGA", "Electric", "MOVE_G_MAX_VOLT_CRASH_P"],
  ["SPECIES_MEOWTH_GIGA", "Normal", "MOVE_G_MAX_GOLD_RUSH_P"],
  ["SPECIES_MACHAMP_GIGA", "Fighting", "MOVE_G_MAX_CHI_STRIKE_P"],
  ["SPECIES_GENGAR_GIGA", "Ghost", "MOVE_G_MAX_TERROR_P"],
  ["SPECIES_KINGLER_GIGA", "Water", "MOVE_G_MAX_FOAM_BURST_P"],
  ["SPECIES_LAPRAS_GIGA", "Ice", "MOVE_G_MAX_RESONANCE_P"],
  ["SPECIES_EEVEE_GIGA", "Normal", "MOVE_G_MAX_CUDDLE_P"],
  ["SPECIES_SNORLAX_GIGA", "Normal", "MOVE_G_MAX_REPLENISH_P"],
  ["SPECIES_GARBODOR_GIGA", "Poison", "MOVE_G_MAX_MALODOR_P"],
  ["SPECIES_MELMETAL_GIGA", "Steel", "MOVE_G_MAX_MELTDOWN_P"],
  ["SPECIES_RILLABOOM_GIGA", "Grass", "MOVE_G_MAX_DRUM_SOLO_P"],
  ["SPECIES_CINDERACE_GIGA", "Fire", "MOVE_G_MAX_FIREBALL_P"],
  ["SPECIES_INTELEON_GIGA", "Water", "MOVE_G_MAX_HYDROSNIPE_P"],
  ["SPECIES_CORVIKNIGHT_GIGA", "Flying", "MOVE_G_MAX_WIND_RAGE_P"],
  ["SPECIES_ORBEETLE_GIGA", "Psychic", "MOVE_G_MAX_GRAVITAS_P"],
  ["SPECIES_DREDNAW_GIGA", "Water", "MOVE_G_MAX_STONESURGE_P"],
  ["SPECIES_COALOSSAL_GIGA", "Rock", "MOVE_G_MAX_VOLCALITH_P"],
  ["SPECIES_FLAPPLE_GIGA", "Grass", "MOVE_G_MAX_TARTNESS_P"],
  ["SPECIES_APPLETUN_GIGA", "Grass", "MOVE_G_MAX_SWEETNESS_P"],
  ["SPECIES_SANDACONDA_GIGA", "Ground", "MOVE_G_MAX_SANDBLAST_P"],
  ["SPECIES_TOXTRICITY_GIGA", "Electric", "MOVE_G_MAX_STUN_SHOCK_P"],
  ["SPECIES_TOXTRICITY_LOW_KEY_GIGA", "Electric", "MOVE_G_MAX_STUN_SHOCK_P"],
  ["SPECIES_CENTISKORCH_GIGA", "Fire", "MOVE_G_MAX_CENTIFERNO_P"],
  ["SPECIES_HATTERENE_GIGA", "Fairy", "MOVE_G_MAX_SMITE_P"],
  ["SPECIES_GRIMMSNARL_GIGA", "Dark", "MOVE_G_MAX_SNOOZE_P"],
  ["SPECIES_ALCREMIE_GIGA", "Fairy", "MOVE_G_MAX_FINALE_P"],
  ["SPECIES_COPPERAJAH_GIGA", "Steel", "MOVE_G_MAX_STEELSURGE_P"],
  ["SPECIES_DURALUDON_GIGA", "Dragon", "MOVE_G_MAX_DEPLETION_P"],
  ["SPECIES_URSHIFU_SINGLE_GIGA", "Dark", "MOVE_G_MAX_ONE_BLOW_P"],
  ["SPECIES_URSHIFU_RAPID_GIGA", "Water", "MOVE_G_MAX_RAPID_FLOW_P"],
];

const TYPE_FIRE = 10;
const TYPE_FAIRY = 23;

/** The type's Max Move: Max Strike for Normal ... Max Starfall for Fairy; Mystery's slot is skipped. */
function GetTypeBasedMaxMove(moveType: string, moveSplit: number): string {
  const t = typeId(moveType);
  // Quirk: types between Dark and Fairy (Roostless, Blank) land on whatever id the arithmetic gives.
  if (t < TYPE_FIRE) return moveById(moveId("MOVE_MAX_STRIKE_P") + t * 2 + moveSplit);
  else if (t >= TYPE_FAIRY) return moveById(moveId("MOVE_MAX_STARFALL_P") + (t - TYPE_FAIRY) * 2 + moveSplit);
  return moveById(moveId("MOVE_MAX_STRIKE_P") + (t - 1) * 2 + moveSplit);
}

/** GetMoveTypeSpecialPreAbility returns the C's 0xFF ("no override") as an empty value. */
const noTypeOverride = (t: string | null | undefined) => !t || t === "0xFF";

function GetMaxMoveType(move: string, bank: number, mon: Pokemon | null): string {
  let moveType: string | null = GetMoveTypeSpecialPreAbility(move, bank, mon);

  if (noTypeOverride(moveType)) {
    let moveSplit: number, ability: string;
    if (mon !== null) {
      moveSplit = CalcMoveSplitFromParty(move, mon);
      ability = GetMonAbility(mon);
    } else {
      moveSplit = CalcMoveSplit(move, bank, bank);
      ability = ABILITY(bank);
    }
    const maxMove = GetTypeBasedMaxMove(gBattleMoves(move).type, moveSplit);
    moveType = GetMoveTypeSpecialPostAbility(maxMove, ability, false);
  }

  return moveType as string;
}

function GetGMaxMove(moveType: string, moveSplit: number, species: string, canGigantamax: boolean): string {
  if (canGigantamax) {
    if (!IsGigantamaxSpecies(species)) species = GetGigantamaxSpecies(species, canGigantamax);

    if (species !== "SPECIES_NONE") {
      for (const [s, t, m] of GMAX_MOVES) if (s === species && t === moveType) return moveById(moveId(m) + moveSplit);
    }
  }
  return "MOVE_NONE";
}

export function GetMaxMove(bank: number, moveIndex: number): string {
  return GetMaxMoveByMove(bank, G.battleMons[bank].moves[moveIndex]);
}

export function GetMaxMoveByMove(bank: number, baseMove: string): string {
  const moveSplit = CalcMoveSplit(baseMove, bank, bank);

  if (baseMove === "MOVE_NONE") return "MOVE_NONE";

  if (!IsRaidBattle() || bank !== BANK_RAID_BOSS()) {
    if (IsBannedDynamaxSpecies(SPECIES(bank)) || IsBannedHeldItemForDynamax(ITEM(bank)) ||
      DoesZMoveUsageStopDynamaxing(bank))
      return "MOVE_NONE";
  }

  if (moveSplit === C.SPLIT_STATUS) return "MOVE_MAX_GUARD";

  const moveType = GetMaxMoveType(baseMove, bank, null);
  const maxMove = GetGMaxMove(moveType, moveSplit, SPECIES(bank), GetBankPartyData(bank).gigantamax);
  if (maxMove !== "MOVE_NONE") return maxMove;

  return GetTypeBasedMaxMove(moveType, moveSplit);
}

function GetMonMaxMove(mon: Pokemon, baseMove: string): string {
  const moveType = GetMaxMoveType(baseMove, 0, mon);
  const moveSplit = CalcMoveSplitFromParty(baseMove, mon);
  const maxMove = GetGMaxMove(moveType, moveSplit, mon.species, mon.gigantamax);
  if (maxMove !== "MOVE_NONE") return maxMove;
  return GetTypeBasedMaxMove(moveType, moveSplit);
}

export function MonCanUseMaxMoveWithEffect(mon: Pokemon, maxEffect: number): boolean {
  if (IsBannedDynamaxSpecies(mon.species) || IsBannedHeldItemForDynamax(mon.item)) return false;

  for (let i = 0; i < MAX_MON_MOVES; ++i) {
    let move = mon.moves[i];
    if (move === "MOVE_NONE") break;
    if (SPLIT(move) === C.SPLIT_STATUS) continue;

    move = GetMonMaxMove(mon, move);
    if (move !== "MOVE_NONE" && gBattleMoves(move).z_move_effect === maxEffect) return true;
  }
  return false;
}

export function MonCanDynamax(mon: Pokemon): boolean {
  if (G.battleTypeFlags & C.BATTLE_TYPE_DYNAMAX) {
    if (IsBannedDynamaxSpecies(mon.species) || IsBannedHeldItemForDynamax(mon.item)) return false;
    return true;
  }
  return false;
}

function IsGMaxMove(move: string): boolean {
  const id = moveId(move);
  return id >= C.FIRST_G_MAX_MOVE && id <= C.LAST_G_MAX_MOVE;
}

export function MoveInMonMovesetThatCanChangeByGigantamaxing(mon: Pokemon): boolean {
  if (mon.gigantamax) {
    for (let i = 0; i < MAX_MON_MOVES; ++i) {
      // Quirk: empty slots are checked too (MOVE_NONE's Max Move is Max Strike, never a G-Max move).
      if (IsGMaxMove(GetMonMaxMove(mon, mon.moves[i]))) return true;
    }
  }
  return false;
}

export function PlayerHasNoMonsLeftThatCanDynamax(): boolean {
  const { party, firstId, lastId } = LoadPartyRange(GetBattlerAtPosition(C.B_POSITION_PLAYER_LEFT));
  for (let i = firstId; i < lastId; ++i) {
    if (MON_CAN_BATTLE(party[i]) && MonCanDynamax(party[i])) return false;
  }
  return true;
}

export function GetDynamaxHPBoost(bank: number): number {
  if (SPECIES(bank) === "SPECIES_SHEDINJA") return 1;
  // Not modelled: raid bosses (GetRaidBattleHPBoost).
  return 2;
}

export function IsAnyMaxMove(move: string): boolean {
  const id = moveId(move);
  return id >= C.FIRST_MAX_MOVE && id <= C.LAST_G_MAX_MOVE;
}

function maxEffectIn(move: string, effects: number[]): boolean {
  return IsAnyMaxMove(move) && effects.includes(gBattleMoves(move).z_move_effect);
}

export function IsMaxMoveWithWeatherEffect(move: string): boolean {
  return maxEffectIn(move, [C.MAX_EFFECT_SUN, C.MAX_EFFECT_RAIN, C.MAX_EFFECT_SANDSTORM, C.MAX_EFFECT_HAIL]);
}

export function IsMaxMoveWithTerrainEffect(move: string): boolean {
  return maxEffectIn(move, [
    C.MAX_EFFECT_ELECTRIC_TERRAIN, C.MAX_EFFECT_GRASSY_TERRAIN, C.MAX_EFFECT_MISTY_TERRAIN,
    C.MAX_EFFECT_PSYCHIC_TERRAIN,
  ]);
}

export function IsMaxMoveWithMistyTerrainEffect(move: string): boolean {
  return maxEffectIn(move, [C.MAX_EFFECT_MISTY_TERRAIN]);
}

export function IsMaxMoveWithElectricTerrainEffect(move: string): boolean {
  return maxEffectIn(move, [C.MAX_EFFECT_ELECTRIC_TERRAIN]);
}

export function IsMaxMoveWithStatusEffect(move: string): boolean {
  return maxEffectIn(move, [
    C.MAX_EFFECT_EFFECT_SPORE_FOES, C.MAX_EFFECT_POISON_FOES, C.MAX_EFFECT_PARALYZE_FOES,
    C.MAX_EFFECT_POISON_PARALYZE_FOES,
  ]);
}

export function IsMaxMoveWithConfusionEffect(move: string): boolean {
  return maxEffectIn(move, [C.MAX_EFFECT_CONFUSE_FOES, C.MAX_EFFECT_CONFUSE_FOES_PAY_DAY]);
}

export function IsMaxMoveWithTrapDamageEffect(move: string): boolean {
  return maxEffectIn(move, [C.MAX_EFFECT_SANDBLAST_FOES, C.MAX_EFFECT_FIRE_SPIN_FOES]);
}

export function IsMaxMoveWithEffect(move: string, effect: number): boolean {
  return IsAnyMaxMove(move) && gBattleMoves(move).z_move_effect === effect;
}

export function HasRaidShields(bank: number): boolean {
  return bank === BANK_RAID_BOSS() && G.newBS.dynamaxData.raidShieldsUp;
}

export function GetNumRaidShieldsUp(): number {
  if (G.newBS.dynamaxData.raidShieldsUp)
    return G.newBS.dynamaxData.shieldCount - G.newBS.dynamaxData.shieldsDestroyed;
  return 0;
}

function ShouldStartWithRaidShieldsUp(): boolean {
  if (G.battleTypeFlags & C.BATTLE_TYPE_TRAINER) return false;
  // Not modelled: raids (FLAG_RAID_BATTLE_NO_FORCE_END, FLAG_START_WITH_RAID_SHIELDS).
  if (IsRaidBattle() && SPECIES(BANK_RAID_BOSS()) === "SPECIES_SHEDINJA") return true;
  return false;
}

function GetRaidShieldHealthRatio(bank: number): number {
  const level = G.battleMons[bank].level;
  let ratio = level <= 19 ? 1 : level <= 40 ? 2 : level <= 70 ? 3 : 4;
  if (ShouldStartWithRaidShieldsUp() && ratio > 0) --ratio;
  return ratio;
}

export function GetNextRaidShieldHP(bank: number): number {
  if (HasRaidShields(bank) || !BATTLER_ALIVE(bank)) return 0;

  const healthRatio = GetRaidShieldHealthRatio(bank);
  let cutOff = 0;
  // TODO(port): gNewBS->dynamaxData.turnStartHP isn't in state.ts; taken as 0 (raids aren't modelled anyway).
  const turnStartHP = 0;

  for (let i = 1; i <= healthRatio; ++i) {
    const prevCutOff = cutOff;
    cutOff = (idiv(G.battleMons[bank].maxHP, healthRatio) * i) & 0xffff;

    if (i === healthRatio) return prevCutOff;
    if (G.battleMons[bank].hp === cutOff && turnStartHP !== cutOff) return cutOff;
    if (G.battleMons[bank].hp > prevCutOff && G.battleMons[bank].hp <= cutOff) return prevCutOff;
  }
  return 0;
}

export function GetRaidBattleRepeatedAttackChance(bank: number): number {
  let level = G.battleMons[bank].level;
  // Not modelled: Battle Facility raids (FLAG_BATTLE_FACILITY makes the level MAX_LEVEL).
  if (FlagGet(C.FLAG_BATTLE_FACILITY)) level = C.MAX_LEVEL;
  if (level <= 19) return 0;
  if (level <= 40) return 30;
  if (level <= 70) return 50;
  return 70;
}

export function IsRaidBossUsingRegularMove(bank: number, baseMove: string): boolean {
  // TODO(port): gRaidBattleStars isn't in state.ts (raids aren't modelled); taken as 0.
  const raidBattleStars = 0;
  return SPLIT(baseMove) === C.SPLIT_STATUS ||
    baseMove === "MOVE_STRUGGLE" ||
    (raidBattleStars < 4 && gRandomTurnNumberMod(4) === 0) ||
    (raidBattleStars >= 4 && gRandomTurnNumberMod(100) >= 90) ||
    (G.battleMons[bank].status2 & (C.STATUS2_RECHARGE | C.STATUS2_MULTIPLETURNS)) !== 0;
}

// ---------- set_z_effect.c ----------

// Signature Z-Moves: species, Z-Crystal, base move, Z-Move.
const SPECIAL_Z_MOVES: [string, string, string, string][] = [
  ["SPECIES_RAICHU_A", "ITEM_ALORAICHIUM_Z", "MOVE_THUNDERBOLT", "MOVE_STOKED_SPARKSURFER"],
  ["SPECIES_DECIDUEYE", "ITEM_DECIDIUM_Z", "MOVE_SPIRITSHACKLE", "MOVE_SINISTER_ARROW_RAID"],
  ["SPECIES_EEVEE", "ITEM_EEVIUM_Z", "MOVE_LASTRESORT", "MOVE_EXTREME_EVOBOOST"],
  ["SPECIES_INCINEROAR", "ITEM_INCINIUM_Z", "MOVE_DARKESTLARIAT", "MOVE_MALICIOUS_MOONSAULT"],
  ["SPECIES_KOMMO_O", "ITEM_KOMMONIUM_Z", "MOVE_CLANGINGSCALES", "MOVE_CLANGOROUS_SOULBLAZE"],
  ["SPECIES_LUNALA", "ITEM_LUNALIUM_Z", "MOVE_MOONGEISTBEAM", "MOVE_MENACING_MOONRAZE_MAELSTROM"],
  ["SPECIES_NECROZMA_DAWN_WINGS", "ITEM_LUNALIUM_Z", "MOVE_MOONGEISTBEAM", "MOVE_MENACING_MOONRAZE_MAELSTROM"],
  ["SPECIES_LYCANROC", "ITEM_LYCANIUM_Z", "MOVE_STONEEDGE", "MOVE_SPLINTERED_STORMSHARDS"],
  ["SPECIES_LYCANROC_N", "ITEM_LYCANIUM_Z", "MOVE_STONEEDGE", "MOVE_SPLINTERED_STORMSHARDS"],
  ["SPECIES_LYCANROC_DUSK", "ITEM_LYCANIUM_Z", "MOVE_STONEEDGE", "MOVE_SPLINTERED_STORMSHARDS"],
  ["SPECIES_MARSHADOW", "ITEM_MARSHADIUM_Z", "MOVE_SPECTRALTHIEF", "MOVE_SOUL_STEALING_7_STAR_STRIKE"],
  ["SPECIES_MEW", "ITEM_MEWNIUM_Z", "MOVE_PSYCHIC", "MOVE_GENESIS_SUPERNOVA"],
  ["SPECIES_MIMIKYU", "ITEM_MIMIKIUM_Z", "MOVE_PLAYROUGH", "MOVE_LETS_SNUGGLE_FOREVER"],
  ["SPECIES_MIMIKYU_BUSTED", "ITEM_MIMIKIUM_Z", "MOVE_PLAYROUGH", "MOVE_LETS_SNUGGLE_FOREVER"],
  ["SPECIES_PIKACHU", "ITEM_PIKANIUM_Z", "MOVE_VOLTTACKLE", "MOVE_CATASTROPIKA"],
  ["SPECIES_PIKACHU_CAP_ORIGINAL", "ITEM_PIKASHUNIUM_Z", "MOVE_THUNDERBOLT", "MOVE_10000000_VOLT_THUNDERBOLT"],
  ["SPECIES_PIKACHU_CAP_HOENN", "ITEM_PIKASHUNIUM_Z", "MOVE_THUNDERBOLT", "MOVE_10000000_VOLT_THUNDERBOLT"],
  ["SPECIES_PIKACHU_CAP_SINNOH", "ITEM_PIKASHUNIUM_Z", "MOVE_THUNDERBOLT", "MOVE_10000000_VOLT_THUNDERBOLT"],
  ["SPECIES_PIKACHU_CAP_UNOVA", "ITEM_PIKASHUNIUM_Z", "MOVE_THUNDERBOLT", "MOVE_10000000_VOLT_THUNDERBOLT"],
  ["SPECIES_PIKACHU_CAP_KALOS", "ITEM_PIKASHUNIUM_Z", "MOVE_THUNDERBOLT", "MOVE_10000000_VOLT_THUNDERBOLT"],
  ["SPECIES_PIKACHU_CAP_ALOLA", "ITEM_PIKASHUNIUM_Z", "MOVE_THUNDERBOLT", "MOVE_10000000_VOLT_THUNDERBOLT"],
  ["SPECIES_PIKACHU_CAP_PARTNER", "ITEM_PIKASHUNIUM_Z", "MOVE_THUNDERBOLT", "MOVE_10000000_VOLT_THUNDERBOLT"],
  ["SPECIES_PRIMARINA", "ITEM_PRIMARIUM_Z", "MOVE_SPARKLINGARIA", "MOVE_OCEANIC_OPERETTA"],
  ["SPECIES_SNORLAX", "ITEM_SNORLIUM_Z", "MOVE_GIGAIMPACT", "MOVE_PULVERIZING_PANCAKE"],
  ["SPECIES_SOLGALEO", "ITEM_SOLGANIUM_Z", "MOVE_SUNSTEELSTRIKE", "MOVE_SEARING_SUNRAZE_SMASH"],
  ["SPECIES_NECROZMA_DUSK_MANE", "ITEM_SOLGANIUM_Z", "MOVE_SUNSTEELSTRIKE", "MOVE_SEARING_SUNRAZE_SMASH"],
  ["SPECIES_TAPU_KOKO", "ITEM_TAPUNIUM_Z", "MOVE_NATURESMADNESS", "MOVE_GUARDIAN_OF_ALOLA"],
  ["SPECIES_TAPU_BULU", "ITEM_TAPUNIUM_Z", "MOVE_NATURESMADNESS", "MOVE_GUARDIAN_OF_ALOLA"],
  ["SPECIES_TAPU_LELE", "ITEM_TAPUNIUM_Z", "MOVE_NATURESMADNESS", "MOVE_GUARDIAN_OF_ALOLA"],
  ["SPECIES_TAPU_FINI", "ITEM_TAPUNIUM_Z", "MOVE_NATURESMADNESS", "MOVE_GUARDIAN_OF_ALOLA"],
  ["SPECIES_NECROZMA_ULTRA", "ITEM_ULTRANECROZIUM_Z", "MOVE_PHOTONGEYSER", "MOVE_LIGHT_THAT_BURNS_THE_SKY"],
];

function GetTypeBasedZMove(move: string, bank: number): string {
  let moveType = gBattleMoves(move).type;
  if (move === "MOVE_WEATHERBALL" || move === "MOVE_AURAWHEEL" || move === "MOVE_TERRAINPULSE")
    moveType = GetMoveTypeSpecial(bank, move);

  const t = typeId(moveType);
  const split = CalcMoveSplit(move, bank, bank);
  if (t < TYPE_FIRE) return moveById(moveId("MOVE_BREAKNECK_BLITZ_P") + t * 2 + split);
  else if (t >= TYPE_FAIRY) return moveById(moveId("MOVE_TWINKLE_TACKLE_P") + (t - TYPE_FAIRY) * 2 + split);
  return moveById(moveId("MOVE_BREAKNECK_BLITZ_P") + (t - 1) * 2 + split);
}

/** The signature Z-Move, MOVE_FFFF if the item is a signature Z-Crystal that doesn't fit, else MOVE_NONE. */
function GetSpecialZMove(move: string, species: string, item: string): string {
  let isSpecialZCrystal = false;
  for (const [s, i, m, z] of SPECIAL_Z_MOVES) {
    if (i === item) {
      isSpecialZCrystal = true;
      if (s === species && m === move) return z;
    }
  }
  return isSpecialZCrystal ? MOVE_FFFF : "MOVE_NONE";
}

export function DoesZMoveUsageStopMegaEvolution(bank: number): boolean {
  return !!G.newBS.zMoveData.used[bank] &&
    (G.newBS.zMoveData.partyIndex[SIDE(bank)] & gBitTable(G.battlerPartyIndexes[bank])) !== 0;
}

function DoesZMoveUsageStopDynamaxing(bank: number): boolean {
  return DoesZMoveUsageStopMegaEvolution(bank);
}

/** The Z-Move the move becomes (MOVE_FFFF for a status move's Z-version), or MOVE_NONE. move MOVE_NONE = use the
 * battler's move in slot moveIndex. */
export function CanUseZMove(bank: number, moveIndex: number, move: string): string {
  if (IS_TRANSFORMED(bank)) return "MOVE_NONE";

  if (move === "MOVE_NONE") move = G.battleMons[bank].moves[moveIndex];

  // VAR_KEYSTONE: Z-Moves need a keystone for the player's own battlers. The calculator assumes the player has one
  // (see FindPlayerKeystone), so this never blocks.
  if (!(G.battleTypeFlags & (C.BATTLE_TYPE_FRONTIER | C.BATTLE_TYPE_LINK))) {
    const position = GetBattlerPosition(bank);
    if (position === C.B_POSITION_PLAYER_LEFT || (!IsTagBattle() && position === C.B_POSITION_PLAYER_RIGHT)) {
      if (FindPlayerKeystone() === "ITEM_NONE") return "MOVE_NONE";
    }
  }

  if (IsMegaZMoveBannedBattle() || IsMega(bank) || IsRedPrimal(bank) || IsBluePrimal(bank)) return "MOVE_NONE";

  // Radical Red (per rr-calc): trainers use Z-Moves in Hardcore only (in Normal only after the game is cleared, which
  // the calculator doesn't model).
  if (RADICAL_RED() && SIDE(bank) === B_SIDE_OPPONENT
    && trainerData(G.trainerBattleOpponent_A)?.difficulty !== "hardcore") return "MOVE_NONE";

  const item = GetBankPartyData(bank).item;
  if (IsZCrystal(item) || item === "ITEM_ULTRANECROZIUM_Z") {
    const zMove = GetSpecialZMove(move, SPECIES(bank), item);
    if (zMove !== "MOVE_NONE" && zMove !== MOVE_FFFF) return zMove;

    // The Z-Crystal's hold-effect parameter is the type id it powers.
    if (move !== "MOVE_NONE" && zMove !== MOVE_FFFF && typeId(gBattleMoves(move).type) === ItemId_GetHoldEffectParam(item)) {
      if (SPLIT(move) === C.SPLIT_STATUS) return MOVE_FFFF;
      return GetTypeBasedZMove(move, bank);
    }
  }
  return "MOVE_NONE";
}

export function ReplaceWithZMoveRuntime(bankAtk: number, move: string): string {
  if (G.newBS.zMoveData.toBeUsed[bankAtk] && !G.newBS.zMoveData.used[bankAtk] && SPLIT(move) !== C.SPLIT_STATUS) {
    const zMove = CanUseZMove(bankAtk, 0xff, move);
    if (zMove !== "MOVE_NONE") move = zMove;
  } else if (IsDynamaxed(bankAtk) || (G.newBS.dynamaxData.toBeUsed[bankAtk] && !G.newBS.dynamaxData.used[bankAtk])) {
    if (IsRaidBattle() && bankAtk === BANK_RAID_BOSS() && IsRaidBossUsingRegularMove(bankAtk, move)) return move;
    const maxMove = GetMaxMoveByMove(bankAtk, move);
    if (maxMove !== "MOVE_NONE") move = maxMove;
  }
  return move;
}

// ---------- Also needed by the other bridge files ----------

/** IsChoiceAbility (ability_util.c) */
export function IsChoiceAbility(ability: string): boolean {
  return ability === "ABILITY_GORILLATACTICS";
}

/** IsMultiscaleAbility (ability_util.c) */
export function IsMultiscaleAbility(ability: string): boolean {
  return ability === "ABILITY_MULTISCALE" || ability === "ABILITY_SHADOWSHIELD";
}

/** UnnerveOnOpposingField (ability_util.c). As One abilities are included only if the build defines them. */
export function UnnerveOnOpposingField(bank: number): boolean {
  return ABILITY_ON_OPPOSING_FIELD(bank, "ABILITY_UNNERVE") !== 0
    || (abilityDefined("ABILITY_ASONE_GRIM") && ABILITY_ON_OPPOSING_FIELD(bank, "ABILITY_ASONE_GRIM") !== 0)
    || (abilityDefined("ABILITY_ASONE_CHILLING") && ABILITY_ON_OPPOSING_FIELD(bank, "ABILITY_ASONE_CHILLING") !== 0);
}
const abilityDefined = (a: string) => abilityId(a) !== 0;

/** IsPrimalSpecies (mega.c) */
export function IsPrimalSpecies(species: string): boolean {
  return IsBluePrimalSpecies(species) || IsRedPrimalSpecies(species);
}

/** GetPrimalSpecies (mega.c): the Primal form a species reaches holding item, or "SPECIES_NONE". */
export function GetPrimalSpecies(species: string, item: string): string {
  for (const e of megaEvolutions(species)) if (e.unknown === "PRIMAL" && e.param === item) return e.targetSpecies;
  return "SPECIES_NONE";
}

/** IsSpecialZCrystal (set_z_effect.c): a signature Z-Crystal (one in the special Z-Move table). */
export function IsSpecialZCrystal(item: string): boolean {
  return SPECIAL_Z_MOVES.some((e) => e[1] === item);
}
