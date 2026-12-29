// The game data is downloaded and generated locally and never committed (data-source/ is git-ignored).
// Stop early with a clear message when it is missing.
import { existsSync } from "node:fs";

// areas.json came later (trainers' walking order, from the map files): an older download lacks it.
for (const needed of ["data-source/generated/inclement/meta.json", "data-source/generated/inclement/areas.json"]) {
  if (!existsSync(needed)) {
    console.error(`Missing ${needed}.\nRun: npm run data:download && npm run data:build`);
    process.exit(1);
  }
}
if (!existsSync("data-source/generated/unbound/meta.json") || !existsSync("data-source/generated/unbound-ai/constants.json")) {
  console.error("Missing data-source/generated/unbound/meta.json.\nRun: sh scripts/download-unbound.sh && npm run data:unbound");
  process.exit(1);
}
if (!existsSync("data-source/generated/radicalred/meta.json")) {
  console.error("Missing data-source/generated/radicalred/meta.json.\nRun: sh scripts/download-radicalred.sh && npm run data:radicalred");
  process.exit(1);
}
if (!existsSync("data-source/generated/emeraldkaizo/meta.json") || !existsSync("data-source/generated/emeraldkaizo-ai/scripts.json")) {
  console.error("Missing data-source/generated/emeraldkaizo/meta.json.\nRun: sh scripts/download-emeraldkaizo.sh && npm run data:emeraldkaizo");
  process.exit(1);
}
if (!existsSync("data-source/generated/platinumkaizo/meta.json") || !existsSync("data-source/generated/platinumkaizo-ai/script.json")) {
  console.error("Missing data-source/generated/platinumkaizo/meta.json.\nRun: sh scripts/download-platinumkaizo.sh && npm run data:platinumkaizo");
  process.exit(1);
}
if (!existsSync("data-source/generated/renegadeplatinum/meta.json") || !existsSync("data-source/generated/renegadeplatinum-ai/script.json")) {
  console.error("Missing data-source/generated/renegadeplatinum/meta.json.\nRun: sh scripts/download-renegadeplatinum.sh && npm run data:renegadeplatinum");
  process.exit(1);
}
