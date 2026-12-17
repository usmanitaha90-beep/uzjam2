# UZjam — development source

Development source, currently undergoing the [29 October 2026 audit](docs/UZJAM_AUDIT_2026-10-29.md) repair pass. The historical audit records the original defects; implemented repairs still need the subsequent testing phase. See [release gates](docs/RELEASE_GATES.md) for the distribution and verification requirements. Generated installers, local dependencies, and signing material are excluded from Git.

UZjam 0.6 adds a Chrome companion extension that lets you select one exact browser tab and send its audio directly to the Windows app—no virtual cable and no screen-sharing picker. The desktop bridge feeds the selected tab into the same Rust DSP, headroom, limiter, telemetry, and WASAPI DAC output used by the native product. The established UI, canonical `UzjamProfile`, and portable Rust DSP remain shared.

## Windows quick start

```powershell
npm ci
npm run desktop:dev
```

In the Windows app, choose **Source → Local files**, or configure **Listening output** and use the Chrome route below. The explicit WASAPI capture-to-output route is available for live inputs and distinct-endpoint loopback. **Direct EQ** requires an appropriately associated, signed endpoint package; that consumer driver package is not distributed by this repository.

### Use one Chrome tab without a virtual cable

1. Build the extension with `npm run build:extension`.
2. Open `chrome://extensions`, enable **Developer mode**, choose **Load unpacked**, and select `target\extension\uzjam-tab-audio-0.6.0`.
3. Open the UZjam desktop app, confirm your DAC under **Settings → Windows audio → Listening output**, then choose **Source → Browser tab**.
4. Copy the 10-character pairing code shown in UZjam.
5. Open the music tab in Chrome, click the UZjam extension **on that tab**, paste the code once, and press **Connect**. Other listed tabs have **Open tab**; invoke the extension again after switching to that source tab.

The tab's dry Chrome playback is suppressed while capture is active. UZjam is the only playback path and sends the processed signal to the selected DAC. The WebSocket bridge listens only on `127.0.0.1`, accepts Chrome-extension origins, and requires the per-install pairing code.

For local compatibility testing with a TOPPING DAC and VB-Cable, prepare a clean physical output first:

```powershell
powershell -ExecutionPolicy Bypass -File .\tools\configure-windows-clean-audio.ps1 -EndpointName "TOPPING USB DAC"
```

This disables other endpoint effects only on the selected DAC, turns off Boom's startup task, closes Boom, and reports the DAC's Spatial Audio state. It leaves unrelated audio devices alone and supports `-Restore` when switching to the signed direct-APO path.

See [WINDOWS_BUILD.md](WINDOWS_BUILD.md) for prerequisites, full verification, release packaging, and troubleshooting.

## What is implemented

- A versioned, portable `UzjamProfile` for filters, channels, user preamp, headroom, clipping policy, targets and device bindings.
- An adapter from the current V2 editing model into that profile, including migration of previously saved browser state.
- A strict `BrowserUzjamEngineClient` fallback that validates owned profile copies and is authoritative for:
  - RBJ biquad response;
  - independent left and right cascades;
  - combined-curve peak scanning;
  - automatic or manual headroom;
  - positive-boost smoothing;
  - effective filter gains and effective preamp.
- The existing graph, safety panel and signal-path readouts consume engine analysis rather than calculating EQ or headroom in the frontend.
- Web Audio consumes the engine's effective filter gains and linear preamp value for local files and an explicitly shared browser tab.
- Canonical `.uzjam.json` export. Legacy and canonical JSON can both be imported into the current editor.
- Validated canonical preset file helpers plus recoverable, versioned local settings snapshots.
- Rust `uzjam-core`, `uzjam-dsp` and `uzjam-audio` crates that mirror the portable model, DSP semantics and platform boundary.
- A Tauri v2 Windows host for native device enumeration, source/output selection, route lifecycle, bypass, latency targets, and runtime error/telemetry reporting.
- A Windows 11 endpoint-effect APO with COM activation, Settings Framework property storage, live profile notifications, fixed graph latency, and a non-allocating real-time handoff into the shared Rust DSP.
- Desktop controls that discover whether the endpoint component is associated with the selected output and publish profile changes directly to its per-user property store.
- Stereo-linked 5 ms look-ahead limiters in Rust and browser AudioWorklet, using practical 4× interpolated peak detection. Neither is presented as an ITU/EBU-certified true-peak meter.
- Native stereo RMS/peak and output-spectrum telemetry from a bounded render monitor, with FFT work outside the audio render callback.
- Streaming, band-limited browser-to-DAC sample-rate conversion with retained fractional phase and filter history across PCM packets.
- Adaptive queue control that absorbs capture/render clock drift with click-resistant, block-wide interpolation and reports every correction.
- Exact-route recovery after device resets, with bounded backoff and no silent substitution of microphones, speakers, or DACs.
- Windows packaging with separate development and signed-candidate modes, explicit validation/signature gates, checksums, and recorded provenance. An added manual-only GitHub workflow does not run tests on push or pull request.

