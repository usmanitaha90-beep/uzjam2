import {
  BASIC_TONE_SPECS,
  BrowserUzjamEngineClient,
  expandGraphicEqFilters,
  filterCascadeStages,
  filterMagnitudeDb,
  validateAndCloneProfile,
} from "@uzjam/engine-client";
import type { UzjamProfile as ContractProfile } from "@uzjam/contract";
import type {
  AdvancedBankLayout,
  AppPreferences,
  ClippingPolicy,
  CurvePoint,
  DspChainConfig,
  DspModuleId,
  EqFilter,
  FilterKind,
  FullDspAnalysis,
  GraphicEqConfig,
  HeadroomMode,
  LocalLibraryTrack,
  MeasurementDataset,
  UzjamProfile,
  WorkspaceBundle,
  WorkspaceRecoveryNotice,
} from "../types/uzjam";

export const DEFAULT_MODULE_ORDER: DspModuleId[] = [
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
];

export const ADVANCED_BANK_FREQUENCIES: Record<AdvancedBankLayout, readonly number[]> = {
  10: [31.5, 63, 125, 250, 500, 1000, 2000, 4000, 8000, 16000],
  15: [25, 40, 63, 100, 160, 250, 400, 630, 1000, 1600, 2500, 4000, 6300, 10000, 16000],
  30: [
    25, 31.5, 40, 50, 63, 80, 100, 125, 160, 200, 250, 315, 400, 500, 630, 800, 1000, 1250,
    1600, 2000, 2500, 3150, 4000, 5000, 6300, 8000, 10000, 12500, 16000, 20000,
  ],
};

export const BANK_DEFAULT_Q: Record<AdvancedBankLayout, number> = {
  10: 1.41,
  15: 2.15,
  30: 4.32,
};

export function createDefaultGraphicEq(): GraphicEqConfig {
  return {
    enabled: false,
    bandsDb: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    subBassDb: 0,
    punchDb: 0,
    warmthDb: 0,
    vocalFocusDb: 0,
    trebleEnergyDb: 0,
    airDb: 0,
  };
}

export function createDefaultChain(): DspChainConfig {
  return {
    moduleOrder: [...DEFAULT_MODULE_ORDER],
    graphicEq: createDefaultGraphicEq(),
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
    convolution: {
      enabled: false,
      irName: null,
      irPath: null,
      dryWet: 1,
      gainDb: 0,
      impulseLeft: null,
      impulseRight: null,
    },
    channelRouting: {
      enabled: false,
      balance: 0,
      leftDelayMs: 0,
      rightDelayMs: 0,
      mono: false,
      swapLr: false,
    },
  };
}

export function createDefaultProfile(): UzjamProfile {
  const now = new Date().toISOString();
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
      chain: createDefaultChain(),
    },
    target: null,
    deviceBinding: null,
    metadata: {
      createdAtUtc: now,
      modifiedAtUtc: now,
      source: "uzjam-2.0",
    },
  };
}

/**
 * Infers an explicit 10/15/30 bank layout from stored dsp.bankLayout or existing filters.
 */
export function inferBankLayout(profile: UzjamProfile): AdvancedBankLayout {
  const explicit = profile.dsp.bankLayout;
  if (explicit === 10 || explicit === 15 || explicit === 30) {
    return explicit;
  }
  if (profile.filters.length === 30) return 30;
  if (profile.filters.length === 15) return 15;
  return 10;
}

/**
 * Generates an explicit 10-band, 15-band, or 30-band filter bank matching ISO centers.
 */
export function createBankFilters(layout: AdvancedBankLayout): EqFilter[] {
  const freqs = ADVANCED_BANK_FREQUENCIES[layout];
  const q = BANK_DEFAULT_Q[layout];
  return freqs.map((freq, idx) => ({
    id: `bank${layout}-${idx + 1}`,
    enabled: true,
    kind: "peak",
    frequencyHz: freq,
    gainDb: 0,
    q,
    channel: "stereo",
    slopeDbPerOct: null,
  }));
}

