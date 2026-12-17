import type {
  ChannelFrequencyResponse,
  EngineAnalysis,
  EngineAnalysisRequest,
  EqFilter,
  FilterKind,
  FrequencyResponsePoint,
  GraphicEqConfig,
  ResponseChannel,
  UzjamProfile,
} from "@uzjam/contract";

export const GRAPHIC_EQ_FREQUENCIES_HZ = [
  31.5, 63, 125, 250, 500, 1_000, 2_000, 4_000, 8_000, 16_000,
] as const;

export interface BasicToneSpec {
  id: string;
  key: "subBassDb" | "punchDb" | "warmthDb" | "vocalFocusDb" | "trebleEnergyDb" | "airDb";
  label: string;
  region: string;
  kind: FilterKind;
  frequencyHz: number;
  q: number;
}

export const BASIC_TONE_SPECS: readonly BasicToneSpec[] = [
  { id: "tone-sub", key: "subBassDb", label: "Sub-bass", region: "Below 60 Hz", kind: "lowShelf", frequencyHz: 55, q: 0.707 },
  { id: "tone-punch", key: "punchDb", label: "Punch", region: "80–140 Hz", kind: "peak", frequencyHz: 106, q: 1.7 },
  { id: "tone-warmth", key: "warmthDb", label: "Warmth", region: "150–350 Hz", kind: "peak", frequencyHz: 230, q: 1.15 },
  { id: "tone-vocal", key: "vocalFocusDb", label: "Vocal focus", region: "1.5–3.5 kHz", kind: "peak", frequencyHz: 2300, q: 1.15 },
  { id: "tone-energy", key: "trebleEnergyDb", label: "Treble energy", region: "5–8 kHz", kind: "peak", frequencyHz: 6300, q: 2.1 },
  { id: "tone-air", key: "airDb", label: "Air", region: "Above 10 kHz", kind: "highShelf", frequencyHz: 10500, q: 0.707 },
] as const;

export function filterCascadeStages(filter: EqFilter): number {
  if (filter.kind === "lowPass" || filter.kind === "highPass") {
    if (filter.slopeDbPerOct === 24) return 2;
    if (filter.slopeDbPerOct === 36) return 3;
    if (filter.slopeDbPerOct === 48) return 4;
  }
  return 1;
}

/**
 * Expands enabled 10-band ISO Graphic EQ sliders and the six canonical Basic tone
 * controls into standard EqFilter entries matching crates/uzjam-core/src/dsp_chain.rs.
 */
export function expandGraphicEqFilters(
  graphicEq: Partial<GraphicEqConfig> | undefined,
  smoothingFactor = 1,
): EqFilter[] {
  if (!graphicEq || !graphicEq.enabled) return [];
  const factor = Math.min(1, Math.max(0, smoothingFactor));
  const out: EqFilter[] = [];
  const bands = graphicEq.bandsDb ?? [];
  for (let i = 0; i < GRAPHIC_EQ_FREQUENCIES_HZ.length; i += 1) {
    const raw = bands[i] ?? 0;
    if (Number.isFinite(raw) && Math.abs(raw) > 1e-4) {
      out.push({
        id: `geq-${i}`,
        enabled: true,
        kind: "peak",
        frequencyHz: GRAPHIC_EQ_FREQUENCIES_HZ[i]!,
        gainDb: raw > 0 ? raw * factor : raw,
        q: 1.414,
        channel: "stereo",
      });
    }
  }
  for (const spec of BASIC_TONE_SPECS) {
    const raw = graphicEq[spec.key] ?? 0;
    if (Number.isFinite(raw) && Math.abs(raw) > 1e-4) {
      out.push({
        id: spec.id,
        enabled: true,
        kind: spec.kind,
        frequencyHz: spec.frequencyHz,
        gainDb: raw > 0 ? raw * factor : raw,
        q: spec.q,
        channel: "stereo",
      });
    }
  }
  return out;
}

