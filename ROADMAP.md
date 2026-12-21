# UZjam 2.0 Roadmap

## Completed Implementation & Verification Milestones (Windows 2.0.0 Dev Candidate)

- **Phase 1 — Foundation:** Portable Rust workspace (`uzjam-core`, `uzjam-dsp`, `uzjam-audio`, `uzjam-apo-ffi`), Tauri v2 desktop host, WASAPI device enumeration & loopback monitor (verified live against connected Windows endpoints), SQLite WAL workspace store, staged validated browser storage.
- **Phase 2 — Core Audio & EQ Studio:** 64-bit Rust 11-stage DSP engine, ITU-R BS.1770-4 Annex 2 architecture 4× 48-tap polyphase FIR true-peak meter & look-ahead limiter, exact 6 Basic musical tone controls + 10-band Graphic EQ, explicit 10/15/30-band Advanced layouts (up to 64 filters), all 4 clipping policies (`Auto`, `Smooth`, `Curve`, `Allow clipping`), full DC→Nyquist headroom scanning, Smooth-mode analysis/processing parity, canonical preset validation & legacy migration, opt-in Equalizer APO Live Bridge.
- **Phase 3 — Premium Interface & Browser Parity:** Light Studio default + 5 additional studio themes, route-level Vite code splitting (`108.14 kB` / `34.88 kB gzip` entry, lazy `music-metadata`), modular Dashboard with custom layouts, 14-mode Visualization Engine with honest meter-source identity & VU/Spectrum switch, Headphone Profile System (zero fabricated measurements), full Browser Web Audio engine with 5 ms AudioWorklet limiter, real `music-metadata` Local Audio Library with reconnectable files, and strict tab capture.
- **Phase 4 — Hardware Companion:** Detachable `2560 × 720` Corsair XENEON EDGE companion window with mixed-DPI physical-bounds placement, Hybrid/Spectrum/Dual-VU layouts, touch controls, monitor selection, auto-restore, brightness dimmer, and real-time Tauri state sync.
- **Phase 5 — Advanced Audio & Audit Hardening:** Reorderable DSP rack with per-module route capability warnings, Windows per-app Core Audio session mixer, GSMTC Now Playing, live frame-path telemetry, and all software-solvable findings from the 29 Oct 2026 audit addressed.
- **Phase 6a — Automated, Live Browser & Local Candidate Verification (`b4d4e2b`):** Executed 146/146 automated JS/TS + Rust tests, C++ `apo_smoke.exe`, release DSP soak (`0.71%` of 1 core), live compiled `uzjam.exe` idle telemetry (`0.23%` CPU, `158.1 MB` total WS), live Windows WASAPI enumeration/loopback probe, live browser Studio UI + real tagged WAV/corrupt MP3/reconnect/limiter QA, and packaged the unsigned Windows 2.0.0 development candidate with SHA-256 checksums (`TESTING.md`).

## Remaining Manual Hardware Checks & Release Gates

- Manual listening & hot-unplug soak test on physical **Topping DX5 II** USB DAC (when connected) and physical touch verification on **Corsair XENEON EDGE** (`\\.\DISPLAY6`, `2560 × 720`).
- Live Chrome `Load unpacked` tab-audio extension check against desktop bridge.
- External release gates (`docs/RELEASE_GATES.md`): Authenticode code signing, Microsoft WHQL / attestation driver signing + device-specific extension INF for UZjam Endpoint APO, Chrome Web Store publication, third-party broadcast certification if claimed, and owner approval before merging to `main` / publishing downloads.

## Multi-Platform Expansion Roadmap

1. **Windows 11 (Current Primary Platform):** Complete testing, signing, and v2.0.0 release.
2. **Android:** Kotlin/NDK host wrapping `uzjam-core` + `uzjam-dsp` with `AAudio`/`Oboe` and Android `DynamicsProcessing` / session EQ adapter.
3. **macOS:** CoreAudio HAL / AudioServerPlugIn adapter sharing `uzjam-core` and `uzjam-dsp`.
4. **Linux:** PipeWire filter-chain / JACK adapter sharing `uzjam-core` and `uzjam-dsp`.
5. **iOS:** AUv3 / local player integration subject to iOS system audio sandboxing limits.