/**
 * Applies canonical clipping-policy invariants across both Basic and Advanced modes:
 * - Auto -> headroomMode="auto", clippingPolicy="auto"
 * - Smooth -> headroomMode="manual", clippingPolicy="smooth"
 * - Curve -> headroomMode="manual", clippingPolicy="curve"
 * - Allow clipping -> headroomMode="off", clippingPolicy="allowClipping", limiterEnabled=false
 */
export function applyClippingPolicy(
  profile: UzjamProfile,
  policy: ClippingPolicy,
): UzjamProfile {
  const next: UzjamProfile = JSON.parse(JSON.stringify(profile));
  next.dsp.clippingPolicy = policy;
  if (policy === "allowClipping") {
    next.dsp.headroomMode = "off";
    next.dsp.limiterEnabled = false;
  } else if (policy === "auto") {
    next.dsp.headroomMode = "auto";
  } else {
    next.dsp.headroomMode = "manual";
  }
  return next;
}

/**
 * Updates limiter state cleanly: if the user enables the limiter while Allow Clipping
 * was active, transition policy to "curve" (manual headroom at 0 dB) so the UI never
 * falsely claims unprotected Allow Clipping while actively limiting.
 */
export function applyLimiterToggle(
  profile: UzjamProfile,
  enabled: boolean,
): { profile: UzjamProfile; policyUpdated: boolean } {
  const next: UzjamProfile = JSON.parse(JSON.stringify(profile));
  next.dsp.limiterEnabled = enabled;
  let policyUpdated = false;
  if (enabled && (next.dsp.clippingPolicy === "allowClipping" || next.dsp.headroomMode === "off")) {
    next.dsp.clippingPolicy = "curve";
    next.dsp.headroomMode = "manual";
    next.dsp.manualHeadroomDb = 0;
    policyUpdated = true;
  }
  return { profile: next, policyUpdated };
}

/**
 * Validates any raw profile JSON through the canonical `@uzjam/engine-client` validator
 * and normalizes/migrates legacy v1 profiles without `dsp.chain` into a full UZjam 2.0
 * `UzjamProfile` without losing filter kinds, order, channels, bypass state, exact numeric
 * values, `bankLayout`, `target`, `deviceBinding`, or `metadata`.
 */
export function normalizeAndValidateProfile(raw: unknown): UzjamProfile {
  const validated = validateAndCloneProfile(raw as ContractProfile);
  const defaults = createDefaultChain();
  const rawChain = validated.dsp.chain;

  const mergedOrder: DspModuleId[] = rawChain?.moduleOrder?.length
    ? [
        ...rawChain.moduleOrder,
        ...DEFAULT_MODULE_ORDER.filter((m) => !rawChain.moduleOrder!.includes(m)),
      ]
    : [...DEFAULT_MODULE_ORDER];

  const normalizedChain: DspChainConfig = {
    moduleOrder: mergedOrder,
    graphicEq: {
      ...defaults.graphicEq,
      ...(rawChain?.graphicEq ?? {}),
      bandsDb:
        rawChain?.graphicEq?.bandsDb?.length === 10
          ? [...rawChain.graphicEq.bandsDb]
          : [...defaults.graphicEq.bandsDb],
    },
    bassEnhancer: { ...defaults.bassEnhancer, ...(rawChain?.bassEnhancer ?? {}) },
    crossfeed: { ...defaults.crossfeed, ...(rawChain?.crossfeed ?? {}) },
    stereoWidth: { ...defaults.stereoWidth, ...(rawChain?.stereoWidth ?? {}) },
    loudnessCompensation: {
      ...defaults.loudnessCompensation,
      ...(rawChain?.loudnessCompensation ?? {}),
    },
    compressor: { ...defaults.compressor, ...(rawChain?.compressor ?? {}) },
    convolution: { ...defaults.convolution, ...(rawChain?.convolution ?? {}) },
    channelRouting: { ...defaults.channelRouting, ...(rawChain?.channelRouting ?? {}) },
  };

  const bankLayout: AdvancedBankLayout | null | undefined =
    validated.dsp.bankLayout === 10 ||
    validated.dsp.bankLayout === 15 ||
    validated.dsp.bankLayout === 30
      ? validated.dsp.bankLayout
      : validated.dsp.bankLayout === null
        ? null
        : undefined;

  return {
    schemaVersion: 1,
    id: validated.id,
    name: validated.name,
    filters: validated.filters.map((f) => ({
      ...f,
      slopeDbPerOct: f.slopeDbPerOct ?? null,
    })),
    dsp: {
      enabled: validated.dsp.enabled,
      preampDb: validated.dsp.preampDb,
      manualHeadroomDb: validated.dsp.manualHeadroomDb,
      headroomMode: validated.dsp.headroomMode as HeadroomMode,
      safetyMarginDb: validated.dsp.safetyMarginDb,
      clippingPolicy: validated.dsp.clippingPolicy as ClippingPolicy,
      limiterEnabled: validated.dsp.limiterEnabled,
      ...(bankLayout !== undefined ? { bankLayout } : {}),
      chain: normalizedChain,
    },
    target: validated.target ?? null,
    deviceBinding: validated.deviceBinding ?? null,
    metadata: {
      createdAtUtc: validated.metadata.createdAtUtc,
      modifiedAtUtc: validated.metadata.modifiedAtUtc,
      source: validated.metadata.source ?? null,
    },
  };
}

