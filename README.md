# Prowtege v5.9.0

**Offline-first double-entry treasury & accounting ledger** built for desktop (Tauri 2), Android (APK), and local static web — with zero cloud dependency, accounts, or subscriptions.

Pacific Harbor Trading is the built-in **5-year Philippine sample company** (**100 customers**, **50 vendors**, **30 mixed monthly/semi-monthly/hourly employees**, **5 Philippine operating banks `BDO`, `UB`, `PNB`, `RCBC`, `BPI` + 5 `-SK` safekeeping vaults**, **reconciled & closed through Nov 2026** across 4 FY closes `2022–2025` + 11 monthly 2026 closes with zero CPA warnings, statutory & VAT remittances paid through Oct 2026, and live Dec 2026 open AR/AP/PDCs, grouped check receipts, and VATable recurring schedules). Create additional companies from the header switcher or **Options → Company & sample**. On Desktop and Android, books live locally in an embedded **SQLite WAL database** with **delta-only IPC**, **incremental FTS5 full-text search**, clean-exit **WAL checkpointing**, and indexed **SQLite B-Tree journal & entity tables**; on Web, books use incremental per-company IndexedDB storage with `Ctrl+Z` / `Ctrl+Y` Undo/Redo and portable JSON backups.

## Highlights

- **2-Color Light/Dark Identity & Live Persistence Status Bar:** Crisp 2-color `bag-icon` brand marks across Web, Windows, and Android plus `agent-loading` startup/slow-work emblem; `Pending save…` → `Saving…` → `Saved` persistence phases with `3px` top bar, inline footer progress track, paint-yielding busy runner, and a non-blocking floating pill with elapsed time for slow operations (>250ms).
- **Multi-Mode Print Preview & Stress-Tested CSV Exports:** **Single page (`◀/▶`)**, **Scroll**, and **2-up Multi-page** preview modes with **Fit 1 page**, row-aware pagination with repeating table headers, lazy-mounted print portals, single-BOM RFC-4180 CSV exports (21 spreadsheets verified across 5 years of transactions), and formula-injection guards.
- **100% Unified Workspace Tables:** Every table across Register, Banks, Customers, Vendors, Employees, Invoices, Bills, Receipts, Checks, Reconcile, Forecast, **Reports (all sub-tabs)**, **Ledger (Journal, Chart of Accounts, Account Register)**, **Close (Checklist, Snapshot, Audit)**, and **Options → Recurring** shares consistent Search, Filters, View (**List** with resizable/hideable/alignable columns + **Auto-fit default** & **Auto-fit all**, and **Grid** virtualized cards).
- **Modular 2026–27 Regional Tax & Payroll Engines + Formula Autochecker:** Toggleable per module in **Options → Tax & modules** with individual per-employee and per-paycheck statutory switches, prominent bookkeeping/CPA disclaimers across Options, Employees, Reports, and Printouts, and a built-in **Tax Formula Autochecker** (offline golden-case math verification + tax-year staleness detection in CPA Health Check + optional manual `"Check for updates"` against `public/tax-schedules.json`) — updated **Philippines** (SSS 15%, PhilHealth 5%, Pag-IBIG ₱10k cap, BIR RR 11-2018 Annex E, ₱90k 13th-month exempt split), **UK** (PAYE + 8%/2% EE & 15%/£5k ER NI), **US** (2026 IRS Rev. Proc. 2025-32 + FICA), **AU** (2026–27 ATO 15% bracket, Medicare shade-in & 12% Super), and **SG** (2026 CPF S$8,000 ceiling & graduated low-wage brackets).

## Screenshots

| Treasury Desk (Light) | Treasury Desk (Dark) |
| --- | --- |
| ![Treasury Desk Light](docs/screenshots/desk.png) | ![Treasury Desk Dark](docs/screenshots/desk-dark.png) |

| Bank Register | Daily Bank Balance Forecast |
| --- | --- |
| ![Bank Register](docs/screenshots/register.png) | ![Daily Bank Forecast](docs/screenshots/forecast.png) |

| Reports & 2026 Payroll | Mobile Responsive (Light & Dark) |
| --- | --- |
| ![Reports](docs/screenshots/reports.png) | ![Mobile Desk](docs/screenshots/desk-phone.png) |

## Download Latest Release

Prebuilt offline installers are published on [GitHub Releases](https://github.com/eect13/prowtege/releases/latest):
- **Windows:** `Prowtege_5.9.0_x64-setup.exe` (NSIS) or `Prowtege_5.9.0_x64_en-US.msi` (MSI)
- **Android (Release-Signed):** `prowtege-v5.9.0-arm64-release.apk` (direct sideload) & `prowtege-v5.9.0-release.aab` (Google Play App Bundle)
- **Web (Static):** Built via `npm run deploy:web` or `node scripts/pack-web.mjs` (`builds/web/`, serve with `node builds/web/serve.mjs`)

## Project Structure & Build Launchers

All build scripts output cleanly into `builds/{windows,android,web}/`:

| Target | Command / Double-click | Output |
| --- | --- | --- |
| **Windows (Installer)** | `build-windows.bat` or `node scripts/deploy.mjs` | `builds/windows/Prowtege_{ver}_x64-setup.exe` & `.msi` (bundles WebView2, Start Menu + Desktop shortcuts) |
| **Android (Signed APK & AAB)** | `build-android.bat` or `node scripts/pack-android.mjs` | `builds/android/prowtege-v{ver}-arm64-release.apk` & `.aab` |
| **Android Release Signing** | `deploy\android\setup-signing.bat` or `node scripts/setup-android-signing.mjs` | Generates permanent PKCS12 keystore outside git (`%USERPROFILE%\.prowtege-signing\`) |
| **Web (Static)** | `deploy\web\build-web.bat` or `node scripts/pack-web.mjs` | `builds/web/` (serve locally with `deploy\web\serve-web.bat` or `node builds/web/serve.mjs`) |
| **Dev Desktop** | `deploy\windows\setup-desktop.bat` or `npm run desktop` | Opens live Tauri desktop window |

### Prerequisites

- **Windows:** [Node.js 22 LTS](https://nodejs.org), Rust toolchain (`rustup`), and [Visual Studio Build Tools](https://visualstudio.microsoft.com/visual-cpp-build-tools/) (*Desktop development with C++*).
- **Android:** Node 22, Rust (`aarch64-linux-android`), JDK 17 (Microsoft OpenJDK 17 or Temurin 17), and Android Studio SDK + NDK.
- **Note:** `.npmrc` sets `legacy-peer-deps=true`. Local storage keys (`prowtege-*`) silently fall back to legacy `finance-manager-*` keys so existing preferences migrate without data loss.

## Verification

```bash
node --test scripts/vibe-installers.test.mjs
node scripts/sync-version.mjs --check
npm run typecheck
npm run lint
npm test
npm run build
npm run test:e2e
cargo test --manifest-path src-tauri/Cargo.toml
cargo fmt --manifest-path src-tauri/Cargo.toml -- --check
cargo clippy --manifest-path src-tauri/Cargo.toml -- -D warnings
```

See [CHANGELOG.md](CHANGELOG.md), [CONTRIBUTING.md](CONTRIBUTING.md), [deploy/README.md](deploy/README.md), and [docs/ANDROID-SIGNING.md](docs/ANDROID-SIGNING.md) for more details.

**License:** MIT — see [LICENSE](LICENSE).
