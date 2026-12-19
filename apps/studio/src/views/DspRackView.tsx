import React from "react";
import { AlertTriangle, ArrowDown, ArrowUp, Layers, Power, RotateCcw, Upload } from "lucide-react";
import { RotaryKnob } from "../components/RotaryKnob";
import { getModuleRouteLimitation, type AudioRouteId } from "../state/routeCapabilities";
import { useUzjam } from "../state/useUzjamStore";
import type { DspModuleId } from "../types/uzjam";

const MODULE_META: Record<DspModuleId, { title: string; subtitle: string; advanced: boolean }> = {
  preamp: {
    title: "Master Preamp & Auto Headroom",
    subtitle: "Applies clean 64-bit float pre-EQ gain and static headroom attenuation to prevent clipping.",
    advanced: false,
  },
  graphicEq: {
    title: "10-Band ISO Graphic EQ",
    subtitle: "Fixed octave graphic EQ bands plus Basic tone macros (edit bands on Equalizer tab).",
    advanced: false,
  },
  parametricEq: {
    title: "Parametric Equalizer Engine",
    subtitle: "Independent L/R RBJ biquad filter cascade supporting up to 64 parametric filters & 12–48 dB/oct slopes.",
    advanced: false,
  },
  bassEnhancer: {
    title: "Sub-Harmonic Bass Enhancement",
    subtitle: "Low-pass crossover split with warm harmonic synthesis and sub-20 Hz tightness control.",
    advanced: true,
  },
  crossfeed: {
    title: "BS2B Binaural Crossfeed",
    subtitle: "Blends low frequencies gently across L/R ears to reduce headphone fatigue and naturalize staging.",
    advanced: true,
  },
  stereoWidth: {
    title: "Stereo Width (Mid/Side Matrix)",
    subtitle: "Adjusts stereo image width from pure mono (0%) to natural (100%) to wide soundstage (200%).",
    advanced: true,
  },
  loudnessCompensation: {
    title: "ISO 226 Loudness Compensation",
    subtitle: "Dynamic Fletcher-Munson bass and treble contour for balanced perception at quiet listening volumes.",
    advanced: true,
  },
  compressor: {
    title: "Stereo-Linked Soft-Knee Compressor",
    subtitle: "Feed-forward dynamic range control with smooth attack/release ballistics and live GR metering.",
    advanced: true,
  },
  convolution: {
    title: "FIR Convolution Engine",
    subtitle: "Loads real mono/stereo WAV impulse responses for headphone phase correction or room acoustics.",
    advanced: true,
  },
  channelRouting: {
    title: "Channel Balance, Delay, Mono & Swap",
    subtitle: "Constant-power balance, independent L/R delay (0–50 ms), mono folddown, and L/R channel swap.",
    advanced: true,
  },
  limiter: {
    title: "5 ms Look-Ahead Safety Limiter",
    subtitle: "Stereo-linked 4× interpolated peak detector with hard ceiling protection and live GR metering.",
    advanced: true,
  },
};

