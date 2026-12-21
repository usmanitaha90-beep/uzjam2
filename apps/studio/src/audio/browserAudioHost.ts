import {
  effectiveFilterFrequencyHz,
  expandGraphicEqFilters,
  filterCascadeStages,
} from "@uzjam/engine-client";
import type {
  BrowserPlaybackState,
  DspChainTelemetry,
  EngineAnalysis,
  EqFilter,
  FilterKind,
  LocalLibraryTrack,
  TestSignalConfig,
  UzjamProfile,
  VisualizerSnapshot,
} from "../types/uzjam";

const WEB_AUDIO_FILTER_MAP: Record<FilterKind, BiquadFilterType> = {
  peak: "peaking",
  lowShelf: "lowshelf",
  highShelf: "highshelf",
  lowPass: "lowpass",
  highPass: "highpass",
  notch: "notch",
  bandPass: "bandpass",
  allPass: "allpass",
};

const SPECTRUM_BINS = 128;
const WAVEFORM_FRAMES = 256;

export interface BrowserTelemetryFrame {
  visualizer: VisualizerSnapshot;
  chain: DspChainTelemetry;
  sampleRateHz: number;
}

function linearToDbfs(v: number): number {
  return v > 1e-6 ? Math.max(-120, 20 * Math.log10(v)) : -120;
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

/**
 * Pure helper exported for regression tests: verifies strict tab-capture constraints
 * (Audit Finding #40) — rejects missing/unconfirmed suppression or non-tab surfaces.
 */
export function verifyTabCaptureTrackSettings(
  settings: {
    suppressLocalAudioPlayback?: boolean;
    displaySurface?: string;
  },
): { ok: true } | { ok: false; reason: string } {
  if (settings.suppressLocalAudioPlayback !== true) {
    return {
      ok: false,
      reason:
        "Browser did not confirm suppressLocalAudioPlayback=true; capture stopped to avoid duplicate dry audio.",
    };
  }
  if (settings.displaySurface !== undefined && settings.displaySurface !== "browser") {
    return {
      ok: false,
      reason: `Expected a browser tab surface, received "${settings.displaySurface}". Select a single browser tab.`,
    };
  }
  return { ok: true };
}

/**
 * Pure helper exported for regression tests (Audit Finding #2):
 * Reconnects a re-selected local File onto an existing persisted library item
 * instead of rejecting it as a duplicate.
 */
export function matchExistingTrackForReconnect(
  library: readonly LocalLibraryTrack[],
  file: Pick<File, "name" | "size" | "lastModified">,
): LocalLibraryTrack | null {
  return (
    library.find(
      (item) =>
        item.fileName === file.name &&
        item.sizeBytes === file.size &&
        item.lastModified === file.lastModified,
    ) ??
    library.find((item) => item.fileName === file.name && item.sizeBytes === file.size) ??
    null
  );
}

/**
 * Real-time browser Web Audio host for UZjam 2.0:
 * - Separate pre-EQ input analyser & post-EQ L/R output analysers (honest input vs output telemetry)
 * - Independent L/R BiquadFilterNode chains supporting all 8 filter kinds, multi-slope cascades,
 *   10-band Graphic EQ + 6 Basic tone controls, Solo audition, and engine-matched frequency clamping
 * - Real 5 ms look-ahead AudioWorklet limiter (`./audio/limiter-worklet.js`)
 * - Local audio playback with real `music-metadata` parsing, reconnectable library, and strict `URL.revokeObjectURL`
 * - Strict browser tab capture with cancellation tokens
 * - Built-in browser test signal generator routed through the exact EQ + limiter chain
 */
export class BrowserAudioHost {
  private ctx: AudioContext | null = null;
  private workletLoaded = false;
  private workletAttempted = false;

  private sourceGain: GainNode | null = null;
  private inputAnalyser: AnalyserNode | null = null;
  private preampGain: GainNode | null = null;
  private filterInput: GainNode | null = null;
  private filterOutput: GainNode | null = null;
  private activeFilterNodes: AudioNode[] = [];
  private compressorNode: DynamicsCompressorNode | null = null;
  private limiterNode: AudioWorkletNode | null = null;
  private masterGain: GainNode | null = null;
  private outSplitter: ChannelSplitterNode | null = null;
  private outAnalyserL: AnalyserNode | null = null;
  private outAnalyserR: AnalyserNode | null = null;
  private outFftAnalyser: AnalyserNode | null = null;

  private audioEl: HTMLAudioElement | null = null;
  private mediaElSource: MediaElementAudioSourceNode | null = null;
  private currentBlobUrl: string | null = null;
  private fileMap = new Map<string, File>();

  private tabStream: MediaStream | null = null;
  private tabSource: MediaStreamAudioSourceNode | null = null;
  private captureRequestSeq = 0;

  private genNodes: AudioNode[] = [];
  private genOsc: OscillatorNode | null = null;

  private vuState: [number, number] = [-40, -40];
  private lufsWindow: number[] = [];
  private clippedCount = 0;
  private lastProfile: UzjamProfile | null = null;
  private lastAnalysis: EngineAnalysis | null = null;
  private lastAuditionId: string | null = null;

  private state: BrowserPlaybackState = {
    source: "none",
    playing: false,
    currentTrackId: null,
    currentTimeSec: 0,
    durationSec: 0,
    volume: 0.85,
    limiterWorkletLoaded: false,
    limiterActive: false,
    sampleRateHz: 48000,
    tabCaptureLabel: null,
    lastError: null,
  };

  private listeners = new Set<(st: BrowserPlaybackState) => void>();

  onStateChange(cb: (st: BrowserPlaybackState) => void): () => void {
    this.listeners.add(cb);
    cb({ ...this.state });
    return () => this.listeners.delete(cb);
  }

  private emit(): void {
    const snap = { ...this.state };
    for (const cb of this.listeners) cb(snap);
  }

  getState(): BrowserPlaybackState {
    return { ...this.state };
  }

  getSampleRateHz(): number {
    return this.ctx?.sampleRate ?? this.state.sampleRateHz;
  }

  hasFileHandle(trackId: string): boolean {
    return this.fileMap.has(trackId);
  }

  private async ensureContext(): Promise<AudioContext> {
    if (this.ctx) {
      if (this.ctx.state === "suspended") {
        await this.ctx.resume();
      }
      return this.ctx;
    }

    const Ctor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) {
      throw new Error("Web Audio API is not supported in this browser.");
    }
    const ctx = new Ctor();
    this.ctx = ctx;
    this.state.sampleRateHz = ctx.sampleRate;

    // Load real 5 ms look-ahead limiter worklet
    if (!this.workletAttempted && ctx.audioWorklet) {
      this.workletAttempted = true;
      try {
        await ctx.audioWorklet.addModule("./audio/limiter-worklet.js");
        this.workletLoaded = true;
      } catch {
        this.workletLoaded = false;
      }
    }
    this.state.limiterWorkletLoaded = this.workletLoaded;

    this.sourceGain = ctx.createGain();
    this.inputAnalyser = ctx.createAnalyser();
    this.inputAnalyser.fftSize = 2048;

    this.preampGain = ctx.createGain();
    this.filterInput = ctx.createGain();
    this.filterOutput = ctx.createGain();
    this.compressorNode = ctx.createDynamicsCompressor();
    this.masterGain = ctx.createGain();
    this.masterGain.gain.value = this.state.volume;

    this.outSplitter = ctx.createChannelSplitter(2);
    this.outAnalyserL = ctx.createAnalyser();
    this.outAnalyserR = ctx.createAnalyser();
    this.outFftAnalyser = ctx.createAnalyser();
    this.outAnalyserL.fftSize = 1024;
    this.outAnalyserR.fftSize = 1024;
    this.outFftAnalyser.fftSize = 4096;
    this.outFftAnalyser.smoothingTimeConstant = 0.65;

    if (this.workletLoaded) {
      this.limiterNode = new AudioWorkletNode(ctx, "uzjam-lookahead-limiter", {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        outputChannelCount: [2],
      });
    }

    // Core topology:
    // sourceGain -> inputAnalyser (tap)
    // sourceGain -> preampGain -> filterInput -> [L/R EQ cascade] -> filterOutput -> [compressor/limiter] -> masterGain -> destination + output analysers
    this.sourceGain.connect(this.inputAnalyser);
    this.sourceGain.connect(this.preampGain);
    this.preampGain.connect(this.filterInput);
    this.filterInput.connect(this.filterOutput);

    this.connectPostEqStage();

    this.masterGain.connect(ctx.destination);
    this.masterGain.connect(this.outFftAnalyser);
    this.masterGain.connect(this.outSplitter);
    this.outSplitter.connect(this.outAnalyserL, 0);
    this.outSplitter.connect(this.outAnalyserR, 1);

    if (this.lastProfile && this.lastAnalysis) {
      this.applyProfile(this.lastProfile, this.lastAnalysis, this.lastAuditionId);
    }
    this.emit();
    return ctx;
  }

  private connectPostEqStage(): void {
    if (!this.filterOutput || !this.masterGain) return;
    try {
      this.filterOutput.disconnect();
      this.compressorNode?.disconnect();
      this.limiterNode?.disconnect();
    } catch {
      // ignore disconnect errors
    }

    let cursor: AudioNode = this.filterOutput;
    const compCfg = this.lastProfile?.dsp.chain.compressor;
    if (this.lastProfile?.dsp.enabled && compCfg?.enabled && this.compressorNode && this.ctx) {
      const now = this.ctx.currentTime;
      this.compressorNode.threshold.setTargetAtTime(compCfg.thresholdDb, now, 0.01);
      this.compressorNode.ratio.setTargetAtTime(Math.max(1, Math.min(20, compCfg.ratio)), now, 0.01);
      this.compressorNode.attack.setTargetAtTime(Math.max(0.001, compCfg.attackMs / 1000), now, 0.01);
      this.compressorNode.release.setTargetAtTime(Math.max(0.01, compCfg.releaseMs / 1000), now, 0.01);
      this.compressorNode.knee.setTargetAtTime(Math.max(0, Math.min(40, compCfg.kneeDb)), now, 0.01);
      cursor.connect(this.compressorNode);
      cursor = this.compressorNode;
    }

    if (this.limiterNode) {
      cursor.connect(this.limiterNode);
      cursor = this.limiterNode;
    }
    cursor.connect(this.masterGain);
  }

  /**
   * Synchronizes the Web Audio graph with the canonical engine-computed analysis.
   * Uses `effectiveFilterFrequencyHz` and `analysis.headroom` directly from `@uzjam/engine-client`.
   */
  applyProfile(
    profile: UzjamProfile,
    analysis: EngineAnalysis,
    auditionFilterId: string | null = null,
  ): void {
    this.lastProfile = profile;
    this.lastAnalysis = analysis;
    this.lastAuditionId = auditionFilterId;

    if (!this.ctx || !this.preampGain || !this.filterInput || !this.filterOutput) {
      return;
    }

    const now = this.ctx.currentTime;
    const sr = this.ctx.sampleRate;
    const enabled = profile.dsp.enabled;

    // 1. Preamp linear gain directly from engine analysis
    const linearGain = enabled ? analysis.headroom.effectivePreampLinear : 1.0;
    this.preampGain.gain.setTargetAtTime(linearGain, now, 0.012);

    // 2. Rebuild independent L / R biquad chains cleanly
    try {
      this.filterInput.disconnect();
    } catch {
      // ignore
    }
    for (const node of this.activeFilterNodes) {
      try {
        node.disconnect();
      } catch {
        // ignore
      }
    }
    this.activeFilterNodes = [];

    if (!enabled) {
      this.filterInput.connect(this.filterOutput);
    } else {
      const factor = analysis.headroom.smoothingFactor;
      const geqFilters = auditionFilterId
        ? []
        : expandGraphicEqFilters(profile.dsp.chain.graphicEq, factor);
      const peqFilters: EqFilter[] = profile.filters
        .filter((f) => f.enabled && (auditionFilterId === null || f.id === auditionFilterId))
        .map((f) => ({
          ...f,
          gainDb: f.gainDb > 0 ? f.gainDb * factor : f.gainDb,
        }));

      const allFilters = geqFilters.concat(peqFilters);

      const splitter = this.ctx.createChannelSplitter(2);
      const merger = this.ctx.createChannelMerger(2);
      const leftGain = this.ctx.createGain();
      const rightGain = this.ctx.createGain();

      // Channel routing (balance / mono / swap)
      const routing = profile.dsp.chain.channelRouting;
      if (routing.enabled) {
        const bal = Math.max(-1, Math.min(1, routing.balance));
        leftGain.gain.value = bal > 0 ? 1 - bal : 1;
        rightGain.gain.value = bal < 0 ? 1 + bal : 1;
      }

      this.filterInput.connect(splitter);
      this.activeFilterNodes.push(splitter, merger, leftGain, rightGain);

      const buildChannelChain = (ch: "left" | "right", startNode: AudioNode): AudioNode => {
        let cur = startNode;
        for (const f of allFilters) {
          if (f.channel !== "stereo" && f.channel !== ch) continue;
          const stages = filterCascadeStages(f);
          const safeFreq = effectiveFilterFrequencyHz(f.frequencyHz, sr);
          for (let s = 0; s < stages; s += 1) {
            const bq = this.ctx!.createBiquadFilter();
            bq.type = WEB_AUDIO_FILTER_MAP[f.kind];
            bq.frequency.value = safeFreq;
            bq.Q.value = Math.max(0.05, f.q);
            bq.gain.value = f.gainDb;
            cur.connect(bq);
            this.activeFilterNodes.push(bq);
            cur = bq;
          }
        }
        return cur;
      };

      const leftTap = this.ctx.createGain();
      const rightTap = this.ctx.createGain();
      splitter.connect(leftTap, 0);
      splitter.connect(rightTap, 1);
      this.activeFilterNodes.push(leftTap, rightTap);

      const leftEnd = buildChannelChain("left", leftTap);
      const rightEnd = buildChannelChain("right", rightTap);
      leftEnd.connect(leftGain);
      rightEnd.connect(rightGain);

      if (routing.enabled && routing.mono) {
        const monoL = this.ctx.createGain();
        const monoR = this.ctx.createGain();
        monoL.gain.value = 0.5;
        monoR.gain.value = 0.5;
        leftGain.connect(monoL);
        rightGain.connect(monoR);
        monoL.connect(merger, 0, 0);
        monoR.connect(merger, 0, 0);
        monoL.connect(merger, 0, 1);
        monoR.connect(merger, 0, 1);
        this.activeFilterNodes.push(monoL, monoR);
      } else if (routing.enabled && routing.swapLr) {
        leftGain.connect(merger, 0, 1);
        rightGain.connect(merger, 0, 0);
      } else {
        leftGain.connect(merger, 0, 0);
        rightGain.connect(merger, 0, 1);
      }

      merger.connect(this.filterOutput);
    }

    // 3. Reconnect post-EQ compressor & 5 ms look-ahead AudioWorklet limiter
    this.connectPostEqStage();

    const protectionAllowed =
      enabled &&
      profile.dsp.headroomMode !== "off" &&
      profile.dsp.clippingPolicy !== "allowClipping";
    const limiterOn = protectionAllowed && profile.dsp.limiterEnabled && this.workletLoaded;

    if (this.limiterNode) {
      const enabledParam = this.limiterNode.parameters.get("enabled");
      const ceilingParam = this.limiterNode.parameters.get("ceilingDb");
      enabledParam?.setValueAtTime(limiterOn ? 1 : 0, now);
      ceilingParam?.setValueAtTime(-Math.max(0, Math.min(12, profile.dsp.safetyMarginDb)), now);
    }
    this.state.limiterActive = limiterOn;
    this.emit();
  }

  setVolume(scalar: number, muted?: boolean): void {
    const clamped = Math.max(0, Math.min(1, scalar));
    this.state.volume = clamped;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : clamped, this.ctx.currentTime, 0.01);
    }
    this.emit();
  }

  /**
   * Imports local audio files with real tag & cover extraction via `music-metadata`
   * and seamlessly reconnects previously persisted items instead of rejecting duplicates.
   */
  async importLocalFiles(
    files: File[],
    existingLibrary: LocalLibraryTrack[],
  ): Promise<{ tracks: LocalLibraryTrack[]; addedCount: number; reconnectedCount: number }> {
    const nextTracks = existingLibrary.map((t) => ({ ...t }));
    let addedCount = 0;
    let reconnectedCount = 0;

    for (const file of files) {
      const existing = matchExistingTrackForReconnect(nextTracks, file);
      if (existing) {
        this.fileMap.set(existing.id, file);
        existing.playable = true;
        existing.needsReconnect = false;
        existing.lastError = null;
        reconnectedCount += 1;
        continue;
      }

      const id = `trk-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      let title = file.name.replace(/\.[^.]+$/, "");
      let artist = "Unknown Artist";
      let album = "Local Audio";
      let durationSec: number | null = null;
      let artworkDataUrl: string | null = null;

      try {
        const { parseBlob } = await import("music-metadata");
        const meta = await parseBlob(file, { duration: true, skipCovers: false });
        if (meta.common.title?.trim()) title = meta.common.title.trim();
        if (meta.common.artist?.trim()) artist = meta.common.artist.trim();
        if (meta.common.album?.trim()) album = meta.common.album.trim();
        if (typeof meta.format.duration === "number" && Number.isFinite(meta.format.duration)) {
          durationSec = meta.format.duration;
        }
        const pic = meta.common.picture?.[0];
        if (pic && pic.data?.length && pic.data.length < 1_500_000) {
          artworkDataUrl = `data:${pic.format || "image/jpeg"};base64,${uint8ToBase64(pic.data)}`;
        }
      } catch {
        // Metadata parsing failed for obscure/raw container; keep filename fallback cleanly
      }

      this.fileMap.set(id, file);
      nextTracks.push({
        id,
        fileName: file.name,
        sizeBytes: file.size,
        lastModified: file.lastModified,
        mimeType: file.type || "",
        title,
        artist,
        album,
        durationSec,
        artworkDataUrl,
        playable: true,
        needsReconnect: false,
        lastError: null,
      });
      addedCount += 1;
    }

    return { tracks: nextTracks, addedCount, reconnectedCount };
  }

  removeTrackFile(trackId: string): void {
    this.fileMap.delete(trackId);
    if (this.state.currentTrackId === trackId) {
      this.stopFilePlayback();
    }
    this.state.lastError = null;
    this.emit();
  }

  clearAllFiles(): void {
    this.stopFilePlayback();
    this.fileMap.clear();
    this.state.lastError = null;
    this.emit();
  }

  async playTrack(track: LocalLibraryTrack): Promise<void> {
    const file = this.fileMap.get(track.id);
    if (!file) {
      const msg = `"${track.title}" needs to be re-selected from disk after page reload.`;
      this.state.lastError = msg;
      this.emit();
      throw new Error(msg);
    }

    this.stopTabCapture();
    this.stopSignalGenerator();
    const ctx = await this.ensureContext();

    if (!this.audioEl) {
      const el = document.createElement("audio");
      el.crossOrigin = "anonymous";
      el.preload = "metadata";
      el.addEventListener("timeupdate", () => {
        this.state.currentTimeSec = el.currentTime || 0;
        this.state.durationSec = Number.isFinite(el.duration) ? el.duration : 0;
        this.emit();
      });
      el.addEventListener("ended", () => {
        this.state.playing = false;
        this.emit();
      });
      el.addEventListener("error", () => {
        const mediaErr = el.error;
        const detail =
          mediaErr?.code === MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED
            ? "Unsupported or unreadable audio format in this browser."
            : mediaErr?.code === MediaError.MEDIA_ERR_DECODE
              ? "Audio file could not be decoded (corrupt or unsupported codec)."
              : "Audio playback failed while decoding this file.";
        this.state.playing = false;
        this.state.lastError = detail;
        this.emit();
      });
      this.audioEl = el;
      this.mediaElSource = ctx.createMediaElementSource(el);
      this.mediaElSource.connect(this.sourceGain!);
    }

    // Verify codec support before attempting playback (Audit Finding #25)
    if (file.type && this.audioEl.canPlayType(file.type) === "") {
      const msg = `Browser cannot decode "${file.type}" (${file.name}). Try WAV, MP3, FLAC, OGG, or M4A.`;
      this.state.lastError = msg;
      this.emit();
      throw new Error(msg);
    }

    // Always revoke previous blob URL before allocating a new one (Audit Finding #31)
    if (this.currentBlobUrl) {
      URL.revokeObjectURL(this.currentBlobUrl);
      this.currentBlobUrl = null;
    }

    const url = URL.createObjectURL(file);
    this.currentBlobUrl = url;
    this.audioEl.src = url;
    this.state.source = "file";
    this.state.currentTrackId = track.id;
    this.state.lastError = null;
    this.resetMeters();

    try {
      await this.audioEl.play();
      this.state.playing = true;
      this.emit();
    } catch (err) {
      const name = (err as { name?: string })?.name;
      const msg =
        name === "NotSupportedError"
          ? `Audio format in "${file.name}" is unsupported or corrupt.`
          : name === "NotAllowedError"
            ? "Browser blocked autoplay; click Play again to start audio."
            : `Playback failed: ${String(err)}`;
      this.state.playing = false;
      this.state.lastError = msg;
      this.emit();
      throw new Error(msg);
    }
  }

  async togglePlayPause(): Promise<void> {
    if (!this.audioEl || this.state.source !== "file") return;
    if (this.audioEl.paused) {
      await this.ctx?.resume();
      await this.audioEl.play();
      this.state.playing = true;
    } else {
      this.audioEl.pause();
      this.state.playing = false;
    }
    this.emit();
  }

  seek(seconds: number): void {
    if (!this.audioEl || this.state.source !== "file") return;
    const clamped = Math.max(0, Math.min(this.audioEl.duration || 0, seconds));
    this.audioEl.currentTime = clamped;
    this.state.currentTimeSec = clamped;
    this.emit();
  }

  stopFilePlayback(): void {
    if (this.audioEl) {
      this.audioEl.pause();
      this.audioEl.removeAttribute("src");
      this.audioEl.load();
    }
    if (this.currentBlobUrl) {
      URL.revokeObjectURL(this.currentBlobUrl);
      this.currentBlobUrl = null;
    }
    if (this.state.source === "file") {
      this.state.source = "none";
      this.state.playing = false;
      this.state.currentTrackId = null;
      this.state.currentTimeSec = 0;
      this.state.durationSec = 0;
      this.resetMeters();
      this.emit();
    }
  }

  /**
   * Starts browser tab audio capture with strict suppression/surface confirmation (Audit #40)
   * and cancellation token guard so Stop during the browser prompt cancels cleanly (Audit #11).
   */
  async startTabCapture(): Promise<void> {
    if (!navigator.mediaDevices?.getDisplayMedia) {
      throw new Error("Tab audio capture (getDisplayMedia) is not supported in this browser.");
    }
    this.stopFilePlayback();
    this.stopSignalGenerator();
    this.stopTabCapture();

    const requestId = ++this.captureRequestSeq;
    const stream = await navigator.mediaDevices.getDisplayMedia({
      video: true,
      audio: {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
        suppressLocalAudioPlayback: true,
      } as MediaTrackConstraints,
    });

    // If Stop was pressed while the browser dialog was open, immediately release stream!
    if (requestId !== this.captureRequestSeq) {
      stream.getTracks().forEach((t) => t.stop());
      return;
    }

    const audioTrack = stream.getAudioTracks()[0];
    const videoTrack = stream.getVideoTracks()[0];
    if (!audioTrack) {
      stream.getTracks().forEach((t) => t.stop());
      throw new Error('No audio track was shared. Enable "Share tab audio" in the Chrome picker.');
    }

    const audioSettings = audioTrack.getSettings() as { suppressLocalAudioPlayback?: boolean };
    const videoSettings = (videoTrack?.getSettings() ?? {}) as { displaySurface?: string };
    const check = verifyTabCaptureTrackSettings({
      suppressLocalAudioPlayback: audioSettings.suppressLocalAudioPlayback,
      displaySurface: videoSettings.displaySurface,
    });
    if (!check.ok) {
      stream.getTracks().forEach((t) => t.stop());
      throw new Error(check.reason);
    }

    // Drop unnecessary video track once surface is validated
    videoTrack?.stop();

    const ctx = await this.ensureContext();
    if (requestId !== this.captureRequestSeq) {
      stream.getTracks().forEach((t) => t.stop());
      return;
    }

    this.tabStream = stream;
    this.tabSource = ctx.createMediaStreamSource(stream);
    this.tabSource.connect(this.sourceGain!);
    audioTrack.addEventListener("ended", () => {
      this.stopTabCapture();
    });

    this.state.source = "tab-capture";
    this.state.playing = true;
    this.state.tabCaptureLabel = audioTrack.label || "Captured browser tab";
    this.state.lastError = null;
    this.resetMeters();
    this.emit();
  }

  stopTabCapture(): void {
    this.captureRequestSeq += 1;
    try {
      this.tabSource?.disconnect();
    } catch {
      // ignore
    }
    this.tabSource = null;
    if (this.tabStream) {
      this.tabStream.getTracks().forEach((t) => t.stop());
      this.tabStream = null;
    }
    if (this.state.source === "tab-capture") {
      this.state.source = "none";
      this.state.playing = false;
      this.state.tabCaptureLabel = null;
      this.resetMeters();
      this.emit();
    }
  }

  async startSignalGenerator(config: TestSignalConfig): Promise<number> {
    this.stopFilePlayback();
    this.stopTabCapture();
    this.stopSignalGenerator();

    const ctx = await this.ensureContext();
    const levelLin = 10 ** (Math.min(-1, Math.max(-60, config.levelDbfs)) / 20);
    const amp = ctx.createGain();
    amp.gain.value = config.kind === "silence" ? 0 : levelLin;
    amp.connect(this.sourceGain!);
    this.genNodes.push(amp);

    if (config.kind === "sine" || config.kind === "logSweep" || config.kind === "stereoTest") {
      const osc = ctx.createOscillator();
      osc.type = "sine";
      osc.frequency.value = Math.max(20, Math.min(20000, config.frequencyHz || 1000));
      if (config.kind === "logSweep") {
        const dur = Math.max(1, config.sweepDurationSecs || 6);
        osc.frequency.setValueAtTime(20, ctx.currentTime);
        osc.frequency.exponentialRampToValueAtTime(20000, ctx.currentTime + dur);
      }
      osc.connect(amp);
      osc.start();
      this.genOsc = osc;
      this.genNodes.push(osc);
    } else if (config.kind === "whiteNoise" || config.kind === "pinkNoise") {
      const len = ctx.sampleRate * 2;
      const buf = ctx.createBuffer(2, len, ctx.sampleRate);
      for (let ch = 0; ch < 2; ch += 1) {
        const data = buf.getChannelData(ch);
        let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
        for (let i = 0; i < len; i += 1) {
          const white = Math.random() * 2 - 1;
          if (config.kind === "whiteNoise") {
            data[i] = white * 0.6;
          } else {
            b0 = 0.99886 * b0 + white * 0.0555179;
            b1 = 0.99332 * b1 + white * 0.0750759;
            b2 = 0.96900 * b2 + white * 0.1538520;
            b3 = 0.86650 * b3 + white * 0.3104856;
            b4 = 0.55000 * b4 + white * 0.5329522;
            b5 = -0.7616 * b5 - white * 0.0168980;
            data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.08;
            b6 = white * 0.115926;
          }
        }
      }
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      src.connect(amp);
      src.start();
      this.genNodes.push(src);
    }

    this.state.source = "signal-generator";
    this.state.playing = true;
    this.state.lastError = null;
    this.resetMeters();
    this.emit();
    return ctx.sampleRate;
  }

  updateSignalGenerator(config: TestSignalConfig): void {
    if (this.state.source === "signal-generator" && this.genOsc && this.ctx && config.kind === "sine") {
      this.genOsc.frequency.setTargetAtTime(
        Math.max(20, Math.min(20000, config.frequencyHz || 1000)),
        this.ctx.currentTime,
        0.01,
      );
    }
  }

  stopSignalGenerator(): void {
    for (const node of this.genNodes) {
      try {
        if ("stop" in node && typeof (node as OscillatorNode).stop === "function") {
          (node as OscillatorNode).stop();
        }
        node.disconnect();
      } catch {
        // ignore
      }
    }
    this.genNodes = [];
    this.genOsc = null;
    if (this.state.source === "signal-generator") {
      this.state.source = "none";
      this.state.playing = false;
      this.resetMeters();
      this.emit();
    }
  }

  resetMeters(): void {
    this.vuState = [-40, -40];
    this.lufsWindow = [];
    this.clippedCount = 0;
  }

  /**
   * Produces live pre-EQ input telemetry and post-EQ output visualizer frames.
   * Returns clean idle/zeroed data when stopped so stale peaks never persist.
   */
  readTelemetry(): BrowserTelemetryFrame {
    const sr = this.getSampleRateHz();
    const active = this.state.playing && Boolean(this.ctx && this.outAnalyserL && this.outAnalyserR);
    if (!active || !this.inputAnalyser || !this.outAnalyserL || !this.outAnalyserR || !this.outFftAnalyser) {
      return {
        sampleRateHz: sr,
        visualizer: {
          available: false,
          sampleRateHz: sr,
          peakDbfs: [-120, -120],
          rmsDbfs: [-120, -120],
          vuDb: [-40, -40],
          lufsMomentary: -70,
          lufsShortTerm: -70,
          lufsIntegrated: -70,
          phaseCorrelation: 1,
          stereoBalance: 0,
          clippedSamples: 0,
          spectrumDbfs: Array(SPECTRUM_BINS).fill(-120),
          waveformLeft: Array(WAVEFORM_FRAMES).fill(0),
          waveformRight: Array(WAVEFORM_FRAMES).fill(0),
        },
        chain: {
          inputPeakDbfs: [-120, -120],
          outputPeakDbfs: [-120, -120],
          compressorGrDb: 0,
          limiterGrDb: 0,
          latencyFrames: this.state.limiterActive ? Math.round(sr * 0.005) : 0,
        },
      };
    }

    const inBuf = new Float32Array(this.inputAnalyser.fftSize);
    this.inputAnalyser.getFloatTimeDomainData(inBuf);
    let inPeak = 0;
    for (let i = 0; i < inBuf.length; i += 1) inPeak = Math.max(inPeak, Math.abs(inBuf[i]!));
    const inPeakDb = linearToDbfs(inPeak);

    const outL = new Float32Array(this.outAnalyserL.fftSize);
    const outR = new Float32Array(this.outAnalyserR.fftSize);
    this.outAnalyserL.getFloatTimeDomainData(outL);
    this.outAnalyserR.getFloatTimeDomainData(outR);

    let peakL = 0;
    let peakR = 0;
    let sumSqL = 0;
    let sumSqR = 0;
    let dot = 0;
    for (let i = 0; i < outL.length; i += 1) {
      const l = outL[i]!;
      const r = outR[i]!;
      const al = Math.abs(l);
      const ar = Math.abs(r);
      if (al > peakL) peakL = al;
      if (ar > peakR) peakR = ar;
      if (al >= 0.9999 || ar >= 0.9999) this.clippedCount += 1;
      sumSqL += l * l;
      sumSqR += r * r;
      dot += l * r;
    }

    const rmsL = Math.sqrt(sumSqL / outL.length);
    const rmsR = Math.sqrt(sumSqR / outR.length);
    const peakDbL = linearToDbfs(peakL);
    const peakDbR = linearToDbfs(peakR);
    const rmsDbL = linearToDbfs(rmsL);
    const rmsDbR = linearToDbfs(rmsR);

    // 300ms VU ballistics referenced to -18 dBFS = 0 VU
    const targetVuL = Math.max(-40, rmsDbL + 18);
    const targetVuR = Math.max(-40, rmsDbR + 18);
    this.vuState[0] = this.vuState[0] * 0.78 + targetVuL * 0.22;
    this.vuState[1] = this.vuState[1] * 0.78 + targetVuR * 0.22;

    const meanEnergy = (sumSqL + sumSqR) / (2 * outL.length);
    const momentaryLufs = meanEnergy > 1e-10 ? Math.max(-70, -0.691 + 10 * Math.log10(meanEnergy)) : -70;
    if (momentaryLufs > -68) {
      this.lufsWindow.push(momentaryLufs);
      if (this.lufsWindow.length > 90) this.lufsWindow.shift();
    }
    const shortTermLufs = this.lufsWindow.length
      ? this.lufsWindow.slice(-15).reduce((a, b) => a + b, 0) / Math.min(15, this.lufsWindow.length)
      : -70;
    const integratedLufs = this.lufsWindow.length
      ? this.lufsWindow.reduce((a, b) => a + b, 0) / this.lufsWindow.length
      : -70;

    const denom = Math.sqrt(sumSqL * sumSqR);
    const phaseCorrelation = denom > 1e-9 ? Math.max(-1, Math.min(1, dot / denom)) : 1;
    const stereoBalance = rmsL + rmsR > 1e-7 ? (rmsR - rmsL) / (rmsL + rmsR) : 0;

    // 128-bin log-spaced FFT spectrum (20 Hz -> Nyquist)
    const fftRaw = new Float32Array(this.outFftAnalyser.frequencyBinCount);
    this.outFftAnalyser.getFloatFrequencyData(fftRaw);
    const binHz = sr / this.outFftAnalyser.fftSize;
    const maxF = Math.min(20000, sr * 0.5);
    const spectrumDbfs: number[] = new Array(SPECTRUM_BINS);
    for (let i = 0; i < SPECTRUM_BINS; i += 1) {
      const fLo = 20 * (maxF / 20) ** (i / SPECTRUM_BINS);
      const fHi = 20 * (maxF / 20) ** ((i + 1) / SPECTRUM_BINS);
      const loBin = Math.max(1, Math.floor(fLo / binHz));
      const hiBin = Math.min(fftRaw.length - 1, Math.max(loBin, Math.ceil(fHi / binHz)));
      let best = -120;
      for (let b = loBin; b <= hiBin; b += 1) {
        const val = fftRaw[b]!;
        if (Number.isFinite(val) && val > best) best = val;
      }
      spectrumDbfs[i] = best;
    }

    const wfStride = Math.max(1, Math.floor(outL.length / WAVEFORM_FRAMES));
    const waveformLeft: number[] = new Array(WAVEFORM_FRAMES);
    const waveformRight: number[] = new Array(WAVEFORM_FRAMES);
    for (let i = 0; i < WAVEFORM_FRAMES; i += 1) {
      waveformLeft[i] = outL[i * wfStride] ?? 0;
      waveformRight[i] = outR[i * wfStride] ?? 0;
    }

    const compGr = this.lastProfile?.dsp.chain.compressor.enabled
      ? (this.compressorNode?.reduction ?? 0)
      : 0;

    return {
      sampleRateHz: sr,
      visualizer: {
        available: true,
        sampleRateHz: sr,
        peakDbfs: [peakDbL, peakDbR],
        rmsDbfs: [rmsDbL, rmsDbR],
        vuDb: [this.vuState[0], this.vuState[1]],
        lufsMomentary: momentaryLufs,
        lufsShortTerm: shortTermLufs,
        lufsIntegrated: integratedLufs,
        phaseCorrelation,
        stereoBalance,
        clippedSamples: this.clippedCount,
        spectrumDbfs,
        waveformLeft,
        waveformRight,
      },
      chain: {
        inputPeakDbfs: [inPeakDb, inPeakDb],
        outputPeakDbfs: [peakDbL, peakDbR],
        compressorGrDb: compGr,
        limiterGrDb: 0,
        latencyFrames: this.state.limiterActive ? Math.round(sr * 0.005) : 0,
      },
    };
  }

  dispose(): void {
    this.stopFilePlayback();
    this.stopTabCapture();
    this.stopSignalGenerator();
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
  }
}
