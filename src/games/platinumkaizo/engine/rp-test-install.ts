// For the Renegade Platinum engine tests only: Platinum Kaizo's data installed under the game "renegadeplatinum" with
// Renegade Platinum's AI script (its type chart, Fairy included) and Fairy in type 9's slot, so the Gen 4 engine runs
// with vanilla Platinum's rules on a full data set. Import this first (installGen4Data runs once per process).
import * as data from "../../../data/platinumkaizo.ts";
import scriptJson from "../../../../data-source/generated/renegadeplatinum-ai/script.json" with { type: "json" };
import { installGen4Data, type Gen4Meta, type ScriptData } from "../../gen4/data.ts";

const meta = data.meta as unknown as Gen4Meta;
installGen4Data({
  game: "renegadeplatinum", ...data, meta: { ...meta, types: meta.types.map((t) => (t === "Mystery" ? "Fairy" : t)) },
  aiScript: scriptJson as unknown as ScriptData,
});
