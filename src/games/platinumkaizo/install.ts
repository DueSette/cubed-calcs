// Puts Platinum Kaizo's data and AI script under the Gen 4 engine and AI (see src/games/gen4/data.ts). Import this first.
import * as data from "../../data/platinumkaizo.ts";
import scriptJson from "../../../data-source/generated/platinumkaizo-ai/script.json" with { type: "json" };
import { installGen4Data, type Gen4Meta, type ScriptData } from "../gen4/data.ts";

installGen4Data({
  game: "platinumkaizo", ...data, meta: data.meta as unknown as Gen4Meta, aiScript: scriptJson as unknown as ScriptData,
});
