import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { bridge, listenEvent } from "../api/bridge";
import {
  DEFAULT_DASHBOARD_WIDGETS,
  DEFAULT_PREFERENCES,
  type AppAudioSession,
  type AppPreferences,
  type DashboardLayoutEntry,
  type DeviceProfileBinding,
  type DirectAudioStatus,
  type DspChainTelemetry,
  type EdgeWindowStatus,
  type EqualizerApoStatus,
  type ExtensionBridgeStatus,
  type FullDspAnalysis,
  type HeadphoneModel,
  type ManufacturerSoftware,
  type MasterVolumeState,
  type MediaSessionInfo,
  type MeterSourceId,
  type MonitorInfo,
  type NativeAudioInventory,
  type NativeAudioStatus,
  type NavSection,
  type PresetEntry,
  type ProcessResourceUsage,
  type TargetCurve,
  type TestSignalConfig,
  type UzjamProfile,
  type VisualizerSnapshot,
} from "../types/uzjam";

function createDefaultProfile(): UzjamProfile {
  return {
    schemaVersion: 1,
    id: "builtin-reference",
    name: "Reference",
    filters: [],
    dsp: {
      enabled: true,
      preampDb: 0,
      manualHeadroomDb: 0,
      headroomMode: "auto",
      safetyMarginDb: 0.3,
      clippingPolicy: "auto",
      limiterEnabled: false,
      bankLayout: 10,
      chain: {
        moduleOrder: [
          "preamp",
          "graphicEq",
          "parametricEq",
          "bassEnhancer",
          "crossfeed",
          "stereoWidth",
          "loudnessCompensation",
          "compressor",
          "convolution",
          "channelRouting",
          "limiter",
        ],
        graphicEq: {
          enabled: false,
          bandsDb: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
          subBassDb: 0,
          punchDb: 0,
          warmthDb: 0,
          vocalFocusDb: 0,
          trebleEnergyDb: 0,
          airDb: 0,
        },
        bassEnhancer: {
          enabled: false,
          frequencyHz: 85,
          gainDb: 3,
          harmonicsMix: 0.25,
          tightness: 0.35,
        },
        crossfeed: { enabled: false, cutoffHz: 700, feedDb: 4.5, preset: "default" },
        stereoWidth: { enabled: false, width: 1 },
        loudnessCompensation: { enabled: false, referenceSplDb: 80, listeningSplDb: 68, strength: 0.65 },
        compressor: {
          enabled: false,
          thresholdDb: -18,
          ratio: 3,
          attackMs: 10,
          releaseMs: 120,
          kneeDb: 6,
          makeupGainDb: 0,
        },
        convolution: { enabled: false, irName: null, irPath: null, dryWet: 1, gainDb: 0 },
        channelRouting: {
          enabled: false,
          balance: 0,
          leftDelayMs: 0,
          rightDelayMs: 0,
          mono: false,
          swapLr: false,
        },
      },
    },
    target: null,
    deviceBinding: null,
    metadata: {
      createdAtUtc: new Date().toISOString(),
      modifiedAtUtc: new Date().toISOString(),
      source: "uzjam-2.0",
    },
  };
}

