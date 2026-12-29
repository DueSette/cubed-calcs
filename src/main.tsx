import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { installGame } from "./game.ts";
import { pickGame } from "./games/registry.ts";
import "./styles.css";

// The game is picked first; the UI modules read its data when they load, so they are imported after it.
const entry = pickGame();
installGame((await entry.load()).default);
document.title = `${entry.name} · Cubed Calcs`;
document.documentElement.dataset.game = entry.id;
const { default: App } = await import("./App.tsx");

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