/**
 * Parses and strictly validates an imported JSON preset file (supports raw canonical
 * `UzjamProfile`, `{ profile: UzjamProfile }` PresetEntry, and `{ format: "uzjam-preset", profile }`).
 * Always throws before mutating state or writing storage if anything is malformed.
 */
export function parseAndValidateImportedProfileJson(rawText: string): UzjamProfile {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error("Invalid JSON file: could not parse preset contents.");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Invalid preset JSON: expected an object.");
  }
  const obj = parsed as Record<string, unknown>;
  if ("format" in obj && obj.format === "uzjam-preset") {
    if (obj.formatVersion !== 1) {
      throw new Error("Unsupported UZjam preset envelope version.");
    }
    return normalizeAndValidateProfile(obj.profile);
  }
  if ("profile" in obj && obj.profile && typeof obj.profile === "object") {
    return normalizeAndValidateProfile(obj.profile);
  }
  return normalizeAndValidateProfile(obj);
}

/**
 * Computes complete response & headroom analysis using the shared `@uzjam/engine-client`
 * (`BrowserUzjamEngineClient`), guaranteeing zero duplicated filter math in React.
 */
export async function computeBrowserAnalysis(
  profile: UzjamProfile,
  sampleRateHz = 48000,
  pointCount = 240,
  auditionFilterId: string | null = null,
): Promise<FullDspAnalysis> {
  const sr = Math.min(384000, Math.max(8000, Number.isFinite(sampleRateHz) ? sampleRateHz : 48000));
  const pts = Math.min(1024, Math.max(32, Math.round(pointCount)));
  const client = new BrowserUzjamEngineClient(profile as unknown as ContractProfile);
  const analysis = await client.analyze({
    sampleRateHz: sr,
    pointCount: pts,
    auditionFilterId,
  });

  const freqs = analysis.effectiveResponse.stereo.map((p) => p.frequencyHz);
  const factor = analysis.headroom.smoothingFactor;
  const individualCurves = profile.filters.map((filter) => {
    const active =
      profile.dsp.enabled &&
      filter.enabled &&
      (auditionFilterId === null || filter.id === auditionFilterId);
    const effGain = filter.gainDb > 0 ? filter.gainDb * factor : filter.gainDb;
    const stages = filterCascadeStages(filter);
    const points: CurvePoint[] = freqs.map((frequencyHz) => ({
      frequencyHz,
      db: active ? filterMagnitudeDb(filter, sr, frequencyHz, effGain) * stages : 0,
    }));
    return { id: filter.id, points };
  });

  return {
    analysis,
    individualCurves,
  };
}

