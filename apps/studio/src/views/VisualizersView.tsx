import React, { useState } from "react";
import { Activity, Maximize2, Minimize2, RotateCcw } from "lucide-react";
import { bridge } from "../api/bridge";
import { RotaryKnob } from "../components/RotaryKnob";
import { VisualizerCanvas } from "../components/VisualizerCanvas";
import { useUzjam } from "../state/useUzjamStore";
import type { VisualizerConfig, VisualizerModeId } from "../types/uzjam";

const VISUALIZER_MODES: { id: VisualizerModeId; name: string; group: string }[] = [
  { id: "classic-vu", name: "Classic Analog VU", group: "Analog" },
  { id: "dual-mono-vu", name: "Dual Mono Analog", group: "Analog" },
  { id: "vintage-amp", name: "Vintage Amplifier", group: "Analog" },
  { id: "digital-peak", name: "Digital Peak Meters", group: "Meters" },
  { id: "loudness", name: "LUFS Loudness Meter", group: "Meters" },
  { id: "led-spectrum", name: "LED Spectrum Analyzer", group: "Spectrum" },
  { id: "pro-spectrum", name: "Pro Frequency Spectrum", group: "Spectrum" },
  { id: "waterfall", name: "Waterfall Spectrogram", group: "Spectrum" },
  { id: "circular", name: "Circular Spectrum", group: "Spectrum" },
  { id: "oscilloscope", name: "Stereo Oscilloscope", group: "Phase / Time" },
  { id: "phase-correlation", name: "Stereo Phase Correlation", group: "Phase / Time" },
  { id: "lissajous", name: "Lissajous Vectorscope", group: "Phase / Time" },
  { id: "waveform", name: "Waveform History", group: "Phase / Time" },
  { id: "minimal-ambient", name: "Minimal Ambient", group: "Ambient" },
];

