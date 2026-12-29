// Builds what the Platinum Kaizo AI port (src/games/platinumkaizo/ai/) reads besides the shared game data:
// data-source/generated/platinumkaizo-ai/script.json, compiled by scripts/lib/gen4-ai-script.mjs from pret's
// pokeplatinum (data-source/platinumkaizo/pokeplatinum/, scripts/download-platinumkaizo.sh) with Platinum Kaizo's one
// script change (the planner's docs/ai-changes.md, "Dry Skin AI Bug fixed"): the second ABILITY_LEVITATE test in
// Basic_CheckForImmunity reads ABILITY_DRY_SKIN. Copies no code: the script is data the AI interprets, the tables are
// numbers.

import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildGen4AiScript } from "./lib/gen4-ai-script.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SRC = join(ROOT, "data-source/platinumkaizo/pokeplatinum");
if (!existsSync(join(SRC, "src/battle/trainer_ai/script.s"))) {
  console.error("Platinum Kaizo sources missing: run sh scripts/download-platinumkaizo.sh");
  process.exit(1);
}

buildGen4AiScript({
  name: "platinumkaizo-ai",
  src: SRC,
  out: join(ROOT, "data-source/generated/platinumkaizo-ai"),
  drySkinFix: true,
});
