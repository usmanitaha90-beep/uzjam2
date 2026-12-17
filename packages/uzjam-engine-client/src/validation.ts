import type {
  ChannelMode,
  ClippingPolicy,
  DeviceBinding,
  DspChainConfig,
  DspModuleId,
  DspSettings,
  EqFilter,
  FilterKind,
  GraphicEqConfig,
  HeadroomMode,
  ProfileMetadata,
  TargetRef,
  UzjamProfile,
} from "@uzjam/contract";

const FILTER_KINDS = new Set<FilterKind>([
  "peak",
  "lowShelf",
  "highShelf",
  "lowPass",
  "highPass",
  "notch",
  "bandPass",
  "allPass",
]);
const CHANNEL_MODES = new Set<ChannelMode>(["stereo", "left", "right"]);
const HEADROOM_MODES = new Set<HeadroomMode>(["auto", "manual", "off"]);
const CLIPPING_POLICIES = new Set<ClippingPolicy>([
  "auto",
  "smooth",
  "curve",
  "allowClipping",
]);
const DSP_MODULES = new Set<DspModuleId>([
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
]);
const VALID_SLOPES = new Set([12, 24, 36, 48]);
const VALID_BANK_LAYOUTS = new Set([10, 15, 30]);

export class UzjamProfileValidationError extends TypeError {
  readonly path: string;

  constructor(path: string, message: string) {
    super(`${path}: ${message}`);
    this.name = "UzjamProfileValidationError";
    this.path = path;
  }
}

function fail(path: string, message: string): never {
  throw new UzjamProfileValidationError(path, message);
}

function record(value: unknown, path: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    fail(path, "must be an object");
  }
  return value as Record<string, unknown>;
}

function stringValue(value: unknown, path: string, allowEmpty = false): string {
  if (typeof value !== "string" || (!allowEmpty && value.trim().length === 0)) {
    fail(path, allowEmpty ? "must be a string" : "must be a non-empty string");
  }
  return value;
}

function booleanValue(value: unknown, path: string): boolean {
  if (typeof value !== "boolean") fail(path, "must be a boolean");
  return value;
}

function finiteNumber(value: unknown, path: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    fail(path, "must be a finite number");
  }
  return value;
}

function nonNegativeNumber(value: unknown, path: string): number {
  const result = finiteNumber(value, path);
  if (result < 0) fail(path, "must be greater than or equal to zero");
  return result;
}

function enumValue<T extends string>(
  value: unknown,
  choices: ReadonlySet<T>,
  path: string,
): T {
  if (typeof value !== "string" || !choices.has(value as T)) {
    fail(path, `must be one of ${[...choices].join(", ")}`);
  }
  return value as T;
}

export function validateAndCloneFilter(value: EqFilter, path = "filter"): EqFilter {
  const input = record(value, path);
  const frequencyHz = finiteNumber(input.frequencyHz, `${path}.frequencyHz`);
  if (frequencyHz <= 0) fail(`${path}.frequencyHz`, "must be greater than zero");
  const q = finiteNumber(input.q, `${path}.q`);
  if (q <= 0) fail(`${path}.q`, "must be greater than zero");

  const out: EqFilter = {
    id: stringValue(input.id, `${path}.id`),
    enabled: booleanValue(input.enabled, `${path}.enabled`),
    kind: enumValue(input.kind, FILTER_KINDS, `${path}.kind`),
    frequencyHz,
    gainDb: finiteNumber(input.gainDb, `${path}.gainDb`),
    q,
    channel: enumValue(input.channel, CHANNEL_MODES, `${path}.channel`),
  };
  if (input.slopeDbPerOct !== undefined) {
    if (input.slopeDbPerOct === null) {
      out.slopeDbPerOct = null;
    } else {
      const slope = finiteNumber(input.slopeDbPerOct, `${path}.slopeDbPerOct`);
      if (!VALID_SLOPES.has(slope)) {
        fail(`${path}.slopeDbPerOct`, "must be one of 12, 24, 36, 48");
      }
      out.slopeDbPerOct = slope;
    }
  }
  return out;
}

function optionalNumberWithDefault(value: unknown, fallback: number, path: string): number {
  if (value === undefined) return fallback;
  return finiteNumber(value, path);
}

function optionalBooleanWithDefault(value: unknown, fallback: boolean, path: string): boolean {
  if (value === undefined) return fallback;
  return booleanValue(value, path);
}

function optionalImpulseArray(value: unknown, path: string): number[] | null | undefined {
  if (value === undefined || value === null) return value;
  if (!Array.isArray(value)) fail(path, "must be an array of finite numbers");
  return value.map((item, idx) => finiteNumber(item, `${path}[${idx}]`));
}

