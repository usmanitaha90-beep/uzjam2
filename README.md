# UZjam 2.0 — Precision Audio Workstation (Development Source)

UZjam 2.0 is a local-first audio equalization, modular DSP processing, 14-mode visualization, headphone profile, and Windows audio management workstation built with **Rust**, **Tauri v2**, **React 19 + TypeScript**, and **Web Audio / Canvas**.

> **Current milestone status:** Implementation fixes for the UZjam 2.0 brief and [29 October 2026 audit](docs/UZJAM_AUDIT_2026-10-29.md) are prepared on branch `uzjam-2.0`. Compile, typecheck, Studio bundle, JSON schema, and frontend-boundary checks pass; **full automated regression execution, live browser/desktop listening, hardware validation, and release packaging remain pending for the subsequent testing phase.** See [docs/AUDIT_REPAIR_STATUS.md](docs/AUDIT_REPAIR_STATUS.md) and [docs/RELEASE_GATES.md](docs/RELEASE_GATES.md).

## Core Capabilities

- **EQ Studio (Basic & Advanced Modes)**
  - **Basic Mode:** Six canonical musical tone controls (**Sub-bass**, **Punch**, **Warmth**, **Vocal focus**, **Treble energy**, **Air**), 10-band ISO graphic equalizer faders, live synchronized frequency-response curve, stereo balance, preamp, 13 built-in real-DSP presets, integrated Profile Dock, and explicit visibility/controls for any active underlying Advanced filters.
  - **Advanced Mode:** Explicit **10-band, 15-band, and 30-band** layouts (up to 64 parametric filters), traditional fixed-band fader rack + interactive logarithmic parametric graph, 8 filter types (`peak`, `lowShelf`, `highShelf`, `lowPass`, `highPass`, `notch`, `bandPass`, `allPass`), 12–48 dB/oct slopes, independent L/R/Stereo routing, Solo audition, A/B level-matched comparison, Undo/Redo, unclamped numeric inputs, and persisted `bankLayout` with destructive-conversion recovery.
  - **Headroom & Clipping (Both Modes):** All four policies (**Auto**, **Smooth**, **Curve**, **Allow clipping**) with full DC→Nyquist scanning at the actual sample rate, separate readouts for requested preamp / applied headroom / effective gain / limiter state, and an explicit clipping disclaimer when disabling protection.
- **Modular 11-Stage Rust DSP Signal Chain:** Reorderable Preamp, Graphic EQ, Parametric EQ, Bass Enhancer, BS2B Crossfeed, Stereo Width, ISO 226 Loudness Compensation, Soft-Knee Compressor, WAV FIR Convolution, Channel Routing (Balance, 0–50 ms Delay, Mono, Swap), and 5 ms Look-Ahead Safety Limiter.
- **14-Mode Audio Visualization Engine:** Classic Analog VU, Dual Mono VU, Vintage Amp, Digital Peak, LUFS Loudness, LED Spectrum, Pro Spectrum, Waterfall Spectrogram, Circular Spectrum, Oscilloscope, Stereo Phase Correlation, Lissajous Vectorscope, Waveform History, and Minimal Ambient — with honest meter-source badges (`DSP ROUTE`, `SIGNAL GENERATOR`, `BROWSER WEB AUDIO`, `LOOPBACK MONITOR`, `IDLE`) and quick VU/Spectrum switching.
- **Browser & Desktop Audio Parity:**
  - **Browser Runtime (`npm run dev:web` / `npm run build:studio`):** Full Web Audio EQ + 5 ms look-ahead `AudioWorklet` limiter (`dist/audio/limiter-worklet.js`), Local Audio Library with real `music-metadata` tags/artwork and reconnectable files, strict browser tab capture (`suppressLocalAudioPlayback` & surface verified), browser test-signal generator, and staged validated `localStorage` persistence.
  - **Windows Desktop Runtime (`npm run desktop:dev`):** Native WASAPI Rust DSP routing, Chrome Exact-Tab Bridge (`127.0.0.1` paired WebSocket), opt-in Equalizer APO Live Bridge (with automatic `config.txt` backup and explicit `runtimeVerified: false` reporting), Windows Core Audio per-app session mixer, GSMTC Now Playing, local SQLite (`uzjam2.db`) persistence, system tray, and detachable **Corsair XENEON EDGE (`2560 × 720`)** touchscreen companion window.
- **Headphone Profile System:** Personal collection (seeded with 8 initial test targets, zero fabricated measurements), AutoEQ / Equalizer APO `.txt` & measured FR `.csv/.txt` import, standard & custom target curves, and per-device automatic profile restoration.
- **Themes & Accessibility:** Defaults to **Light Studio** on fresh installs/sessions while preserving explicit user theme choices across all 6 studio themes (`Light Studio`, `Reference Studio`, `Analog Heritage`, `Cyber`, `Minimal`, `OLED Black`), visible keyboard focus rings, and 3 UI density scales (`Compact`, `Comfortable`, `Touch`).

## Route Capability Summary

| Capability | Browser Web Audio | WASAPI Rust DSP | Chrome→Desktop | UZjam Endpoint APO | Equalizer APO Bridge |
| --- | --- | --- | --- | --- | --- |
| 8 Filter Kinds, L/R & 12–48 dB/oct Slopes | Full | Full | Full | Full (64 slots) | Full |
| 10-Band GEQ + 6 Basic Tone Controls | Full | Full | Full | Full | Full |
| Auto / Smooth / Curve / Allow Clipping + Bypass & Solo | Full | Full | Full | Partial | Full |
| 5 ms Look-Ahead Safety Limiter | Full (Worklet) | Full (Rust) | Full (Rust) | Full (Rust) | Unsupported |
| Compressor / Crossfeed / Bass+ / Width / Loudness | Comp only | Full | Full | Unsupported | Unsupported |
| FIR Convolution (WAV IR) | Unsupported | Full | Full | Unsupported | Partial (file path) |
| Live Pre/Post DSP Metering & GR Telemetry | Full | Full | Full | Loopback monitor only | Loopback monitor only |
| Runtime Processing Verification | Verified (local/tab) | Verified PCM | Verified PCM | Requires signed APO | Unverified config sync |

## Quick Start

```powershell
npm ci
npm run dev:studio     # Browser workstation (Web Audio + 5 ms limiter)
npm run desktop:dev    # Windows 11 Tauri v2 desktop app (Rust DSP + WASAPI)
```

See [BUILD_INSTRUCTIONS.md](BUILD_INSTRUCTIONS.md) for full build scripts, [TESTING.md](TESTING.md) for the subsequent verification suite, [ARCHITECTURE.md](ARCHITECTURE.md) for module boundaries, and [KNOWN_ISSUES.md](KNOWN_ISSUES.md) for current platform boundaries and external release blockers.

## Actual Platform Support

- **Windows 11 x64:** Primary native desktop target (WASAPI shared-mode stereo-first routing, Core Audio mixer, GSMTC, SQLite, XENEON EDGE companion).
- **Modern Browsers (Chrome / Edge / Firefox):** Full Studio UI, Web Audio EQ + 5 ms AudioWorklet limiter, local library playback, and validated local persistence (Windows-only controls are cleanly disabled).
- **Android / macOS / Linux / iOS:** Portable Rust crates (`uzjam-core`, `uzjam-dsp`, `uzjam-audio` traits) are platform-neutral, but native audio adapters (`AAudio/Oboe`, `CoreAudio`, `PipeWire`, iOS) are **not yet implemented** and are tracked on [ROADMAP.md](ROADMAP.md).
