# Porting Pokémon Unbound's AI to TypeScript

The AI decides, each turn, which move the opponent uses, whether it switches, or whether it uses an item. This folder
ports that decision from **Complete Fire Red Upgrade** (CFRU, Skeli789/Complete-Fire-Red-Upgrade @ b637a27), the
engine Unbound runs on, so the calculator can show the **odds** of each choice. Sources: `data-source/unbound/cfru/`
(git-ignored; fetched by `scripts/download-unbound.sh`). The AI is `src/Battle_AI/*.c`; the functions it calls live
in `src/*.c`. Build every rule **as if `UNBOUND` is defined**, with the other switches as `src/config.h` sets them.
`src/games/unbound/PORTING.md` has the general Unbound rules; `src/ai/` is the Inclement port this one is modelled on.

The source has no licence: we take its **rules** and write our own code. Translate the logic faithfully (same
conditions, same order, same integer arithmetic, same bugs), but don't paste C text or C comments. Write short
comments in your own words where a rule is surprising. Mark game quirks and bugs with `// Quirk:`.

## Files

| File | Ports | Exports |
| --- | --- | --- |
| `state.ts` | the globals (include/battle.h, include/new/ram_locs*.h), macros of src/defines_battle.h | `G`, `setState`, `C`, `emptyState`, macros (`ABILITY`, `SIDE`, `STAT_STAGE`...), int helpers |
| `data.ts` | gBattleMoves, gBaseStats, item tables, gSpecial*Flags, gAbilityRatings, gTrainers (over `src/data/unbound.ts`) | `gBattleMoves(move)`, `gBaseStats(species)`, `ItemId_*`, ... |
| `bridge.ts` | re-exports the `bridge_*.ts` files: every function the AI calls that is defined outside `src/Battle_AI/` | same names as C |
| `bridge_damage.ts` | damage_calc.c: AI_CalcDmg & co., type calcs, GetMoveTypeSpecial; the engine adapter | see the inventory below |
| `bridge_battle.ts` | battle_util.c | see the inventory |
| `bridge_misc.ts` | util.c, pokemon.c, item.c, end_turn.c, switching.c, general_bs_commands.c, battle_script_util.c, accuracy_calc.c, attackcanceler.c, battle_start_turn_start.c, multi.c, frontier.c, build_pokemon.c, vars/flags | see the inventory |
| `bridge_ability.ts` | ability_util.c, stat_buffs.c, form_change.c, mega.c, dynamax.c, set_z_effect.c | see the inventory |
| `util.ts` | ai_util.c, first half: `AIRandom` … `ClearMovePredictionsOnBank` (lines 1–2861) | its functions, and re-exports `util_b.ts` |
| `util_b.ts` | ai_util.c, second half: `BadIdeaToPutToSleep` … `DecreaseViability` (line 2862–end) | its functions |
| `negatives.ts` | ai_negatives.c | `AIScript_Negatives` |
| `positives.ts` | ai_positives.c | `AIScript_Positives` |
| `partner.ts` | ai_partner.c | `AIScript_Partner` |
| `advanced.ts` | ai_advanced.c | everything declared in include/new/ai_advanced.h |
| `switching.ts` | ai_switching.c | everything declared in include/new/ai_switching.h |
| `master.ts` | ai_master.c, and the controller code that drives it (battle_controller_opponent.c: OpponentHandleChooseMove, OpponentHandleChoosePokemon, ShouldAIChooseAction, TryRechoosePartnerMove) | the public API: `aiTurn`, `predictTurn`, `predictReplacement` |
| `scenario.ts` | — | `buildState(scenario)` (the shared `Scenario` of `src/ai/scenario.ts`) |
| `worker.ts` | — | the Web Worker (protocol of `src/ai/worker.ts`) |

`master.ts` returns the same types as `src/ai/main.ts` (`AiChoice`, `TurnPrediction`, `MoveScoreStats`; import the
types from there) and reuses `src/ai/rng.ts` (`Rng`, `Budget`, `Rng.enumerate`) for the odds. `predictTurn(build,
aiBattler, budget?)` and `predictReplacement(build, aiBattler, budget?)` take a `() => BattleState` builder (call
`setState(build())` per run, like `src/ai/main.ts`).

### The ai_util.c split