/**
 * Browser fallback Equalizer APO / AutoEQ parser matching crates/uzjam-core/src/autoeq.rs.
 */
export function parseAutoEqText(text: string, name: string): UzjamProfile {
  const profile = createDefaultProfile();
  profile.id = `apo-${Date.now().toString(36)}`;
  profile.name = name.trim() || "Imported AutoEQ";
  profile.metadata.source = "equalizer-apo-import";

  let preampDb = 0;
  let currentChannel: "stereo" | "left" | "right" = "stereo";
  const filters: EqFilter[] = [];

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.split("#")[0]?.trim() ?? "";
    if (!line) continue;
    const lower = line.toLowerCase();

    if (lower.startsWith("preamp:")) {
      const m = line.match(/[-+]?\d+(?:\.\d+)?/);
      if (m) preampDb += Number(m[0]);
      continue;
    }

    if (lower.startsWith("channel:")) {
      const ch = line.slice(8).trim().toLowerCase();
      currentChannel =
        ch === "l" || ch === "left" || ch === "1"
          ? "left"
          : ch === "r" || ch === "right" || ch === "2"
            ? "right"
            : "stereo";
      continue;
    }

    if (lower.startsWith("filter")) {
      const colonIdx = line.indexOf(":");
      if (colonIdx < 0) continue;
      const spec = line.slice(colonIdx + 1).trim();
      const tokens = spec.split(/\s+/);
      if (tokens.length < 4) continue;
      const state = tokens[0]?.toUpperCase();
      if (state !== "ON" && state !== "OFF") continue;
      const kindMap: Record<string, FilterKind> = {
        PK: "peak",
        PEQ: "peak",
        LS: "lowShelf",
        LSC: "lowShelf",
        LSQ: "lowShelf",
        HS: "highShelf",
        HSC: "highShelf",
        HSQ: "highShelf",
        LP: "lowPass",
        LPQ: "lowPass",
        HP: "highPass",
        HPQ: "highPass",
        NO: "notch",
        NOTCH: "notch",
        BP: "bandPass",
        AP: "allPass",
      };
      const kind = kindMap[tokens[1]?.toUpperCase() ?? ""];
      if (!kind) continue;

      let freq: number | null = null;
      let gain = 0;
      let q = kind === "lowShelf" || kind === "highShelf" ? 0.707 : 1.41;

      for (let i = 2; i < tokens.length; i += 1) {
        const tok = tokens[i]!.toLowerCase();
        const nextNum = Number(tokens[i + 1]);
        if (tok === "fc" && Number.isFinite(nextNum)) {
          freq = nextNum;
          i += 1;
        } else if (tok === "gain" && Number.isFinite(nextNum)) {
          gain = nextNum;
          i += 1;
        } else if (tok === "q" && Number.isFinite(nextNum)) {
          q = nextNum;
          i += 1;
        }
      }

      if (freq !== null && freq > 0 && q > 0) {
        filters.push({
          id: `apo-${filters.length + 1}`,
          enabled: state === "ON",
          kind,
          frequencyHz: freq,
          gainDb: gain,
          q,
          channel: currentChannel,
          slopeDbPerOct: null,
        });
      }
    }
  }

  if (filters.length === 0 && Math.abs(preampDb) < 1e-6) {
    throw new Error("No valid Equalizer APO / AutoEQ filters found in file.");
  }

  profile.dsp.preampDb = preampDb;
  profile.filters = filters;
  return normalizeAndValidateProfile(profile);
}

/**
 * Browser fallback Equalizer APO exporter matching crates/uzjam-core/src/autoeq.rs.
 */
