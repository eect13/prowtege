# Prowtege — bugs & improvements (v5.2.0)

Updated for **v5.2.0** (`2026-11-28`). Historical notes remain preserved below.

## Resolved in v5.2.0

| # | Area | Issue / Improvement | Resolution |
| --- | --- | --- | --- |
| P52-1 | Window Close | `onCloseRequested` blocked close with `preventDefault()` while `default.json` lacked `core:window:allow-close` / `allow-destroy` | Granted `core:window:allow-close` + `allow-destroy`, moved close listener to singleton, skipped `preventDefault()` when idle (`hasPendingPersistence()`), and called `win.destroy()` after flushing |
| P52-2 | Runtime Freezes | Redundant 5s 5 MB IndexedDB `JSON.stringify` mirror on Tauri SQLite WAL + per-row `ResizeObserver` storms in `RowActions` | Skipped IndexedDB local-backup mirror under Tauri runtime, raised store debounce to `350ms`, and removed per-row `ResizeObserver` from `RowActions` |
| P52-3 | `DateInput` Typing | Mid-keystroke `maskTypedDate` injected `/` on digit 3 (`120` → `1/20`), corrupting `120526` typing | Replaced with free-typing buffer formatted cleanly on `Tab`/`Enter`/`Blur` plus `-`/`.` separators and QuickBooks `T`/`+`/`−`/`W`/`K`/`M`/`H`/`Y`/`R` keys |
| P52-4 | Calendar | WebView2 `dragDropEnabled` swallowed desktop drag and 7-col mobile month was cramped | Disabled native file-drop hook (`"dragDropEnabled": false`), removed HTML5 drag completely, added configurable **Month / Week / Agenda** views (mobile defaults **Agenda**) + **Hide weekends** + 1-click **Move to date…** |
| P52-5 | Registers | No direct Bank Register jump from Banks or GL running-balance Account Register | Promoted top Bank tabs + `?bank=<id>` deep link from Banks, and added `accountRegisterLines` + **Account register** tab & Chart of Accounts drill-down in General Ledger |
| P52-6 | Cash Forecast | Aggregate-only curve lacked per-bank daily ending balance matrix | Added `bankDailyBalanceForecast` + configurable `X`-day **Daily bank balances** matrix tab on Forecast (linked from Reports) |
| P52-7 | Mobile UI | Sticky flush select bar, 2-col orphan 3rd KPI tile on Employees, squeezed filter wrap, duplicate card buttons | Fixed floating mobile Register bar, 3-up `grid-cols-3` Employees KPIs, deduplicated card actions into `⋯`, unified toolbar wrapping, and removed dead CSS/imports |

---

## Resolved in v5.1.0

| # | Area | Issue / Improvement | Resolution |
| --- | --- | --- | --- |
| P51-1 | Persistence & Close | Full-table SQLite rewrites on every mutation could block WebView/UI or miss last-second close writes | Switched `src-tauri/src/db.rs` to async `spawn_blocking`, incremental entity & journal/line diffing, dirty-only `FTS5` rebuilds, `PRAGMA cache_size = -16000`, O(1) idle backup diff, and Tauri `onCloseRequested` `flushPendingPersistence()` |
| P51-2 | Safekeeping & + Post | Redundant global `bank-safe` & `Hold in safekeeping` checkboxes cluttering `+ Post`, `Receipts`, and `RecordSheet` | Replaced with per-bank sibling vaults (`+ Add -SK`, `Bank.isSafekeeping` / `parentBankId`), **Spendable cash** vs **In safekeeping (-SK)** totals, 1-click **Deposit to Parent**, and a 24-month sample (`2025–2026`, `BDO` + `BDO-SK`) |
| P51-3 | Gestalt Card Grids | Asymmetric virtualized column padding narrowed middle grid columns on desktop | Unified `--list-card-gap` & `--list-grid-inset` to `0.75rem` (`12px`), measured actual container width in `useCardLanes`, and computed exact equal `colWidth`/`colLeft` offsets in `CardGrid` |
| P51-4 | Options UI | Single vertical scroll stack in Desktop Options left wide screens empty | Built a 6-category **2-Pane Options Console** (`Company & sample`, `Display & lists`, `Tax & modules`, `Backup, close & DB`, `Recurring`, `Tutorial & shortcuts`) with hash-to-category routing |
| P51-5 | Tutorial | Blocking modal dialog dimmed UI and showed wrong Quick Tour total (`Step X of 9`) | Rebuilt as a collapsible non-blocking **Floating Coach Dock** (`Quick Tour` 5 steps vs `Full Guide` 9 steps), `[data-coach-active]` spotlighting, and route-persistent `Go there` navigation |
| P51-6 | Calendar Drag | Cards inside Calendar `DayPanel` couldn't be dragged onto days, and reconciled lines failed silently | Added `DayPanel` drop zones, draggable cards, WebView2 state fallback, 520ms month-edge hover stepping, unlocked `allowReconciled: true` rescheduling, and **Move to date…** modal |
| P51-7 | Mobile Card Actions | Swipe-right-to-delete conflicted with OS edge back gestures | Removed `swipe-row.tsx`; added explicit `⋯` (`CardMoreButton`) + 480ms scroll-safe long-press (`useCardLongPress`) across all card views |
| P51-8 | QuickBooks Autofill | Comboboxes required `Enter` and ranked substring matches before prefix matches | Added `rankComboMatches` (prefix-first), muted inline `ghostSuffixFor` hint, and `Tab` + blur auto-commit in `PartyCombo`, `BankCombo`, and `AccountCombo` |
| P51-9 | Tooltips | Interactive toolbars used slow/stale native browser `title=` strings | Standardized chrome tooltips on Radix `<Tip>` popovers with updated copy |

---

## Fixed in v3.63.63

| # | Severity | Issue | Fix |
| --- | --- | --- | --- |
| U1 | Med | Desk close banner repeated the month-end date | `deskCloseLine` keeps the blocker when it already names that date |
| U2 | Med | “After invoices in and bills out” looked like the 90-day path | Labeled “Open position, not this path” |
| U3 | Med | A packed year vanished from reports with no mark | Reports and the register say the detail is in a year file |
| U4 | Med | First word or an exact amount covered the wrong budget | Every word of the name must match; an exact amount only counts on the same account |
| U5 | Low | Desktop smoke shot the hydrate splash | Smoke waits until “Opening the books” is gone |

## Fixed in v3.63.62

| # | Severity | Issue | Fix |
| --- | --- | --- | --- |
| Y1 | High | A decade of daily postings stayed in the hot file after close | Pack closed year downloads a restore file and leaves one condensed journal. Open items, budgets, and the roster stay. Trial balance matches. |
| Y2 | Low | A budget with no usable name looked like the others | The row says Untagged. Forecast still matches that line only by an exact amount. |
| Y3 | Low | TRAIN / payroll tables could be read as the annual return | Payroll, roster estimate, and 13th month say they are a period worksheet, not the annual income tax return. |

## Fixed in v3.63.61