`util.ts` (lines 1–2861): AIRandom, CanKillAFoe, CanKnockOut, CanKnockOutWithFasterMove, Can2HKO, GetCan2HKO,
CanKnockOutAfterHealing, CanKnockOutWithoutMove, CanKnockOutWithChipDamage, Can2HKOWithChipDamage,
MoveKnocksOutPossiblyGoesFirstWithBestAccuracy, HasMoveThatGoesFirstAndKnocksOut, IsWeakestContactMoveWithBestAccuracy,
ShouldUseHumanLikelyMove, CalcStrongestMoveGoesFirst, PickMoveHumanLikelyToChoose, StrongestMoveGoesFirst,
CanKnockOutFromParty, UpdateBestDoubleKillingMoveScore, GetDoubleKillingScore, RemoveDoublesKillingScore,
TryRemovePartnerDoublesKillingScore, TryRemovePartnerDoublesKillingScoreComplete, RangeMoveCanHurtPartner,
CalculateMoveKnocksOutXHits, CalculateMoveKnocksOutXHitsFresh, MoveKnocksOutXHits, MoveKnocksOutFromParty,
MoveKnocksOutAfterDynamax, AdjustFinalAIDamageForNumHits, CalcFinalAIMoveDamage, GetFinalAIMoveDamage,
CalcFinalAIMoveDamageFromParty, GetFinalAIMoveDamageFromParty, CalcPredictedDamageForCounterMoves, ClearDamageByMove,
CalcStrongestMoveIgnoringMove, CalcStrongestMove, RecalcStrongestMoveIgnoringMove, IsStrongestMove, GetStrongestMove,
ClearStrongestMoveAndCanKnockOut, ResistsAllMoves, ResistsAllMovesAtFullHealth, WallsFoe,
ForceSpecificDamageRecalculation, ForceCompleteDamageRecalculation, MoveCantHitTarget, MoveAlwaysHitsTarget,
MoveWillHit, MonMoveWillHit, MoveWouldHitFirst, MoveWouldHitBeforeOtherMove, IsEffectivePursuit,
IsUsefulToFlinchTarget, IsBankAsleep, IsBankIncapacitated, EnduresAHitFromFullHealth, WillFaintFromWeatherSoon,
WillTakeSignificantDamageFromEntryHazards, CanBeFlinched, IsCurrentWeatherPartnersWeather,
CountBanksPositiveStatStages, CountBanksNegativeStatStages, GetPokemonOnSideSpeedAverage, GetTeamMaxSpeed,
FasterThanEntireTeam, WillBeFasterAfterSpeedDrop, WillBeFasterAfterMoveSpeedBuff, GetBattleMonMove, GetAIAbility,
GetPredictedAIAbility, GetMonAbilityAfterTrace, TryReplaceImposterAbility, IsDamagingMoveUnusable,
IsDamagingMoveUnusableByMon, IsStatRecoilMove, MoveHasUsefulSecondaryEffectToKOWith, IsSuckerPunchOkayToUseThisRound,
CanHealFirstToPreventKnockOut, GetMonPassiveRecovery, GetAIChosenMove, IsTrapped, CalcSecondaryEffectDamage,
GetSecondaryEffectDamage, IsTakingSecondaryDamage, WillFaintFromSecondaryDamage,
GetContactDamageByDefAbilityItemEffect, GetContactDamage, GetContactDamageMonAtk, GetContactDamageMonDef,
WillFaintFromContactDamage, HighChanceOfBeingImmobilized, CalcSecondaryEffectChance, CalcAIAccuracy,
ShouldAIDelayMegaEvolution, ShouldPredictBankToMegaEvolve, ClearMovePredictionsOnBank; and `CAN_SWITCH_OUT(bank)`
(include/new/ai_util.h). The statics `MoveKnocksOutAfterDynamax`, `ClearStrongestMoveAndCanKnockOut` and `WallsFoe`
are used by the second half: **export them**. `GetMonAbilityAfterTrace` is also used by `bridge_damage.ts`.

`util_b.ts` (line 2862–end): BadIdeaToPutToSleep … GoodIdeaToSwapStatStages, IsValidMovePrediction,
IsPredictedToSwitch, StoreMovePrediction, StoreSwitchPrediction, the IsMovePrediction* family,
CanMovePredictionProtectAgainstMove, IsStrongestMoveHPDrainingMove, all the *InMoveset / *InMonMoveset /
*InMovesetThatAffects functions, HasUsedMove*, NoUsableHazardsInMoveset, ShouldAIFreeChoiceLockWithDynamax,
CalcOnlyBadMovesLeftInMoveset, OnlyBadMovesLeftInMoveset, TryReplaceMoveWithZMove, GetAIMoveEffectForMaxMove,
GetHealthPercentage, TeamFullyHealedMinusBank, AnyStatIsRaised, CountUseful*, AnyUsefulStatIsRaised,
AnyUsefulOffseniveStatIsRaised, PartyMemberStatused, ShouldAIUseZMove, ShouldAIUseZMoveByMoveAndMovePos,
ClearShouldAIUseZMoveByMoveAndMovePos, CalcShouldAIUseZMove, MonCanTriggerWeatherAbilityWithMaxMove, CalcAIDynamaxMon,
CalcShouldAIDynamax, ShouldAIDynamax, AdjustMoveLimitationFlagsForAI, IncreaseViability, DecreaseViability.
`util.ts` ends with `export * from "./util_b.ts";`. Other files import ai_util functions from `./util.ts` only.

