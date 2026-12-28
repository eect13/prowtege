# Contributing to Prowtege

Thanks for helping improve **Prowtege**!

## Development Setup

1. Install [Node.js 22 LTS](https://nodejs.org) and the Rust toolchain (`rustup`).
2. Clone the repository and install dependencies (`npm install` — `.npmrc` enables `legacy-peer-deps=true`).
3. Run the web app in dev mode with `npm run dev` or the desktop window with `npm run desktop`.

## Engineering Invariants

- Read [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) before modifying tables, virtualizers, CSS stacking layers, or accounting mutations.
- Keep all app UI, fonts, and bundles 100% offline — never load remote fonts, analytics, or CDNs inside the application runtime.
- Keep money calculations strictly in integer cents (`safe integer`), double-entry journals balanced (`debit === credit`), and mutations routed through pure helpers in `src/lib/finance/actions.ts`.
- Keep overlay stacking defined in `src/styles.css` rather than ad-hoc Tailwind `z-[...]` utilities so modals, popovers, and confirmation sheets layer predictably.

## Required Checks Before Opening a Pull Request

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
