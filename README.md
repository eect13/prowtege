<div align="center">

<img src="docs/assets/favicon.svg" alt="Prowtege Logo" width="68" height="68" />

# Prowtege

**Offline-first double-entry treasury & accounting ledger for Windows, Android, and Web.**

[![Latest Release](https://img.shields.io/github/v/release/eect13/prowtege?label=release&style=flat-square)](https://github.com/eect13/prowtege/releases/latest)
[![CI](https://img.shields.io/github/actions/workflow/status/eect13/prowtege/ci.yml?label=CI&style=flat-square)](https://github.com/eect13/prowtege/actions/workflows/ci.yml)
[![Website](https://img.shields.io/badge/website-live-243542?style=flat-square)](https://eect13.github.io/prowtege/)
[![License: MIT](https://img.shields.io/badge/license-MIT-1f7a53?style=flat-square)](LICENSE)

[**Product Website**](https://eect13.github.io/prowtege/) · [**Try Live Web Demo**](https://eect13.github.io/prowtege/app/) · [**Download v5.11.2**](https://github.com/eect13/prowtege/releases/latest) · [**Changelog**](CHANGELOG.md) · [**Signing Guides**](docs/ANDROID-SIGNING.md)

</div>

---

## Overview

**Prowtege** is a fast, Peachtree-style double-entry accounting and treasury ledger built with **Tauri 2**, **React 19**, **TypeScript**, and embedded **SQLite WAL** — with zero cloud dependency, zero accounts, and zero subscriptions.

It ships with **Pacific Harbor Trading**, a realistic **5-year Philippine sample company** (`100` customers, `50` vendors, `30` mixed monthly/semi-monthly/hourly employees, `5` Philippine operating banks `BDO`, `UB`, `PNB`, `RCBC`, `BPI` + `5` `-SK` safekeeping vaults, reconciled & closed through Nov 2026 across 4 fiscal year-end closes with zero CPA warnings). Create your own blank or multi-company books anytime from the header switcher or **Options → Company & sample**.

## Highlights

- **Embedded SQLite WAL & FTS5:** Delta-only IPC, incremental full-text search (including quoted `OR-xxxx` receipt queries), strict integer-cent journal balance enforcement before commit, clean-exit WAL checkpointing, and portable JSON backups.
- **Safekeeping (`-SK`) Vaults & Daily Cash Forecast:** Separate spendable cash from held/post-dated checks in paired `-SK` vaults with 1-click deposit transfers and configurable per-bank daily balance projections.
- **Reconcile, Period Packs & Month-End Close:** Historical `asOf` reconciliation proof boards, atomic fee/interest adjustments, printable period packs, locked periods, closed-year archiving, and fiscal year-end closing into `3100 Retained Earnings`.
- **11-Point CPA Accuracy Check:** Live diagnostics covering Trial Balance equality, Balance Sheet balance, AR/AP subledger ties, individual journal integrity, register-to-GL parity, stale uncleared items, and tax-year freshness.
- **Modular 2026–27 Regional Tax & Formula Autochecker:** Toggleable per module in **Options → Tax & modules** with per-employee statutory switches, prominent bookkeeping/CPA disclaimers, offline golden-case math self-checks, staleness warnings, and optional manual update checks — covering **PH**, **US**, **UK**, **AU**, and **SG**.
- **Desktop & Mobile Parity:** Unified Search, Filters, Sort, resizable/hideable/auto-fit columns, responsive virtualized Grid cards, multi-mode Print Preview (Single, Scroll, 2-up), single-BOM RFC-4180 CSV exports, and native Android SAF Save-As + PrintManager bridge.

## Screenshots

| Treasury Desk (Light)                             | Treasury Desk (Dark)                                  |
| ------------------------------------------------- | ----------------------------------------------------- |
| ![Treasury Desk Light](docs/screenshots/desk.png) | ![Treasury Desk Dark](docs/screenshots/desk-dark.png) |

| Bank Register                                   | Daily Bank Balance Forecast                           |
| ----------------------------------------------- | ----------------------------------------------------- |
| ![Bank Register](docs/screenshots/register.png) | ![Daily Bank Forecast](docs/screenshots/forecast.png) |

| Reports & Balance Sheet                  | Books → Close                              |
| ---------------------------------------- | ------------------------------------------ |
| ![Reports](docs/screenshots/reports.png) | ![Books Close](docs/screenshots/close.png) |

| Tax Formula Autochecker                          | Mobile Responsive                               |
| ------------------------------------------------ | ----------------------------------------------- |
| ![Tax Autochecker](docs/screenshots/options.png) | ![Mobile Desk](docs/screenshots/desk-phone.png) |

## Download Latest Release (`v5.11.2`)

Prebuilt offline installers and release-signed Android packages are published on [GitHub Releases](https://github.com/eect13/prowtege/releases/latest):

| Platform           | Artifact                             | Notes                                                                             |
| ------------------ | ------------------------------------ | --------------------------------------------------------------------------------- |
| **Windows (NSIS)** | `Prowtege_5.11.2_x64-setup.exe`      | Recommended one-click installer (bundles WebView2 + Start Menu/Desktop shortcuts) |
| **Windows (MSI)**  | `Prowtege_5.11.2_x64_en-US.msi`      | Standard Windows MSI package                                                      |
| **Android (APK)**  | `prowtege-v5.11.2-arm64-release.apk` | Release-signed ARM64 APK for direct sideloading                                   |
| **Android (AAB)**  | `prowtege-v5.11.2-release.aab`       | Release-signed Google Play App Bundle                                             |
| **Static Web**     | `builds/web/`                        | Built locally via `npm run deploy:web`, served with `node builds/web/serve.mjs`   |

## Project Structure & Build Launchers

```text
Prowtege/
├── build-windows.bat          # One-click Windows NSIS/MSI release build
├── build-android.bat          # One-click release-signed Android APK & AAB build
├── preview-web.bat            # One-click local web preview (auto-build + browser launch)
├── deploy/                    # Platform launchers (windows/, android/, web/)
├── docs/                      # Product website (GitHub Pages), screenshots, signing & architecture docs
├── e2e/                       # Playwright desktop & mobile E2E specs
├── public/                    # Static assets & canonical tax-schedules.json manifest
├── scripts/                   # Build, signing, icon & version-sync scripts
├── src/
│   ├── components/            # Shared UI, print preview, dialogs, CPA & tax cards
│   ├── lib/finance/           # Double-entry engine, SQLite/Web storage, tax/, __tests__/
│   └── routes/                # TanStack Router views
└── src-tauri/                 # Rust SQLite WAL engine & Tauri 2 desktop/Android shell
```

| Target                        | Command / Double-click                                                         | Output (`builds/`)                                                                        |
| ----------------------------- | ------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------- |
| **Windows Installer**         | `build-windows.bat` or `node scripts/deploy.mjs`                               | `builds/windows/Prowtege_{ver}_x64-setup.exe` & `.msi`                                    |
| **Android APK & AAB**         | `build-android.bat` or `node scripts/pack-android.mjs`                         | `builds/android/prowtege-v{ver}-arm64-release.apk` & `.aab`                               |
| **Android Signing Setup**     | `deploy\android\setup-signing.bat` or `node scripts/setup-android-signing.mjs` | Permanent PKCS12 keystore in `%USERPROFILE%\.prowtege-signing\`                           |
| **1-Click Local Web Preview** | `preview-web.bat` or `npm run preview:web`                                     | Auto-builds if needed, picks free port (`4173+`), opens browser (`--lan` for phone Wi-Fi) |
| **Static Web Pack**           | `deploy\web\build-web.bat` or `node scripts/pack-web.mjs`                      | `builds/web/` (serve via `deploy\web\serve-web.bat`)                                      |
| **Dev Desktop**               | `deploy\windows\setup-desktop.bat` or `npm run desktop`                        | Opens live Tauri desktop window                                                           |

### Prerequisites

- **Windows:** [Node.js 22 LTS](https://nodejs.org), Rust toolchain (`rustup`), and [Visual Studio Build Tools](https://visualstudio.microsoft.com/visual-cpp-build-tools/) (_Desktop development with C++_).
- **Android:** Node 22, Rust (`aarch64-linux-android`), JDK 17 (Microsoft OpenJDK 17 or Temurin 17), and Android Studio SDK + NDK.

## Verification

```bash
node --test scripts/build-output.test.mjs
node scripts/sync-version.mjs --check
npm run format:check
npm run typecheck
npm run lint
npm test
npm run build
npm run test:e2e
cargo fmt --manifest-path src-tauri/Cargo.toml -- --check
cargo test --manifest-path src-tauri/Cargo.toml
cargo clippy --manifest-path src-tauri/Cargo.toml -- -D warnings
```

> **Bookkeeping & Tax Disclaimer:** Built-in VAT, GST, payroll withholding, and statutory contribution formulas are bookkeeping estimates for internal accounting and accountant review only. They are not certified tax-filing software and do not replace official tax authority portals or licensed CPA sign-off.

See [CHANGELOG.md](CHANGELOG.md), [CONTRIBUTING.md](CONTRIBUTING.md), [deploy/README.md](deploy/README.md), [docs/ANDROID-SIGNING.md](docs/ANDROID-SIGNING.md), [docs/WINDOWS-SIGNING.md](docs/WINDOWS-SIGNING.md), and [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

**License:** MIT — see [LICENSE](LICENSE).