const MIN_MAGNITUDE = 1e-12;
const MIN_FREQUENCY_HZ = 20;
const MAX_FREQUENCY_HZ = 20_000;
const DEFAULT_RESPONSE_POINTS = 360;
const HEADROOM_SCAN_POINTS = 1024;
const SMOOTHING_ITERATIONS = 24;

export interface BiquadCoefficients {
  b0: number;
  b1: number;
  b2: number;
  a1: number;
  a2: number;
}

function validateSampleRate(sampleRateHz: number): void {
  if (!Number.isFinite(sampleRateHz) || sampleRateHz <= MIN_FREQUENCY_HZ * 2) {
    throw new RangeError(
      `sampleRateHz must be finite and greater than ${MIN_FREQUENCY_HZ * 2} Hz`,
    );
  }
}

/** The same adaptation must be used by analysis and the realtime backend. */
export function effectiveFilterFrequencyHz(frequencyHz: number, sampleRateHz: number): number {
  validateSampleRate(sampleRateHz);
  if (!Number.isFinite(frequencyHz) || frequencyHz <= 0) {
    throw new RangeError("filter frequencyHz must be finite and greater than zero");
  }
  return Math.min(frequencyHz, sampleRateHz * 0.5 * 0.999);
}

function normalized(
  b0: number,
  b1: number,
  b2: number,
  a0: number,
  a1: number,
  a2: number,
): BiquadCoefficients {
  if (![b0, b1, b2, a0, a1, a2].every(Number.isFinite) || a0 === 0) {
    throw new RangeError("filter parameters produced invalid biquad coefficients");
  }
  return { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0 };
}

/** RBJ Audio EQ Cookbook coefficients. Shelves intentionally use slope S=1. */
export function biquadCoefficients(
  filter: EqFilter,
  sampleRateHz: number,
  gainDb = filter.gainDb,
): BiquadCoefficients {
  validateSampleRate(sampleRateHz);
  const frequencyHz = effectiveFilterFrequencyHz(filter.frequencyHz, sampleRateHz);
  if (!Number.isFinite(filter.q) || filter.q <= 0) {
    throw new RangeError(`filter ${filter.id} q must be finite and greater than zero`);
  }
  if (!Number.isFinite(gainDb)) {
    throw new RangeError(`filter ${filter.id} gainDb must be finite`);
  }

  const w0 = (2 * Math.PI * frequencyHz) / sampleRateHz;
  const cosine = Math.cos(w0);
  const sine = Math.sin(w0);
  const qAlpha = sine / (2 * filter.q);
  const amplitude = 10 ** (gainDb / 40);
  const squareRootAmplitude = Math.sqrt(amplitude);
  // Cookbook shelf alpha: sin(w0)/2 * sqrt((A + 1/A)(1/S - 1) + 2), S=1.
  const shelfAlpha = (sine / 2) * Math.SQRT2;

  switch (filter.kind) {
    case "peak":
      return normalized(
        1 + qAlpha * amplitude,
        -2 * cosine,
        1 - qAlpha * amplitude,
        1 + qAlpha / amplitude,
        -2 * cosine,
        1 - qAlpha / amplitude,
      );
    case "lowShelf":
      return normalized(
        amplitude *
          (amplitude + 1 - (amplitude - 1) * cosine + 2 * squareRootAmplitude * shelfAlpha),
        2 * amplitude * (amplitude - 1 - (amplitude + 1) * cosine),
        amplitude *
          (amplitude + 1 - (amplitude - 1) * cosine - 2 * squareRootAmplitude * shelfAlpha),
        amplitude + 1 + (amplitude - 1) * cosine + 2 * squareRootAmplitude * shelfAlpha,
        -2 * (amplitude - 1 + (amplitude + 1) * cosine),
        amplitude + 1 + (amplitude - 1) * cosine - 2 * squareRootAmplitude * shelfAlpha,
      );
    case "highShelf":
      return normalized(
        amplitude *
          (amplitude + 1 + (amplitude - 1) * cosine + 2 * squareRootAmplitude * shelfAlpha),
        -2 * amplitude * (amplitude - 1 + (amplitude + 1) * cosine),
        amplitude *
          (amplitude + 1 + (amplitude - 1) * cosine - 2 * squareRootAmplitude * shelfAlpha),
        amplitude + 1 - (amplitude - 1) * cosine + 2 * squareRootAmplitude * shelfAlpha,
        2 * (amplitude - 1 - (amplitude + 1) * cosine),
        amplitude + 1 - (amplitude - 1) * cosine - 2 * squareRootAmplitude * shelfAlpha,
      );
    case "lowPass":
      return normalized(
        (1 - cosine) / 2,
        1 - cosine,
        (1 - cosine) / 2,
        1 + qAlpha,
        -2 * cosine,
        1 - qAlpha,
      );
    case "highPass":
      return normalized(
        (1 + cosine) / 2,
        -(1 + cosine),
        (1 + cosine) / 2,
        1 + qAlpha,
        -2 * cosine,
        1 - qAlpha,
      );
    case "notch":
      return normalized(1, -2 * cosine, 1, 1 + qAlpha, -2 * cosine, 1 - qAlpha);
    case "bandPass":
      return normalized(qAlpha, 0, -qAlpha, 1 + qAlpha, -2 * cosine, 1 - qAlpha);
    case "allPass":
      return normalized(
        1 - qAlpha,
        -2 * cosine,
        1 + qAlpha,
        1 + qAlpha,
        -2 * cosine,
        1 - qAlpha,
      );
  }
}

