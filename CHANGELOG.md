# Changelog

## [2.0.0-dev] — Branch `uzjam-2.0` (Implementation Complete, Testing Phase Pending)

### Added
- **EQ Studio Upgrade:**
  - Integrated Profile Dock inside EQ Studio (select, save, duplicate, import, export, delete).
  - Exact 6 canonical Basic musical tone controls (`Sub-bass`, `Punch`, `Warmth`, `Vocal focus`, `Treble energy`, `Air`) defined in shared Rust (`uzjam-core`) and TypeScript (`@uzjam/engine-client`) engines.
  - Visible underlying Advanced tuning notice in Basic mode with `Inspect in Advanced` and `Flatten Advanced Filters`.
  - Explicit **10-band, 15-band, and 30-band** Advanced layouts (up to 64 filters), persisted `bankLayout`, destructive layout conversion confirmation with one-click recovery, and unclamped precise numeric entry.
  - All 4 clipping protection policies (`Auto`, `Smooth`, `Curve`, `Allow clipping`) exposed in both Basic and Advanced with separate readouts for requested preamp, applied headroom, effective gain, and limiter state, plus clipping disclaimer modal.
- **Browser Audio & Local Library Parity:**
  - `apps/studio/src/audio/browserAudioHost.ts`: full Web Audio EQ (8 filter types, multi-slope cascades, L/R channels, GEQ + 6 tone controls), real 5 ms look-ahead `AudioWorklet` limiter bundled into `dist/audio/limiter-worklet.js`, separate pre-EQ input & post-EQ output analysers, real `music-metadata` tag/cover parsing, zero fictional demo tracks, reconnectable local library, strict `URL.revokeObjectURL` cleanup, strict tab capture (`suppressLocalAudioPlayback` & surface verification) with cancellation tokens, and browser test-signal generator.
  - `apps/studio/src/views/LocalLibraryView.tsx` and staged primary/pending/backup validated browser workspace storage.
- **Modular 11-Stage Rust DSP & Workstation:**
  - Reorderable Rust DSP signal chain (`uzjam-dsp/src/chain.rs`), 14-mode Visualization Engine, Headphone Profile System (8 initial test targets, zero fabricated FR data), Windows Core Audio session mixer & GSMTC Now Playing, local WAL SQLite database (`uzjam2.db`), system tray, and detachable `2560 × 720` Corsair XENEON EDGE companion window.
  - 5-route Capability Matrix (`apps/studio/src/state/routeCapabilities.ts`) shown in Devices & Routing and surfaced as per-module warnings inside DSP Rack.
- **Prepared Regression Suites:**
  - Fixed `crates/uzjam-dsp/tests/verification_suite.rs` to run the complete 2.0-second sweep (`96,000` frames) and all 4 stages of `StereoTest` (`192,000` frames), plus Smooth PCM-vs-analysis parity, non-48 kHz edge-frequency tests, and frame-path `SharedChainMeter` telemetry tests.
  - Added `apps/studio/test/studio-integration.test.ts` and extended `tools/check-frontend-boundary.mjs` to validate all `apps/studio/src/` TypeScript files.

### Fixed
- **Smooth Analysis vs. Processing Parity:** `DspChainProcessor`, `analyze_profile`, `export_equalizer_apo_effective`, and `BrowserAudioHost` now all construct Graphic EQ & 6 tone controls via `effective_filters(smoothing_factor)`.
- **Live Frame Telemetry & Meter Identity:** `LiveEqProcessor::process` populates `SharedChainMeter` and post-DSP `RealtimeAnalyzer` directly from live audio callbacks (zero allocations), resets on Stop, and tags telemetry with explicit `meterSource` (`dsp-route`, `signal-generator`, `browser-audio`, `loopback-monitor`, `idle`).
- **APO Route Consistency:** Flattened Graphic EQ, 6 tone controls, and multi-slope cascades into `uzjam-apo-ffi` and Equalizer APO export; exposed explicit `runtimeVerified: false` and `unsupportedModules`; added previous-endpoint bypass on Direct output switch.
- **Canonical Preset Validation & Migration:** Replaced naive `Array.isArray(filters)` JSON import check with `@uzjam/engine-client` validation + v1→chain migration in `PresetsView`, EQ Studio, and `src-tauri/src/db.rs` (`upsert_preset`).
- **Light Mode Default & Accessibility:** Defaulted fresh installations/browser sessions to `light-studio` with high-contrast primary buttons, `:focus-visible` outlines, accessible nav labels/dialogs, explicit `type="button"` on cancel/close actions, and keyboard shortcuts that never hijack focused buttons or open dialogs.
- **Reconciled Repairs from `origin/fix/windows-core-reliability` (`bad1ac3`):** Integrated 1 ms bridge polling responsiveness in `extension_bridge.rs`, `editorOnly` neutral filter exclusion in `legacy-v2-adapter.ts`, and pending recovery profile sync/rejection preservation in `audio_host.rs`.

## [0.6.0] — Preserved on `backup/v0.6-audit-repair` (`3291390`)
- Initial audit repair pass on legacy `apps/web` frontend, Chrome exact-tab extension, streaming SRC, and Windows WASAPI/APO scaffolding.
