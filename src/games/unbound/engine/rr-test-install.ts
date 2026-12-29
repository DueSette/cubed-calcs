// For the Radical Red engine tests only: Unbound's data installed under the game "radicalred", so the CFRU engine runs
// with Radical Red's rules on a full data set. Import this first (installCfruData runs once per process).
import * as data from "../../../data/unbound.ts";
import { installCfruData } from "../../cfru/data.ts";

installCfruData({ game: "radicalred", ...data, meta: data.meta as unknown as { natureStats: unknown } });
