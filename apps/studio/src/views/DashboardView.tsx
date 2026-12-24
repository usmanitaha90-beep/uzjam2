import React, { useState } from "react";
import {
  Activity,
  ArrowDown,
  ArrowRight,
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
import { ParametricGraph } from "../components/ParametricGraph";
import { RadialGauge } from "../components/RadialGauge";
import { RotaryKnob } from "../components/RotaryKnob";
import { VisualizerCanvas } from "../components/VisualizerCanvas";
import { useUzjam } from "../state/useUzjamStore";
import { DEFAULT_DASHBOARD_WIDGETS, type DashboardWidgetConfig } from "../types/uzjam";

export const DashboardView: React.FC = () => {
  const {
    isDesktop,
    profile,
    updateProfile,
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
    localLibrary,
    browserPlayback,
    resources,
    visualizer,
    chainTelemetry,
    meterSource,
    activeSampleRateHz,
    toggleLocalPlayPause,
    selectPreset,
    toggleDspBypass,
    abSlot,
    switchAbSlot,
    auditionFilterId,
    setAuditionFilterId,
    setNav,
    notify,
  } = useUzjam();

  const [customizeOpen, setCustomizeOpen] = useState(false);
  const [newLayoutName, setNewLayoutName] = useState("");
  const [heroView, setHeroView] = useState<"eq-curve" | "pro-spectrum" | "classic-vu">("eq-curve");
  const [selectedHeroFilterId, setSelectedHeroFilterId] = useState<string | null>(
    profile.filters[0]?.id ?? null,
  );

  // Automatically migrate legacy 8-card default layout to the crisp 2-row Command Cockpit
  // while leaving any user-customized saved layout 100% untouched.
  const storedWidgets = preferences.dashboardWidgets;
  const isLegacyDefault =
    preferences.activeDashboardLayoutId === "default" &&
    storedWidgets?.length === 8 &&
    storedWidgets[0]?.id === "master-output" &&
    storedWidgets.every((w) => w.visible);
  const widgets =
    storedWidgets?.length && !isLegacyDefault ? storedWidgets : DEFAULT_DASHBOARD_WIDGETS;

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
    notify(`Saved cockpit layout "${name}"`, "safe");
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

  const activeLocalTrack = browserPlayback.currentTrackId
    ? localLibrary.find((t) => t.id === browserPlayback.currentTrackId) || null
    : null;

  const activeDspModules = [
    profile.dsp.chain.graphicEq.enabled ? "Tone/GEQ" : null,
    profile.filters.some((f) => f.enabled)
      ? `PEQ (${profile.filters.filter((f) => f.enabled).length})`
      : null,
    profile.dsp.chain.bassEnhancer.enabled ? "Bass+" : null,
    profile.dsp.chain.crossfeed.enabled ? "Crossfeed" : null,
    profile.dsp.chain.stereoWidth.enabled ? "Width" : null,
    profile.dsp.chain.loudnessCompensation.enabled ? "Loudness" : null,
    profile.dsp.chain.compressor.enabled ? "Comp" : null,
    profile.dsp.chain.convolution.enabled ? "FIR" : null,
    profile.dsp.chain.channelRouting.enabled ? "Routing" : null,
    profile.dsp.limiterEnabled ? "4× FIR Lim" : null,
  ].filter(Boolean) as string[];

  const truePeakDb =
    visualizer.truePeakDbfs && visualizer.truePeakDbfs.length >= 2
      ? Math.max(visualizer.truePeakDbfs[0], visualizer.truePeakDbfs[1])
      : Math.max(visualizer.peakDbfs[0], visualizer.peakDbfs[1]);

  const lufsVal = visualizer.lufsMomentary;
  const lufsFrac = lufsVal > -69 ? Math.max(0.06, Math.min(1, (lufsVal + 42) / 42)) : 0.04;
  const peakFrac = truePeakDb > -85 ? Math.max(0.06, Math.min(1, (truePeakDb + 36) / 36)) : 0.04;
  const peakColor =
    truePeakDb > -0.8 ? "var(--danger)" : truePeakDb > -4 ? "var(--warn)" : "var(--safe)";
  const volPct = Math.round(masterVolume.volumeScalar * 100);

  const latencyMs = audioStatus?.running
    ? audioStatus.estimatedLatencyMs
    : (chainTelemetry.latencyFrames / Math.max(8000, activeSampleRateHz)) * 1000;

  const renderWidget = (w: DashboardWidgetConfig, idx: number) => {
    // Map widget spans cleanly onto our symmetrical 12-column Command Cockpit grid
    const colClass =
      w.id === "live-spectrum" && w.span === 2
        ? "uz-col-7"
        : w.id === "channel-meters" && w.span === 1
          ? "uz-col-5"
          : w.span === 3
            ? "uz-col-12"
            : w.span === 2
              ? "uz-col-8"
              : "uz-col-4";

    const controls = customizeOpen ? (
      <div style={{ display: "flex", gap: 4 }}>
        <button type="button" className="uz-btn sm" title="Move earlier" onClick={() => moveWidget(idx, -1)}>
          <ArrowUp size={12} />
        </button>
        <button type="button" className="uz-btn sm" title="Move later" onClick={() => moveWidget(idx, 1)}>
          <ArrowDown size={12} />
        </button>
        <button type="button" className="uz-btn sm" title="Resize width (1x/2x/3x)" onClick={() => cycleSpan(w.id)}>
          <Maximize2 size={12} /> {w.span}x
        </button>
        <button type="button" className="uz-btn sm" title="Hide tile" onClick={() => toggleVisible(w.id)}>
          <EyeOff size={12} />
        </button>
      </div>
    ) : null;

    switch (w.id) {
      /* ======================================================================
         HERO TILE 1: LIVE MASTERING EQ & FFT SPECTRUM GLASS
         ====================================================================== */
      case "live-spectrum":
        return (
          <section key={w.id} className={`uz-panel ${colClass}`} style={{ justifyContent: "space-between" }}>
            <div className="uz-panel-header" style={{ flexWrap: "wrap" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <span className="uz-panel-title" style={{ color: "var(--accent-bright)" }}>
                  <Sliders size={13} />
                  {heroView === "eq-curve"
                    ? `Live Mastering EQ · ${profile.name}`
                    : heroView === "pro-spectrum"
                      ? "Real-Time Frequency Spectrum"
                      : "Analog Studio VU Meter"}
                </span>
                <span className="uz-badge">{meterSource.toUpperCase()}</span>
              </div>
              {controls || (
                <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                  <div className="uz-seg" role="group" aria-label="Cockpit hero view mode">
                    <button
                      type="button"
                      className={heroView === "eq-curve" ? "active" : ""}
                      onClick={() => setHeroView("eq-curve")}
                    >
                      EQ Curve
                    </button>
                    <button
                      type="button"
                      className={heroView === "pro-spectrum" ? "active" : ""}
                      onClick={() => setHeroView("pro-spectrum")}
                    >
                      Spectrum
                    </button>
                    <button
                      type="button"
                      className={heroView === "classic-vu" ? "active" : ""}
                      onClick={() => setHeroView("classic-vu")}
                    >
                      VU
                    </button>
                  </div>
                  <button
                    type="button"
                    className="uz-btn sm primary"
                    onClick={() => setNav("equalizer")}
                  >
                    Open EQ <ArrowRight size={12} />
                  </button>
                </div>
              )}
            </div>

            {heroView === "eq-curve" ? (
              <div className="uz-glass-frame">
                <div className="uz-glass-hud mono">
                  <span style={{ color: "#ffd07a", fontWeight: 700 }}>
                    ● {activeHp ? `${activeHp.brand} ${activeHp.model}` : "Reference Monitor"} ·{" "}
                    {profile.dsp.enabled ? "64-BIT DSP ACTIVE" : "BYPASSED"}
                  </span>
                  <span style={{ color: "#9ee5be" }}>
                    HEADROOM −{(hr?.appliedHeadroomDb ?? 0).toFixed(1)} dB ·{" "}
                    {profile.dsp.clippingPolicy.toUpperCase()}
                  </span>
                </div>
                <ParametricGraph
                  filters={profile.filters}
                  selectedFilterId={selectedHeroFilterId}
                  auditionFilterId={auditionFilterId}
                  analysis={analysis}
                  visualizer={visualizer}
                  stockFrCurve={activeHp?.measurement?.points ?? null}
                  stockFrLabel={activeHp?.measurement ? `${activeHp.brand} ${activeHp.model}` : null}
                  targetCurve={null}
                  showSpectrum={true}
                  showStockFr={true}
                  showTarget={false}
                  showPredicted={false}
                  showIndividual={true}
                  channelView="stereo"
                  gainRangeDb={18}
                  freqZoom={[20, 20000]}
                  smoothing="none"
                  graphColor={preferences.graphColor || undefined}
                  height={208}
                  onSelectFilter={setSelectedHeroFilterId}
                  onUpdateFilter={(id, patch, commit) =>
                    updateProfile((p) => {
                      const f = p.filters.find((item) => item.id === id);
                      if (f) Object.assign(f, patch);
                      return p;
                    }, commit)
                  }
                  onAddFilterAt={(freqHz, gainDb, kind = "peak") =>
                    updateProfile((p) => {
                      const id = `f-${Date.now().toString(36)}`;
                      p.filters.push({
                        id,
                        enabled: true,
                        kind,
                        frequencyHz: Math.round(freqHz * 10) / 10,
                        gainDb: Math.round(gainDb * 10) / 10,
                        q: 1.41,
                        channel: "stereo",
                      });
                      setSelectedHeroFilterId(id);
                      return p;
                    }, true)
                  }
                  onDeleteFilter={(id) =>
                    updateProfile((p) => {
                      p.filters = p.filters.filter((f) => f.id !== id);
                      return p;
                    }, true)
                  }
                  onToggleAudition={(id) => setAuditionFilterId(auditionFilterId === id ? null : id)}
                  onResetZoom={() => {}}
                />
              </div>
            ) : (
              <div className="uz-glass-frame" style={{ padding: 6 }}>
                <VisualizerCanvas
                  snapshot={visualizer}
                  config={{
                    ...preferences.visualizer,
                    colorScheme: preferences.meterStyle || "amber-warm",
                  }}
                  modeOverride={heroView}
                  height={228}
                  compact
                />
              </div>
            )}

            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 6 }}>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 5 }}>
                {activeDspModules.length > 0 ? (
                  activeDspModules.map((m) => (
                    <span key={m} className="uz-badge accent">
                      {m}
                    </span>
                  ))
                ) : (
                  <span className="uz-badge">Flat Reference · Unity Gain</span>
                )}
              </div>
              <span className="mono" style={{ fontSize: 11, color: "var(--text-muted)" }}>
                Drag curve nodes directly · Double-click to add band
              </span>
            </div>
          </section>
        );

      /* ======================================================================
         HERO TILE 2: DUAL WARM BACKLIT ANALOG VU METERS
         ====================================================================== */
      case "channel-meters":
        return (
          <section key={w.id} className={`uz-panel ${colClass}`} style={{ justifyContent: "space-between" }}>
            <div className="uz-panel-header">
              <span className="uz-panel-title">
                <Activity size={13} /> Analog VU · IEC 300 ms
              </span>
              {controls || (
                <button type="button" className="uz-btn sm" onClick={() => setNav("visualizers")}>
                  14 Modes
                </button>
              )}
            </div>

            <div className="uz-glass-frame" style={{ padding: 6 }}>
              <VisualizerCanvas
                snapshot={visualizer}
                config={{
                  ...preferences.visualizer,
                  colorScheme: preferences.meterStyle || "amber-warm",
                }}
                modeOverride="classic-vu"
                height={208}
                compact
              />
            </div>

            <div
              className="mono"
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 8,
                fontSize: 11.5,
                color: "var(--text-secondary)",
              }}
            >
              <span>
                L {visualizer.peakDbfs[0] > -90 ? `${visualizer.peakDbfs[0].toFixed(1)}` : "−∞"} dBFS
              </span>
              <span style={{ color: peakColor, fontWeight: 700 }}>
                TP {truePeakDb > -90 ? `${truePeakDb.toFixed(1)} dBTP` : "−∞"}
              </span>
              <span>
                R {visualizer.peakDbfs[1] > -90 ? `${visualizer.peakDbfs[1].toFixed(1)}` : "−∞"} dBFS
              </span>
            </div>
          </section>
        );

      /* ======================================================================
         ROW 2 LEFT: ALBUM-ART NOW PLAYING, OUTPUT & SESSIONS TILE
         ====================================================================== */
      case "now-playing":
        return (
          <section key={w.id} className={`uz-panel ${colClass}`} style={{ justifyContent: "space-between" }}>
            <div className="uz-panel-header">
              <span className="uz-panel-title">Now Playing &amp; Output</span>
              {controls || (
                <button type="button" className="uz-btn sm" onClick={() => setNav("mixer")}>
                  Mixer ({sessions.length})
                </button>
              )}
            </div>

            <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
              {activeLocalTrack?.artworkDataUrl ? (
                <img
                  src={activeLocalTrack.artworkDataUrl}
                  alt="Track artwork"
                  style={{ width: 68, height: 68, borderRadius: 11, objectFit: "cover", flexShrink: 0 }}
                />
              ) : (
                <div className="uz-album-cover mono">
                  {isDesktop
                    ? `${Math.round((activeOutput?.supportedSampleRates[0] || activeSampleRateHz) / 1000)}k`
                    : "WEB"}
                </div>
              )}

              <div style={{ minWidth: 0, flex: 1 }}>
                <div
                  className="mono"
                  style={{
                    fontSize: 10,
                    fontWeight: 800,
                    color: "var(--accent-bright)",
                    textTransform: "uppercase",
                    letterSpacing: "0.08em",
                  }}
                >
                  {mediaInfo.sourceApp || (isDesktop ? "Windows Media" : "Browser Audio")}
                </div>
                <div
                  style={{
                    fontWeight: 800,
                    fontSize: 14,
                    marginTop: 2,
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                  }}
                >
                  {mediaInfo.title || "Ready for Audio Playback"}
                </div>
                <div
                  style={{
                    fontSize: 11.5,
                    color: "var(--text-secondary)",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                  }}
                >
                  {mediaInfo.artist || "Spotify · YouTube Music · Chrome · Local Files"}
                </div>
                <div style={{ display: "flex", gap: 5, marginTop: 7 }}>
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
            </div>

            {/* Integrated Output Switcher + Quick Mute */}
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <select
                className="uz-select"
                style={{ flex: 1, minWidth: 0 }}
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
                  <option value="">
                    {isDesktop ? "Windows Default Audio" : "Browser Web Audio Output"}
                  </option>
                )}
              </select>
              <button
                type="button"
                className={`uz-btn sm ${masterVolume.muted ? "danger" : ""}`}
                aria-label={masterVolume.muted ? "Unmute output" : "Mute output"}
                onClick={() => void setMasterVolume(undefined, !masterVolume.muted)}
              >
                {masterVolume.muted ? <VolumeX size={14} /> : <Volume2 size={14} />}
              </button>
            </div>
          </section>
        );

      /* ======================================================================
         ROW 2 CENTER: XENEON RADIAL ARC TELEMETRY RINGS + HEADROOM
         ====================================================================== */
      case "headroom-clip":
        return (
          <section key={w.id} className={`uz-panel ${colClass}`} style={{ justifyContent: "space-between" }}>
            <div className="uz-panel-header">
              <span className="uz-panel-title">Audio Telemetry Rings</span>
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

            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-around", gap: 6, padding: "4px 0" }}>
              <RadialGauge
                label="LUFS"
                valueText={lufsVal > -69 ? lufsVal.toFixed(1) : "−∞"}
                sublabel="Momentary"
                fraction={lufsFrac}
                color="var(--accent-cyan)"
                size={90}
                title="ITU-R BS.1770 K-weighted Momentary Loudness"
              />
              <RadialGauge
                label="dBTP"
                valueText={truePeakDb > -85 ? truePeakDb.toFixed(1) : "−∞"}
                sublabel={profile.dsp.limiterEnabled ? "4× FIR Lim" : "No Limiter"}
                fraction={peakFrac}
                color={peakColor}
                size={90}
                title="4× Oversampled 48-Tap FIR True Peak"
              />
              <RadialGauge
                label="VOL"
                valueText={masterVolume.muted ? "MUTE" : `${volPct}%`}
                sublabel="Scroll to trim"
                fraction={masterVolume.muted ? 0 : masterVolume.volumeScalar}
                color={masterVolume.muted ? "var(--danger)" : "var(--accent)"}
                size={90}
                title="Master Output Volume (scroll wheel here to adjust)"
                onWheel={(e) => {
                  e.preventDefault();
                  const step = e.deltaY < 0 ? 0.04 : -0.04;
                  const next = Math.max(0, Math.min(1, masterVolume.volumeScalar + step));
                  void setMasterVolume(next, false);
                }}
              />
            </div>

            <div
              className="uz-well mono"
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 6,
                fontSize: 10.5,
                flexWrap: "wrap",
              }}
            >
              <span>HR −{(hr?.appliedHeadroomDb ?? 0).toFixed(1)} dB</span>
              <span>EFF {(hr?.effectivePreampDb ?? 0) >= 0 ? "+" : ""}{(hr?.effectivePreampDb ?? 0).toFixed(1)} dB</span>
              <span>LAT {latencyMs.toFixed(1)} ms</span>
              <span>GR {chainTelemetry.limiterGrDb.toFixed(1)} dB</span>
            </div>
          </section>
        );

      /* ======================================================================
         ROW 2 RIGHT: XENEON TACTILE 2×3 PRESET & DSP MACRO TOUCH PADS
         ====================================================================== */
      case "headphone-preset":
        return (
          <section key={w.id} className={`uz-panel ${colClass}`} style={{ justifyContent: "space-between" }}>
            <div className="uz-panel-header">
              <span className="uz-panel-title">
                <Headphones size={13} /> Preset &amp; DSP Touch Pads
              </span>
              {controls || (
                <button type="button" className="uz-btn sm" onClick={() => setNav("headphones")}>
                  Collection
                </button>
              )}
            </div>

            <select
              className="uz-select"
              style={{ width: "100%" }}
              aria-label="Active headphone profile"
              value={preferences.activeHeadphoneId || ""}
              onChange={(e) => updatePreferences({ activeHeadphoneId: e.target.value || null })}
            >
              <option value="">No headphone selected</option>
              {headphones.map((h) => (
                <option key={h.id} value={h.id}>
                  {h.brand} {h.model} ({h.driverType})
                </option>
              ))}
            </select>

            <div className="uz-macro-grid">
              {presets.slice(0, 4).map((p) => {
                const isSelected = preferences.activePresetId === p.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    className={`uz-macro-pad ${isSelected ? "active" : ""}`}
                    onClick={() => selectPreset(p.id)}
                    title={p.description}
                  >
                    <span className={`uz-led ${isSelected ? "on" : "accent"}`} />
                    <div style={{ width: "100%", overflow: "hidden" }}>
                      <div style={{ fontSize: 11.5, fontWeight: 700, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                        {p.name}
                      </div>
                      <div className="mono" style={{ fontSize: 10, opacity: 0.72 }}>
                        {p.category}
                      </div>
                    </div>
                  </button>
                );
              })}

              <button
                type="button"
                className={`uz-macro-pad ${profile.dsp.enabled ? "safe-on" : ""}`}
                onClick={toggleDspBypass}
                title="Toggle DSP Engine Bypass (B)"
              >
                <span className={`uz-led ${profile.dsp.enabled ? "on" : "warn"}`} />
                <div>
                  <div style={{ fontSize: 11.5, fontWeight: 800 }}>
                    {profile.dsp.enabled ? "DSP ON" : "BYPASS"}
                  </div>
                  <div className="mono" style={{ fontSize: 10, opacity: 0.72 }}>
                    Engine
                  </div>
                </div>
              </button>

              <button
                type="button"
                className={`uz-macro-pad ${abSlot === "B" ? "active" : ""}`}
                onClick={() => switchAbSlot(abSlot === "A" ? "B" : "A")}
                title="Instant A/B profile comparison"
              >
                <span className="uz-led accent" />
                <div>
                  <div style={{ fontSize: 11.5, fontWeight: 800 }}>Slot {abSlot}</div>
                  <div className="mono" style={{ fontSize: 10, opacity: 0.72 }}>
                    A/B Flip
                  </div>
                </div>
              </button>
            </div>
          </section>
        );

      /* ======================================================================
         OPTIONAL STANDALONE CUSTOMIZABLE TILES (Available in Customize Drawer)
         ====================================================================== */
      case "master-output":
        return (
          <section key={w.id} className={`uz-panel ${colClass}`}>
            <div className="uz-panel-header">
              <span className="uz-panel-title">
                <Volume2 size={13} /> Standalone Master Dial
              </span>
              {controls || (
                <span className="uz-badge accent">{activeOutput?.transport?.toUpperCase() || "AUDIO"}</span>
              )}
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
              <RotaryKnob
                label="MASTER"
                value={volPct}
                min={0}
                max={100}
                step={1}
                defaultValue={75}
                unit="%"
                precision={0}
                size={68}
                onChange={(pct) => void setMasterVolume(pct / 100, undefined)}
              />
              <div style={{ flex: 1, fontSize: 12, color: "var(--text-secondary)" }}>
                <div style={{ fontWeight: 700, color: "var(--text-primary)" }}>
                  {isDesktop ? activeOutput?.name || "Windows Default Audio" : "Browser Web Audio Output"}
                </div>
                <div className="mono" style={{ fontSize: 11, marginTop: 4 }}>
                  {((activeOutput?.supportedSampleRates[0] || activeSampleRateHz) / 1000).toFixed(1)} kHz ·{" "}
                  {isDesktop ? `${activeOutput?.supportedBitDepths[0] || 32}-bit` : "32-bit float"}
                </div>
              </div>
            </div>
          </section>
        );

      case "eq-status":
        return (
          <section key={w.id} className={`uz-panel ${colClass}`}>
            <div className="uz-panel-header">
              <span className="uz-panel-title">
                <Sliders size={13} /> Equalizer &amp; DSP Engine
              </span>
              {controls || (
                <span className={`uz-badge ${profile.dsp.enabled ? "safe" : "warn"}`}>
                  {profile.dsp.enabled ? "ACTIVE" : "BYPASSED"}
                </span>
              )}
            </div>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 14, fontWeight: 700 }}>{activePreset?.name || profile.name}</div>
                <div style={{ fontSize: 11.5, color: "var(--text-secondary)", marginTop: 2 }}>
                  {eqApoStatus?.linked
                    ? "System-Wide: Equalizer APO Bridge (Unverified)"
                    : audioStatus?.running
                      ? "Active: WASAPI Rust DSP Route"
                      : isDesktop
                        ? "Standby: Loopback Monitor"
                        : "Active: Browser Web Audio Engine"}
                </div>
              </div>
              <button
                type="button"
                className={`uz-btn sm ${profile.dsp.enabled ? "primary" : ""}`}
                onClick={toggleDspBypass}
              >
                <Power size={13} /> {profile.dsp.enabled ? "DSP ON" : "BYPASS"}
              </button>
            </div>
          </section>
        );

      case "system-perf":
        return (
          <section key={w.id} className={`uz-panel ${colClass}`}>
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
                <div style={{ fontSize: 10, color: "var(--text-muted)" }}>LATENCY</div>
                <div className="mono" style={{ fontSize: 13, fontWeight: 700 }}>{latencyMs.toFixed(1)} ms</div>
              </div>
              <div className="uz-well">
                <div style={{ fontSize: 10, color: "var(--text-muted)" }}>CPU</div>
                <div className="mono" style={{ fontSize: 13, fontWeight: 700 }}>{resources.cpuPercent.toFixed(1)}%</div>
              </div>
              <div className="uz-well">
                <div style={{ fontSize: 10, color: "var(--text-muted)" }}>RAM</div>
                <div className="mono" style={{ fontSize: 13, fontWeight: 700 }}>{resources.memoryMb.toFixed(0)} MB</div>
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
      {/* Slim Cockpit Header Strip (zero oversized banner card!) */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          flexWrap: "wrap",
          gap: 10,
          padding: "2px 2px",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <LayoutGrid size={16} color="var(--accent)" />
          <div>
            <div style={{ fontWeight: 800, fontSize: 14, letterSpacing: "0.02em" }}>
              Command Cockpit
            </div>
            <div style={{ fontSize: 11.5, color: "var(--text-muted)" }}>
              {activeHp ? `${activeHp.brand} ${activeHp.model}` : "Studio Reference"} ·{" "}
              {activePreset?.name || profile.name} ·{" "}
              {((activeOutput?.supportedSampleRates[0] || activeSampleRateHz) / 1000).toFixed(1)} kHz
            </div>
          </div>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 7, flexWrap: "wrap" }}>
          <select
            className="uz-select"
            style={{ height: 30 }}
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
            <option value="default">Layout: Cockpit Default</option>
            {dashboardLayouts.map((l) => (
              <option key={l.id} value={l.id}>
                Layout: {l.name}
              </option>
            ))}
          </select>
          <button
            type="button"
            className={`uz-btn sm ${customizeOpen ? "active" : ""}`}
            onClick={() => setCustomizeOpen((v) => !v)}
          >
            <LayoutGrid size={12} /> {customizeOpen ? "Done" : "Customize Cockpit"}
          </button>
        </div>
      </div>

      {/* Collapsible Cockpit Customizer Drawer */}
      {customizeOpen && (
        <div className="uz-panel" style={{ gap: 10 }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              {widgets.map((w) => (
                <button
                  key={w.id}
                  type="button"
                  className={`uz-btn sm ${w.visible ? "active" : ""}`}
                  onClick={() => toggleVisible(w.id)}
                >
                  {w.visible ? <Eye size={12} /> : <EyeOff size={12} />} {w.title}
                </button>
              ))}
            </div>
            <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
              <input
                className="uz-input"
                style={{ height: 30 }}
                placeholder="New layout name..."
                value={newLayoutName}
                onChange={(e) => setNewLayoutName(e.target.value)}
              />
              <button type="button" className="uz-btn sm primary" onClick={() => void handleSaveLayout()}>
                <Save size={12} /> Save Layout
              </button>
              {preferences.activeDashboardLayoutId !== "default" && (
                <button
                  type="button"
                  className="uz-btn sm danger"
                  aria-label="Delete active layout"
                  onClick={() => {
                    void deleteDashboardLayout(preferences.activeDashboardLayoutId);
                    updatePreferences({
                      activeDashboardLayoutId: "default",
                      dashboardWidgets: DEFAULT_DASHBOARD_WIDGETS,
                    });
                  }}
                >
                  <Trash2 size={12} />
                </button>
              )}
              <button
                type="button"
                className="uz-btn sm"
                onClick={() => updateWidgets(DEFAULT_DASHBOARD_WIDGETS)}
              >
                Reset Default
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Symmetrical 12-Column XENEON Command Cockpit Grid */}
      <div className="uz-grid-12">
        {widgets.map((w, idx) => (w.visible ? renderWidget(w, idx) : null))}
      </div>
    </div>
  );
};
