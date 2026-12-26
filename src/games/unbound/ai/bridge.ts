// Every function the AI calls that CFRU defines outside src/Battle_AI/, under its C name. The AI files import them
// from here; the bridge files below own them (see the inventory in PORTING.md).

export * from "./bridge_damage.ts";
export * from "./bridge_battle.ts";
export * from "./bridge_misc.ts";
export * from "./bridge_ability.ts";
export { ItemId_GetHoldEffect, ItemId_GetHoldEffectParam } from "./data.ts";
