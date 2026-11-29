# Windows (priority)

This is a **Tauri 2 desktop app**. Double-click `deploy.bat` at the repo root for NSIS setup + MSI installers in `builds/windows/`. Copy an installer to other PCs — they do not need Node or Rust.

## One-click on this PC

1. Install **Node 22+** and **Visual Studio Build Tools** with “Desktop development with C++”.
2. Double-click `desktop-setup.bat` once — it installs Rust if missing and can open the app window.
3. Double-click `deploy.bat` to build the installers.
4. Run the NSIS setup or MSI from `builds/windows/`. Both Start Menu and Desktop shortcuts named **Prowtege** are created.

`run.bat` launches the compiled `src-tauri/target/release/prowtege.exe` if already built.

## Output layout

| File | Role |
| --- | --- |
| `deploy.bat` (repo root) | `npm install` + Vite desktop UI + cargo release + NSIS/MSI |
| `desktop-setup.bat` | Installs Rust if needed and runs `tauri dev` |
| `run.bat` | Starts the release `.exe` after a local compile |
| `builds/windows/` | Final NSIS setup `.exe` and `.msi` (older builds move to `builds/windows/archive/`) |

Books stay in **this computer’s WebView2 profile** (IndexedDB). Download a backup to move them.
