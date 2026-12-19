import React, { useState } from "react";
import {
  Activity,
  ArrowDown,
  ArrowUp,
  Cpu,
  Eye,
  EyeOff,
  Headphones,
  LayoutGrid,
  Maximize2,
  Mic,
  Pause,
  Play,
  Power,
  Save,
  SkipBack,
  SkipForward,
  Sliders,
  Trash2,
  Volume2,
  VolumeX,
} from "lucide-react";
import { bridge } from "../api/bridge";
import { RotaryKnob } from "../components/RotaryKnob";
import { VisualizerCanvas } from "../components/VisualizerCanvas";
import { useUzjam } from "../state/useUzjamStore";
import { DEFAULT_DASHBOARD_WIDGETS, type DashboardWidgetConfig } from "../types/uzjam";

export const DashboardView: React.FC = () => {
  const {
    isDesktop,
    profile,
    analysis,
    presets,
    headphones,
    preferences,
    updatePreferences,
    dashboardLayouts,
    saveDashboardLayout,
    deleteDashboardLayout,
    inventory,
    audioStatus,
    eqApoStatus,
    masterVolume,
    setMasterVolume,
    switchDefaultOutput,
    sessions,
    mediaInfo,
    resources,
    visualizer,
    chainTelemetry,
    meterSource,
    activeSampleRateHz,
    toggleLocalPlayPause,
    selectPreset,
    toggleDspBypass,
    setNav,
    notify,
  } = useUzjam();

  const [customizeOpen, setCustomizeOpen] = useState(false);
  const [newLayoutName, setNewLayoutName] = useState("");
  const [dashMeterView, setDashMeterView] = useState<"pro-spectrum" | "classic-vu">("pro-spectrum");

  const widgets = preferences.dashboardWidgets?.length
    ? preferences.dashboardWidgets
    : DEFAULT_DASHBOARD_WIDGETS;

  const updateWidgets = (next: DashboardWidgetConfig[]) => {
    updatePreferences({ dashboardWidgets: next });
  };

  const moveWidget = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= widgets.length) return;
    const copy = [...widgets];
    const [item] = copy.splice(index, 1);
    copy.splice(target, 0, item);
    updateWidgets(copy);
  };

  const cycleSpan = (id: string) => {
    updateWidgets(
      widgets.map((w) =>
        w.id === id ? { ...w, span: (w.span === 1 ? 2 : w.span === 2 ? 3 : 1) as 1 | 2 | 3 } : w,
      ),
    );
  };

  const toggleVisible = (id: string) => {
    updateWidgets(widgets.map((w) => (w.id === id ? { ...w, visible: !w.visible } : w)));
  };

  const handleSaveLayout = async () => {
    const name = newLayoutName.trim();
    if (!name) return;
    const id = `layout-${Date.now().toString(36)}`;
    await saveDashboardLayout({ id, name, widgetsJson: widgets });
    updatePreferences({ activeDashboardLayoutId: id });
    setNewLayoutName("");
    notify(`Saved dashboard layout "${name}"`, "safe");
  };

  const activeOutput =
    inventory?.outputDevices.find((d) => d.id === inventory.defaultOutputId) ||
    inventory?.outputDevices[0] ||
    null;
  const activeInput =
    inventory?.inputDevices.find((d) => d.kind === "input" && d.isDefault) ||
    inventory?.inputDevices.find((d) => d.kind === "input") ||
    null;
  const activeHp = headphones.find((h) => h.id === preferences.activeHeadphoneId) || null;
  const activePreset = presets.find((p) => p.id === preferences.activePresetId) || null;
  const hr = analysis?.analysis.headroom;

  const activeDspModules = [
    profile.dsp.chain.graphicEq.enabled ? "10-Band GEQ" : null,
    profile.filters.some((f) => f.enabled)
      ? `PEQ (${profile.filters.filter((f) => f.enabled).length})`
      : null,
    profile.dsp.chain.bassEnhancer.enabled ? "Bass+" : null,
    profile.dsp.chain.crossfeed.enabled ? "Crossfeed" : null,
    profile.dsp.chain.stereoWidth.enabled ? "Width" : null,
    profile.dsp.chain.loudnessCompensation.enabled ? "Loudness" : null,
    profile.dsp.chain.compressor.enabled ? "Comp" : null,
    profile.dsp.chain.convolution.enabled ? "FIR Conv" : null,
    profile.dsp.chain.channelRouting.enabled ? "Routing" : null,
    profile.dsp.limiterEnabled ? "Limiter" : null,
  ].filter(Boolean) as string[];

  const renderWidget = (w: DashboardWidgetConfig, idx: number) => {
    const spanClass = w.span === 3 ? "uz-span-3" : w.span === 2 ? "uz-span-2" : "";
    const controls = customizeOpen ? (
      <div style={{ display: "flex", gap: 4 }}>
        <button className="uz-btn sm" title="Move earlier" onClick={() => moveWidget(idx, -1)}>
          <ArrowUp size={12} />
        </button>
        <button className="uz-btn sm" title="Move later" onClick={() => moveWidget(idx, 1)}>
          <ArrowDown size={12} />
        </button>
        <button className="uz-btn sm" title="Resize width (1x/2x/3x)" onClick={() => cycleSpan(w.id)}>
          <Maximize2 size={12} /> {w.span}x
        </button>
        <button className="uz-btn sm" title="Hide widget" onClick={() => toggleVisible(w.id)}>
          <EyeOff size={12} />
        </button>
      </div>
    ) : null;

    switch (w.id) {
      case "master-output":
        return (
          <section key={w.id} className={`uz-panel ${spanClass}`}>
            <div className="uz-panel-header">
              <span className="uz-panel-title">
                <Volume2 size={13} /> Output &amp; Master Volume
              </span>
              {controls || (
                <span className="uz-badge accent">{activeOutput?.transport?.toUpperCase() || "AUDIO"}</span>
              )}
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
              <RotaryKnob
                label="MASTER"
                value={Math.round(masterVolume.volumeScalar * 100)}
                min={0}
                max={100}
                step={1}
                defaultValue={75}
                unit="%"
                precision={0}
                size={68}
                onChange={(pct) => void setMasterVolume(pct / 100, undefined)}
              />
              <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: 8, minWidth: 0 }}>
                <select
                  className="uz-select"
                  style={{ width: "100%" }}
                  aria-label="Active audio output device"
                  disabled={!isDesktop}
                  value={activeOutput?.id || ""}
                  onChange={(e) => e.target.value && void switchDefaultOutput(e.target.value)}
                >
                  {(inventory?.outputDevices || []).map((dev) => (
                    <option key={dev.id} value={dev.id}>
                      {dev.isDefault ? "★ " : ""}
                      {dev.name}
                    </option>
                  ))}
                  {!inventory?.outputDevices.length && (
                    <option value="">{isDesktop ? "Windows Default Audio" : "Browser Web Audio Output"}</option>
                  )}
                </select>
                <div style={{ display: "flex", gap: 6 }}>
                  <button
                    className={`uz-btn sm ${masterVolume.muted ? "danger" : ""}`}
                    onClick={() => void setMasterVolume(undefined, !masterVolume.muted)}
                  >
                    {masterVolume.muted ? <VolumeX size={13} /> : <Volume2 size={13} />}
                    {masterVolume.muted ? "Muted" : "Mute"}
                  </button>
                  <button className="uz-btn sm" onClick={() => setNav("devices")}>
                    Devices
                  </button>
                </div>
              </div>
            </div>
          </section>
        );

      case "eq-status":
        return (
          <section key={w.id} className={`uz-panel ${spanClass}`}>
            <div className="uz-panel-header">
              <span className="uz-panel-title">
                <Sliders size={13} /> Equalizer &amp; DSP Engine
              </span>
              {controls || (
                <span className={`uz-badge ${profile.dsp.enabled ? "safe" : "warn"}`}>
                  <span className={`uz-led ${profile.dsp.enabled ? "on" : "warn"}`} />
                  {profile.dsp.enabled ? "ACTIVE" : "BYPASSED"}
                </span>
              )}
            </div>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 15, fontWeight: 700, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {profile.name}
                </div>
                <div style={{ fontSize: 11.5, color: "var(--text-secondary)", marginTop: 2 }}>
                  {eqApoStatus?.linked
                    ? "System-Wide: Equalizer APO Live Bridge"
                    : audioStatus?.running
                      ? "Active: WASAPI Rust DSP Route"
                      : "Standby: Local / Monitor Mode"}
                </div>
              </div>
              <button
                className={`uz-btn ${profile.dsp.enabled ? "primary" : ""}`}
                onClick={toggleDspBypass}
              >
                <Power size={14} /> {profile.dsp.enabled ? "DSP ON" : "BYPASS"}
              </button>
            </div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 5 }}>
              {activeDspModules.length > 0 ? (
                activeDspModules.map((m) => (
                  <span key={m} className="uz-badge accent">
                    {m}
                  </span>
                ))
              ) : (
                <span className="uz-badge">Unity / Flat Reference</span>
              )}
            </div>
          </section>
        );

      case "headphone-preset":
        return (
          <section key={w.id} className={`uz-panel ${spanClass}`}>
            <div className="uz-panel-header">
              <span className="uz-panel-title">
                <Headphones size={13} /> Headphone &amp; Quick Presets
              </span>
              {controls || (
                <button className="uz-btn sm" onClick={() => setNav("headphones")}>
                  Collection
                </button>
              )}
            </div>
            <div style={{ display: "flex", gap: 8 }}>
              <select
                className="uz-select"
                style={{ flex: 1 }}
                aria-label="Active headphone profile"
                value={preferences.activeHeadphoneId || ""}
                onChange={(e) => updatePreferences({ activeHeadphoneId: e.target.value || null })}
              >
                <option value="">No headphone selected</option>
                {headphones.map((h) => (
                  <option key={h.id} value={h.id}>
                    {h.brand} {h.model}
                  </option>
                ))}
              </select>
            </div>
            <div style={{ fontSize: 11, color: "var(--text-muted)" }}>
              Active Preset: <strong style={{ color: "var(--text-primary)" }}>{activePreset?.name || profile.name}</strong>
              {activeHp ? ` · ${activeHp.driverType}` : ""}
            </div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 5 }}>
              {presets.slice(0, 6).map((p) => (
                <button
                  key={p.id}
                  className={`uz-btn sm ${preferences.activePresetId === p.id ? "active" : ""}`}
                  onClick={() => selectPreset(p.id)}
                >
                  {p.name}
                </button>
              ))}
            </div>
          </section>
        );

      case "channel-meters":
        return (
          <section key={w.id} className={`uz-panel ${spanClass}`}>
            <div className="uz-panel-header">
              <span className="uz-panel-title">
                <Activity size={13} /> L / R Channel Meters
              </span>
              {controls || (
                <span className="mono" style={{ fontSize: 11, color: "var(--text-secondary)" }}>
                  L {visualizer.peakDbfs[0] > -90 ? visualizer.peakDbfs[0].toFixed(1) : "−∞"} · R{" "}
                  {visualizer.peakDbfs[1] > -90 ? visualizer.peakDbfs[1].toFixed(1) : "−∞"} dBFS
                </span>
              )}
            </div>
            <VisualizerCanvas
              snapshot={visualizer}
              config={{
                ...preferences.visualizer,
                colorScheme: preferences.meterStyle,
              }}
              modeOverride="classic-vu"
              height={138}
              compact
            />
          </section>
        );

      case "live-spectrum":
        return (
          <section key={w.id} className={`uz-panel ${spanClass}`}>
            <div className="uz-panel-header">
              <span className="uz-panel-title">
                <Activity size={13} /> {dashMeterView === "pro-spectrum" ? "Real-Time Frequency Spectrum" : "Analog Studio VU Meter"}
              </span>
              {controls || (
                <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                  <span className="uz-badge">{meterSource.toUpperCase()}</span>
                  <div className="uz-seg" role="group" aria-label="Dashboard VU or Spectrum switch">
                    <button
                      type="button"
                      className={dashMeterView === "pro-spectrum" ? "active" : ""}
                      onClick={() => setDashMeterView("pro-spectrum")}
                    >
                      Spectrum
                    </button>
                    <button
                      type="button"
                      className={dashMeterView === "classic-vu" ? "active" : ""}
                      onClick={() => setDashMeterView("classic-vu")}
                    >
                      VU
                    </button>
                  </div>
                  <button type="button" className="uz-btn sm" onClick={() => setNav("visualizers")}>
                    14 Modes
                  </button>
                </div>
              )}
            </div>
            <VisualizerCanvas
              snapshot={visualizer}
              config={{
                ...preferences.visualizer,
                colorScheme: preferences.meterStyle,
              }}
              modeOverride={dashMeterView}
              height={138}
              compact
            />
          </section>
        );

      case "headroom-clip":
        return (
          <section key={w.id} className={`uz-panel ${spanClass}`}>
            <div className="uz-panel-header">
              <span className="uz-panel-title">Headroom, Clipping &amp; Format</span>
              {controls || (
                <span
                  className={`uz-badge ${
                    visualizer.clippedSamples > 0 || (hr?.predictedOverDb ?? 0) > 0.1
                      ? "danger"
                      : "safe"
                  }`}
                >
                  {visualizer.clippedSamples > 0
                    ? `${visualizer.clippedSamples} CLIPS`
                    : (hr?.predictedOverDb ?? 0) > 0.1
                      ? `OVER +${hr?.predictedOverDb.toFixed(1)} dB`
                      : "CLEAN HEADROOM"}
                </span>
              )}
            </div>
            <div className="uz-grid-2" style={{ gap: 8 }}>
              <div className="uz-well">
                <div style={{ fontSize: 10, color: "var(--text-muted)" }}>SAMPLE RATE / DEPTH</div>
                <div className="mono" style={{ fontSize: 14, fontWeight: 700, marginTop: 2 }}>
                  {((activeOutput?.supportedSampleRates[0] || visualizer.sampleRateHz || 48000) / 1000).toFixed(1)} kHz /{" "}
                  {activeOutput?.supportedBitDepths[0] || 32}-bit
                </div>
              </div>
              <div className="uz-well">
                <div style={{ fontSize: 10, color: "var(--text-muted)" }}>APPLIED HEADROOM</div>
                <div className="mono" style={{ fontSize: 14, fontWeight: 700, marginTop: 2 }}>
                  −{(hr?.appliedHeadroomDb ?? 0).toFixed(1)} dB
                </div>
              </div>
              <div className="uz-well">
                <div style={{ fontSize: 10, color: "var(--text-muted)" }}>EFFECTIVE PREAMP</div>
                <div className="mono" style={{ fontSize: 14, fontWeight: 700, marginTop: 2 }}>
                  {(hr?.effectivePreampDb ?? 0) >= 0 ? "+" : ""}
                  {(hr?.effectivePreampDb ?? 0).toFixed(1)} dB
                </div>
              </div>
              <div className="uz-well">
                <div style={{ fontSize: 10, color: "var(--text-muted)" }}>COMP / LIMITER GR</div>
                <div className="mono" style={{ fontSize: 14, fontWeight: 700, marginTop: 2 }}>
                  {chainTelemetry.compressorGrDb.toFixed(1)} / {chainTelemetry.limiterGrDb.toFixed(1)} dB
                </div>
              </div>
            </div>
          </section>
        );

      case "now-playing":
        return (
          <section key={w.id} className={`uz-panel ${spanClass}`}>
            <div className="uz-panel-header">
              <span className="uz-panel-title">Audio Source &amp; Sessions</span>
              {controls || (
                <button className="uz-btn sm" onClick={() => setNav("mixer")}>
                  Mixer ({sessions.length})
                </button>
              )}
            </div>
            <div className="uz-well" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontWeight: 700, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {mediaInfo.title || "No active Windows media track"}
                </div>
                <div style={{ fontSize: 11.5, color: "var(--text-secondary)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {mediaInfo.artist
                    ? `${mediaInfo.artist}${mediaInfo.sourceApp ? ` · ${mediaInfo.sourceApp}` : ""}`
                    : mediaInfo.sourceApp || "Play audio in Chrome, Spotify, YouTube Music, or Games"}
                </div>
              </div>
              <div style={{ display: "flex", gap: 4 }}>
                <button
                  type="button"
                  className="uz-btn sm"
                  disabled={!isDesktop}
                  aria-label="Previous track"
                  onClick={() => void bridge.sendMediaCommand("previous")}
                >
                  <SkipBack size={13} />
                </button>
                <button
                  type="button"
                  className="uz-btn sm primary"
                  aria-label="Play or pause"
                  onClick={() =>
                    isDesktop
                      ? void bridge.sendMediaCommand("play_pause")
                      : void toggleLocalPlayPause()
                  }
                >
                  {mediaInfo.playing ? <Pause size={13} /> : <Play size={13} />}
                </button>
                <button
                  type="button"
                  className="uz-btn sm"
                  disabled={!isDesktop}
                  aria-label="Next track"
                  onClick={() => void bridge.sendMediaCommand("next")}
                >
                  <SkipForward size={13} />
                </button>
              </div>
            </div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 5 }}>
              {sessions.slice(0, 4).map((s) => (
                <span key={s.sessionId} className={`uz-badge ${s.state === "active" ? "safe" : ""}`}>
                  {s.appName} {Math.round(s.volumeScalar * 100)}%
                </span>
              ))}
              {!sessions.length && <span style={{ fontSize: 11, color: "var(--text-muted)" }}>No active audio sessions reported.</span>}
            </div>
          </section>
        );

      case "system-perf":
        return (
          <section key={w.id} className={`uz-panel ${spanClass}`}>
            <div className="uz-panel-header">
              <span className="uz-panel-title">
                <Cpu size={13} /> Input, Latency &amp; Resources
              </span>
              {controls}
            </div>
            <div className="uz-well" style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <Mic size={14} color="var(--text-secondary)" />
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 10, color: "var(--text-muted)" }}>DEFAULT INPUT DEVICE</div>
                <div style={{ fontSize: 12, fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {activeInput?.name || "No input device detected"}
                </div>
              </div>
            </div>
            <div className="uz-grid-3" style={{ gap: 8 }}>
              <div className="uz-well">
                <div style={{ fontSize: 10, color: "var(--text-muted)" }}>DSP LATENCY</div>
                <div className="mono" style={{ fontSize: 13, fontWeight: 700 }}>
                  {audioStatus?.running
                    ? `${audioStatus.estimatedLatencyMs.toFixed(1)} ms`
                    : `${((chainTelemetry.latencyFrames / Math.max(8000, activeSampleRateHz)) * 1000).toFixed(1)} ms`}
                </div>
              </div>
              <div className="uz-well">
                <div style={{ fontSize: 10, color: "var(--text-muted)" }}>APP CPU</div>
                <div className="mono" style={{ fontSize: 13, fontWeight: 700 }}>
                  {resources.cpuPercent.toFixed(1)}%
                </div>
              </div>
              <div className="uz-well">
                <div style={{ fontSize: 10, color: "var(--text-muted)" }}>APP RAM</div>
                <div className="mono" style={{ fontSize: 13, fontWeight: 700 }}>
                  {resources.memoryMb.toFixed(0)} MB
                </div>
              </div>
            </div>
          </section>
        );

      default:
        return null;
    }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "var(--gap)" }}>
      {/* Dashboard Layout Header Bar */}
      <div className="uz-panel" style={{ padding: "10px 14px", flexDirection: "row", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <LayoutGrid size={16} color="var(--accent-bright)" />
          <div>
            <div style={{ fontWeight: 700, fontSize: 14 }}>Control Room Dashboard</div>
            <div style={{ fontSize: 11, color: "var(--text-muted)" }}>
              Modular hardware telemetry · Reorder, resize, hide widgets, and save layouts
            </div>
          </div>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <select
            className="uz-select"
            aria-label="Saved dashboard layouts"
            value={preferences.activeDashboardLayoutId}
            onChange={(e) => {
              const id = e.target.value;
              updatePreferences({ activeDashboardLayoutId: id });
              if (id === "default") {
                updateWidgets(DEFAULT_DASHBOARD_WIDGETS);
              } else {
                const found = dashboardLayouts.find((l) => l.id === id);
                if (found) updateWidgets(found.widgetsJson);
              }
            }}
          >
            <option value="default">Layout: Studio Default</option>
            {dashboardLayouts.map((l) => (
              <option key={l.id} value={l.id}>
                Layout: {l.name}
              </option>
            ))}
          </select>
          <button
            className={`uz-btn ${customizeOpen ? "active" : ""}`}
            onClick={() => setCustomizeOpen((v) => !v)}
          >
            <LayoutGrid size={13} /> {customizeOpen ? "Done Customizing" : "Customize Layout"}
          </button>
        </div>
      </div>

      {/* Layout Customizer Drawer */}
      {customizeOpen && (
        <div className="uz-panel" style={{ gap: 10 }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              {widgets.map((w) => (
                <button
                  key={w.id}
                  className={`uz-btn sm ${w.visible ? "active" : ""}`}
                  onClick={() => toggleVisible(w.id)}
                >
                  {w.visible ? <Eye size={12} /> : <EyeOff size={12} />} {w.title}
                </button>
              ))}
            </div>
            <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
              <input
                className="uz-input"
                placeholder="New layout name..."
                value={newLayoutName}
                onChange={(e) => setNewLayoutName(e.target.value)}
              />
              <button className="uz-btn primary" onClick={() => void handleSaveLayout()}>
                <Save size={13} /> Save Layout
              </button>
              {preferences.activeDashboardLayoutId !== "default" && (
                <button
                  className="uz-btn danger"
                  onClick={() => {
                    void deleteDashboardLayout(preferences.activeDashboardLayoutId);
                    updatePreferences({
                      activeDashboardLayoutId: "default",
                      dashboardWidgets: DEFAULT_DASHBOARD_WIDGETS,
                    });
                  }}
                >
                  <Trash2 size={13} />
                </button>
              )}
              <button
                className="uz-btn"
                onClick={() => updateWidgets(DEFAULT_DASHBOARD_WIDGETS)}
              >
                Reset Default
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modular Widget Grid */}
      <div className="uz-grid-3">
        {widgets.map((w, idx) => (w.visible ? renderWidget(w, idx) : null))}
      </div>
    </div>
  );
};
