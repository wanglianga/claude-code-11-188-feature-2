import { createRoot } from "react-dom/client";
import { App } from "./App";
import { UI_VERSION } from "./version";
import "./style.css";

document.documentElement.dataset.uiVersion = UI_VERSION;

createRoot(document.getElementById("root")!).render(<App uiVersion={UI_VERSION} />);
