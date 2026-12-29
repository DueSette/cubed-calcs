// The Gen 4 AI worker's message handler: an AiRequest in (the same messages as the Inclement worker,
// src/ai/worker.ts), an AiResponse out. The game's worker installs its data first (src/games/gen4/data.ts), then
// imports this.
import type { AiRequest, AiResponse } from "../../../ai/worker.ts";
import { predictReplacement, predictTurn } from "./master.ts";
import { buildState } from "./scenario.ts";

// The vanilla script rolls a few random numbers per move (IfRandomLessThan): allow a little longer for exact odds.
const BUDGET = { exactMs: 2000, maxRuns: 8000 };

self.onmessage = (e: MessageEvent<AiRequest>) => {
  const { id, scenario, aiBattler } = e.data;
  let msg: AiResponse;
  try {
    const build = () => buildState(scenario);
    msg = { id, ok: true, prediction: predictTurn(build, aiBattler, BUDGET), replacement: predictReplacement(build, aiBattler, BUDGET) };
  } catch (err) {
    msg = { id, ok: false, error: err instanceof Error ? err.message : String(err) };
  }
  (self as unknown as Worker).postMessage(msg);
};
