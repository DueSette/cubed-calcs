// Tests: make Inclement the current game before any shared module loads (import this first).
import { installGame } from "../game.ts";
import inclement from "./inclement.ts";
installGame(inclement);