export function exportAutoEqText(
  profile: UzjamProfile,
  effectivePreampDb: number,
  smoothingFactor: number,
  auditionFilterId: string | null = null,
  deviceSelector: string | null = null,
): string {
  const lines: string[] = [
    "# Generated by UZjam 2.0",
    `# Profile: ${profile.name}`,
  ];
  if (auditionFilterId) {
    lines.push(`# Solo Audition Filter: ${auditionFilterId}`);
  }
  if (deviceSelector?.trim()) {
    lines.push(`Device: ${deviceSelector.trim()}`);
  }
  if (!profile.dsp.enabled) {
    lines.push("# DSP Bypassed in UZjam");
    lines.push("Preamp: 0.00 dB");
    return `${lines.join("\n")}\n`;
  }

  lines.push(`Preamp: ${effectivePreampDb.toFixed(2)} dB`);

  const factor = Math.min(1, Math.max(0, smoothingFactor));
  if (!auditionFilterId && profile.dsp.chain.graphicEq.enabled) {
    const geqFilters = expandGraphicEqFilters(profile.dsp.chain.graphicEq, factor);
    if (geqFilters.length > 0) {
      lines.push("Channel: all");
      geqFilters.forEach((f, idx) => {
        const tag = f.kind === "lowShelf" ? "LSC" : f.kind === "highShelf" ? "HSC" : "PK";
        lines.push(
          `Filter ${idx + 1}: ON ${tag} Fc ${f.frequencyHz.toFixed(2)} Hz Gain ${f.gainDb.toFixed(2)} dB Q ${f.q.toFixed(3)}`,
        );
      });
    }
  }

  for (const ch of ["stereo", "left", "right"] as const) {
    const group = profile.filters.filter((f) => f.channel === ch);
    if (!group.length) continue;
    lines.push(ch === "stereo" ? "Channel: all" : ch === "left" ? "Channel: L" : "Channel: R");
    let num = 1;
    for (const f of group) {
      const active = f.enabled && (auditionFilterId === null || auditionFilterId === f.id);
      const state = active ? "ON" : "OFF";
      const gain = f.gainDb > 0 ? f.gainDb * factor : f.gainDb;
      const stages = filterCascadeStages(f);
      for (let s = 0; s < stages; s += 1) {
        if (f.kind === "peak") {
          lines.push(`Filter ${num}: ${state} PK Fc ${f.frequencyHz.toFixed(2)} Hz Gain ${gain.toFixed(2)} dB Q ${f.q.toFixed(3)}`);
        } else if (f.kind === "lowShelf") {
          lines.push(`Filter ${num}: ${state} LSC Fc ${f.frequencyHz.toFixed(2)} Hz Gain ${gain.toFixed(2)} dB Q ${f.q.toFixed(3)}`);
        } else if (f.kind === "highShelf") {
          lines.push(`Filter ${num}: ${state} HSC Fc ${f.frequencyHz.toFixed(2)} Hz Gain ${gain.toFixed(2)} dB Q ${f.q.toFixed(3)}`);
        } else if (f.kind === "lowPass") {
          lines.push(`Filter ${num}: ${state} LPQ Fc ${f.frequencyHz.toFixed(2)} Hz Q ${f.q.toFixed(3)}`);
        } else if (f.kind === "highPass") {
          lines.push(`Filter ${num}: ${state} HPQ Fc ${f.frequencyHz.toFixed(2)} Hz Q ${f.q.toFixed(3)}`);
        } else if (f.kind === "notch") {
          lines.push(`Filter ${num}: ${state} NO Fc ${f.frequencyHz.toFixed(2)} Hz Q ${f.q.toFixed(3)}`);
        } else if (f.kind === "bandPass") {
          lines.push(`Filter ${num}: ${state} BP Fc ${f.frequencyHz.toFixed(2)} Hz Q ${f.q.toFixed(3)}`);
        } else if (f.kind === "allPass") {
          lines.push(`Filter ${num}: ${state} AP Fc ${f.frequencyHz.toFixed(2)} Hz Q ${f.q.toFixed(3)}`);
        }
        num += 1;
      }
    }
  }

  return `${lines.join("\n")}\n`;
}