| # | Severity | Issue | Fix |
| --- | --- | --- | --- |
| H1 | High | Overdue open invoices and bills never entered the cash path | Park them on the forecast start date |
| H2 | High | Pay all could run twice when the payee was not exactly “Staff payroll” | Refuse when salaried paychecks already exist that month; a single slip stays extra |
| H3 | Med | A partial month added the full budget, or a half check hid the rest | Add only the uncovered gap; a half payroll check leaves the other half |
| H4 | Med | This month’s budget was skipped unless today was the 1st | Leftover budget for the open month lands today |
| H5 | Med | Forecast rescanned every document for every budget line | One pass over checks, bills, and invoices builds the month cover |

## Fixed in v3.63.60

| # | Severity | Issue | Fix |
| --- | --- | --- | --- |
| T1 | High | Pay all still posted cash on top of the Staff payroll lump | `payEmployees` refuses when a lump covers that month |
| T2 | Med | Roster estimate was monthly-only | Uses each employee’s pay period; CSV export |
| T3 | Med | One check on an account skipped every budget on that account | Cover per line by name or amount (half-month counts) |
| T4 | Med | Untagged budgets and inflow budgets still stacked | Name match; inflow skipped when open invoices in the month ≥ budget |
| T5 | Low | Dates required slashes and eight digits | Compact 09131992 / 091392 / 91326 / 0913; amounts take ₱ $ spaces ( ) |
| T6 | Low | Forecast always started from today even after a future lock | `forecastAsOf` is today, or the day after `closedThrough` when that date is still ahead |

## Fixed in v3.63.59

| # | Severity | Issue | Fix |
| --- | --- | --- | --- |
| F1 | Med | 90-day forecast was fixed; brief asked for 30/60/90/180 | `settings.forecastDays` + pills on Forecast; Desk follows |
| P5 | Med | PH remittance table stayed ₱0 on the vendor-lump sample | Roster statutory estimate worksheet when posted 2211–2214 are empty |

## Fixed in v3.63.58

| # | Severity | Issue | Fix |
| --- | --- | --- | --- |
| P1 | High | Pay all on the sample posted a second payroll on top of the Staff payroll lump | Employees copy and Pay all button say it is a second run |
| P2 | High | Recurrences still due in Sep 2026 after the whole year was seeded | Next dates are Jan 2027; Desk no longer offers Post 4 due; old files get Reload sample |
| P3 | Med | 90-day forecast added monthly budget on top of checks already in that month | Skip an outflow budget when that account already has a check or open bill that month |
| P4 | Med | PH remittance and 13th-month table looked like nobody was paid | Payroll tab says the vendor lump does not fill those accounts or the 13th table |
| P6 | Med | Desk close banner led with “619 uncleared” | No finished statement: “Statements stop at” the bank stamp |
| P7 | Med | Workspace Open confirm talked about this company only | Title and body say every company is replaced |
| P10 | Low | Find looked like it searched the whole company | Visible “Register only” line |

## Fixed in v3.63.57

| # | Severity | Issue | Fix |
| --- | --- | --- | --- |
| 1 | Med | Staff payroll lump ₱252,800 vs 13 named employees ~₱380k | Halves ₱190k / month+13th ₱380k / transfers ₱385k; Reload callout if `bud-pay` is old |
| 2 | Med (UX) | Open replaced the company with no confirm | File pick → ConfirmDelete kind `open` / REPLACE → `importBackup` |
| 3 | Low (UX) | Regional-pack honesty lived behind More on phone | Always-visible CardDescription: worksheets/CSV, not filing engines |
| 4 | Low (UX) | Phone Desk “In the bank (est.)” wrapped on 2-col tiles | Shorten label; nowrap+ellipsis on eyebrows and bank nicknames |
| 5 | Low (UX) | Hydrate splash was unbranded text | AppMark + name + “Opening the books…”; still no chrome before hydrate |

## Fixed in v3.63.56

| # | Severity | Issue | Fix |
| --- | --- | --- | --- |
| D1 | Low | README changelog still listed 19–55 (including `What'''s` typos on 24/25) | Keep 56/55/54 on README; older notes stay here |
| D2 | Low | Dead Options-density React store (`useListDensity` / `isCompact`) after UI removed | Boot script only — still clears Compact localStorage before paint |
| G1 | Docs | Gallery still showed the boutique sample | Recaptured desk / register / reports / reconcile / employees / options / phone |



## Fixed in v3.63.55

| # | Severity | Issue | Fix |
| --- | --- | --- | --- |
| R1 | Low | Dead Compact CSS / `isCompact` virt paths after Options density removed | Strip Compact-only CSS; Comfortable-only virt estimates; keep force-Comfortable boot + localStorage clear |
| S2 | Med (UX) | Bigger Pacific Harbor only on fresh load; Reload sample buried / unclear for existing profiles | Options Sample jump + `opt-sample`; outdated/missing callout + emphasized Reload; confirm/toast match `resetDemo` replace |

## Fixed in v3.63.54

| # | Severity | Issue | Fix |
| --- | --- | --- | --- |
| B7 | Med (UX) | “Bring in from another device” read as a twin of Save | Honest verbs: Save = export, Open = replace, Merge = add missing by id, Restore = this-browser snapshot |
| S1 | Low | Pacific Harbor felt like a boutique (~19 parties, 3 employees, ~1,000 docs) | ~40 customers, ~30 vendors, 14 employees, ~1,700 documents |

## Fixed in v3.63.53

| # | Severity | Issue | Fix |
| --- | --- | --- | --- |
| B4 | Low (UX) | No way to clear Backup folder once set | Clear control drops IDB handle + localStorage name |
| B5 | Low (UX) | Same-day Save silently overwrote folder JSON | `window.confirm` before replace when file exists |
| B6 | Low (UX) | Backup buttons + hidden inputs + stamp in one flex-wrap | Actions row / hidden inputs / stamp separated |

## Fixed in v3.63.52

| # | Severity | Issue | Fix |
| --- | --- | --- | --- |
| B4 | Med (UX) | Backup Save fallback paths still used `toast.success` for partial failure | `fallback-saved` / `fallback-downloaded` use `toast.message` (Register-style informational); true success paths keep `toast.success` |

**Deferred (Skye carry Lows — later tips):** (backup Clear / overwrite / flex-wrap done in .53; Compact remnant + Reload sample in .55).

## Fixed in v3.63.51

| # | Severity | Issue | Fix |
| --- | --- | --- | --- |
| G5 | Med (UX) | Grid cards sat too close to borders (`--list-grid-inset` 0.4rem < gap 0.65rem) | Comfortable inset → `0.85rem` (Compact `0.5rem`); Gestalt inset ≥ gap |
| G6 | Med (UX) | Desk Reconcile Grid missed outer inset (phone-media-only rule) | Shared desk+phone virt ul padding via `--list-grid-inset` |
| G7 | Low (UX) | Party Grid double-inset (pane 0.75rem + virt margin) | Pane uses token; `.item-cards-virt` margin 0 inside party Grid |
| P2 | Low (tooling) | Vite warned on broken CSS comment `px-*/py-*` mid-rule | Comment rewritten so `*/` does not close early |
| R1 | Low | Dead density parse/read exports + deprecated `CARD_VIRT_GAP` | Trimmed; `list-density.ts` still forces Comfortable |

## Fixed in v3.63.50

| # | Severity | Issue | Fix |
| --- | --- | --- | --- |
| B3 | Med (UX) | Save fell back from Backup folder to picker/download but toasted as a normal save | `saveCompanyFilePreferFolder` returns `fallback-saved` / `fallback-downloaded`; Options Save toast says it fell back |

