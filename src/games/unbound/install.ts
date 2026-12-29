// Puts Unbound's data under the CFRU engine and AI (see src/games/cfru/data.ts). Import this first.
import * as data from "../../data/unbound.ts";
import { installCfruData } from "../cfru/data.ts";

installCfruData({ game: "unbound", ...data, meta: data.meta as unknown as { natureStats: unknown } });
