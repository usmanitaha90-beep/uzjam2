export type FilterKind =
  | "peak"
  | "lowShelf"
  | "highShelf"
  | "lowPass"
  | "highPass"
  | "notch"
  | "bandPass"
  | "allPass";

export type ChannelMode = "stereo" | "left" | "right";
export type HeadroomMode = "auto" | "manual" | "off";
export type ClippingPolicy = "auto" | "smooth" | "curve" | "allowClipping";
export type SmoothingMode = "none" | "oct24" | "oct12" | "oct6" | "oct3";

export type DspModuleId =
  | "preamp"
  | "graphicEq"
  | "parametricEq"
  | "bassEnhancer"
  | "crossfeed"
  | "stereoWidth"
  | "loudnessCompensation"
  | "compressor"
  | "convolution"
  | "channelRouting"
  | "limiter";

export interface EqFilter {
  id: string;
  enabled: boolean;
  kind: FilterKind;
  frequencyHz: number;
  gainDb: number;
  q: number;
  channel: ChannelMode;
  slopeDbPerOct?: number | null;
}

export interface GraphicEqConfig {
  enabled: boolean;
  bandsDb: number[]; // 10 ISO bands
  subBassDb: number;
  punchDb: number;
  warmthDb: number;
  vocalFocusDb: number;
  trebleEnergyDb: number;
  airDb: number;
}

export interface BassEnhancerConfig {
  enabled: boolean;
  frequencyHz: number;
  gainDb: number;
  harmonicsMix: number;
  tightness: number;
}

export interface CrossfeedConfig {
  enabled: boolean;
  cutoffHz: number;
  feedDb: number;
  preset: string;
}

export interface StereoWidthConfig {
  enabled: boolean;
  width: number;
}

export interface LoudnessCompConfig {
  enabled: boolean;
  referenceSplDb: number;
  listeningSplDb: number;
  strength: number;
}

export interface CompressorConfig {
  enabled: boolean;
  thresholdDb: number;
  ratio: number;
  attackMs: number;
  releaseMs: number;
  kneeDb: number;
  makeupGainDb: number;
}

export interface ConvolutionConfig {
  enabled: boolean;
  irName?: string | null;
  irPath?: string | null;
  dryWet: number;
  gainDb: number;
  impulseLeft?: number[] | null;
  impulseRight?: number[] | null;
}

export interface ChannelRoutingConfig {
  enabled: boolean;
  balance: number;
  leftDelayMs: number;
  rightDelayMs: number;
  mono: boolean;
  swapLr: boolean;
}

export interface DspChainConfig {
  moduleOrder: DspModuleId[];
  graphicEq: GraphicEqConfig;
  bassEnhancer: BassEnhancerConfig;
  crossfeed: CrossfeedConfig;
  stereoWidth: StereoWidthConfig;
  loudnessCompensation: LoudnessCompConfig;
  compressor: CompressorConfig;
  convolution: ConvolutionConfig;
  channelRouting: ChannelRoutingConfig;
}

export interface DspSettings {
  enabled: boolean;
  preampDb: number;
  manualHeadroomDb: number;
  headroomMode: HeadroomMode;
  safetyMarginDb: number;
  clippingPolicy: ClippingPolicy;
  limiterEnabled: boolean;
  bankLayout?: 10 | 15 | 30 | null;
  chain: DspChainConfig;
}

export interface UzjamProfile {
  schemaVersion: 1;
  id: string;
  name: string;
  filters: EqFilter[];
  dsp: DspSettings;
  target?: { id: string; name: string; correctionStrength: number } | null;
  deviceBinding?: { headphoneId?: string | null; outputDeviceId?: string | null } | null;
  metadata: {
    createdAtUtc: string;
    modifiedAtUtc: string;
    source?: string | null;
  };
}

export interface FrequencyResponsePoint {
  frequencyHz: number;
  magnitudeDb: number;
}