## Fixed in v3.63.49

| # | Severity | Issue | Fix |
| --- | --- | --- | --- |
| B1 | Med (UX) | Options Keep books + List density were confusing leftover controls | Removed Keep books button and density Options UI; lock spacing to Comfortable and clear Compact localStorage on boot; storage meter stays |
| B2 | Med (UX) | JSON backup had no clear folder path | Options → Backup folder (File System Access directory handle + `finance-manager-backup-folder` name); Save prefers that folder, else existing picker/download |

## Fixed in v3.63.48

| # | Severity | Issue | Fix |
| --- | --- | --- | --- |
| G4 | Med (UX) | Register/Reconcile Grid virt ul CSS `gap` + `cardVirtGapPx` double-counted (worse mid-scroll when padTop > 0) | Remove CSS `gap` from virt Grid uls only; keep `--list-grid-inset` padding; non-virt `.item-cards` / `.party-dir-cards` keep CSS gap; CardGrid absolute path unchanged |

## Fixed in v3.63.47

| # | Severity | Issue | Fix |
| --- | --- | --- | --- |
| G1 | Med (UX) | Comfortable Grid card py still 0.65rem — felt tight vs locked Gestalt | `--list-cell-py` Comfortable/`:root` → `0.75rem`; Compact stays `0.4rem`; `LIST_CELL_PY_REM` matched (Compact shrink ≈11px) |
| G2 | Med (UX) | Grid stacks sat flush — no shared outer inset | Token `--list-grid-inset` (Comfortable `0.4rem` / Compact `0.25rem`) on Register/Reconcile Grid uls, `.item-cards` / `.party-dir-cards`; virt uses margin (absolute lanes ignore padding) |
| G3 | Med (UX) | Inter-card gap split magic 8 (Register/Reconcile virt) vs 10 / mixed CSS | Token `--list-card-gap` (Comfortable `0.65rem` / Compact `0.5rem`); `cardVirtGapPx` for Register, Reconcile, CardGrid; CSS `gap` on those grids uses the token |
| P1 | Low (tooling) | Android pack `cargo metadata` blew Node default ~1MB maxBuffer | `scripts/pack-android.mjs` `maxBuffer: 64MB` |

## Fixed in v3.63.46

| # | Severity | Issue | Fix |
| --- | --- | --- | --- |
| D5 | Med | Register/Reconcile Compact card virt used magic −20; CardGrid used −12; real py delta ~8px | Shared `cardEstimateSize` / `cardDensityPadDeltaPx` (token `--list-cell-py` math) for Register, Reconcile, CardGrid; `listRowEstimateSize` drops duplicate matrices |
| D6 | Low | Options control title still “List density” | Renamed to **List & Grid density** (subtitle already covered List + Grid) |

## Fixed in v3.63.45

| # | Severity | Issue | Fix |
| --- | --- | --- | --- |
| D3 | Med (UX) | List density only visibly changed List rows — Grid cards kept hardcoded `0.75rem` / Tailwind `px-3 py-3` | Card padding uses `--list-cell-px` / `--list-cell-py`; Register/Reconcile drop utility pad |
| D4 | Low | Virtualizer estimates ignored density; Register did not remeasure on density/type | Density-aware defaults (~40/~48 list; card estimates shrink in Compact); Register measure deps include density + fontSize |

## Fixed in v3.63.44

| # | Severity | Issue | Fix |
| --- | --- | --- | --- |
| F8 | Med (UX) | Forecast budget Grid had no card-open — Edit only via RowActions; docs claimed Enter/dblclick on Grid | Grid title button opens Edit (Employees `openEdit` pattern); `stopOpen` on RowActions kept; List Enter/dblclick unchanged |
| F9 | Low | Edit form showed `"0"` when amount was 0¢ | `formFromItem` uses empty string when `amount` is not > 0 (same empty feel as Add) |
| F10 | Low | Edit dialog title used stale stored name | Static titles: "Budget item" (add) / "Edit budget item" (edit) |

## Fixed in v3.63.43

| # | Severity | Issue | Fix |
| --- | --- | --- | --- |
| F3 | Med (UX) | Budget items had Remove only — no Edit | Shared Add/Edit dialog; Edit on List + Grid (`RowActions`); List Enter/dblclick opens edit |
| F4 | Med (UX) | Remove wiped items on phone Grid mis-tap | `ConfirmDelete` before `removeBudget` (Employees pattern) |
| F5 | Low | Search + kind filter reset on revisit | Persist `finance-manager-forecast-budget-query` / `…-kind` like `useListView` |
| F6 | Low | Add dialog kept prior values after Save | Reset form + edit target after successful save; Add opens empty form |
| F7 | Low | Actions width relied on `vis.on.actions === undefined` | `budgetVisOn = { ...vis.on, actions: true }` for col + `visibleTableWidth` |

## Fixed in v3.63.42

| # | Severity | Issue | Fix |
| --- | --- | --- | --- |
| F1 | Med | Forecast budget List clipped Amount on narrow phones | List\|Grid + View column toggles; Grid cards; search + kind pills on both |
| F2 | Low | Amount column stayed center from old align prefs | Bump `finance-manager-budget-col-aligns` → `…-v2`; Amount defaults right, Name left |

## Fixed in v3.63.41

| # | Severity | Issue | Fix |
| --- | --- | --- | --- |
| D1 | Med | Second desktop launch opened another window | `tauri-plugin-single-instance` (desktop-only) focuses / unminimizes / shows `main` |
| D2 | Low | Messy / leftover Desktop shortcuts after NSIS | `windows/hooks.nsh` writes one `Finance Manager.lnk` and deletes cargo-name aliases |

## Fixed in v3.63.40

| # | Severity | Issue | Fix |
| --- | --- | --- | --- |
| S1 | Med | Country pack Apply was enable-only (US left PH on) | `modulesEnabledByPack` / `settingsPatchForCountryPack` set pack modules on and turn other region packs off; genericVat intentional per pack; multiCurrency preserved |
| S2 | Low | Close Detail left default lost to stored center | Bump `finance-manager-close-check-col-aligns` → `…-v2`; Detail defaults left, Status center |
| S3 | Low | Print payroll / BIR disclaimer when modules off | Hide Print on Payroll tab unless PH payroll; VAT panel disclaimer gated to BIR / genericVat |

## Fixed in v3.63.39

| # | Severity | Issue | Fix |
| --- | --- | --- | --- |
| M4 | Product | Suggested US / SG / VAT / AU / UK / FX packs not built | Settings toggles + estimate tables/CSV (stubs, not filing engines); defaults from currency / taxEnabled; country packs enable related flags |
| M5 | Low | FX / VAT workbook needed a home for rates | `settings.modules` + `fxRates` / `secondaryCurrency`; Reports FX tab and generic VAT monthly workbook gated |

## Fixed in v3.63.38

| # | Severity | Issue | Fix |
| --- | --- | --- | --- |
| M1 | Product | PH payroll / BIR helpers hard-wired worldwide | Settings → Tax & payroll modules toggles; defaults on for PHP / Pacific Harbor, off otherwise; hide UI/exports without deleting data |
| M2 | Low | BIR remittance loops re-scanned accounts/journals per paycheck | Cache code→id + journal-by-id maps in `ph-bir` 13th / 1601 helpers |
| M3 | Low | Export menu always built PH CSV rows | Gate 1601 / VAT summary / 13th actions (and row build) behind modules |