export function coefficientMagnitudeDb(
  coefficients: BiquadCoefficients,
  frequencyHz: number,
  sampleRateHz: number,
): number {
  if (!Number.isFinite(frequencyHz) || frequencyHz < 0 || frequencyHz > sampleRateHz / 2) {
    throw new RangeError("frequencyHz must be finite and between 0 and Nyquist");
  }
  const omega = (2 * Math.PI * frequencyHz) / sampleRateHz;
  const z1Real = Math.cos(omega);
  const z1Imaginary = -Math.sin(omega);
  const z2Real = Math.cos(2 * omega);
  const z2Imaginary = -Math.sin(2 * omega);
  const numeratorReal =
    coefficients.b0 + coefficients.b1 * z1Real + coefficients.b2 * z2Real;
  const numeratorImaginary = coefficients.b1 * z1Imaginary + coefficients.b2 * z2Imaginary;
  const denominatorReal = 1 + coefficients.a1 * z1Real + coefficients.a2 * z2Real;
  const denominatorImaginary =
    coefficients.a1 * z1Imaginary + coefficients.a2 * z2Imaginary;
  const numerator = Math.max(MIN_MAGNITUDE, Math.hypot(numeratorReal, numeratorImaginary));
  const denominator = Math.max(
    MIN_MAGNITUDE,
    Math.hypot(denominatorReal, denominatorImaginary),
  );
  return 20 * Math.log10(numerator / denominator);
}

export function filterMagnitudeDb(
  filter: EqFilter,
  sampleRateHz: number,
  frequencyHz: number,
  gainDb = filter.gainDb,
): number {
  return coefficientMagnitudeDb(
    biquadCoefficients(filter, sampleRateHz, gainDb),
    frequencyHz,
    sampleRateHz,
  );
}

function logFrequencyGrid(sampleRateHz: number, pointCount: number): number[] {
  const maximumFrequency = Math.min(MAX_FREQUENCY_HZ, sampleRateHz * 0.5 * 0.999);
  const ratio = maximumFrequency / MIN_FREQUENCY_HZ;
  return Array.from({ length: pointCount }, (_, index) => {
    const position = index / (pointCount - 1);
    return MIN_FREQUENCY_HZ * ratio ** position;
  });
}

function channelIncludes(filter: EqFilter, channel: Exclude<ResponseChannel, "stereo">): boolean {
  return filter.channel === "stereo" || filter.channel === channel;
}

