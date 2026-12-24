import React, { useState } from "react";
import {
  CheckCircle2,
  FlaskConical,
  Keyboard,
  Monitor,
  Palette,
  RefreshCw,
  Settings,
  ShieldCheck,
  Sparkles,
  XCircle,
} from "lucide-react";
import { bridge } from "../api/bridge";
import { useUzjam } from "../state/useUzjamStore";
import type { DspSelfTestReport, EdgeLayoutId, ThemeId } from "../types/uzjam";

const THEMES: { id: ThemeId; name: string; desc: string; swatch: string }[] = [
  { id: "light-studio", name: "Champagne Silver (Light Default)", desc: "Brushed aluminum faceplate + recessed obsidian OLED glass", swatch: "#c86a15" },
  { id: "reference-studio", name: "Obsidian Cockpit (Dark)", desc: "Matte carbon cockpit tiles, luminous amber & cyan telemetry", swatch: "#f5a638" },
  { id: "analog-heritage", name: "Analog Heritage Rack", desc: "19\" brushed gunmetal, backlit amber VU & copper trim", swatch: "#e59a2e" },
  { id: "cyber", name: "Cyber Telemetry", desc: "Deep obsidian slate with high-contrast cyan & magenta accents", swatch: "#00e5ff" },
  { id: "minimal", name: "Minimal Studio", desc: "Monochromatic matte hardware distraction-free finish", swatch: "#e4e4e7" },
  { id: "oled-black", name: "OLED True Black", desc: "Pure #000000 chassis with warm gold glass telemetry", swatch: "#f5a638" },
];