## Fixed in v3.63.37

| # | Severity | Issue | Fix |
| --- | --- | --- | --- |
| O2 | Low | IDB audit / dual backup growth | Cap audit (800 / ~180 KB) on append + normalize; skip identical persist + local-backup JSON; purge closed years drops recon statements ≤ through date |
| O3 | Low | Optional `manualChunks` still open | Vite `manualChunks` for finance + vendor-* on web and Tauri desktop builds |
| BIR | Product | 13th month / 1601-C / VAT export deferred | Practical slice: 13th-month estimate + 1601-C style WHT CSV + VAT summary CSV; labeled not eFiling (no TRAIN annualization) |

## Fixed in v3.63.35

| # | Severity | Issue | Fix |
| --- | --- | --- | --- |
| B1 | Med | Journal line `colgroup` Debit/Credit still 5.75rem vs CSS 7.5–8.5rem floor | Sync narrow col widths to width 8rem / min 7.5rem / max 8.5rem |

## Fixed in v3.63.34

| # | Severity | Issue | Fix |
| --- | --- | --- | --- |
| O1 | Low | Party txn / Aging DocCards rebuilt row objects every render | `useMemo` on Grid row arrays |

## Fixed in v3.63.33

| # | Severity | Issue | Fix |
| --- | --- | --- | --- |
| R5 | Low | Journal Debit/Credit defaulted center | Default align right; storage key `…-col-aligns-v2` |

## Fixed in v3.63.32

| # | Severity | Issue | Fix |
| --- | --- | --- | --- |
| R3 | Low | Close Grid looked like stacked table rows | `item-cards` / `item-card` chrome (title + meta) |

## Fixed in v3.63.31

| # | Severity | Issue | Fix |
| --- | --- | --- | --- |
| R2 | Low | Party txn Grid amount lacked List credit tone | `amountClassName: text-credit` for receipt/check |

## Fixed in v3.63.30

| # | Severity | Issue | Fix |
| --- | --- | --- | --- |
| P4 | Low | Employees Grid virt estimate (140) short for cards with Pay/Edit/Delete | Bump `estimateSize` to 176 |

## Fixed in v3.63.29

| # | Severity | Issue | Fix |
| --- | --- | --- | --- |
| B2 | Docs | Still-open §R said party-combo was `absolute z-50` | Marked Fixed — list is already portaled `fixed` via `placeFixedPopover` |

## Fixed in v3.63.28

| # | Severity | Issue | Fix |
| --- | --- | --- | --- |
| P3 | Med | Close Grid only linked the detail text | Whole card (label included) opens when `href` is set |
| R4 | Med (UX) | Close List had no dblclick/tap open | Row title + dblclick / tap-to-open (hover:none) / Enter like other lists |

## Fixed in v3.63.27

| # | Severity | Issue | Fix |
| --- | --- | --- | --- |
| R1 | Med (UX) | Party txn Grid showed Amount only | DocCards Open (+ Balance in a wrapping meta row when there is room) |

## Fixed in v3.63.26

| # | Severity | Issue | Fix |
| --- | --- | --- | --- |
| P2 | Med | Employees + Reports showed column chips / hiddenCount / onFitAll on Grid | Gate those View extras on `layout === "list"` (party txn already correct) |

## Fixed in v3.63.25

| # | Severity | Issue | Fix |
| --- | --- | --- | --- |
| B1 | High | Journal phone Debit/Credit ~5.75rem clipped ₱1,000,000.00 onto Account | Widen floor to min 7.5rem / width 8rem / max 8.5rem |

## Fixed in v3.63.24

| # | Severity | Issue | Fix |
| --- | --- | --- | --- |
| P1 | Med | Global `.dialog-sheet` hug (`height: fit-content`) could break tall Post/Receive/Employee sheets | Scope hug to `.dialog-sheet:has(.journal-line-grid)` only |

## Fixed in v3.63.23

| # | Severity | Issue | Fix |
| --- | --- | --- | --- |
| 1 | Med (UX) | Close phone only showed stacked cards; no List|Grid | `useListView` + View menu; Grid = stack cards, List = checklist table |
| 2 | Med (UX) | Customers/Vendors txn history View had columns but no Grid | `DocCards` Grid + keep List; `ListViewMenu` `layout`/`onLayout` |
| 3 | High | Journal detail Account/Debit/Credit clipped mid-amount on phone | Narrow journal table fits sheet (`table-layout: fixed`, Debit/Credit nowrap floor); sheet `align-content: start` / hug height |

## Fixed in v3.63.22

| # | Severity | Issue | Fix |
| --- | --- | --- | --- |
| 1 | Med (UX) | P&L Grid cards were buttons with noop `onOpen` | `CardGrid` non-button tiles (same pattern as TB) |
| 2 | Med (UX) | Employees Grid was open-only | Pay / Edit / Delete via `RowActions` on cards |
| 3 | Low | Employees Pay (rate) defaulted center | Default align right; storage key `…-col-aligns-v3` (keeps prior prefs off the old key) |
| 4 | Low | Aging Grid hid the Total | Total card under Grid (List already had a footer total) |
| 5 | Med (UX) | TB Grid showed one amount (`debit \|\| credit`) | Debit and Credit both labeled on the card |
| 6 | Low | TB / P&L Grid keyboard focus/open | Deferred — accounts are not openable; List keeps focus chrome |

## Fixed in v3.63.21

| # | Severity | Issue | Fix |
| --- | --- | --- | --- |
| R1 | Med (UX) | Reports Aging / TB / P&L had column chips but no List\|Grid | `useListView` + View layout on those tabs; Grid via `DocCards` / `CardGrid` (Aging: party, No., due, age, amount; TB/P&L: account + amounts). VAT / Payroll stay compact tables |
| R2 | Low | Reports View had no Auto-fit | `onFitAll` when layout is List (fits AR+AP on Aging) |
| E1 | Med | Employees Pay / Edit / Delete opened the edit sheet | Actions `td` `stopOpen` like Banks / Checks |
| E2 | Low | Employees Grid hid the pay bank | Bank nickname on card meta |
| E3 | Low | Employees summary forced `grid-cols-3` on phone | `grid-cols-2 sm:grid-cols-3` (2+1 on narrow) |
| E4 | Low | Employees Name defaulted center | Name default align left (Status stays center) |
| E5 | Low | Employees rows had no open hint | Row `title` like `openProps` |
| D1 | Docs | Still open / Areas lagged statutory PH + VAT | Marked done below |
| K1 | Low | ConfirmDelete vs Post stacking | Already unlayered overlay 70 / sheet 80 above `.dialog-sheet` 60 (v3.63.2); note O closed |

## Fixed in v3.63.20

| # | Severity | Issue | Fix |
| --- | --- | --- | --- |
| 1 | Med | Checks / Invoices Status badges hugged the left of the column | Status cells flex-center; check status wrapper `justify-center` |
| 2 | Med | Invoices ⋯ hid Print / Void / Delete while Actions had room | Phone RowActions shows extras when the cell is ≥ 84px; wrap instead of a 2-item cap |
| 3 | Med | Employees filters: Hourly / View slid off; blurb cut to two lines | Toolbar + pills wrap; page hint no longer `-webkit-line-clamp: 2`. Active badge on Grid cards |

