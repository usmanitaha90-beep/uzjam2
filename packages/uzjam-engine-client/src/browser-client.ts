import type {
  ClippingPolicy,
  EngineAnalysis,
  EngineAnalysisRequest,
  EqFilter,
  FrequencyResponsePoint,
  FrequencyResponseRequest,
  HeadroomMode,
  PlatformCapabilities,
  UzjamEngineClient,
  UzjamProfile,
} from "@uzjam/contract";

import { analyzeProfile } from "./dsp.js";
import {
  assertClippingPolicy,
  assertFiniteNumber,
  assertHeadroomMode,
  validateAndCloneFilter,
  validateAndCloneProfile,
} from "./validation.js";

const BROWSER_CAPABILITIES: PlatformCapabilities = {
  systemWideEq: "unsupported",
  exclusiveMode: "unsupported",
  usbDirect: "unsupported",
  appSpecificEq: "supported",
  highResolutionAudio: "partial",
  deviceSwitching: "partial",
  channelRouting: "supported",
};

function cloneCapabilities(): PlatformCapabilities {
  return { ...BROWSER_CAPABILITIES };
}

function touched(profile: UzjamProfile): UzjamProfile {
  return {
    ...profile,
    metadata: {
      ...profile.metadata,
      modifiedAtUtc: new Date().toISOString(),
    },
  };
}

/**
 * Strict, deterministic browser implementation of the platform engine boundary.
 * It is the Web fallback until the native/WASM engine can satisfy this contract.
 */
export class BrowserUzjamEngineClient implements UzjamEngineClient {
  #profile: UzjamProfile;
  #analysisCache = new Map<string, EngineAnalysis>();

  constructor(initialProfile: UzjamProfile) {
    this.#profile = validateAndCloneProfile(initialProfile);
  }