### Imports and cycles

Import every function by its C name from the file that owns it: AI functions from `./util.ts`, `./advanced.ts`,
`./switching.ts`, `./master.ts`...; engine functions from `./bridge.ts` (the AI files never import a `bridge_*.ts`
directly; the bridge files import each other directly, by owner; bridge files may import AI helpers such as
`GetMonAbilityAfterTrace` from `./util.ts` where the C does). The files import each other in cycles (ES modules allow
it) **as long as nothing runs at import time**: declare functions with `export function` (hoisted), never
`export const f = ...` for functions another file calls, and don't call imported functions at the top level.
Keep **exact C function names and parameter order**, so files written in parallel fit together. Statics can stay
unexported unless another file needs them. A static helper that two files need is ported in the file that owns it
(where the C defines it) and exported.

## Conventions

- **Globals:** drop the `g`, lower camel case, C field names kept as they are:
  `gBattleMons[b].status1` → `G.battleMons[b].status1`; `gNewBS->TrickRoomTimer` → `G.newBS.TrickRoomTimer`;
  `gNewBS->ai.strongestMove[a][d]` → `G.newBS.ai.strongestMove[a][d]`; `gBattleStruct->monToSwitchIntoId[b]` →
  `G.battleStruct.monToSwitchIntoId[b]`; `gStatuses3`, `gDisableStructs`, `gProtectStructs`, `gSpecialStatuses`,
  `gSideStatuses`, `gSideTimers`, `gBattleWeather`, `gTerrainType`, `gWishFutureKnock`, `gBattleTypeFlags`,
  `gBattlersCount`, `gAbsentBattlerFlags`, `gBattlerPartyIndexes`, `gBankAttacker`, `gBankTarget`, `gActiveBattler`,
  `gCurrentMove`, `gBankSwitching`, `gBankFainted`, `gLastUsedMoves`, `gLastPrintedMoves`, `gLastResultingMoves`,
  `gLastLandedMoves`, `gLockedMoves`, `gChosenMovesByBanks`, `gChosenActionByBank`, `gBanksByTurnOrder`,
  `gBattleCircusFlags`, `gBattleMoveDamage`, `gCritMultiplier`, `gMoveResultFlags`, `gPlayerParty`, `gEnemyParty`,
  `gTrainerBattleOpponent_A` → `G.statuses3`, `G.disableStructs`, ... (see `BattleState` in `state.ts`).
  Special cases: `gBattleResults.battleTurnCounter` → `G.battleResults.battleTurnCounter`;
  `gBattleResources->flags->flags[b]` → `G.resourceFlags[b]`; `BATTLE_HISTORY->x` → `G.battleHistory.x`;
  `AI_THINKING_STRUCT->x` → `G.ai.x`; `gBattleScripting.x` → `G.battleScripting.x`;
  `VarGet(VAR_SECOND_OPPONENT)` (a trainer id) → `G.trainerBattleOpponent_B`;
  `gRandomTurnNumber % n` → `gRandomTurnNumberMod(n)` (state.ts; one roll per state).
  If you need a global or field that `state.ts` lacks, add it to the interface, its `empty*()` factory and
  (if the scenario sets it) `scenario.ts`, and list it in your report. Keep the C name. Don't invent other state.
- **Macros** of src/defines_battle.h / include/battle_util.h are functions in `state.ts`: `ABILITY(b)`, `SPECIES(b)`,
  `ITEM(b)`, `SIDE(b)`, `PARTNER(b)`, `FOE(b)`, `STAT_STAGE(b, stat)` (write with `setStatStage`), `STAT_CAN_RISE`,
  `STAT_CAN_FALL`, `AI_STAT_CAN_RISE`, `AI_STAT_CAN_FALL`, `BATTLER_ALIVE`, `BATTLER_MAX_HP`,
  `BATTLER_SEMI_INVULNERABLE`, `IS_DOUBLE_BATTLE()`, `IS_SINGLE_BATTLE()`, `IS_TRANSFORMED`, `IS_BEHIND_SUBSTITUTE`,
  `IS_BLANK_TYPE(type)`, `CHOICED_MOVE`, `CONSUMED_ITEMS`, `SAVED_CONSUMED_ITEMS`, `ABILITY_ON_FIELD`,
  `ABILITY_ON_OPPOSING_FIELD`, `MON_CAN_BATTLE(mon)`, `SPECIES_CANT_BATTLE`, `gBitTable(i)`.
  In `bridge.ts`: `ITEM_EFFECT(b)` (= `GetBankItemEffect`), `ITEM_QUALITY(b)`, `SPLIT(move)`,
  `IS_MOLD_BREAKER(ability, move)`, `NO_MOLD_BREAKERS(ability, move)`, `APPLY_STAT_MOD(stat, mon, statIndex)` and
  `APPLY_QUICK_STAT_MOD(value, stage)` (return the new value). Macros defined inside an AI .c file (GOOD_AI,
  PARTNER_MOVE_*, TARGET_ASLEEP, TARGETING_PARTNER, the local IS_DOUBLE_BATTLE redefinition in ai_positives.c...)
  are ported in that file. `INCREASE_VIABILITY` / `DECREASE_VIABILITY`: see below.