export const EdgeSettingsView: React.FC<{ onOpenWizard: () => void }> = ({ onOpenWizard }) => {
  const {
    isDesktop,
    preferences,
    updatePreferences,
    monitors,
    edgeStatus,
    launchEdgeCompanion,
    closeEdgeCompanion,
    refreshHardware,
    resources,
    notify,
  } = useUzjam();

  const [selfTest, setSelfTest] = useState<DspSelfTestReport | null>(null);
  const [testing, setTesting] = useState(false);

  const edge = preferences.edge;

  const updateEdge = (patch: Partial<typeof edge>) => {
    updatePreferences({ edge: { ...edge, ...patch } });
  };

  const runSelfTest = async () => {
    setTesting(true);
    try {
      const report = await bridge.runDspSelfTest();
      setSelfTest(report);
      notify(
        report.passedAll
          ? `All ${report.items.length} DSP mathematical checks passed in ${report.durationMs.toFixed(1)} ms`
          : "One or more DSP self-tests failed — inspect results below",
        report.passedAll ? "safe" : "danger",
      );
    } catch (e) {
      notify(String(e), "danger");
    } finally {
      setTesting(false);
    }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "var(--gap)" }}>
      {/* Header */}
      <div className="uz-panel" style={{ padding: "10px 14px", flexDirection: "row", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <Settings size={16} color="var(--accent-bright)" />
          <div>
            <div style={{ fontWeight: 700, fontSize: 14 }}>Corsair XENEON EDGE Companion &amp; Studio Settings</div>
            <div style={{ fontSize: 11, color: "var(--text-muted)" }}>
              2560 × 720 touchscreen companion · 6 studio themes · Accessibility · Tray &amp; Windows startup · Live DSP Verification
            </div>
          </div>
        </div>
        <button className="uz-btn sm" onClick={onOpenWizard}>
          <Sparkles size={13} /> Run Setup Wizard
        </button>
      </div>

      {/* Corsair XENEON EDGE Companion Panel */}
      <section className="uz-panel" style={{ borderColor: edgeStatus.xeneonDetected ? "var(--accent)" : undefined }}>
        <div className="uz-panel-header" style={{ flexWrap: "wrap" }}>
          <span className="uz-panel-title">
            <Monitor size={14} /> Corsair XENEON EDGE Touchscreen Companion (2560 × 720)
          </span>
          <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
            <span className={`uz-badge ${edgeStatus.xeneonDetected ? "safe" : "warn"}`}>
              {edgeStatus.xeneonDetected ? "2560×720 DISPLAY DETECTED" : "NO 2560×720 DISPLAY (ANY MONITOR SUPPORTED)"}
            </span>
            <button type="button" className="uz-btn sm" disabled={!isDesktop} onClick={() => void refreshHardware()}>
              <RefreshCw size={12} /> {isDesktop ? "Scan Displays" : "Desktop Only"}
            </button>
            {edgeStatus.open ? (
              <button type="button" className="uz-btn sm danger" disabled={!isDesktop} onClick={() => void closeEdgeCompanion()}>
                Close EDGE Window
              </button>
            ) : (
              <button type="button" className="uz-btn sm primary" disabled={!isDesktop} onClick={() => void launchEdgeCompanion()}>
                <Monitor size={12} /> {isDesktop ? "Launch EDGE Companion" : "Windows Desktop Only"}
              </button>
            )}
          </div>
        </div>

        <div className="uz-grid-3">
          <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 11.5 }}>
            Target Display Monitor
            <select
              className="uz-select"
              value={edge.monitorIndex === null ? "auto" : String(edge.monitorIndex)}
              onChange={(e) => {
                const idx = e.target.value === "auto" ? null : Number(e.target.value);
                updateEdge({ monitorIndex: idx });
                if (edgeStatus.open) void launchEdgeCompanion({ monitorIndex: idx });
              }}
            >
              <option value="auto">Auto-Detect 2560 × 720 XENEON EDGE</option>
              {monitors.map((m) => (
                <option key={m.index} value={m.index}>
                  #{m.index + 1}: {m.width}×{m.height} {m.isXeneonEdge ? "★ XENEON EDGE" : m.isPrimary ? "(Primary)" : ""}
                </option>
              ))}
            </select>
          </label>

          <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 11.5 }}>
            Companion Layout Mode
            <select
              className="uz-select"
              value={edge.layout}
              onChange={(e) => updateEdge({ layout: e.target.value as EdgeLayoutId })}
            >
              <option value="hybrid">Hybrid Analog / Digital Dashboard</option>
              <option value="spectrum">Full-Width Spectrum Analyzer</option>
              <option value="dual-vu">Dual Massive Analog VU Meters</option>
            </select>
          </label>

          <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 11.5 }}>
            Independent EDGE Theme
            <select
              className="uz-select"
              value={edge.theme}
              onChange={(e) => updateEdge({ theme: e.target.value as ThemeId })}
            >
              {THEMES.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div style={{ display: "flex", gap: 18, alignItems: "center", flexWrap: "wrap", paddingTop: 4 }}>
          <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12, cursor: "pointer" }}>
            <input
              type="checkbox"
              checked={edge.borderless}
              onChange={(e) => {
                updateEdge({ borderless: e.target.checked });
                if (edgeStatus.open) void launchEdgeCompanion({ borderless: e.target.checked });
              }}
            />
            Borderless Fullscreen
          </label>
          <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12, cursor: "pointer" }}>
            <input
              type="checkbox"
              checked={edge.alwaysOnTop}
              onChange={(e) => {
                updateEdge({ alwaysOnTop: e.target.checked });
                if (edgeStatus.open) void launchEdgeCompanion({ alwaysOnTop: e.target.checked });
              }}
            />
            Always on Top
          </label>
          <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12, cursor: "pointer" }}>
            <input
              type="checkbox"
              checked={edge.autoRestore}
              onChange={(e) => updateEdge({ autoRestore: e.target.checked })}
            />
            Auto-Restore on Startup
          </label>
          <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12 }}>
            Brightness: <strong className="mono">{edge.brightness}%</strong>
            <input
              className="uz-range"
              type="range"
              min={20}
              max={100}
              step={5}
              value={edge.brightness}
              onChange={(e) => updateEdge({ brightness: Number(e.target.value) })}
            />
          </label>
          <select
            className="uz-select"
            style={{ height: 28 }}
            value={edge.animationIntensity}
            onChange={(e) => updateEdge({ animationIntensity: e.target.value as typeof edge.animationIntensity })}
          >
            <option value="off">Anim: Static / Off</option>
            <option value="low">Anim: Low Power</option>
            <option value="normal">Anim: Normal</option>
            <option value="vivid">Anim: Vivid</option>
          </select>
        </div>
      </section>

      {/* Themes, Colors & Interface Density */}
      <section className="uz-panel">
        <div className="uz-panel-header">
          <span className="uz-panel-title">
            <Palette size={14} /> Visual Design System &amp; Accessibility
          </span>
        </div>
        <div className="uz-grid-3" style={{ gap: 8 }}>
          {THEMES.map((t) => (
            <button
              key={t.id}
              onClick={() => updatePreferences({ theme: t.id })}
              style={{
                textAlign: "left",
                padding: "10px 12px",
                borderRadius: 7,
                cursor: "pointer",
                background: preferences.theme === t.id ? "var(--accent-dim)" : "var(--bg-well)",
                border: `1px solid ${preferences.theme === t.id ? "var(--accent)" : "var(--border-subtle)"}`,
                color: "var(--text-primary)",
                display: "flex",
                alignItems: "center",
                gap: 10,
              }}
            >
              <span style={{ width: 16, height: 16, borderRadius: 4, background: t.swatch, flexShrink: 0 }} />
              <div>
                <div style={{ fontWeight: 700, fontSize: 12.5 }}>{t.name}</div>
                <div style={{ fontSize: 10.5, color: "var(--text-secondary)" }}>{t.desc}</div>
              </div>
            </button>
          ))}
        </div>

        <div style={{ display: "flex", gap: 16, flexWrap: "wrap", alignItems: "center", paddingTop: 6 }}>
          <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12 }}>
            Custom Accent
            <input
              type="color"
              value={preferences.customAccent || "#3b82f6"}
              onChange={(e) => updatePreferences({ customAccent: e.target.value })}
            />
            {preferences.customAccent && (
              <button className="uz-btn sm" onClick={() => updatePreferences({ customAccent: "" })}>
                Reset
              </button>
            )}
          </label>
          <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12 }}>
            Graph Curve
            <input
              type="color"
              value={preferences.graphColor || "#5ea8ff"}
              onChange={(e) => updatePreferences({ graphColor: e.target.value })}
            />
            {preferences.graphColor && (
              <button className="uz-btn sm" onClick={() => updatePreferences({ graphColor: "" })}>
                Reset
              </button>
            )}
          </label>
          <select
            className="uz-select"
            value={preferences.meterStyle}
            onChange={(e) => updatePreferences({ meterStyle: e.target.value as typeof preferences.meterStyle })}
          >
            <option value="studio-blue">Meters: Studio Blue</option>
            <option value="amber-warm">Meters: Vintage Amber</option>
            <option value="emerald-broadcast">Meters: Broadcast Emerald</option>
            <option value="cyber-rgb">Meters: Cyber RGB</option>
            <option value="monochrome">Meters: Monochrome</option>
          </select>
          <select
            className="uz-select"
            value={preferences.density}
            onChange={(e) => updatePreferences({ density: e.target.value as typeof preferences.density })}
          >
            <option value="compact">Density: Compact</option>
            <option value="comfortable">Density: Comfortable</option>
            <option value="touch">Density: Touch-Friendly</option>
          </select>
          <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12 }}>
            UI Scale: <strong className="mono">{Math.round(preferences.uiScale * 100)}%</strong>
            <input
              className="uz-range"
              type="range"
              min={85}
              max={130}
              step={5}
              value={Math.round(preferences.uiScale * 100)}
              onChange={(e) => updatePreferences({ uiScale: Number(e.target.value) / 100 })}
            />
          </label>
        </div>
      </section>

      {/* System Integration, Performance & Privacy + Automated DSP Verification */}
      <div className="uz-grid-2">
        <section className="uz-panel">
          <div className="uz-panel-header">
            <span className="uz-panel-title">
              <ShieldCheck size={14} /> Windows Integration, Privacy &amp; Shortcuts
            </span>
          </div>
          <label style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 12.5, opacity: isDesktop ? 1 : 0.55 }}>
            <span>Start UZjam automatically with Windows (HKCU Run) {!isDesktop && "— Desktop only"}</span>
            <input
              type="checkbox"
              disabled={!isDesktop}
              checked={preferences.startWithWindows}
              onChange={async (e) => {
                try {
                  const res = await bridge.setAutostart(e.target.checked);
                  updatePreferences({ startWithWindows: res });
                  notify(res ? "Enabled Start with Windows" : "Disabled Start with Windows", "safe");
                } catch (err) {
                  notify(String(err), "danger");
                }
              }}
            />
          </label>
          <label style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 12.5, opacity: isDesktop ? 1 : 0.55 }}>
            <span>Minimize to System Tray when closing main window {!isDesktop && "— Desktop only"}</span>
            <input
              type="checkbox"
              disabled={!isDesktop}
              checked={preferences.minimizeToTray}
              onChange={(e) => updatePreferences({ minimizeToTray: e.target.checked })}
            />
          </label>
          <div className="uz-well" style={{ fontSize: 11.5, color: "var(--text-secondary)", lineHeight: 1.5 }}>
            <strong>100% Local-First Privacy:</strong> Zero mandatory accounts, zero cloud telemetry, zero audio uploads. All presets, headphones, and preferences live locally in SQLite (<code>uzjam2.db</code>). Live Resource Footprint: <strong className="mono">{resources.cpuPercent.toFixed(1)}% CPU · {resources.memoryMb.toFixed(0)} MB RAM</strong>.
          </div>
          <div className="uz-well" style={{ fontSize: 11.5 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 6, fontWeight: 700, marginBottom: 4 }}>
              <Keyboard size={13} /> Keyboard Shortcuts
            </div>
            <div className="mono" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 4, fontSize: 11, color: "var(--text-secondary)" }}>
              <span>1–9 : Switch workspace views</span>
              <span>B : Toggle DSP Bypass</span>
              <span>Ctrl+Z / Ctrl+Y : Undo / Redo EQ</span>
              <span>Double-click graph : Add filter</span>
              <span>Scroll on node : Adjust Q</span>
              <span>Double-click knob : Reset 0</span>
            </div>
          </div>
        </section>

        {/* Built-In Live Mathematical DSP Self-Test Suite */}
        <section className="uz-panel">
          <div className="uz-panel-header">
            <span className="uz-panel-title">
              <FlaskConical size={14} /> Real-Time DSP Mathematical Self-Test Bench
            </span>
            <button type="button" className="uz-btn sm primary" disabled={!isDesktop || testing} onClick={() => void runSelfTest()}>
              {!isDesktop ? "Windows Desktop Only" : testing ? "Running..." : "Run Verification"}
            </button>
          </div>
          <p style={{ margin: 0, fontSize: 11.5, color: "var(--text-secondary)" }}>
            Executes live generated Sine, Pink Noise, Clip-Prevention, Limiter Ceiling, L/R Channel Isolation, and 20-Band Throughput benchmarks through the real Rust <code>DspChainProcessor</code>.
          </p>
          {selfTest ? (
            <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
              {selfTest.items.map((item) => (
                <div
                  key={item.name}
                  className="uz-well"
                  style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, padding: "6px 9px" }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 11.5 }}>
                    {item.passed ? (
                      <CheckCircle2 size={14} color="var(--safe)" />
                    ) : (
                      <XCircle size={14} color="var(--danger)" />
                    )}
                    <span>{item.name}</span>
                  </div>
                  <span className="mono" style={{ fontSize: 11, color: item.passed ? "var(--safe)" : "var(--danger)" }}>
                    {item.measured}
                  </span>
                </div>
              ))}
              <div className="mono" style={{ fontSize: 11, color: "var(--text-muted)", textAlign: "right" }}>
                Total suite time: {selfTest.durationMs.toFixed(2)} ms
              </div>
            </div>
          ) : (
            <div className="uz-well" style={{ padding: 18, textAlign: "center", color: "var(--text-muted)", fontSize: 12 }}>
              Click <strong>Run Verification</strong> to validate actual Rust DSP output on this machine.
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