function effectiveGain(filter: EqFilter, smoothingFactor: number): number {
  return filter.gainDb > 0 ? filter.gainDb * smoothingFactor : filter.gainDb;
}

interface PreparedFilter {
  filter: EqFilter;
  coefficients: BiquadCoefficients;
}

interface FrequencyKernel {
  frequencyHz: number;
  c1: number;
  s1: number;
  c2: number;
  s2: number;
}

function frequencyKernel(frequencyHz: number, sampleRateHz: number): FrequencyKernel {
  const omega = 2 * Math.PI * frequencyHz / sampleRateHz;
  const c1 = Math.cos(omega);
  const s1 = -Math.sin(omega);
  return { frequencyHz, c1, s1, c2: 2 * c1 * c1 - 1, s2: 2 * c1 * s1 };
}

function kernelMagnitudeDb(c: BiquadCoefficients, k: FrequencyKernel): number {
  const nr = c.b0 + c.b1 * k.c1 + c.b2 * k.c2;
  const ni = c.b1 * k.s1 + c.b2 * k.s2;
  const dr = 1 + c.a1 * k.c1 + c.a2 * k.c2;
  const di = c.a1 * k.s1 + c.a2 * k.s2;
  return 10 * Math.log10(Math.max(MIN_MAGNITUDE ** 2, nr * nr + ni * ni) /
    Math.max(MIN_MAGNITUDE ** 2, dr * dr + di * di));
}

function physicalResponse(filters: readonly PreparedFilter[], kernel: FrequencyKernel): [number, number] {
  let left = 0;
  let right = 0;
  for (const prepared of filters) {
    const db = kernelMagnitudeDb(prepared.coefficients, kernel);
    if (prepared.filter.channel !== "right") left += db;
    if (prepared.filter.channel !== "left") right += db;
  }
  return [left, right];
}

/** Positive frequency extrema of one biquad, including narrow pass resonances. */
function filterExtrema(c: BiquadCoefficients, sampleRateHz: number): number[] {
  const a = 4 * c.b0 * c.b2;
  const b = 2 * c.b1 * (c.b0 + c.b2);
  const n = (c.b0 - c.b2) ** 2 + c.b1 ** 2;
  const d = 4 * c.a2;
  const e = 2 * c.a1 * (1 + c.a2);
  const f = (1 - c.a2) ** 2 + c.a1 ** 2;
  const qa = a * e - b * d;
  const qb = 2 * (a * f - n * d);
  const qc = b * f - n * e;
  let roots: number[];
  if (Math.abs(qa) < 1e-24) roots = Math.abs(qb) < 1e-24 ? [] : [-qc / qb];
  else {
    const discriminant = qb * qb - 4 * qa * qc;
    if (discriminant < 0) return [];
    const q = -0.5 * (qb + (qb >= 0 ? 1 : -1) * Math.sqrt(discriminant));
    roots = q === 0 ? [-qb / (2 * qa)] : [q / qa, qc / q];
  }
  return roots.filter((x) => Number.isFinite(x) && x > -1 && x < 1)
    .map((x) => Math.acos(x) * sampleRateHz / (2 * Math.PI));
}

function prepareFilters(
  filters: readonly EqFilter[],
  sampleRateHz: number,
  smoothingFactor: number,
): PreparedFilter[] {
  const prepared: PreparedFilter[] = [];
  for (const filter of filters) {
    const coefficients = biquadCoefficients(
      filter,
      sampleRateHz,
      effectiveGain(filter, smoothingFactor),
    );
    const stages = filterCascadeStages(filter);
    for (let s = 0; s < stages; s += 1) {
      prepared.push({ filter, coefficients });
    }
  }
  return prepared;
}

function channelSeries(
  filters: readonly PreparedFilter[],
  frequencies: readonly number[],
  channel: Exclude<ResponseChannel, "stereo">,
  sampleRateHz: number,
): FrequencyResponsePoint[] {
  return frequencies.map((frequencyHz) => {
    let magnitudeDb = 0;
    for (const prepared of filters) {
      if (channelIncludes(prepared.filter, channel)) {
        magnitudeDb += coefficientMagnitudeDb(prepared.coefficients, frequencyHz, sampleRateHz);
      }
    }
    return { frequencyHz, magnitudeDb };
  });
}

