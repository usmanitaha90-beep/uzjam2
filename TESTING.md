# UZjam 2.0 Testing & Verification Record

Recorded **24 December 2026** against branch `uzjam-2.0`, commit **`792d472`** (rebuilt after the FabFilter Pro-Q × Analog Heritage × XENEON EDGE Command Cockpit UI/UX redesign and live browser visual QA pass).

## 1. Automated Verification Results (All Executed & Passing — 146/146)

| Command | Scope | Outcome |
| --- | --- | --- |
| `npm run typecheck` | `@uzjam/contract`, `@uzjam/engine-client`, `apps/studio` | **PASS** (0 errors) |
| `npm run test:engine` | Contract adapters, RBJ DSP, DC→Nyquist headroom, 5 ms browser limiter, preset files | **PASS** (23/23) |
| `npm run test:studio` | Light mode default, 6 tone controls, 10/15/30 layouts, 4 clipping policies, legacy v1 migration, backup recovery, reconnect, tab capture, 5-route matrix | **PASS** (8/8) |
| `npm run test:web` | Legacy web UI, live faders, persistence, recovery, session flush | **PASS** (23/23) |
| `npm run test:extension` | Chrome MV3 permission boundary, bounded PCM transport, audio worklet | **PASS** (20/20) |
| `npm run test:dsp-reference` | Reference biquad & response checks | **PASS** |
| `npm run check:frontend-boundary` | Enforces engine-owned DSP math across `apps/web/src/app.js` + all 26 `apps/studio/src/` files | **PASS** |
| `npm run validate:schema` | Draft 2020-12 JSON Schema validation | **PASS** |
| `cargo fmt --all -- --check` | Workspace Rust formatting | **PASS** |
| `cargo clippy --workspace --all-targets -- -D warnings` | Strict Rust 1.98 lints across all crates & tests | **PASS** (0 warnings) |
| `cargo test --workspace --all-targets` | `uzjam-apo-ffi` (8), `uzjam-audio` (16 incl. live Windows WASAPI probe), `uzjam-core` (4), `uzjam-desktop` (10 incl. XENEON EDGE DPI tests), `uzjam-dsp` (27 incl. ITU-R BS.1770-4 4× 48-tap FIR true-peak tests), `verification_suite` (7) | **PASS** (72/72) |
| `cargo test --release -p uzjam-dsp --test verification_suite -- --nocapture` | Full 2.0 s sweep (96k frames @ -3 dBFS), 4-stage `StereoTest` (192k frames), Smooth PCM parity (< 0.15 dB), 44.1/96 kHz edge headroom, ITU-R BS.1770-4 Fs/4 (+3.01 dBTP) meter & limiter ceiling check, 10 s full-chain soak | **PASS** (7/7 in 0.24 s) |
| `powershell -ExecutionPolicy Bypass -File .\tools\build-windows-apo.ps1` | C++ `uzjam_endpoint_apo.dll` + `apo_smoke.exe` COM, format, latency & DSP smoke test | **PASS** |
| `powershell -ExecutionPolicy Bypass -File .\tools\build-windows-release.ps1 -DevelopmentBuild -SkipInstall` | Full validation + clean Studio bundle + Windows 2.0.0 release executable, NSIS installer, extension ZIP, APO staging & SHA-256 checksums | **PASS** (2m 10s) |

## 2. Measured Performance & Bundle Benchmarks (`b4d4e2b`, Windows 11 x64, 16 logical cores)

- **10-Second Full-Chain Rust DSP Soak (Release Mode, with 4× 48-Tap FIR True-Peak Limiter):**
  - Stimulus: 480,000 stereo frames @ 48 kHz (`256`-frame blocks) through **20 Parametric EQ + 10 Graphic EQ + Bass Enhancer + BS2B Crossfeed + Stereo Width + Soft-Knee Compressor + 5 ms 4× 48-Tap FIR True-Peak Look-Ahead Limiter**.
  - Measured execution time: **`71.44 ms` (`0.71%` of 1 CPU core)**.
- **Compiled Release Desktop Binary Idle Footprint (`uzjam.exe --minimized`):**
  - Measured 5-second idle CPU: **`0.23%`** (target `< 2%`).
  - Core process Working Set: **`39.35 MB`** (Private: **`8.15 MB`**).
  - WebView2 child Working Set: **`118.79 MB`**; Combined Total Working Set: **`158.14 MB`** (target `< 250 MB`).
- **Studio Web Production Bundle (Clean Non-Circular Vendor Split, `792d472`):**
  - Entry JS `dist/assets/index-*.js`: **`282.48 kB`** (**`79.24 kB gzip`**) containing all 10 views + EDGE companion + `RadialGauge` directly with zero `React.lazy` tab delays and zero chunk-size warnings; `music-metadata` (`core-*.js`, `137.00 kB`) loads lazily only when local audio files are imported.
- **Live Windows WASAPI Hardware Probe (`uzjam-audio::windows::tests::live_wasapi_hardware_enumeration_and_loopback_lifecycle`):**
  - Enumerated 5 active physical outputs (`Speakers (Razer Nommo V2 Pro)` default 48 kHz stereo, `2 - R45w-30`, `3 - Odyssey G91F`, `Headphones (2- Razer Seiren V3 Chroma)`, `Speakers (Realtek(R) Audio)`) and 8 sources; attached `WasapiLoopbackMonitor` live, verified 48 kHz snapshot, and shut down cleanly.
  - Confirmed physical Corsair XENEON EDGE display present on `\\.\DISPLAY6` (`2560 × 720`, mixed-DPI desktop alongside `\\.\DISPLAY1` at `4096 × 1152`).

