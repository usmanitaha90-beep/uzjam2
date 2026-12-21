import React, { Suspense, lazy, useEffect, useState } from "react";
import {
  Activity,
  Bookmark,
  Disc3,
  Headphones,
  Layers,
  LayoutGrid,
  Monitor,
  Power,
  Settings,
  Sliders,
  SlidersHorizontal,
  Usb,
  Volume2,
  VolumeX,
} from "lucide-react";
import { UzjamProvider, useUzjam } from "./state/useUzjamStore";
import type { NavSection } from "./types/uzjam";
import { DashboardView } from "./views/DashboardView";

const DevicesRoutingView = lazy(() =>
  import("./views/DevicesRoutingView").then((m) => ({ default: m.DevicesRoutingView })),
);
const DspRackView = lazy(() =>
  import("./views/DspRackView").then((m) => ({ default: m.DspRackView })),
);
const EdgeSettingsView = lazy(() =>
  import("./views/EdgeSettingsView").then((m) => ({ default: m.EdgeSettingsView })),
);
const EqualizerView = lazy(() =>
  import("./views/EqualizerView").then((m) => ({ default: m.EqualizerView })),
);
const FirstRunWizard = lazy(() =>
  import("./views/FirstRunWizard").then((m) => ({ default: m.FirstRunWizard })),
);
const HeadphonesView = lazy(() =>
  import("./views/HeadphonesView").then((m) => ({ default: m.HeadphonesView })),
);
const LocalLibraryView = lazy(() =>
  import("./views/LocalLibraryView").then((m) => ({ default: m.LocalLibraryView })),
);
const MixerView = lazy(() =>
  import("./views/MixerView").then((m) => ({ default: m.MixerView })),
);
const PresetsView = lazy(() =>
  import("./views/PresetsView").then((m) => ({ default: m.PresetsView })),
);
const VisualizersView = lazy(() =>
  import("./views/VisualizersView").then((m) => ({ default: m.VisualizersView })),
);

const NAV_ITEMS: { id: NavSection; label: string; key: string; icon: React.ReactNode; group: string }[] = [
  { id: "dashboard", label: "Dashboard", key: "1", icon: <LayoutGrid size={15} />, group: "Studio" },
  { id: "equalizer", label: "Equalizer", key: "2", icon: <Sliders size={15} />, group: "Studio" },
  { id: "dsp-rack", label: "DSP Rack", key: "3", icon: <Layers size={15} />, group: "Studio" },
  { id: "visualizers", label: "Visualizers", key: "4", icon: <Activity size={15} />, group: "Studio" },
  { id: "library", label: "Local Library", key: "5", icon: <Disc3 size={15} />, group: "Studio" },
  { id: "headphones", label: "Headphones", key: "6", icon: <Headphones size={15} />, group: "Hardware" },
  { id: "devices", label: "Devices & Routing", key: "7", icon: <Usb size={15} />, group: "Hardware" },
  { id: "mixer", label: "App Mixer", key: "8", icon: <SlidersHorizontal size={15} />, group: "Hardware" },
  { id: "presets", label: "Presets", key: "9", icon: <Bookmark size={15} />, group: "System" },
  { id: "settings", label: "EDGE & Settings", key: "0", icon: <Settings size={15} />, group: "System" },
];

