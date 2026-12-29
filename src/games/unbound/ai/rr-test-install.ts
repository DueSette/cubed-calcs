// For the Radical Red AI tests only: Radical Red's own data (src/data/radicalred.ts) under the CFRU engine and AI.
// Import this first (installCfruData runs once per process).
import * as data from "../../../data/radicalred.ts";
import { installCfruData } from "../../cfru/data.ts";

installCfruData({ game: "radicalred", ...data, meta: data.meta as unknown as { natureStats: unknown } });
