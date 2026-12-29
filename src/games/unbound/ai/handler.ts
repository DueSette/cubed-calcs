// The CFRU AI worker's message handler, shared by the Unbound and Radical Red workers: an AiRequest in (the same
// messages as the Inclement worker, src/ai/worker.ts), an AiResponse out. Each game's worker installs its data first.
import type { AiRequest, AiResponse } from "../../../ai/worker.ts";
import { predictReplacement, predictTurn } from "./master.ts";
import { buildState } from "./scenario.ts";

// CFRU's AI draws more random numbers than Inclement's (and Radical Red more than Unbound: its quarter-turn switch
// skip, half-the-time bonuses), so exact odds can take a few hundred more combinations: allow longer before sampling.
const BUDGET = { exactMs: 2000, maxRuns: 6000 };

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