The user preamp and the protection budget are deliberately separate. For example, a `+1 dB` preamp remains user intent; automatic headroom is additional engine-selected attenuation, and manual headroom does not overwrite the preamp.

## Channel semantics

- `stereo`: the filter is applied to both left and right processing chains.
- `left`: the filter is applied only to the left chain.
- `right`: the filter is applied only to the right chain.
- The graph's `stereo` view is the arithmetic mean, in dB, of the independently calculated left and right responses. It is a visual composite, not a replacement for channel processing.

## Repository map

```text
apps/web/                         Existing V2 UI and Web Audio host
extensions/chrome/                Exact-tab Chrome capture and loopback-only PCM bridge
src-tauri/                        Thin Windows desktop bridge and Tauri packaging
packages/uzjam-contract/          Canonical TypeScript contract + V2 adapters
packages/uzjam-engine-client/     Browser engine client, validation and DSP analysis
crates/uzjam-core/                Rust profile model and validation
crates/uzjam-dsp/                 Rust response/headroom/PCM processing
crates/uzjam-audio/               Platform-neutral audio backend interface
crates/uzjam-apo-ffi/             Stable C ABI and real-time APO/DSP bridge
windows/apo/                      Thin Windows endpoint APO, smoke test and INF sources
schema/                           JSON Schema for portable profiles
examples/                         Canonical profile example
tools/                            Conformance and boundary checks
```

## Verification

```bash
npm ci
npm test
npm run build
npm run validate:schema
cargo test --workspace --all-targets
```

`npm test` covers engine/adapter/preset behavior, persistence/recovery, extension lifecycle/policy, DSP reference checks and the frontend boundary. It does not replace end-to-end listening, hardware soak tests or standards conformance measurements. These commands are provided for the testing phase; adding or changing test sources does not mean they have passed.

See [P0_INTEGRATION_REPORT.md](P0_INTEGRATION_REPORT.md) for the exact validation record and remaining blockers.

## Current boundary

This is a Windows development application, with several external distribution and hardware-validation gates.

- Windows requires modern APOs to ship as a signed componentized driver package and to be associated by a device-specific audio-driver extension. The checked-in component INF and extension template are ready for that workflow, but a single unsigned universal INF cannot safely attach a new APO to every third-party audio driver.
- Until a signed package is installed for the selected endpoint, the app reports **Direct component required** and keeps the explicit WASAPI compatibility route available.
- A stored direct profile is reported as **configured**. Runtime APO processing remains unverified without driver instrumentation; the app does not claim that stored settings prove all audio is being processed.
- Direct processing targets shared-mode endpoint playback. Exclusive/offload paths can bypass system effects, and the EQ remains stereo-first; additional channels receive latency-aligned pass-through.
- Chrome 116 or newer is required for extension tab capture. Chrome internal pages and protected/DRM media may reject capture.
- The optional look-ahead limiter adds 5 ms of DSP latency. Its 4× interpolated detector is a practical safety stage, not a standards-certified ITU/EBU true-peak meter.
- The current repair preserves canonical peak, shelf, pass, notch, band-pass and all-pass filter kinds on import; editor controls and playback behavior require the subsequent integration testing phase.
- Existing v0.6.0 local binaries predate these repairs. A fresh Windows executable/installer must be built from the repaired commit. Unsigned development builds must be explicitly marked; production-candidate packaging requires validated source and timestamped Authenticode signatures.
- AAudio/Oboe, CoreAudio, PipeWire, and iOS adapters remain future work; the shared profile and DSP crates do not import WASAPI.

The response display reports transfer gain. Actual dBFS comes from live Web Audio or native route telemetry; output peak cannot be inferred from an EQ curve alone.
