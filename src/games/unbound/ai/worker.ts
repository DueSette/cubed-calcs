// Runs the Unbound AI prediction off the page's main thread, with the same messages as the Inclement worker
// (src/ai/worker.ts): an AiRequest in, an AiResponse out.

import type { AiRequest, AiResponse } from "../../../ai/worker.ts";
import { predictReplacement, predictTurn } from "./master.ts";
import { buildState } from "./scenario.ts";

self.onmessage = (e: MessageEvent<AiRequest>) => {
  const { id, scenario, aiBattler } = e.data;
  let msg: AiResponse;
  try {
    const build = () => buildState(scenario);
    msg = { id, ok: true, prediction: predictTurn(build, aiBattler), replacement: predictReplacement(build, aiBattler) };
  } catch (err) {
    msg = { id, ok: false, error: err instanceof Error ? err.message : String(err) };
  }
  (self as unknown as Worker).postMessage(msg);
};
