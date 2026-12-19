import React, { useState } from "react";
import {
  Check,
  ExternalLink,
  Link2,
  Play,
  Radio,
  RefreshCw,
  ShieldAlert,
  Square,
  Unlink2,
  Usb,
} from "lucide-react";
import { bridge } from "../api/bridge";
import { ROUTE_CAPABILITY_MATRIX, type CapabilitySupport } from "../state/routeCapabilities";
import { useUzjam } from "../state/useUzjamStore";
import type { TestSignalKind } from "../types/uzjam";

function supportBadge(status: CapabilitySupport): { cls: string; label: string } {
  if (status === "full") return { cls: "safe", label: "YES" };
  if (status === "partial") return { cls: "warn", label: "PARTIAL" };
  return { cls: "danger", label: "NO" };
}

export const DevicesRoutingView: React.FC = () => {
  const {
    isDesktop,
    inventory,
    audioStatus,
    directApoStatus,
    eqApoStatus,
    extensionStatus,
    manufacturerApps,
    deviceBindings,
    saveDeviceBinding,
    presets,
    headphones,
    profile,
    refreshHardware,
    switchDefaultOutput,
    connectEqApo,
    disconnectEqApo,
    signalGenRunning,
    signalGenConfig,
    setSignalGenConfig,
    startSignalGen,
    stopSignalGen,
    setNav,
    notify,
  } = useUzjam();

  const [routeSourceId, setRouteSourceId] = useState(
    inventory?.recommendedInputId || inventory?.inputDevices[0]?.id || "",
  );
  const [routeOutputId, setRouteOutputId] = useState(
    inventory?.defaultOutputId || inventory?.outputDevices[0]?.id || "",
  );
  const [bufferFrames, setBufferFrames] = useState(256);
  const [customMfgPath, setCustomMfgPath] = useState("");

  const outputs = inventory?.outputDevices || [];
  const inputs = inventory?.inputDevices || [];

  const handleStartWasapiRoute = async () => {
    if (!routeSourceId || !routeOutputId) {
      notify("Select distinct capture source and listening output endpoints first.", "warn");
      return;
    }
    try {
      await bridge.startAudioRoute({
        sourceDeviceId: routeSourceId,
        outputDeviceId: routeOutputId,
        preferredBufferFrames: bufferFrames,
        profile,
      });
      await refreshHardware();
      notify("WASAPI Rust DSP processing route started", "safe");
    } catch (e) {
      notify(String(e), "danger");
    }
  };

  const handleStopWasapiRoute = async () => {
    try {
      await bridge.stopAudioRoute();
      await refreshHardware();
      notify("WASAPI processing route stopped", "info");
    } catch (e) {
      notify(String(e), "danger");
    }
  };

  const toppingApp = manufacturerApps.find((m) => m.id === "topping-tune");

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "var(--gap)" }}>
      {/* Header */}
      <div className="uz-panel" style={{ padding: "10px 14px", flexDirection: "row", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <Usb size={16} color="var(--accent-bright)" />
          <div>
            <div style={{ fontWeight: 700, fontSize: 14 }}>Audio Devices &amp; System-Wide Windows Routing</div>
            <div style={{ fontSize: 11, color: "var(--text-muted)" }}>
              USB DACs (Topping DX5 II compatible), Bluetooth, HDMI, Speakers &amp; Virtual endpoints · Honest processing architecture
            </div>
          </div>
        </div>
        <button type="button" className="uz-btn sm" disabled={!isDesktop} onClick={() => void refreshHardware()}>
          <RefreshCw size={13} /> {isDesktop ? "Refresh Devices" : "Windows Desktop Only"}
        </button>
      </div>

      {!isDesktop && (
        <div className="uz-panel" style={{ borderColor: "var(--accent)", flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
          <div style={{ fontSize: 12.5 }}>
            <strong>Browser Web Audio Mode:</strong> Windows Core Audio device enumeration, WASAPI routing, and Equalizer APO are only available in the Windows desktop app. In this browser session, use <strong>Local Library &amp; Browser Tab Capture</strong> or the <strong>Web Audio Test Signal Generator</strong> below.
          </div>
          <button type="button" className="uz-btn sm primary" onClick={() => setNav("library")}>
            Open Local Library &amp; Tab Capture
          </button>
        </div>
      )}

      {/* System-Wide Processing Integration Options */}
      <div className="uz-grid-2">
        {/* 1. Equalizer APO Live System-Wide Bridge */}
        <section className="uz-panel" style={{ opacity: isDesktop ? 1 : 0.6 }}>
          <div className="uz-panel-header">
            <span className="uz-panel-title">System-Wide EQ: Equalizer APO Live Bridge</span>
            <span className={`uz-badge ${eqApoStatus?.linked ? "warn" : eqApoStatus?.installed ? "accent" : "warn"}`}>
              <span className={`uz-led ${eqApoStatus?.linked ? "warn" : eqApoStatus?.installed ? "accent" : "warn"}`} />
              {!isDesktop
                ? "DESKTOP ONLY"
                : eqApoStatus?.linked
                  ? "CONFIGURED (UNVERIFIED)"
                  : eqApoStatus?.installed
                    ? "DETECTED"
                    : "NOT INSTALLED"}
            </span>
          </div>
          <p style={{ margin: 0, fontSize: 12, color: "var(--text-secondary)", lineHeight: 1.45 }}>
            {eqApoStatus?.statusDetail ||
              "Writes UZjam's effective EQ config to Equalizer APO. Connecting a config file does NOT verify that Windows is invoking Equalizer APO on the selected endpoint (exclusive/offload apps or disabled audio enhancements bypass APOs)."}
          </p>
          {eqApoStatus?.unsupportedModules && eqApoStatus.unsupportedModules.length > 0 && (
            <div className="uz-well" style={{ borderColor: "var(--warn)", fontSize: 11.5, color: "var(--warn)" }}>
              <strong>Active modules NOT applied by Equalizer APO:</strong>{" "}
              {eqApoStatus.unsupportedModules.join(", ")}. Use WASAPI Rust DSP Router for full chain playback.
            </div>
          )}
          <div className="uz-well mono" style={{ fontSize: 11, color: "var(--text-muted)" }}>
            Config: {eqApoStatus?.configPath || "C:\\Program Files\\EqualizerAPO\\config\\config.txt"}
            <br />
            Runtime verification: {eqApoStatus?.runtimeVerified ? "Verified" : "Unverified (config file sync only)"} · Backup:{" "}
            {eqApoStatus?.backupExists ? "config.uzjam.backup.txt preserved" : "Created on Connect"}
          </div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            {eqApoStatus?.linked ? (
              <button type="button" className="uz-btn danger" disabled={!isDesktop} onClick={() => void disconnectEqApo()}>
                <Unlink2 size={13} /> Disconnect Bridge
              </button>
            ) : (
              <button
                type="button"
                className="uz-btn primary"
                disabled={!isDesktop || !eqApoStatus?.installed}
                onClick={() => void connectEqApo()}
              >
                <Link2 size={13} /> Connect Equalizer APO Bridge
              </button>
            )}
          </div>
        </section>

        {/* 2. Native WASAPI Source -> Full 11-Stage Rust DSP -> Output Router */}
        <section className="uz-panel" style={{ opacity: isDesktop ? 1 : 0.6 }}>
          <div className="uz-panel-header">
            <span className="uz-panel-title">WASAPI Full Rust DSP Router (All 11 Modules)</span>
            <span className={`uz-badge ${audioStatus?.running ? "safe" : ""}`}>
              <span className={`uz-led ${audioStatus?.running ? "on" : ""}`} />
              {audioStatus?.running ? "RUNNING" : "STOPPED"}
            </span>
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
            <label style={{ fontSize: 11, color: "var(--text-secondary)", display: "flex", flexDirection: "column", gap: 4 }}>
              Capture Source (Virtual Cable / Input)
              <select className="uz-select" value={routeSourceId} onChange={(e) => setRouteSourceId(e.target.value)}>
                <option value="">Select source...</option>
                {inputs.map((s) => (
                  <option key={`${s.kind}-${s.id}`} value={s.id}>
                    [{s.kind === "systemLoopback" ? "Loopback" : "Input"}] {s.name}
                  </option>
                ))}
              </select>
            </label>
            <label style={{ fontSize: 11, color: "var(--text-secondary)", display: "flex", flexDirection: "column", gap: 4 }}>
              Listening Output (Physical DAC / Headphones)
              <select className="uz-select" value={routeOutputId} onChange={(e) => setRouteOutputId(e.target.value)}>
                <option value="">Select output...</option>
                {outputs.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
            <select
              className="uz-select"
              style={{ height: 28 }}
              value={bufferFrames}
              onChange={(e) => setBufferFrames(Number(e.target.value))}
            >
              <option value={128}>Buffer: 128 fr (Low Latency)</option>
              <option value={256}>Buffer: 256 fr (Balanced)</option>
              <option value={512}>Buffer: 512 fr (Safe)</option>
              <option value={1024}>Buffer: 1024 fr (Max Stability)</option>
            </select>
            <div style={{ display: "flex", gap: 6 }}>
              {audioStatus?.running ? (
                <button type="button" className="uz-btn danger" disabled={!isDesktop} onClick={() => void handleStopWasapiRoute()}>
                  <Square size={12} /> Stop Route
                </button>
              ) : (
                <button type="button" className="uz-btn primary" disabled={!isDesktop} onClick={() => void handleStartWasapiRoute()}>
                  <Play size={12} /> Start Rust DSP Route
                </button>
              )}
            </div>
          </div>
          {audioStatus?.running && (
            <div className="uz-well mono" style={{ fontSize: 11 }}>
              {audioStatus.sampleRateHz} Hz · {audioStatus.channels} ch · Latency {audioStatus.estimatedLatencyMs.toFixed(1)} ms · XRUNs: {audioStatus.xruns} · Clock Adj: {audioStatus.clockAdjustments}
            </div>
          )}
        </section>
      </div>

      {/* Live Test Signal Generator + Chrome Tab Bridge + Native Endpoint APO Status */}
      <div className="uz-grid-2">
        <section className="uz-panel">
          <div className="uz-panel-header">
            <span className="uz-panel-title">
              <Radio size={13} /> Hardware Test Signal Generator (Through Live Rust DSP)
            </span>
            <span className={`uz-badge ${signalGenRunning ? "safe" : ""}`}>
              {signalGenRunning ? "GENERATING" : "IDLE"}
            </span>
          </div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            <select
              className="uz-select"
              value={signalGenConfig.kind}
              onChange={(e) => setSignalGenConfig({ ...signalGenConfig, kind: e.target.value as TestSignalKind })}
            >
              <option value="sine">Sine Wave</option>
              <option value="logSweep">Log Frequency Sweep (20 Hz–20 kHz)</option>
              <option value="pinkNoise">Pink Noise (−3 dB/oct)</option>
              <option value="whiteNoise">White Noise (Flat)</option>
              <option value="stereoTest">Stereo L / R / Phase ID Test</option>
              <option value="silence">Digital Silence</option>
            </select>
            {signalGenConfig.kind === "sine" && (
              <input
                className="uz-input mono"
                type="number"
                style={{ width: 92 }}
                min={20}
                max={20000}
                value={signalGenConfig.frequencyHz}
                onChange={(e) => setSignalGenConfig({ ...signalGenConfig, frequencyHz: Number(e.target.value) || 1000 })}
              />
            )}
            <label style={{ fontSize: 11.5, display: "inline-flex", alignItems: "center", gap: 6 }}>
              Level: <strong className="mono">{signalGenConfig.levelDbfs} dBFS</strong>
              <input
                className="uz-range"
                type="range"
                min={-48}
                max={-3}
                step={1}
                value={signalGenConfig.levelDbfs}
                onChange={(e) => setSignalGenConfig({ ...signalGenConfig, levelDbfs: Number(e.target.value) })}
              />
            </label>
            {signalGenRunning ? (
              <button className="uz-btn danger" onClick={() => void stopSignalGen()}>
                <Square size={12} /> Stop Signal
              </button>
            ) : (
              <button className="uz-btn primary" onClick={() => void startSignalGen(routeOutputId || null)}>
                <Play size={12} /> Play Through DSP
              </button>
            )}
          </div>
          <div style={{ fontSize: 11, color: "var(--text-muted)" }}>
            Audition EQ filters, crossfeed, stereo width, compressor, and channel delay directly with calibrated test tones.
          </div>
        </section>

        <section className="uz-panel">
          <div className="uz-panel-header">
            <span className="uz-panel-title">Chrome Tab Bridge &amp; Native Endpoint APO</span>
          </div>
          <div className="uz-well" style={{ fontSize: 11.5, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <div>
              <strong>Chrome Exact-Tab Bridge</strong> (localhost:{extensionStatus?.port || 39847})
              <div style={{ color: "var(--text-muted)", fontSize: 11 }}>
                {extensionStatus?.streaming
                  ? `Streaming: ${extensionStatus.tabTitle || "Chrome tab"}`
                  : `Pairing code: ${extensionStatus?.pairingCode || "—"}`}
              </div>
            </div>
            <span className={`uz-badge ${extensionStatus?.connected ? "safe" : ""}`}>
              {extensionStatus?.connected ? "PAIRED" : "READY"}
            </span>
          </div>
          <div className="uz-well" style={{ fontSize: 11.5, display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
            <div>
              <strong>UZjam Signed Endpoint APO</strong>
              <div style={{ color: "var(--text-muted)", fontSize: 11 }}>
                {directApoStatus?.statusDetail || "Requires Microsoft-signed driver package per endpoint."}
              </div>
            </div>
            <span className="uz-badge warn">
              <ShieldAlert size={11} /> {directApoStatus?.installed ? "INSTALLED" : "UNSIGNED"}
            </span>
          </div>
        </section>
      </div>

      {/* Connected Output Devices & Per-Device Auto-Restore Profiles */}
      <section className="uz-panel">
        <div className="uz-panel-header">
          <span className="uz-panel-title">Connected Audio Output Devices ({outputs.length})</span>
          <span style={{ fontSize: 11, color: "var(--text-muted)" }}>
            Bind headphones &amp; presets to devices for automatic recall when reconnected
          </span>
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {outputs.map((dev) => {
            const binding = deviceBindings.find((b) => b.deviceId === dev.id) || {
              deviceId: dev.id,
              deviceName: dev.name,
              headphoneId: null,
              presetId: null,
              autoRestore: true,
              manufacturerAppPath: null,
            };
            const isTopping = dev.name.toLowerCase().includes("topping") || dev.name.toLowerCase().includes("dx5");
            return (
              <div
                key={dev.id}
                className="uz-well"
                style={{
                  display: "grid",
                  gridTemplateColumns: "1.4fr 1fr 1fr auto",
                  gap: 10,
                  alignItems: "center",
                  borderColor: dev.isDefault ? "var(--accent)" : undefined,
                }}
              >
                <div style={{ minWidth: 0 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                    <strong style={{ fontSize: 13 }}>{dev.name}</strong>
                    {dev.isDefault && <span className="uz-badge safe">DEFAULT</span>}
                    <span className="uz-badge accent">{dev.transport.toUpperCase()}</span>
                    {isTopping && <span className="uz-badge safe">TOPPING USB DAC</span>}
                  </div>
                  <div className="mono" style={{ fontSize: 11, color: "var(--text-muted)", marginTop: 2 }}>
                    {dev.maxChannels} ch · {(dev.supportedSampleRates[0] || 48000) / 1000} kHz ·{" "}
                    {dev.supportedBitDepths[0] || 32}-bit {dev.manufacturer ? `· ${dev.manufacturer}` : ""}
                  </div>
                </div>

                <select
                  className="uz-select"
                  aria-label={`Headphone for ${dev.name}`}
                  value={binding.headphoneId || ""}
                  onChange={(e) =>
                    void saveDeviceBinding({ ...binding, headphoneId: e.target.value || null })
                  }
                >
                  <option value="">Headphone: None</option>
                  {headphones.map((h) => (
                    <option key={h.id} value={h.id}>
                      {h.brand} {h.model}
                    </option>
                  ))}
                </select>

                <select
                  className="uz-select"
                  aria-label={`Preset for ${dev.name}`}
                  value={binding.presetId || ""}
                  onChange={(e) =>
                    void saveDeviceBinding({ ...binding, presetId: e.target.value || null })
                  }
                >
                  <option value="">Preset: Manual</option>
                  {presets.map((p) => (
                    <option key={p.id} value={p.id}>
                      Preset: {p.name}
                    </option>
                  ))}
                </select>

                <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                  <label style={{ fontSize: 11, display: "inline-flex", alignItems: "center", gap: 4, cursor: "pointer" }} title="Auto-restore profile when this device becomes active">
                    <input
                      type="checkbox"
                      checked={binding.autoRestore}
                      onChange={(e) =>
                        void saveDeviceBinding({ ...binding, autoRestore: e.target.checked })
                      }
                    />
                    Auto
                  </label>
                  <button
                    className={`uz-btn sm ${dev.isDefault ? "" : "primary"}`}
                    disabled={dev.isDefault}
                    onClick={() => void switchDefaultOutput(dev.id)}
                  >
                    <Check size={12} /> {dev.isDefault ? "Active" : "Set Default"}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Authoritative Audio Route Capability Matrix */}
      <section className="uz-panel">
        <div className="uz-panel-header">
          <span className="uz-panel-title">Audio Route Capability Matrix (Honest Feature Parity)</span>
          <span style={{ fontSize: 11.5, color: "var(--text-secondary)" }}>
            Exact processing capabilities across all 5 audio routes · No silent feature omissions
          </span>
        </div>
        <div style={{ overflowX: "auto" }}>
          <table
            style={{
              width: "100%",
              borderCollapse: "collapse",
              fontSize: 11.5,
              textAlign: "left",
            }}
          >
            <thead>
              <tr style={{ borderBottom: "1px solid var(--border-strong)", color: "var(--text-secondary)" }}>
                <th style={{ padding: "7px 8px" }}>Capability</th>
                <th style={{ padding: "7px 8px" }}>Browser Web Audio</th>
                <th style={{ padding: "7px 8px" }}>WASAPI Rust DSP</th>
                <th style={{ padding: "7px 8px" }}>Chrome→Desktop</th>
                <th style={{ padding: "7px 8px" }}>UZjam Endpoint APO</th>
                <th style={{ padding: "7px 8px" }}>Equalizer APO Bridge</th>
              </tr>
            </thead>
            <tbody>
              {ROUTE_CAPABILITY_MATRIX.map((row) => {
                const cells = [
                  row.browser,
                  row.wasapi,
                  row.chromeDesktop,
                  row.nativeApo,
                  row.equalizerApo,
                ];
                return (
                  <tr key={row.capability} style={{ borderBottom: "1px solid var(--border-subtle)" }}>
                    <td style={{ padding: "7px 8px", fontWeight: 600 }}>{row.capability}</td>
                    {cells.map((cell, i) => {
                      const b = supportBadge(cell.status);
                      return (
                        <td key={i} style={{ padding: "7px 8px", verticalAlign: "top" }}>
                          <span className={`uz-badge ${b.cls}`} style={{ marginBottom: 3 }}>
                            {b.label}
                          </span>
                          <div style={{ fontSize: 10.5, color: "var(--text-secondary)", lineHeight: 1.35 }}>
                            {cell.note}
                          </div>
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Manufacturer Companion Shortcuts (Topping DX5 II / TOPPING Tune, Equalizer APO, iCUE) */}
      <section className="uz-panel">
        <div className="uz-panel-header">
          <span className="uz-panel-title">Manufacturer Software Shortcuts (No Fake Proprietary Controls)</span>
          <span style={{ fontSize: 11, color: "var(--text-muted)" }}>
            Hardware-specific DAC features (such as Topping DX5 II filters/PEQ) stay in official vendor apps
          </span>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          {manufacturerApps.map((app) => (
            <button
              key={app.id}
              className={`uz-btn sm ${app.installed ? "" : ""}`}
              disabled={!app.installed}
              title={app.installed ? app.executablePath : `${app.name} not detected on disk`}
              onClick={() =>
                void bridge
                  .launchExternalApp(app.executablePath)
                  .catch((e) => notify(String(e), "danger"))
              }
            >
              <ExternalLink size={12} /> {app.name} {!app.installed ? "(Not Found)" : ""}
            </button>
          ))}
          {!toppingApp?.installed && (
            <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
              <input
                className="uz-input"
                style={{ width: 280 }}
                placeholder="Custom vendor .exe path (e.g. TOPPING Tune)"
                value={customMfgPath}
                onChange={(e) => setCustomMfgPath(e.target.value)}
              />
              <button
                className="uz-btn sm"
                disabled={!customMfgPath.trim()}
                onClick={() =>
                  void bridge
                    .launchExternalApp(customMfgPath)
                    .catch((e) => notify(String(e), "danger"))
                }
              >
                Launch
              </button>
            </div>
          )}
        </div>
      </section>
    </div>
  );
};