function responses(
  filters: readonly EqFilter[],
  frequencies: readonly number[],
  sampleRateHz: number,
  smoothingFactor: number,
): ChannelFrequencyResponse {
  const prepared = prepareFilters(filters, sampleRateHz, smoothingFactor);
  const left: FrequencyResponsePoint[] = [];
  const right: FrequencyResponsePoint[] = [];
  for (const frequencyHz of frequencies) {
    const [leftDb, rightDb] = physicalResponse(prepared, frequencyKernel(frequencyHz, sampleRateHz));
    left.push({ frequencyHz, magnitudeDb: leftDb });
    right.push({ frequencyHz, magnitudeDb: rightDb });
  }
  const stereo = left.map((point, index) => ({
    frequencyHz: point.frequencyHz,
    magnitudeDb: (point.magnitudeDb + right[index]!.magnitudeDb) / 2,
  }));
  return { left, right, stereo };
}

function responsePeak(response: ChannelFrequencyResponse): number {
  let peak = 0;
  for (const point of response.left) peak = Math.max(peak, point.magnitudeDb);
  for (const point of response.right) peak = Math.max(peak, point.magnitudeDb);
  return peak;
}

function headroomFrequencies(
  activeFilters: readonly EqFilter[],
  sampleRateHz: number,
  requestedPointCount: number,
): number[] {
  const nyquist = sampleRateHz / 2;
  const minimum = Math.min(0.01, nyquist * 1e-6);
  const count = Math.max(HEADROOM_SCAN_POINTS, requestedPointCount);
  // Safety scans the complete digital bandwidth. The audible display grid is
  // intentionally separate: shelves may keep rising above its last point.
  const frequencies = [0, nyquist];
  for (let i = 0; i < count; i += 1) {
    frequencies.push(minimum * (nyquist / minimum) ** (i / (count - 1)));
  }
  for (let i = 1; i < 256; i += 1) frequencies.push(nyquist * i / 256);
  for (const filter of activeFilters) {
    const frequencyHz = effectiveFilterFrequencyHz(filter.frequencyHz, sampleRateHz);
    frequencies.push(frequencyHz, ...filterExtrema(biquadCoefficients(filter, sampleRateHz), sampleRateHz));
    const width = Math.max(sampleRateHz * 1e-12, frequencyHz / Math.max(1, filter.q));
    for (const offset of [-4, -2, -1, -0.5, -0.25, 0.25, 0.5, 1, 2, 4]) {
      const candidate = frequencyHz + width * offset;
      if (candidate > 0 && candidate < nyquist) frequencies.push(candidate);
    }
  }
  return [...new Set(frequencies)].sort((a, b) => a - b);
}

