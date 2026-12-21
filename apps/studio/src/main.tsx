import React, { Suspense, lazy } from "react";
import ReactDOM from "react-dom/client";
import "./styles/themes.css";
import { App } from "./App";

const EdgeCompanion = lazy(() =>
  import("./edge/EdgeCompanion").then((m) => ({ default: m.EdgeCompanion })),
);

const params = new URLSearchParams(window.location.search);
const isEdgeWindow = params.get("window") === "edge";

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    {isEdgeWindow ? (
      <Suspense fallback={null}>
        <EdgeCompanion />
      </Suspense>
    ) : (
      <App />
    )}
  </React.StrictMode>,
);