export interface CurvePoint {
  frequencyHz: number;
  db: number;
}

export interface HeadroomAnalysis {
  maximumEqGainDb: number;
  requestedCurvePeakDb: number;
  effectiveCurvePeakDb: number;
  requiredHeadroomDb: number;
  appliedHeadroomDb: number;
  effectivePreampDb: number;
  effectivePreampLinear: number;
  remainingMarginDb: number;
  predictedOverDb: number;
  smoothingFactor: number;
  safetyMarginDb: number;
}

export interface EngineAnalysis {
  sampleRateHz: number;
  requestedResponse: {
    left: FrequencyResponsePoint[];
    right: FrequencyResponsePoint[];
    stereo: FrequencyResponsePoint[];
  };
  effectiveResponse: {
    left: FrequencyResponsePoint[];
    right: FrequencyResponsePoint[];
    stereo: FrequencyResponsePoint[];
  };
  headroom: HeadroomAnalysis;
  effectiveFilters: { id: string; gainDb: number }[];
}

export interface IndividualFilterCurve {
  id: string;
  points: CurvePoint[];
}

export interface FullDspAnalysis {
  analysis: EngineAnalysis;
  individualCurves: IndividualFilterCurve[];
}

export interface VisualizerSnapshot {
  available: boolean;
  sampleRateHz: number;
  peakDbfs: [number, number];
  truePeakDbfs?: [number, number];
  rmsDbfs: [number, number];
  vuDb: [number, number];
  lufsMomentary: number;
  lufsShortTerm: number;
  lufsIntegrated: number;
  phaseCorrelation: number;
  stereoBalance: number;
  clippedSamples: number;
  spectrumDbfs: number[];
  waveformLeft: number[];
  waveformRight: number[];
}

export interface DspChainTelemetry {
  inputPeakDbfs: [number, number];
  outputPeakDbfs: [number, number];
  compressorGrDb: number;
  limiterGrDb: number;
  latencyFrames: number;
}

export type MeterSourceId = "dsp-route" | "signal-generator" | "loopback-monitor" | "browser-audio" | "idle";

export interface FullVisualizerPayload {
  visualizer: VisualizerSnapshot;
  chain: DspChainTelemetry;
  signalGenRunning: boolean;
  meterSource: MeterSourceId;
  activeSampleRateHz: number;
}

export type DeviceTransport =
  | "usb"
  | "bluetooth"
  | "builtIn"
  | "virtual"
  | "hdmi"
  | "network"
  | "unknown";

export interface AudioDevice {
  id: string;
  name: string;
  manufacturer?: string | null;
  transport: DeviceTransport;
  isDefault: boolean;
  maxChannels: number;
  supportedSampleRates: number[];
  supportedBitDepths: number[];
}

export interface AudioSource extends AudioDevice {
  kind: "input" | "systemLoopback" | "externalStream";
}

export interface NativeAudioInventory {
  backend: string;
  inputDevices: AudioSource[];
  outputDevices: AudioDevice[];
  defaultInputId?: string | null;
  defaultOutputId?: string | null;
  recommendedInputId?: string | null;
  capabilities: Record<string, string>;
}

export interface NativeAudioStatus {
  available: boolean;
  running: boolean;
  state: string;
  backend: string;
  statusDetail: string;
  sourceDeviceId?: string | null;
  outputDeviceId?: string | null;
  sampleRateHz: number;
  channels: number;
  sampleFormat: string;
  bufferFrames: number;
  estimatedLatencyMs: number;
  queueFillFrames: number;
  queueCapacityFrames: number;
  clockAdjustments: number;
  xruns: number;
  droppedFrames: number;
  underrunFrames: number;
  discontinuities: number;
  clippedSamples: number;
  inputPeakDbfs: number;
  outputPeakDbfs: number;
  outputRmsDbfs: [number, number];
  outputChannelPeakDbfs: [number, number];
  spectrumDbfs: number[];
  monitorAvailable: boolean;
  lastError?: string | null;
}

