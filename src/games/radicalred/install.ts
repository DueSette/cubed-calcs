// Puts Radical Red's data under the CFRU engine and AI (see src/games/cfru/data.ts). Import this first.
import * as data from "../../data/radicalred.ts";
import { installCfruData } from "../cfru/data.ts";

installCfruData({ game: "radicalred", ...data, meta: data.meta as unknown as { natureStats: unknown } });