  getProfileSync(): UzjamProfile {
    return validateAndCloneProfile(this.#profile);
  }

  async getProfile(): Promise<UzjamProfile> {
    return this.getProfileSync();
  }

  replaceProfileSync(profile: UzjamProfile): UzjamProfile {
    this.#profile = validateAndCloneProfile(profile);
    return this.getProfileSync();
  }

  async replaceProfile(profile: UzjamProfile): Promise<UzjamProfile> {
    return this.replaceProfileSync(profile);
  }

  updateFilterSync(filter: EqFilter): UzjamProfile {
    const nextFilter = validateAndCloneFilter(filter);
    const index = this.#profile.filters.findIndex((candidate) => candidate.id === nextFilter.id);
    if (index < 0) throw new RangeError(`filter ${nextFilter.id} does not exist`);
    const next = this.getProfileSync();
    next.filters[index] = nextFilter;
    this.#profile = validateAndCloneProfile(touched(next));
    return this.getProfileSync();
  }

  async updateFilter(filter: EqFilter): Promise<UzjamProfile> {
    return this.updateFilterSync(filter);
  }

  addFilterSync(filter: EqFilter): UzjamProfile {
    const nextFilter = validateAndCloneFilter(filter);
    if (this.#profile.filters.some((candidate) => candidate.id === nextFilter.id)) {
      throw new RangeError(`filter ${nextFilter.id} already exists`);
    }
    const next = this.getProfileSync();
    next.filters.push(nextFilter);
    this.#profile = validateAndCloneProfile(touched(next));
    return this.getProfileSync();
  }

  async addFilter(filter: EqFilter): Promise<UzjamProfile> {
    return this.addFilterSync(filter);
  }

  removeFilterSync(filterId: string): UzjamProfile {
    if (typeof filterId !== "string" || filterId.trim().length === 0) {
      throw new TypeError("filterId must be a non-empty string");
    }
    const index = this.#profile.filters.findIndex((filter) => filter.id === filterId);
    if (index < 0) throw new RangeError(`filter ${filterId} does not exist`);
    const next = this.getProfileSync();
    next.filters.splice(index, 1);
    this.#profile = validateAndCloneProfile(touched(next));
    return this.getProfileSync();
  }

  async removeFilter(filterId: string): Promise<UzjamProfile> {
    return this.removeFilterSync(filterId);
  }

  setPreampSync(preampDb: number, mode: HeadroomMode): UzjamProfile {
    assertFiniteNumber(preampDb, "preampDb");
    assertHeadroomMode(mode);
    const next = this.getProfileSync();
    next.dsp.preampDb = preampDb;
    next.dsp.headroomMode = mode;
    this.#profile = validateAndCloneProfile(touched(next));
    return this.getProfileSync();
  }

  async setPreamp(preampDb: number, mode: HeadroomMode): Promise<UzjamProfile> {
    return this.setPreampSync(preampDb, mode);
  }

  setClippingPolicySync(policy: ClippingPolicy): UzjamProfile {
    assertClippingPolicy(policy);
    const next = this.getProfileSync();
    next.dsp.clippingPolicy = policy;
    this.#profile = validateAndCloneProfile(touched(next));
    return this.getProfileSync();
  }

  async setClippingPolicy(policy: ClippingPolicy): Promise<UzjamProfile> {
    return this.setClippingPolicySync(policy);
  }

  analyzeSync(request: EngineAnalysisRequest): EngineAnalysis {
    if (typeof request !== "object" || request === null || Array.isArray(request)) {
      throw new TypeError("analysis request must be an object");
    }
    if (!Number.isFinite(request.sampleRateHz) || request.sampleRateHz <= 40) {
      throw new RangeError("sampleRateHz must be finite and greater than 40 Hz");
    }
    if (request.pointCount != null && (!Number.isInteger(request.pointCount) || request.pointCount < 2)) {
      throw new RangeError("pointCount must be an integer greater than or equal to 2");
    }
    // Profile metadata (e.g. save timestamps) does not change the response.
    // A render followed by graph rebuild should not solve Smooth twice.
    const key = JSON.stringify([this.#profile.filters, this.#profile.dsp, request]);
    let analysis = this.#analysisCache.get(key);
    if (!analysis) {
      analysis = analyzeProfile(this.#profile, request);
      this.#analysisCache.set(key, analysis);
      if (this.#analysisCache.size > 8) this.#analysisCache.delete(this.#analysisCache.keys().next().value!);
    }
    return {
      ...analysis,
      headroom: { ...analysis.headroom },
      effectiveFilters: analysis.effectiveFilters.map((filter) => ({ ...filter })),
      requestedResponse: {
        left: analysis.requestedResponse.left.map((point) => ({ ...point })),
        right: analysis.requestedResponse.right.map((point) => ({ ...point })),
        stereo: analysis.requestedResponse.stereo.map((point) => ({ ...point })),
      },
      effectiveResponse: {
        left: analysis.effectiveResponse.left.map((point) => ({ ...point })),
        right: analysis.effectiveResponse.right.map((point) => ({ ...point })),
        stereo: analysis.effectiveResponse.stereo.map((point) => ({ ...point })),
      },
    };
  }

  async analyze(request: EngineAnalysisRequest): Promise<EngineAnalysis> {
    return this.analyzeSync(request);
  }

  getFrequencyResponseSync(
    request: number | FrequencyResponseRequest,
  ): FrequencyResponsePoint[] {
    const normalizedRequest: FrequencyResponseRequest =
      typeof request === "number" ? { sampleRateHz: request } : request;
    const analysis = this.analyzeSync(normalizedRequest);
    const response =
      normalizedRequest.effective === false
        ? analysis.requestedResponse
        : analysis.effectiveResponse;
    const channel = normalizedRequest.channel ?? "stereo";
    return response[channel].map((point) => ({ ...point }));
  }

  async getFrequencyResponse(
    request: number | FrequencyResponseRequest,
  ): Promise<FrequencyResponsePoint[]> {
    return this.getFrequencyResponseSync(request);
  }

  getCapabilitiesSync(): PlatformCapabilities {
    return cloneCapabilities();
  }

  async getCapabilities(): Promise<PlatformCapabilities> {
    return this.getCapabilitiesSync();
  }
}
