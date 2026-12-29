// Emerald Kaizo's battle engine (vanilla Emerald's Gen 3 rules with EK's data): the same entry points as src/engine/.

export { calculateDamage, speedStat, battleSpeed, hiddenPower, type DamageResult } from "./damage.ts";
export { calcStats } from "./stats.ts";
export { entryHazardDamage, type HazardDamage } from "./hazards.ts";
export { endOfTurn, type Residual } from "./residual.ts";
export { koSummary, listText, type KoSummary } from "./ko.ts";
