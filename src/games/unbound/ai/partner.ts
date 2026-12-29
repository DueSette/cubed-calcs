// The doubles partner pass (ai_partner.c): how good a move is when the AI aims it at its own ally. It rewards moves
// that help the partner (feeding an absorbing ability, Helping Hand, weather the partner likes, healing it...).
// AIScript_Partner is called by the score passes in positives.ts when the target is the attacker's partner.

import {
  IncreaseDoublesDamageViabilityToScore, IncreaseHealPartnerViability, IncreaseHelpingHandViability,
  IncreasePsychUpViability, IncreaseStatusViability, GetBankFightingStyle, IsClassDoublesTeamSupport,
  IsClassDoublesTotalTeamSupport,
} from "./advanced.ts";
import {
  AI_SpecialTypeCalc, CalcMoveSplit, CanBeConfused, CanKnockOffItem, CanStatBeLowered, CheckContact, CheckGrounding,
  CheckTableForMovesEffect, DoesProtectionMoveBlockMove, GetAbilityLocation, GetBaseMoveTarget, GetMoveTypeSpecial,
  IsBerry, IsOfType, IsPlusMinusAbility, IsRaidBattle, IsTargetAbilityIgnored, IsTrickRoomActive, ITEM_EFFECT,
  ItemEffectIgnoresSunAndRain, MathMin, MoveInMoveset, SpeedCalc, SPLIT, TypeCalc,
} from "./bridge.ts";
import { gAbilityRatings, gBattleMoves, gStatLoweringMoveEffects } from "./data.ts";
import {
  AI_STAT_CAN_RISE, ABILITY, BATTLER_ALIVE, C, FOE, G, ITEM, PARTNER, SIDE, STAT_ATK, STAT_DEF, STAT_SPATK, STAT_SPDEF,
  STAT_SPEED, STAT_STAGE, STAT_STAGE_MAX, toU8, RADICAL_RED, type AIScript,
} from "./state.ts";
import {
  Can2HKO, CanKnockOut, DamagingAllHitMoveTypeInMoveset, DamagingMoveInMoveset, DamagingMoveTypeInMoveset,
  GetAIAbility, GoodIdeaToBurnSelf, GoodIdeaToFrostbiteSelf, GoodIdeaToParalyzeSelf, GoodIdeaToPoisonSelf, GoodIdeaToRaiseSpeedAgainst,
  IncreaseViability, IsValidMovePrediction, IsWeakestContactMoveWithBestAccuracy, MoveEffectInMoveset,
  MoveKnocksOutXHits, MoveWouldHitFirst, RealPhysicalMoveInMoveset, SpecialMoveInMoveset, TryReplaceMoveWithZMove,
} from "./util.ts";

/** BEST_DOUBLES_KO_SCORE (include/new/ai_util.h): DOUBLES_INCREASE_HIT_FOE * 2 + DOUBLES_INCREASE_KO_FOE * 2. */
const BEST_DOUBLES_KO_SCORE = 4 + 4 + 2 + 2;

