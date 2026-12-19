# UZjam 2.0 Architecture

## Modular Layer Separation

UZjam 2.0 strictly separates portable DSP and profile contracts from platform-specific audio routing and UI presentation:

```text
apps/studio/ (React 19 + TypeScript Workstation & XENEON EDGE Companion)
  ├── state/profileValidation.ts   Canonical validation, v1->chain migration, staged browser storage
  ├── state/routeCapabilities.ts   5-route capability matrix & per-module warnings
  ├── audio/browserAudioHost.ts    Web Audio L/R biquads, 5 ms AudioWorklet limiter, pre/post analysers, music-metadata
  ├── api/bridge.ts                Unified Desktop (Tauri IPC) / Browser (@uzjam/engine-client) bridge
  └── views/* + edge/EdgeCompanion.tsx
          │
          ├── Browser runtime ──▶ packages/uzjam-engine-client/ (BrowserUzjamEngineClient, validation, DSP analysis)
          │                       packages/uzjam-contract/      (Canonical TypeScript schema & legacy V2 adapter)
          │
          └── Windows Desktop ──▶ src-tauri/ (Tauri v2 Host)
                                    ├── audio_host.rs            WASAPI / Extension / SignalGen stream host & live meters
                                    ├── equalizer_apo_bridge.rs  Opt-in Equalizer APO sync (runtime_verified: false)
                                    ├── endpoint_apo.rs          Direct Windows APO property-store bridge
                                    ├── extension_bridge.rs      127.0.0.1 paired WebSocket server for Chrome extension
                                    ├── windows_mixer.rs         Core Audio master volume, sessions, GSMTC, CPU/RAM, autostart
                                    └── db.rs                    Local WAL SQLite store (uzjam2.db) with validate-before-write
                                          │
                                          ├── crates/uzjam-core/     Portable profile, 6 Basic tone specs, 13 presets, headphones, AutoEQ
                                          ├── crates/uzjam-dsp/      64-bit RBJ biquads, DC->Nyquist headroom, 11-stage chain, limiter, FFT/VU/LUFS
                                          ├── crates/uzjam-audio/    Platform-neutral AudioBackend trait + Windows WASAPI adapter + loopback monitor
                                          └── crates/uzjam-apo-ffi/  64-slot real-time C ABI for Windows endpoint APO
```

## Non-Negotiable Architectural Invariants

1. **Engine-Owned DSP Math (`tools/check-frontend-boundary.mjs`):** Neither `apps/studio` nor `apps/web` implements biquad response or headroom peak-scanning formulas. Browser analysis delegates to `BrowserUzjamEngineClient`; Desktop analysis delegates to Rust `uzjam-dsp`.
2. **Single Canonical Profile Contract:** `schema/uzjam-profile.schema.json`, `packages/uzjam-contract`, `packages/uzjam-engine-client`, and `crates/uzjam-core` share identical `schemaVersion: 1` contracts including `slopeDbPerOct`, `bankLayout` (`10 | 15 | 30`), and `dsp.chain` (with legacy v1 migration and 5→6 tone-control aliases).
3. **Analysis / Processing Parity:** Both `analyze_profile` and `DspChainProcessor` (plus `export_equalizer_apo_effective` and `BrowserAudioHost`) call `effective_filters(smoothing_factor)` so Smooth-mode positive-gain scaling, multi-slope cascades, and effective preamp match identically across displayed curves and processed PCM audio.
4. **Full-Bandwidth Headroom Safety:** Headroom scanning sweeps DC through Nyquist (`sampleRateHz / 2`) plus analytical biquad extrema and all Graphic/Tone/Parametric filter centers at the active route's actual sample rate (never hardcoded to 48 kHz or restricted to 20 Hz–20 kHz).
5. **Lock-Free / Allocation-Free Audio Callback Telemetry:** `LiveEqProcessor` processes audio frames without allocations and atomically publishes block peaks and compressor/limiter gain reduction to `SharedChainMeter` plus post-DSP samples to `RealtimeAnalyzer`. Meter snapshots explicitly report `meterSource` (`dsp-route`, `signal-generator`, `browser-audio`, `loopback-monitor`, or `idle`) and reset on Stop.
6. **Honest Platform & Route Boundaries:** Windows Core Audio / WASAPI code lives strictly inside `crates/uzjam-audio` (`#[cfg(windows)]`) and `src-tauri/`. Android (`AAudio/Oboe`), macOS (`CoreAudio`), Linux (`PipeWire`), and iOS adapters are isolated architectural targets, not claimed implemented.

## Repository Layout

```text
apps/studio/                 React 19 + TypeScript workstation & 2560x720 XENEON EDGE companion
apps/web/                    Legacy V2 browser app & canonical 5 ms limiter worklet source
crates/uzjam-core/           Portable Rust profile model, validation, presets, headphones, AutoEQ
crates/uzjam-dsp/            Portable Rust 11-stage DSP engine, headroom, metering, signal generator
crates/uzjam-audio/          Audio backend trait, WASAPI router, loopback monitor, hardware signal output
crates/uzjam-apo-ffi/        Real-time C ABI for Windows endpoint APO
extensions/chrome/           Exact-tab Chrome audio capture extension (MV3)
packages/uzjam-contract/     Canonical TypeScript profile contract & legacy V2 adapter
packages/uzjam-engine-client/ Browser engine client, validator, and DSP analysis
schema/                      Canonical JSON Schema (draft 2020-12)
src-tauri/                   Windows Tauri v2 desktop host, SQLite store, tray, multi-window sync
tools/                       Schema validation, frontend boundary check, release & extension scripts
windows/apo/                 Windows endpoint-effect APO C++ COM/INF sources
```
