import React, { useEffect, useState } from "react";
import {
  Activity,
  Bookmark,
  ChevronLeft,
  ChevronRight,
  Disc3,
  Headphones,
  Layers,
  LayoutGrid,
  Monitor,
  Moon,
  Power,
  Settings,
  Sliders,
  SlidersHorizontal,
  Sun,
  Usb,
  Volume2,
  VolumeX,
} from "lucide-react";
import { UzjamProvider, useUzjam } from "./state/useUzjamStore";
import type { NavSection } from "./types/uzjam";
import { DashboardView } from "./views/DashboardView";
import { DevicesRoutingView } from "./views/DevicesRoutingView";
import { DspRackView } from "./views/DspRackView";
import { EdgeSettingsView } from "./views/EdgeSettingsView";
import { EqualizerView } from "./views/EqualizerView";
import { FirstRunWizard } from "./views/FirstRunWizard";
import { HeadphonesView } from "./views/HeadphonesView";
import { LocalLibraryView } from "./views/LocalLibraryView";
import { MixerView } from "./views/MixerView";
import { PresetsView } from "./views/PresetsView";
import { VisualizersView } from "./views/VisualizersView";

const NAV_ITEMS: {
  id: NavSection;
  label: string;
  shortLabel: string;
  key: string;
  icon: React.ReactNode;
  group: string;
}[] = [
  { id: "dashboard", label: "Command Cockpit", shortLabel: "Cockpit", key: "1", icon: <LayoutGrid size={17} />, group: "Studio" },
  { id: "equalizer", label: "Mastering EQ", shortLabel: "EQ", key: "2", icon: <Sliders size={17} />, group: "Studio" },
  { id: "dsp-rack", label: "DSP Rack", shortLabel: "Rack", key: "3", icon: <Layers size={17} />, group: "Studio" },
  { id: "visualizers", label: "Meters & Viz", shortLabel: "Meters", key: "4", icon: <Activity size={17} />, group: "Studio" },
  { id: "library", label: "Local Library", shortLabel: "Library", key: "5", icon: <Disc3 size={17} />, group: "Studio" },
  { id: "headphones", label: "Headphones", shortLabel: "Phones", key: "6", icon: <Headphones size={17} />, group: "Hardware" },
  { id: "devices", label: "Devices & Routing", shortLabel: "Routing", key: "7", icon: <Usb size={17} />, group: "Hardware" },
  { id: "mixer", label: "App Mixer", shortLabel: "Mixer", key: "8", icon: <SlidersHorizontal size={17} />, group: "Hardware" },
  { id: "presets", label: "Preset Library", shortLabel: "Presets", key: "9", icon: <Bookmark size={17} />, group: "System" },
  { id: "settings", label: "EDGE & Settings", shortLabel: "Settings", key: "0", icon: <Settings size={17} />, group: "System" },
];