/** AIScript_Partner(bankAtk, bankAtkPartner, originalMove, originalViability, data): the new viability (u8). */
export function AIScript_Partner(
  bankAtk: number, bankAtkPartner: number, originalMove: string, originalViability: number, data: AIScript,
): number {
  const fightingStyle = GetBankFightingStyle(bankAtk);
  const partnerClass = GetBankFightingStyle(bankAtkPartner);
  let viability = originalViability; // s16

  const bankDef = bankAtkPartner; // what INCREASE_STATUS_VIABILITY aims at
  const move = TryReplaceMoveWithZMove(bankAtk, bankAtkPartner, originalMove);
  const moveEffect = gBattleMoves(move).effect;
  const moveType = GetMoveTypeSpecial(bankAtk, move);
  const partnerMove = data.partnerMove;

  const atkPartnerItemEffect = ITEM_EFFECT(bankAtkPartner);
  let atkAbility = GetAIAbility(bankAtk, data.foe1, move);
  let atkPartnerAbility = data.atkPartnerAbility;

  if (IsTargetAbilityIgnored(atkPartnerAbility, atkAbility, move)) atkPartnerAbility = "ABILITY_NONE";

  const moveSplit = CalcMoveSplit(move, bankAtk, bankDef);
  const partnerProtects = DoesProtectionMoveBlockMove(bankAtk, bankAtkPartner, move, partnerMove);
  const onlyHitsBothFoes = GetBaseMoveTarget(move, bankAtk) === C.MOVE_TARGET_BOTH;

  const helpingHand = () => (viability = IncreaseHelpingHandViability(viability, fightingStyle));
  const healPartner = () => (viability = IncreaseHealPartnerViability(viability, fightingStyle, bankAtkPartner));
  const statusViability = (boost: number) =>
    (viability = IncreaseStatusViability(viability, fightingStyle, boost, bankAtk, bankDef));
  // Partners don't need to fear wasting a turn on a later speed drop, so either foe is enough here.
  const goodIdeaToRaisePartnerSpeed = (amount: number) =>
    AI_STAT_CAN_RISE(bankAtkPartner, STAT_SPEED) &&
    (GoodIdeaToRaiseSpeedAgainst(bankAtkPartner, data.foe1, amount, SpeedCalc(bankAtkPartner), SpeedCalc(data.foe1)) ||
      GoodIdeaToRaiseSpeedAgainst(bankAtkPartner, data.foe2, amount, SpeedCalc(bankAtkPartner), SpeedCalc(data.foe2)));
  // Quirk: used inside the Justified / Rattled cases, where the partner's ability can't be Sticky Hold.
  const partnerHasStickyHold = () => (atkPartnerAbility as string) === "ABILITY_STICKYHOLD";
  const partnerMoveIsSkillSwap = () =>
    G.chosenMovesByBanks[bankAtkPartner] !== "MOVE_NONE" &&
    G.battleStruct.moveTarget[bankAtkPartner] === bankAtk &&
    gBattleMoves(partnerMove).effect === "EFFECT_SKILL_SWAP";

  if (!partnerProtects && !onlyHitsBothFoes) {
    // Abilities of the partner that a move of a given type (or kind) triggers.
    partnerAbility: switch (atkPartnerAbility) {
      case "ABILITY_VOLTABSORB":
        if (moveType === "Electric") healPartner();
        break;
      case "ABILITY_MOTORDRIVE":
        if (moveType === "Electric" && !IsClassDoublesTotalTeamSupport(partnerClass) && goodIdeaToRaisePartnerSpeed(1))
          helpingHand();
        break;
      case "ABILITY_LIGHTNINGROD":
        if (
          moveType === "Electric" &&
          !IsClassDoublesTotalTeamSupport(partnerClass) &&
          SpecialMoveInMoveset(bankAtkPartner) &&
          AI_STAT_CAN_RISE(bankAtkPartner, STAT_SPATK)
        )
          helpingHand();
        break;

      case "ABILITY_WATERABSORB":
      case "ABILITY_DRYSKIN":
        if (moveType === "Water") healPartner();
        break;
      case "ABILITY_STORMDRAIN":
        if (
          moveType === "Water" &&
          !IsClassDoublesTotalTeamSupport(partnerClass) &&
          SpecialMoveInMoveset(bankAtkPartner) &&
          AI_STAT_CAN_RISE(bankAtkPartner, STAT_SPATK)
        )
          helpingHand();
        break;

      case "ABILITY_FLASHFIRE":
        if (
          moveType === "Fire" &&
          !IsClassDoublesTotalTeamSupport(partnerClass) &&
          DamagingMoveTypeInMoveset(bankAtkPartner, "Fire") &&
          !(G.resourceFlags[bankAtkPartner] & C.RESOURCE_FLAG_FLASH_FIRE)
        )
          helpingHand();
        break;

      case "ABILITY_SAPSIPPER":
        if (
          moveType === "Grass" &&
          !IsClassDoublesTotalTeamSupport(partnerClass) &&
          RealPhysicalMoveInMoveset(bankAtkPartner) &&
          AI_STAT_CAN_RISE(bankAtkPartner, STAT_ATK)
        )
          helpingHand();
        break;

      case "ABILITY_JUSTIFIED":
        if (
          moveType === "Dark" &&
          moveSplit !== C.SPLIT_STATUS &&
          !IsClassDoublesTotalTeamSupport(partnerClass) &&
          (moveEffect !== "EFFECT_KNOCK_OFF" || partnerHasStickyHold() || !CanKnockOffItem(bankAtkPartner)) &&
          RealPhysicalMoveInMoveset(bankAtkPartner) &&
          AI_STAT_CAN_RISE(bankAtkPartner, STAT_ATK) &&
          !MoveKnocksOutXHits(move, bankAtk, bankAtkPartner, 1)
        )
          helpingHand();
        break;

      case "ABILITY_RATTLED":
        if (
          moveSplit !== C.SPLIT_STATUS &&
          !IsClassDoublesTotalTeamSupport(partnerClass) &&
          (moveType === "Dark" || moveType === "Ghost" || moveType === "Bug") &&
          (moveEffect !== "EFFECT_KNOCK_OFF" || partnerHasStickyHold() || !CanKnockOffItem(bankAtkPartner)) &&
          (moveEffect !== "EFFECT_EAT_BERRY" || partnerHasStickyHold() || !IsBerry(ITEM(bankAtkPartner))) &&
          !IsTrickRoomActive() &&
          goodIdeaToRaisePartnerSpeed(1) &&
          !MoveKnocksOutXHits(move, bankAtk, bankAtkPartner, 1)
        )
          helpingHand();
        break;
      case "ABILITY_STEAMENGINE":
        if (
          moveSplit !== C.SPLIT_STATUS &&
          !IsClassDoublesTotalTeamSupport(partnerClass) &&
          (moveType === "Water" || moveType === "Fire") &&
          !IsTrickRoomActive() &&
          goodIdeaToRaisePartnerSpeed(6) &&
          !MoveKnocksOutXHits(move, bankAtk, bankAtkPartner, 1)
        )
          helpingHand();
        break;

      case "ABILITY_CONTRARY":
        if (!IsClassDoublesTotalTeamSupport(partnerClass) && CheckTableForMovesEffect(move, gStatLoweringMoveEffects))
          helpingHand();
        break;

      // Defiant and Competitive are left out on purpose: an ally's stat drop doesn't trigger them.

      case "ABILITY_MUMMY": {
        // Quirk: the attacker's speed is kept in a u8, so only its low byte is compared with the foes' speeds.
        const atkSpd = toU8(SpeedCalc(bankAtk));
        if (SpeedCalc(data.foe1) < atkSpd) {
          if (CanKnockOut(data.foe1, bankAtk)) break partnerAbility; // foe 1 KOs before Mummy pays off
        } else if (Can2HKO(data.foe1, bankAtk)) break partnerAbility;

        if (SpeedCalc(data.foe2) < atkSpd) {
          if (CanKnockOut(data.foe2, bankAtk)) break partnerAbility;
        } else if (Can2HKO(data.foe2, bankAtk)) break partnerAbility;

        // Hand the partner's Mummy to an attacker stuck with a bad ability.
        if (atkAbility === "ABILITY_TRUANT" || atkAbility === "ABILITY_SLOWSTART" || atkAbility === "ABILITY_DEFEATIST") {
          if (
            CheckContact(move, bankAtk, bankAtkPartner) &&
            !partnerMoveIsSkillSwap() &&
            !(TypeCalc(move, bankAtk, bankAtkPartner, null) & C.MOVE_RESULT_NO_EFFECT) &&
            IsWeakestContactMoveWithBestAccuracy(move, bankAtk, bankAtkPartner)
          )
            viability = IncreaseDoublesDamageViabilityToScore(viability, fightingStyle, BEST_DOUBLES_KO_SCORE, bankAtk, bankAtkPartner);
        }
        break;
      }
    }
  }

  moveEffectSwitch: switch (moveEffect) {
    case "EFFECT_ATTACK_UP":
      if (
        move === "MOVE_HOWL" &&
        atkPartnerAbility !== "ABILITY_CONTRARY" &&
        atkPartnerAbility !== "ABILITY_SOUNDPROOF" &&
        AI_STAT_CAN_RISE(bankAtkPartner, STAT_ATK)
      )
        helpingHand();
      break;

    case "EFFECT_SPECIAL_DEFENSE_UP":
      if (
        move === "MOVE_AROMATICMIST" &&
        !partnerProtects &&
        atkPartnerAbility !== "ABILITY_CONTRARY" &&
        AI_STAT_CAN_RISE(bankAtkPartner, STAT_SPDEF)
      )
        helpingHand();
      break;

    case "EFFECT_EVASION_UP":
      if (
        move === "MOVE_ACUPRESSURE" &&
        !partnerProtects &&
        atkPartnerAbility !== "ABILITY_CONTRARY" &&
        !IsClassDoublesTotalTeamSupport(partnerClass)
      )
        helpingHand();
      break;

    case "EFFECT_ATK_SPATK_UP":
      switch (move) {
        case "MOVE_ROTOTILLER":
          if (
            IsOfType(bankAtkPartner, "Grass") &&
            atkPartnerAbility !== "ABILITY_CONTRARY" &&
            CheckGrounding(bankAtkPartner) &&
            (AI_STAT_CAN_RISE(bankAtkPartner, STAT_ATK) || AI_STAT_CAN_RISE(bankAtkPartner, STAT_SPATK)) &&
            !IsClassDoublesTotalTeamSupport(partnerClass) &&
            DamagingMoveInMoveset(bankAtkPartner)
          )
            helpingHand();
          break;
        case "MOVE_GEARUP":
          if (
            IsPlusMinusAbility(atkPartnerAbility) &&
            (AI_STAT_CAN_RISE(bankAtkPartner, STAT_ATK) || AI_STAT_CAN_RISE(bankAtkPartner, STAT_SPATK)) &&
            !IsClassDoublesTotalTeamSupport(partnerClass) &&
            DamagingMoveInMoveset(bankAtkPartner)
          )
            helpingHand();
          break;
      }
      break;

    case "EFFECT_COSMIC_POWER":
      if (
        move === "MOVE_MAGNETICFLUX" &&
        IsPlusMinusAbility(atkPartnerAbility) &&
        (AI_STAT_CAN_RISE(bankAtkPartner, STAT_DEF) || AI_STAT_CAN_RISE(bankAtkPartner, STAT_SPDEF))
      )
        helpingHand();
      break;

    case "EFFECT_RESTORE_HP":
      switch (move) {
        case "MOVE_PURIFY": {
          const status = G.battleMons[bankAtkPartner].status1;
          if (status !== 0 && !partnerProtects) {
            // The "good idea to have this status" checks look at the partner as if it were healthy.
            if (status & C.STATUS1_PSN_ANY) {
              G.battleMons[bankAtkPartner].status1 = 0;
              if (!GoodIdeaToPoisonSelf(bankAtkPartner)) helpingHand();
              G.battleMons[bankAtkPartner].status1 = status;
            } else if (status & C.STATUS1_BURN) {
              G.battleMons[bankAtkPartner].status1 = 0;
              if (!GoodIdeaToBurnSelf(bankAtkPartner)) helpingHand();
              G.battleMons[bankAtkPartner].status1 = status;
            } else if (status & C.STATUS1_PARALYSIS) {
              G.battleMons[bankAtkPartner].status1 = 0;
              if (!GoodIdeaToParalyzeSelf(bankAtkPartner)) helpingHand();
              G.battleMons[bankAtkPartner].status1 = status;
            } else if (status & C.STATUS1_FREEZE) {
              if (!RADICAL_RED()) helpingHand(); // FROSTBITE is off in Unbound's config.h
              else {
                // Radical Red is built with FROSTBITE: cure it unless the partner wants to be frostbitten.
                G.battleMons[bankAtkPartner].status1 = 0;
                if (!GoodIdeaToFrostbiteSelf(bankAtkPartner)) helpingHand();
                G.battleMons[bankAtkPartner].status1 = status;
              }
            } else if (status & C.STATUS1_SLEEP) {
              if (
                (partnerMove !== "MOVE_SLEEPTALK" && partnerMove !== "MOVE_SNORE") ||
                !MoveWouldHitFirst(move, bankAtk, bankAtkPartner)
              )
                helpingHand();
            }
          }
          break;
        }
        case "MOVE_LIFEDEW":
        case "MOVE_JUNGLEHEALING":
          if (!partnerProtects) healPartner();
          break;
        case "MOVE_G_MAX_FINALE_P":
        case "MOVE_G_MAX_FINALE_S":
          healPartner();
          break;
      }
      break;

    case "EFFECT_SWAGGER":
      if (
        STAT_STAGE(bankAtkPartner, STAT_ATK) < STAT_STAGE_MAX &&
        !IsClassDoublesTotalTeamSupport(partnerClass) &&
        (!CanBeConfused(bankAtkPartner, bankAtk, true) ||
          atkPartnerItemEffect === "HOLD_EFFECT_CURE_CONFUSION" ||
          atkPartnerItemEffect === "HOLD_EFFECT_CURE_STATUS")
      )
        helpingHand();
      break;

    case "EFFECT_FLATTER":
      if (
        STAT_STAGE(bankAtkPartner, STAT_SPATK) < STAT_STAGE_MAX &&
        !IsClassDoublesTotalTeamSupport(partnerClass) &&
        (!CanBeConfused(bankAtkPartner, bankAtk, true) ||
          atkPartnerItemEffect === "HOLD_EFFECT_CURE_CONFUSION" ||
          atkPartnerItemEffect === "HOLD_EFFECT_CURE_STATUS")
      )
        helpingHand();
      break;

    case "EFFECT_SANDSTORM":
      if (
        atkPartnerAbility === "ABILITY_SANDVEIL" ||
        atkPartnerAbility === "ABILITY_SANDRUSH" ||
        atkPartnerAbility === "ABILITY_SANDFORCE" ||
        atkPartnerAbility === "ABILITY_OVERCOAT" ||
        atkPartnerAbility === "ABILITY_MAGICGUARD" ||
        atkPartnerItemEffect === "HOLD_EFFECT_SAFETY_GOGGLES" ||
        IsOfType(bankAtkPartner, "Rock") ||
        IsOfType(bankAtkPartner, "Steel") ||
        IsOfType(bankAtkPartner, "Ground") ||
        MoveInMoveset("MOVE_SHOREUP", bankAtkPartner) ||
        MoveInMoveset("MOVE_WEATHERBALL", bankAtkPartner)
      ) {
        if (IsClassDoublesTeamSupport(fightingStyle)) viability = IncreaseViability(viability, 17);
        else statusViability(2);
      }
      break;

    case "EFFECT_RAIN_DANCE":
      if (
        !ItemEffectIgnoresSunAndRain(atkPartnerItemEffect) &&
        (MoveEffectInMoveset("EFFECT_THUNDER", bankAtkPartner) ||
          MoveInMoveset("MOVE_WEATHERBALL", bankAtkPartner) ||
          atkPartnerItemEffect === "HOLD_EFFECT_DAMP_ROCK" ||
          atkPartnerAbility === "ABILITY_SWIFTSWIM" ||
          atkPartnerAbility === "ABILITY_FORECAST" ||
          atkPartnerAbility === "ABILITY_HYDRATION" ||
          atkPartnerAbility === "ABILITY_RAINDISH" ||
          atkPartnerAbility === "ABILITY_DRYSKIN" ||
          MoveEffectInMoveset("EFFECT_THUNDER", bankAtkPartner) ||
          MoveInMoveset("MOVE_WEATHERBALL", bankAtkPartner) ||
          DamagingMoveTypeInMoveset(bankAtkPartner, "Water"))
      ) {
        if (IsClassDoublesTeamSupport(fightingStyle)) viability = IncreaseViability(viability, 17);
        else statusViability(2);
      }
      break;

    case "EFFECT_SUNNY_DAY":
      if (
        !ItemEffectIgnoresSunAndRain(atkPartnerItemEffect) &&
        (atkPartnerAbility === "ABILITY_CHLOROPHYLL" ||
          atkPartnerAbility === "ABILITY_FLOWERGIFT" ||
          atkPartnerAbility === "ABILITY_FORECAST" ||
          atkPartnerAbility === "ABILITY_LEAFGUARD" ||
          atkPartnerAbility === "ABILITY_SOLARPOWER" ||
          atkPartnerAbility === "ABILITY_HARVEST" ||
          MoveEffectInMoveset("EFFECT_SOLARBEAM", bankAtkPartner) ||
          MoveEffectInMoveset("EFFECT_MORNING_SUN", bankAtkPartner) ||
          MoveInMoveset("MOVE_WEATHERBALL", bankAtkPartner) ||
          MoveInMoveset("MOVE_GROWTH", bankAtkPartner) ||
          DamagingMoveTypeInMoveset(bankAtkPartner, "Fire"))
      ) {
        if (IsClassDoublesTeamSupport(fightingStyle)) viability = IncreaseViability(viability, 17);
        else statusViability(2);
      }
      break;

    case "EFFECT_HAIL":
      if (
        atkPartnerAbility === "ABILITY_SNOWCLOAK" ||
        atkPartnerAbility === "ABILITY_ICEBODY" ||
        atkPartnerAbility === "ABILITY_FORECAST" ||
        atkPartnerAbility === "ABILITY_SLUSHRUSH" ||
        atkPartnerAbility === "ABILITY_MAGICGUARD" ||
        atkPartnerAbility === "ABILITY_OVERCOAT" ||
        MoveInMoveset("MOVE_BLIZZARD", bankAtkPartner) ||
        MoveInMoveset("MOVE_AURORAVEIL", bankAtkPartner) ||
        MoveInMoveset("MOVE_WEATHERBALL", bankAtkPartner)
      ) {
        if (IsClassDoublesTeamSupport(fightingStyle)) viability = IncreaseViability(viability, 17);
        else statusViability(2);
      }
      break;

    case "EFFECT_BEAT_UP":
      switch (atkPartnerAbility) {
        case "ABILITY_JUSTIFIED":
          if (
            moveType === "Dark" &&
            moveSplit !== C.SPLIT_STATUS &&
            RealPhysicalMoveInMoveset(bankAtkPartner) &&
            AI_STAT_CAN_RISE(bankAtkPartner, STAT_ATK) &&
            !MoveKnocksOutXHits(move, bankAtk, bankAtkPartner, 1)
          )
            helpingHand();
          break;
        case "ABILITY_STAMINA":
          if (
            moveSplit !== C.SPLIT_STATUS &&
            AI_STAT_CAN_RISE(bankAtkPartner, STAT_DEF) &&
            !MoveKnocksOutXHits(move, bankAtk, bankAtkPartner, 1)
          )
            helpingHand();
          break;
        case "ABILITY_COTTONDOWN":
          if (moveSplit !== C.SPLIT_STATUS && !MoveKnocksOutXHits(move, bankAtk, bankAtkPartner, 1)) {
            const foe1 = FOE(bankAtk);
            const foe2 = PARTNER(foe1);
            const foe1Ability = ABILITY(foe1);
            const foe2Ability = ABILITY(foe2);

            // Cotton Down would help a foe with Contrary or Mirror Armor.
            if (BATTLER_ALIVE(foe1) && (foe1Ability === "ABILITY_CONTRARY" || foe1Ability === "ABILITY_MIRRORARMOR"))
              break moveEffectSwitch;
            if (BATTLER_ALIVE(foe2) && (foe2Ability === "ABILITY_CONTRARY" || foe2Ability === "ABILITY_MIRRORARMOR"))
              break moveEffectSwitch;

            if (
              CanStatBeLowered(STAT_SPEED, foe1, bankAtk, foe1Ability) ||
              CanStatBeLowered(STAT_SPEED, foe2, bankAtk, foe2Ability)
            )
              helpingHand();
          }
          break;
      }
      break;

    case "EFFECT_HELPING_HAND":
      if (!IsClassDoublesTotalTeamSupport(partnerClass)) {
        if (move === "MOVE_DECORATE") {
          if (atkPartnerAbility !== "ABILITY_CONTRARY" && !partnerProtects) {
            if (RealPhysicalMoveInMoveset(bankAtkPartner) && AI_STAT_CAN_RISE(bankAtkPartner, STAT_ATK)) helpingHand();
            else if (SpecialMoveInMoveset(bankAtkPartner) && AI_STAT_CAN_RISE(bankAtkPartner, STAT_SPATK)) helpingHand();
          }
        } else if (move === "MOVE_COACHING" && !partnerProtects) {
          if (
            AI_STAT_CAN_RISE(bankAtkPartner, STAT_ATK) &&
            atkPartnerAbility !== "ABILITY_CONTRARY" &&
            RealPhysicalMoveInMoveset(bankAtkPartner)
          )
            helpingHand();
        } else if (
          partnerMove !== "MOVE_NONE" &&
          !partnerProtects &&
          SPLIT(partnerMove) !== C.SPLIT_STATUS &&
          (!IsRaidBattle() || !G.newBS.dynamaxData.raidShieldsUp)
        ) {
          // Plain Helping Hand: pointless if the partner's single-target attack already KOs.
          const chosen = G.chosenMovesByBanks[bankAtkPartner];
          if (
            chosen !== "MOVE_NONE" &&
            SIDE(G.battleStruct.moveTarget[bankAtkPartner]) !== SIDE(bankAtkPartner) &&
            !(GetBaseMoveTarget(chosen, bankAtkPartner) & C.MOVE_TARGET_SPREAD) &&
            MoveKnocksOutXHits(chosen, bankAtkPartner, G.battleStruct.moveTarget[bankAtkPartner], 1)
          )
            break moveEffectSwitch;

          helpingHand();
        }
      }
      break;

    case "EFFECT_PSYCH_UP":
      if (move !== "MOVE_SPECTRALTHIEF") viability = IncreasePsychUpViability(viability, fightingStyle, bankAtk, bankAtkPartner);
      break;

    case "EFFECT_SKILL_SWAP":
    case "EFFECT_ROLE_PLAY": {
      atkAbility = GetAbilityLocation(bankAtk).value; // the real ability this time

      const attackerHasBadAbility =
        atkAbility === "ABILITY_TRUANT" || atkAbility === "ABILITY_SLOWSTART" || atkAbility === "ABILITY_DEFEATIST";
      const partnerHasBadAbility =
        atkPartnerAbility === "ABILITY_TRUANT" ||
        atkPartnerAbility === "ABILITY_SLOWSTART" ||
        atkPartnerAbility === "ABILITY_DEFEATIST";

      switch (move) {
        case "MOVE_WORRYSEED":
        case "MOVE_GASTROACID":
        case "MOVE_SIMPLEBEAM":
          if (!partnerProtects && partnerHasBadAbility) helpingHand();
          break;
        case "MOVE_ENTRAINMENT":
          if (!partnerProtects && partnerHasBadAbility && gAbilityRatings(atkAbility) >= 0) helpingHand();
          break;
        case "MOVE_SKILLSWAP":
          if (!partnerProtects && !attackerHasBadAbility && partnerHasBadAbility) helpingHand();
          break;
        case "MOVE_ROLEPLAY":
          if (!partnerProtects && attackerHasBadAbility && !partnerHasBadAbility)
            viability = IncreaseDoublesDamageViabilityToScore(viability, fightingStyle, BEST_DOUBLES_KO_SCORE, bankAtk, bankAtkPartner);
          break;
      }
      break;
    }

    case "EFFECT_TYPE_CHANGES": {
      const p = G.battleMons[bankAtkPartner];
      // Make a Wonder Guard partner pure Water (fewer weaknesses). Quirk: type3 is almost never Water, so the
      // check passes even when the partner is already pure Water.
      if (
        move === "MOVE_SOAK" &&
        !partnerProtects &&
        atkPartnerAbility === "ABILITY_WONDERGUARD" &&
        (p.type1 !== "Water" || p.type2 !== "Water" || p.type3 !== "Water")
      )
        helpingHand();
      break;
    }

    case "EFFECT_HEAL_TARGET":
      if (!partnerProtects) healPartner();
      break;

    case "EFFECT_FIELD_EFFECTS":
      switch (move) {
        case "MOVE_IONDELUGE": {
          const foe1Move = IsValidMovePrediction(data.foe1, bankAtkPartner);
          // Quirk: the second foe's prediction is read from foe 1 again.
          const foe2Move = IsValidMovePrediction(data.foe1, bankAtkPartner);

          if (
            atkPartnerAbility === "ABILITY_VOLTABSORB" ||
            atkPartnerAbility === "ABILITY_MOTORDRIVE" ||
            atkPartnerAbility === "ABILITY_LIGHTNINGROD"
          ) {
            if (
              foe1Move !== "MOVE_NONE" &&
              GetMoveTypeSpecial(data.foe1, foe1Move) === "Normal" &&
              !DoesProtectionMoveBlockMove(data.foe1, bankAtkPartner, foe1Move, partnerMove)
            )
              statusViability(2);
            else if (
              foe2Move !== "MOVE_NONE" &&
              GetMoveTypeSpecial(data.foe2, foe2Move) === "Normal" &&
              !DoesProtectionMoveBlockMove(data.foe2, bankAtkPartner, foe2Move, partnerMove)
            )
              statusViability(2);
          }
          break;
        }
      }
      break;

    case "EFFECT_TEAM_EFFECTS":
      switch (move) {
        case "MOVE_MAGNETRISE":
          if (
            CheckGrounding(bankAtk) === C.GROUNDED &&
            DamagingAllHitMoveTypeInMoveset(bankAtkPartner, "Ground") &&
            !(AI_SpecialTypeCalc("MOVE_EARTHQUAKE", bankAtkPartner, bankAtk) &
              (C.MOVE_RESULT_DOESNT_AFFECT_FOE | C.MOVE_RESULT_NOT_VERY_EFFECTIVE))
          )
            statusViability(2);
          break;
      }
      break;

    case "EFFECT_INSTRUCT_AFTER_YOU_QUASH":
      if (!partnerProtects) {
        switch (move) {
          case "MOVE_AFTERYOU":
            if (
              !MoveWouldHitFirst(partnerMove, bankAtkPartner, data.foe1) ||
              !MoveWouldHitFirst(partnerMove, bankAtkPartner, data.foe2)
            ) {
              const e = gBattleMoves(partnerMove).effect;
              if (e === "EFFECT_COUNTER" || e === "EFFECT_MIRROR_COAT") break; // those want to go last
              helpingHand();
            }
            break;

          case "MOVE_INSTRUCT": {
            const instructedMove = !MoveWouldHitFirst(move, bankAtk, bankAtkPartner)
              ? partnerMove
              : G.lastPrintedMoves[bankAtkPartner];

            if (instructedMove !== "MOVE_NONE" && SPLIT(instructedMove) !== C.SPLIT_STATUS) {
              if (GetBaseMoveTarget(instructedMove, bankAtkPartner) & (C.MOVE_TARGET_BOTH | C.MOVE_TARGET_ALL))
                helpingHand();
              else viability = IncreaseViability(viability, 1); // a last resort above the flat 100
            }
            break;
          }
        }
      }
      break;
  }

  return toU8(MathMin(viability, 255));
}