## 3. Live Browser Studio Interactive QA Results (`http://localhost:5173/`)

Verified across two live interactive browser sessions with zero uncaught console or page errors:
1. **Fresh Session & Light Mode:** `document.documentElement.dataset.theme === "light-studio"`, `"BROWSER WEB AUDIO"` badge, disabled `"XENEON EDGE"` button, crisp contrast; theme choice persists across reload.
2. **EQ Studio Basic & Advanced Modes:** All 6 Basic tone controls (`Sub-bass`, `Punch`, `Warmth`, `Vocal focus`, `Treble energy`, `Air`), integrated Profile Dock, `"Underlying Advanced tuning active"` banner on `Deep Bass`, `Save As` → `Cancel` creates zero presets (Audit #26), all 4 clipping policies (`Auto`, `Smooth`, `Curve`, `Allow clipping`) with Allow-clipping disclaimer & limiter sync, explicit `10-Band` / `15-Band` / `30-Band` layouts + destructive conversion dialog + `Restore Previous Tuning`, unclamped numeric entry (`+26 dB`), and direct `Manual Headroom (dB)` entry in Advanced mode.
3. **Real Local Media, Limiter, Reconnect & Corrupt File QA (Audit #2, #6, #20, #25, #30, #31):**
   - Imported real tagged 6 s 48 kHz stereo WAV (`uzjam-test-track.wav`): lazy `music-metadata` parsed `"Uzjam Reference Sweep"`, `"UZjam Studio QA"`, `"Verification Suite"`, `"0:06"`.
   - Playback activated `"5 ms LIMITER ACTIVE"` (`48.0 kHz`), live `"BROWSER-AUDIO"` status, and distinct Visualizers readings (`IN PEAK (PRE-EQ): -7.1 dBFS` vs `OUT PEAK: L -37.2 / R -37.1 dBFS`, `VU: -22.2 VU`, `LUFS: -40.8`), returning cleanly to `METER: IDLE` on Stop.
   - Reloading preserved the track as `"NEEDS RECONNECT"`; re-selecting `uzjam-test-track.wav` reconnected without duplicating (`Your Local Tracks (1)`).
   - Playing intentionally malformed `uzjam-corrupt.mp3` displayed `'Audio format in "uzjam-corrupt.mp3" is unsupported or corrupt.'` cleanly without crashing; clearing the library returned cleanly to `Your Local Tracks (0)` and revoked object URLs.
4. **Devices & Routing, DSP Rack & Visualizers:** 5-route Capability Matrix rendered, Windows-only buttons disabled in browser, Browser Test Signal Generator functional, per-module `NOT APPLIED ON BROWSER WEB AUDIO` warnings in DSP Rack, and `VU Meter` / `Spectrum` quick switch verified.
5. **FabFilter × Analog × XENEON Command Cockpit Visual QA (`792d472`, 0 console/page errors):**
   - Verified 2-row 5-tile Command Cockpit fits cleanly above the fold at `1440 × 900` in both Champagne Silver Light (`light-studio`) and Obsidian Cockpit Dark (`reference-studio`), with crisp white-on-copper-amber active contrast and automatic migration off legacy 8-widget default layouts.
   - Verified Mastering EQ Basic & Advanced full-bleed recessed obsidian glass, 6 knurled analog tone dials, high-contrast `Band Inspector` / `Fader Rack` / `Filter List` tabs, embedded twin backlit analog VU meters, and `2×2` Clipping Policy pads.
   - Verified IEC 60268-17 quasi-voltage VU tick spacing (`-20, -10, -7, -5, -3, 0, +3`), zero label overlap across all meter sizes, automatic vertical stacking at `1440 × 900` on `?window=edge`, and synchronous resize redraw to panoramic side-by-side meters at `2560 × 720`.

## 4. Unsigned Development Candidate Artifacts (`release/windows-development-20261224-123702/`)

Clearly nonproduction / unsigned (`releaseClass: "development"`, `Get-AuthenticodeSignature`: `NotSigned`, `apoDevelopmentPackageInstallable: false`, built from commit `792d472`):
- `UZjam_2.0.0_x64-setup.exe` (`3.43 MiB`) — SHA-256: `4f98f59827750a177a8df14962b8b03f6b2cbca547ff7c3572a4fd3c4bdd6aac`
- `uzjam.exe` (`14.37 MB`) — SHA-256: `be07d020c2ca2cd40aef6cb2faa05551d153fe1098c1ff788230b74f932409e2`
- `uzjam-tab-audio-extension.zip` (`11.7 KB`) — SHA-256: `3efb39daa349375883a17d43b1f7da18965fe2ddf4973d570ada3828cda6b773`

## 5. Remaining Manual Hardware & External Validation Gaps

1. **Physical Listening & Interactive Hardware Checks:** Audible listening & hot-unplug soak test on **Topping DX5 II** USB DAC (not currently plugged in), interactive touch test on connected **Corsair XENEON EDGE** (`\\.\DISPLAY6`, `2560 × 720`), live Chrome `Load unpacked` extension tab capture, and optional user-authorized Equalizer APO listening test.
2. **External Release Gates (`docs/RELEASE_GATES.md`):** Authenticode signing, Microsoft-signed/device-associated APO driver package, Chrome Web Store publication, third-party ITU-R BS.1770 / EBU R128 broadcast certification (if claimed beyond automated test vectors), non-Windows native adapters, and owner approval before updating `main` / public site.