function createPeakEvaluator(filters: readonly EqFilter[], frequencies: readonly number[], sampleRateHz: number): (factor: number) => number {
  const kernels = frequencies.map((frequency) => frequencyKernel(frequency, sampleRateHz));
  const variable = filters.filter((filter) => filter.gainDb > 0 &&
    (filter.kind === "peak" || filter.kind === "lowShelf" || filter.kind === "highShelf"));
  const variableIds = new Set(variable.map((filter) => filter.id));
  const fixed = prepareFilters(filters.filter((filter) => !variableIds.has(filter.id)), sampleRateHz, 1);
  const fixedResponses = kernels.map((kernel) => physicalResponse(fixed, kernel));
  return (factor) => {
    const prepared = prepareFilters(variable, sampleRateHz, factor);
    const allPrepared = fixed.concat(prepared);
    const values = new Float64Array(kernels.length);
    let peak = 0;
    for (let i = 0; i < kernels.length; i += 1) {
      const [left, right] = physicalResponse(prepared, kernels[i]!);
      const fixedValue = fixedResponses[i]!;
      values[i] = Math.max(left + fixedValue[0], right + fixedValue[1]);
      peak = Math.max(peak, values[i]!);
    }
    // Cascaded peaks can sit between individual centers/extrema. Refine each
    // bracketed maximum rather than relying on the density of a fixed grid.
    const at = (frequency: number): number => {
      const [left, right] = physicalResponse(allPrepared, frequencyKernel(frequency, sampleRateHz));
      return Math.max(left, right);
    };
    const ratio = (Math.sqrt(5) - 1) / 2;
    for (let i = 1; i < values.length - 1; i += 1) {
      if (values[i]! <= 1e-8 || values[i]! < values[i - 1]! || values[i]! < values[i + 1]! ||
        (Math.abs(values[i]! - values[i - 1]!) < 1e-9 && Math.abs(values[i]! - values[i + 1]!) < 1e-9)) continue;
      let low = frequencies[i - 1]!;
      let high = frequencies[i + 1]!;
      let a = high - ratio * (high - low);
      let b = low + ratio * (high - low);
      let av = at(a);
      let bv = at(b);
      for (let step = 0; step < 20; step += 1) {
        if (av > bv) { high = b; b = a; bv = av; a = high - ratio * (high - low); av = at(a); }
        else { low = a; a = b; av = bv; b = low + ratio * (high - low); bv = at(b); }
      }
      peak = Math.max(peak, av, bv);
    }
    return peak;
  };
}

function pointCount(request: EngineAnalysisRequest): number {
  const result = request.pointCount ?? DEFAULT_RESPONSE_POINTS;
  if (!Number.isInteger(result) || result < 2) {
    throw new RangeError("pointCount must be an integer greater than or equal to 2");
  }
  return result;
}

function activeFilters(profile: UzjamProfile, auditionFilterId?: string | null): EqFilter[] {
  if (auditionFilterId !== undefined && auditionFilterId !== null) {
    if (typeof auditionFilterId !== "string" || auditionFilterId.trim().length === 0) {
      throw new TypeError("auditionFilterId must be a non-empty string or null");
    }
  }
  const graphic =
    auditionFilterId === undefined || auditionFilterId === null
      ? expandGraphicEqFilters(profile.dsp.chain?.graphicEq, 1)
      : [];
  const parametric = profile.filters.filter(
    (filter) =>
      filter.enabled &&
      (auditionFilterId === undefined ||
        auditionFilterId === null ||
        filter.id === auditionFilterId),
  );
  return graphic.concat(parametric);
}

function flatResponse(frequencies: readonly number[]): ChannelFrequencyResponse {
  const make = (): FrequencyResponsePoint[] =>
    frequencies.map((frequencyHz) => ({ frequencyHz, magnitudeDb: 0 }));
  return { left: make(), right: make(), stereo: make() };
}

function smoothingFactor(
  evaluatePeak: (factor: number) => number,
  preampDb: number,
  targetCurvePeakDb: number,
  requestedCurvePeakDb: number,
): number {
  if (requestedCurvePeakDb <= targetCurvePeakDb + 1e-9) return 1;
  let low = 0;
  let high = 1;
  for (let iteration = 0; iteration < SMOOTHING_ITERATIONS; iteration += 1) {
    const middle = (low + high) / 2;
    const peak = Math.max(0, evaluatePeak(middle) + preampDb);
    if (peak > targetCurvePeakDb) high = middle;
    else low = middle;
  }
  return low;
}

