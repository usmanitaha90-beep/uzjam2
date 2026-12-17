import React, { useEffect, useState } from "react";
import {
  Activity,
  Gauge,
  Headphones,
  LayoutDashboard,
  Pause,
  Play,
  Power,
  SkipBack,
  SkipForward,
  Sun,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { bridge, listenEvent } from "../api/bridge";
import { VisualizerCanvas } from "../components/VisualizerCanvas";
import {
  DEFAULT_PREFERENCES,
  type EdgeLayoutId,
  type EdgePreferences,
  type MasterVolumeState,
  type MediaSessionInfo,
  type VisualizerSnapshot,
} from "../types/uzjam";

interface EdgeSyncPayload {
  profileName: string;
  dspEnabled: boolean;
  activePresetId: string | null;
  presets: { id: string; name: string; category: string }[];
  activeHeadphone: string;
  outputDevices: { id: string; name: string; isDefault: boolean }[];
  activeOutputName: string;
  masterVolume: MasterVolumeState;
  mediaInfo: MediaSessionInfo;
  edgePrefs: EdgePreferences;
  eqApoLinked: boolean;
}

const EMPTY_VIZ: VisualizerSnapshot = {
  available: false,
  sampleRateHz: 48000,
  peakDbfs: [-120, -120],
  rmsDbfs: [-120, -120],
  vuDb: [-40, -40],
  lufsMomentary: -70,
  lufsShortTerm: -70,
  lufsIntegrated: -70,
  phaseCorrelation: 1,
  stereoBalance: 0,
  clippedSamples: 0,
  spectrumDbfs: Array(128).fill(-120),
  waveformLeft: Array(256).fill(0),
  waveformRight: Array(256).fill(0),
};

/**
 * Dedicated Corsair XENEON EDGE Touchscreen Companion (2560 × 720 landscape ultrawide).
 * Runs in an independent detachable Tauri window synchronized in real time with main UZjam.
 */
export const EdgeCompanion: React.FC = () => {
  const [sync, setSync] = useState<EdgeSyncPayload>({
    profileName: "Reference",
    dspEnabled: true,
    activePresetId: "builtin-reference",
    presets: [],
    activeHeadphone: "HIFIMAN Edition XS",
    outputDevices: [],
    activeOutputName: "Windows Default",
    masterVolume: { volumeScalar: 0.75, muted: false, available: true },
    mediaInfo: {
      available: false,
      title: "",
      artist: "",
      album: "",
      sourceApp: "",
      status: "stopped",
      playing: false,
    },
    edgePrefs: DEFAULT_PREFERENCES.edge,
    eqApoLinked: false,
  });
  const [viz, setViz] = useState<VisualizerSnapshot>(EMPTY_VIZ);

  // Apply independent EDGE theme
  useEffect(() => {
    document.documentElement.dataset.theme = sync.edgePrefs.theme || "analog-heritage";
    document.documentElement.dataset.density = "touch";
  }, [sync.edgePrefs.theme]);

  // Initial sync state & live listener from main UZjam window
  useEffect(() => {
    let unlisten: (() => void) | null = null;
    if (bridge.isTauri()) {
      bridge
        .getLatestSyncState()
        .then((payload) => {
          if (payload && typeof payload === "object" && "profileName" in payload) {
            setSync((prev) => ({ ...prev, ...(payload as unknown as EdgeSyncPayload) }));
          }
        })
        .catch(() => {});

      listenEvent<EdgeSyncPayload>("uzjam:state-sync", (payload) => {
        setSync((prev) => ({ ...prev, ...payload }));
      }).then((fn) => {
        unlisten = fn;
      });
    }
    return () => {
      unlisten?.();
    };
  }, []);

  // Live audio telemetry poll (pauses automatically when hidden)
  useEffect(() => {
    if (!bridge.isTauri()) return;
    let active = true;
    let timer = 0;
    const poll = async () => {
      if (!active) return;
      if (!document.hidden && sync.edgePrefs.animationIntensity !== "off") {
        try {
          const snap = await bridge.visualizerSnapshot();
          if (active) setViz(snap.visualizer);
        } catch {
          // ignore
        }
      }
      const interval = sync.edgePrefs.animationIntensity === "low" ? 66 : 33;
      timer = window.setTimeout(poll, interval);
    };
    void poll();
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [sync.edgePrefs.animationIntensity]);

  const sendAction = (type: string, value?: unknown) => {
    if (bridge.isTauri()) {
      void bridge.sendEdgeAction({ type, value });
    }
  };

  const setLayout = (layout: EdgeLayoutId) => {
    setSync((prev) => ({ ...prev, edgePrefs: { ...prev.edgePrefs, layout } }));
    sendAction("setEdgeLayout", layout);
  };

  const cycleBrightness = () => {
    const levels = [100, 75, 50, 30];
    const cur = sync.edgePrefs.brightness;
    const next = levels[(levels.findIndex((x) => x <= cur) + 1) % levels.length];
    setSync((prev) => ({ ...prev, edgePrefs: { ...prev.edgePrefs, brightness: next } }));
    sendAction("setEdgeBrightness", next);
  };

  const animScale =
    sync.edgePrefs.animationIntensity === "off"
      ? 0.05
      : sync.edgePrefs.animationIntensity === "low"
        ? 0.6
        : sync.edgePrefs.animationIntensity === "vivid"
          ? 1.4
          : 1.0;

  const vizConfig = {
    ...DEFAULT_PREFERENCES.visualizer,
    colorScheme:
      sync.edgePrefs.theme === "analog-heritage"
        ? ("amber-warm" as const)
        : sync.edgePrefs.theme === "cyber"
          ? ("cyber-rgb" as const)
          : sync.edgePrefs.theme === "minimal"
            ? ("monochrome" as const)
            : ("studio-blue" as const),
    refreshRate: (sync.edgePrefs.animationIntensity === "low" ? 30 : 60) as 60 | 30 | 15,
  };

  const layout = sync.edgePrefs.layout || "hybrid";
  const volPct = Math.round((sync.masterVolume?.volumeScalar ?? 0.75) * 100);
  const dimmerOpacity = Math.max(0, Math.min(0.8, (100 - (sync.edgePrefs.brightness ?? 100)) / 100));

  return (
    <div className="edge-root">
      {/* Top Touch Utility Bar (optimized for 2560x720) */}
      <header
        style={{
          height: 60,
          padding: "0 20px",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          background: "var(--bg-rail)",
          borderBottom: "1px solid var(--border-subtle)",
          gap: 16,
          flexShrink: 0,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
          <div className="uz-brand">
            <span className="uz-brand-mark" style={{ width: 32, height: 32, fontSize: 13 }}>
              UZ
            </span>
            <div>
              <div style={{ fontSize: 15 }}>UZJAM EDGE</div>
              <div className="uz-brand-sub">2560 × 720 STUDIO CONSOLE</div>
            </div>
          </div>

          <span className="uz-badge accent" style={{ height: 32, fontSize: 12, padding: "0 12px" }}>
            <Headphones size={14} /> {sync.activeHeadphone}
          </span>
          <span className="uz-badge" style={{ height: 32, fontSize: 12, padding: "0 12px" }}>
            {sync.activeOutputName}
          </span>
        </div>

        {/* Layout Switcher + Brightness + Bypass + Close */}
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <div className="uz-seg" style={{ padding: 3 }}>
            <button
              className={layout === "hybrid" ? "active" : ""}
              style={{ height: 36, padding: "0 14px", fontSize: 13 }}
              onClick={() => setLayout("hybrid")}
            >
              <LayoutDashboard size={14} style={{ marginRight: 6, verticalAlign: -2 }} />
              Hybrid
            </button>
            <button
              className={layout === "spectrum" ? "active" : ""}
              style={{ height: 36, padding: "0 14px", fontSize: 13 }}
              onClick={() => setLayout("spectrum")}
            >
              <Activity size={14} style={{ marginRight: 6, verticalAlign: -2 }} />
              Spectrum
            </button>
            <button
              className={layout === "dual-vu" ? "active" : ""}
              style={{ height: 36, padding: "0 14px", fontSize: 13 }}
              onClick={() => setLayout("dual-vu")}
            >
              <Gauge size={14} style={{ marginRight: 6, verticalAlign: -2 }} />
              Dual VU
            </button>
          </div>

          <button className="uz-btn" style={{ height: 42, padding: "0 14px" }} onClick={cycleBrightness}>
            <Sun size={16} /> {sync.edgePrefs.brightness}%
          </button>

          <button
            className={`uz-btn ${sync.dspEnabled ? "primary" : ""}`}
            style={{ height: 42, padding: "0 18px", fontSize: 14 }}
            onClick={() => sendAction("toggleBypass")}
          >
            <Power size={16} /> {sync.dspEnabled ? "DSP ON" : "BYPASS"}
          </button>

          <button
            className="uz-btn"
            style={{ height: 42, width: 42, padding: 0 }}
            aria-label="Close EDGE companion"
            onClick={() => void bridge.closeEdgeWindow()}
          >
            <X size={18} />
          </button>
        </div>
      </header>

      {/* Main 2560 × 720 Workspace Body */}
      <main style={{ flex: 1, padding: 16, display: "flex", flexDirection: "column", gap: 14, minHeight: 0 }}>
        {layout === "hybrid" && (
          <div style={{ display: "grid", gridTemplateColumns: "1.15fr 1.25fr 1fr", gap: 16, flex: 1, minHeight: 0 }}>
            {/* Column 1: Dual Analog VU Meters + Real-Time Levels */}
            <section className="uz-panel" style={{ justifyContent: "space-between" }}>
              <div className="uz-panel-header">
                <span className="uz-panel-title">Analog Studio VU Meters</span>
                <span className="mono" style={{ fontSize: 13, color: "var(--accent-bright)" }}>
                  {viz.lufsMomentary > -69 ? `${viz.lufsMomentary.toFixed(1)} LUFS` : "IDLE"}
                </span>
              </div>
              <div style={{ flex: 1, display: "flex", alignItems: "center" }}>
                <VisualizerCanvas
                  snapshot={viz}
                  config={vizConfig}
                  modeOverride="classic-vu"
                  height={280}
                  animationScale={animScale}
                />
              </div>
              <div className="mono" style={{ display: "flex", justifyContent: "space-between", fontSize: 13, color: "var(--text-secondary)" }}>
                <span>L PEAK {viz.peakDbfs[0] > -90 ? `${viz.peakDbfs[0].toFixed(1)} dB` : "−∞"}</span>
                <span>PHASE {viz.phaseCorrelation >= 0 ? "+" : ""}{viz.phaseCorrelation.toFixed(2)}</span>
                <span>R PEAK {viz.peakDbfs[1] > -90 ? `${viz.peakDbfs[1].toFixed(1)} dB` : "−∞"}</span>
              </div>
            </section>

            {/* Column 2: Real-Time Spectrum + Quick Presets */}
            <section className="uz-panel" style={{ justifyContent: "space-between" }}>
              <div className="uz-panel-header">
                <span className="uz-panel-title">Live Frequency Spectrum · {sync.profileName}</span>
                <span className="uz-badge safe">{sync.eqApoLinked ? "SYSTEM-WIDE" : "LIVE TAP"}</span>
              </div>
              <VisualizerCanvas
                snapshot={viz}
                config={vizConfig}
                modeOverride="led-spectrum"
                height={205}
                animationScale={animScale}
              />
              <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 8 }}>
                {sync.presets.slice(0, 8).map((p) => (
                  <button
                    key={p.id}
                    className={`uz-btn ${sync.activePresetId === p.id ? "primary" : ""}`}
                    style={{ height: 48, fontSize: 13 }}
                    onClick={() => sendAction("selectPreset", p.id)}
                  >
                    {p.name}
                  </button>
                ))}
              </div>
            </section>

            {/* Column 3: Now Playing + Touch Transport + Master Volume + Output Switcher */}
            <section className="uz-panel" style={{ justifyContent: "space-between" }}>
              <div className="uz-panel-header">
                <span className="uz-panel-title">Now Playing &amp; Master Control</span>
                <span className="uz-badge">{sync.mediaInfo.sourceApp || "WINDOWS MEDIA"}</span>
              </div>

              <div className="uz-well" style={{ padding: 14 }}>
                <div style={{ fontSize: 19, fontWeight: 800, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {sync.mediaInfo.title || "Ready for Audio Playback"}
                </div>
                <div style={{ fontSize: 14, color: "var(--text-secondary)", marginTop: 4, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {sync.mediaInfo.artist || "Spotify · YouTube Music · Chrome · Games"}
                </div>
                <div style={{ display: "flex", gap: 12, marginTop: 14 }}>
                  <button className="uz-btn" style={{ flex: 1, height: 54 }} onClick={() => void bridge.sendMediaCommand("previous")}>
                    <SkipBack size={22} />
                  </button>
                  <button className="uz-btn primary" style={{ flex: 1.4, height: 54 }} onClick={() => void bridge.sendMediaCommand("play_pause")}>
                    {sync.mediaInfo.playing ? <Pause size={24} /> : <Play size={24} />}
                  </button>
                  <button className="uz-btn" style={{ flex: 1, height: 54 }} onClick={() => void bridge.sendMediaCommand("next")}>
                    <SkipForward size={22} />
                  </button>
                </div>
              </div>

              {/* Touch Master Volume */}
              <div className="uz-well" style={{ display: "flex", alignItems: "center", gap: 14, padding: "12px 14px" }}>
                <button
                  className={`uz-btn ${sync.masterVolume.muted ? "danger" : ""}`}
                  style={{ height: 48, width: 54, padding: 0 }}
                  onClick={() => void bridge.setMasterVolume(null, null, !sync.masterVolume.muted)}
                >
                  {sync.masterVolume.muted ? <VolumeX size={20} /> : <Volume2 size={20} />}
                </button>
                <input
                  className="uz-range"
                  type="range"
                  min={0}
                  max={100}
                  style={{ flex: 1, height: 30 }}
                  value={volPct}
                  onChange={(e) => void bridge.setMasterVolume(null, Number(e.target.value) / 100, null)}
                />
                <span className="mono" style={{ fontSize: 20, fontWeight: 800, width: 58, textAlign: "right" }}>
                  {volPct}%
                </span>
              </div>

              {/* Touch Output Switcher */}
              <select
                className="uz-select"
                style={{ height: 48, fontSize: 14, width: "100%" }}
                value={sync.outputDevices.find((d) => d.isDefault)?.id || ""}
                onChange={(e) => e.target.value && sendAction("switchOutput", e.target.value)}
              >
                {sync.outputDevices.map((d) => (
                  <option key={d.id} value={d.id}>
                    Output: {d.name}
                  </option>
                ))}
              </select>
            </section>
          </div>
        )}

        {layout === "spectrum" && (
          <div style={{ display: "flex", flexDirection: "column", gap: 12, flex: 1 }}>
            <div className="uz-panel" style={{ flex: 1, padding: 12 }}>
              <VisualizerCanvas
                snapshot={viz}
                config={vizConfig}
                modeOverride="pro-spectrum"
                height={470}
                animationScale={animScale}
              />
            </div>
            <div className="uz-panel" style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", padding: "10px 18px" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
                <button className="uz-btn" style={{ height: 48 }} onClick={() => void bridge.sendMediaCommand("previous")}><SkipBack size={18} /></button>
                <button className="uz-btn primary" style={{ height: 48, padding: "0 20px" }} onClick={() => void bridge.sendMediaCommand("play_pause")}>
                  {sync.mediaInfo.playing ? <Pause size={20} /> : <Play size={20} />}
                </button>
                <button className="uz-btn" style={{ height: 48 }} onClick={() => void bridge.sendMediaCommand("next")}><SkipForward size={18} /></button>
                <strong style={{ fontSize: 15 }}>{sync.mediaInfo.title || sync.profileName}</strong>
              </div>
              <div style={{ display: "flex", gap: 8 }}>
                {sync.presets.slice(0, 6).map((p) => (
                  <button
                    key={p.id}
                    className={`uz-btn ${sync.activePresetId === p.id ? "primary" : ""}`}
                    style={{ height: 46 }}
                    onClick={() => sendAction("selectPreset", p.id)}
                  >
                    {p.name}
                  </button>
                ))}
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 10, width: 260 }}>
                <Volume2 size={18} />
                <input
                  className="uz-range"
                  type="range"
                  min={0}
                  max={100}
                  style={{ flex: 1 }}
                  value={volPct}
                  onChange={(e) => void bridge.setMasterVolume(null, Number(e.target.value) / 100, null)}
                />
                <span className="mono" style={{ fontSize: 16, fontWeight: 700, width: 46 }}>{volPct}%</span>
              </div>
            </div>
          </div>
        )}

        {layout === "dual-vu" && (
          <div style={{ display: "flex", flexDirection: "column", gap: 12, flex: 1 }}>
            <div className="uz-panel" style={{ flex: 1, padding: 12 }}>
              <VisualizerCanvas
                snapshot={viz}
                config={vizConfig}
                modeOverride="vintage-amp"
                height={470}
                animationScale={animScale}
              />
            </div>
            <div className="uz-panel" style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", padding: "10px 18px" }}>
              <span className="mono" style={{ fontSize: 15 }}>
                ACTIVE PROFILE: <strong>{sync.profileName}</strong> · {sync.activeHeadphone}
              </span>
              <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                <button className="uz-btn" style={{ height: 46 }} onClick={() => void bridge.sendMediaCommand("previous")}><SkipBack size={18} /></button>
                <button className="uz-btn primary" style={{ height: 46, padding: "0 20px" }} onClick={() => void bridge.sendMediaCommand("play_pause")}>
                  {sync.mediaInfo.playing ? <Pause size={20} /> : <Play size={20} />}
                </button>
                <button className="uz-btn" style={{ height: 46 }} onClick={() => void bridge.sendMediaCommand("next")}><SkipForward size={18} /></button>
              </div>
              <span className="mono" style={{ fontSize: 15 }}>
                {viz.lufsMomentary > -69 ? `${viz.lufsMomentary.toFixed(1)} LUFS` : "−∞ LUFS"} · VOL {volPct}%
              </span>
            </div>
          </div>
        )}
      </main>

      {/* In-App Brightness Dimmer Overlay */}
      {dimmerOpacity > 0 && <div className="edge-dimmer" style={{ opacity: dimmerOpacity }} />}
    </div>
  );
};
