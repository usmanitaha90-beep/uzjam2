# UZjam 2.0 Testing & Verification Record

Recorded **19 December 2026** against branch `uzjam-2.0`, commit **`f573c258e8fb73e7ec56ea2186a099778a389ba1`** (`f573c25`).

## 1. Automated Verification Results (All Executed & Passing)

| Command | Scope | Outcome |
| --- | --- | --- |
| `npm run typecheck` | `@uzjam/contract`, `@uzjam/engine-client`, `apps/studio` | **PASS** (0 errors) |
| `npm run test:engine` | Contract adapters, RBJ DSP, DC→Nyquist headroom, 5 ms browser limiter, preset files | **PASS** (23/23) |
| `npm run test:studio` | Light mode default, 6 tone controls, 10/15/30 layouts, 4 clipping policies, legacy v1 migration, backup recovery, reconnect, tab capture, 5-route matrix | **PASS** (8/8) |
| `npm run test:web` | Legacy web UI, live faders, persistence, recovery, session flush | **PASS** (23/23) |
| `npm run test:extension` | Chrome MV3 permission boundary, bounded PCM transport, audio worklet | **PASS** (20/20) |
| `npm run test:dsp-reference` | Reference biquad & response checks | **PASS** |
| `npm run check:frontend-boundary` | Enforces engine-owned DSP math across `apps/web/src/app.js` + all 25 `apps/studio/src/` files | **PASS** |
| `npm run validate:schema` | Draft 2020-12 JSON Schema validation | **PASS** |
| `cargo fmt --all -- --check` | Workspace Rust formatting | **PASS** |
| `cargo clippy --workspace --all-targets -- -D warnings` | Strict Rust 1.98 lints across all crates & tests | **PASS** (0 warnings) |
| `cargo test --workspace --all-targets` | `uzjam-apo-ffi` (8), `uzjam-audio` (15), `uzjam-core` (4), `uzjam-desktop` (9), `uzjam-dsp` (25), `verification_suite` (6) | **PASS** (67/67) |
| `cargo test --release -p uzjam-dsp --test verification_suite -- --nocapture` | Full 2.0 s sweep (96k frames @ -3 dBFS), 4-stage `StereoTest` (192k frames), Smooth PCM parity (< 0.15 dB), 44.1/96 kHz edge headroom, 10 s full-chain soak | **PASS** (6/6 in 0.20 s) |
| `powershell -ExecutionPolicy Bypass -File .\tools\build-windows-apo.ps1` | C++ `uzjam_endpoint_apo.dll` + `apo_smoke.exe` COM, format, latency & DSP smoke test | **PASS** |
| `powershell -ExecutionPolicy Bypass -File .\tools\build-windows-release.ps1 -DevelopmentBuild -SkipInstall` | Full validation + Windows 2.0.0 release executable, NSIS installer, extension ZIP, APO staging & SHA-256 checksums | **PASS** (2m 28s) |

## 2. Measured Performance Benchmarks (`f573c25`, Windows 11 x64, 16 logical cores)

- **10-Second Full-Chain Rust DSP Soak (Release Mode):**
  - Stimulus: 480,000 stereo frames @ 48 kHz (`256`-frame blocks) through **20 Parametric EQ + 10 Graphic EQ + Bass Enhancer + BS2B Crossfeed + Stereo Width + Soft-Knee Compressor + 5 ms 4× Look-Ahead Limiter**.
  - Measured execution time: **`63.74 ms` (`0.64%` of 1 CPU core)**.
- **Compiled Release Desktop Binary Idle Footprint (`uzjam.exe --minimized`):**
  - Measured 5-second idle CPU: **`0.23%`** (target `< 2%`).
  - Core process Working Set: **`39.35 MB`** (Private: **`8.15 MB`**).
  - WebView2 child Working Set: **`118.79 MB`**.
  - Combined Total Working Set: **`158.14 MB`** (target `< 250 MB`).