export interface DirectAudioStatus {
  supported: boolean;
  installed: boolean;
  active: boolean;
  configured: boolean;
  runtimeVerified: boolean;
  outputDeviceId?: string | null;
  unsupportedModules: string[];
  statusDetail: string;
  lastError?: string | null;
}

export interface EqualizerApoStatus {
  installed: boolean;
  linked: boolean;
  runtimeVerified: boolean;
  backupExists: boolean;
  configDir?: string | null;
  configPath?: string | null;
  activeFilePath?: string | null;
  unsupportedModules: string[];
  statusDetail: string;
  lastError?: string | null;
}

export interface ExtensionBridgeStatus {
  available: boolean;
  protocol: number;
  port: number;
  pairingCode: string;
  connected: boolean;
  streaming: boolean;
  tabTitle?: string | null;
  browser?: string | null;
  sampleRateHz: number;
  channels: number;
  lastPacketAtMs: number;
  lastError?: string | null;
}

export interface MasterVolumeState {
  deviceId?: string | null;
  volumeScalar: number;
  muted: boolean;
  available: boolean;
}

export interface AppAudioSession {
  sessionId: string;
  pid: number;
  appName: string;
  processName: string;
  executablePath?: string | null;
  volumeScalar: number;
  muted: boolean;
  peakLevel: number;
  state: "active" | "inactive" | "expired" | string;
  isSystemSounds: boolean;
}

export interface MediaSessionInfo {
  available: boolean;
  title: string;
  artist: string;
  album: string;
  sourceApp: string;
  status: string;
  playing: boolean;
}

export interface ProcessResourceUsage {
  cpuPercent: number;
  memoryMb: number;
  privateMb: number;
}

export interface ManufacturerSoftware {
  id: string;
  name: string;
  vendor: string;
  executablePath: string;
  installed: boolean;
}

export interface MeasurementDataset {
  sourceLabel: string;
  importedAtUtc: string;
  rig?: string | null;
  points: CurvePoint[];
}

export interface TargetCurve {
  id: string;
  name: string;
  category: string;
  description: string;
  source: string;
  isCustom: boolean;
  points: CurvePoint[];
}

export interface HeadphoneModel {
  id: string;
  brand: string;
  model: string;
  formFactor: string;
  driverType: string;
  impedanceOhms?: number | null;
  notes: string;
  measurement?: MeasurementDataset | null;
  linkedOutputDeviceId?: string | null;
  preferredTargetId: string;
  presetIds: string[];
  activePresetId?: string | null;
}

export interface PresetEntry {
  id: string;
  name: string;
  category: string;
  description: string;
  isBuiltin: boolean;
  isFavorite: boolean;
  profile: UzjamProfile;
}

export interface DeviceProfileBinding {
  deviceId: string;
  deviceName: string;
  headphoneId?: string | null;
  presetId?: string | null;
  autoRestore: boolean;
  manufacturerAppPath?: string | null;
}

export interface DashboardWidgetConfig {
  id: string;
  title: string;
  visible: boolean;
  span: 1 | 2 | 3;
}

export interface DashboardLayoutEntry {
  id: string;
  name: string;
  widgetsJson: DashboardWidgetConfig[];
}

export interface MonitorInfo {
  index: number;
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
  scaleFactor: number;
  isPrimary: boolean;
  isXeneonEdge: boolean;
}

export interface EdgeWindowStatus {
  open: boolean;
  monitorIndex?: number | null;
  xeneonDetected: boolean;
}

export interface DspSelfTestReport {
  passedAll: boolean;
  durationMs: number;
  items: {
    name: string;
    passed: boolean;
    measured: string;
    expected: string;
  }[];
}

export type ThemeId =
  | "reference-studio"
  | "analog-heritage"
  | "cyber"
  | "minimal"
  | "light-studio"
  | "oled-black";

