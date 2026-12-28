# Prowtege Architecture & Engineering Invariants

Technical architecture overview and standing implementation invariants for **Prowtege**.

## 1. Accounting Engine & Persistence

- **Integer-cent arithmetic:** All monetary amounts are stored and calculated in integer cents (minor units) to avoid floating-point drift.
- **Double-entry enforcement:** Every posting helper in `src/lib/finance/actions.ts` produces a balanced journal (`sum(debits) === sum(credits)`). The Rust SQLite layer (`src-tauri/src/db.rs`) re-validates balance using checked integer arithmetic before committing.
- **Period lock & auditability:** Closed periods reject backdated edits or deletions. Adjustments to closed or reconciled entries must use dated credit notes, vendor credits, bad-debt write-offs, or append-only journal reversals.
- **Local-first storage:**
  - **Windows & Android (Tauri 2):** Embedded SQLite WAL database (`prowtege.db`) with FTS5 full-text search, serialized FIFO write gate (`write_gate`), `PRAGMA synchronous = FULL`, uncapped append-only `audit_log` table, and clean-exit WAL checkpointing.
  - **Web Demo (Browser):** Per-company IndexedDB storage with localStorage fallback.
  - **Zero cloud lock-in:** No mandatory accounts, cloud sync, or telemetry. Android sets `android:allowBackup="false"` so OS cloud backup never silently copies the database.
- **Portable backup verbs:**
  - **Save / Save encrypted…** exports a company JSON backup (plain or `AES-256-GCM` / `PBKDF2-SHA256` passphrase-encrypted).
  - **Replace from backup** replaces the open company after pre-import summary verification and a local safety snapshot.
  - **Append-only merge…** adds missing records by ID without overwriting closed or reconciled entries.
  - **Restore last local copy** restores the most recent local device snapshot.

## 2. Regional Tax & Payroll Modules

- **Philippines (`PH`):** Optional via **Options → Tax & modules** (enabled by default for `PHP` / Pacific Harbor sample; off otherwise). Pay runs post `periodPayAmount` (`12/52` weekly, half semi-monthly) and split statutory accounts `2211–2214` + `5310` when enabled.
- **Other regional modules:** `usPayroll`, `sgCpf`, `genericVat`, `auBas`, `ukPaye`, and `multiCurrency` are independent bookkeeping estimate worksheets and CSV exports — not certified tax-filing engines.
- **Country pack apply:** Applying a country pack enables that region's modules and disables conflicting regional packs while preserving `multiCurrency`.
- **Toggling modules off** hides module UI and exports without deleting posted paychecks, balances, rates, or accounts.

## 3. UI, Tables & Virtualizer Invariants

- **Independent sheet-style columns:** List columns store independent pixel widths (`useColWidths`). Avoid merging unrelated fields into Name/Customer/Payee or using full-width last-column flex hacks.
- **Column resize handles:** Enabled on desktop List views (`>= 768px`) regardless of pointer capability (hybrid touch laptops still have mouse cursors); hidden on phone views.
- **Sticky headers & ticks:** Customers/Vendors `Name` header remains `sticky` (never `position: static`). `.register-tick` stays at `z-index: 0` below the opaque sticky `thead` (`z-index: 8`). Table headers use a clean bottom rule without inset vertical dividers.
- **View column chips:** Supported across invoices, bills, receipts, checks, banks, employees, ledger, party views, reconcile, and reports (`Actions` and Reconcile check stay pinned; at least one column stays visible).
- **Consistent row height & type scale:** Every Grid card and List table inherits `--list-type` (default `12px`). Row heights are uniform (column-width resizing only).
- **List vs. Grid layout default:** Grid under `768px` (`isNarrowUi`), List on desktop — saved `localStorage` preference wins (`defaultListLayout()` / `readPhoneLayout()`).
- **Virtualizer rules:**
  - Register and Reconcile use a single virtualizer with workspace scrolling (`listScrollElement` + `scrollMargin`) and never combine `list-card` and `list-grid` on the same element.
  - DocCards, party directories, and Banks Grid use `CardGrid` (`useCardVirtualizer`).
- **Actions column:** Last column uses `ActionsHeader` (centered, non-sortable); primary identifier columns remain sortable.

## 4. Overlay Stacking & Dialog Rules

- Keep overlay z-index rules defined in `src/styles.css` (unlayered Tailwind `z-[...]` utilities lose to `.dialog-sheet { z-index: 60 }`):
  - Confirmation overlay: `70`, sheet: `80`
  - Portaled party/account combos: `[data-party-list] { z-index: 90; pointer-events: auto }`
  - Radix popper wrapper: `120`
- Portaled combos and date calendars position via `placeFixedPopover` (`visualViewport`).
- Mobile sheets align to the top so virtual keyboards do not obscure active inputs.
- Destructive confirmation dialogs requiring a typed phrase do not dismiss on backdrop click (Cancel / Close remain available).

## 5. Desktop, Android & Release Packaging

- **Desktop runtime:** Tauri 2 on Windows with single-instance window focus, Start Menu & Desktop shortcuts, and native Win32 `MessageBoxW` fatal error reporting + `crash.log`.
- **Android runtime:** Tauri 2 ARM64 release-signed APK and Google Play AAB with SAF Save-As export and native `PrintManager` bridge.
- **Output directories:** All release packages write to `builds/{windows,android,web}/` (kept outside git alongside signing keystores and local test artifacts).
