# Static Web Build & 1-Click Local Preview

- **1-click preview:** Double-click `preview-web.bat` at the repo root (or `deploy\web\preview-web.bat`, or run `npm run preview:web`). It automatically builds `builds\web\` if missing or outdated, picks a free local port (`4173+`), and opens Prowtege in your default browser. Pass `--lan` to preview on your phone over Wi-Fi.
- **Manual pack / serve:** Double-click `build-web.bat` (or `node scripts/pack-web.mjs`) then `serve-web.bat` (or `node builds/web/serve.mjs --open`).
