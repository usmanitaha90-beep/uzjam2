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
import { RadialGauge } from "../components/RadialGauge";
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
  truePeakDbfs: [-120, -120],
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
 * Shares the exact FabFilter × Analog × Cockpit design language with main UZjam.
 */
export const EdgeCompanion: React.FC = () => {
  const [sync, setSync] = useState<EdgeSyncPayload>({
    profileName: "Reference",
    dspEnabled: true,
    activePresetId: "builtin-reference",
    presets: [
      { id: "builtin-reference", name: "Reference", category: "Studio" },
      { id: "builtin-deep-bass", name: "Deep Bass", category: "Bass" },
      { id: "builtin-warm-analog", name: "Warm Analog", category: "Analog" },
      { id: "builtin-vocal-clarity", name: "Vocal Clarity", category: "Vocal" },
      { id: "builtin-gaming", name: "Gaming", category: "Gaming" },
      { id: "builtin-cinema", name: "Cinema", category: "Media" },
      { id: "builtin-acoustic", name: "Acoustic", category: "Music" },
      { id: "builtin-late-night", name: "Late Night", category: "Comfort" },
    ],
    activeHeadphone: "HIFIMAN Edition XS",
    outputDevices: [{ id: "default", name: "Windows Default Audio", isDefault: true }],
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
      sync.edgePrefs.theme === "cyber"
        ? ("cyber-rgb" as const)
        : sync.edgePrefs.theme === "minimal"
          ? ("monochrome" as const)
          : ("amber-warm" as const),
    refreshRate: (sync.edgePrefs.animationIntensity === "low" ? 30 : 60) as 60 | 30 | 15,
  };

  const layout = sync.edgePrefs.layout || "hybrid";
  const volPct = Math.round((sync.masterVolume?.volumeScalar ?? 0.75) * 100);
  const dimmerOpacity = Math.max(0, Math.min(0.8, (100 - (sync.edgePrefs.brightness ?? 100)) / 100));

  const truePeakDb =
    viz.truePeakDbfs && viz.truePeakDbfs.length >= 2
      ? Math.max(viz.truePeakDbfs[0], viz.truePeakDbfs[1])
      : Math.max(viz.peakDbfs[0], viz.peakDbfs[1]);
  const lufsFrac = viz.lufsMomentary > -69 ? Math.max(0.06, Math.min(1, (viz.lufsMomentary + 42) / 42)) : 0.05;
  const peakFrac = truePeakDb > -85 ? Math.max(0.06, Math.min(1, (truePeakDb + 36) / 36)) : 0.05;
  const peakColor =
    truePeakDb > -0.8 ? "var(--danger)" : truePeakDb > -4 ? "var(--warn)" : "var(--safe)";

  return (
    <div className="edge-root">
      {/* Top Touch Command Strip (2560 × 720) */}
      <header
        style={{
          height: 58,
          padding: "0 18px",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          background: "var(--bg-rail)",
          borderBottom: "1px solid var(--border-subtle)",
          gap: 14,
          flexShrink: 0,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <div className="uz-brand">
            <span className="uz-brand-mark" style={{ width: 32, height: 32, fontSize: 13 }}>
              UZ
            </span>
            <div>
              <div style={{ fontSize: 14.5 }}>UZJAM EDGE COCKPIT</div>
              <div className="uz-brand-sub">2560 × 720 TOUCH CONSOLE</div>
            </div>
          </div>

          <span className="uz-badge accent" style={{ height: 32, fontSize: 12, padding: "0 12px" }}>
            <Headphones size={14} /> {sync.activeHeadphone}
          </span>
          <span className="uz-badge" style={{ height: 32, fontSize: 12, padding: "0 12px" }}>
            {sync.activeOutputName}
          </span>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <div className="uz-seg" style={{ padding: 3 }}>
            <button
              type="button"
              className={layout === "hybrid" ? "active" : ""}
              style={{ height: 36, padding: "0 14px", fontSize: 13 }}
              onClick={() => setLayout("hybrid")}
            >
              <LayoutDashboard size={14} style={{ marginRight: 6, verticalAlign: -2 }} />
              Cockpit
            </button>
            <button
              type="button"
              className={layout === "spectrum" ? "active" : ""}
              style={{ height: 36, padding: "0 14px", fontSize: 13 }}
              onClick={() => setLayout("spectrum")}
            >
              <Activity size={14} style={{ marginRight: 6, verticalAlign: -2 }} />
              Spectrum
            </button>
            <button
              type="button"
              className={layout === "dual-vu" ? "active" : ""}
              style={{ height: 36, padding: "0 14px", fontSize: 13 }}
              onClick={() => setLayout("dual-vu")}
            >
              <Gauge size={14} style={{ marginRight: 6, verticalAlign: -2 }} />
              Dual VU
            </button>
          </div>

          <button type="button" className="uz-btn" style={{ height: 42, padding: "0 14px" }} onClick={cycleBrightness}>
            <Sun size={16} /> {sync.edgePrefs.brightness}%
          </button>

          <button
            type="button"
            className={`uz-btn ${sync.dspEnabled ? "primary" : ""}`}
            style={{ height: 42, padding: "0 18px", fontSize: 14 }}
            onClick={() => sendAction("toggleBypass")}
          >
            <Power size={16} /> {sync.dspEnabled ? "DSP ON" : "BYPASS"}
          </button>

          <button
            type="button"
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
      <main style={{ flex: 1, padding: 14, display: "flex", flexDirection: "column", gap: 12, minHeight: 0 }}>
        {layout === "hybrid" && (
          <div style={{ display: "grid", gridTemplateColumns: "1.15fr 1.2fr 0.95fr 0.95fr", gap: 14, flex: 1, minHeight: 0 }}>
            {/* Slot 1: Dual Warm Backlit Analog VU Meters */}
            <section className="uz-panel" style={{ justifyContent: "space-between" }}>
              <div className="uz-panel-header">
                <span className="uz-panel-title">Analog Studio VU · IEC 300 ms</span>
                <span className="mono" style={{ fontSize: 12.5, color: "var(--accent-bright)", fontWeight: 700 }}>
                  {viz.lufsMomentary > -69 ? `${viz.lufsMomentary.toFixed(1)} LUFS` : "IDLE"}
                </span>
              </div>
              <div className="uz-glass-frame" style={{ flex: 1, padding: 6, justifyContent: "center" }}>
                <VisualizerCanvas
                  snapshot={viz}
                  config={vizConfig}
                  modeOverride="classic-vu"
                  height={280}
                  animationScale={animScale}
                />
              </div>
              <div className="mono" style={{ display: "flex", justifyContent: "space-between", fontSize: 12.5, color: "var(--text-secondary)" }}>
                <span>L {viz.peakDbfs[0] > -90 ? `${viz.peakDbfs[0].toFixed(1)} dB` : "−∞"}</span>
                <span>PHASE {viz.phaseCorrelation >= 0 ? "+" : ""}{viz.phaseCorrelation.toFixed(2)}</span>
                <span>R {viz.peakDbfs[1] > -90 ? `${viz.peakDbfs[1].toFixed(1)} dB` : "−∞"}</span>
              </div>
            </section>

            {/* Slot 2: Recessed Obsidian Live Spectrum + Radial Telemetry Rings */}
            <section className="uz-panel" style={{ justifyContent: "space-between" }}>
              <div className="uz-panel-header">
                <span className="uz-panel-title">Live Spectrum · {sync.profileName}</span>
                <span className="uz-badge safe">{sync.eqApoLinked ? "APO BRIDGE" : "LIVE TAP"}</span>
              </div>
              <div className="uz-glass-frame" style={{ padding: 6 }}>
                <VisualizerCanvas
                  snapshot={viz}
                  config={vizConfig}
                  modeOverride="pro-spectrum"
                  height={195}
                  animationScale={animScale}
                />
              </div>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-around", gap: 8 }}>
                <RadialGauge
                  label="LUFS"
                  valueText={viz.lufsMomentary > -69 ? viz.lufsMomentary.toFixed(1) : "−∞"}
                  fraction={lufsFrac}
                  color="var(--accent-cyan)"
                  size={86}
                />
                <RadialGauge
                  label="dBTP"
                  valueText={truePeakDb > -85 ? truePeakDb.toFixed(1) : "−∞"}
                  fraction={peakFrac}
                  color={peakColor}
                  size={86}
                />
                <RadialGauge
                  label="VOL"
                  valueText={sync.masterVolume.muted ? "MUTE" : `${volPct}%`}
                  fraction={sync.masterVolume.muted ? 0 : sync.masterVolume.volumeScalar}
                  color={sync.masterVolume.muted ? "var(--danger)" : "var(--accent)"}
                  size={86}
                />
              </div>
            </section>

            {/* Slot 3: Album-Art Now Playing + Touch Transport + Volume + Output */}
            <section className="uz-panel" style={{ justifyContent: "space-between" }}>
              <div className="uz-panel-header">
                <span className="uz-panel-title">Now Playing &amp; Output</span>
                <span className="uz-badge">{sync.mediaInfo.sourceApp || "MEDIA"}</span>
              </div>

              <div className="uz-well" style={{ padding: 12, display: "flex", flexDirection: "column", gap: 12 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                  <div className="uz-album-cover mono" style={{ width: 62, height: 62 }}>
                    HD
                  </div>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ fontSize: 16, fontWeight: 800, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      {sync.mediaInfo.title || "Ready for Audio"}
                    </div>
                    <div style={{ fontSize: 13, color: "var(--text-secondary)", marginTop: 2, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      {sync.mediaInfo.artist || "Spotify · YouTube · Chrome"}
                    </div>
                  </div>
                </div>
                <div style={{ display: "flex", gap: 10 }}>
                  <button type="button" className="uz-btn" style={{ flex: 1, height: 50 }} aria-label="Previous track" onClick={() => void bridge.sendMediaCommand("previous")}>
                    <SkipBack size={20} />
                  </button>
                  <button type="button" className="uz-btn primary" style={{ flex: 1.4, height: 50 }} aria-label="Play or pause" onClick={() => void bridge.sendMediaCommand("play_pause")}>
                    {sync.mediaInfo.playing ? <Pause size={22} /> : <Play size={22} />}
                  </button>
                  <button type="button" className="uz-btn" style={{ flex: 1, height: 50 }} aria-label="Next track" onClick={() => void bridge.sendMediaCommand("next")}>
                    <SkipForward size={20} />
                  </button>
                </div>
              </div>

              <div className="uz-well" style={{ display: "flex", alignItems: "center", gap: 10, padding: "10px 12px" }}>
                <button
                  type="button"
                  className={`uz-btn ${sync.masterVolume.muted ? "danger" : ""}`}
                  style={{ height: 46, width: 48, padding: 0 }}
                  aria-label="Toggle mute"
                  onClick={() => void bridge.setMasterVolume(null, null, !sync.masterVolume.muted)}
                >
                  {sync.masterVolume.muted ? <VolumeX size={18} /> : <Volume2 size={18} />}
                </button>
                <input
                  className="uz-range"
                  type="range"
                  aria-label="Master volume"
                  min={0}
                  max={100}
                  style={{ flex: 1, height: 28 }}
                  value={volPct}
                  onChange={(e) => void bridge.setMasterVolume(null, Number(e.target.value) / 100, null)}
                />
                <span className="mono" style={{ fontSize: 17, fontWeight: 800, width: 50, textAlign: "right" }}>
                  {volPct}%
                </span>
              </div>

              <select
                className="uz-select"
                aria-label="Active audio output device"
                style={{ height: 46, fontSize: 13.5, width: "100%" }}
                value={sync.outputDevices.find((d) => d.isDefault)?.id || sync.outputDevices[0]?.id || "default"}
                onChange={(e) => e.target.value && sendAction("switchOutput", e.target.value)}
              >
                {(sync.outputDevices.length
                  ? sync.outputDevices
                  : [{ id: "default", name: sync.activeOutputName || "Windows Default Audio", isDefault: true }]
                ).map((d) => (
                  <option key={d.id} value={d.id}>
                    Output: {d.name}
                  </option>
                ))}
              </select>
            </section>

            {/* Slot 4: Tactile 2×4 Preset Touch Pads (48px+ targets) */}
            <section className="uz-panel" style={{ justifyContent: "space-between" }}>
              <div className="uz-panel-header">
                <span className="uz-panel-title">1-Tap Preset Pads</span>
                <span className="uz-badge accent">{sync.profileName}</span>
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 8, flex: 1 }}>
                {sync.presets.slice(0, 8).map((p) => {
                  const active = sync.activePresetId === p.id;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      className={`uz-macro-pad ${active ? "active" : ""}`}
                      style={{ minHeight: 54 }}
                      onClick={() => sendAction("selectPreset", p.id)}
                    >
                      <span className={`uz-led ${active ? "on" : "accent"}`} />
                      <div>
                        <div style={{ fontSize: 13, fontWeight: 700 }}>{p.name}</div>
                        <div className="mono" style={{ fontSize: 10.5, opacity: 0.72 }}>{p.category}</div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>
          </div>
        )}

        {layout === "spectrum" && (
          <div style={{ display: "flex", flexDirection: "column", gap: 12, flex: 1 }}>
            <div className="uz-glass-frame" style={{ flex: 1, padding: 10 }}>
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
                <button type="button" className="uz-btn" style={{ height: 48 }} onClick={() => void bridge.sendMediaCommand("previous")}><SkipBack size={18} /></button>
                <button type="button" className="uz-btn primary" style={{ height: 48, padding: "0 20px" }} onClick={() => void bridge.sendMediaCommand("play_pause")}>
                  {sync.mediaInfo.playing ? <Pause size={20} /> : <Play size={20} />}
                </button>
                <button type="button" className="uz-btn" style={{ height: 48 }} onClick={() => void bridge.sendMediaCommand("next")}><SkipForward size={18} /></button>
                <strong style={{ fontSize: 15 }}>{sync.mediaInfo.title || sync.profileName}</strong>
              </div>
              <div style={{ display: "flex", gap: 8 }}>
                {sync.presets.slice(0, 6).map((p) => (
                  <button
                    key={p.id}
                    type="button"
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
            <div className="uz-glass-frame" style={{ flex: 1, padding: 10 }}>
              <VisualizerCanvas
                snapshot={viz}
                config={vizConfig}
                modeOverride="classic-vu"
                height={470}
                animationScale={animScale}
              />
            </div>
            <div className="uz-panel" style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", padding: "10px 18px" }}>
              <span className="mono" style={{ fontSize: 15 }}>
                ACTIVE PROFILE: <strong>{sync.profileName}</strong> · {sync.activeHeadphone}
              </span>
              <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                <button type="button" className="uz-btn" style={{ height: 46 }} onClick={() => void bridge.sendMediaCommand("previous")}><SkipBack size={18} /></button>
                <button type="button" className="uz-btn primary" style={{ height: 46, padding: "0 20px" }} onClick={() => void bridge.sendMediaCommand("play_pause")}>
                  {sync.mediaInfo.playing ? <Pause size={20} /> : <Play size={20} />}
                </button>
                <button type="button" className="uz-btn" style={{ height: 46 }} onClick={() => void bridge.sendMediaCommand("next")}><SkipForward size={18} /></button>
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