function cloneGraphicEq(value: unknown, path: string): GraphicEqConfig {
  const input = record(value, path);
  let bandsDb = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  if (input.bandsDb !== undefined) {
    if (!Array.isArray(input.bandsDb) || input.bandsDb.length !== 10) {
      fail(`${path}.bandsDb`, "must be an array of 10 finite numbers");
    }
    bandsDb = input.bandsDb.map((v, i) => finiteNumber(v, `${path}.bandsDb[${i}]`));
  }
  // Support canonical 6 tone controls and normalize legacy alias fields seamlessly.
  const subBassDb = optionalNumberWithDefault(input.subBassDb, 0, `${path}.subBassDb`);
  const punchDb = optionalNumberWithDefault(
    input.punchDb !== undefined ? input.punchDb : input.bassDb,
    0,
    `${path}.punchDb`,
  );
  const warmthDb = optionalNumberWithDefault(
    input.warmthDb !== undefined ? input.warmthDb : input.midrangeDb,
    0,
    `${path}.warmthDb`,
  );
  const vocalFocusDb = optionalNumberWithDefault(
    input.vocalFocusDb !== undefined ? input.vocalFocusDb : input.vocalClarityDb,
    0,
    `${path}.vocalFocusDb`,
  );
  const trebleEnergyDb = optionalNumberWithDefault(
    input.trebleEnergyDb !== undefined ? input.trebleEnergyDb : input.trebleDb,
    0,
    `${path}.trebleEnergyDb`,
  );
  const airDb = optionalNumberWithDefault(input.airDb, 0, `${path}.airDb`);

  return {
    enabled: optionalBooleanWithDefault(input.enabled, false, `${path}.enabled`),
    bandsDb,
    subBassDb,
    punchDb,
    warmthDb,
    vocalFocusDb,
    trebleEnergyDb,
    airDb,
  };
}