/** Pure browser fallback analysis used by BrowserUzjamEngineClient. */
export function analyzeProfile(
  profile: UzjamProfile,
  request: EngineAnalysisRequest,
): EngineAnalysis {
  validateSampleRate(request.sampleRateHz);
  if (request.bypass !== undefined && typeof request.bypass !== "boolean") {
    throw new TypeError("bypass must be a boolean when provided");
  }
  const count = pointCount(request);
  const displayFrequencies = logFrequencyGrid(request.sampleRateHz, count);
  const bypassed = !profile.dsp.enabled || request.bypass === true;
  const selectedFilters = bypassed ? [] : activeFilters(profile, request.auditionFilterId);

  if (bypassed) {
    const requestedResponse = flatResponse(displayFrequencies);
    const effectiveResponse = flatResponse(displayFrequencies);
    return {
      sampleRateHz: request.sampleRateHz,
      requestedResponse,
      effectiveResponse,
      headroom: {
        maximumEqGainDb: 0,
        requestedCurvePeakDb: 0,
        effectiveCurvePeakDb: 0,
        requiredHeadroomDb: 0,
        appliedHeadroomDb: 0,
        effectivePreampDb: 0,
        effectivePreampLinear: 1,
        remainingMarginDb: 0,
        predictedOverDb: 0,
        smoothingFactor: 1,
        safetyMarginDb: profile.dsp.safetyMarginDb,
      },
      effectiveFilters: profile.filters.map((filter) => ({ id: filter.id, gainDb: 0 })),
    };
  }

  const scanFrequencies = headroomFrequencies(selectedFilters, request.sampleRateHz, count);
  const evaluatePeak = createPeakEvaluator(selectedFilters, scanFrequencies, request.sampleRateHz);
  const maximumEqGainDb = evaluatePeak(1);
  const requestedCurvePeakDb = Math.max(0, maximumEqGainDb + profile.dsp.preampDb);
  const requiredHeadroomDb = Math.max(
    0,
    requestedCurvePeakDb + profile.dsp.safetyMarginDb,
  );

  const protectionOff =
    profile.dsp.headroomMode === "off" || profile.dsp.clippingPolicy === "allowClipping";
  let appliedHeadroomDb = 0;
  if (!protectionOff) {
    if (
      profile.dsp.clippingPolicy === "smooth" ||
      profile.dsp.clippingPolicy === "curve" ||
      profile.dsp.headroomMode === "manual"
    ) {
      appliedHeadroomDb = profile.dsp.manualHeadroomDb;
    } else {
      appliedHeadroomDb = requiredHeadroomDb;
    }
  }

  let scale = 1;
  if (!protectionOff && profile.dsp.clippingPolicy === "smooth") {
    scale = smoothingFactor(
      evaluatePeak,
      profile.dsp.preampDb,
      Math.max(0, appliedHeadroomDb - profile.dsp.safetyMarginDb),
      requestedCurvePeakDb,
    );
  }

  const effectiveCurvePeakDb = Math.max(
    0,
    (scale === 1 ? maximumEqGainDb : evaluatePeak(scale)) + profile.dsp.preampDb,
  );
  const remainingMarginDb = appliedHeadroomDb - effectiveCurvePeakDb;
  const effectivePreampDb = profile.dsp.preampDb - appliedHeadroomDb;
  const requestedResponse = responses(selectedFilters, displayFrequencies, request.sampleRateHz, 1);
  const effectiveResponse =
    scale === 1
      ? requestedResponse
      : responses(selectedFilters, displayFrequencies, request.sampleRateHz, scale);
  const selectedIds = new Set(selectedFilters.map((filter) => filter.id));

  return {
    sampleRateHz: request.sampleRateHz,
    requestedResponse,
    effectiveResponse,
    headroom: {
      maximumEqGainDb,
      requestedCurvePeakDb,
      effectiveCurvePeakDb,
      requiredHeadroomDb,
      appliedHeadroomDb,
      effectivePreampDb,
      effectivePreampLinear: 10 ** (effectivePreampDb / 20),
      remainingMarginDb,
      predictedOverDb: Math.max(0, -remainingMarginDb),
      smoothingFactor: scale,
      safetyMarginDb: profile.dsp.safetyMarginDb,
    },
    effectiveFilters: profile.filters.map((filter) => ({
      id: filter.id,
      gainDb:
        filter.enabled && selectedIds.has(filter.id) ? effectiveGain(filter, scale) : 0,
    })),
  };
}