## Fixed in v3.63.19

| # | Severity | Issue | Fix |
| --- | --- | --- | --- |
| 1 | High | Receive payment combo (Operating) overflowed the sheet / screen with keyboard open | `placeFixedPopover` maps layout rect → visualViewport; clamp width/maxHeight. Same for DateInput. Autofill attrs off. |
| 2 | High | Cash/Check/Card clipped; keyboard covered the centered sheet | Phone `.dialog-sheet` top-aligns + `minmax(0,1fr)`; method row 3-col then 2 |
| 3 | Med | Register Pending chip shorter than Operating bank select | Both `.phone-card-chip` forced to 2rem (`h-8`) |
| 4 | Low | Radix Select / menu / popover could paint past the viewport | `collisionPadding={8}` + `max-w-[calc(100vw-16px)]` |

## Fixed in v3.63.18

| # | Severity | Issue | Fix |
| --- | --- | --- | --- |
| 1 | High | Customers/Vendors phone Grid: huge empty paper, first names missing | CardGrid walks to the capped pane (or uncaps Grid so the page scrolls). Same empty-pad class as Reconcile. |
| 2 | High | Close phone table showed only Detail; Check/Status clipped | Phone stacks each check. Split list-card/list-grid overflow uncap. Tiny Close lists paint all rows (no virt pad). |
| 3 | Med | Invoice/journal sheet overflowed the phone (title + Debit clipped) | Title wraps; inner table `min-w-0` + side-scroll; sheet no longer grows with max-content tables |
| 4 | Med | Register phone card Out/In/Balance 3-col clipped Pending/bank | Out/In 2-col; Balance full width below |

## Fixed in v3.63.17

| # | Severity | Issue | Fix |
| --- | --- | --- | --- |
| 1 | Med | Grid cards painted every invoice / customer / bank | `CardGrid` windows with lanes (phone 1-col, desk 2 then 3). Register/Reconcile virt unchanged |
| 2 | Med | Close / Forecast / Recurring painted every row | Pad-row `useListVirtualizer`; Close splits `list-card` / `list-grid` |
| 3 | Med | Pay all active posted the full monthly salary on weekly / semimonthly | `periodPayAmount` (12/52, 12/26, half) |
| 4 | Low | Payroll was extra-withholding only | 2026 SSS / PhilHealth / Pag-IBIG / TRAIN; employer 5310; payables 2211–2214; Reports → Payroll |
| 5 | Low | `actions.ts` sat under `@ts-nocheck`; dead `p2p.ts` | Typed; create bags stay `AnyIn`. P2P deleted. Route code-splitting on |

## Fixed in v3.63.16

| # | Severity | Issue | Fix |
| --- | --- | --- | --- |
| 1 | Med | Customers/Vendors phone Grid was 2-col (`@container workspace (min-width: 20rem)`) while Invoices/Register were 1-col | Phone Grid is 1-col on every tab. Desk idle directory matches Invoices (3-col at 56rem); split pane stays 1-col |
| 2 | Med | Register/Reconcile card money was 0.92em (11px) vs DocCards amount 1.05em; leftover rem locks on desk Grid | Title/amount/money 1.05em, date/meta 0.85em, label 0.72em. Same 0.75rem pad, 1rem radius, 0.65rem gap, table-divider hairline |

## Fixed in v3.63.15

| # | Severity | Issue | Fix |
| --- | --- | --- | --- |
| 1 | Med | Grid cards on Invoices/Bills/Receipts/Checks/Banks/Employees/Ledger (and party dir) were larger than Register — `text-xl` amounts, `min-height: 8.5rem`, 14px `text-sm` tables | Cards inherit `--list-type` with em titles/amounts; padding 0.75rem like Register; tables `font-size` + `line-height` follow View type size (beats `text-sm` and phone `0.72rem`) |
| 2 | Low | Desk Register Grid rem-locked party/date/money (`0.95rem`) so desk Grid looked bigger than phone | em of `--list-type` |

## Fixed in v3.63.14

| # | Severity | Issue | Fix |
| --- | --- | --- | --- |
| 1 | High | Register phone List ticks sat on DATE / TYPE; first row ghosted under the header | Tick `z-index: 0`; sticky thead z-index 8 + opaque header; `.col-check` clips overflow. Same bug class as Reconcile ticks. |
| 2 | Med | Phone still showed column resize / tap auto-fit (22px handles) | Handles `display: none` under 768px. Desktop List keeps drag + double-click. No row-resize. |
| 3 | Low | Register phone List used `list-card list-grid` on one node (nested Y scroller) | Split nodes like Reconcile. Virt internals unchanged. |

## Fixed in v3.63.13

| # | Severity | Issue | Fix |
| --- | --- | --- | --- |
| 1 | High | Reconcile phone List: huge empty pad, two rows at the bottom (353 uncleared) | Register-style virt: `cardMode = layout==="grid"`, estimate 52 on List, workspace + `scrollMargin` so the proof board is not pad. Desk table in-flow. |
| 2 | Low | Print/CSV ignored View chips | `ListPrint visible` + `visibleCsv` on page CSV; Register CSV uses `registerColumns` |
| 3 | Low | Payroll was one-person only; checks had no `employeeId` | Pay period on employee; Pay all active (salary); `employeeId` on paycheck |
| 4 | Low | Company file Open overwrites; passbook order dropped | `registerOrder` in the file; Bring in from another device merges by id |

## Fixed in v3.63.12

| # | Severity | Issue | Fix |
| --- | --- | --- | --- |
| 1 | Med | Phone hid resize handles under 768px so auto-fit never fired (iOS often skips dblclick) | 22px tappable handle; tap-to-fit on touch/pen; Auto-fit in the column menu and View |
| 2 | Med | Only Register View could hide columns | `useColVisible` + chips on invoices, bills, receipts, checks, banks, employees, ledger, party dir/history, reconcile, reports aging/TB/P&L. Actions/check stay. Last remaining chip cannot hide. |
| 3 | Low | `useListVirtualizer` `getItemKey` identity followed the parent closure | Key (and size) read from a ref so range keys stay stable |

## Fixed in v3.63.11

| # | Severity | Issue | Fix |
| --- | --- | --- | --- |
| 1 | Med | Reconcile lagged on scroll: phoneVirt + deskVirt both subscribed; page re-rendered on every tick | One virt in a list child; desk binds live ListCard (workspace fallback); phone/grid uses workspace |
| 2 | Med | `daysOutstanding` twice per desk row; `bills.find` inside the row map | Days once; bill-payment id map |
| 3 | Low | `useListVirtualizer` measure effect depended on `virt` identity (can loop) | Measure on count / size / scroller only; overscan 12; disable while Grid is showing |
| 4 | Low | Banks, party dir/history, chart of accounts, Reports aging/TB/P&L painted every row | Same `useListVirtualizer` pad-row window as invoices |

## Fixed in v3.63.10