const QUICK_DECKS: { id: NavSection; title: string }[] = [
  { id: "dashboard", title: "Deck 1: Command Cockpit (1)" },
  { id: "equalizer", title: "Deck 2: Mastering EQ (2)" },
  { id: "dsp-rack", title: "Deck 3: DSP Rack (3)" },
  { id: "visualizers", title: "Deck 4: Visualizers & VU (4)" },
  { id: "devices", title: "Deck 5: Devices & Routing (7)" },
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
    updatePreferences,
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
  const [railExpanded, setRailExpanded] = useState(false);

  useEffect(() => {
    if (!preferences.firstRunCompleted && presets.length > 0) {
      setWizardOpen(true);
    }
  }, [preferences.firstRunCompleted, presets.length]);

  const activeOut =
    inventory?.outputDevices.find((d) => d.id === inventory.defaultOutputId) ||
    inventory?.outputDevices[0] ||
    null;

  const isLightTheme = preferences.theme === "light-studio";
  const toggleThemePolarity = () => {
    updatePreferences({
      theme: isLightTheme ? "reference-studio" : "light-studio",
    });
  };

  const truePeakMax =
    visualizer.truePeakDbfs && visualizer.truePeakDbfs.length >= 2
      ? Math.max(visualizer.truePeakDbfs[0], visualizer.truePeakDbfs[1])
      : Math.max(visualizer.peakDbfs[0], visualizer.peakDbfs[1]);

  return (
    <div className={`uz-shell ${railExpanded ? "rail-expanded" : ""}`}>
      {/* Slim Hardware Top Bezel */}
      <header className="uz-topbar">
        <div className="uz-brand">
          <span className="uz-brand-mark">UZ</span>
          <div>
            <div style={{ lineHeight: 1.1 }}>UZJAM 2.0</div>
            <div className="uz-brand-sub">MASTERING COCKPIT</div>
          </div>
        </div>

        <div className="uz-topbar-center">
          <span
            className={`uz-badge ${audioStatus?.running || meterSource === "browser-audio" ? "safe" : eqApoStatus?.linked ? "warn" : ""}`}
            style={{ padding: "4px 10px" }}
            title={isDesktop ? activeOut?.name || "Windows Default Audio" : "Browser Web Audio Output"}
          >
            <span
              className={`uz-led ${audioStatus?.running || meterSource === "browser-audio" ? "on" : eqApoStatus?.linked ? "warn" : "accent"}`}
            />
            {!isDesktop
              ? "BROWSER WEB AUDIO"
              : audioStatus?.running
                ? "WASAPI RUST DSP"
                : eqApoStatus?.linked
                  ? "APO CONFIGURED (UNVERIFIED)"
                  : activeOut?.name || "LOOPBACK MONITOR"}
            <span className="mono" style={{ opacity: 0.78, marginLeft: 4 }}>
              · {((activeOut?.supportedSampleRates[0] || activeSampleRateHz || 48000) / 1000).toFixed(1)} kHz
            </span>
          </span>

          <select
            className="uz-select"
            style={{ height: 30, minWidth: 175, maxWidth: 240 }}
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
        </div>

        <div className="uz-topbar-right">
          <button
            type="button"
            className="uz-btn sm"
            onClick={toggleThemePolarity}
            aria-label={isLightTheme ? "Switch to Obsidian Cockpit Dark" : "Switch to Champagne Silver Light"}
            title={
              isLightTheme
                ? "Switch to Obsidian Cockpit Dark theme"
                : "Switch to Champagne Silver Light theme"
            }
          >
            {isLightTheme ? <Moon size={13} /> : <Sun size={13} />}
            <span>{isLightTheme ? "Dark" : "Light"}</span>
          </button>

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

      {/* Slim 72px Hardware Icon Rail (1-click expandable for users wanting full text labels) */}
      <aside className="uz-rail" aria-label="Workstation navigation">
        {["Studio", "Hardware", "System"].map((group, groupIdx) => (
          <React.Fragment key={group}>
            {railExpanded ? (
              <div className="uz-rail-section">{group}</div>
            ) : (
              groupIdx > 0 && <div className="uz-rail-divider" />
            )}
            {NAV_ITEMS.filter((i) => i.group === group).map((item) => (
              <button
                key={item.id}
                type="button"
                aria-label={`${item.label} (shortcut ${item.key})`}
                aria-current={nav === item.id ? "page" : undefined}
                title={`${item.label} (Shortcut ${item.key})`}
                className={`uz-nav-btn ${nav === item.id ? "active" : ""}`}
                onClick={() => setNav(item.id)}
              >
                {item.icon}
                <span>{railExpanded ? item.label : item.shortLabel}</span>
                {railExpanded && <span className="kbd">{item.key}</span>}
              </button>
            ))}
          </React.Fragment>
        ))}

        {/* Bottom Expand/Collapse Toggle & Output Summary */}
        <div style={{ marginTop: "auto", paddingTop: 8, display: "flex", flexDirection: "column", gap: 6 }}>
          {railExpanded && (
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
              <div className="mono" style={{ fontSize: 10.5, color: "var(--text-secondary)", marginTop: 2 }}>
                {((activeOut?.supportedSampleRates[0] || activeSampleRateHz || 48000) / 1000).toFixed(1)} kHz ·{" "}
                {isDesktop ? `${activeOut?.supportedBitDepths[0] || 32}-bit` : "32-bit float"}
              </div>
            </div>
          )}

          <button
            type="button"
            className="uz-nav-btn"
            style={{ minHeight: 34 }}
            onClick={() => setRailExpanded((v) => !v)}
            aria-label={railExpanded ? "Collapse navigation rail" : "Expand navigation rail"}
            title={railExpanded ? "Collapse to compact icon rail" : "Expand sidebar with full labels"}
          >
            {railExpanded ? <ChevronLeft size={16} /> : <ChevronRight size={16} />}
            {railExpanded && <span>Compact Rail</span>}
          </button>
        </div>
      </aside>

      {/* Main Content Workspace */}
      <main className="uz-main">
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
      </main>

      {/* Bottom Live Telemetry Status Bar + XENEON Deck Page Dots */}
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
            TP: {truePeakMax > -90 ? `${truePeakMax.toFixed(1)} dBTP` : "−∞"}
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

        {/* Clickable XENEON-Style Deck Dots */}
        <div className="uz-deck-dots" role="navigation" aria-label="Quick studio decks">
          {QUICK_DECKS.map((d) => (
            <button
              key={d.id}
              type="button"
              className={`uz-deck-dot ${nav === d.id ? "active" : ""}`}
              aria-label={d.title}
              title={d.title}
              onClick={() => setNav(d.id)}
            />
          ))}
        </div>

        <div className="uz-status-group">
          <span>CPU {resources.cpuPercent.toFixed(1)}%</span>
          <span>RAM {resources.memoryMb.toFixed(0)} MB</span>
          <span>UZJAM v2.0.0</span>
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
            borderRadius: 10,
            padding: "9px 14px",
            fontSize: 12.5,
            fontWeight: 600,
            boxShadow: "0 12px 32px rgba(0,0,0,0.5)",
          }}
        >
          {toast.text}
        </div>
      )}

      {wizardOpen && <FirstRunWizard onClose={() => setWizardOpen(false)} />}
    </div>
  );
};

export const App: React.FC = () => (
  <UzjamProvider>
    <WorkstationShell />
  </UzjamProvider>
);