/**
 * Browser fallback FR measurement CSV/TXT parser matching crates/uzjam-core/src/headphones.rs.
 */
export function parseMeasurementText(text: string, sourceLabel: string): MeasurementDataset {
  const points: CurvePoint[] = [];
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#") || line.startsWith("*")) continue;
    const cols = line.split(/[,\t;\s]+/).filter(Boolean);
    if (cols.length < 2) continue;
    const freq = Number(cols[0]);
    const db = Number(cols[1]);
    if (Number.isFinite(freq) && Number.isFinite(db) && freq >= 5 && freq <= 40000) {
      points.push({ frequencyHz: freq, db });
    }
  }
  if (points.length < 5) {
    throw new Error("Could not find at least 5 valid frequency/dB rows in measurement file.");
  }
  points.sort((a, b) => a.frequencyHz - b.frequencyHz);
  return {
    sourceLabel: sourceLabel.trim() || "User-imported measurement",
    importedAtUtc: new Date().toISOString(),
    rig: null,
    points,
  };
}

// ---------- Staged, Validated Browser Workspace Persistence (Audit Finding #4) ----------

export const STUDIO_STORAGE_KEYS = {
  primary: "uzjam-studio-v2-workspace",
  pending: "uzjam-studio-v2-workspace-pending",
  backup: "uzjam-studio-v2-workspace-backup",
} as const;

export interface PersistedStudioWorkspace {
  workspaceVersion: 2;
  activeProfile: UzjamProfile;
  bundle: WorkspaceBundle;
  library: LocalLibraryTrack[];
}

export function validatePersistedStudioWorkspace(raw: unknown): PersistedStudioWorkspace {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new TypeError("Invalid studio workspace snapshot.");
  }
  const obj = raw as Record<string, unknown>;
  if (Number(obj.workspaceVersion) > 2) {
    throw new TypeError("Workspace snapshot was created by a newer UZjam build.");
  }
  const activeProfile = normalizeAndValidateProfile(obj.activeProfile);
  if (!obj.bundle || typeof obj.bundle !== "object" || Array.isArray(obj.bundle)) {
    throw new TypeError("Workspace snapshot is missing bundle data.");
  }
  const rawBundle = obj.bundle as Record<string, unknown>;
  if (!Array.isArray(rawBundle.presets)) {
    throw new TypeError("Workspace snapshot has invalid presets array.");
  }
  const presets = rawBundle.presets.map((entry, idx) => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      throw new TypeError(`presets[${idx}] must be an object`);
    }
    const e = entry as Record<string, unknown>;
    if (typeof e.id !== "string" || typeof e.name !== "string") {
      throw new TypeError(`presets[${idx}] is missing id or name`);
    }
    return {
      id: e.id,
      name: e.name,
      category: typeof e.category === "string" ? e.category : "Custom",
      description: typeof e.description === "string" ? e.description : "",
      isBuiltin: Boolean(e.isBuiltin),
      isFavorite: Boolean(e.isFavorite),
      profile: normalizeAndValidateProfile(e.profile),
    };
  });

  const library: LocalLibraryTrack[] = Array.isArray(obj.library)
    ? obj.library
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
        .map((item) => ({
          id: String(item.id ?? ""),
          fileName: String(item.fileName ?? ""),
          sizeBytes: Number(item.sizeBytes) || 0,
          lastModified: Number(item.lastModified) || 0,
          mimeType: String(item.mimeType ?? ""),
          title: String(item.title ?? "Untitled"),
          artist: String(item.artist ?? "Unknown Artist"),
          album: String(item.album ?? "Local Audio"),
          durationSec: typeof item.durationSec === "number" && Number.isFinite(item.durationSec) ? item.durationSec : null,
          artworkDataUrl: typeof item.artworkDataUrl === "string" ? item.artworkDataUrl : null,
          playable: false, // Browser file handles never survive reload; must be reconnected
          needsReconnect: true,
          lastError: null,
        }))
        .filter((t) => t.id.length > 0 && t.fileName.length > 0)
    : [];

  return {
    workspaceVersion: 2,
    activeProfile,
    bundle: {
      presets,
      headphones: Array.isArray(rawBundle.headphones) ? (rawBundle.headphones as WorkspaceBundle["headphones"]) : [],
      targets: Array.isArray(rawBundle.targets) ? (rawBundle.targets as WorkspaceBundle["targets"]) : [],
      deviceBindings: Array.isArray(rawBundle.deviceBindings)
        ? (rawBundle.deviceBindings as WorkspaceBundle["deviceBindings"])
        : [],
      dashboardLayouts: Array.isArray(rawBundle.dashboardLayouts)
        ? (rawBundle.dashboardLayouts as WorkspaceBundle["dashboardLayouts"])
        : [],
      preferences:
        rawBundle.preferences && typeof rawBundle.preferences === "object"
          ? (rawBundle.preferences as Partial<AppPreferences>)
          : {},
    },
    library,
  };
}

