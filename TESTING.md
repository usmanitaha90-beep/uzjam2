# UZjam 2.0 Testing & Verification Plan

> **Important distinction:** During the fixes-first implementation phase, only **compilation, TypeScript typechecking, Vite production bundling, JSON Schema validation, and static frontend-boundary checks** were executed. Full behavioral test execution, live browser/desktop listening, hardware validation, and release-mode benchmarking belong to the **subsequent testing phase**.

## 1. Checks Already Run During Implementation

Recorded against `uzjam-2.0`:
- `cargo check --workspace --all-targets` — passed (0 errors, 0 warnings)
- `npm run typecheck` (`@uzjam/contract`, `@uzjam/engine-client`, `apps/studio`) — passed (0 errors)
- `npm run build:studio` (`vite build`) — passed (confirmed `dist/audio/limiter-worklet.js` present)
- `npm run validate:schema` — passed
- `npm run check:frontend-boundary` — passed across `apps/web/src/app.js` and all 25 `apps/studio/src/` TypeScript files
- `esbuild` syntax parse check on `apps/studio/test/studio-integration.test.ts` — passed

## 2. Automated Regression Suites Prepared for the Testing Phase

Run all suites and record exact commit SHA, commands, and pass/fail outcomes:

```powershell
# Rust workspace unit + integration + DSP mathematical verification tests
cargo test --workspace --all-targets

# Release-mode DSP soak & throughput benchmark
cargo test --release -p uzjam-dsp --test verification_suite -- --nocapture

# TypeScript contract, engine-client, Studio integration, legacy web, Chrome extension, DSP ref & boundary checks
npm test
npm run validate:schema
```

### What the Prepared Automated Suites Cover
- **`crates/uzjam-dsp/tests/verification_suite.rs`**:
  - Parametric peak (+8.5 dB @ 2.5 kHz), deep notch (> 35 dB attenuation), and 12 vs 24 dB/oct high-pass slope verification against sine PCM.
  - **Smooth-mode PCM-vs-analysis parity** across Graphic EQ + all 6 Basic tone controls (`Sub-bass`, `Punch`, `Warmth`, `Vocal focus`, `Treble energy`, `Air`) within `±0.15 dB`.
  - **Non-48 kHz sample rates (`44.1 kHz`, `96 kHz`)** and near-Nyquist shelf (`18 kHz` +18 dB) full-bandwidth headroom & PCM ceiling verification.
  - **Complete 2.0-second Log Sweep (`96,000` frames @ 48 kHz, `-3.0 dBFS` input)**, full 1.0-second Pink/White noise across all 13 built-in presets, and **complete 4.0-second `StereoTest` (`192,000` frames)** verifying all 4 stages (Left-only, Right-only, In-phase, Out-of-phase).
  - Live frame-by-frame (`process_stereo_frame`) `SharedChainMeter` peak & compressor/limiter GR verification.
  - 10-second full-chain soak (`480,000` frames @ 48 kHz, 20 PEQ + 10 GEQ + Bass + Crossfeed + Width + Comp + Limiter).
- **`src-tauri/src/audio_host.rs` & `extension_bridge.rs`**:
  - Live profile updates retained for exact route recovery (both running and idle/disconnected); rejected invalid updates preserve prior valid recovery profile.
  - `LiveEqProcessor::process` populates `SharedChainMeter` and post-DSP `RealtimeAnalyzer`.
  - Incomplete WebSocket bridge handshake bounded before authentication.
- **`apps/studio/test/studio-integration.test.ts`**:
  - Light mode default & explicit user theme persistence.
  - Exact 6 Basic tone controls + shared engine Smooth parity.
  - Explicit 10/15/30-band layouts & `bankLayout` persistence.
  - All 4 clipping policies (`Allow clipping` clears auto headroom + limiter; re-enabling limiter updates policy cleanly).
  - Lossless legacy v1 import migration (without `dsp.chain`), all 8 filter kinds, unclamped finite values, rejection of malformed JSON / `schemaVersion: 999` / duplicate filter IDs, and staged backup recovery.
  - Local file reconnection without duplication & strict `getDisplayMedia` suppression/surface verification.
  - 5-route capability matrix & per-module warnings.

## 3. Manual, Browser, Listening & Hardware Validation Checklist (Testing Phase)

1. **Browser Studio Session (`npm run dev:studio`)**:
   - Fresh profile opens in Light Studio theme; switching to dark theme persists on reload.
   - Load local FLAC/WAV/MP3 tracks in Local Library; verify parsed title/artist/album/cover art; test playback, seeking, EQ changes, 5 ms limiter toggle, and pre/post-EQ meters; reload and reconnect file without duplicates.
   - Verify Browser Tab Capture requires confirmed local-audio suppression and cancels cleanly if stopped mid-prompt.
   - Test corrupt/unsupported audio file error message, Save Profile Cancel/Close buttons, keyboard navigation, and invalid JSON import rejection.
2. **Windows 11 Desktop Session (`npm run desktop:dev`)**:
   - Device switching (including external USB DAC such as Topping DX5 II), automatic device-profile recall, per-app session mixer levels/mute, GSMTC Now Playing transport.
   - Hardware Test Signal Generator through live Rust DSP; verify L/R meters, VU/Spectrum switch, and `meterSource` badge transitions (`SIGNAL GENERATOR` → `LOOPBACK MONITOR` / `IDLE`).
   - WASAPI Rust DSP route start/stop/unplug-recovery (verify latest EQ profile restores on reconnect) and Chrome Exact-Tab Bridge end-to-end capture.
   - Equalizer APO Live Bridge (opt-in only when authorized): confirm `config.uzjam.backup.txt` creation, effective smoothed filter export, honest `unverified` badge, and clean disconnect restoration.
   - **Corsair XENEON EDGE (`2560 × 720`)**: launch companion window onto `2560 × 720` display, test Hybrid / Spectrum / Dual-VU layouts, touch presets/bypass/volume/output switching, brightness dimmer, and real-time sync with main window.
   - Measure actual idle CPU %, active 60/30/15 FPS CPU %, minimized pause behavior, and RAM usage against targets (< 2% idle CPU, < 250 MB RAM) and record measured numbers — never estimate.
3. **External Conformance Remaining Open**:
   - Formal ITU-R BS.1770-4 / EBU R128 true-peak conformance measurement.
   - Long-duration (hours) USB DAC clock-drift soak.
   - Signed installer/uninstaller & Microsoft-signed APO installation verification.