function cloneChain(value: unknown): DspChainConfig | undefined {
  if (value === undefined) return undefined;
  const input = record(value, "dsp.chain");
  const chain: DspChainConfig = {};

  if (input.moduleOrder !== undefined) {
    if (!Array.isArray(input.moduleOrder)) fail("dsp.chain.moduleOrder", "must be an array");
    chain.moduleOrder = input.moduleOrder.map((m, idx) =>
      enumValue(m, DSP_MODULES, `dsp.chain.moduleOrder[${idx}]`),
    );
  }
  if (input.graphicEq !== undefined) {
    chain.graphicEq = cloneGraphicEq(input.graphicEq, "dsp.chain.graphicEq");
  }
  if (input.bassEnhancer !== undefined) {
    const b = record(input.bassEnhancer, "dsp.chain.bassEnhancer");
    const frequencyHz = optionalNumberWithDefault(b.frequencyHz, 85, "dsp.chain.bassEnhancer.frequencyHz");
    if (frequencyHz <= 0) fail("dsp.chain.bassEnhancer.frequencyHz", "must be greater than zero");
    chain.bassEnhancer = {
      enabled: optionalBooleanWithDefault(b.enabled, false, "dsp.chain.bassEnhancer.enabled"),
      frequencyHz,
      gainDb: optionalNumberWithDefault(b.gainDb, 3, "dsp.chain.bassEnhancer.gainDb"),
      harmonicsMix: optionalNumberWithDefault(b.harmonicsMix, 0.25, "dsp.chain.bassEnhancer.harmonicsMix"),
      tightness: optionalNumberWithDefault(b.tightness, 0.35, "dsp.chain.bassEnhancer.tightness"),
    };
  }
  if (input.crossfeed !== undefined) {
    const c = record(input.crossfeed, "dsp.chain.crossfeed");
    const cutoffHz = optionalNumberWithDefault(c.cutoffHz, 700, "dsp.chain.crossfeed.cutoffHz");
    if (cutoffHz <= 0) fail("dsp.chain.crossfeed.cutoffHz", "must be greater than zero");
    chain.crossfeed = {
      enabled: optionalBooleanWithDefault(c.enabled, false, "dsp.chain.crossfeed.enabled"),
      cutoffHz,
      feedDb: optionalNumberWithDefault(c.feedDb, 4.5, "dsp.chain.crossfeed.feedDb"),
      preset: c.preset === undefined ? "default" : stringValue(c.preset, "dsp.chain.crossfeed.preset", true),
    };
  }
  if (input.stereoWidth !== undefined) {
    const s = record(input.stereoWidth, "dsp.chain.stereoWidth");
    chain.stereoWidth = {
      enabled: optionalBooleanWithDefault(s.enabled, false, "dsp.chain.stereoWidth.enabled"),
      width: optionalNumberWithDefault(s.width, 1, "dsp.chain.stereoWidth.width"),
    };
  }
  if (input.loudnessCompensation !== undefined) {
    const l = record(input.loudnessCompensation, "dsp.chain.loudnessCompensation");
    chain.loudnessCompensation = {
      enabled: optionalBooleanWithDefault(l.enabled, false, "dsp.chain.loudnessCompensation.enabled"),
      referenceSplDb: optionalNumberWithDefault(l.referenceSplDb, 80, "dsp.chain.loudnessCompensation.referenceSplDb"),
      listeningSplDb: optionalNumberWithDefault(l.listeningSplDb, 68, "dsp.chain.loudnessCompensation.listeningSplDb"),
      strength: optionalNumberWithDefault(l.strength, 0.65, "dsp.chain.loudnessCompensation.strength"),
    };
  }
  if (input.compressor !== undefined) {
    const comp = record(input.compressor, "dsp.chain.compressor");
    const ratio = optionalNumberWithDefault(comp.ratio, 3, "dsp.chain.compressor.ratio");
    if (ratio < 1) fail("dsp.chain.compressor.ratio", "must be greater than or equal to 1");
    const attackMs = optionalNumberWithDefault(comp.attackMs, 10, "dsp.chain.compressor.attackMs");
    if (attackMs <= 0) fail("dsp.chain.compressor.attackMs", "must be greater than zero");
    const releaseMs = optionalNumberWithDefault(comp.releaseMs, 120, "dsp.chain.compressor.releaseMs");
    if (releaseMs <= 0) fail("dsp.chain.compressor.releaseMs", "must be greater than zero");
    chain.compressor = {
      enabled: optionalBooleanWithDefault(comp.enabled, false, "dsp.chain.compressor.enabled"),
      thresholdDb: optionalNumberWithDefault(comp.thresholdDb, -18, "dsp.chain.compressor.thresholdDb"),
      ratio,
      attackMs,
      releaseMs,
      kneeDb: nonNegativeNumber(comp.kneeDb ?? 6, "dsp.chain.compressor.kneeDb"),
      makeupGainDb: optionalNumberWithDefault(comp.makeupGainDb, 0, "dsp.chain.compressor.makeupGainDb"),
    };
  }
  if (input.convolution !== undefined) {
    const conv = record(input.convolution, "dsp.chain.convolution");
    const out: NonNullable<DspChainConfig["convolution"]> = {
      enabled: optionalBooleanWithDefault(conv.enabled, false, "dsp.chain.convolution.enabled"),
      dryWet: optionalNumberWithDefault(conv.dryWet, 1, "dsp.chain.convolution.dryWet"),
      gainDb: optionalNumberWithDefault(conv.gainDb, 0, "dsp.chain.convolution.gainDb"),
    };
    const irName = optionalNullableString(conv.irName, "dsp.chain.convolution.irName");
    const irPath = optionalNullableString(conv.irPath, "dsp.chain.convolution.irPath");
    const impulseLeft = optionalImpulseArray(conv.impulseLeft, "dsp.chain.convolution.impulseLeft");
    const impulseRight = optionalImpulseArray(conv.impulseRight, "dsp.chain.convolution.impulseRight");
    if (irName !== undefined) out.irName = irName;
    if (irPath !== undefined) out.irPath = irPath;
    if (impulseLeft !== undefined) out.impulseLeft = impulseLeft;
    if (impulseRight !== undefined) out.impulseRight = impulseRight;
    chain.convolution = out;
  }
  if (input.channelRouting !== undefined) {
    const r = record(input.channelRouting, "dsp.chain.channelRouting");
    chain.channelRouting = {
      enabled: optionalBooleanWithDefault(r.enabled, false, "dsp.chain.channelRouting.enabled"),
      balance: optionalNumberWithDefault(r.balance, 0, "dsp.chain.channelRouting.balance"),
      leftDelayMs: nonNegativeNumber(r.leftDelayMs ?? 0, "dsp.chain.channelRouting.leftDelayMs"),
      rightDelayMs: nonNegativeNumber(r.rightDelayMs ?? 0, "dsp.chain.channelRouting.rightDelayMs"),
      mono: optionalBooleanWithDefault(r.mono, false, "dsp.chain.channelRouting.mono"),
      swapLr: optionalBooleanWithDefault(r.swapLr, false, "dsp.chain.channelRouting.swapLr"),
    };
  }
  return chain;
}