const WorkstationShell: React.FC = () => {
  const {
    isDesktop,
    nav,
    setNav,
    profile,
    presets,
    selectPreset,
    preferences,
    inventory,
    eqApoStatus,
    audioStatus,
    masterVolume,
    setMasterVolume,
    visualizer,
    meterSource,
    activeSampleRateHz,
    resources,
    edgeStatus,
    launchEdgeCompanion,
    closeEdgeCompanion,
    toggleDspBypass,
    toast,
  } = useUzjam();

  const [wizardOpen, setWizardOpen] = useState(false);

  useEffect(() => {
    if (!preferences.firstRunCompleted && presets.length > 0) {
      setWizardOpen(true);
    }
  }, [preferences.firstRunCompleted, presets.length]);

  const activeOut =
    inventory?.outputDevices.find((d) => d.id === inventory.defaultOutputId) ||
    inventory?.outputDevices[0] ||
    null;

  return (
    <div className="uz-shell">
      {/* Top Studio Hardware Header */}
      <header className="uz-topbar">
        <div className="uz-brand">
          <span className="uz-brand-mark">UZ</span>
          <div>
            <div>UZJAM 2.0</div>
            <div className="uz-brand-sub">PRECISION AUDIO WORKSTATION</div>
          </div>
        </div>

        <div className="uz-topbar-center">
          <select
            className="uz-select"
            style={{ height: 30, minWidth: 180 }}
            aria-label="Quick preset switcher"
            value={preferences.activePresetId || ""}
            onChange={(e) => e.target.value && selectPreset(e.target.value)}
          >
            {presets.map((p) => (
              <option key={p.id} value={p.id}>
                Preset: {p.name}
              </option>
            ))}
          </select>

          <span className={`uz-badge ${audioStatus?.running || meterSource === "browser-audio" ? "safe" : eqApoStatus?.linked ? "warn" : ""}`}>
            <span className={`uz-led ${audioStatus?.running || meterSource === "browser-audio" ? "on" : eqApoStatus?.linked ? "warn" : "accent"}`} />
            {!isDesktop
              ? "BROWSER WEB AUDIO"
              : audioStatus?.running
                ? "WASAPI RUST DSP"
                : eqApoStatus?.linked
                  ? "APO CONFIGURED (UNVERIFIED)"
                  : "LOOPBACK MONITOR"}
          </span>
        </div>

        <div className="uz-topbar-right">
          <button
            type="button"
            className={`uz-btn sm ${edgeStatus.open ? "active" : ""}`}
            disabled={!isDesktop}
            onClick={() => void (edgeStatus.open ? closeEdgeCompanion() : launchEdgeCompanion())}
            title={
              isDesktop
                ? "Toggle Corsair XENEON EDGE 2560×720 Companion Window"
                : "XENEON EDGE multi-window companion requires the Windows desktop app"
            }
          >
            <Monitor size={13} /> {edgeStatus.open ? "EDGE Active" : "XENEON EDGE"}
          </button>

          <button
            type="button"
            className={`uz-btn sm ${masterVolume.muted ? "danger" : ""}`}
            onClick={() => void setMasterVolume(undefined, !masterVolume.muted)}
            title={isDesktop ? "Toggle Windows Master Mute" : "Toggle Browser Playback Mute"}
          >
            {masterVolume.muted ? <VolumeX size={13} /> : <Volume2 size={13} />}
            <span className="mono">{Math.round(masterVolume.volumeScalar * 100)}%</span>
          </button>

          <button
            type="button"
            className={`uz-btn sm ${profile.dsp.enabled ? "primary" : ""}`}
            onClick={toggleDspBypass}
            title="Toggle DSP Bypass (B)"
          >
            <Power size={13} /> {profile.dsp.enabled ? "DSP ON" : "BYPASS"}
          </button>
        </div>
      </header>

      {/* Left Studio Navigation Rail */}
      <aside className="uz-rail" aria-label="Workstation navigation">
        {["Studio", "Hardware", "System"].map((group) => (
          <React.Fragment key={group}>
            <div className="uz-rail-section">{group}</div>
            {NAV_ITEMS.filter((i) => i.group === group).map((item) => (
              <button
                key={item.id}
                type="button"
                aria-label={`${item.label} (shortcut ${item.key})`}
                aria-current={nav === item.id ? "page" : undefined}
                title={`${item.label} (${item.key})`}
                className={`uz-nav-btn ${nav === item.id ? "active" : ""}`}
                onClick={() => setNav(item.id)}
              >
                {item.icon}
                <span>{item.label}</span>
                <span className="kbd">{item.key}</span>
              </button>
            ))}
          </React.Fragment>
        ))}

        {/* Bottom Hardware Output Summary Pill */}
        <div style={{ marginTop: "auto", paddingTop: 10 }}>
          <div className="uz-well" style={{ padding: "8px 10px" }}>
            <div style={{ fontSize: 9.5, letterSpacing: "0.1em", color: "var(--text-muted)", fontWeight: 700 }}>
              ACTIVE OUTPUT
            </div>
            <div
              style={{
                fontSize: 11.5,
                fontWeight: 700,
                marginTop: 2,
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
              }}
              title={isDesktop ? activeOut?.name || "Windows Default" : "Browser Web Audio Output"}
            >
              {isDesktop ? activeOut?.name || "Windows Default" : "Browser Web Audio"}
            </div>
            <div className="mono" style={{ fontSize: 11, color: "var(--text-secondary)", marginTop: 2 }}>
              {((activeOut?.supportedSampleRates[0] || activeSampleRateHz || 48000) / 1000).toFixed(1)} kHz ·{" "}
              {isDesktop ? `${activeOut?.supportedBitDepths[0] || 32}-bit` : "32-bit float"}
            </div>
          </div>
        </div>
      </aside>

      {/* Main Content Workspace */}
      <main className="uz-main">
        <Suspense
          fallback={
            <div className="uz-panel" style={{ padding: 20, color: "var(--text-secondary)" }}>
              Loading studio module...
            </div>
          }
        >
          {nav === "dashboard" && <DashboardView />}
          {nav === "equalizer" && <EqualizerView />}
          {nav === "dsp-rack" && <DspRackView />}
          {nav === "visualizers" && <VisualizersView />}
          {nav === "library" && <LocalLibraryView />}
          {nav === "headphones" && <HeadphonesView />}
          {nav === "devices" && <DevicesRoutingView />}
          {nav === "mixer" && <MixerView />}
          {nav === "presets" && <PresetsView />}
          {nav === "settings" && <EdgeSettingsView onOpenWizard={() => setWizardOpen(true)} />}
        </Suspense>
      </main>

      {/* Bottom Live Telemetry Status Bar */}
      <footer className="uz-statusbar mono">
        <div className="uz-status-group">
          <span>
            <span className={`uz-led ${visualizer.available ? "on" : ""}`} style={{ marginRight: 6 }} />
            METER: {meterSource.toUpperCase()} ({visualizer.available ? `${(activeSampleRateHz / 1000).toFixed(1)} kHz` : "IDLE"})
          </span>
          <span>
            LUFS: {visualizer.lufsMomentary > -69 ? `${visualizer.lufsMomentary.toFixed(1)}` : "−∞"}
          </span>
          <span>
            PHASE: {visualizer.phaseCorrelation >= 0 ? "+" : ""}{visualizer.phaseCorrelation.toFixed(2)}
          </span>
          {visualizer.clippedSamples > 0 && (
            <span style={{ color: "var(--danger)", fontWeight: 700 }}>
              CLIPS: {visualizer.clippedSamples}
            </span>
          )}
        </div>
        <div className="uz-status-group">
          <span>CPU {resources.cpuPercent.toFixed(1)}%</span>
          <span>RAM {resources.memoryMb.toFixed(0)} MB</span>
          <span>UZJAM v2.0.0 · LOCAL-FIRST</span>
        </div>
      </footer>

      {/* Toast Notification */}
      {toast && (
        <div
          role="status"
          style={{
            position: "fixed",
            right: 18,
            bottom: 46,
            zIndex: 2500,
            background: "var(--bg-panel-alt)",
            border: `1px solid ${
              toast.tone === "safe"
                ? "var(--safe)"
                : toast.tone === "danger"
                  ? "var(--danger)"
                  : toast.tone === "warn"
                    ? "var(--warn)"
                    : "var(--accent)"
            }`,
            borderRadius: 8,
            padding: "9px 14px",
            fontSize: 12.5,
            fontWeight: 600,
            boxShadow: "0 10px 30px rgba(0,0,0,0.6)",
          }}
        >
          {toast.text}
        </div>
      )}

      {wizardOpen && (
        <Suspense fallback={null}>
          <FirstRunWizard onClose={() => setWizardOpen(false)} />
        </Suspense>
      )}
    </div>
  );
};

export const App: React.FC = () => (
  <UzjamProvider>
    <WorkstationShell />
  </UzjamProvider>
);