| # | Severity | Issue | Fix |
| --- | --- | --- | --- |
| 1 | Med | Start blank / Reload sample had no confirm | One Settings confirm: blank, reload, restore, remove |
| 2 | Med | Confirm dimmer-click dismissed even with DELETE phrase | Overlay / Escape do not dismiss when a phrase is required |
| 3 | Med | Tailwind `z-[200]` menus lost to unlayered `.dialog-sheet` | Unlayered `[data-radix-popper-content-wrapper] { z-index: 120 }` |
| 4 | Low | Tax % / printed tax hid when Settings tax was off | Show when `taxEnabled` or the document already has a rate |
| 5 | Low | Settings mounted two ConfirmDeletes (Remove + Restore) | One `booksConfirm` state |
| 6 | Low | Hybrid coarse laptops took the phone Register/Reconcile branch | Desk table from 768px (`isNarrowUi`); `isPhoneUi` stays for ⋯ |
| 7 | Low | Bulk delete could include a closed-period line | `assertOpenPeriod` on `removeCashLine`; toast is unique deletes |
| 9 | Low | Grid cards were raised tiles vs List paper | `.item-card` uses `--color-table` hairline |

## Fixed in v3.63.9

| # | Severity | Issue | Fix |
| --- | --- | --- | --- |
| 1 | Med | Register desk opened in Grid because `readPhoneLayout(..., "grid")` ignored desk | Shared `defaultListLayout()` — Grid on phone, List on desk. Saved View still wins |
| 2 | Low | Banks Actions reused sort-header cluster (looked like a sort/filter control) | `ActionsHeader` is a label + resize only; first col (Nickname) stays sortable |
| 3 | Low | `useListView` painted the device default then swapped after reading localStorage | Sync read on first paint (same pattern as column widths) |

## Fixed in v3.63.8

| # | Severity | Issue | Fix |
| --- | --- | --- | --- |
| 1 | High | Customers/Vendors Name header was `position: static`, so the absolute resize handle sat at the page edge — could not drag or auto-fit Name | Name `th` is freeze-top `sticky` with `left: auto`; handle stays on Name\|Contact |
| 2 | Med | `(pointer: coarse)` hid resize handles on hybrid laptops | Handles show from 768px up; drag is mouse/pen, touch double-taps to fit |
| 3 | Low | Party directory titles had vertical inset borders; Banks titles are a bottom rule only | Thead matches Banks |
| 4 | Med | Reconcile List virtualizer used `gridRef.current` while Grid was showing (null scroller), so rows were missing until a later re-render | Live scroll node + workspace fallback; desk default is List |

## Fixed in v3.63.7

| # | Severity | Issue | Fix |
| --- | --- | --- | --- |
| 1 | Med | List auto-fit dumped leftover window into a flex col (Name/Customer/Payee) so widths jumped on refresh | Content-only auto-fit; table width is the sum of columns |
| 2 | Med | `col-flex { width:100% }` and `th.col-flex { width:auto }` made drag/auto-fit a no-op and stole width from neighbors | Every list col is `col-fit` with stored px; no leftover absorber |
| 3 | Low | Last column hid its resize handle and stretched (`col-fill`) | Handle stays; last col is a normal px column |
| 4 | Med | Opening a List re-measured every column (clipped cell width as a floor) so auto-fit grew and refresh jumped | Saved px on first paint; double-click measures text/widgets only |

## Fixed in v3.63.6

| # | Severity | Issue | Fix |
| --- | --- | --- | --- |
| 1 | Med | Name/Contact resize handle and auto-fit did nothing (sticky Name, `width: auto`, `min-width: 7em/8em !important`, table `max-width: 100%`) | Fit cols honor stored px; table grows and scrolls; auto-fit measures text, not the ellipsis box |
| 2 | Low | Party directory (and leftover list chrome) was not the same plain `--color-table` paper | One paper token; no sticky Name, no muted header, no edge fade |
| 3 | Med | Desk row Actions folded Collect/Pay/Delete into ⋯ even with side-scroll | Desk always shows labels; ⋯ is phone-only |

## Fixed in v3.63.5

| # | Severity | Issue | Fix |
| --- | --- | --- | --- |
| 1 | Med | Customers/Vendors hid Contact/Email/Phone and crushed Name into one strip; width drag did nothing | Keep every directory column; Name/Contact are fit + resize; pane scrolls |
| 2 | Med | Status badges (`0.7rem`) and Actions buttons (`h-9`) ignored View type size | em sizing on badges and row action buttons; Status/Actions min-width in em |

## Fixed in v3.63.4

| # | Severity | Issue | Fix |
| --- | --- | --- | --- |
| 1 | Med | Posting banks/accounts were closed Selects — could not Quick Add a new bank like QuickBooks | `BankCombo` / `AccountCombo` (type-ahead + Quick Add) on Register Post, Receipts, Checks, Bills, Employees, Banks Record/Transfer, record sheet, party sheets |
| 2 | Med | Cash sale disabled when the company had no banks | Button enabled; type the bank name and Quick Add |
| 4 | Med | Quick Add list sat under the Post footer (Tailwind z-[200] lost to unlayered `.dialog-sheet`) | Unlayered `[data-party-list] { z-index: 90 }` |

## Fixed in v3.63.3

