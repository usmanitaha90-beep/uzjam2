# UZjam release gates

Source implementation, automated verification, hardware validation, and distribution are separate milestones. A merged fix or a successful compilation does not certify the complete product. The repair branch remains a development candidate until the testing phase is completed.

## Application package

`tools/build-windows-release.ps1` defaults to a signed production **candidate**. It requires a committed, clean Git source tree, runs the repository validation commands, builds the application and installer, and verifies timestamped Authenticode signatures against the configured signer. `SIGNTOOL_CERT_SHA1` selects an existing certificate available to the build account; `SIGNTOOL_TIMESTAMP_URL` optionally selects its HTTP/HTTPS timestamp service. Certificate installation, private-key provisioning, publisher identity, and hardware-token/cloud-signing enrollment are outside the script. No credentials belong in Git.

An unsigned build must explicitly use `-DevelopmentBuild`. Only development builds may skip validation or reuse build artifacts. Their directory and `build-info.json` identify them as nonproduction, including whether checks were skipped. The script never uploads artifacts or publishes a GitHub release.

A signed application package is not a signed audio driver. Even a valid code-signing certificate does not guarantee immediate Microsoft SmartScreen reputation or store acceptance.

## Direct endpoint EQ

The repository includes APO implementation and development packaging. It does **not** include a universally installable, Microsoft-signed consumer APO package. Broad distribution still requires:

1. Device/driver-family-specific extension INF associations and reviewed supported-device coverage.
2. Valid component and extension catalogs, WDK/InfVerif/Inf2Cat validation and applicable HLK results.
3. Microsoft driver signing and testing of installation, update, removal and recovery on the supported Windows/device matrix.

Direct status distinguishes `installed`, `configured`, and `runtimeVerified`. `configured` means the enabled profile is stored on the selected endpoint. It does not prove that the Windows audio engine is currently invoking the APO. Without runtime driver instrumentation, UZjam reports `runtimeVerified: false` and does not claim active system-wide processing. Windows effect bypass, exclusive playback and hardware offload can avoid the endpoint effect path.

The staged `apo-development-package/package-status.json` remains `installable:false`. No repair, build script or CI job installs that development package or modifies active audio endpoints.

## Browser extension distribution

The companion extension is supplied for manual **Load unpacked** installation in Chrome 116+. Chrome Web Store publication, publisher enrollment, review, privacy declarations and update distribution remain external release work. Other browsers require explicit compatibility verification before claiming support.

Capture requires invocation on the source tab: open the music tab, click the UZjam extension there, and press **Connect**. Other listed tabs provide **Open tab**, after which the extension must be invoked again on that tab. Chrome internal pages, protected media, DRM and enterprise policy can block capture.

## Audio and hardware verification

Before declaring a supported Windows release, record results for the following against the exact candidate commit:

- Local file, browser-tab and explicit WASAPI routes, with actual fader/curve/limiter/bypass/Solo changes heard and measured.
- Left/right VU and spectrum, input/output telemetry, clipping states, selected DAC routing and start/stop cancellation.
- Sample-rate combinations, prolonged playback/clock drift, overload/congestion, device unplug/reset/reconnect and shutdown.
- Preset/backup round-trip and recovery; reopening imported libraries after a process restart.
- Installed-package startup, upgrade and uninstall, WebView2 presence/absence, Windows versions and supported DAC/driver families.
- Standards-based true-peak conformance and listening/measurement evidence. The implemented peak detector must not be described as ITU/EBU certified without that evidence.

The packet sample-rate converter carries phase/history and uses a band-limited FIR. Separate capture/render clocks still use small, block-wide drift corrections. These are implementation choices awaiting hardware soak coverage, not an assertion of mastering-grade asynchronous conversion or bit-perfect output.

## Supported scope

The native application currently targets Windows x64, shared-mode audio and stereo processing. Compatibility loopback requires distinct source and output endpoints; it cannot transparently intercept and replay the same physical endpoint. Surround-specific correction, exclusive/offload coverage, and macOS/Linux/Android/iOS audio adapters are not implemented. They require separate platform implementation and validation work rather than a packaging flag.

## Manual GitHub verification

`.github/workflows/verify-windows.yml` uses only `workflow_dispatch`; pushes and pull requests do not start tests. It can run verification alone or produce clearly marked unsigned development artifacts. It has read-only repository permissions and never publishes a release or accesses signing material.

GitHub requires a dispatchable workflow to exist on the default branch before it appears under **Actions → Run workflow**. While this workflow exists only on the repair branch, local commands remain available; enabling the manual workflow requires merging its reviewed definition. No workflow has been run merely by adding this file.