export function loadBrowserWorkspace(storage: Storage | null | undefined): {
  workspace: PersistedStudioWorkspace | null;
  recovery: WorkspaceRecoveryNotice;
} {
  if (!storage) {
    return { workspace: null, recovery: { source: "defaults", recovered: false } };
  }
  const tryRead = (key: string): { raw: string | null; parsed: PersistedStudioWorkspace | null } => {
    try {
      const raw = storage.getItem(key);
      if (!raw) return { raw: null, parsed: null };
      return { raw, parsed: validatePersistedStudioWorkspace(JSON.parse(raw)) };
    } catch {
      return { raw: storage.getItem(key), parsed: null };
    }
  };

  const primary = tryRead(STUDIO_STORAGE_KEYS.primary);
  const pending = tryRead(STUDIO_STORAGE_KEYS.pending);
  if (pending.parsed && pending.raw !== primary.raw) {
    return {
      workspace: pending.parsed,
      recovery: {
        source: "pending",
        recovered: true,
        message: "Recovered workspace from interrupted save snapshot.",
      },
    };
  }
  if (primary.parsed) {
    return { workspace: primary.parsed, recovery: { source: "primary", recovered: false } };
  }
  if (pending.parsed) {
    return {
      workspace: pending.parsed,
      recovery: {
        source: "pending",
        recovered: true,
        message: "Recovered workspace from staged pending snapshot.",
      },
    };
  }
  const backup = tryRead(STUDIO_STORAGE_KEYS.backup);
  if (backup.parsed) {
    return {
      workspace: backup.parsed,
      recovery: {
        source: "backup",
        recovered: true,
        message: "Primary workspace storage was invalid; recovered last known good backup.",
      },
    };
  }
  return {
    workspace: null,
    recovery: {
      source: "defaults",
      recovered: Boolean(primary.raw),
      message: primary.raw
        ? "Stored workspace was invalid and no backup was available; loaded clean defaults."
        : undefined,
    },
  };
}

export function saveBrowserWorkspace(
  storage: Storage | null | undefined,
  workspace: PersistedStudioWorkspace,
): void {
  if (!storage) return;
  const validated = validatePersistedStudioWorkspace(workspace);
  const serialized = JSON.stringify(validated);
  const prevRaw = storage.getItem(STUDIO_STORAGE_KEYS.primary);
  if (prevRaw && prevRaw !== serialized) {
    try {
      validatePersistedStudioWorkspace(JSON.parse(prevRaw));
      storage.setItem(STUDIO_STORAGE_KEYS.backup, prevRaw);
    } catch {
      // Do not overwrite good backup with corrupted primary
    }
  }
  storage.setItem(STUDIO_STORAGE_KEYS.pending, serialized);
  storage.setItem(STUDIO_STORAGE_KEYS.primary, serialized);
  storage.removeItem(STUDIO_STORAGE_KEYS.pending);
}

/**
 * Re-exported canonical tone specs for UI labeling & tests.
 */
export { BASIC_TONE_SPECS };
