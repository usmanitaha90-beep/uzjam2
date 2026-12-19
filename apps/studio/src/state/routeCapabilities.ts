import type { DspModuleId } from "../types/uzjam";

export type AudioRouteId =
  | "browser"
  | "wasapi"
  | "chrome-desktop"
  | "native-apo"
  | "equalizer-apo";

export type CapabilitySupport = "full" | "partial" | "unsupported";

export interface RouteCapabilityRow {
  capability: string;
  browser: { status: CapabilitySupport; note: string };
  wasapi: { status: CapabilitySupport; note: string };
  chromeDesktop: { status: CapabilitySupport; note: string };
  nativeApo: { status: CapabilitySupport; note: string };
  equalizerApo: { status: CapabilitySupport; note: string };
}

export const ROUTE_CAPABILITY_MATRIX: readonly RouteCapabilityRow[] = [
  {
    capability: "Parametric EQ (8 filter kinds, L/R, 12–48 dB/oct slopes)",
    browser: { status: "full", note: "Web Audio BiquadFilterNode cascades" },
    wasapi: { status: "full", note: "64-bit Rust RBJ cascade" },
    chromeDesktop: { status: "full", note: "64-bit Rust RBJ cascade" },
    nativeApo: { status: "full", note: "Flattened into 64-slot APO ABI" },
    equalizerApo: { status: "full", note: "Exported as cascaded Filter directives" },
  },
  {
    capability: "10-Band Graphic EQ + 6 Basic Tone Controls",
    browser: { status: "full", note: "Shared engine expansion" },
    wasapi: { status: "full", note: "Shared engine expansion" },
    chromeDesktop: { status: "full", note: "Shared engine expansion" },
    nativeApo: { status: "full", note: "Flattened into APO filter slots" },
    equalizerApo: { status: "full", note: "Exported with effective smoothing" },
  },
  {
    capability: "Auto / Smooth / Curve / Allow Clipping + Bypass & Solo",
    browser: { status: "full", note: "Engine-driven effective preamp & scale" },
    wasapi: { status: "full", note: "Exact Rust parity" },
    chromeDesktop: { status: "full", note: "Exact Rust parity" },
    nativeApo: { status: "partial", note: "Preamp/smooth/bypass match; Solo via profile" },
    equalizerApo: { status: "full", note: "Exports smoothed gains, preamp & Solo" },
  },
  {
    capability: "5 ms Look-Ahead Safety Limiter",
    browser: { status: "full", note: "AudioWorklet (limiter-worklet.js)" },
    wasapi: { status: "full", note: "4x interpolated Rust look-ahead limiter" },
    chromeDesktop: { status: "full", note: "4x interpolated Rust look-ahead limiter" },
    nativeApo: { status: "full", note: "Compiled into native APO C/Rust DSP" },
    equalizerApo: { status: "unsupported", note: "Not supported by Equalizer APO syntax" },
  },
  {
    capability: "Compressor (dynamic gain reduction)",
    browser: { status: "partial", note: "Web Audio DynamicsCompressorNode" },
    wasapi: { status: "full", note: "Rust soft-knee stereo compressor + GR meter" },
    chromeDesktop: { status: "full", note: "Rust soft-knee stereo compressor + GR meter" },
    nativeApo: { status: "unsupported", note: "Fixed-ABI APO has EQ + Limiter only" },
    equalizerApo: { status: "unsupported", note: "No native dynamic compressor directive" },
  },
  {
    capability: "Bass Enhancer, Crossfeed, Stereo Width, Loudness",
    browser: { status: "unsupported", note: "Use WASAPI or Chrome-to-Desktop Rust DSP" },
    wasapi: { status: "full", note: "All 11 reorderable Rust DSP stages" },
    chromeDesktop: { status: "full", note: "All 11 reorderable Rust DSP stages" },
    nativeApo: { status: "unsupported", note: "Fixed-ABI APO has EQ + Limiter only" },
    equalizerApo: { status: "unsupported", note: "Not representable in static APO config" },
  },
  {
    capability: "FIR Convolution (WAV Impulse Response)",
    browser: { status: "unsupported", note: "Use WASAPI or Equalizer APO Convolution" },
    wasapi: { status: "full", note: "Rust direct stereo FIR convolution" },
    chromeDesktop: { status: "full", note: "Rust direct stereo FIR convolution" },
    nativeApo: { status: "unsupported", note: "Not in fixed-ABI APO struct" },
    equalizerApo: { status: "partial", note: "Supported when WAV file path is configured" },
  },
  {
    capability: "Channel Balance, Delay, Mono Folddown, L/R Swap",
    browser: { status: "partial", note: "Balance, Mono, Swap supported (no delay)" },
    wasapi: { status: "full", note: "Constant-power balance, 0–50 ms delay, mono, swap" },
    chromeDesktop: { status: "full", note: "Constant-power balance, 0–50 ms delay, mono, swap" },
    nativeApo: { status: "unsupported", note: "Not in fixed-ABI APO struct" },
    equalizerApo: { status: "full", note: "Exported as Copy & Delay directives" },
  },
  {
    capability: "Live Pre/Post DSP Metering & Gain Reduction Telemetry",
    browser: { status: "full", note: "Independent pre-EQ & post-EQ analysers" },
    wasapi: { status: "full", note: "Live audio-thread SharedChainMeter + analyzer" },
    chromeDesktop: { status: "full", note: "Live audio-thread SharedChainMeter + analyzer" },
    nativeApo: { status: "unsupported", note: "Windows loopback tap monitors output only" },
    equalizerApo: { status: "unsupported", note: "Windows loopback tap monitors output only" },
  },
  {
    capability: "Runtime Processing Verification / Scope",
    browser: { status: "full", note: "Local files & verified tab capture only" },
    wasapi: { status: "full", note: "Verified PCM route (requires distinct source/output)" },
    chromeDesktop: { status: "full", note: "Verified PCM route for selected Chrome tab" },
    nativeApo: { status: "partial", note: "Requires Microsoft driver signing & endpoint install" },
    equalizerApo: { status: "partial", note: "Config written; runtime Windows attachment unverified" },
  },
];