const EMPTY_VISUALIZER: VisualizerSnapshot = {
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

const EMPTY_CHAIN_METER: DspChainTelemetry = {
  inputPeakDbfs: [-120, -120],
  outputPeakDbfs: [-120, -120],
  compressorGrDb: 0,
  limiterGrDb: 0,
  latencyFrames: 0,
};

function cloneProfile(p: UzjamProfile): UzjamProfile {
  return JSON.parse(JSON.stringify(p));
}

export interface UzjamStoreValue {
  nav: NavSection;
  setNav: (s: NavSection) => void;
  toast: { text: string; tone: "info" | "safe" | "warn" | "danger" } | null;
  notify: (text: string, tone?: "info" | "safe" | "warn" | "danger") => void;

  // Core profile, undo/redo, A/B compare
  profile: UzjamProfile;
  updateProfile: (updater: (prev: UzjamProfile) => UzjamProfile, recordUndo?: boolean) => void;
  replaceProfile: (next: UzjamProfile, recordUndo?: boolean) => void;
  canUndo: boolean;
  canRedo: boolean;
  undo: () => void;
  redo: () => void;
  abSlot: "A" | "B";
  levelMatchedCompare: boolean;
  setLevelMatchedCompare: (v: boolean) => void;
  switchAbSlot: (slot: "A" | "B") => void;
  copyAToB: () => void;
  auditionFilterId: string | null;
  setAuditionFilterId: (id: string | null) => void;
  analysis: FullDspAnalysis | null;

  // Library / DB state
  presets: PresetEntry[];
  headphones: HeadphoneModel[];
  targets: TargetCurve[];
  deviceBindings: DeviceProfileBinding[];
  dashboardLayouts: DashboardLayoutEntry[];
  preferences: AppPreferences;
  updatePreferences: (patch: Partial<AppPreferences>) => void;
  selectPreset: (presetId: string) => void;
  savePresetEntry: (entry: PresetEntry) => Promise<void>;
  deletePresetEntry: (id: string) => Promise<void>;
  restoreDefaultPresets: () => Promise<void>;
  saveHeadphone: (hp: HeadphoneModel) => Promise<void>;
  deleteHeadphone: (id: string) => Promise<void>;
  saveTargetCurve: (t: TargetCurve) => Promise<void>;
  saveDeviceBinding: (b: DeviceProfileBinding) => Promise<void>;
  saveDashboardLayout: (layout: DashboardLayoutEntry) => Promise<void>;
  deleteDashboardLayout: (id: string) => Promise<void>;

  // Live hardware & Windows state
  inventory: NativeAudioInventory | null;
  audioStatus: NativeAudioStatus | null;
  directApoStatus: DirectAudioStatus | null;
  eqApoStatus: EqualizerApoStatus | null;
  extensionStatus: ExtensionBridgeStatus | null;
  masterVolume: MasterVolumeState;
  sessions: AppAudioSession[];
  mediaInfo: MediaSessionInfo;
  resources: ProcessResourceUsage;
  manufacturerApps: ManufacturerSoftware[];
  monitors: MonitorInfo[];
  edgeStatus: EdgeWindowStatus;
  visualizer: VisualizerSnapshot;
  chainTelemetry: DspChainTelemetry;
  meterSource: MeterSourceId;
  activeSampleRateHz: number;
  signalGenRunning: boolean;
  signalGenConfig: TestSignalConfig;
  setSignalGenConfig: (cfg: TestSignalConfig) => void;

  // Actions
  refreshHardware: () => Promise<void>;
  setMasterVolume: (scalar?: number, muted?: boolean) => Promise<void>;
  switchDefaultOutput: (deviceId: string) => Promise<void>;
  setSessionVol: (sessionId: string, scalar?: number, muted?: boolean) => Promise<void>;
  connectEqApo: () => Promise<void>;
  disconnectEqApo: () => Promise<void>;
  launchEdgeCompanion: (override?: Partial<AppPreferences["edge"]>) => Promise<void>;
  closeEdgeCompanion: () => Promise<void>;
  startSignalGen: (outputDeviceId?: string | null) => Promise<void>;
  stopSignalGen: () => Promise<void>;
  toggleDspBypass: () => void;
}

const UzjamContext = createContext<UzjamStoreValue | null>(null);

export const UzjamProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [nav, setNav] = useState<NavSection>("dashboard");
  const [toast, setToast] = useState<UzjamStoreValue["toast"]>(null);
  const toastTimer = useRef<number | null>(null);

  const [profile, setProfile] = useState<UzjamProfile>(createDefaultProfile);
  const [abSlot, setAbSlot] = useState<"A" | "B">("A");
  const [slotA, setSlotA] = useState<UzjamProfile>(createDefaultProfile);
  const [slotB, setSlotB] = useState<UzjamProfile>(createDefaultProfile);
  const [levelMatchedCompare, setLevelMatchedCompare] = useState(false);
  const [auditionFilterId, setAuditionFilterId] = useState<string | null>(null);

  const undoStack = useRef<UzjamProfile[]>([]);
  const redoStack = useRef<UzjamProfile[]>([]);
  const [undoCount, setUndoCount] = useState(0);
  const [redoCount, setRedoCount] = useState(0);

  const [analysis, setAnalysis] = useState<FullDspAnalysis | null>(null);
  const [presets, setPresets] = useState<PresetEntry[]>([]);
  const [headphones, setHeadphones] = useState<HeadphoneModel[]>([]);
  const [targets, setTargets] = useState<TargetCurve[]>([]);
  const [deviceBindings, setDeviceBindings] = useState<DeviceProfileBinding[]>([]);
  const [dashboardLayouts, setDashboardLayouts] = useState<DashboardLayoutEntry[]>([]);
  const [preferences, setPreferences] = useState<AppPreferences>(DEFAULT_PREFERENCES);

  const [inventory, setInventory] = useState<NativeAudioInventory | null>(null);
  const [audioStatus, setAudioStatus] = useState<NativeAudioStatus | null>(null);
  const [directApoStatus, setDirectApoStatus] = useState<DirectAudioStatus | null>(null);
  const [eqApoStatus, setEqApoStatus] = useState<EqualizerApoStatus | null>(null);
  const [extensionStatus, setExtensionStatus] = useState<ExtensionBridgeStatus | null>(null);
  const [masterVolume, setMasterVolumeState] = useState<MasterVolumeState>({
    volumeScalar: 0.75,
    muted: false,
    available: false,
  });
  const [sessions, setSessions] = useState<AppAudioSession[]>([]);
  const [mediaInfo, setMediaInfo] = useState<MediaSessionInfo>({
    available: false,
    title: "",
    artist: "",
    album: "",
    sourceApp: "",
    status: "stopped",
    playing: false,
  });
  const [resources, setResources] = useState<ProcessResourceUsage>({
    cpuPercent: 0,
    memoryMb: 0,
    privateMb: 0,
  });
  const [manufacturerApps, setManufacturerApps] = useState<ManufacturerSoftware[]>([]);
  const [monitors, setMonitors] = useState<MonitorInfo[]>([]);
  const [edgeStatus, setEdgeStatus] = useState<EdgeWindowStatus>({
    open: false,
    monitorIndex: null,
    xeneonDetected: false,
  });
  const [visualizer, setVisualizer] = useState<VisualizerSnapshot>(EMPTY_VISUALIZER);
  const [chainTelemetry, setChainTelemetry] = useState<DspChainTelemetry>(EMPTY_CHAIN_METER);
  const [meterSource, setMeterSource] = useState<MeterSourceId>("idle");
  const [activeSampleRateHz, setActiveSampleRateHz] = useState<number>(48000);
  const [signalGenRunning, setSignalGenRunning] = useState(false);
  const [signalGenConfig, setSignalGenConfigState] = useState<TestSignalConfig>({
    kind: "sine",
    frequencyHz: 1000,
    levelDbfs: -18,
    sweepDurationSecs: 8,
  });

  const profileRef = useRef(profile);
  profileRef.current = profile;
  const auditionRef = useRef(auditionFilterId);
  auditionRef.current = auditionFilterId;
  const sampleRateRef = useRef(activeSampleRateHz);
  sampleRateRef.current = activeSampleRateHz;
  const prefsRef = useRef(preferences);
  prefsRef.current = preferences;
  const lastDefaultDeviceRef = useRef<string | null>(null);

  const notify = useCallback(
    (text: string, tone: "info" | "safe" | "warn" | "danger" = "info") => {
      setToast({ text, tone });
      if (toastTimer.current) window.clearTimeout(toastTimer.current);
      toastTimer.current = window.setTimeout(() => setToast(null), 3600);
    },
    [],
  );

  // Apply theme, density, custom accent, graph color, UI scale to documentElement
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = preferences.theme;
    root.dataset.density = preferences.density;
    if (preferences.customAccent) {
      root.style.setProperty("--accent", preferences.customAccent);
      root.style.setProperty("--accent-bright", preferences.customAccent);
    } else {
      root.style.removeProperty("--accent");
      root.style.removeProperty("--accent-bright");
    }
    if (preferences.graphColor) {
      root.style.setProperty("--graph-curve", preferences.graphColor);
    } else {
      root.style.removeProperty("--graph-curve");
    }
    root.style.fontSize = `${Math.round(preferences.uiScale * 100)}%`;
  }, [
    preferences.theme,
    preferences.density,
    preferences.customAccent,
    preferences.graphColor,
    preferences.uiScale,
  ]);

  // Push profile into Rust DSP + Equalizer APO + recompute authoritative Rust curve analysis
  const pushProfileToEngine = useCallback(
    async (next: UzjamProfile, soloId: string | null, sampleRateHz: number) => {
      if (!bridge.isTauri()) return;
      const effectiveProfile: UzjamProfile = soloId
        ? {
            ...next,
            dsp: {
              ...next.dsp,
              chain: {
                ...next.dsp.chain,
                graphicEq: { ...next.dsp.chain.graphicEq, enabled: false },
              },
            },
            filters: next.filters.map((f) => ({
              ...f,
              enabled: f.id === soloId && f.enabled,
            })),
          }
        : next;
      try {
        const res = await bridge.analyzeProfile(effectiveProfile, sampleRateHz || 48000, 240);
        setAnalysis(res);
      } catch {
        // Ignore transient validation error while typing
      }
      try {
        await bridge.updateAudioProfile(next, soloId);
      } catch {
        // Engine may be idle
      }
    },
    [],
  );

  useEffect(() => {
    const t = window.setTimeout(() => {
      void pushProfileToEngine(profile, auditionFilterId, activeSampleRateHz);
    }, 16);
    return () => window.clearTimeout(t);
  }, [profile, auditionFilterId, activeSampleRateHz, pushProfileToEngine]);

  const updateProfile = useCallback(
    (updater: (prev: UzjamProfile) => UzjamProfile, recordUndo = true) => {
      setProfile((prev) => {
        if (recordUndo) {
          undoStack.current = [...undoStack.current.slice(-59), cloneProfile(prev)];
          redoStack.current = [];
          setUndoCount(undoStack.current.length);
          setRedoCount(0);
        }
        const next = updater(cloneProfile(prev));
        next.metadata = {
          ...next.metadata,
          modifiedAtUtc: new Date().toISOString(),
        };
        if (abSlot === "A") setSlotA(next);
        else setSlotB(next);
        return next;
      });
    },
    [abSlot],
  );

  const replaceProfile = useCallback(
    (next: UzjamProfile, recordUndo = true) => {
      updateProfile(() => cloneProfile(next), recordUndo);
    },
    [updateProfile],
  );

  const undo = useCallback(() => {
    const prev = undoStack.current.pop();
    if (!prev) return;
    redoStack.current.push(cloneProfile(profileRef.current));
    setUndoCount(undoStack.current.length);
    setRedoCount(redoStack.current.length);
    setProfile(prev);
  }, []);

  const redo = useCallback(() => {
    const next = redoStack.current.pop();
    if (!next) return;
    undoStack.current.push(cloneProfile(profileRef.current));
    setUndoCount(undoStack.current.length);
    setRedoCount(redoStack.current.length);
    setProfile(next);
  }, []);

  const switchAbSlot = useCallback(
    (target: "A" | "B") => {
      if (target === abSlot) return;
      if (abSlot === "A") setSlotA(cloneProfile(profileRef.current));
      else setSlotB(cloneProfile(profileRef.current));

      let next = cloneProfile(target === "A" ? slotA : slotB);
      if (levelMatchedCompare) {
        // Adjust preamp gently to compensate static gain difference for level-matched comparison
        const curPre = profileRef.current.dsp.preampDb;
        const avgCur =
          profileRef.current.filters.reduce((s, f) => s + (f.enabled ? f.gainDb : 0), 0) /
          Math.max(1, profileRef.current.filters.length);
        const avgNext =
          next.filters.reduce((s, f) => s + (f.enabled ? f.gainDb : 0), 0) /
          Math.max(1, next.filters.length);
        next.dsp.preampDb = Number((curPre + (avgCur - avgNext) * 0.5).toFixed(1));
      }
      setAbSlot(target);
      setProfile(next);
      notify(`Switched to Compare Slot ${target}${levelMatchedCompare ? " (Level-Matched)" : ""}`, "info");
    },
    [abSlot, slotA, slotB, levelMatchedCompare, notify],
  );

  const copyAToB = useCallback(() => {
    setSlotB(cloneProfile(slotA));
    notify("Copied Slot A configuration to Slot B", "safe");
  }, [slotA, notify]);

  const updatePreferences = useCallback((patch: Partial<AppPreferences>) => {
    setPreferences((prev) => {
      const merged: AppPreferences = {
        ...prev,
        ...patch,
        visualizer: patch.visualizer ? { ...prev.visualizer, ...patch.visualizer } : prev.visualizer,
        edge: patch.edge
          ? {
              ...prev.edge,
              ...patch.edge,
              widgets: patch.edge.widgets
                ? { ...prev.edge.widgets, ...patch.edge.widgets }
                : prev.edge.widgets,
            }
          : prev.edge,
      };
      if (bridge.isTauri()) {
        void bridge.savePreferences(merged as unknown as Record<string, unknown>);
        if (patch.minimizeToTray !== undefined) {
          void bridge.setMinimizeToTray(patch.minimizeToTray);
        }
      }
      return merged;
    });
  }, []);

  const refreshHardware = useCallback(async () => {
    if (!bridge.isTauri()) return;
    const [inv, st, eqApo, ext, vol, sess, media, res, mfg, mons, edgeSt] = await Promise.allSettled([
      bridge.getAudioDevices(),
      bridge.getAudioStatus(),
      bridge.getEqApoStatus(),
      bridge.getExtensionBridgeStatus(),
      bridge.getMasterVolume(null),
      bridge.listAudioSessions(null),
      bridge.getMediaInfo(),
      bridge.getProcessResources(),
      bridge.detectManufacturerApps(),
      bridge.listMonitors(),
      bridge.getEdgeStatus(),
    ]);
    if (inv.status === "fulfilled") {
      setInventory(inv.value);
      const defId = inv.value.defaultOutputId ?? null;
      if (defId && defId !== lastDefaultDeviceRef.current) {
        lastDefaultDeviceRef.current = defId;
        // Check Direct APO for this default output
        bridge
          .getDirectApoStatus(defId)
          .then(setDirectApoStatus)
          .catch(() => {});
      }
    }
    if (st.status === "fulfilled") setAudioStatus(st.value);
    if (eqApo.status === "fulfilled") setEqApoStatus(eqApo.value);
    if (ext.status === "fulfilled") setExtensionStatus(ext.value);
    if (vol.status === "fulfilled") setMasterVolumeState(vol.value);
    if (sess.status === "fulfilled") setSessions(sess.value);
    if (media.status === "fulfilled") setMediaInfo(media.value);
    if (res.status === "fulfilled") setResources(res.value);
    if (mfg.status === "fulfilled") setManufacturerApps(mfg.value);
    if (mons.status === "fulfilled") setMonitors(mons.value);
    if (edgeSt.status === "fulfilled") setEdgeStatus(edgeSt.value);
  }, []);

  // Initial SQLite workspace & hardware bootstrap
  useEffect(() => {
    let cancelled = false;
    async function boot() {
      if (!bridge.isTauri()) return;
      try {
        const ws = await bridge.loadWorkspace();
        if (cancelled) return;
        setPresets(ws.presets);
        setHeadphones(ws.headphones);
        setTargets(ws.targets);
        setDeviceBindings(ws.deviceBindings);
        setDashboardLayouts(ws.dashboardLayouts);

        const mergedPrefs: AppPreferences = {
          ...DEFAULT_PREFERENCES,
          ...ws.preferences,
          dashboardWidgets:
            ws.preferences?.dashboardWidgets?.length
              ? ws.preferences.dashboardWidgets
              : DEFAULT_DASHBOARD_WIDGETS,
          visualizer: {
            ...DEFAULT_PREFERENCES.visualizer,
            ...(ws.preferences?.visualizer || {}),
          },
          edge: {
            ...DEFAULT_PREFERENCES.edge,
            ...(ws.preferences?.edge || {}),
            widgets: {
              ...DEFAULT_PREFERENCES.edge.widgets,
              ...(ws.preferences?.edge?.widgets || {}),
            },
          },
        };
        const autoStart = await bridge.getAutostart().catch(() => false);
        mergedPrefs.startWithWindows = autoStart;
        setPreferences(mergedPrefs);
        void bridge.setMinimizeToTray(mergedPrefs.minimizeToTray);

        const initialPreset =
          ws.presets.find((p) => p.id === mergedPrefs.activePresetId) || ws.presets[0];
        if (initialPreset) {
          setProfile(cloneProfile(initialPreset.profile));
          setSlotA(cloneProfile(initialPreset.profile));
          setSlotB(cloneProfile(initialPreset.profile));
        }

        // Auto-restore Corsair XENEON EDGE companion if user opted in
        if (mergedPrefs.edge.autoRestore) {
          void bridge
            .openEdgeWindow({
              monitorIndex: mergedPrefs.edge.monitorIndex,
              borderless: mergedPrefs.edge.borderless,
              alwaysOnTop: mergedPrefs.edge.alwaysOnTop,
            })
            .then(setEdgeStatus)
            .catch(() => {});
        }
      } catch (e) {
        console.error("Workspace load error", e);
      }
      await refreshHardware();
    }
    void boot();
    return () => {
      cancelled = true;
    };
  }, [refreshHardware]);

  // Automatic device-profile recall when active Windows output device changes
  useEffect(() => {
    const defId = inventory?.defaultOutputId;
    if (!defId || !deviceBindings.length) return;
    const binding = deviceBindings.find((b) => b.deviceId === defId && b.autoRestore);
    if (!binding) return;
    if (binding.headphoneId && binding.headphoneId !== preferences.activeHeadphoneId) {
      updatePreferences({ activeHeadphoneId: binding.headphoneId });
    }
    if (binding.presetId && binding.presetId !== preferences.activePresetId) {
      const targetPreset = presets.find((p) => p.id === binding.presetId);
      if (targetPreset) {
        replaceProfile(targetPreset.profile, false);
        updatePreferences({ activePresetId: targetPreset.id });
        notify(`Restored "${targetPreset.name}" for ${binding.deviceName}`, "safe");
      }
    }
  }, [inventory?.defaultOutputId]);

  // High-efficiency live telemetry polling (respects FPS cap & pauses cleanly when minimized)
  useEffect(() => {
    if (!bridge.isTauri()) return;
    let active = true;
    let timer = 0;
    const poll = async () => {
      if (!active) return;
      if (!document.hidden) {
        try {
          const snap = await bridge.visualizerSnapshot();
          if (active) {
            setVisualizer(snap.visualizer);
            setChainTelemetry(snap.chain);
            setMeterSource(snap.meterSource || "idle");
            if (snap.activeSampleRateHz && snap.activeSampleRateHz > 0) {
              setActiveSampleRateHz(snap.activeSampleRateHz);
            }
            setSignalGenRunning(snap.signalGenRunning);
          }
        } catch {
          // ignore transient poll errors
        }
      }
      const interval = Math.max(20, Math.round(1000 / Math.min(40, prefsRef.current.fpsCap || 30)));
      timer = window.setTimeout(poll, interval);
    };
    void poll();
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, []);

  // Slower 1.5s poll for Windows audio sessions, GSMTC Now Playing, master volume, CPU/RAM
  useEffect(() => {
    if (!bridge.isTauri()) return;
    const id = window.setInterval(async () => {
      if (document.hidden) return;
      const [vol, sess, media, res, st] = await Promise.allSettled([
        bridge.getMasterVolume(null),
        bridge.listAudioSessions(null),
        bridge.getMediaInfo(),
        bridge.getProcessResources(),
        bridge.getAudioStatus(),
      ]);
      if (vol.status === "fulfilled") setMasterVolumeState(vol.value);
      if (sess.status === "fulfilled") setSessions(sess.value);
      if (media.status === "fulfilled") setMediaInfo(media.value);
      if (res.status === "fulfilled") setResources(res.value);
      if (st.status === "fulfilled") setAudioStatus(st.value);
    }, 1400);
    return () => window.clearInterval(id);
  }, []);

  // Broadcast live state to Corsair XENEON EDGE companion window whenever key state changes
  useEffect(() => {
    if (!bridge.isTauri()) return;
    const activeHp = headphones.find((h) => h.id === preferences.activeHeadphoneId) || null;
    const activeOut =
      inventory?.outputDevices.find((d) => d.id === inventory?.defaultOutputId) ||
      inventory?.outputDevices[0] ||
      null;
    void bridge
      .broadcastSyncState({
        profileName: profile.name,
        dspEnabled: profile.dsp.enabled,
        activePresetId: preferences.activePresetId,
        presets: presets.slice(0, 12).map((p) => ({ id: p.id, name: p.name, category: p.category })),
        activeHeadphone: activeHp ? `${activeHp.brand} ${activeHp.model}` : "None",
        outputDevices: (inventory?.outputDevices || []).map((d) => ({
          id: d.id,
          name: d.name,
          isDefault: d.isDefault,
        })),
        activeOutputName: activeOut?.name || "Windows Default",
        masterVolume,
        mediaInfo,
        edgePrefs: preferences.edge,
        eqApoLinked: eqApoStatus?.linked ?? false,
      })
      .catch(() => {});
  }, [
    profile.name,
    profile.dsp.enabled,
    preferences.activePresetId,
    preferences.activeHeadphoneId,
    preferences.edge,
    presets,
    headphones,
    inventory,
    masterVolume,
    mediaInfo,
    eqApoStatus?.linked,
  ]);

  const selectPreset = useCallback(
    (presetId: string) => {
      const found = presets.find((p) => p.id === presetId);
      if (!found) return;
      replaceProfile(found.profile, true);
      updatePreferences({ activePresetId: found.id });
      notify(`Loaded preset "${found.name}"`, "safe");
    },
    [presets, replaceProfile, updatePreferences, notify],
  );

  const toggleDspBypass = useCallback(() => {
    updateProfile((prev) => {
      prev.dsp.enabled = !prev.dsp.enabled;
      return prev;
    }, true);
  }, [updateProfile]);

  const setMasterVolume = useCallback(async (scalar?: number, muted?: boolean) => {
    if (!bridge.isTauri()) {
      setMasterVolumeState((prev) => ({
        ...prev,
        volumeScalar: scalar ?? prev.volumeScalar,
        muted: muted ?? prev.muted,
      }));
      return;
    }
    try {
      const next = await bridge.setMasterVolume(null, scalar ?? null, muted ?? null);
      setMasterVolumeState(next);
    } catch (e) {
      notify(String(e), "warn");
    }
  }, [notify]);

  const switchDefaultOutput = useCallback(
    async (deviceId: string) => {
      if (!bridge.isTauri()) return;
      try {
        await bridge.setDefaultDevice(deviceId);
        await bridge.visualizerSetDevice(deviceId);
        await refreshHardware();
        notify("Switched default Windows audio output", "safe");
      } catch (e) {
        notify(`Could not switch device: ${String(e)}`, "danger");
      }
    },
    [refreshHardware, notify],
  );

  // Listen for actions triggered from System Tray or Corsair XENEON EDGE touchscreen!
  useEffect(() => {
    if (!bridge.isTauri()) return;
    let unlistenTray: (() => void) | null = null;
    let unlistenEdge: (() => void) | null = null;
    listenEvent<{ type: string }>("uzjam:tray-action", (payload) => {
      if (payload.type === "toggleBypass") toggleDspBypass();
    }).then((fn) => {
      unlistenTray = fn;
    });
    listenEvent<{ type: string; value?: unknown }>("uzjam:edge-action", (payload) => {
      if (payload.type === "toggleBypass") toggleDspBypass();
      else if (payload.type === "selectPreset" && typeof payload.value === "string") {
        selectPreset(payload.value);
      } else if (payload.type === "switchOutput" && typeof payload.value === "string") {
        void switchDefaultOutput(payload.value);
      } else if (payload.type === "setEdgeLayout" && typeof payload.value === "string") {
        updatePreferences({
          edge: { ...prefsRef.current.edge, layout: payload.value as AppPreferences["edge"]["layout"] },
        });
      } else if (payload.type === "setEdgeBrightness" && typeof payload.value === "number") {
        updatePreferences({
          edge: { ...prefsRef.current.edge, brightness: payload.value },
        });
      }
    }).then((fn) => {
      unlistenEdge = fn;
    });
    return () => {
      unlistenTray?.();
      unlistenEdge?.();
    };
  }, [toggleDspBypass, selectPreset, switchDefaultOutput, updatePreferences]);

  // Global keyboard shortcuts (never steal focus from inputs/buttons!)
  useEffect(() => {
    const navKeys: Record<string, NavSection> = {
      "1": "dashboard",
      "2": "equalizer",
      "3": "dsp-rack",
      "4": "visualizers",
      "5": "headphones",
      "6": "devices",
      "7": "mixer",
      "8": "presets",
      "9": "settings",
    };
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName?.toLowerCase() || "";
      if (["input", "textarea", "select"].includes(tag)) return;
      if (e.ctrlKey && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
        return;
      }
      if (e.ctrlKey && e.key.toLowerCase() === "y") {
        e.preventDefault();
        redo();
        return;
      }
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      if (navKeys[e.key]) {
        setNav(navKeys[e.key]);
      } else if (e.key.toLowerCase() === "b" && tag !== "button") {
        toggleDspBypass();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [undo, redo, toggleDspBypass]);

  const savePresetEntry = useCallback(
    async (entry: PresetEntry) => {
      if (bridge.isTauri()) await bridge.savePreset(entry);
      setPresets((prev) => {
        const idx = prev.findIndex((p) => p.id === entry.id);
        return idx >= 0 ? prev.map((p) => (p.id === entry.id ? entry : p)) : [...prev, entry];
      });
    },
    [],
  );

  const deletePresetEntry = useCallback(async (id: string) => {
    if (bridge.isTauri()) await bridge.deletePreset(id);
    setPresets((prev) => prev.filter((p) => p.id !== id));
  }, []);

  const restoreDefaultPresets = useCallback(async () => {
    if (!bridge.isTauri()) return;
    const next = await bridge.restoreDefaultPresets();
    setPresets(next);
    notify("Built-in presets restored", "safe");
  }, [notify]);

  const saveHeadphone = useCallback(async (hp: HeadphoneModel) => {
    if (bridge.isTauri()) await bridge.saveHeadphone(hp);
    setHeadphones((prev) => {
      const idx = prev.findIndex((h) => h.id === hp.id);
      return idx >= 0 ? prev.map((h) => (h.id === hp.id ? hp : h)) : [...prev, hp];
    });
  }, []);

  const deleteHeadphone = useCallback(async (id: string) => {
    if (bridge.isTauri()) await bridge.deleteHeadphone(id);
    setHeadphones((prev) => prev.filter((h) => h.id !== id));
  }, []);

  const saveTargetCurve = useCallback(async (t: TargetCurve) => {
    if (bridge.isTauri()) await bridge.saveTarget(t);
    setTargets((prev) => {
      const idx = prev.findIndex((item) => item.id === t.id);
      return idx >= 0 ? prev.map((item) => (item.id === t.id ? t : item)) : [...prev, t];
    });
  }, []);

  const saveDeviceBinding = useCallback(async (b: DeviceProfileBinding) => {
    if (bridge.isTauri()) await bridge.saveDeviceBinding(b);
    setDeviceBindings((prev) => {
      const idx = prev.findIndex((item) => item.deviceId === b.deviceId);
      return idx >= 0 ? prev.map((item) => (item.deviceId === b.deviceId ? b : item)) : [...prev, b];
    });
  }, []);

  const saveDashboardLayout = useCallback(async (layout: DashboardLayoutEntry) => {
    if (bridge.isTauri()) await bridge.saveDashboardLayout(layout);
    setDashboardLayouts((prev) => {
      const idx = prev.findIndex((l) => l.id === layout.id);
      return idx >= 0 ? prev.map((l) => (l.id === layout.id ? layout : l)) : [...prev, layout];
    });
  }, []);

  const deleteDashboardLayout = useCallback(async (id: string) => {
    if (bridge.isTauri()) await bridge.deleteDashboardLayout(id);
    setDashboardLayouts((prev) => prev.filter((l) => l.id !== id));
  }, []);

  const setSessionVol = useCallback(async (sessionId: string, scalar?: number, muted?: boolean) => {
    if (!bridge.isTauri()) return;
    await bridge.setSessionVolume(null, sessionId, scalar ?? null, muted ?? null);
    const updated = await bridge.listAudioSessions(null);
    setSessions(updated);
  }, []);

  const connectEqApo = useCallback(async () => {
    if (!bridge.isTauri()) return;
    try {
      const st = await bridge.connectEqApo(
        profileRef.current,
        null,
        sampleRateRef.current,
        auditionRef.current,
      );
      setEqApoStatus(st);
      notify("Connected Equalizer APO Live System-Wide Bridge (config.txt backed up)", "safe");
    } catch (e) {
      notify(String(e), "danger");
    }
  }, [notify]);

  const disconnectEqApo = useCallback(async () => {
    if (!bridge.isTauri()) return;
    try {
      const st = await bridge.disconnectEqApo();
      setEqApoStatus(st);
      notify("Disconnected Equalizer APO Bridge", "info");
    } catch (e) {
      notify(String(e), "danger");
    }
  }, [notify]);

  const launchEdgeCompanion = useCallback(
    async (override?: Partial<AppPreferences["edge"]>) => {
      if (!bridge.isTauri()) return;
      const cfg = { ...prefsRef.current.edge, ...(override || {}) };
      try {
        const st = await bridge.openEdgeWindow({
          monitorIndex: cfg.monitorIndex,
          borderless: cfg.borderless,
          alwaysOnTop: cfg.alwaysOnTop,
        });
        setEdgeStatus(st);
        notify("XENEON EDGE Companion active", "safe");
      } catch (e) {
        notify(String(e), "danger");
      }
    },
    [notify],
  );

  const closeEdgeCompanion = useCallback(async () => {
    if (!bridge.isTauri()) return;
    await bridge.closeEdgeWindow();
    setEdgeStatus((prev) => ({ ...prev, open: false }));
  }, []);

  const setSignalGenConfig = useCallback((cfg: TestSignalConfig) => {
    setSignalGenConfigState(cfg);
    if (bridge.isTauri()) {
      void bridge.signalGenUpdate(cfg).catch(() => {});
    }
  }, []);

  const startSignalGen = useCallback(
    async (outputDeviceId?: string | null) => {
      if (!bridge.isTauri()) return;
      try {
        const sr = await bridge.signalGenStart(
          outputDeviceId ?? null,
          signalGenConfig,
          profileRef.current,
        );
        setSignalGenRunning(true);
        notify(`Test signal running through live Rust DSP @ ${sr} Hz`, "safe");
      } catch (e) {
        notify(String(e), "danger");
      }
    },
    [signalGenConfig, notify],
  );

  const stopSignalGen = useCallback(async () => {
    if (!bridge.isTauri()) return;
    await bridge.signalGenStop();
    setSignalGenRunning(false);
    notify("Test signal stopped", "info");
  }, [notify]);

  return (
    <UzjamContext.Provider
      value={{
        nav,
        setNav,
        toast,
        notify,
        profile,
        updateProfile,
        replaceProfile,
        canUndo: undoCount > 0,
        canRedo: redoCount > 0,
        undo,
        redo,
        abSlot,
        levelMatchedCompare,
        setLevelMatchedCompare,
        switchAbSlot,
        copyAToB,
        auditionFilterId,
        setAuditionFilterId,
        analysis,
        presets,
        headphones,
        targets,
        deviceBindings,
        dashboardLayouts,
        preferences,
        updatePreferences,
        selectPreset,
        savePresetEntry,
        deletePresetEntry,
        restoreDefaultPresets,
        saveHeadphone,
        deleteHeadphone,
        saveTargetCurve,
        saveDeviceBinding,
        saveDashboardLayout,
        deleteDashboardLayout,
        inventory,
        audioStatus,
        directApoStatus,
        eqApoStatus,
        extensionStatus,
        masterVolume,
        sessions,
        mediaInfo,
        resources,
        manufacturerApps,
        monitors,
        edgeStatus,
        visualizer,
        chainTelemetry,
        meterSource,
        activeSampleRateHz,
        signalGenRunning,
        signalGenConfig,
        setSignalGenConfig,
        refreshHardware,
        setMasterVolume,
        switchDefaultOutput,
        setSessionVol,
        connectEqApo,
        disconnectEqApo,
        launchEdgeCompanion,
        closeEdgeCompanion,
        startSignalGen,
        stopSignalGen,
        toggleDspBypass,
      }}
    >
      {children}
    </UzjamContext.Provider>
  );
};

export function useUzjam() {
  const ctx = useContext(UzjamContext);
  if (!ctx) throw new Error("useUzjam must be used within UzjamProvider");
  return ctx;
}