| # | Severity | Issue | Fix |
| --- | --- | --- | --- |
| 1 | High | Root `deploy.bat` was LF-only; GitHub zip double-click on Windows failed | `.gitattributes` `*.bat eol=crlf`; bats rewritten ASCII CRLF |
| 2 | High | `cd /d "%~dp0"` + unzip folder `finance-manager-main (1)` / trailing `\` quote trap | `cd /d "%~dp0."` and two-step cd; no `%CD%` inside `( )` blocks |
| 3 | Med | Android pack on a clean unzip missed npm deps, cargo on PATH, and `aarch64-linux-android` | packer `npm install`, prepend `~/.cargo/bin`, `rustup target add` |
| 4 | Low | `apk.bat` required Microsoft JDK 17 only and hardcoded `C:\Users\Eric\finance-manager-v362` | Bat only cds + runs packer; packer already finds Temurin/Microsoft 17 |
| 5 | Low | README was a 3.62.x changelog dump; `desk.png` was a phone shot | Slim README + recaptured gallery |

## Fixed in v3.63.2

| # | Severity | Issue | Fix |
| --- | --- | --- | --- |
| 1 | High | ConfirmDelete overlay was z-80 (Tailwind) while `.dialog-sheet` stayed unlayered z-60, so Remove/Purge/Close could not be clicked | Unlayered overlay 70 / sheet 80 |

## Fixed in v3.63.1

- Android one-click pack works after clean sync.

## Fixed in v3.63.0

| # | Severity | Issue | Fix |
| --- | --- | --- | --- |
| 1 | Low | Reports / Forecast / Recurring cream ring around white cells | One `--color-table` paper |
| 2 | Low | Date header leftover 7% navy wash still in stylesheet | Removed; headers use `--color-table-header` |
| 3 | Low | Post Delete confirm same z as Post | Confirm `z-[80]` |
| 4 | Low | Field labels almost never wired | Auto `htmlFor` + first-control id / click-to-focus |
| 5 | Low | Only Register/Reconcile virtualized | Receipts/Invoices/Bills/Checks/Ledger/Employees use same virtualizer (Register internals untouched) |
| 6 | Low | Taxed cash-sale Register edit left `receipt.lines` stale | Proportional rescale to new net |
| 7 | Low | README said All dates “through today” | Copy matches `to: ""` (open end) |
| 8 | Low | 280ms persist could drop last keystroke on hard close | `beforeunload` flush |
| 9 | Low | Dual IDB copies wrote every persist | Skip identical backup JSON; Restore last local copy stays |
| 10 | Low | `npm test` ran leftover auth-gate, not finance tests | Finance tests included; unused sign-in-gate files dropped |
| 11 | Low | Forecast / Recurring Actions had sort chrome | `ActionsHeader` with resize |
| 12 | Low | PartyCombo clipped in overflow sheets | Portaled list |
| 13 | Low | Print paper cream | White print paper |
| 14 | Product | Bills had no input VAT | Taxed bills: expense net + Input VAT + AP gross; Reports → VAT |
| 15 | Product | Hourly pay ignored hours; no withholding | Hours × rate; optional withholding to 2210 |

# Finance Manager — bugs & improvements (v3.62)

Re-verified in code 2026-09-05 (Asia/Manila). Updated for v3.62.47. UI direction: gestalt / professional ledger — cream paper, navy ink, real chrome — not an overly-minimal white sheet.

## Fixed in v3.62.47

| # | Severity | Issue | Fix |
| --- | --- | --- | --- |
| 1 | Med (UX) | Register showed Void badge only for receipts; void lived on the record sheet | Shared Pending/Cleared/Void menu (recon + void) on Register, Receipts, payment record |
| 2 | Med | `voidReceipt` left recon cleared and allowed void on reconciled lines | Block reconciled / finished-statement; force recon pending; normalize heals void+cleared |
| 3 | Med | Reconcile select-all replaced the whole tick set (filter wiped other ticks) | Merge add/remove against filtered keys; select-all toast |
| 4 | Low | Desk reconcile tick cell lacked pointer stop; locked ShopTick still fired | `onPointerDown` stop; locked early-return |

## Fixed in v3.62.46

| # | Severity | Issue | Fix |
| --- | --- | --- | --- |
| 1 | Med | Checks → Clear set `status` without `recon` — Register still showed Pending | `setCheckStatus` syncs recon; normalize heals legacy rows |
| 2 | Med (UX) | Bounce/Void only when pending; cleared checks had no Pending/Void/Bounce | Shared menu on Register, Checks ⋯, and check record |
| 3 | Low (UX) | Phone Register List status was display-only | Tappable status chip (same as Grid/desk) |

## Fixed in v3.62.45

| # | Severity | Issue | Fix |
| --- | --- | --- | --- |
| 1 | Med (UX) | Phone Move could not reach far dates without scroll-then-re-drag | Edge auto-scroll on `[data-workspace-scroll]` while dragging |
| 2 | Low | Reconcile uncleared ignored same-day `registerOrder` | `unclearedLines` uses `compareCashLines` (passbook order) |
| 3 | Low | Deleted lines left orphan `registerOrder` keys | `pruneRegisterOrder` on delete; arrange renumber drops orphans |
| 4 | Med (UX) | Arranging one transfer leg split the pair in All-banks | Transfer legs move as a block (preserve relative out/in order) |
| 5 | Low | Desk Move drop highlight flickered across child nodes | `onDragLeave` ignores leave-to-descendant (`relatedTarget`) |
| 6 | Low | Register had no Balance column sort / passbook restore | SortHeader + filters: **Balance** asc/desc and **Passbook** (default) |
| 7 | Low | Virtualizer scroll parent lookup fragile | Shared `getWorkspaceScrollElement()` helper |

## Fixed in v3.62

| # | Severity | Issue | Fix |
| --- | --- | --- | --- |
| 1 | Med (UX) | Register delete was behind View → **Allow delete**, and ticks were behind a **Move** arming button | Tick column always on. Bulk **Delete** when a selection is live. No Allow-delete switch. No Move mode button. Bank reassign still on the selection bar. Drag dates remain View → Drag rows |
| 2 | Med (UX) | Post/Edit had Save/Close only — deleting the open line meant leaving the dialog, arming Move, unlocking delete | **Delete** in Post/Edit for the current line. Blocked when reconciled (opening is never opened here) |
| 3 | Med | Close **Open AR / AP / Trial balance** painted over the Close-through calendar | Calendar already portaled; it used invalid `hsl(var(--popover))` (transparent) and lost the stacking fight. Opaque `var(--color-popover)` fill, `z-index: 5000`. Close summary is sticky at **z-4** (below header z-20 and the picker) |
| 4 | Low | Voided (unreconciled) lines showed a lock in the tick cell because ticks required `reassignable` | Ticks lock only for **Reconciled**. Voided lines can be selected for delete |
| 5 | Low | DateInput calendar day/header colors used the same invalid `hsl(var(--*))` tokens | Switched to `var(--color-*)` so selected/today/hover match the theme |

## Fixed in v3.61

| # | Severity | Issue | Fix |
| --- | --- | --- | --- |
| 1 | Low | Register recon badges were single-letter C / R | Full words: Cleared, Reconciled, Pending (print too) |
| 2 | Low | Amounts without thousand separators; blank currency looked raw | Default separators; Options → Display / Formatting |
| 3 | Low | Check # missing on register Post/Edit | Create/edit loads and saves `checkNumber`; cash-sale No. read-only |
| 4 | Med | DateInput calendar buried under dialogs | Portal + placement above/below |

## Fixed in v3.60

| # | Severity | Issue | Fix |
| --- | --- | --- | --- |
| 1 | Med | DateInput chevron orphaned below bottom-left of every date field | Wrapper `relative w-full`; calendar button `absolute inset-y-0 right-0`; `.date-cal-pop` styles |

## Fixed in v3.59

| # | Severity | Issue | Fix |
| --- | --- | --- | --- |
| 1 | Low | Undo/redo toasts were generic | Labels on history entries; toast and menu peek show the action |
| 2 | Low–med | Tax setup was currency-only | Country tax packs + optional “Also update home currency”; **No currency** (`__none__` → `""`) |
| 3 | Med (env) | Android solo APK path fragile (JDK/NDK) | `pack-android.mjs` / `apk.bat`: JDK 17 preference, NDK resolve, symlink fallback, auto-sign |
| 4 | Med | Android status bar overlapped header | `viewport-fit=cover` + `env(safe-area-inset-top)` on `.app-header-bar` (coarse-pointer fallback) |
| 5 | Low | “Double-click” copy ignored touch | Treasury desk / lists: “Double-tap or double-click” |
| 6 | Med | APK launcher showed wrong blue/yellow circles | Brand navy icons from `src-tauri/icons/android` synced into `gen/.../res` on each APK pack |

## Fixed in v3.58 (code review)

| # | Severity | Issue | Fix |
| --- | --- | --- | --- |
| 1 | High | Editing a **taxed cash sale** via Register/`updateReceipt` used `patchJournalAmount`, which set every journal line to the full amount | Rebuild bank / Sales / Output VAT lines |
| 2 | Medium | `removeEmployee` ignored paycheck history and left orphan `Employee payee (<id>)` vendors | Block delete when linked vendor has live checks; remove unused linked payee vendor when safe |
| 3 | Low | Invoices list had no empty-state row | Empty / no-match message |
| 4 | Low | `DropdownMenuContent` stayed at `z-50` while Select/Popover use `z-[200]` | Raised Export (and other) menus to `z-[200]` |

## Suggested next modular regions (for Eric / Baymax — not implemented)

1. US W-2 / FIT+FICA stub + year-end CSV
2. Singapore CPF employee/employer splits
3. Generic VAT/GST workbook (de-PH labels)
4. Australia PAYG / BAS-oriented summary
5. UK PAYE + NI period estimate
6. Multi-currency FX gains/losses (pairs with any tax module)

## Still open (known) — re-verified in code 2026-09-08

| # | Severity | Area | Notes | Status |
| --- | --- | --- | --- | --- |
| A | Low–med | Register “All dates” | `datePresetRange("all")` sets `from` = prior Jan 1 and **`to` = ""** (open-ended). README now matches. | Copy fixed (v3.63.0) |
| B | Low | Register column sort vs running balance | Running Bal stays passbook values mapped onto rows. **Passbook** sort restores arrangement; **Balance** / other columns reorder display only. | Improved (v3.62.45) |
| C | Low–med | VAT model | Input VAT on taxed bills + Reports → VAT. | Fixed (v3.63.0) |
| D | Low | `ensureOutputVat` | Now `ensureSystemAccounts` (2200 / 1300 / 2210). Lookups still use `code`. | Improved (v3.63.0) |
| E | Low | Debounced persist (~280ms) | `beforeunload` + `pagehide` / `visibilitychange` flush. Crash can still drop a beat. | Improved (v3.63.0) |
| F | Low | `patchJournalAmount` | Still used for check / payment receipt / untaxed bill / deposit / expense / transfer (2-line). **Do not** use for multi-line VAT. | Still open (safe for 2-line) |
| G | Med (product) | Thin payroll | Statutory PH + Reports payroll (v3.63.17). 13th-month estimate + 1601-C style / VAT CSV (v3.63.37). Still not full BIR annualization / eBIRForms. | Improved (books helpers; eFiling still out of scope) |
| H | — | Android APK | Solo path improved in v3.59 (JDK 17, NDK resolve, symlink fallback, auto-sign). Still needs SDK+NDK on the machine. | Improved (env) |

## New findings (confirmed) — not yet fixed or deferred

| # | Severity | Area | Notes |
| --- | --- | --- | --- |
| I | Low | Cash-sale line drift | Register amount edit on a taxed cash sale rebuilds the journal and rescales `receipt.lines`. | Fixed (v3.63.0) |
| J | Low | a11y labels | Field auto-wires `htmlFor` and first-control id; Select still uses click-to-focus. | Improved (v3.63.0) |
| K | Low | Tax % visibility | Edit/print show Tax % when the document has a rate even if Settings tax is off. New docs still seed 0. | Fixed (v3.63.10) |
| L | Info | Dead / unused | `src/lib/multiplayer/p2p.ts` deleted in v3.63.17. Multi-device is company-file merge by id (Settings → Bring in from another device). | Fixed (v3.63.17) |
| M | Low | `removeCashLines` | All-or-nothing; `assertOpenPeriod` on each line; toast is unique deletes. | Fixed (v3.63.10) |
| N | Low | Register virtualizer | Uses `getWorkspaceScrollElement()` (`main[data-workspace-scroll]`). Full AppShell ref still optional. |
| O | Low | Nested dialogs | ConfirmDelete overlay 70 / sheet 80 above Post `.dialog-sheet` 60. | Fixed (v3.63.2 / confirmed v3.63.21) |
| P | Info | `actions.ts` | `@ts-nocheck` removed in v3.63.17. Create bags stay `AnyIn` so Quick Add extra keys type-check. | Fixed (v3.63.17) |
| Q | Low | List virtualization | Banks, party dir/history, Reports aging/TB/P&L, chart of accounts, invoices/bills/receipts/checks/ledger/employees, Close/Forecast/Recurring, plus Grid cards (`CardGrid`). Register/Reconcile virt unchanged. | Improved (v3.63.17) |
| R | Low | Party combo stacking | Portaled `fixed` list via `placeFixedPopover` / `data-party-list` (same as DateInput). | Fixed (portaled; confirmed v3.63.29) |

## Areas of improvement

1. **IndexedDB / size** — Audit cap + skip-identical backup/persist shipped (v3.63.37). Still open: chunked multi-company blobs.
2. **List virtualization** — Register pattern is on the large lists, Close/Forecast/Recurring, and Grid cards. VAT panel and record-sheet lines stay unwindowed (tiny).
3. **Code-split** — Route auto-split (v3.63.17) + `manualChunks` finance/vendor (v3.63.37).
4. **Tauri / Android** — Validate WebView IDB persistence; share/save company JSON; cold-start via splits. Solo APK path improved in v3.59; still needs SDK+NDK installed.
5. **Payroll depth** — Statutory PH engine (v3.63.17) + 13th-month / 1601-C CSV (v3.63.37) + regional module toggles (v3.63.38). US/SG/AU/UK/VAT/FX stubs shipped (v3.63.40). Still open: full BIR annualization / TRAIN year-end / eBIRForms XML; IRS Pub 15-T / W-2 e-file; CPF Board; ATO BAS/STP; HMRC RTI; per-invoice FX + realized gain/loss journals.
6. **Multi-device** — Company-file merge by id (local wins, incoming-only rows added). Open still replaces. P2P stub deleted.
7. **Purchase VAT** — Done (v3.63.0): Input VAT on bills + Reports → VAT. VAT summary CSV (v3.63.37). Still open: official BIR return / eFiling package.
8. **Invoice edit UX** — Surface tax as document field clearly so Settings toggle never feels like it rewrites history (partially: Tax % on create/edit when tax enabled).
9. **“All dates” copy** — Align README (“through today”) with code (`to: ""`) or cap `dateTo` at `todayIso()`.
10. **Field `htmlFor` / input ids** — Wire labels for keyboard and screen-reader focus.
11. **Gestalt chrome** — Keep sticky summaries, elevation, and navy/cream ledger language. Avoid flattening Close/Register into a single un-grouped sheet. Close sticky + register selection bar are the right density.
12. **Bulk delete honesty** — Surface how many lines `removeCashLines` actually removed; don’t toast the requested count when some were blocked.
13. **Date picker in every sticky header** — Pattern is now: portal to `document.body`, opaque popover, z ≥ 5000, page chrome ≤ 20.

## Review notes (UI / quality snapshot)

- **Options vs Settings**: Nav + page title say **Options**; route remains `/settings`. Consistent and intentional.
- **Employees**: Search, status/pay-type filters, sort options, and empty states are in good shape.
- **Register**: Virtualized; In/Out filter does not recompute running balance incorrectly (balance from full window, rows filtered). Thin scrollbars on `.list-card.list-grid` present. Tick column is a first-class select, not a hidden mode.
- **Select stacking**: Select/Popover at `z-[200]`; Dialog/Sheet at `z-50` — selects inside dialogs work. Date calendar at **5000** so Close sticky and dialogs cannot cover it.
- **Local dates**: `todayIso()` uses local `getFullYear/Month/Date` (not UTC `toISOString` slice) — correct for PH/local books.
- **Backup version**: `COMPANY_FILE_VERSION = 14` and store persist `version: 14`; `employees` in export tables — prior high bug remains fixed.
- **actions.ts** is typed (v3.63.17); create bags stay `AnyIn` so Quick Add extra keys type-check.
- **Close sticky**: professional summary strip (date + AR + AP + TB) with page-background so the checklist can scroll underneath. Calendar is a floating control, not a child of that strip’s stacking context.