export type VisualizerModeId =
  | "classic-vu"
  | "dual-mono-vu"
  | "vintage-amp"
  | "digital-peak"
  | "led-spectrum"
  | "pro-spectrum"
  | "oscilloscope"
  | "waterfall"
  | "circular"
  | "phase-correlation"
  | "lissajous"
  | "waveform"
  | "loudness"
  | "minimal-ambient";

export type EdgeLayoutId = "hybrid" | "spectrum" | "dual-vu";

export interface VisualizerConfig {
  mode: VisualizerModeId;
  sensitivityDb: number;
  attackMs: number;
  releaseMs: number;
  peakHold: boolean;
  peakHoldMs: number;
  colorScheme: "studio-blue" | "amber-warm" | "emerald-broadcast" | "cyber-rgb" | "monochrome";
  freqRange: "full" | "sub" | "mid" | "high";
  smoothing: number; // 0..0.92
  animationSpeed: number; // 0.5..2.0
  refreshRate: 60 | 30 | 15;
  background: "dark-grid" | "matte-black" | "brushed-metal" | "transparent";
}

export interface EdgePreferences {
  monitorIndex: number | null;
  layout: EdgeLayoutId;
  theme: ThemeId;
  borderless: boolean;
  alwaysOnTop: boolean;
  autoRestore: boolean;
  brightness: number; // 20..100
  animationIntensity: "off" | "low" | "normal" | "vivid";
  widgets: {
    vuMeters: boolean;
    spectrum: boolean;
    nowPlaying: boolean;
    presets: boolean;
    volume: boolean;
    deviceSwitch: boolean;
  };
}

export interface AppPreferences {
  theme: ThemeId;
  customAccent: string;
  meterStyle: "studio-blue" | "amber-warm" | "emerald-broadcast" | "cyber-rgb" | "monochrome";
  graphColor: string;
  density: "compact" | "comfortable" | "touch";
  uiScale: number; // 0.85 .. 1.3
  fpsCap: 60 | 30 | 15;
  minimizeToTray: boolean;
  startWithWindows: boolean;
  firstRunCompleted: boolean;
  activeHeadphoneId: string | null;
  activePresetId: string | null;
  activeDashboardLayoutId: string;
  dashboardWidgets: DashboardWidgetConfig[];
  visualizer: VisualizerConfig;
  edge: EdgePreferences;
}

export interface WorkspaceBundle {
  presets: PresetEntry[];
  headphones: HeadphoneModel[];
  targets: TargetCurve[];
  deviceBindings: DeviceProfileBinding[];
  dashboardLayouts: DashboardLayoutEntry[];
  preferences: Partial<AppPreferences>;
}

export type TestSignalKind =
  | "silence"
  | "sine"
  | "logSweep"
  | "whiteNoise"
  | "pinkNoise"
  | "stereoTest";

export interface TestSignalConfig {
  kind: TestSignalKind;
  frequencyHz: number;
  levelDbfs: number;
  sweepDurationSecs: number;
}

export type NavSection =
  | "dashboard"
  | "equalizer"
  | "dsp-rack"
  | "visualizers"
  | "library"
  | "headphones"
  | "devices"
  | "mixer"
  | "presets"
  | "settings";

export interface LocalLibraryTrack {
  id: string;
  fileName: string;
  sizeBytes: number;
  lastModified: number;
  mimeType: string;
  title: string;
  artist: string;
  album: string;
  durationSec: number | null;
  artworkDataUrl?: string | null;
  playable: boolean;
  needsReconnect: boolean;
  lastError?: string | null;
}

export interface BrowserPlaybackState {
  source: "none" | "file" | "tab-capture" | "signal-generator";
  playing: boolean;
  currentTrackId: string | null;
  currentTimeSec: number;
  durationSec: number;
  volume: number;
  limiterWorkletLoaded: boolean;
  limiterActive: boolean;
  sampleRateHz: number;
  tabCaptureLabel: string | null;
  lastError: string | null;
}

