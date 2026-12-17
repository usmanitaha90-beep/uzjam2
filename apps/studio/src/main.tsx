import React from "react";
import ReactDOM from "react-dom/client";
import "./styles/themes.css";
import { App } from "./App";
import { EdgeCompanion } from "./edge/EdgeCompanion";

const params = new URLSearchParams(window.location.search);
const isEdgeWindow = params.get("window") === "edge";

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>{isEdgeWindow ? <EdgeCompanion /> : <App />}</React.StrictMode>,
);
