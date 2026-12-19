import {
  computeBrowserAnalysis,
  exportAutoEqText,
  parseAutoEqText,
  parseMeasurementText,
} from "../state/profileValidation";
import type {
  AppAudioSession,
  CurvePoint,
  DashboardLayoutEntry,
  DeviceProfileBinding,
  DirectAudioStatus,
  DspSelfTestReport,
  EdgeWindowStatus,
  EqualizerApoStatus,
  ExtensionBridgeStatus,
  FullDspAnalysis,
  FullVisualizerPayload,
  HeadphoneModel,
  ManufacturerSoftware,
  MasterVolumeState,
  MeasurementDataset,
  MediaSessionInfo,
  MonitorInfo,
  NativeAudioInventory,
  NativeAudioStatus,
  PresetEntry,
  ProcessResourceUsage,
  SmoothingMode,
  TargetCurve,
  TestSignalConfig,
  UzjamProfile,
  WorkspaceBundle,
} from "../types/uzjam";

declare global {
  interface Window {
    __TAURI__?: {
      core: {
        invoke: <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
      };
      event: {
        listen: <T>(
          event: string,
          handler: (event: { payload: T }) => void,
        ) => Promise<() => void>;
      };
    };
  }
}

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && Boolean(window.__TAURI__?.core?.invoke);
}

async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  if (!window.__TAURI__?.core?.invoke) {
    throw new Error(`Tauri command ${cmd} unavailable in browser preview mode.`);
  }
  return window.__TAURI__.core.invoke<T>(cmd, args);
}

export async function listenEvent<T>(
  eventName: string,
  handler: (payload: T) => void,
): Promise<() => void> {
  if (!window.__TAURI__?.event?.listen) {
    return () => {};
  }
  return window.__TAURI__.event.listen<T>(eventName, (ev) => handler(ev.payload));
}