export const VisualizersView: React.FC = () => {
  const {
    isDesktop,
    visualizer,
    chainTelemetry,
    meterSource,
    preferences,
    updatePreferences,
    inventory,
    resetVisualizerLoudness,
    notify,
  } = useUzjam();
  const [expanded, setExpanded] = useState(false);
  const cfg = preferences.visualizer;

  const setViz = (patch: Partial<VisualizerConfig>) => {
    updatePreferences({ visualizer: { ...cfg, ...patch } });
  };

  const meterSourceLabel =
    meterSource === "dsp-route"
      ? "PROCESSED DSP OUTPUT (WASAPI / EXTENSION)"
      : meterSource === "signal-generator"
        ? "TEST SIGNAL GENERATOR (POST-DSP)"
        : meterSource === "browser-audio"
          ? "BROWSER WEB AUDIO (PRE/POST EQ)"
          : meterSource === "loopback-monitor"
            ? "WINDOWS LOOPBACK TAP (MONITOR ONLY — NOT DSP GR)"
            : "METERS IDLE (NO ACTIVE STREAM)";

  const isVuMode = cfg.mode === "classic-vu" || cfg.mode === "dual-mono-vu" || cfg.mode === "vintage-amp";

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "var(--gap)" }}>
      {/* Top Bar */}
      <div className="uz-panel" style={{ padding: "10px 14px", flexDirection: "row", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <Activity size={16} color="var(--accent-bright)" />
          <div>
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <span style={{ fontWeight: 700, fontSize: 14 }}>Audio Visualization Engine (14 Modes)</span>
              <span className={`uz-badge ${meterSource === "dsp-route" || meterSource === "browser-audio" ? "safe" : meterSource === "loopback-monitor" ? "accent" : ""}`}>
                {meterSourceLabel}
              </span>
            </div>
            <div style={{ fontSize: 11.5, color: "var(--text-secondary)" }}>
              Clearly distinguishes Pre-EQ Input, Post-EQ Output, and Windows Loopback Monitor · Pauses automatically when minimized
            </div>
          </div>
        </div>
        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          {/* Requested Quick VU / Spectrum Switch */}
          <div className="uz-seg" role="group" aria-label="Quick meter switch">
            <button
              type="button"
              className={isVuMode ? "active" : ""}
              onClick={() => setViz({ mode: "classic-vu" })}
            >
              VU Meter
            </button>
            <button
              type="button"
              className={!isVuMode ? "active" : ""}
              onClick={() => setViz({ mode: "pro-spectrum" })}
            >
              Spectrum
            </button>
          </div>
          {isDesktop && (
            <select
              className="uz-select"
              aria-label="Loopback monitor device"
              onChange={(e) => {
                const id = e.target.value || null;
                void bridge
                  .visualizerSetDevice(id)
                  .then(() => notify("Updated loopback visualizer capture target", "safe"));
              }}
            >
              <option value="">Monitor: Follow Windows Default</option>
              {(inventory?.outputDevices || []).map((d) => (
                <option key={d.id} value={d.id}>
                  Monitor: {d.name}
                </option>
              ))}
            </select>
          )}
          <button
            type="button"
            className="uz-btn sm"
            onClick={() => void resetVisualizerLoudness()}
          >
            <RotateCcw size={12} /> Reset LUFS
          </button>
          <button type="button" className="uz-btn sm" onClick={() => setExpanded((v) => !v)}>
            {expanded ? <Minimize2 size={13} /> : <Maximize2 size={13} />} {expanded ? "Standard" : "Theater"}
          </button>
        </div>
      </div>

      {/* Mode Selector Grid */}
      <div className="uz-panel" style={{ padding: 10 }}>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 5 }}>
          {VISUALIZER_MODES.map((m) => (
            <button
              key={m.id}
              className={`uz-btn sm ${cfg.mode === m.id ? "primary" : ""}`}
              onClick={() => setViz({ mode: m.id })}
            >
              {m.name}
            </button>
          ))}
        </div>
      </div>

      {/* Main High-DPI Canvas Stage */}
      <section className="uz-panel" style={{ padding: 10 }}>
        <VisualizerCanvas snapshot={visualizer} config={cfg} height={expanded ? 470 : 310} />
        <div style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: 10, paddingTop: 6, fontSize: 11.5 }} className="mono">
          <span>
            IN PEAK (PRE-EQ):{" "}
            <strong>
              {meterSource === "dsp-route" || meterSource === "signal-generator" || meterSource === "browser-audio"
                ? chainTelemetry.inputPeakDbfs[0] > -90
                  ? `${chainTelemetry.inputPeakDbfs[0].toFixed(1)} dBFS`
                  : "−∞"
                : "N/A (Loopback)"}
            </strong>
          </span>
          <span>
            VU (300ms): L <strong>{visualizer.vuDb[0] > -39 ? `${visualizer.vuDb[0].toFixed(1)} VU` : "−∞"}</strong> / R{" "}
            <strong>{visualizer.vuDb[1] > -39 ? `${visualizer.vuDb[1].toFixed(1)} VU` : "−∞"}</strong>
          </span>
          <span>
            OUT PEAK: L <strong>{visualizer.peakDbfs[0] > -90 ? `${visualizer.peakDbfs[0].toFixed(1)}` : "−∞"}</strong> / R{" "}
            <strong>{visualizer.peakDbfs[1] > -90 ? `${visualizer.peakDbfs[1].toFixed(1)}` : "−∞"} dBFS</strong>
          </span>
          <span>
            COMP / LIM GR:{" "}
            <strong>
              {meterSource === "dsp-route" || meterSource === "signal-generator" || meterSource === "browser-audio"
                ? `${chainTelemetry.compressorGrDb.toFixed(1)} / ${chainTelemetry.limiterGrDb.toFixed(1)} dB`
                : "N/A"}
            </strong>
          </span>
          <span>
            LUFS (M/S/I): <strong>{visualizer.lufsMomentary > -69 ? visualizer.lufsMomentary.toFixed(1) : "−∞"}</strong> /{" "}
            <strong>{visualizer.lufsShortTerm > -69 ? visualizer.lufsShortTerm.toFixed(1) : "−∞"}</strong> /{" "}
            <strong>{visualizer.lufsIntegrated > -69 ? visualizer.lufsIntegrated.toFixed(1) : "−∞"}</strong>
          </span>
          <span>
            PHASE: <strong>{visualizer.phaseCorrelation >= 0 ? "+" : ""}{visualizer.phaseCorrelation.toFixed(2)}</strong>
          </span>
        </div>
      </section>

      {/* Calibrated Visualizer Controls */}
      <section className="uz-panel">
        <div className="uz-panel-header">
          <span className="uz-panel-title">Ballistics, Sensitivity, Color &amp; Performance Settings</span>
        </div>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 14 }}>
          <div style={{ display: "flex", gap: 14, flexWrap: "wrap" }}>
            <RotaryKnob label="SENSITIVITY" value={cfg.sensitivityDb} min={-24} max={24} bipolar unit="dB" onChange={(v) => setViz({ sensitivityDb: v })} />
            <RotaryKnob label="ATTACK" value={cfg.attackMs} min={2} max={100} step={1} precision={0} defaultValue={12} unit="ms" onChange={(v) => setViz({ attackMs: v })} />
            <RotaryKnob label="RELEASE" value={cfg.releaseMs} min={30} max={800} step={10} precision={0} defaultValue={180} unit="ms" onChange={(v) => setViz({ releaseMs: v })} />
            <RotaryKnob label="SMOOTHING" value={cfg.smoothing * 100} min={0} max={90} step={1} precision={0} defaultValue={65} unit="%" onChange={(v) => setViz({ smoothing: v / 100 })} />
            <RotaryKnob label="SPEED" value={cfg.animationSpeed} min={0.5} max={2} step={0.1} defaultValue={1} unit="x" onChange={(v) => setViz({ animationSpeed: v })} />
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, minWidth: 320 }}>
            <select
              className="uz-select"
              value={cfg.colorScheme}
              onChange={(e) => setViz({ colorScheme: e.target.value as VisualizerConfig["colorScheme"] })}
            >
              <option value="studio-blue">Palette: Studio Blue</option>
              <option value="amber-warm">Palette: Analog Amber</option>
              <option value="emerald-broadcast">Palette: Broadcast Emerald</option>
              <option value="cyber-rgb">Palette: Cyber RGB</option>
              <option value="monochrome">Palette: Monochrome</option>
            </select>
            <select
              className="uz-select"
              value={cfg.freqRange}
              onChange={(e) => setViz({ freqRange: e.target.value as VisualizerConfig["freqRange"] })}
            >
              <option value="full">Range: 20 Hz – 20 kHz</option>
              <option value="sub">Range: Sub &amp; Bass (20–500 Hz)</option>
              <option value="mid">Range: Midrange (200–6k Hz)</option>
              <option value="high">Range: Treble (2k–20k Hz)</option>
            </select>
            <select
              className="uz-select"
              value={cfg.refreshRate}
              onChange={(e) => {
                const fps = Number(e.target.value) as 60 | 30 | 15;
                setViz({ refreshRate: fps });
                updatePreferences({ fpsCap: fps });
              }}
            >
              <option value={60}>Refresh: 60 FPS (Smooth)</option>
              <option value={30}>Refresh: 30 FPS (Balanced)</option>
              <option value={15}>Refresh: 15 FPS (Low Power)</option>
            </select>
            <select
              className="uz-select"
              value={cfg.background}
              onChange={(e) => setViz({ background: e.target.value as VisualizerConfig["background"] })}
            >
              <option value="dark-grid">BG: Calibrated Grid</option>
              <option value="matte-black">BG: Matte Black</option>
              <option value="brushed-metal">BG: Brushed Metal</option>
            </select>
            <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12, cursor: "pointer", gridColumn: "span 2" }}>
              <input
                type="checkbox"
                checked={cfg.peakHold}
                onChange={(e) => setViz({ peakHold: e.target.checked })}
              />
              Enable Peak-Hold Indicators ({cfg.peakHoldMs} ms)
            </label>
          </div>
        </div>
      </section>
    </div>
  );
};