export const DspRackView: React.FC = () => {
  const {
    isDesktop,
    profile,
    updateProfile,
    chainTelemetry,
    meterSource,
    audioStatus,
    eqApoStatus,
    directApoStatus,
    analysis,
    setNav,
    notify,
  } = useUzjam();
  const chain = profile.dsp.chain;
  const order = chain.moduleOrder;

  const activeRoute: AudioRouteId = !isDesktop
    ? "browser"
    : audioStatus?.running
      ? "wasapi"
      : eqApoStatus?.linked
        ? "equalizer-apo"
        : directApoStatus?.active
          ? "native-apo"
          : "wasapi";

  const activeRouteLabel =
    activeRoute === "browser"
      ? "Browser Web Audio"
      : activeRoute === "equalizer-apo"
        ? "Equalizer APO Bridge"
        : activeRoute === "native-apo"
          ? "UZjam Endpoint APO"
          : "WASAPI Rust DSP (Full 11-Stage)";

  const moveModule = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= order.length) return;
    updateProfile((prev) => {
      const next = [...prev.dsp.chain.moduleOrder];
      const [item] = next.splice(index, 1);
      next.splice(target, 0, item);
      prev.dsp.chain.moduleOrder = next;
      return prev;
    }, true);
  };

  const resetOrder = () => {
    updateProfile((prev) => {
      prev.dsp.chain.moduleOrder = [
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
      return prev;
    }, true);
    notify("Restored default DSP signal chain order", "info");
  };

  const isEnabled = (id: DspModuleId): boolean => {
    switch (id) {
      case "preamp":
        return profile.dsp.enabled;
      case "graphicEq":
        return chain.graphicEq.enabled;
      case "parametricEq":
        return profile.filters.some((f) => f.enabled);
      case "bassEnhancer":
        return chain.bassEnhancer.enabled;
      case "crossfeed":
        return chain.crossfeed.enabled;
      case "stereoWidth":
        return chain.stereoWidth.enabled;
      case "loudnessCompensation":
        return chain.loudnessCompensation.enabled;
      case "compressor":
        return chain.compressor.enabled;
      case "convolution":
        return chain.convolution.enabled;
      case "channelRouting":
        return chain.channelRouting.enabled;
      case "limiter":
        return profile.dsp.limiterEnabled;
    }
  };

  const toggleModule = (id: DspModuleId) => {
    updateProfile((p) => {
      switch (id) {
        case "preamp":
          p.dsp.enabled = !p.dsp.enabled;
          break;
        case "graphicEq":
          p.dsp.chain.graphicEq.enabled = !p.dsp.chain.graphicEq.enabled;
          break;
        case "parametricEq": {
          const anyOn = p.filters.some((f) => f.enabled);
          p.filters = p.filters.map((f) => ({ ...f, enabled: !anyOn }));
          break;
        }
        case "bassEnhancer":
          p.dsp.chain.bassEnhancer.enabled = !p.dsp.chain.bassEnhancer.enabled;
          break;
        case "crossfeed":
          p.dsp.chain.crossfeed.enabled = !p.dsp.chain.crossfeed.enabled;
          break;
        case "stereoWidth":
          p.dsp.chain.stereoWidth.enabled = !p.dsp.chain.stereoWidth.enabled;
          break;
        case "loudnessCompensation":
          p.dsp.chain.loudnessCompensation.enabled = !p.dsp.chain.loudnessCompensation.enabled;
          break;
        case "compressor":
          p.dsp.chain.compressor.enabled = !p.dsp.chain.compressor.enabled;
          break;
        case "convolution":
          p.dsp.chain.convolution.enabled = !p.dsp.chain.convolution.enabled;
          break;
        case "channelRouting":
          p.dsp.chain.channelRouting.enabled = !p.dsp.chain.channelRouting.enabled;
          break;
        case "limiter":
          p.dsp.limiterEnabled = !p.dsp.limiterEnabled;
          break;
      }
      return p;
    }, true);
  };

  const resetModule = (id: DspModuleId) => {
    updateProfile((p) => {
      switch (id) {
        case "preamp":
          p.dsp.preampDb = 0;
          p.dsp.safetyMarginDb = 0.3;
          p.dsp.headroomMode = "auto";
          break;
        case "graphicEq":
          p.dsp.chain.graphicEq = {
            enabled: false,
            bandsDb: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
            subBassDb: 0,
            punchDb: 0,
            warmthDb: 0,
            vocalFocusDb: 0,
            trebleEnergyDb: 0,
            airDb: 0,
          };
          break;
        case "bassEnhancer":
          p.dsp.chain.bassEnhancer = {
            enabled: false,
            frequencyHz: 85,
            gainDb: 3,
            harmonicsMix: 0.25,
            tightness: 0.35,
          };
          break;
        case "crossfeed":
          p.dsp.chain.crossfeed = { enabled: false, cutoffHz: 700, feedDb: 4.5, preset: "default" };
          break;
        case "stereoWidth":
          p.dsp.chain.stereoWidth = { enabled: false, width: 1 };
          break;
        case "loudnessCompensation":
          p.dsp.chain.loudnessCompensation = {
            enabled: false,
            referenceSplDb: 80,
            listeningSplDb: 68,
            strength: 0.65,
          };
          break;
        case "compressor":
          p.dsp.chain.compressor = {
            enabled: false,
            thresholdDb: -18,
            ratio: 3,
            attackMs: 10,
            releaseMs: 120,
            kneeDb: 6,
            makeupGainDb: 0,
          };
          break;
        case "convolution":
          p.dsp.chain.convolution = {
            enabled: false,
            irName: null,
            irPath: null,
            dryWet: 1,
            gainDb: 0,
            impulseLeft: null,
            impulseRight: null,
          };
          break;
        case "channelRouting":
          p.dsp.chain.channelRouting = {
            enabled: false,
            balance: 0,
            leftDelayMs: 0,
            rightDelayMs: 0,
            mono: false,
            swapLr: false,
          };
          break;
        case "limiter":
          p.dsp.limiterEnabled = false;
          p.dsp.safetyMarginDb = 0.3;
          break;
      }
      return p;
    }, true);
  };

  const handleLoadWavFile = async (file: File) => {
    try {
      const buf = await file.arrayBuffer();
      const view = new DataView(buf);
      if (buf.byteLength < 44 || String.fromCharCode(view.getUint8(0), view.getUint8(1), view.getUint8(2), view.getUint8(3)) !== "RIFF") {
        notify("Please select a standard uncompressed WAV impulse response file.", "danger");
        return;
      }
      const audioCtx = new AudioContext();
      const decoded = await audioCtx.decodeAudioData(buf.slice(0));
      const maxTaps = Math.min(decoded.length, 4096);
      const left = Array.from(decoded.getChannelData(0).slice(0, maxTaps));
      const right = Array.from(
        (decoded.numberOfChannels > 1 ? decoded.getChannelData(1) : decoded.getChannelData(0)).slice(
          0,
          maxTaps,
        ),
      );
      await audioCtx.close();
      updateProfile((p) => {
        p.dsp.chain.convolution.enabled = true;
        p.dsp.chain.convolution.irName = file.name;
        p.dsp.chain.convolution.impulseLeft = left;
        p.dsp.chain.convolution.impulseRight = right;
        return p;
      }, true);
      notify(`Loaded impulse response "${file.name}" (${maxTaps} taps)`, "safe");
    } catch (e) {
      notify(`Could not decode WAV impulse response: ${String(e)}`, "danger");
    }
  };

  const renderControls = (id: DspModuleId) => {
    switch (id) {
      case "preamp":
        return (
          <div style={{ display: "flex", gap: 18, alignItems: "center", flexWrap: "wrap" }}>
            <RotaryKnob
              label="USER PREAMP"
              value={profile.dsp.preampDb}
              min={-24}
              max={12}
              bipolar
              unit="dB"
              onChange={(v) => updateProfile((p) => { p.dsp.preampDb = v; return p; }, true)}
            />
            <RotaryKnob
              label="SAFETY MARGIN"
              value={profile.dsp.safetyMarginDb}
              min={0}
              max={6}
              defaultValue={0.3}
              unit="dB"
              onChange={(v) => updateProfile((p) => { p.dsp.safetyMarginDb = v; return p; }, true)}
            />
            <div className="uz-well mono" style={{ fontSize: 12 }}>
              Effective Preamp: <strong>{(analysis?.analysis.headroom.effectivePreampDb ?? 0).toFixed(2)} dB</strong>
              <br />
              Auto Headroom Attenuation: <strong>−{(analysis?.analysis.headroom.appliedHeadroomDb ?? 0).toFixed(2)} dB</strong>
            </div>
          </div>
        );

      case "graphicEq":
      case "parametricEq":
        return (
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
            <span style={{ fontSize: 12, color: "var(--text-secondary)" }}>
              {id === "graphicEq"
                ? `10 ISO bands + 6 Basic tone controls (${chain.graphicEq.enabled ? "Active" : "Bypassed"})`
                : `${profile.filters.filter((f) => f.enabled).length} of ${profile.filters.length} parametric filters active`}
            </span>
            <button className="uz-btn sm" onClick={() => setNav("equalizer")}>
              Open in Equalizer
            </button>
          </div>
        );

      case "bassEnhancer":
        return (
          <div style={{ display: "flex", gap: 18, flexWrap: "wrap" }}>
            <RotaryKnob
              label="CROSSOVER"
              value={chain.bassEnhancer.frequencyHz}
              min={40}
              max={200}
              step={1}
              precision={0}
              defaultValue={85}
              unit="Hz"
              onChange={(v) => updateProfile((p) => { p.dsp.chain.bassEnhancer.frequencyHz = v; return p; }, true)}
            />
            <RotaryKnob
              label="WEIGHT"
              value={chain.bassEnhancer.gainDb}
              min={0}
              max={12}
              defaultValue={3}
              unit="dB"
              onChange={(v) => updateProfile((p) => { p.dsp.chain.bassEnhancer.gainDb = v; return p; }, true)}
            />
            <RotaryKnob
              label="HARMONICS"
              value={chain.bassEnhancer.harmonicsMix * 100}
              min={0}
              max={100}
              step={1}
              precision={0}
              defaultValue={25}
              unit="%"
              onChange={(v) => updateProfile((p) => { p.dsp.chain.bassEnhancer.harmonicsMix = v / 100; return p; }, true)}
            />
            <RotaryKnob
              label="TIGHTNESS"
              value={chain.bassEnhancer.tightness * 100}
              min={0}
              max={100}
              step={1}
              precision={0}
              defaultValue={35}
              unit="%"
              onChange={(v) => updateProfile((p) => { p.dsp.chain.bassEnhancer.tightness = v / 100; return p; }, true)}
            />
          </div>
        );

      case "crossfeed":
        return (
          <div style={{ display: "flex", gap: 16, alignItems: "center", flexWrap: "wrap" }}>
            <div className="uz-seg">
              {[
                { id: "default", label: "Studio 700/4.5", fc: 700, feed: 4.5 },
                { id: "cmoy", label: "Chu Moy 700/6.0", fc: 700, feed: 6.0 },
                { id: "jmeier", label: "Jan Meier 650/9.5", fc: 650, feed: 9.5 },
              ].map((pr) => (
                <button
                  key={pr.id}
                  className={chain.crossfeed.preset === pr.id ? "active" : ""}
                  onClick={() =>
                    updateProfile((p) => {
                      p.dsp.chain.crossfeed.preset = pr.id;
                      p.dsp.chain.crossfeed.cutoffHz = pr.fc;
                      p.dsp.chain.crossfeed.feedDb = pr.feed;
                      return p;
                    }, true)
                  }
                >
                  {pr.label}
                </button>
              ))}
            </div>
            <RotaryKnob
              label="CUTOFF"
              value={chain.crossfeed.cutoffHz}
              min={300}
              max={1600}
              step={10}
              precision={0}
              defaultValue={700}
              unit="Hz"
              onChange={(v) => updateProfile((p) => { p.dsp.chain.crossfeed.cutoffHz = v; p.dsp.chain.crossfeed.preset = "custom"; return p; }, true)}
            />
            <RotaryKnob
              label="FEED ATTEN"
              value={chain.crossfeed.feedDb}
              min={1}
              max={15}
              defaultValue={4.5}
              unit="dB"
              onChange={(v) => updateProfile((p) => { p.dsp.chain.crossfeed.feedDb = v; p.dsp.chain.crossfeed.preset = "custom"; return p; }, true)}
            />
          </div>
        );

      case "stereoWidth":
        return (
          <div style={{ display: "flex", gap: 16, alignItems: "center" }}>
            <RotaryKnob
              label="WIDTH"
              value={chain.stereoWidth.width * 100}
              min={0}
              max={200}
              step={1}
              precision={0}
              defaultValue={100}
              unit="%"
              onChange={(v) => updateProfile((p) => { p.dsp.chain.stereoWidth.width = v / 100; return p; }, true)}
            />
            <span style={{ fontSize: 12, color: "var(--text-secondary)" }}>
              0% = Pure Mono · 100% = Natural Stereo · 125–150% = Gentle Soundstage Expansion
            </span>
          </div>
        );

      case "loudnessCompensation":
        return (
          <div style={{ display: "flex", gap: 18, flexWrap: "wrap" }}>
            <RotaryKnob
              label="REF SPL"
              value={chain.loudnessCompensation.referenceSplDb}
              min={70}
              max={90}
              step={1}
              precision={0}
              defaultValue={80}
              unit="dB"
              onChange={(v) => updateProfile((p) => { p.dsp.chain.loudnessCompensation.referenceSplDb = v; return p; }, true)}
            />
            <RotaryKnob
              label="LISTENING SPL"
              value={chain.loudnessCompensation.listeningSplDb}
              min={40}
              max={85}
              step={1}
              precision={0}
              defaultValue={68}
              unit="dB"
              onChange={(v) => updateProfile((p) => { p.dsp.chain.loudnessCompensation.listeningSplDb = v; return p; }, true)}
            />
            <RotaryKnob
              label="CONTOUR"
              value={chain.loudnessCompensation.strength * 100}
              min={0}
              max={100}
              step={1}
              precision={0}
              defaultValue={65}
              unit="%"
              onChange={(v) => updateProfile((p) => { p.dsp.chain.loudnessCompensation.strength = v / 100; return p; }, true)}
            />
          </div>
        );

      case "compressor":
        return (
          <div style={{ display: "flex", gap: 14, alignItems: "center", flexWrap: "wrap" }}>
            <RotaryKnob label="THRESH" value={chain.compressor.thresholdDb} min={-48} max={0} defaultValue={-18} unit="dB" onChange={(v) => updateProfile((p) => { p.dsp.chain.compressor.thresholdDb = v; return p; }, true)} />
            <RotaryKnob label="RATIO" value={chain.compressor.ratio} min={1} max={16} step={0.1} defaultValue={3} unit=":1" onChange={(v) => updateProfile((p) => { p.dsp.chain.compressor.ratio = v; return p; }, true)} />
            <RotaryKnob label="ATTACK" value={chain.compressor.attackMs} min={0.5} max={100} step={0.5} defaultValue={10} unit="ms" onChange={(v) => updateProfile((p) => { p.dsp.chain.compressor.attackMs = v; return p; }, true)} />
            <RotaryKnob label="RELEASE" value={chain.compressor.releaseMs} min={20} max={1000} step={5} precision={0} defaultValue={120} unit="ms" onChange={(v) => updateProfile((p) => { p.dsp.chain.compressor.releaseMs = v; return p; }, true)} />
            <RotaryKnob label="KNEE" value={chain.compressor.kneeDb} min={0} max={24} defaultValue={6} unit="dB" onChange={(v) => updateProfile((p) => { p.dsp.chain.compressor.kneeDb = v; return p; }, true)} />
            <RotaryKnob label="MAKEUP" value={chain.compressor.makeupGainDb} min={-6} max={18} bipolar unit="dB" onChange={(v) => updateProfile((p) => { p.dsp.chain.compressor.makeupGainDb = v; return p; }, true)} />
            <div className="uz-well mono" style={{ minWidth: 115 }}>
              <div style={{ fontSize: 10, color: "var(--text-muted)" }}>GAIN REDUCTION</div>
              <div style={{ fontSize: 14, fontWeight: 700, color: chainTelemetry.compressorGrDb < -0.2 ? "var(--warn)" : "var(--safe)" }}>
                {chainTelemetry.compressorGrDb.toFixed(1)} dB
              </div>
            </div>
          </div>
        );

      case "convolution":
        return (
          <div style={{ display: "flex", gap: 16, alignItems: "center", flexWrap: "wrap" }}>
            <label className="uz-btn sm" style={{ cursor: "pointer" }}>
              <Upload size={13} /> Load WAV Impulse Response
              <input
                type="file"
                accept=".wav,audio/wav"
                hidden
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void handleLoadWavFile(file);
                }}
              />
            </label>
            <span className="mono" style={{ fontSize: 11.5, color: "var(--text-secondary)" }}>
              {chain.convolution.irName
                ? `${chain.convolution.irName} (${chain.convolution.impulseLeft?.length || 0} taps)`
                : "No impulse response loaded"}
            </span>
            <RotaryKnob
              label="DRY / WET"
              value={chain.convolution.dryWet * 100}
              min={0}
              max={100}
              step={1}
              precision={0}
              defaultValue={100}
              unit="%"
              onChange={(v) => updateProfile((p) => { p.dsp.chain.convolution.dryWet = v / 100; return p; }, true)}
            />
            <RotaryKnob
              label="TRIM"
              value={chain.convolution.gainDb}
              min={-18}
              max={18}
              bipolar
              unit="dB"
              onChange={(v) => updateProfile((p) => { p.dsp.chain.convolution.gainDb = v; return p; }, true)}
            />
          </div>
        );

      case "channelRouting":
        return (
          <div style={{ display: "flex", gap: 16, alignItems: "center", flexWrap: "wrap" }}>
            <RotaryKnob
              label="BALANCE"
              value={chain.channelRouting.balance * 100}
              min={-100}
              max={100}
              step={1}
              precision={0}
              bipolar
              unit="%"
              onChange={(v) => updateProfile((p) => { p.dsp.chain.channelRouting.balance = v / 100; return p; }, true)}
            />
            <RotaryKnob
              label="LEFT DELAY"
              value={chain.channelRouting.leftDelayMs}
              min={0}
              max={50}
              step={0.1}
              unit="ms"
              onChange={(v) => updateProfile((p) => { p.dsp.chain.channelRouting.leftDelayMs = v; return p; }, true)}
            />
            <RotaryKnob
              label="RIGHT DELAY"
              value={chain.channelRouting.rightDelayMs}
              min={0}
              max={50}
              step={0.1}
              unit="ms"
              onChange={(v) => updateProfile((p) => { p.dsp.chain.channelRouting.rightDelayMs = v; return p; }, true)}
            />
            <button
              className={`uz-btn sm ${chain.channelRouting.mono ? "active" : ""}`}
              onClick={() => updateProfile((p) => { p.dsp.chain.channelRouting.mono = !p.dsp.chain.channelRouting.mono; return p; }, true)}
            >
              Mono Sum
            </button>
            <button
              className={`uz-btn sm ${chain.channelRouting.swapLr ? "active" : ""}`}
              onClick={() => updateProfile((p) => { p.dsp.chain.channelRouting.swapLr = !p.dsp.chain.channelRouting.swapLr; return p; }, true)}
            >
              Swap L / R
            </button>
          </div>
        );

      case "limiter":
        return (
          <div style={{ display: "flex", gap: 18, alignItems: "center", flexWrap: "wrap" }}>
            <RotaryKnob
              label="CEILING"
              value={-profile.dsp.safetyMarginDb}
              min={-6}
              max={0}
              defaultValue={-0.3}
              unit="dBFS"
              onChange={(v) => updateProfile((p) => { p.dsp.safetyMarginDb = Math.abs(v); return p; }, true)}
            />
            <div className="uz-well mono" style={{ fontSize: 12 }}>
              Look-ahead Latency: <strong>5.0 ms ({chainTelemetry.latencyFrames} frames)</strong>
              <br />
              Limiter GR: <strong>{chainTelemetry.limiterGrDb.toFixed(2)} dB</strong>
            </div>
          </div>
        );
    }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "var(--gap)" }}>
      <div className="uz-panel" style={{ padding: "10px 14px", flexDirection: "row", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <Layers size={16} color="var(--accent-bright)" />
          <div>
            <div style={{ fontWeight: 700, fontSize: 14 }}>Modular DSP Signal Chain</div>
            <div style={{ fontSize: 11, color: "var(--text-muted)" }}>
              Real 64-bit internal Rust DSP stages · Reorder modules freely · Advanced modules disabled by default
            </div>
          </div>
        </div>
        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <span className="uz-badge accent">ROUTE: {activeRouteLabel}</span>
          <span className="uz-badge">
            {meterSource === "dsp-route" || meterSource === "signal-generator" || meterSource === "browser-audio"
              ? `IN ${chainTelemetry.inputPeakDbfs[0] > -90 ? chainTelemetry.inputPeakDbfs[0].toFixed(1) : "−∞"} dB → OUT ${chainTelemetry.outputPeakDbfs[0] > -90 ? chainTelemetry.outputPeakDbfs[0].toFixed(1) : "−∞"} dB`
              : "DSP METERS IDLE (NO ACTIVE DSP PCM ROUTE)"}
          </span>
          <button type="button" className="uz-btn sm" onClick={resetOrder}>
            <RotateCcw size={12} /> Reset Chain Order
          </button>
        </div>
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        {order.map((id, idx) => {
          const meta = MODULE_META[id];
          const enabled = isEnabled(id);
          const limitation = getModuleRouteLimitation(id, activeRoute);
          return (
            <section
              key={id}
              className="uz-panel"
              style={{
                borderColor: enabled ? "color-mix(in srgb, var(--accent) 45%, transparent)" : undefined,
              }}
            >
              <div className="uz-panel-header" style={{ flexWrap: "wrap" }}>
                <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                  <span className="mono uz-badge">{String(idx + 1).padStart(2, "0")}</span>
                  <span className={`uz-led ${enabled ? "on" : ""}`} />
                  <div>
                    <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                      <span style={{ fontWeight: 700, fontSize: 13 }}>{meta.title}</span>
                      {limitation && (
                        <span className="uz-badge warn">
                          <AlertTriangle size={11} /> NOT APPLIED ON {activeRouteLabel.toUpperCase()}
                        </span>
                      )}
                    </div>
                    <div style={{ fontSize: 11.5, color: "var(--text-secondary)" }}>{meta.subtitle}</div>
                  </div>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
                  <button type="button" className="uz-btn sm" disabled={idx === 0} onClick={() => moveModule(idx, -1)} title="Move earlier in signal chain">
                    <ArrowUp size={12} />
                  </button>
                  <button type="button" className="uz-btn sm" disabled={idx === order.length - 1} onClick={() => moveModule(idx, 1)} title="Move later in signal chain">
                    <ArrowDown size={12} />
                  </button>
                  <button type="button" className="uz-btn sm" onClick={() => resetModule(id)} title="Reset module parameters">
                    <RotateCcw size={12} />
                  </button>
                  <button
                    type="button"
                    className={`uz-btn sm ${enabled ? "primary" : ""}`}
                    onClick={() => toggleModule(id)}
                  >
                    <Power size={12} /> {enabled ? "ON" : "OFF"}
                  </button>
                </div>
              </div>
              {limitation && (
                <div
                  className="uz-well"
                  style={{
                    borderColor: "var(--warn)",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 10,
                    fontSize: 11.5,
                    flexWrap: "wrap",
                  }}
                >
                  <span style={{ color: "var(--warn)" }}>{limitation}</span>
                  <button type="button" className="uz-btn sm" onClick={() => setNav("devices")}>
                    Configure Supported Route
                  </button>
                </div>
              )}
              <div style={{ opacity: enabled ? 1 : 0.55 }}>{renderControls(id)}</div>
            </section>
          );
        })}
      </div>
    </div>
  );
};
