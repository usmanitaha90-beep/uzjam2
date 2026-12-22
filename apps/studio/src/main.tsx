import React from "react";
import ReactDOM from "react-dom/client";
import "./styles/themes.css";
import { App } from "./App";
import { EdgeCompanion } from "./edge/EdgeCompanion";

class StudioErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { error: Error | null }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  render() {
    if (this.state.error) {
      return (
        <div
          style={{
            minHeight: "100vh",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: 24,
            background: "var(--bg-canvas, #e8ecf2)",
            color: "var(--text-primary, #131924)",
            fontFamily: "system-ui, sans-serif",
          }}
        >
          <div
            className="uz-panel"
            style={{ maxWidth: 560, width: "100%", padding: 20, display: "flex", flexDirection: "column", gap: 12 }}
          >
            <h2 style={{ margin: 0, fontSize: 16 }}>UZjam 2.0 encountered a view error</h2>
            <p style={{ margin: 0, fontSize: 13, color: "var(--text-secondary, #475569)" }}>
              {this.state.error.message || String(this.state.error)}
            </p>
            <div>
              <button
                type="button"
                className="uz-btn primary"
                onClick={() => window.location.reload()}
              >
                Reload Studio
              </button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

const params = new URLSearchParams(window.location.search);
const isEdgeWindow = params.get("window") === "edge";

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <StudioErrorBoundary>{isEdgeWindow ? <EdgeCompanion /> : <App />}</StudioErrorBoundary>
  </React.StrictMode>,
);