- **Constants:** numeric `#define`s and enum values are on `C`: `C.STATUS1_SLEEP`, `C.STATUS2_SUBSTITUTE`,
  `C.STATUS3_SEMI_INVULNERABLE`, `C.SIDE_STATUS_REFLECT`, `C.WEATHER_RAIN_ANY`, `C.BATTLE_TYPE_DOUBLE`,
  `C.AI_SCRIPT_CHECK_GOOD_MOVE`, `C.MOVE_TARGET_SPREAD`, `C.FLAG_MAKES_CONTACT`, `C.SPLIT_STATUS`, `C.MON_DATA_HP`,
  `C.TYPE_MUL_SUPER_EFFECTIVE`, `C.FIGHT_CLASS_*`, `C.SWITCHING_*`, `C.OPTIONS_HARD_DIFFICULTY`, `C.FIRST_Z_MOVE`...
  (`data-source/generated/unbound-ai/constants.json`, built by `node scripts/build-unbound-ai-data.mjs`). Stat ids,
  `MAX_BATTLERS_COUNT`, `MAX_MON_MOVES`, `PARTY_SIZE`, `B_SIDE_*`, `BIT_SIDE`, `BIT_FLANK` are exported from
  `state.ts`. Constants defined inside an AI .c file (e.g. FIGHTING_STYLE_* in ai_advanced.c) are ported in that file.
  A header constant missing from `C` is a generator bug: report it (if you must, hard-code it with
  `// TODO(port): constant missing from C`). Known missing: `AI_CHOICE_SWITCH` (not defined anywhere in CFRU).
