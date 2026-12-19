# UZjam 2.0 Roadmap

## Completed Implementation Milestones (Pending Subsequent Testing Phase)

- **Phase 1 — Foundation:** Portable Rust workspace (`uzjam-core`, `uzjam-dsp`, `uzjam-audio`, `uzjam-apo-ffi`), Tauri v2 desktop host, WASAPI device enumeration & loopback monitor, SQLite WAL workspace store, staged validated browser storage.
- **Phase 2 — Core Audio & EQ Studio:** 64-bit Rust 11-stage DSP engine, exact 6 Basic musical tone controls + 10-band Graphic EQ, explicit 10/15/30-band Advanced layouts (up to 64 filters), all 4 clipping policies (`Auto`, `Smooth`, `Curve`, `Allow clipping`), full DC→Nyquist headroom scanning, Smooth-mode analysis/processing parity, canonical preset validation & legacy migration, opt-in Equalizer APO Live Bridge.
- **Phase 3 — Premium Interface & Browser Parity:** Light Studio default + 5 additional studio themes, modular Dashboard with custom layouts, 14-mode Visualization Engine with honest meter-source identity & VU/Spectrum switch, Headphone Profile System (zero fabricated measurements), full Browser Web Audio engine with 5 ms AudioWorklet limiter, real `music-metadata` Local Audio Library with reconnectable files, and strict tab capture.
- **Phase 4 — Hardware Companion:** Detachable `2560 × 720` Corsair XENEON EDGE companion window with Hybrid/Spectrum/Dual-VU layouts, touch controls, monitor selection, auto-restore, brightness dimmer, and real-time Tauri state sync.
- **Phase 5 — Advanced Audio & Audit Hardening:** Reorderable DSP rack with per-module route capability warnings, Windows per-app Core Audio session mixer, GSMTC Now Playing, live frame-path telemetry, and all software-solvable findings from the 29 Oct 2026 audit addressed.

## Next Immediate Phase — Verification & Candidate Packaging

- Execute full Rust, TypeScript, Studio, Web, and Chrome extension test suites (`TESTING.md`).
- Perform live desktop (Topping DX5 II / Windows endpoints), browser audio, tab-capture, and Corsair XENEON EDGE `2560 × 720` hardware testing.
- Measure real CPU%, RAM footprint, and latency in release builds; record exact commit and outcomes.
- Produce clearly versioned Windows 2.0 candidate installer & portable executable with SHA-256 checksums and build provenance (`docs/RELEASE_GATES.md`).

## Release & Distribution Gates (External Requirements)

- Authenticode signing for Windows executable and NSIS installer.
- Microsoft WHQL / attestation driver signing and device-specific INF extension association for UZjam Endpoint APO.
- Chrome Web Store publication for the exact-tab capture extension.
- Standards-based ITU-R BS.1770 / EBU R128 true-peak compliance verification.

## Multi-Platform Expansion Roadmap

1. **Windows 11 (Current Primary Platform):** Complete testing, signing, and v2.0.0 release.
2. **Android:** Kotlin/NDK host wrapping `uzjam-core` + `uzjam-dsp` with `AAudio`/`Oboe` and Android `DynamicsProcessing` / session EQ adapter.
3. **macOS:** CoreAudio HAL / AudioServerPlugIn adapter sharing `uzjam-core` and `uzjam-dsp`.
4. **Linux:** PipeWire filter-chain / JACK adapter sharing `uzjam-core` and `uzjam-dsp`.
5. **iOS:** AUv3 / local player integration subject to iOS system audio sandboxing limits.