## 3. Live Browser Studio Interactive QA Results (`http://localhost:5173/`)

Verified via live browser session (zero console errors):
1. **Fresh Session & Light Mode:** `document.documentElement.dataset.theme === "light-studio"`, `"BROWSER WEB AUDIO"` topbar badge, disabled `"XENEON EDGE"` button, crisp contrast across Dashboard cards and meters.
2. **EQ Studio Basic Mode:** All 6 Basic tone controls (`SUB-BASS`, `PUNCH`, `WARMTH`, `VOCAL FOCUS`, `TREBLE ENERGY`, `AIR`), integrated Profile Dock, `"Underlying Advanced tuning active"` banner on `Deep Bass`, `Save As` → `Cancel` creates zero presets (Audit #26), all 4 clipping policies (`Auto`, `Smooth`, `Curve`, `Allow clipping`) + Allow-clipping disclaimer clearing limiter + re-enabling limiter transitioning policy cleanly to `Curve`, and `10-Band Faders` ↔ `Live Curve Graph` switch.
3. **EQ Studio Advanced Mode:** Explicit `10-Band`, `15-Band`, `30-Band` layouts (no 20-band template), `15-Band` destructive conversion modal + `Restore Previous Tuning`, unclamped numeric entry (`+26 dB`) immediately updating headroom (`−5.58 dB` → `−29.85 dB`), and direct `Manual Headroom (dB)` entry in Advanced mode.
4. **Local Library, Devices & Routing, DSP Rack & Visualizers:** Zero fictional demo tracks; 5-route Capability Matrix rendered; Windows-only buttons cleanly disabled; Browser Test Signal Generator transitions `GENERATING` + `METER: BROWSER-AUDIO (48.0 kHz)` and clears back to `IDLE` on Stop; per-module `NOT APPLIED ON BROWSER WEB AUDIO` warnings in DSP Rack; `VU Meter` / `Spectrum` quick switch functional.
5. **Theme Persistence:** Switching to `Reference Studio` persisted `data-theme="reference-studio"` across full page reload.
*(Two polish items discovered during live QA — suppressing the Windows-only First Run Wizard on fresh browser loads and letting `RotaryKnob` display exact unclamped values above `±24 dB` — were fixed and committed in `f573c25`.)*

## 4. Unsigned Development Candidate Artifacts (`release/windows-development-20261219-071123/`)

Clearly nonproduction / unsigned (`releaseClass: "development"`, `Get-AuthenticodeSignature`: `NotSigned`, `apoDevelopmentPackageInstallable: false`):
- `UZjam_2.0.0_x64-setup.exe` (`3.42 MiB`) — SHA-256: `8b7f9e38999c775410f5169c5dfa4c8ebcd2ddb61e01e996ae87688a494675aa`
- `uzjam.exe` (`14.35 MB`) — SHA-256: `14d177a89aaedf2e6914c2d05c39de3d5faefe8836ee22e9866772ff5763c985`
- `uzjam-tab-audio-extension.zip` (`11.7 KB`) — SHA-256: `3efb39daa349375883a17d43b1f7da18965fe2ddf4973d570ada3828cda6b773`

## 5. Remaining Manual, Hardware & External Validation Gaps

1. **Physical Hardware Listening & Soak:** Audible listening checks on external USB DAC (Topping DX5 II), WASAPI capture/output unplug recovery, prolonged clock-drift soak, and physical touch verification on Corsair XENEON EDGE (`2560 × 720`).
2. **Manual Browser Media & Chrome Extension Tests:** Importing tagged FLAC/MP3/WAV and corrupt audio files via OS file picker, live Chrome `Load unpacked` extension tab capture, and optional user-authorized Equalizer APO listening test.
3. **External Release Gates (`docs/RELEASE_GATES.md`):** Authenticode signing, Microsoft-signed/device-associated APO driver package, Chrome Web Store publication, ITU-R BS.1770 / EBU R128 true-peak conformance measurement, and non-Windows native adapters.