- **Ids are strings** with CFRU's exact constant names: moves `"MOVE_FAKEOUT"`, abilities `"ABILITY_SKILLLINK"`, items
  `"ITEM_LEFTOVERS"`, species `"SPECIES_AEGISLASH_BLADE"`, move effects `"EFFECT_HIT"`. **Hold effects** are
  `"HOLD_EFFECT_X"` for CFRU's `ITEM_EFFECT_X` (`ITEM_EFFECT_CHOICE_BAND` → `"HOLD_EFFECT_CHOICE_BAND"`). Empty:
  `"MOVE_NONE"`, `"ABILITY_NONE"`, `"ITEM_NONE"`, `"HOLD_EFFECT_NONE"`, `"SPECIES_NONE"`. Use the canonical name of an
  aliased constant (`ABILITY_EVAPORATE` → `"ABILITY_STORMDRAIN"`, `ABILITY_DRILLBEAK` → `"ABILITY_MERCILESS"`; see
  `aliases` in `tables.json`). **Types are names:** `TYPE_FIRE` → `"Fire"`, `TYPE_MYSTERY` → `"Mystery"`,
  `TYPE_ROOSTLESS` → `"Roostless"`, `TYPE_BLANK` → `"Blank"` (`TYPE_NAMES`/`typeId` in state.ts for the rare
  arithmetic, e.g. a type id stored in an item's hold-effect parameter). Everything else stays a number: splits
  (`C.SPLIT_PHYSICAL`), move targets (`C.MOVE_TARGET_BOTH`, a bit set), move flags (`C.FLAG_MAKES_CONTACT`),
  `MOVE_EFFECT_*`, `Z_EFFECT_*`, `MAX_EFFECT_*`, status bits.
- **The move value 0xFFFF** is `MOVE_FFFF` (= `MOVE_PREDICTION_SWITCH` = `MOVE_UNCALCULATED`) from `state.ts`,
  **not** `C.MOVE_PREDICTION_SWITCH` (that one is the number). Function arguments of 0xFFFF (`ShouldRecover(b, f,
  0xFFFF)`) pass `MOVE_FFFF`. 0xFF / 0xFFFFFFFF sentinels in numeric caches stay numbers.
- **Comparing ids as numbers** (`move >= FIRST_Z_MOVE`): `moveId(move) >= C.FIRST_Z_MOVE` (data.ts; also
  `speciesId`, `itemId`, `abilityId` and the `...ById` reverse lookups). Prefer `IsZMove(move)`, `IsAnyMaxMove(move)`.
- **Move data:** `gBattleMoves[move].power` → `gBattleMoves(move).power` (fields: effect, power, type, accuracy, pp,
  secondaryEffectChance, target, priority, flags, z_move_power, split, z_move_effect; Z-Moves and Max Moves included).
  `gBattleMoves[move].flags & FLAG_X` → `gBattleMoves(move).flags & C.FLAG_X`. `gSpecialMoveFlags[move].gSoundMoves`
  → `gSpecialMoveFlags(move).gSoundMoves`; likewise `gSpecialAbilityFlags(ability).gX`,
  `gSpecialSpeciesFlags(species).x`. `gBaseStats[species].type1` → `gBaseStats(species).type1` (baseHP...,
  type1, type2, genderRatio (u8), growthRate, ability1, ability2, hiddenAbility). `gAbilityRatings[a]` →
  `gAbilityRatings(a)`. `gFlingTable[item].power` → `gFlingTable(item).power`. `gItemEffectTable[item -
  ITEM_POTION]` → `gItemEffectTable(item)` (null = NULL). `gTrainers[id].aiFlags` → `gTrainers(id).aiFlags`.
  `gStatStageRatios[s][0]` → `gStatStageRatios[s][0]`. `gDynamaxMovePowers[move]` → `gDynamaxMovePowers(move)`.
  `CheckTableForMovesEffect(move, gSetStatusMoveEffects)` takes the string arrays from data.ts.
- **Item parameters** (as in the game's ROM item table): `ItemId_GetHoldEffectParam` of type-boosting items, plates,
  gems and resist berries is the **type id** (CFRU hardcodes the ×1.2 boost); choice items hold 0/1/2
  (Band/Specs/Scarf); Focus Sash is `HOLD_EFFECT_FOCUS_BAND` with 100 (tell it apart by item id, as the C does);
  Sitrus Berry is `HOLD_EFFECT_RESTORE_HP` with 30 (the battle code hardcodes 1/4). Clone abilities (Solid Rock, Air
  Lock...) don't exist as separate ids: they are the ability they copy (as in CFRU).
- **Battlers** are numbers 0–3 as in the game (0 player left, 1 opponent left, 2 player right, 3 opponent right).
- **struct Pokemon** (party members) has the C field names (`species`, `item`, `moves[4]`, `pp[4]`, `hp`,
  `maxHP`, `attack`... `level`, `condition` (= status1), `personality`, `isEgg`, `hiddenAbility`, `gigantamax`...).
  Read fields directly (`party[i].hp`, `mon.item`) where the C does `GetMonData(mon, MON_DATA_X, NULL)`;
  `GetMonData(mon, C.MON_DATA_X)` exists in bridge.ts for generic code. A party is always 6 entries
  (empty: `species "SPECIES_NONE"`). Use `GetMonAbility(mon)` for the ability.
- **Pointers and out-parameters:** a `struct Pokemon*` is an object reference or `null`; `struct AIScript* data` is
  an `AIScript` object (state.ts); `struct DamageCalc*` is a `DamageCalc` (state.ts, `emptyDamageCalc()` for
  `= {0}`). Out-parameters become returned objects, named after the C parameters:
  `party = LoadPartyRange(bank, &firstId, &lastId)` → `const { party, firstId, lastId } = LoadPartyRange(bank)`.
  When a function returns a value **and** writes out-params, return `{ result, ...outs }` and say so in its doc.
  Arrays passed for filling (`u8 viabilities[]`) are passed as JS arrays and filled in place.
  `Memset`/`Memcpy` of state structs: write the equivalent assignments (`empty*()` factories in state.ts).
  Comparing two `struct Pokemon*` compares references.
- **Random:** never `Math.random`. `AIRandom()` (util.ts) and `Random()` (bridge) both draw from `G.rng`.
  `AIRandom() % n` → `G.rng.mod(n)`; when the result is only compared, use one yes/no choice: `AIRandom() % 100 <
  30` → `G.rng.below(100, 30)`; `AIRandom() & 1` → `G.rng.below(2, 1)`; `AIRandom() % 3 == 0` →
  `G.rng.below(3, 1)`. Keep the number and order of random calls as in the C: each is a branch in the odds. The C's
  `AIRandom()` is an LCG reseeded every frame, so treating every call as an independent u16 is the model.
- **Integers:** C integer division truncates: `idiv(a, b)` / `udivsi(a, b)` (state.ts). Keep u8/u16/s8/s16 wrap
  where the C relies on it (`toU8`, `toU16`, `toS8`, `toS16`, `toU32`, `mulU32`). Scores (`G.ai.score[i]`) are s8:
  store with `toS8`. `gBattleMoveDamage` is s32.
- **Viability macros** (include/new/ai_util.h): `INCREASE_VIABILITY(x)` → `viability = IncreaseViability(viability,
  x)`; `DECREASE_VIABILITY(x)` → `viability = DecreaseViability(viability, x)`. Score functions take and return the
  score, in the C order (include/new/ai_scripts.h): `AIScript_Negatives(bankAtk, bankDef, move, originalViability, aiScriptData): number` (likewise `AIScript_Positives`; `AIScript_Partner(bankAtk, bankAtkPartner, originalMove, originalViability, aiScriptData)`); the caller truncates to u8.
- **REALLY_SMART_AI is defined**: the AI sees the player's real moves, ability and item (it reads `gBattleMons`
  directly). `BATTLE_HISTORY` only matters for the trainer's items.
- **Difficulty:** Unbound's `VAR_GAME_DIFFICULTY` holds `OPTIONS_NORMAL_DIFFICULTY` (0) / `EASY` (1) / `HARD` (2) /
  `EXPERT` (3). Read it with `VarGet(C.VAR_GAME_DIFFICULTY)`; `scenario.ts` sets it from the trainer's difficulty
  (Vanilla → EASY, Difficult → NORMAL, Expert → HARD, Insane → EXPERT; a guess, see TODO in scenario.ts).
- **Trainer AI flags** are ROM-only; the data gives defaults (bosses CHECK_BAD_MOVE | SEMI_SMART | CHECK_GOOD_MOVE,
  regular trainers CHECK_BAD_MOVE). `GetAIFlags` reads them through `gTrainers(G.trainerBattleOpponent_A).aiFlags`.
- **Not modelled** (treat as "no / not active", add `// Not modelled:`): link/multi/tag battles with a partner
  trainer, Battle Frontier / Battle Circus / Camomons formats, raids, Safari, the first-battle and roaming scripts,
  ghost battles. **Modelled**: Mega Evolution, Z-Moves and Dynamax rules as the C has them (they read state; the
  scenario turns on only what it describes, e.g. Megas via held stones).
- If something can't be ported faithfully, write the closest safe version, mark it `// TODO(port):` with the
  reason, and list it in your report.

## The bridge (functions defined outside src/Battle_AI/)

Each function keeps its C name, parameters and order; it reads and writes `G` like the C. Helpers they need from the
same C files are ported privately in the same bridge file (or exported, if two bridge files need them).

**bridge_damage.ts** (damage_calc.c): AI_CalcDmg, AI_CalcPartyDmg, AI_CalcMonDefDmg, TypeCalc, AI_TypeCalc,
AI_SpecialTypeCalc, GetMoveTypeSpecial, GetMonMoveTypeSpecial, CalcVisualBasePower, GetActualSpeciesWeight,
CountAliveMonsInBattle, PopulateDamageCalcStructWithBaseAttackerData, PopulateDamageCalcStructWithBaseDefenderData,
TryAdjustDamageForRaidBoss, GetMonType; also exported: TypeDamageModification and TypeDamageModificationPartyMon
(return the new result flags instead of writing `&flags`), GetMoveTypeSpecialPreAbility (returns `null` for the C's
0xFF "no override"), GetMoveTypeSpecialPostAbility, GetExceptionMoveType, GetMonExceptionMoveType,
CalcMonHiddenPowerType, GetNaturalGiftMoveType, SplintersDamageCalc. The AI damage functions are ported line for
line; only CalculateBaseDamage (and with it the STAB / type step and the crit) goes through the Unbound engine
(`src/games/unbound/engine/`, `calculateDamage(battle, move, { formulaOnly: true, isCrit, ... })`, its 100% roll);
see the notes at the top of the file for where that can differ from the C by a point or two. Pass a `DamageCalc`
(`emptyDamageCalc()`) to AI_CalcPartyDmg / AI_CalcMonDefDmg like the C callers do; AI_CalcDmg accepts `null`.

**bridge_battle.ts** (battle_util.c): GetBankItemEffect (ITEM_EFFECT), ITEM_QUALITY, SPLIT, IS_MOLD_BREAKER,
NO_MOLD_BREAKERS, APPLY_STAT_MOD, APPLY_QUICK_STAT_MOD, AffectedByRain, AffectedBySun, AnyStatGreaterThan,
AreDefensesHigherThanOffenses, AttacksThisTurn, BankHasRainbow, BankHasTailwind, BankSideHasMist,
BankSideHasSafeguard, BankSideHasTailwind, BypassesScreens, CalcMoveSplit, CalcMoveSplitFromParty, CanBeBurned,
CanBeChoiceLocked, CanBeConfused, CanBeFrozen, CanBeInfatuated, CanBeParalyzed, CanBePoisoned, CanBePutToSleep,
CanBeTormented, CanBeTrapped, CanFlinch, CanFling, CanKnockOffItem, CanMonNeverMakeContact, CanNeverMakeContact,
CanRest, CanTransferItem, CantUseSoundMoves, CheckContact, CheckGrounding, CheckHealingMove, CheckMonGrounding,
CheckMoveLimitations, CheckMoveLimitationsFromParty, CheckRecoil, CheckSoundMove, DoesSleepClausePrevent,
FindMovePositionInMoveset, GetAbilityLocation (returns an object: read and write the ability through `.value`,
for the C's `*GetAbilityLocation(bank) = x`), GetBankPartyData, GetBaseCurrentHP, GetBaseMaxHP, GetBaseMoveTarget,
GetImposterBank, GetMonIdAndSideByMon, GetMonItemEffect, GetMoveTarget, GetWishHPRecovery, HasMonToSwitchTo,
ImposterWorks, IsAbilitySuppressed, IsAffectedByElectricTerrain, IsAffectedByFocusSash, IsAffectedByPowder,
IsAffectedByShadowShieldBattle, IsChoiceItemEffectOrAbility, IsConfused, IsDamageHalvedDueToFullHP,
IsFairyLockActive, IsFloatingWithMagnetism, IsGravityActive, IsHealBlocked, IsIonDelugeActive, IsLaserFocused,
IsMagicRoomActive, IsMockBattle, IsMonAffectedByHazards, IsMonDamageHalvedDueToFullHP, IsMoveRedirectionPrevented,
IsMudSportActive, IsOfType, IsPlayerInControl, IsShadowShieldBattle, IsSleepClauseInEffect, IsTaunted,
IsTrickRoomActive, IsTrickRoomOnLastTurn, IsWaterSportActive, IsWonderRoomActive, IsZMove,
ItemEffectIgnoresSunAndRain, LoadPartyRange, MainStatsMaxed, MonMoveBlockedBySubstitute, MoveBlockedBySubstitute,
MoveIgnoresSubstitutes, MoveInMoveset, StatsMaxed, ViableMonCountFromBank, ViableMonCountFromBankLoadPartyRange,
WillPoltergeistFail.

**bridge_misc.ts**: util.c (CanPartyMonBePoisoned, CheckTableForMovesEffect, FindMovePositionInMonMoveset,
IsMonOfType, MathMax, MathMin); vanilla pokemon.c (GetMonData, CalculateMonStats, CalculatePPWithBonus,
GetGenderFromSpeciesAndPersonality, IsMonShiny, GetItemEffectParamOffset); build_pokemon.c (GetMonAbility); item.c
(IsBerry, IsGem, IsZCrystal, IsTypeZCrystal, IsPinchBerryItemEffect, GetPocketByItemId; ItemId_GetHoldEffect is
re-exported from data.ts); end_turn.c (GetBadDreamsDamage, GetBadThoughtsDamage, GetBurnDamage, GetCurseDamage,
GetFrostbiteDamage, GetGMaxCannonadeDamage, GetGMaxVineLashDamage, GetGMaxVolcalithDamage, GetGMaxWildfireDamage,
GetLeechSeedDamage, GetNightmareDamage, GetPoisonDamage, GetSeaOfFireDamage, GetSplintersDamage, GetTrapDamage);
switching.c (CalcMonStealthRockDamage, CalcSpikesDamagePartyMon, CalcSteelsurgeDamagePartyMon,
GetMonEntryHazardDamage, WillFaintFromEntryHazards); general_bs_commands.c (CanLastMoveNotBeEncored, CanSwapItems,
GetCamouflageType, GetHailDamage, GetNaturePowerMove, GetSandstormDamage, GetSecretPowerEffect, HailHurts,
SandstormHurts, TakesDamageFromHail, TakesDamageFromSandstorm); battle_script_util.c (CalcStrengthSapHealAmount,
CanUseLastResort, IsSpringtideStormSpDefDown, ShouldJungleHealingFail, ShouldLunarBlessingFail); accuracy_calc.c
(AccuracyCalc, DoesProtectionMoveBlockMove, ProtectAffects); attackcanceler.c (TargetFullyImmuneToCurrMove);
battle_start_turn_start.c (SpeedCalc, SpeedCalcMon, PriorityCalc, PriorityCalcMon, BracketCalc); multi.c
(BankSideHasTwoTrainers, IsTagBattle); frontier.c (GetAIFlagsInBattleFrontier, GetCamomonsTypeByMon,
IsFrontierTrainerId, IsMegaZMoveBannedBattle, ShouldReplaceTypesWithCamomons, UpdateTypesForCamomons); the rest
(FlagGet, VarGet, Random, EmitTwoReturnValues, GetBattlerPosition, GetBattlerAtPosition, IsDoubleBattle,
CantCatchBecauseFlag, IsBagDisabled, GetCurrentRegionMapSectionId, ShouldSwitchIfPerishSong); Unbound's own
functions that aren't in CFRU (AISaveSweeperForLaterDifficultyCheck, GetChanceOfPredictingPlayerNormalSwitch: guesses,
marked TODO).

**bridge_ability.ts**: ability_util.c (AbilityPreventsLoweringStat, AbilityRaisesOneStatWhenSomeStatIsLowered,
BankHasEvaporate, BankOnFieldHasEvaporate, GetProperAbilityPopUpSpecies, IsAffectedByDisguse, IsAffectedBySturdy,
IsClearBodyAbility, IsElectricAbsorptionAblity, IsHPAbsorptionAbility, IsMoldBreakerAbility, IsMoxieAbility,
IsPlusMinusAbility, IsTargetAbilityIgnored, IsTargetAbilityIgnoredNoMove, IsTrappedByAbility, SpeciesHasDrillBeak);
stat_buffs.c (CanStatBeLowered); form_change.c (IsMiniorCore); mega.c (BankMegaEvolved, CanMegaEvolve,
GetBankMegaFormAbility, GetMegaSpecies, IsBluePrimalSpecies, IsMega, IsMegaSpecies, IsRedPrimalSpecies,
IsUltraNecrozmaSpecies, MegaEvolutionEnabled); dynamax.c (CanDynamax, GetDynamaxHPBoost, GetMaxMove,
GetMaxMoveByMove, GetNextRaidShieldHP, GetNumRaidShieldsUp, GetRaidBattleRepeatedAttackChance, HasRaidShields,
IsAnyMaxMove, IsDynamaxed, IsMaxMoveWithConfusionEffect, IsMaxMoveWithEffect, IsMaxMoveWithElectricTerrainEffect,
IsMaxMoveWithMistyTerrainEffect, IsMaxMoveWithStatusEffect, IsMaxMoveWithTerrainEffect,
IsMaxMoveWithTrapDamageEffect, IsMaxMoveWithWeatherEffect, IsRaidBattle, IsRaidBossUsingRegularMove,
MonCanDynamax, MonCanUseMaxMoveWithEffect, MoveInMonMovesetThatCanChangeByGigantamaxing,
PlayerHasNoMonsLeftThatCanDynamax); set_z_effect.c (CanUseZMove, DoesZMoveUsageStopMegaEvolution,
ReplaceWithZMoveRuntime); also exported for the other bridge files: IsChoiceAbility, IsMultiscaleAbility,
UnnerveOnOpposingField, IsPrimalSpecies, GetPrimalSpecies, IsSpecialZCrystal. `CanMegaEvolve` returns the evolution
entry (`{ param, targetSpecies, unknown }`) or `null` (the C's NULL pointer).

The bridge files import a few AI functions where the C does, so keep these signatures: from `./util.ts`,
`GetMonAbilityAfterTrace(mon, foeBank): string`, `GetAIAbility(bankAtk, bankDef, move): string`,
`IsValidMovePrediction(bankAtk, bankDef): string` (a move), `IsPredictedToSwitch(bankAtk, bankDef): boolean`,
`GetContactDamage(move, bankAtk, bankDef): number`, `GetContactDamageMonAtk(monAtk, bankDef): number`,
`GetContactDamageMonDef(bankAtk, monDef): number`; from `./switching.ts`, `LoadBattlersAndFoes()` returning
`{ battlerIn1, battlerIn2, foe1, foe2 }`.

**Quirk to keep wherever the AI estimates drain healing** (Giga Drain, Drain Punch...): in CFRU's
atk88_negativedamage the check `gCurrentMove == MOVE_OBLIVIONWING || MOVE_DRAININGKISS` is always true, so every
draining move heals 75% of the damage dealt (×1.3 with Big Root), not 50%.

## Checking

`npx tsc --noEmit -p .` type-checks everything (errors from files someone else is still writing are expected while
the port is in progress; your own file should have none of its own). Don't commit; the user runs git.