function cloneDsp(value: unknown): DspSettings {
  const input = record(value, "dsp");
  const dsp: DspSettings = {
    enabled: booleanValue(input.enabled, "dsp.enabled"),
    preampDb: finiteNumber(input.preampDb, "dsp.preampDb"),
    headroomMode: enumValue(input.headroomMode, HEADROOM_MODES, "dsp.headroomMode"),
    manualHeadroomDb: nonNegativeNumber(input.manualHeadroomDb, "dsp.manualHeadroomDb"),
    safetyMarginDb: nonNegativeNumber(input.safetyMarginDb, "dsp.safetyMarginDb"),
    clippingPolicy: enumValue(
      input.clippingPolicy,
      CLIPPING_POLICIES,
      "dsp.clippingPolicy",
    ),
    limiterEnabled: booleanValue(input.limiterEnabled, "dsp.limiterEnabled"),
  };
  if (input.bankLayout !== undefined) {
    if (input.bankLayout === null) {
      dsp.bankLayout = null;
    } else {
      const bank = finiteNumber(input.bankLayout, "dsp.bankLayout");
      if (!VALID_BANK_LAYOUTS.has(bank)) {
        fail("dsp.bankLayout", "must be one of 10, 15, 30");
      }
      dsp.bankLayout = bank;
    }
  }
  const chain = cloneChain(input.chain);
  if (chain !== undefined) dsp.chain = chain;
  return dsp;
}

function cloneTarget(value: unknown): TargetRef | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  const input = record(value, "target");
  return {
    id: stringValue(input.id, "target.id"),
    name: stringValue(input.name, "target.name"),
    correctionStrength: finiteNumber(input.correctionStrength, "target.correctionStrength"),
  };
}

function optionalNullableString(value: unknown, path: string): string | null | undefined {
  if (value === undefined || value === null) return value;
  return stringValue(value, path);
}

function cloneDeviceBinding(value: unknown): DeviceBinding | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  const input = record(value, "deviceBinding");
  const result: DeviceBinding = {};
  const headphoneId = optionalNullableString(input.headphoneId, "deviceBinding.headphoneId");
  const outputDeviceId = optionalNullableString(
    input.outputDeviceId,
    "deviceBinding.outputDeviceId",
  );
  if (headphoneId !== undefined) result.headphoneId = headphoneId;
  if (outputDeviceId !== undefined) result.outputDeviceId = outputDeviceId;
  return result;
}

function cloneMetadata(value: unknown): ProfileMetadata {
  const input = record(value, "metadata");
  const result: ProfileMetadata = {
    createdAtUtc: stringValue(input.createdAtUtc, "metadata.createdAtUtc"),
    modifiedAtUtc: stringValue(input.modifiedAtUtc, "metadata.modifiedAtUtc"),
  };
  const source = optionalNullableString(input.source, "metadata.source");
  if (source !== undefined) result.source = source;
  return result;
}

/**
 * Runtime-validates the serialized profile boundary and returns an isolated,
 * canonical clone. Unknown object properties are deliberately not retained.
 */
export function validateAndCloneProfile(value: UzjamProfile): UzjamProfile {
  const input = record(value, "profile");
  if (input.schemaVersion !== 1) {
    fail("schemaVersion", "must be the supported canonical schema version 1");
  }
  if (!Array.isArray(input.filters)) fail("filters", "must be an array");

  const filters = input.filters.map((filter, index) =>
    validateAndCloneFilter(filter as EqFilter, `filters[${index}]`),
  );
  const filterIds = new Set<string>();
  for (let index = 0; index < filters.length; index += 1) {
    const id = filters[index]!.id;
    if (filterIds.has(id)) fail(`filters[${index}].id`, "must be unique within the profile");
    filterIds.add(id);
  }

  const result: UzjamProfile = {
    schemaVersion: 1,
    id: stringValue(input.id, "id"),
    name: stringValue(input.name, "name"),
    filters,
    dsp: cloneDsp(input.dsp),
    metadata: cloneMetadata(input.metadata),
  };
  const target = cloneTarget(input.target);
  const deviceBinding = cloneDeviceBinding(input.deviceBinding);
  if (target !== undefined) result.target = target;
  if (deviceBinding !== undefined) result.deviceBinding = deviceBinding;
  return result;
}

export function assertFiniteNumber(value: number, path: string): void {
  finiteNumber(value, path);
}

export function assertHeadroomMode(value: HeadroomMode): void {
  enumValue(value, HEADROOM_MODES, "headroomMode");
}

export function assertClippingPolicy(value: ClippingPolicy): void {
  enumValue(value, CLIPPING_POLICIES, "clippingPolicy");
}