export const bridge = {
  isTauri: isTauriRuntime,

  // Workspace SQLite DB
  loadWorkspace: () => invoke<WorkspaceBundle>("db_load_workspace"),
  savePreset: (preset: PresetEntry) => invoke<void>("db_save_preset", { preset }),
  deletePreset: (id: string) => invoke<void>("db_delete_preset", { id }),
  restoreDefaultPresets: () => invoke<PresetEntry[]>("db_restore_default_presets"),
  saveHeadphone: (headphone: HeadphoneModel) => invoke<void>("db_save_headphone", { headphone }),
  deleteHeadphone: (id: string) => invoke<void>("db_delete_headphone", { id }),
  saveTarget: (target: TargetCurve) => invoke<void>("db_save_target", { target }),
  saveDeviceBinding: (binding: DeviceProfileBinding) =>
    invoke<void>("db_save_device_binding", { binding }),
  saveDashboardLayout: (layout: DashboardLayoutEntry) =>
    invoke<void>("db_save_dashboard_layout", { layout }),
  deleteDashboardLayout: (id: string) => invoke<void>("db_delete_dashboard_layout", { id }),
  savePreferences: (preferences: Record<string, unknown>) =>
    invoke<void>("db_save_preferences", { preferences }),

  // DSP Analysis, AutoEQ & Self-Test (portable fallback via @uzjam/engine-client in browser)
  analyzeProfile: async (
    profile: UzjamProfile,
    sampleRateHz = 48000,
    pointCount = 260,
    auditionFilterId: string | null = null,
  ) => {
    if (!isTauriRuntime()) {
      return computeBrowserAnalysis(profile, sampleRateHz, pointCount, auditionFilterId);
    }
    const effectiveProfile: UzjamProfile = auditionFilterId
      ? {
          ...profile,
          dsp: {
            ...profile.dsp,
            chain: {
              ...profile.dsp.chain,
              graphicEq: { ...profile.dsp.chain.graphicEq, enabled: false },
            },
          },
          filters: profile.filters.map((f) => ({
            ...f,
            enabled: f.id === auditionFilterId && f.enabled,
          })),
        }
      : profile;
    return invoke<FullDspAnalysis>("dsp_analyze_profile", {
      profile: effectiveProfile,
      sampleRateHz,
      pointCount,
    });
  },
  parseAutoEq: async (text: string, name: string) => {
    if (!isTauriRuntime()) {
      return parseAutoEqText(text, name);
    }
    return invoke<UzjamProfile>("dsp_parse_autoeq", { text, name });
  },
  exportAutoEq: async (
    profile: UzjamProfile,
    deviceSelector?: string | null,
    sampleRateHz?: number | null,
    auditionFilterId?: string | null,
  ) => {
    if (!isTauriRuntime()) {
      const res = await computeBrowserAnalysis(
        profile,
        sampleRateHz ?? 48000,
        240,
        auditionFilterId ?? null,
      );
      return exportAutoEqText(
        profile,
        res.analysis.headroom.effectivePreampDb,
        res.analysis.headroom.smoothingFactor,
        auditionFilterId ?? null,
        deviceSelector ?? null,
      );
    }
    return invoke<string>("dsp_export_autoeq", {
      profile,
      sampleRateHz: sampleRateHz ?? null,
      auditionFilterId: auditionFilterId ?? null,
      deviceSelector: deviceSelector ?? null,
    });
  },
  parseMeasurement: async (text: string, sourceLabel: string) => {
    if (!isTauriRuntime()) {
      return parseMeasurementText(text, sourceLabel);
    }
    return invoke<MeasurementDataset>("dsp_parse_measurement", { text, sourceLabel });
  },
  smoothCurve: (points: CurvePoint[], mode: SmoothingMode) =>
    invoke<CurvePoint[]>("dsp_smooth_curve", { points, mode }),
  loadConvolutionWav: (filePath: string) =>
    invoke<[number[], number[], number]>("dsp_load_convolution_wav", { filePath }),
  runDspSelfTest: () => invoke<DspSelfTestReport>("dsp_self_test"),

  // Live Visualizer & Signal Generator
  visualizerSnapshot: () => invoke<FullVisualizerPayload>("visualizer_snapshot"),
  visualizerSetDevice: (deviceId: string | null) =>
    invoke<void>("visualizer_set_device", { deviceId }),
  visualizerResetLoudness: () => invoke<void>("visualizer_reset_loudness"),
  signalGenStart: (
    outputDeviceId: string | null,
    config: TestSignalConfig,
    profile: UzjamProfile,
  ) => invoke<number>("signal_gen_start", { outputDeviceId, config, profile }),
  signalGenUpdate: (config: TestSignalConfig) => invoke<boolean>("signal_gen_update", { config }),
  signalGenStop: () => invoke<void>("signal_gen_stop"),

  // Native WASAPI routing & Extension Bridge
  getAudioDevices: () => invoke<NativeAudioInventory>("native_audio_devices"),
  getAudioStatus: () => invoke<NativeAudioStatus>("native_audio_status"),
  startAudioRoute: (request: {
    sourceDeviceId: string;
    outputDeviceId: string;
    preferredBufferFrames: number;
    profile: UzjamProfile;
  }) => invoke<NativeAudioStatus>("native_audio_start", { request }),
  stopAudioRoute: () => invoke<NativeAudioStatus>("native_audio_stop"),
  recoverAudioRoute: () => invoke<NativeAudioStatus>("native_audio_recover"),
  updateAudioProfile: (profile: UzjamProfile, auditionFilterId?: string | null) =>
    invoke<NativeAudioStatus>("native_audio_update_profile", {
      profile,
      auditionFilterId: auditionFilterId ?? null,
    }),
  getExtensionBridgeStatus: () => invoke<ExtensionBridgeStatus>("native_extension_bridge_status"),
  startExtensionAudio: (request: {
    outputDeviceId: string;
    preferredBufferFrames: number;
    profile: UzjamProfile;
  }) => invoke<NativeAudioStatus>("native_extension_audio_start", { request }),
  stopExtensionAudio: () => invoke<NativeAudioStatus>("native_extension_audio_stop"),
  getDirectApoStatus: (outputDeviceId?: string | null) =>
    invoke<DirectAudioStatus>("native_direct_audio_status", {
      outputDeviceId: outputDeviceId ?? null,
    }),
  applyDirectApo: (
    profile: UzjamProfile,
    outputDeviceId?: string | null,
    previousOutputDeviceId?: string | null,
  ) =>
    invoke<DirectAudioStatus>("native_direct_audio_apply", {
      profile,
      outputDeviceId: outputDeviceId ?? null,
      previousOutputDeviceId: previousOutputDeviceId ?? null,
    }),

  // Equalizer APO Live System-Wide Bridge
  getEqApoStatus: () => invoke<EqualizerApoStatus>("eq_apo_status"),
  connectEqApo: (
    profile: UzjamProfile,
    deviceSelector?: string | null,
    sampleRateHz?: number | null,
    auditionFilterId?: string | null,
  ) =>
    invoke<EqualizerApoStatus>("eq_apo_connect", {
      profile,
      sampleRateHz: sampleRateHz ?? null,
      auditionFilterId: auditionFilterId ?? null,
      deviceSelector: deviceSelector ?? null,
    }),
  syncEqApo: (
    profile: UzjamProfile,
    deviceSelector?: string | null,
    sampleRateHz?: number | null,
    auditionFilterId?: string | null,
  ) =>
    invoke<EqualizerApoStatus>("eq_apo_sync", {
      profile,
      sampleRateHz: sampleRateHz ?? null,
      auditionFilterId: auditionFilterId ?? null,
      deviceSelector: deviceSelector ?? null,
    }),
  disconnectEqApo: () => invoke<EqualizerApoStatus>("eq_apo_disconnect"),

  // Windows Core Audio Mixer, Master Vol, Default Device, Media, Resources, Autostart
  getMasterVolume: (deviceId?: string | null) =>
    invoke<MasterVolumeState>("win_get_master_volume", { deviceId: deviceId ?? null }),
  setMasterVolume: (
    deviceId: string | null,
    volumeScalar?: number | null,
    muted?: boolean | null,
  ) =>
    invoke<MasterVolumeState>("win_set_master_volume", {
      deviceId,
      volumeScalar: volumeScalar ?? null,
      muted: muted ?? null,
    }),
  setDefaultDevice: (deviceId: string) => invoke<void>("win_set_default_device", { deviceId }),
  listAudioSessions: (deviceId?: string | null) =>
    invoke<AppAudioSession[]>("win_list_audio_sessions", { deviceId: deviceId ?? null }),
  setSessionVolume: (
    deviceId: string | null,
    sessionId: string,
    volumeScalar?: number | null,
    muted?: boolean | null,
  ) =>
    invoke<void>("win_set_session_volume", {
      deviceId,
      sessionId,
      volumeScalar: volumeScalar ?? null,
      muted: muted ?? null,
    }),
  getMediaInfo: () => invoke<MediaSessionInfo>("win_get_media_info"),
  sendMediaCommand: (action: "play_pause" | "next" | "previous") =>
    invoke<void>("win_send_media_command", { action }),
  getProcessResources: () => invoke<ProcessResourceUsage>("win_get_process_resources"),
  detectManufacturerApps: () => invoke<ManufacturerSoftware[]>("win_detect_manufacturer_apps"),
  launchExternalApp: (path: string) => invoke<void>("win_launch_external_app", { path }),
  getAutostart: () => invoke<boolean>("win_get_autostart"),
  setAutostart: (enabled: boolean) => invoke<boolean>("win_set_autostart", { enabled }),
  setMinimizeToTray: (enabled: boolean) => invoke<void>("set_minimize_to_tray", { enabled }),

  // Corsair XENEON EDGE Companion Window & Real-Time Sync
  listMonitors: () => invoke<MonitorInfo[]>("list_monitors"),
  getEdgeStatus: () => invoke<EdgeWindowStatus>("get_edge_window_status"),
  openEdgeWindow: (request: {
    monitorIndex: number | null;
    borderless: boolean;
    alwaysOnTop: boolean;
  }) => invoke<EdgeWindowStatus>("open_edge_window", { request }),
  closeEdgeWindow: () => invoke<void>("close_edge_window"),
  broadcastSyncState: (payload: Record<string, unknown>) =>
    invoke<void>("broadcast_sync_state", { payload }),
  getLatestSyncState: () => invoke<Record<string, unknown>>("get_latest_sync_state"),
  sendEdgeAction: (action: Record<string, unknown>) =>
    invoke<void>("send_edge_action", { action }),
};
