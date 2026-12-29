// Puts Renegade Platinum's data and AI script under the Gen 4 engine and AI (see src/games/gen4/data.ts): vanilla
// Platinum's rules and unfixed AI script, the ROM's move data, and Fairy in ???'s slot. Import this first.
import * as data from "../../data/renegadeplatinum.ts";
import scriptJson from "../../../data-source/generated/renegadeplatinum-ai/script.json" with { type: "json" };
import { installGen4Data, type Gen4Meta, type ScriptData } from "../gen4/data.ts";

installGen4Data({
  game: "renegadeplatinum", ...data, meta: data.meta as unknown as Gen4Meta, aiScript: scriptJson as unknown as ScriptData,
});