/**
 * Returns an honest limitation warning if a DSP rack module is unavailable on the
 * currently active audio route, so UZjam never accepts a control silently without effect.
 */
export function getModuleRouteLimitation(
  moduleId: DspModuleId,
  activeRoute: AudioRouteId,
): string | null {
  if (activeRoute === "wasapi" || activeRoute === "chrome-desktop") {
    return null; // Full 11-stage Rust DSP engine supports every module
  }
  if (activeRoute === "equalizer-apo") {
    switch (moduleId) {
      case "bassEnhancer":
      case "crossfeed":
      case "stereoWidth":
      case "loudnessCompensation":
      case "compressor":
      case "limiter":
        return "Not applied by Equalizer APO Bridge — switch to WASAPI Rust DSP Router or Chrome-to-Desktop Bridge for audible processing.";
      default:
        return null;
    }
  }
  if (activeRoute === "native-apo") {
    switch (moduleId) {
      case "bassEnhancer":
      case "crossfeed":
      case "stereoWidth":
      case "loudnessCompensation":
      case "compressor":
      case "convolution":
      case "channelRouting":
        return "Not implemented in the fixed-ABI Native Endpoint APO — use WASAPI Rust DSP Router for full 11-stage processing.";
      default:
        return null;
    }
  }
  // Browser Web Audio route
  switch (moduleId) {
    case "bassEnhancer":
    case "crossfeed":
    case "stereoWidth":
    case "loudnessCompensation":
    case "convolution":
      return "Unavailable in Browser Web Audio — use the Windows Desktop WASAPI Rust DSP Router for this stage.";
    case "channelRouting":
      return "Browser Web Audio applies Balance, Mono, and L/R Swap; L/R millisecond delay requires the Desktop Rust DSP route.";
    default:
      return null;
  }
}
