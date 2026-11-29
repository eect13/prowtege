# Contributing to Prowtege

Thanks for helping improve **Prowtege**!

## Development Setup

1. Install [Node.js 22 LTS](https://nodejs.org) and the Rust toolchain (`rustup`).
2. From `Prowtege/`, install dependencies (`npm install` — `.npmrc` enables `legacy-peer-deps=true`).
3. Run the web app in dev mode with `npm run dev` or the desktop window with `npm run desktop`.

## Standing Engineering Rules

- Read `AGENTS.project.md` before modifying tables, virtualizers, CSS stacking, or accounting mutations.
- Keep all UI, fonts, and bundles 100% offline — never load remote fonts, analytics, or CDNs.
- Keep money calculations strictly in integer cents (`safe integer`), double-entry journals balanced (`debit === credit`), and mutations routed through pure helpers in `src/lib/finance/actions.ts`.
- Avoid unlayered/utility stacking bugs (`z-[...]` loses to `.dialog-sheet` — use classes in `src/styles.css` for overlays).

## Required Checks Before Opening a Pull Request

```bash
node --test scripts/vibe-installers.test.mjs
node scripts/sync-version.mjs --check
npm run typecheck
npm run lint
npm test
npm run build
npm run test:e2e
cargo fmt --manifest-path src-tauri/Cargo.toml -- --check
cargo clippy --manifest-path src-tauri/Cargo.toml -- -D warnings
```
