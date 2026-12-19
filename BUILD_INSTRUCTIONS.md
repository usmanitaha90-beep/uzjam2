# UZjam 2.0 Build Instructions

## Prerequisites (Windows 11 x64)

- **Node.js 22+** and **npm 10+**
- **Rust toolchain** (`rustc` + `cargo`, stable MSVC target `x86_64-pc-windows-msvc`)
- **Visual Studio 2022+ Build Tools** with "Desktop development with C++" workload (for Tauri / Windows COM / SQLite bundling)
- **WebView2 Runtime** (pre-installed on Windows 11)
- **NSIS 3.x** (automatically fetched/cached by Tauri CLI for installer packaging)

## Install Dependencies

```powershell
npm ci
```

## Explicit Build & Development Targets

| Command | Target | Output |
| --- | --- | --- |
| `npm run dev:studio` (or `dev:web`) | Studio browser development server (`http://localhost:5173`) | Live browser workstation with Web Audio EQ + 5 ms limiter worklet |
| `npm run build:studio` (or `build:web`) | Production Studio web bundle | `dist/` (includes `dist/audio/limiter-worklet.js`) |
| `npm run desktop:dev` | Windows 11 Tauri v2 desktop app (debug) | Live native window + XENEON EDGE companion + Rust DSP + WASAPI |
| `npm run build:desktop` (or `desktop:build`) | Unsigned Windows desktop `.exe` & NSIS installer | `src-tauri/target/release/uzjam-desktop.exe` & `src-tauri/target/release/bundle/nsis/` |
| `npm run build:extension` | Chrome Exact-Tab MV3 unpacked extension | `target/extension/` |
| `npm run build:release` | Release-gated Windows packaging script (`tools/build-windows-release.ps1`) | Versioned candidate + `SHA256SUMS.txt` + build provenance JSON |

## Compile, Typecheck & Schema Checks (Fast Pre-Test Gate)

```powershell
cargo check --workspace --all-targets
npm run typecheck
npm run build:studio
npm run validate:schema
npm run check:frontend-boundary
```

## Full Automated Verification (Testing Phase)

```powershell
cargo test --workspace --all-targets
npm test
npm run validate:schema
```

## Release Gate Discipline

Follow [docs/RELEASE_GATES.md](docs/RELEASE_GATES.md) before publishing any binary:
1. Complete the full testing phase (`TESTING.md`) against the exact commit SHA to be packaged.
2. Never present unsigned development builds (`Get-AuthenticodeSignature` = `NotSigned`) as signed production releases.
3. Keep `main`, the hosted web deployment, and public downloads unchanged until review and explicit publication approval.