export interface WorkspaceRecoveryNotice {
  source: "primary" | "pending" | "backup" | "defaults";
  recovered: boolean;
  message?: string;
}

export type AdvancedBankLayout = 10 | 15 | 30;

export const GRAPHIC_EQ_FREQUENCIES = [
  31.5, 63, 125, 250, 500, 1000, 2000, 4000, 8000, 16000,
] as const;

export const BASIC_TONE_CONTROLS = [
  { key: "subBassDb", label: "SUB-BASS", region: "Below 60 Hz", detail: "Weight below 60 Hz (Low-shelf @ 55 Hz)" },
  { key: "punchDb", label: "PUNCH", region: "80–140 Hz", detail: "Impact around 80–140 Hz (Peak @ 106 Hz)" },
  { key: "warmthDb", label: "WARMTH", region: "150–350 Hz", detail: "Body around 150–350 Hz (Peak @ 230 Hz)" },
  { key: "vocalFocusDb", label: "VOCAL FOCUS", region: "1.5–3.5 kHz", detail: "Presence around 1.5–3.5 kHz (Peak @ 2.3 kHz)" },
  { key: "trebleEnergyDb", label: "TREBLE ENERGY", region: "5–8 kHz", detail: "Brightness around 5–8 kHz (Peak @ 6.3 kHz)" },
  { key: "airDb", label: "AIR", region: "Above 10 kHz", detail: "Openness above 10 kHz (High-shelf @ 10.5 kHz)" },
] as const;

export const DEFAULT_DASHBOARD_WIDGETS: DashboardWidgetConfig[] = [
  { id: "live-spectrum", title: "Live Mastering EQ & FFT Spectrum", visible: true, span: 2 },
  { id: "channel-meters", title: "Dual Backlit Analog VU Meters", visible: true, span: 1 },
  { id: "now-playing", title: "Now Playing, Output & Sessions", visible: true, span: 1 },
  { id: "headroom-clip", title: "Radial Audio Telemetry & Headroom", visible: true, span: 1 },
  { id: "headphone-preset", title: "Preset & DSP Macro Touch Pads", visible: true, span: 1 },
  { id: "master-output", title: "Standalone Output & Volume Knob", visible: false, span: 1 },
  { id: "eq-status", title: "Standalone EQ & DSP Chain Status", visible: false, span: 1 },
  { id: "system-perf", title: "Standalone Input, Latency & Resources", visible: false, span: 1 },
];

export const DEFAULT_PREFERENCES: AppPreferences = {
  theme: "light-studio",
  customAccent: "",
  meterStyle: "amber-warm",
  graphColor: "",
  density: "comfortable",
  uiScale: 1,
  fpsCap: 60,
  minimizeToTray: false,
  startWithWindows: false,
  firstRunCompleted: false,
  activeHeadphoneId: "hp-hifiman-edition-xs",
  activePresetId: "builtin-reference",
  activeDashboardLayoutId: "default",
  dashboardWidgets: DEFAULT_DASHBOARD_WIDGETS,
  visualizer: {
    mode: "classic-vu",
    sensitivityDb: 0,
    attackMs: 12,
    releaseMs: 180,
    peakHold: true,
    peakHoldMs: 1400,
    colorScheme: "amber-warm",
    freqRange: "full",
    smoothing: 0.65,
    animationSpeed: 1,
    refreshRate: 60,
    background: "dark-grid",
  },
  edge: {
    monitorIndex: null,
    layout: "hybrid",
    theme: "analog-heritage",
    borderless: true,
    alwaysOnTop: false,
    autoRestore: false,
    brightness: 100,
    animationIntensity: "normal",
    widgets: {
      vuMeters: true,
      spectrum: true,
      nowPlaying: true,
      presets: true,
      volume: true,
      deviceSwitch: true,
    },
  },
};
