import { createFileRoute, useRouterState } from "@tanstack/react-router";
import { DateInput } from "@/components/date-input";
import { ListToolbar } from "@/components/filter-pills";
import { ListFilters, applySortValue } from "@/components/list-filters";
import { ListViewMenu } from "@/components/list-view-menu";
import { useColVisible, visibleTableWidth, viewColumnExtra } from "@/components/column-chips";
import { useListView } from "@/components/view-toggle";
import { CardGrid } from "@/components/doc-cards";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  Building2,
  Calculator,
  Copy,
  HardDrive,
  HelpCircle,
  Pencil,
  Play,
  Plus,
  Printer,
  Repeat,
  SlidersHorizontal,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { AppShell } from "@/components/app-shell";
import { CardMoreButton } from "@/components/card-actions";
import { RowActions } from "@/components/row-actions";
import { AccountCombo } from "@/components/account-combo";
import { BankCombo } from "@/components/bank-combo";
import { PartyCombo } from "@/components/party-combo";
import { CsvButton } from "@/components/export-menu";
import { ListPrint } from "@/components/list-print";
import { requestPrint } from "@/components/print-preview";
import { copyMoneyEntries, copyText, useContextMenu } from "@/components/context-menu-provider";
import { ConfirmDelete } from "@/components/confirm-delete";
import { CompanySwitcher, NewCompanyDialog } from "@/components/company-switcher";
import { TaxAutocheckerCard } from "@/components/tax-autochecker-card";
import { CloseBooksCard, OptionsSwitchRow } from "@/components/settings/close-books-card";
import {
  AppLockRow,
  AppUpdateRow,
  BackupFolderPanel,
  StoragePanel,
} from "@/components/settings/storage-security-panels";
import { Field } from "@/components/field";
import { Money } from "@/components/money";
import { ListCard, listColClass, listColWidthStyle, listTableStyle } from "@/components/list-table";
import { ActionsHeader, SortHeader } from "@/components/sort-header";
import { useColWidths } from "@/components/use-col-widths";
import { useColAligns, alignClass } from "@/components/use-col-aligns";
import { useTableKeyboardFocus } from "@/components/use-table-keyboard-focus";
import { useListVirtualizer, VirtPad } from "@/components/use-list-virtualizer";
import { cn } from "@/lib/utils";
import { stopOpen } from "@/lib/finance/open-record";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { OptionsDescMore } from "@/components/options-desc-more";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { backupFreshness } from "@/lib/finance/backup-freshness";
import {
  decryptBackupPayload,
  encryptBackupPayload,
  isEncryptedBackup,
} from "@/lib/finance/crypto-backup";
import { getBackupFolderName, saveCompanyFilePreferFolder } from "@/lib/finance/backup-folder";
import {
  backupPayload,
  consumeLastAndroidSaveLocation,
  isMobileOrAndroid,
  parseBackupFile,
} from "@/lib/finance/export";
import { listLocalBackups, readLocalBackup } from "@/lib/finance/local-backup";
import { isOutdatedPacificHarborSample, SAMPLE_COMPANY_ID } from "@/lib/finance/empty-books";
import { fitColumnWidth } from "@/lib/finance/fit-column";
import { formatDate, formatMoney, parseStrictAmountCents, todayIso } from "@/lib/finance/format";
import { useEntrySort } from "@/lib/finance/sort";
import { useFinanceData, useFinanceStore } from "@/lib/finance/store";
import { newId } from "@/lib/finance/ids";
import {
  COUNTRY_TAX_PACKS,
  CURRENCIES,
  EMPTY_VENDOR,
  countryTaxPackForCurrency,
  settingsPatchForCountryPack,
  withModule,
  type RecurringItem,
} from "@/lib/finance/types";
import { useShallow } from "zustand/react/shallow";
import { AppearancePicker } from "@/components/theme-toggle";
import { FULL_STEP_COUNT, QUICK_STEP_COUNT, openTutorial } from "@/components/app-tutorial";
import {
  DisplayZoomSettings,
  ListTypeSettings,
  DateFormatSettings,
} from "@/components/ui-zoom-controls";
import { useListAlignMode, useStickyHeader } from "@/lib/list-prefs";
import { withBusyStatus } from "@/lib/finance/persist-status";
import { isTauriRuntime, runtimeDevicePhrase } from "@/lib/runtime";
import { usePhoneUi } from "@/lib/phone-layout";
import {
  findShortcutLabel,
  isApplePlatform,
  redoShortcutLabel,
  undoShortcutLabel,
} from "@/lib/hotkey";

export const Route = createFileRoute("/settings")({ component: SettingsPage });

function ListDisplayPrefsRows() {
  const [alignMode, setAlignMode] = useListAlignMode();
  const [stickyHeader, setStickyHeader] = useStickyHeader();
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border/60 p-3">
        <div className="min-w-0">
          <p className="text-sm font-medium">Table alignment default</p>
          <p className="text-xs text-muted-foreground">
            Smart align (left text, right money, center badges/dates) or center all columns.
          </p>
        </div>
        <div
          className="mx-auto inline-flex shrink-0 rounded-full border border-border/70 bg-muted p-0.5 sm:mx-0"
          role="group"
          aria-label="Default table alignment"
        >
          {(["smart", "center"] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              aria-pressed={alignMode === mode}
              onClick={() => setAlignMode(mode)}
              className={cn(
                "inline-flex min-h-11 items-center justify-center rounded-full px-3.5 py-1.5 text-xs font-medium transition-colors sm:min-h-9 sm:px-3",
                alignMode === mode
                  ? "bg-primary text-primary-foreground shadow-xs"
                  : "text-foreground/85 hover:bg-background/80 hover:text-foreground",
              )}
            >
              {mode === "smart" ? "Smart align" : "Center all"}
            </button>
          ))}
        </div>
      </div>
      <div className="flex items-center justify-between gap-3 rounded-xl border border-border/60 p-3">
        <div className="min-w-0">
          <p className="text-sm font-medium">Sticky headers</p>
          <p className="text-xs text-muted-foreground">
            Keep toolbars and table column headers pinned while scrolling lists.
          </p>
        </div>
        <Switch
          checked={stickyHeader}
          onCheckedChange={setStickyHeader}
          aria-label="Sticky headers"
        />
      </div>
    </>
  );
}

type OptionsCategory = "general" | "display" | "tax" | "backup" | "recurring" | "help";

const OPTIONS_CATEGORIES: Array<{
  id: OptionsCategory;
  label: string;
  desc: string;
  icon: typeof Building2;
}> = [
  {
    id: "general",
    label: "Company & sample",
    desc: "Profile, multi-company & 5-year sample",
    icon: Building2,
  },
  {
    id: "display",
    label: "Display & lists",
    desc: "Theme, zoom, date format, tables",
    icon: SlidersHorizontal,
  },
  {
    id: "tax",
    label: "Tax & modules",
    desc: "Currency, packs, FX & payroll stubs",
    icon: Calculator,
  },
  {
    id: "backup",
    label: "Backup, close & DB",
    desc: "JSON, period lock & SQLite WAL",
    icon: HardDrive,
  },
  {
    id: "recurring",
    label: "Recurring",
    desc: "Scheduled bills, checks & due queue",
    icon: Repeat,
  },
  {
    id: "help",
    label: "Tutorial & shortcuts",
    desc: "Floating Coach Dock & chords",
    icon: HelpCircle,
  },
];

function categoryForOptionsHash(hash: string): OptionsCategory | null {
  switch (hash.replace(/^#/, "")) {
    case "opt-profile":
    case "opt-companies":
    case "opt-sample":
      return "general";
    case "opt-display":
    case "opt-lists":
      return "display";
    case "tax":
    case "opt-tax":
    case "opt-modules":
      return "tax";
    case "opt-backup":
    case "opt-close":
    case "opt-storage":
    case "storage":
      return "backup";
    case "opt-recurring":
      return "recurring";
    case "opt-tutorial":
    case "opt-keyboard":
    case "opt-tips":
      return "help";
    default:
      return null;
  }
}

function ShortcutRow({ keys, label }: { keys: string; label: string }) {
  return (
    <div className="options-shortcut-row">
      <kbd className="options-shortcut-keys">{keys}</kbd>
      <span className="min-w-0 text-sm">{label}</span>
    </div>
  );
}

function KeyboardOrTipsCard() {
  const phone = usePhoneUi();
  const [findChord, setFindChord] = useState("Ctrl+K");
  const [undoChord, setUndoChord] = useState("Ctrl+Z");
  const [redoChord, setRedoChord] = useState("Ctrl+Y");
  const [fitChord, setFitChord] = useState("Ctrl+0");
  useEffect(() => {
    setFindChord(findShortcutLabel());
    setUndoChord(undoShortcutLabel());
    setRedoChord(redoShortcutLabel());
    setFitChord(isApplePlatform() ? "⌘0" : "Ctrl+0");
  }, []);

  if (phone) {
    return (
      <Card id="opt-tips" className="scroll-mt-16">
        <CardHeader>
          <CardTitle>Gestures & tips</CardTitle>
          <CardDescription>
            Touch-friendly — keyboard chords live on desktop Options.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ul className="options-tips-list">
            <li>
              Tap a row or card to open and edit — reconciled entries lock financial fields (only
              Memo stays editable until undone in Reconcile).
            </li>
            <li>
              In <strong>Register</strong>, tap <strong>+ Post</strong> for fast 3-tab cash entry (
              <strong>Out</strong>, <strong>In</strong>, <strong>Transfer</strong>), with explicit{" "}
              <strong>Check</strong>, <strong>Expense</strong>, and <strong>Pay Bill</strong> modes.
            </li>
            <li>
              Change the active <strong>Period</strong> anytime from the bar below the header
              (synced across lists and reports).
            </li>
            <li>
              Find, display zoom, export, theme, and tutorial are under <strong>More</strong> in the
              header.
            </li>
            <li>
              Long-press a column header to align left / center / right (Smart align defaults
              apply).
            </li>
            <li>
              Tap <strong>⋯</strong> or long-press a card for actions (Open, Copy, Delete), or
              toggle <strong>Sticky headers</strong> in View or Options → Display.
            </li>
            <li>Pinch to zoom the whole app (or Options → Display zoom).</li>
          </ul>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card id="opt-keyboard" className="scroll-mt-16">
      <CardHeader>
        <CardTitle>Keyboard shortcuts</CardTitle>
        <OptionsDescMore>
          Shortcuts that work in the app today. List focus needs a click on the table first.
          Undo/redo skip when you are typing in a field.
        </OptionsDescMore>
      </CardHeader>
      <CardContent className="grid gap-4">
        <div>
          <h2 className="options-shortcut-heading">General</h2>
          <div className="grid gap-1.5">
            <ShortcutRow
              keys={findChord}
              label="Find transaction (SQLite FTS5 on Desktop & Android)"
            />
            <ShortcutRow keys={undoChord} label="Undo last change" />
            <ShortcutRow keys={redoChord} label="Redo" />
          </div>
        </div>
        <div>
          <h2 className="options-shortcut-heading">Register + Post (No-mouse entry)</h2>
          <div className="grid gap-1.5">
            <ShortcutRow keys="Alt+P" label="Open + Post entry dialog (inside Register)" />
            <ShortcutRow keys="Alt+1 / 2 / 3" label="Switch Post tab (Out / In / Transfer)" />
            <ShortcutRow keys="Tab" label="Auto-pick highlighted Payee, Bank, or Account match" />
            <ShortcutRow keys="Enter" label="Save & New (resets line for next entry)" />
            <ShortcutRow keys="Ctrl+Enter" label="Save & Close" />
            <ShortcutRow keys="Esc" label="Close open dropdown first, then close Post" />
          </div>
        </div>
        <div>
          <h2 className="options-shortcut-heading">Lists & Tables</h2>
          <div className="grid gap-1.5">
            <ShortcutRow keys="Click table" label="Focus the list for keyboard navigation" />
            <ShortcutRow keys="↑ / ↓" label="Move focused row" />
            <ShortcutRow keys="Enter" label="Open / edit focused row" />
            <ShortcutRow keys="Space" label="Tick / untick (Register & Reconcile)" />
            <ShortcutRow
              keys="Right-click / long-press / Shift+F10"
              label="Align column (Smart align defaults; prefs persist)"
            />
          </div>
        </div>
        <div>
          <h2 className="options-shortcut-heading">Date fields</h2>
          <div className="grid gap-1.5">
            <ShortcutRow keys="T" label="Today" />
            <ShortcutRow keys="+ / −" label="Next / previous day" />
            <ShortcutRow keys="W / K" label="Start / end of week" />
            <ShortcutRow keys="M / H" label="Start / end of month" />
            <ShortcutRow keys="Y / R" label="Start / end of year" />
            <ShortcutRow keys="↓" label="Open calendar" />
            <ShortcutRow keys="Esc" label="Close calendar" />
          </div>
        </div>
        <div>
          <h2 className="options-shortcut-heading">Print preview</h2>
          <div className="grid gap-1.5">
            <ShortcutRow keys="Esc" label="Close preview" />
            <ShortcutRow keys="+ / −" label="Zoom in / out" />
            <ShortcutRow keys={fitChord} label="Fit to window" />
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

function DecimalNumberInput({
  value,
  onCommit,
  placeholder,
  min = 0,
}: {
  value: number;
  onCommit: (next: number) => void;
  placeholder?: string;
  min?: number;
}) {
  const [text, setText] = useState(String(value));
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (!focused) setText(String(value));
  }, [value, focused]);

  return (
    <Input
      value={text}
      inputMode="decimal"
      placeholder={placeholder}
      onFocus={() => setFocused(true)}
      onBlur={() => {
        setFocused(false);
        const parsed = Number(text);
        const clamped = text.trim() === "" || !Number.isFinite(parsed) ? 0 : Math.max(min, parsed);
        onCommit(clamped);
        setText(String(clamped));
      }}
      onChange={(e) => {
        const next = e.target.value;
        setText(next);
        if (next === "" || next.endsWith(".") || next === "-") return;
        const parsed = Number(next);
        if (Number.isFinite(parsed) && parsed >= min) onCommit(parsed);
      }}
    />
  );
}

/** Local-buffered text input that syncs on blur so fast typing isn't overwritten or thrashing Zustand on every keystroke. */
function BlurCommitInput({
  value,
  onCommit,
  type,
  placeholder,
}: {
  value: string;
  onCommit: (next: string) => void;
  type?: string;
  placeholder?: string;
}) {
  const [draft, setDraft] = useState(value);
  useEffect(() => {
    setDraft(value);
  }, [value]);
  return (
    <Input
      type={type}
      placeholder={placeholder}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        if (draft !== value) onCommit(draft);
      }}
    />
  );
}

function BlurCommitTextarea({
  value,
  onCommit,
  rows = 2,
  placeholder,
}: {
  value: string;
  onCommit: (next: string) => void;
  rows?: number;
  placeholder?: string;
}) {
  const [draft, setDraft] = useState(value);
  useEffect(() => {
    setDraft(value);
  }, [value]);
  return (
    <Textarea
      rows={rows}
      placeholder={placeholder}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        if (draft !== value) onCommit(draft);
      }}
    />
  );
}

function SettingsPage() {
  const data = useFinanceData();
  const settings = data.settings;
  const updateSettings = useFinanceStore((s) => s.updateSettings);
  const resetDemo = useFinanceStore((s) => s.resetDemo);
  const startFresh = useFinanceStore((s) => s.startFresh);
  const importBackup = useFinanceStore((s) => s.importBackup);
  const openCompanyFileAsNew = useFinanceStore((s) => s.openCompanyFileAsNew);
  const mergeCompanyFile = useFinanceStore((s) => s.mergeCompanyFile);
  const restoreLocalCopy = useFinanceStore((s) => s.restoreLocalCopy);
  const replaceRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const mergeRef = useRef<HTMLInputElement>(null);
  const [syncConfirm, setSyncConfirm] = useState<{
    kind: "replace" | "merge";
    raw: string;
    filename: string;
    incomingName: string;
    incomingCurrency: string;
    incomingJournals: number;
    incomingExportedAt: string;
    isWorkspace: boolean;
    companyCount: number;
  } | null>(null);
  const [encryptDialogOpen, setEncryptDialogOpen] = useState(false);
  const [encryptPass, setEncryptPass] = useState("");
  const [encryptPassConfirm, setEncryptPassConfirm] = useState("");
  const [decryptPrompt, setDecryptPrompt] = useState<{
    mode: "replace" | "open-new" | "merge";
    raw: string;
    filename: string;
    passphrase: string;
    busy: boolean;
  } | null>(null);

  function stageBackupForConfirm(kind: "replace" | "merge", raw: string, filename: string) {
    const parsed = parseBackupFile(raw);
    const sample =
      parsed.type === "company"
        ? parsed.data
        : (parsed.companies[parsed.activeCompanyId] ?? Object.values(parsed.companies)[0]);
    if (!sample) throw new Error("That backup file has no company data.");
    setSyncConfirm({
      kind,
      raw,
      filename,
      incomingName: sample.settings.companyName || "Untitled company",
      incomingCurrency: sample.settings.currency || "PHP",
      incomingJournals: sample.journals.length,
      incomingExportedAt: sample.settings.lastBackupExportedAt || "",
      isWorkspace: parsed.type === "workspace",
      companyCount: parsed.type === "workspace" ? Object.keys(parsed.companies).length : 1,
    });
  }
  const [countryPackId, setCountryPackId] = useState("");
  /** When applying a country tax pack, also set home currency to the pack’s currency. */
  const [updateCurrencyWithPack, setUpdateCurrencyWithPack] = useState(true);
  const [activeCategory, setActiveCategory] = useState<OptionsCategory>(
    () =>
      categoryForOptionsHash(typeof window !== "undefined" ? window.location.hash : "") ??
      "general",
  );
  const { order, companies, activeId, switchCompany, addCompany, removeCompany } = useFinanceStore(
    useShallow((s) => ({
      order: s.companyOrder,
      companies: s.companies,
      activeId: s.activeCompanyId,
      switchCompany: s.switchCompany,
      addCompany: s.addCompany,
      removeCompany: s.removeCompany,
    })),
  );
  const [newOpen, setNewOpen] = useState(false);
  const [booksConfirm, setBooksConfirm] = useState<
    | { kind: "blank" }
    | { kind: "reload" }
    | { kind: "restore" }
    | { kind: "drop"; id: string }
    | null
  >(null);
  const [localStamp, setLocalStamp] = useState<string | null>(null);
  const [backupStampTick, setBackupStampTick] = useState(0);
  const [savingFile, setSavingFile] = useState(false);
  const sampleBooks = companies[SAMPLE_COMPANY_ID];
  const sampleMissing = !sampleBooks;
  const sampleOutdated = !!sampleBooks && isOutdatedPacificHarborSample(sampleBooks);
  const sampleNeedsReload = sampleMissing || sampleOutdated;

  const routerHash = useRouterState({ select: (s) => s.location.hash });

  useEffect(() => {
    function syncFromHash(hashInput?: string) {
      const rawHash = (hashInput ?? window.location.hash).replace(/^#?/, (m) => (m ? "#" : ""));
      const normalized = rawHash && !rawHash.startsWith("#") ? `#${rawHash}` : rawHash;
      const cat = categoryForOptionsHash(normalized);
      if (cat) setActiveCategory(cat);
      const targetId = normalized === "#storage" ? "opt-storage" : normalized.replace(/^#/, "");
      if (!targetId) return;
      requestAnimationFrame(() => {
        document.getElementById(targetId)?.scrollIntoView({ behavior: "smooth", block: "start" });
      });
    }
    syncFromHash(routerHash || window.location.hash);
    const onHash = () => syncFromHash(window.location.hash);
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, [routerHash]);

  useEffect(() => {
    let alive = true;
    (async () => {
      const mine = await readLocalBackup(activeId);
      const stamp =
        mine?.savedAt ??
        (await listLocalBackups()).sort((a, b) => b.savedAt.localeCompare(a.savedAt))[0]?.savedAt ??
        null;
      if (alive) setLocalStamp(stamp);
    })();
    return () => {
      alive = false;
    };
  }, [activeId, backupStampTick]);

  return (
    <AppShell
      title="Options"
      description="Company profile, display, currency and tax, multi-company files, backups, and local storage. Changes apply to the open company unless noted."
    >
      <div className="options-console">
        <nav
          className="options-nav-mobile no-print"
          aria-label="Options categories"
          data-coach="options-nav"
        >
          {OPTIONS_CATEGORIES.map((cat) => {
            const Icon = cat.icon;
            const active = activeCategory === cat.id;
            return (
              <button
                key={cat.id}
                type="button"
                aria-current={active ? "page" : undefined}
                onClick={() => setActiveCategory(cat.id)}
                className="options-jump-chip"
              >
                <Icon className="size-3.5 shrink-0" />
                <span>{cat.label}</span>
              </button>
            );
          })}
        </nav>

        <aside
          className="options-nav-desktop no-print"
          aria-label="Options categories"
          data-coach="options-nav"
        >
          {OPTIONS_CATEGORIES.map((cat) => {
            const Icon = cat.icon;
            const active = activeCategory === cat.id;
            return (
              <button
                key={cat.id}
                type="button"
                aria-current={active ? "page" : undefined}
                onClick={() => setActiveCategory(cat.id)}
                className="options-nav-btn"
              >
                <Icon className="size-4 shrink-0" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate">{cat.label}</span>
                  <span
                    className={cn(
                      "block truncate text-[11px] font-normal",
                      active ? "text-primary-foreground/85" : "text-muted-foreground",
                    )}
                  >
                    {cat.desc}
                  </span>
                </span>
              </button>
            );
          })}
        </aside>

        <div
          className={cn(
            "grid min-w-0 grid-cols-1 items-start gap-4",
            activeCategory !== "tax" && "xl:grid-cols-2",
          )}
        >
          {activeCategory === "general" ? (
            <>
              <Card className="options-desktop-only">
                <CardHeader>
                  <CardTitle>Switch company</CardTitle>
                  <OptionsDescMore>
                    Pick which company&apos;s books you are working in. Same control as the top bar.
                  </OptionsDescMore>
                </CardHeader>
                <CardContent>
                  <CompanySwitcher className="w-full rounded-xl border border-border bg-muted/60 px-2" />
                </CardContent>
              </Card>

              <Card id="opt-companies" className="scroll-mt-16">
                <CardHeader>
                  <CardTitle>Company files</CardTitle>
                  <OptionsDescMore>
                    Each company has its own banks and books. The Pacific Harbor sample can be
                    removed — Reload sample brings it back.
                  </OptionsDescMore>
                </CardHeader>
                <CardContent className="grid gap-2">
                  {order.map((id) => {
                    const label = companies[id]?.settings.companyName ?? "Company";
                    const on = id === activeId;
                    return (
                      <div
                        key={id}
                        className="flex min-h-11 items-center gap-2 rounded-xl bg-muted/70 px-3 py-2"
                      >
                        <button
                          type="button"
                          className="min-w-0 flex-1 text-left text-sm font-medium"
                          onClick={() => switchCompany(id)}
                        >
                          {label}
                          {id === SAMPLE_COMPANY_ID ? (
                            <span className="ml-1 font-normal text-muted-foreground">sample</span>
                          ) : null}
                          {on ? (
                            <span className="ml-1 font-normal text-muted-foreground">· open</span>
                          ) : null}
                        </button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => setBooksConfirm({ kind: "drop", id })}
                        >
                          Remove
                        </Button>
                      </div>
                    );
                  })}
                  <Button variant="outline" className="w-fit" onClick={() => setNewOpen(true)}>
                    New company
                  </Button>
                  {sampleNeedsReload ? (
                    <p className="mt-1 text-xs text-muted-foreground">
                      {sampleMissing
                        ? `Pacific Harbor sample is not in ${runtimeDevicePhrase()}.`
                        : `${runtimeDevicePhrase()} still has the smaller Pacific Harbor sample.`}{" "}
                      <a
                        href="#opt-sample"
                        className="font-medium text-foreground underline-offset-2 hover:underline"
                      >
                        Reload sample
                      </a>{" "}
                      for the 5-year sample (2022–2026: reconciled & closed through Nov 2026 with
                      live Dec 2026 activity, 100 customers, 50 vendors, 30 employees, 5 banks + 5
                      -SK).
                    </p>
                  ) : null}
                </CardContent>
              </Card>

              <Card id="opt-profile" className="scroll-mt-16 xl:col-span-2">
                <CardHeader>
                  <CardTitle>Company profile</CardTitle>
                  <OptionsDescMore>
                    Printed on invoices and the register for the company you are in.
                  </OptionsDescMore>
                </CardHeader>
                <CardContent className="grid gap-4">
                  <Field label="Name">
                    <BlurCommitInput
                      value={settings.companyName}
                      onCommit={(companyName) => updateSettings({ companyName })}
                    />
                  </Field>
                  <Field label="Address">
                    <BlurCommitTextarea
                      rows={2}
                      value={settings.companyAddress}
                      onCommit={(companyAddress) => updateSettings({ companyAddress })}
                    />
                  </Field>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Field label="Phone">
                      <BlurCommitInput
                        value={settings.companyPhone}
                        onCommit={(companyPhone) => updateSettings({ companyPhone })}
                      />
                    </Field>
                    <Field label="Email">
                      <BlurCommitInput
                        type="email"
                        value={settings.companyEmail}
                        onCommit={(companyEmail) => updateSettings({ companyEmail })}
                      />
                    </Field>
                  </div>
                  <Field label="Tax ID / TIN (optional)">
                    <BlurCommitInput
                      value={settings.companyTaxId ?? ""}
                      placeholder="e.g. TIN 123-456-789-000, VAT #, EIN, ABN, or UEN"
                      onCommit={(companyTaxId) => updateSettings({ companyTaxId })}
                    />
                  </Field>
                  <Field label="Invoice payment instructions (optional)">
                    <BlurCommitTextarea
                      rows={3}
                      value={settings.paymentInstructions ?? ""}
                      placeholder="e.g. Bank transfer to BDO Checking #0012-3456-7890 (Account Name: Your Company)"
                      onCommit={(paymentInstructions) => updateSettings({ paymentInstructions })}
                    />
                  </Field>
                </CardContent>
              </Card>

              <Card className="xl:col-span-2 scroll-mt-16" id="opt-sample">
                <CardHeader>
                  <CardTitle>Sample data</CardTitle>
                  <OptionsDescMore>
                    Pacific Harbor Trading is the default sample (5 years: 2022–2026 reconciled &
                    closed through Nov 2026 with live Dec 2026 activity, 100 customers, 50 vendors,
                    30 employees, 5 banks + 5 -SK safekeeping accounts, grouped check receipts, and
                    VATable recurring schedules). Reload sample replaces that file with the latest
                    demo. Remove sample deletes that file locally — a blank company takes its place
                    if it was the only one. Restore last local copy brings the last automatic
                    snapshot back without Reload sample. Start blank clears the company you are in,
                    not the others.
                  </OptionsDescMore>
                </CardHeader>
                <CardContent className="grid gap-3">
                  {sampleNeedsReload ? (
                    <div className="rounded-xl border border-border bg-muted/60 px-3 py-2 text-sm">
                      {sampleMissing
                        ? `Pacific Harbor is not loaded in ${runtimeDevicePhrase()}. Reload sample adds the 5-year demo.`
                        : "This Pacific Harbor file is an older sample. Reload sample replaces it with the 5-year demo — other companies stay."}
                    </div>
                  ) : null}
                  <div className="flex flex-wrap gap-2">
                    <Button variant="outline" onClick={() => setBooksConfirm({ kind: "blank" })}>
                      Start blank
                    </Button>
                    <Button
                      variant={sampleNeedsReload ? "default" : "outline"}
                      onClick={() => setBooksConfirm({ kind: "reload" })}
                    >
                      Reload sample
                    </Button>
                    {order.includes(SAMPLE_COMPANY_ID) ? (
                      <Button
                        variant="ghost"
                        onClick={() => setBooksConfirm({ kind: "drop", id: SAMPLE_COMPANY_ID })}
                      >
                        Remove sample
                      </Button>
                    ) : null}
                  </div>
                </CardContent>
              </Card>
            </>
          ) : null}

          {activeCategory === "display" ? (
            <>
              <Card id="opt-display" className="scroll-mt-16 xl:col-span-2">
                <CardHeader>
                  <CardTitle>Display / Formatting</CardTitle>
                  <OptionsDescMore>
                    Appearance, display zoom, type size, and date format apply on every tab. Zoom
                    stays on this device; type size and date format are stored with the company file
                    along with thousand separators and decimal places.
                  </OptionsDescMore>
                </CardHeader>
                <CardContent className="grid gap-4">
                  <AppearancePicker />
                  <DisplayZoomSettings />
                  <ListTypeSettings />
                  <ListDisplayPrefsRows />
                  <DateFormatSettings />
                  <OptionsSwitchRow
                    title="Use thousand separators"
                    hint="Show amounts like 9,825,076.00 instead of 9825076.00 — including when currency is blank."
                  >
                    <Switch
                      aria-label="Use thousand separators"
                      checked={settings.useThousandSeparators !== false}
                      onCheckedChange={(v) => updateSettings({ useThousandSeparators: v })}
                    />
                  </OptionsSwitchRow>
                  <Field label="Decimal places">
                    <Select
                      value={String(settings.decimalPlaces ?? 2)}
                      onValueChange={(v) => updateSettings({ decimalPlaces: Number(v) })}
                    >
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {[0, 1, 2, 3, 4].map((n) => (
                          <SelectItem key={n} value={String(n)}>
                            {n}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </Field>
                </CardContent>
              </Card>

              <Card id="opt-lists" className="scroll-mt-16 xl:col-span-2">
                <CardHeader>
                  <CardTitle>Entry lists</CardTitle>
                  <OptionsDescMore>
                    Sort by clicking column headers on every register. Drag-and-drop is optional and
                    off by default.
                  </OptionsDescMore>
                </CardHeader>
                <CardContent>
                  <OptionsSwitchRow
                    title="Allow drag-and-drop reordering"
                    hint="Grab the handle on bills, receipts, and invoice lines. Bank register keeps its own Move dates toggle."
                  >
                    <Switch
                      aria-label="Allow drag-and-drop reordering"
                      checked={settings.dragDropEnabled}
                      onCheckedChange={(v) => updateSettings({ dragDropEnabled: v })}
                    />
                  </OptionsSwitchRow>
                </CardContent>
              </Card>
            </>
          ) : null}

          {activeCategory === "help" ? (
            <>
              <Card id="opt-tutorial" className="scroll-mt-16">
                <CardHeader>
                  <CardTitle>Interactive Coach Dock</CardTitle>
                  <OptionsDescMore>
                    Non-blocking Floating Coach Dock ({QUICK_STEP_COUNT}-step Quick Tour or{" "}
                    {FULL_STEP_COUNT}-step Full Guide covering per-bank -SK safekeeping,
                    configurable Cash Calendar, QuickBooks DateInput + Tab autofill, Daily Bank
                    Balances matrix, and Reconcile). Stays visible while you click through routes.
                    Replay anytime.
                  </OptionsDescMore>
                </CardHeader>
                <CardContent className="flex flex-wrap gap-2">
                  <Button type="button" onClick={() => openTutorial("quick")}>
                    Start Quick Tour ({QUICK_STEP_COUNT} steps)
                  </Button>
                  <Button type="button" variant="outline" onClick={() => openTutorial("full")}>
                    Full Guide ({FULL_STEP_COUNT} steps)
                  </Button>
                </CardContent>
              </Card>

              <KeyboardOrTipsCard />
            </>
          ) : null}

          {activeCategory === "tax" ? (
            <>
              <Card id="opt-tax" className="scroll-mt-16">
                <CardHeader>
                  <CardTitle>Currency and tax</CardTitle>
                  <OptionsDescMore>
                    One home currency for now. Country packs fill a common default tax rate — they
                    are starting points, not legal advice. Confirm current rates with your
                    accountant or tax authority.
                  </OptionsDescMore>
                </CardHeader>
                <CardContent className="grid gap-4">
                  <Field label="Currency">
                    <Select
                      value={settings.currency || "__none__"}
                      onValueChange={(v) => {
                        const code = v === "__none__" ? "" : v;
                        updateSettings({ currency: code });
                        const pack = countryTaxPackForCurrency(code);
                        if (pack) setCountryPackId(pack.id);
                      }}
                    >
                      <SelectTrigger>
                        <SelectValue placeholder="No currency" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="__none__">No currency</SelectItem>
                        {CURRENCIES.map((c) => (
                          <SelectItem key={c.code} value={c.code}>
                            {c.code} — {c.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <p className="mt-1.5 text-xs text-muted-foreground">
                      Unlocked anytime. Changes display currency symbol and tax pack defaults only;
                      existing recorded numeric amounts stay unchanged (no FX conversion).
                    </p>
                  </Field>
                  <Field label="Country / tax defaults">
                    <Select
                      value={countryPackId || "__none__"}
                      onValueChange={(v) => setCountryPackId(v === "__none__" ? "" : v)}
                    >
                      <SelectTrigger>
                        <SelectValue placeholder="Choose a country pack…" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="__none__">Choose a country pack…</SelectItem>
                        {COUNTRY_TAX_PACKS.map((p) => (
                          <SelectItem key={p.id} value={p.id}>
                            {p.country} — {p.taxLabel}
                            {p.currency ? ` · ${p.currency}` : ""}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </Field>
                  {countryPackId ? (
                    <div className="grid gap-3 rounded-xl border border-border/70 bg-muted/40 px-4 py-3">
                      {(() => {
                        const pack = COUNTRY_TAX_PACKS.find((p) => p.id === countryPackId);
                        if (!pack) return null;
                        const canChangeCurrency = Boolean(pack.currency);
                        return (
                          <>
                            <p className="text-xs text-muted-foreground">{pack.note}</p>
                            <p className="text-xs text-muted-foreground">
                              Apply turns this pack’s tax &amp; payroll modules on and turns other
                              region packs off (PH / US / SG / AU / UK). Multi-currency is
                              unchanged. VAT/GST packs also enable the generic VAT workbook when
                              that matches the pack.
                            </p>
                            <OptionsSwitchRow
                              title="Also update home currency"
                              hint={
                                canChangeCurrency
                                  ? `When on, sets currency to ${pack.currency}. Turn off to keep ${settings.currency} and only apply tax defaults.`
                                  : "This pack never changes currency."
                              }
                            >
                              <Switch
                                checked={canChangeCurrency && updateCurrencyWithPack}
                                disabled={!canChangeCurrency}
                                onCheckedChange={setUpdateCurrencyWithPack}
                              />
                            </OptionsSwitchRow>
                            <Button
                              type="button"
                              variant="secondary"
                              className="w-fit"
                              onClick={() => {
                                const willUpdateCurrency =
                                  canChangeCurrency && updateCurrencyWithPack;
                                const patch: Parameters<typeof updateSettings>[0] = {
                                  taxEnabled: pack.taxEnabled,
                                  defaultTaxRate: pack.defaultTaxRate,
                                  ...settingsPatchForCountryPack(settings, pack.id),
                                };
                                if (willUpdateCurrency) patch.currency = pack.currency;
                                updateSettings(patch);
                                toast.success(
                                  willUpdateCurrency
                                    ? `Applied ${pack.country}: ${pack.taxLabel}, currency ${pack.currency}. Other region modules off.`
                                    : `Applied ${pack.country}: ${pack.taxLabel} (currency unchanged). Other region modules off.`,
                                );
                              }}
                            >
                              Apply tax defaults
                              {canChangeCurrency && updateCurrencyWithPack
                                ? ` + ${pack.currency}`
                                : " (no currency update)"}
                            </Button>
                          </>
                        );
                      })()}
                    </div>
                  ) : null}
                  <OptionsSwitchRow
                    title="Enable VAT / sales tax"
                    hint="Turns on the VAT / sales tax controls and default rate across invoices, cash sales, bills, checks, and direct expenses."
                  >
                    <Switch
                      checked={settings.taxEnabled}
                      onCheckedChange={(v) => updateSettings({ taxEnabled: v })}
                    />
                  </OptionsSwitchRow>
                  {settings.taxEnabled ? (
                    <Field label="Default tax %">
                      <DecimalNumberInput
                        value={settings.defaultTaxRate}
                        onCommit={(defaultTaxRate) => updateSettings({ defaultTaxRate })}
                      />
                    </Field>
                  ) : null}
                </CardContent>
              </Card>

              <Card id="opt-modules" className="scroll-mt-16">
                <CardHeader>
                  <CardTitle>Tax &amp; payroll modules</CardTitle>
                  <CardDescription>
                    Worksheets and CSV for the books — not IRS, CPF Board, ATO, HMRC, or BIR
                    eFiling.
                  </CardDescription>
                  <OptionsDescMore>
                    Turn on modules for your country. Practical stubs for the books and accountant —
                    not statutory filing engines. Toggles only hide UI and exports — they do not
                    delete posted paychecks, balances, rates, or accounts.
                  </OptionsDescMore>
                </CardHeader>
                <CardContent className="grid gap-4">
                  <OptionsSwitchRow
                    title="Philippines payroll (SSS / PhilHealth / Pag-IBIG / TRAIN)"
                    hint="When off, hide PH withholdings on Employees and PH remittance panels. Generic salary / hourly pay stays."
                  >
                    <Switch
                      checked={settings.modulePhPayroll}
                      onCheckedChange={(v) => updateSettings({ modulePhPayroll: v })}
                    />
                  </OptionsSwitchRow>
                  <OptionsSwitchRow
                    title="13th-month estimate & export"
                    hint="Reports estimate and CSV. Can stay on without PH payroll (uses posted gross or salary pro-rata)."
                  >
                    <Switch
                      checked={settings.modulePh13thMonth}
                      onCheckedChange={(v) => updateSettings({ modulePh13thMonth: v })}
                    />
                  </OptionsSwitchRow>
                  <OptionsSwitchRow
                    title="BIR-style exports (1601-C / WHT / VAT summary CSV)"
                    hint="When off, hide those Export menu items and Reports CSV actions. Not eFiling / eBIRForms."
                  >
                    <Switch
                      checked={settings.modulePhBirExports}
                      onCheckedChange={(v) => updateSettings({ modulePhBirExports: v })}
                    />
                  </OptionsSwitchRow>
                  <OptionsSwitchRow
                    title="US payroll (FIT + FICA stub)"
                    hint="Estimate worksheet and CSV from posted salary. Not IRS e-file, Form W-2, or 941."
                  >
                    <Switch
                      checked={settings.modules.usPayroll}
                      onCheckedChange={(v) => updateSettings(withModule(settings, "usPayroll", v))}
                    />
                  </OptionsSwitchRow>
                  <OptionsSwitchRow
                    title="Singapore CPF"
                    hint="Estimate worksheet and CSV. Not CPF Board filing."
                  >
                    <Switch
                      checked={settings.modules.sgCpf}
                      onCheckedChange={(v) => updateSettings(withModule(settings, "sgCpf", v))}
                    />
                  </OptionsSwitchRow>
                  <OptionsSwitchRow
                    title="Generic VAT / GST workbook"
                    hint="Rates plus input/output worksheet and CSV. Not a VAT return."
                  >
                    <Switch
                      checked={settings.modules.genericVat}
                      onCheckedChange={(v) => updateSettings(withModule(settings, "genericVat", v))}
                    />
                  </OptionsSwitchRow>
                  <OptionsSwitchRow
                    title="Australia PAYG / BAS summary"
                    hint="GST + PAYG estimate worksheet and CSV. Not ATO BAS or STP."
                  >
                    <Switch
                      checked={settings.modules.auBas}
                      onCheckedChange={(v) => updateSettings(withModule(settings, "auBas", v))}
                    />
                  </OptionsSwitchRow>
                  <OptionsSwitchRow
                    title="UK PAYE + NI"
                    hint="PAYE and Class 1 NI estimate worksheet and CSV. Not HMRC RTI."
                  >
                    <Switch
                      checked={settings.modules.ukPaye}
                      onCheckedChange={(v) => updateSettings(withModule(settings, "ukPaye", v))}
                    />
                  </OptionsSwitchRow>
                  <OptionsSwitchRow
                    title="Multi-currency FX"
                    hint="Rate table, secondary currency display, and convert CSV. Books stay in home currency — no automatic gain/loss journals."
                  >
                    <Switch
                      checked={settings.modules.multiCurrency}
                      onCheckedChange={(v) =>
                        updateSettings(withModule(settings, "multiCurrency", v))
                      }
                    />
                  </OptionsSwitchRow>
                  {settings.modules.multiCurrency ? (
                    <div className="grid gap-3 rounded-xl border border-border/70 bg-muted/40 px-4 py-3">
                      <Field label="Secondary currency">
                        <Select
                          value={settings.secondaryCurrency || "__none__"}
                          onValueChange={(v) =>
                            updateSettings({ secondaryCurrency: v === "__none__" ? "" : v })
                          }
                        >
                          <SelectTrigger>
                            <SelectValue placeholder="None" />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="__none__">None</SelectItem>
                            {CURRENCIES.filter((c) => c.code !== settings.currency).map((c) => (
                              <SelectItem key={c.code} value={c.code}>
                                {c.code} — {c.label}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </Field>
                      <p className="text-xs text-muted-foreground">
                        Rate is units of To per 1 From (e.g. 1 USD = 56 PHP → From USD, To PHP, Rate
                        56). Latest rate on or before a document date is used.
                      </p>
                      <div className="grid gap-2">
                        {(settings.fxRates ?? []).map((row) => (
                          <div
                            key={row.id}
                            className="grid gap-2 sm:grid-cols-[1fr_1fr_1fr_1fr_auto]"
                          >
                            <Input
                              value={row.from}
                              placeholder="From"
                              onChange={(e) =>
                                updateSettings({
                                  fxRates: settings.fxRates.map((r) =>
                                    r.id === row.id
                                      ? { ...r, from: e.target.value.toUpperCase() }
                                      : r,
                                  ),
                                })
                              }
                            />
                            <Input
                              value={row.to}
                              placeholder="To"
                              onChange={(e) =>
                                updateSettings({
                                  fxRates: settings.fxRates.map((r) =>
                                    r.id === row.id
                                      ? { ...r, to: e.target.value.toUpperCase() }
                                      : r,
                                  ),
                                })
                              }
                            />
                            <DecimalNumberInput
                              value={row.rate}
                              min={0.000001}
                              placeholder="Rate"
                              onCommit={(rate) =>
                                updateSettings({
                                  fxRates: settings.fxRates.map((r) =>
                                    r.id === row.id ? { ...r, rate } : r,
                                  ),
                                })
                              }
                            />
                            <DateInput
                              value={row.asOf}
                              onChange={(asOf) =>
                                updateSettings({
                                  fxRates: settings.fxRates.map((r) =>
                                    r.id === row.id ? { ...r, asOf } : r,
                                  ),
                                })
                              }
                              aria-label="FX rate as of date"
                            />
                            <Button
                              type="button"
                              variant="outline"
                              onClick={() =>
                                updateSettings({
                                  fxRates: settings.fxRates.filter((r) => r.id !== row.id),
                                })
                              }
                            >
                              Remove
                            </Button>
                          </div>
                        ))}
                        <Button
                          type="button"
                          variant="secondary"
                          className="w-fit"
                          onClick={() => {
                            const fromCode = settings.currency || "PHP";
                            const secCode = settings.secondaryCurrency || "";
                            const toCode =
                              secCode && secCode !== fromCode
                                ? secCode
                                : fromCode === "USD"
                                  ? "PHP"
                                  : "USD";
                            updateSettings({
                              fxRates: [
                                ...settings.fxRates,
                                {
                                  id: newId(),
                                  from: fromCode,
                                  to: toCode,
                                  rate: 1,
                                  asOf: todayIso(),
                                },
                              ],
                            });
                          }}
                        >
                          Add FX rate
                        </Button>
                      </div>
                    </div>
                  ) : null}
                  <p className="text-xs text-muted-foreground">
                    Defaults: PH on for PHP / Pacific Harbor; US payroll for USD; CPF for SGD;
                    PAYG/BAS for AUD; PAYE for GBP; generic VAT when sales tax is already on. Off
                    otherwise until you turn them on. Toggles hide UI — they do not delete posted
                    paychecks, rates, or accounts.
                  </p>
                </CardContent>
              </Card>
              <TaxAutocheckerCard data={data} />
            </>
          ) : null}

          {activeCategory === "backup" ? (
            <>
              <Card id="opt-backup" className="scroll-mt-16">
                <CardHeader>
                  <CardTitle>Backup and restore</CardTitle>
                  <OptionsDescMore>
                    This JSON is this company — banks, invoices, receipts, recon, close, and audit.
                    There is no cloud sync; all books live locally in {runtimeDevicePhrase()}. Pick
                    a backup folder on this computer so Save writes JSON there; otherwise it uses
                    the save picker or a download. Save exports. Open loads a file as a new company
                    alongside your existing companies and switches to it. Merge adds records that
                    are not already here and leaves yours alone. Restore last local copy loads the
                    local automatic snapshot kept on {runtimeDevicePhrase()}.
                  </OptionsDescMore>
                </CardHeader>
                <CardContent className="grid gap-4">
                  <BackupFolderPanel />
                  <div className="flex flex-wrap gap-2">
                    <Button
                      disabled={savingFile}
                      onClick={async () => {
                        setSavingFile(true);
                        try {
                          const exportedAt = new Date().toISOString();
                          const stampedData = {
                            ...data,
                            settings: { ...data.settings, lastBackupExportedAt: exportedAt },
                          };
                          const name = `prowtege-company-${todayIso()}.json`;
                          const how = await withBusyStatus(
                            "Saving company JSON…",
                            () => saveCompanyFilePreferFolder(name, backupPayload(stampedData)),
                            { yieldFirst: !isMobileOrAndroid() },
                          );
                          updateSettings({ lastBackupExportedAt: exportedAt });
                          const folder = getBackupFolderName();
                          const androidLoc = consumeLastAndroidSaveLocation();
                          if (how === "fallback-saved" || how === "fallback-downloaded") {
                            toast.message(
                              how === "fallback-saved"
                                ? androidLoc
                                  ? `Couldn't write to Backup folder — saved to ${androidLoc} instead`
                                  : "Couldn't write to Backup folder — used the save picker instead"
                                : "Couldn't write to Backup folder — downloaded instead",
                            );
                          } else {
                            const msg =
                              how === "folder"
                                ? `Company file saved to ${folder ?? "the backup folder"}.`
                                : how === "saved"
                                  ? androidLoc
                                    ? `Company file saved to ${androidLoc}.`
                                    : "Company file saved."
                                  : "Company file downloaded.";
                            toast.success(msg);
                          }
                          setBackupStampTick((n) => n + 1);
                        } catch (err) {
                          if (err instanceof DOMException && err.name === "AbortError") return;
                          toast.error(err instanceof Error ? err.message : "Could not save.");
                        } finally {
                          setSavingFile(false);
                        }
                      }}
                    >
                      {savingFile ? "Saving…" : "Save company file"}
                    </Button>
                    <Button
                      variant="outline"
                      disabled={savingFile}
                      onClick={() => {
                        setEncryptPass("");
                        setEncryptPassConfirm("");
                        setEncryptDialogOpen(true);
                      }}
                    >
                      Save encrypted…
                    </Button>
                    <Button
                      variant="outline"
                      onClick={() => replaceRef.current?.click()}
                      aria-label="Replace current company from backup file"
                    >
                      Replace from backup
                    </Button>
                    <Button
                      variant="outline"
                      onClick={() => fileRef.current?.click()}
                      aria-label="Open company file — add as a new company"
                    >
                      Open as new company
                    </Button>
                    <Button
                      variant="outline"
                      onClick={() => mergeRef.current?.click()}
                      aria-label="Append-only merge — add brand-new records only"
                    >
                      Append-only merge…
                    </Button>
                    <Button
                      variant="outline"
                      onClick={() => setBooksConfirm({ kind: "restore" })}
                      disabled={!localStamp}
                    >
                      Restore last local copy
                    </Button>
                  </div>
                  <input
                    ref={replaceRef}
                    type="file"
                    accept=".json,application/json,text/plain"
                    className="hidden"
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      e.target.value = "";
                      if (!file) return;
                      try {
                        const raw = await file.text();
                        if (isEncryptedBackup(raw)) {
                          setDecryptPrompt({
                            mode: "replace",
                            raw,
                            filename: file.name,
                            passphrase: "",
                            busy: false,
                          });
                          return;
                        }
                        stageBackupForConfirm("replace", raw, file.name);
                      } catch (err) {
                        toast.error(
                          err instanceof Error ? err.message : "Could not read that backup file.",
                        );
                      }
                    }}
                  />
                  <input
                    ref={fileRef}
                    type="file"
                    accept=".json,application/json,text/plain"
                    className="hidden"
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      e.target.value = "";
                      if (!file) return;
                      try {
                        const text = await file.text();
                        if (isEncryptedBackup(text)) {
                          setDecryptPrompt({
                            mode: "open-new",
                            raw: text,
                            filename: file.name,
                            passphrase: "",
                            busy: false,
                          });
                          return;
                        }
                        const res = openCompanyFileAsNew(text);
                        setBackupStampTick((n) => n + 1);
                        if (res.kind === "workspace") {
                          const activeName =
                            res.names[res.addedIds.indexOf(res.activeId)] ?? res.names[0];
                          toast.success(
                            `Opened ${res.addedIds.length} companies from file. Switched to "${activeName}".`,
                          );
                        } else {
                          toast.success(`Opened "${res.names[0]}" as a new company.`);
                        }
                      } catch (err) {
                        toast.error(
                          err instanceof Error ? err.message : "Could not read that file.",
                        );
                      }
                    }}
                  />
                  <input
                    ref={mergeRef}
                    type="file"
                    accept=".json,application/json,text/plain"
                    className="hidden"
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      e.target.value = "";
                      if (!file) return;
                      try {
                        const raw = await file.text();
                        if (isEncryptedBackup(raw)) {
                          setDecryptPrompt({
                            mode: "merge",
                            raw,
                            filename: file.name,
                            passphrase: "",
                            busy: false,
                          });
                          return;
                        }
                        stageBackupForConfirm("merge", raw, file.name);
                      } catch (err) {
                        toast.error(err instanceof Error ? err.message : "Could not read file.");
                      }
                    }}
                  />
                  {(() => {
                    const bf = backupFreshness(
                      settings.lastBackupExportedAt,
                      Date.now(),
                      getBackupFolderName(),
                    );
                    return (
                      <div className="grid gap-1 text-xs text-muted-foreground">
                        <p
                          className={bf.state === "stale" ? "font-medium text-warning" : undefined}
                        >
                          {bf.state === "never"
                            ? "No manual JSON backup exported yet — save a copy to external storage periodically."
                            : bf.tip}
                        </p>
                        <p>
                          {localStamp
                            ? `Last local snapshot ${new Date(localStamp).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}.`
                            : `No local snapshot yet — post or save once and ${runtimeDevicePhrase()} will keep one.`}
                        </p>
                      </div>
                    );
                  })()}
                </CardContent>
              </Card>

              <CloseBooksCard />

              <Card className="xl:col-span-2 scroll-mt-16" id="opt-storage">
                <CardHeader>
                  <CardTitle>Storage</CardTitle>
                  <OptionsDescMore>
                    {isTauriRuntime()
                      ? `Books live locally in ${runtimeDevicePhrase()} inside an embedded SQLite WAL database (with FTS5 search and an IndexedDB snapshot safety copy). There is no cloud sync.`
                      : "Books live locally in your browser using per-company IndexedDB storage (with a localStorage fallback). There is no cloud sync."}
                  </OptionsDescMore>
                </CardHeader>
                <CardContent className="grid gap-4">
                  <StoragePanel />
                  <AppLockRow />
                  <AppUpdateRow />
                </CardContent>
              </Card>
            </>
          ) : null}

          {activeCategory === "recurring" ? <RecurringCard /> : null}
        </div>
      </div>
      <NewCompanyDialog open={newOpen} onClose={() => setNewOpen(false)} onCreate={addCompany} />
      <ConfirmDelete
        open={booksConfirm !== null}
        title={
          booksConfirm?.kind === "blank"
            ? "Start blank books?"
            : booksConfirm?.kind === "reload"
              ? "Reload the sample company?"
              : booksConfirm?.kind === "restore"
                ? "Restore last local copy?"
                : booksConfirm?.kind === "drop" && booksConfirm.id === SAMPLE_COMPANY_ID
                  ? "Remove the sample company?"
                  : "Remove this company?"
        }
        body={
          booksConfirm?.kind === "blank"
            ? "Clears the open company. Banks and entries in this file go away. Other companies stay. Restore last local copy can bring it back."
            : booksConfirm?.kind === "reload"
              ? "Replaces Pacific Harbor with the 5-year sample (2022–2026 reconciled & closed through Nov 2026 with live Dec 2026 activity, 100 customers, 50 vendors, 30 employees, 5 banks + 5 -SK safekeeping). Other companies stay. Unsaved edits in the sample file are lost."
              : booksConfirm?.kind === "restore"
                ? localStamp
                  ? `Replaces the open company with the snapshot from ${new Date(localStamp).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}. If you removed this company, it comes back. A downloaded JSON is not required.`
                  : `${runtimeDevicePhrase()} has not saved a local copy yet.`
                : booksConfirm?.kind === "drop" && booksConfirm.id === SAMPLE_COMPANY_ID
                  ? order.length <= 1
                    ? `Deletes Pacific Harbor from ${runtimeDevicePhrase()} and opens a blank company. Restore last local copy or Reload sample brings it back.`
                    : `Deletes Pacific Harbor from ${runtimeDevicePhrase()}. Other companies stay. Restore last local copy or Reload sample brings the demo back.`
                  : order.length <= 1
                    ? `Deletes this company from ${runtimeDevicePhrase()}. A blank company takes its place. Restore last local copy can bring it back.`
                    : `Deletes its banks and books from ${runtimeDevicePhrase()}. Other companies stay. Restore last local copy can bring it back.`
        }
        confirmLabel={
          booksConfirm?.kind === "blank"
            ? "Start blank"
            : booksConfirm?.kind === "reload"
              ? "Reload sample"
              : booksConfirm?.kind === "restore"
                ? "Restore"
                : "Remove"
        }
        requirePhrase={
          booksConfirm?.kind === "drop"
            ? "DELETE"
            : booksConfirm?.kind === "restore"
              ? "RESTORE"
              : undefined
        }
        onClose={() => {
          setBooksConfirm(null);
        }}
        onConfirm={async () => {
          if (!booksConfirm) return;
          try {
            if (booksConfirm.kind === "blank") {
              startFresh();
              toast.success("Blank books. Add a bank to begin.");
            } else if (booksConfirm.kind === "reload") {
              await resetDemo();
              toast.success("Pacific Harbor 5-year sample reloaded.");
            } else if (booksConfirm.kind === "restore") {
              const result = await restoreLocalCopy();
              toast.success(
                result.revived
                  ? `Restored ${result.name} from the last local copy.`
                  : `Restored ${result.name} to the last local copy.`,
              );
            } else {
              removeCompany(booksConfirm.id);
              toast.success("Company removed.");
            }
            setBackupStampTick((n) => n + 1);
            setBooksConfirm(null);
          } catch (err) {
            toast.error(err instanceof Error ? err.message : "Could not finish.");
          }
        }}
      />
      <Dialog open={Boolean(syncConfirm)} onOpenChange={(o) => !o && setSyncConfirm(null)}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>
              {syncConfirm?.kind === "replace"
                ? syncConfirm.isWorkspace
                  ? `Replace workspace (${syncConfirm.companyCount} companies)?`
                  : `Replace "${settings.companyName}" from backup?`
                : `Append-only merge into "${settings.companyName}"?`}
            </DialogTitle>
            <DialogDescription>
              {syncConfirm?.kind === "replace"
                ? "Recommended for Desktop → Android sync. Replaces the currently open company with the backup snapshot. An automatic local snapshot of your current books is saved first."
                : "Adds ONLY brand-new records by ID. Edits, voids, bank reconciliations, and new payments on existing invoices or bills are NOT synced — use Replace from backup to mirror Desktop cleanly."}
            </DialogDescription>
          </DialogHeader>
          {syncConfirm ? (
            <div className="grid gap-3 text-sm">
              <div className="rounded-xl border border-border/70 bg-muted/30 p-3 text-xs space-y-1">
                <p>
                  <span className="text-muted-foreground">File:</span>{" "}
                  <span className="font-medium text-foreground">{syncConfirm.filename}</span>
                </p>
                <p>
                  <span className="text-muted-foreground">Backup company:</span>{" "}
                  <span className="font-medium text-foreground">
                    {syncConfirm.incomingName} ({syncConfirm.incomingCurrency})
                  </span>
                </p>
                <p>
                  <span className="text-muted-foreground">Journals in backup:</span>{" "}
                  <span className="font-medium tabular-nums text-foreground">
                    {syncConfirm.incomingJournals.toLocaleString()}
                  </span>
                  {syncConfirm.incomingExportedAt ? (
                    <span className="text-muted-foreground">
                      {" "}
                      · exported{" "}
                      {new Date(syncConfirm.incomingExportedAt).toLocaleString(undefined, {
                        dateStyle: "medium",
                        timeStyle: "short",
                      })}
                    </span>
                  ) : null}
                </p>
              </div>
              {syncConfirm.incomingCurrency !== settings.currency ? (
                <div className="rounded-xl border border-destructive/50 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                  <strong>Currency mismatch:</strong> Current company is{" "}
                  <strong>{settings.currency}</strong>, while this backup is{" "}
                  <strong>{syncConfirm.incomingCurrency}</strong>.
                  {syncConfirm.kind === "merge"
                    ? " Merging two different currencies will corrupt totals — use Open as new company or Replace instead."
                    : " Confirm you intend to switch this company slot to the incoming backup."}
                </div>
              ) : syncConfirm.incomingName.trim().toLowerCase() !==
                settings.companyName.trim().toLowerCase() ? (
                <div className="rounded-xl border border-warning/45 bg-warning/10 px-3 py-2 text-xs text-warning">
                  <strong>Different company name:</strong> Open company is{" "}
                  <strong>{settings.companyName}</strong>, backup is{" "}
                  <strong>{syncConfirm.incomingName}</strong>.
                </div>
              ) : null}
              {syncConfirm.kind === "merge" ? (
                <div className="rounded-xl border border-warning/45 bg-warning/10 px-3 py-2 text-xs text-warning">
                  <strong>Heads up:</strong> Append-only merge skips existing IDs. If you paid an
                  existing invoice, voided a check, or reconciled a bank on Desktop, use{" "}
                  <strong>Replace from backup</strong> instead.
                </div>
              ) : null}
            </div>
          ) : null}
          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" onClick={() => setSyncConfirm(null)}>
              Cancel
            </Button>
            <Button
              type="button"
              variant={syncConfirm?.kind === "merge" ? "outline" : "default"}
              disabled={
                syncConfirm?.kind === "merge" && syncConfirm.incomingCurrency !== settings.currency
              }
              onClick={() => {
                if (!syncConfirm) return;
                try {
                  if (syncConfirm.kind === "replace") {
                    const res = importBackup(syncConfirm.raw);
                    setBackupStampTick((n) => n + 1);
                    toast.success(
                      res === "workspace"
                        ? `Replaced workspace (${syncConfirm.companyCount} companies).`
                        : `Replaced books with "${syncConfirm.incomingName}".`,
                    );
                  } else {
                    const { added, skipped } = mergeCompanyFile(syncConfirm.raw);
                    setBackupStampTick((n) => n + 1);
                    if (added === 0 && skipped === 0) {
                      toast.info("Nothing new in that file.");
                    } else if (added === 0) {
                      toast.info(
                        `No new records merged — all ${skipped} ${skipped === 1 ? "record is" : "records are"} already here.`,
                      );
                    } else {
                      toast.success(
                        `Appended ${added} new record${added === 1 ? "" : "s"}${skipped ? ` · ${skipped} existing skipped` : ""}.`,
                      );
                    }
                  }
                  setSyncConfirm(null);
                } catch (err) {
                  toast.error(err instanceof Error ? err.message : "Could not apply backup file.");
                }
              }}
            >
              {syncConfirm?.kind === "replace" ? "Replace books" : "Append new records"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={encryptDialogOpen} onOpenChange={(o) => !o && setEncryptDialogOpen(false)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Save encrypted backup (AES-256-GCM)</DialogTitle>
            <DialogDescription>
              Encrypts your company JSON locally with PBKDF2-SHA256 + AES-256-GCM before saving.
              Keep your passphrase safe — it cannot be recovered if lost.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-3">
            <Field label="Passphrase (min 8 characters)">
              <Input
                type="password"
                autoComplete="new-password"
                value={encryptPass}
                onChange={(e) => setEncryptPass(e.target.value)}
              />
            </Field>
            <Field label="Confirm passphrase">
              <Input
                type="password"
                autoComplete="new-password"
                value={encryptPassConfirm}
                onChange={(e) => setEncryptPassConfirm(e.target.value)}
              />
            </Field>
          </div>
          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" onClick={() => setEncryptDialogOpen(false)}>
              Cancel
            </Button>
            <Button
              type="button"
              disabled={savingFile}
              onClick={async () => {
                if (encryptPass.length < 8) {
                  toast.error("Use a passphrase of at least 8 characters.");
                  return;
                }
                if (encryptPass !== encryptPassConfirm) {
                  toast.error("Passphrases do not match.");
                  return;
                }
                setSavingFile(true);
                try {
                  const exportedAt = new Date().toISOString();
                  const stampedData = {
                    ...data,
                    settings: { ...data.settings, lastBackupExportedAt: exportedAt },
                  };
                  const encrypted = await encryptBackupPayload(
                    backupPayload(stampedData),
                    encryptPass,
                  );
                  const name = `prowtege-company-${todayIso()}.enc.json`;
                  await withBusyStatus(
                    "Saving encrypted backup…",
                    () => saveCompanyFilePreferFolder(name, encrypted),
                    { yieldFirst: !isMobileOrAndroid() },
                  );
                  updateSettings({ lastBackupExportedAt: exportedAt });
                  setBackupStampTick((n) => n + 1);
                  setEncryptDialogOpen(false);
                  setEncryptPass("");
                  setEncryptPassConfirm("");
                  toast.success(`Encrypted backup saved (${name}).`);
                } catch (err) {
                  if (err instanceof DOMException && err.name === "AbortError") return;
                  toast.error(
                    err instanceof Error ? err.message : "Could not save encrypted file.",
                  );
                } finally {
                  setSavingFile(false);
                }
              }}
            >
              {savingFile ? "Encrypting…" : "Encrypt & save"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog
        open={Boolean(decryptPrompt)}
        onOpenChange={(o) => !o && !decryptPrompt?.busy && setDecryptPrompt(null)}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Unlock encrypted backup</DialogTitle>
            <DialogDescription>
              {decryptPrompt?.filename} is encrypted with AES-256-GCM. Enter your passphrase to
              decrypt it locally in memory.
            </DialogDescription>
          </DialogHeader>
          <Field label="Passphrase">
            <Input
              type="password"
              autoFocus
              autoComplete="current-password"
              value={decryptPrompt?.passphrase ?? ""}
              onChange={(e) =>
                setDecryptPrompt((p) => (p ? { ...p, passphrase: e.target.value } : p))
              }
            />
          </Field>
          <DialogFooter className="gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={decryptPrompt?.busy}
              onClick={() => setDecryptPrompt(null)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              disabled={decryptPrompt?.busy}
              onClick={async () => {
                if (!decryptPrompt) return;
                setDecryptPrompt((p) => (p ? { ...p, busy: true } : p));
                try {
                  const plain = await decryptBackupPayload(
                    decryptPrompt.raw,
                    decryptPrompt.passphrase,
                  );
                  const { mode, filename } = decryptPrompt;
                  setDecryptPrompt(null);
                  if (mode === "open-new") {
                    const res = openCompanyFileAsNew(plain);
                    setBackupStampTick((n) => n + 1);
                    toast.success(`Unlocked & opened "${res.names[0]}" as a new company.`);
                  } else {
                    stageBackupForConfirm(mode, plain, filename);
                  }
                } catch (err) {
                  setDecryptPrompt((p) => (p ? { ...p, busy: false } : p));
                  toast.error(err instanceof Error ? err.message : "Could not decrypt backup.");
                }
              }}
            >
              {decryptPrompt?.busy ? "Decrypting…" : "Unlock"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </AppShell>
  );
}

const EMPTY_RECURRENCES: RecurringItem[] = [];

function RecurringCard() {
  const data = useFinanceData();
  const { openMenu } = useContextMenu();
  const postRecurring = useFinanceStore((s) => s.postRecurring);
  const upsertRecurring = useFinanceStore((s) => s.upsertRecurring);
  const removeRecurring = useFinanceStore((s) => s.removeRecurring);
  const addVendor = useFinanceStore((s) => s.addVendor);
  const items = data.recurrences ?? EMPTY_RECURRENCES;
  const today = todayIso();
  const activeItems = useMemo(() => items.filter((r) => r.active), [items]);
  const due = useMemo(() => activeItems.filter((r) => r.nextDate <= today), [activeItems, today]);
  const [filter, setFilter] = useState<"all" | "due">("all");
  const [kindFilter, setKindFilter] = useState<"all" | "check" | "bill">("all");
  const [recQuery, setRecQuery] = useState("");
  const [deletingRec, setDeletingRec] = useState<RecurringItem | null>(null);
  const [editingRec, setEditingRec] = useState<RecurringItem | "new" | null>(null);
  const [recKind, setRecKind] = useState<"check" | "bill">("check");
  const [recName, setRecName] = useState("");
  const [recVendorId, setRecVendorId] = useState("");
  const [recAmount, setRecAmount] = useState("");
  const [recBankId, setRecBankId] = useState("");
  const [recAccountId, setRecAccountId] = useState("");
  const [recDay, setRecDay] = useState("1");
  const [recNextDate, setRecNextDate] = useState(todayIso());
  const [recMemo, setRecMemo] = useState("");
  const [recTaxRate, setRecTaxRate] = useState("0");
  const [recActive, setRecActive] = useState(true);

  const activeBanks = useMemo(
    () => data.banks.filter((b) => !b.archived && !b.isSafekeeping),
    [data.banks],
  );
  const realVendors = useMemo(
    () => data.vendors.filter((v) => !(v.notes || "").includes("Employee payee (")),
    [data.vendors],
  );
  const expenseAccounts = useMemo(
    () => data.accounts.filter((a) => !a.bankId && a.type === "expense"),
    [data.accounts],
  );

  function openRecDialog(target: RecurringItem | "new") {
    if (target === "new") {
      const today = todayIso();
      setEditingRec("new");
      setRecKind("check");
      setRecName("");
      setRecVendorId(realVendors[0]?.id ?? "");
      setRecAmount("");
      setRecBankId(activeBanks[0]?.id ?? data.banks.find((b) => !b.archived)?.id ?? "");
      setRecAccountId(expenseAccounts[0]?.id ?? "");
      setRecDay(String(Math.min(31, Number(today.slice(8, 10)) || 1)));
      setRecNextDate(today);
      setRecMemo("");
      setRecTaxRate("0");
      setRecActive(true);
      return;
    }
    setEditingRec(target);
    setRecKind(target.kind);
    setRecName(target.name);
    setRecVendorId(target.vendorId ?? "");
    setRecAmount((target.amount / 100).toFixed(2));
    setRecBankId(target.bankId ?? activeBanks[0]?.id ?? "");
    setRecAccountId(target.accountId ?? expenseAccounts[0]?.id ?? "");
    setRecDay(String(target.dayOfMonth || 1));
    setRecNextDate(target.nextDate || todayIso());
    setRecMemo(target.memo ?? "");
    setRecTaxRate(String(target.taxRate ?? 0));
    setRecActive(target.active !== false);
  }

  function saveRecDialog() {
    const cleanName = recName.trim();
    if (!cleanName) {
      toast.error("Enter a recurring item name.");
      return;
    }
    const parsedAmt = parseStrictAmountCents(recAmount);
    if (!parsedAmt.ok) {
      toast.error(parsedAmt.error);
      return;
    }
    if (recKind === "check" && !recBankId) {
      toast.error("Choose a bank account for recurring checks.");
      return;
    }
    if (recKind === "bill" && !recVendorId) {
      toast.error("Choose a vendor for recurring bills.");
      return;
    }
    if (!recAccountId) {
      toast.error("Choose an expense account.");
      return;
    }
    if (!recNextDate) {
      toast.error("Choose the next scheduled date.");
      return;
    }
    const dayNum = Math.min(31, Math.max(1, Math.round(Number(recDay)) || 1));
    try {
      upsertRecurring({
        ...(editingRec && editingRec !== "new" ? { id: editingRec.id } : {}),
        kind: recKind,
        name: cleanName,
        vendorId: recVendorId || "",
        amount: parsedAmt.cents,
        bankId: recKind === "check" ? recBankId : "",
        accountId: recAccountId,
        memo: recMemo.trim(),
        dayOfMonth: dayNum,
        nextDate: recNextDate,
        active: recActive,
        ...(data.settings.taxEnabled ||
        (editingRec && editingRec !== "new" && (editingRec.taxRate ?? 0) > 0)
          ? { taxRate: Math.max(0, Number(recTaxRate) || 0) }
          : {}),
      });
      toast.success(editingRec === "new" ? `Added ${cleanName}.` : `Saved ${cleanName}.`);
      setEditingRec(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save recurring item.");
    }
  }
  const [recView, setRecView] = useListView("options-recurring");
  const recVis = useColVisible("prowtege-recurring-vis-v2", [
    "name",
    "kind",
    "next",
    "status",
    "amount",
    "actions",
  ]);
  const recChips = [
    { id: "name", label: "Name" },
    { id: "kind", label: "Kind" },
    { id: "next", label: "Next" },
    { id: "status", label: "Status" },
    { id: "amount", label: "Amount" },
    { id: "actions", label: "Actions" },
  ] as const;
  const visible = useMemo(() => {
    const base = filter === "due" ? due : items;
    const q = recQuery.trim().toLowerCase();
    return base.filter((r) => {
      if (kindFilter !== "all" && r.kind !== kindFilter) return false;
      if (q && !`${r.name} ${r.memo} ${r.kind}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [filter, due, items, kindFilter, recQuery]);
  const getters = useMemo(
    () => ({
      name: (r: RecurringItem) => r.name,
      kind: (r: RecurringItem) => (r.kind === "bill" ? "Bill" : "Check"),
      next: (r: RecurringItem) => r.nextDate,
      status: (r: RecurringItem) =>
        !r.active ? "Paused" : r.nextDate <= today ? "Due" : "Scheduled",
      amount: (r: RecurringItem) => r.amount,
    }),
    [today],
  );
  const sort = useEntrySort(visible, "next", getters, "asc");
  const cols = useColWidths("prowtege-recurring-cols-v2", REC_COLS);
  const colAligns = useColAligns(
    "prowtege-recurring-col-aligns-v2",
    Object.keys(REC_COLS) as Array<keyof typeof REC_COLS>,
  );
  const gridRef = useRef<HTMLDivElement>(null);
  const pointer = useTableKeyboardFocus({
    ids: sort.sorted.map((r) => r.id),
  });
  const listVirt = useListVirtualizer(
    sort.sorted.length,
    gridRef,
    (index) => sort.sorted[index]?.id ?? index,
  );
  function fit(id: keyof typeof REC_COLS, label: string) {
    const table = gridRef.current?.querySelector("table");
    if (!table) return;
    cols.setWidth(id, fitColumnWidth({ table, selector: `td[data-col="${id}"]`, header: label }));
  }
  function fitAll() {
    fit("name", "Name");
    fit("kind", "Kind");
    fit("next", "Next");
    fit("status", "Status");
    fit("amount", "Amount");
    fit("actions", "Actions");
  }
  function handlePostRec(item: RecurringItem) {
    try {
      postRecurring(item.id);
      toast.success(`Posted ${item.name}.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not post.");
    }
  }
  function openRecMenu(e: React.MouseEvent, item: RecurringItem) {
    openMenu(e, [
      ...(item.active
        ? [
            {
              label: `Post ${item.name} now`,
              icon: <Play className="size-3.5" />,
              onSelect: () => handlePostRec(item),
            } as const,
          ]
        : []),
      {
        label: `Edit ${item.name}`,
        icon: <Pencil className="size-3.5" />,
        onSelect: () => openRecDialog(item),
      },
      "separator",
      ...copyMoneyEntries(item.amount, data.settings.currency, "amount"),
      {
        label: "Copy name",
        icon: <Copy className="size-3.5" />,
        onSelect: () => void copyText(item.name, "name"),
      },
      "separator",
      {
        label: "Remove recurring item",
        icon: <Trash2 className="size-3.5" />,
        destructive: true,
        onSelect: () => setDeletingRec(item),
      },
    ]);
  }
  function renderRecStatusBadge(item: RecurringItem) {
    if (!item.active) return <Badge variant="voided">Paused</Badge>;
    if (item.nextDate <= today) return <Badge variant="partial">Due</Badge>;
    return <Badge variant="cleared">Scheduled</Badge>;
  }
  const csvRows = () =>
    sort.sorted.map((item) => ({
      Name: item.name,
      Kind: item.kind === "bill" ? "Bill" : "Check",
      Next: formatDate(item.nextDate),
      Status: item.active ? (item.nextDate <= today ? "Due" : "Scheduled") : "Paused",
      Amount: item.amount / 100,
      Memo: item.memo || "",
    }));

  return (
    <Card id="opt-recurring" className="xl:col-span-2 scroll-mt-16">
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1 space-y-1.5">
          <CardTitle>Recurring</CardTitle>
          <OptionsDescMore>
            Scheduled templates for recurring rent, utilities, and expenses. Post due creates a real
            check or bill and rolls the next date forward one month.
          </OptionsDescMore>
        </div>
        <div className="flex flex-wrap items-center gap-2 no-print">
          <CsvButton
            filename="recurring.csv"
            rows={csvRows}
            visible={recView === "list" ? recVis.on : undefined}
          />
          <Button size="sm" variant="outline" onClick={requestPrint}>
            <Printer className="size-3.5" />
            Print
          </Button>
          <Button size="sm" onClick={() => openRecDialog("new")}>
            <Plus className="size-3.5" />
            Add recurring
          </Button>
        </div>
      </CardHeader>
      <ListPrint
        title="Recurring schedule"
        subtitle={`${sort.sorted.length} ${sort.sorted.length === 1 ? "item" : "items"}`}
        columns={[
          { key: "name", label: "Name" },
          { key: "kind", label: "Kind" },
          { key: "next", label: "Next due" },
          { key: "status", label: "Status" },
          { key: "amount", label: "Amount", align: "right" },
        ]}
        rows={() =>
          sort.sorted.map((item) => ({
            name: item.name,
            kind: item.kind === "bill" ? "Bill" : "Check",
            next: formatDate(item.nextDate),
            status: item.active ? (item.nextDate <= today ? "Due" : "Scheduled") : "Paused",
            amount: formatMoney(item.amount, data.settings.currency),
          }))
        }
        visible={recView === "list" ? recVis.on : undefined}
      />
      <CardContent>
        {items.length === 0 ? (
          <p className="text-sm text-muted-foreground">No recurring items in this company.</p>
        ) : (
          <>
            <ListToolbar
              query={recQuery}
              onQuery={setRecQuery}
              placeholder="Search recurring item…"
              label="Search recurring"
            >
              <ListFilters
                selects={[
                  {
                    label: "Status",
                    value: filter,
                    options: [
                      { value: "all", label: "All" },
                      { value: "due", label: "Due now" },
                    ],
                    onChange: (v) => setFilter(v as typeof filter),
                  },
                  {
                    label: "Kind",
                    value: kindFilter,
                    options: [
                      { value: "all", label: "All kinds" },
                      { value: "bill", label: "Bill" },
                      { value: "check", label: "Check" },
                    ],
                    onChange: (v) => setKindFilter(v as typeof kindFilter),
                  },
                ]}
                sortValue={`${sort.key}:${sort.dir}`}
                sortOptions={[
                  { value: "next:asc", label: "Next due · earliest" },
                  { value: "next:desc", label: "Next due · latest" },
                  { value: "name:asc", label: "Name (A–Z)" },
                  { value: "amount:desc", label: "Amount high–low" },
                ]}
                onSort={(v) => applySortValue(sort.set, v)}
                onClear={() => {
                  setFilter("all");
                  setKindFilter("all");
                  setRecQuery("");
                }}
              />
              <ListViewMenu
                layout={recView}
                onLayout={setRecView}
                hiddenCount={recView === "list" ? recVis.hiddenCount : undefined}
                extra={recView === "list" ? viewColumnExtra(recChips, recVis) : undefined}
                onFitAll={recView === "list" ? fitAll : undefined}
                onResetWidths={recView === "list" ? cols.resetWidths : undefined}
              />
            </ListToolbar>
            {sort.sorted.length === 0 ? (
              <p className="rounded-2xl border border-border px-4 py-8 text-center text-sm text-muted-foreground">
                Nothing matches these filters.
              </p>
            ) : recView === "grid" ? (
              <CardGrid
                items={sort.sorted}
                empty="Nothing matches these filters."
                getId={(item) => item.id}
              >
                {(item) => {
                  const dueNow = item.active && item.nextDate <= today;
                  return (
                    <div
                      className="item-card flex h-full flex-col justify-between gap-2.5 rounded-2xl border border-border/80 bg-card p-3.5 elevation"
                      onContextMenu={(e) => openRecMenu(e, item)}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-medium">{item.name}</p>
                          <p className="mt-0.5 text-xs text-muted-foreground tabular-nums">
                            {item.kind === "bill" ? "Bill" : "Check"} · Next{" "}
                            {formatDate(item.nextDate)}
                          </p>
                        </div>
                        <div
                          className="flex shrink-0 items-center gap-1"
                          onClick={stopOpen}
                          onPointerDown={stopOpen}
                        >
                          {renderRecStatusBadge(item)}
                          <CardMoreButton
                            onMenu={(e) => openRecMenu(e, item)}
                            label={`Actions for ${item.name}`}
                          />
                        </div>
                      </div>
                      <div className="flex items-center justify-between gap-2 border-t border-border/60 pt-2 text-sm font-medium tabular-nums">
                        <Money amount={item.amount} currency={data.settings.currency} />
                        <div onClick={stopOpen} onPointerDown={stopOpen}>
                          <RowActions
                            primary={
                              <Button
                                size="row"
                                disabled={!item.active}
                                variant={dueNow ? "default" : "outline"}
                                onClick={() => handlePostRec(item)}
                              >
                                Post
                              </Button>
                            }
                            primaryAsItem={
                              item.active
                                ? { label: "Post", onSelect: () => handlePostRec(item) }
                                : undefined
                            }
                            items={[
                              { label: "Edit", onSelect: () => openRecDialog(item) },
                              {
                                label: "Remove",
                                onSelect: () => setDeletingRec(item),
                                danger: true,
                              },
                            ]}
                          />
                        </div>
                      </div>
                    </div>
                  );
                }}
              </CardGrid>
            ) : (
              <>
                <ul className="options-recurring-phone flex flex-col gap-2">
                  {sort.sorted.map((item) => {
                    const dueNow = item.active && item.nextDate <= today;
                    return (
                      <li key={item.id}>
                        <div
                          className="options-recurring-card flex items-start justify-between gap-3 rounded-2xl border border-border bg-card px-3 py-2.5"
                          onContextMenu={(e) => openRecMenu(e, item)}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              <p className="truncate text-sm font-medium">{item.name}</p>
                              {renderRecStatusBadge(item)}
                            </div>
                            <p className="mt-0.5 text-xs text-muted-foreground tabular-nums">
                              {item.kind === "bill" ? "Bill" : "Check"} · Next{" "}
                              {formatDate(item.nextDate)}
                            </p>
                            <p className="mt-1 text-sm tabular-nums">
                              <Money amount={item.amount} currency={data.settings.currency} />
                            </p>
                          </div>
                          <div
                            className="flex shrink-0 items-center gap-1"
                            onClick={stopOpen}
                            onPointerDown={stopOpen}
                          >
                            <Button
                              size="sm"
                              disabled={!item.active}
                              variant={dueNow ? "default" : "outline"}
                              onClick={() => handlePostRec(item)}
                            >
                              Post
                            </Button>
                            <CardMoreButton
                              onMenu={(e) => openRecMenu(e, item)}
                              label={`Actions for ${item.name}`}
                            />
                          </div>
                        </div>
                      </li>
                    );
                  })}
                </ul>
                <ListCard
                  ref={pointer.bindContainer(gridRef)}
                  tabIndex={0}
                  className="options-recurring-desk outline-none"
                  onMouseDown={(e) => {
                    const t = e.target as HTMLElement | null;
                    if (t?.closest("input, textarea, select, button, a, [role='checkbox']")) return;
                    (e.currentTarget as HTMLElement).focus({ preventScroll: true });
                  }}
                >
                  {(() => {
                    const recVisibleCount =
                      1 +
                      (recVis.on.name !== false ? 1 : 0) +
                      (recVis.on.kind !== false ? 1 : 0) +
                      (recVis.on.next !== false ? 1 : 0) +
                      (recVis.on.status !== false ? 1 : 0) +
                      (recVis.on.amount !== false ? 1 : 0);
                    return (
                      <table
                        ref={cols.tableRef}
                        className="text-sm"
                        style={listTableStyle(
                          visibleTableWidth(cols.widths, { ...recVis.on, actions: true }),
                        )}
                      >
                        <colgroup>
                          {(Object.keys(REC_COLS) as Array<keyof typeof REC_COLS>)
                            .filter((id) => id === "actions" || recVis.on[id] !== false)
                            .map((id) => (
                              <col
                                key={id}
                                className={listColClass(id)}
                                style={listColWidthStyle(id, cols.widths[id], true)}
                                data-col={id}
                              />
                            ))}
                        </colgroup>
                        <thead>
                          <tr className="border-b border-border text-muted-foreground">
                            {recVis.on.name !== false ? (
                              <SortHeader
                                label="Name"
                                column="name"
                                sortKey={sort.key}
                                dir={sort.dir}
                                onToggle={sort.toggle}
                                width={cols.widths.name}
                                onWidth={(n) => cols.setWidth("name", n)}
                                onFit={() => fit("name", "Name")}
                                align={colAligns.aligns.name ?? "center"}
                                onAlign={(a) => colAligns.setAlign("name", a)}
                                fill
                              />
                            ) : null}
                            {recVis.on.kind !== false ? (
                              <SortHeader
                                label="Kind"
                                column="kind"
                                sortKey={sort.key}
                                dir={sort.dir}
                                onToggle={sort.toggle}
                                width={cols.widths.kind}
                                onWidth={(n) => cols.setWidth("kind", n)}
                                onFit={() => fit("kind", "Kind")}
                                align={colAligns.aligns.kind ?? "center"}
                                onAlign={(a) => colAligns.setAlign("kind", a)}
                              />
                            ) : null}
                            {recVis.on.next !== false ? (
                              <SortHeader
                                label="Next"
                                column="next"
                                sortKey={sort.key}
                                dir={sort.dir}
                                onToggle={sort.toggle}
                                width={cols.widths.next}
                                onWidth={(n) => cols.setWidth("next", n)}
                                onFit={() => fit("next", "Next")}
                                align={colAligns.aligns.next ?? "center"}
                                onAlign={(a) => colAligns.setAlign("next", a)}
                              />
                            ) : null}
                            {recVis.on.status !== false ? (
                              <SortHeader
                                label="Status"
                                column="status"
                                sortKey={sort.key}
                                dir={sort.dir}
                                onToggle={sort.toggle}
                                width={cols.widths.status}
                                onWidth={(n) => cols.setWidth("status", n)}
                                onFit={() => fit("status", "Status")}
                                align={colAligns.aligns.status ?? "center"}
                                onAlign={(a) => colAligns.setAlign("status", a)}
                              />
                            ) : null}
                            {recVis.on.amount !== false ? (
                              <SortHeader
                                label="Amount"
                                column="amount"
                                sortKey={sort.key}
                                dir={sort.dir}
                                onToggle={sort.toggle}
                                width={cols.widths.amount}
                                onWidth={(n) => cols.setWidth("amount", n)}
                                onFit={() => fit("amount", "Amount")}
                                align={colAligns.aligns.amount ?? "center"}
                                onAlign={(a) => colAligns.setAlign("amount", a)}
                              />
                            ) : null}
                            <ActionsHeader
                              width={cols.widths.actions}
                              onWidth={(n) => cols.setWidth("actions", n)}
                              onFit={() => fit("actions", "Actions")}
                            />
                          </tr>
                        </thead>
                        <tbody>
                          <>
                            <VirtPad height={listVirt.padTop} colSpan={recVisibleCount} />
                            {listVirt.items.map((v) => {
                              const item = sort.sorted[v.index];
                              if (!item) return null;
                              const dueNow = item.active && item.nextDate <= today;
                              return (
                                <tr
                                  key={item.id}
                                  className="border-b border-border/70 last:border-0"
                                  data-focused={pointer.activeId === item.id ? "true" : undefined}
                                  data-row-id={item.id}
                                  aria-current={pointer.activeId === item.id ? "true" : undefined}
                                  onClick={() => pointer.setActiveId(item.id)}
                                  onDoubleClick={() => openRecDialog(item)}
                                  onContextMenu={(e) => {
                                    pointer.setActiveId(item.id);
                                    openRecMenu(e, item);
                                  }}
                                >
                                  {recVis.on.name !== false ? (
                                    <td
                                      className={cn(
                                        "px-4 py-2 font-medium",
                                        alignClass(colAligns.aligns.name ?? "center"),
                                      )}
                                      data-col="name"
                                      data-align={colAligns.aligns.name ?? "center"}
                                    >
                                      {item.name}
                                    </td>
                                  ) : null}
                                  {recVis.on.kind !== false ? (
                                    <td
                                      className={cn(
                                        "px-4 py-2 text-muted-foreground",
                                        alignClass(colAligns.aligns.kind ?? "center"),
                                      )}
                                      data-col="kind"
                                      data-align={colAligns.aligns.kind ?? "center"}
                                    >
                                      {item.kind === "bill" ? "Bill" : "Check"}
                                    </td>
                                  ) : null}
                                  {recVis.on.next !== false ? (
                                    <td
                                      className={cn(
                                        "px-4 py-2 whitespace-nowrap tabular-nums",
                                        alignClass(colAligns.aligns.next ?? "center"),
                                      )}
                                      data-col="next"
                                      data-align={colAligns.aligns.next ?? "center"}
                                    >
                                      {formatDate(item.nextDate)}
                                    </td>
                                  ) : null}
                                  {recVis.on.status !== false ? (
                                    <td
                                      className={cn(
                                        "px-4 py-2",
                                        alignClass(colAligns.aligns.status ?? "center"),
                                      )}
                                      data-col="status"
                                      data-align={colAligns.aligns.status ?? "center"}
                                    >
                                      {renderRecStatusBadge(item)}
                                    </td>
                                  ) : null}
                                  {recVis.on.amount !== false ? (
                                    <td
                                      className={cn(
                                        "px-4 py-2 whitespace-nowrap tabular-nums",
                                        alignClass(colAligns.aligns.amount ?? "center"),
                                      )}
                                      data-col="amount"
                                      data-align={colAligns.aligns.amount ?? "center"}
                                    >
                                      <Money
                                        amount={item.amount}
                                        currency={data.settings.currency}
                                      />
                                    </td>
                                  ) : null}
                                  <td
                                    className="col-actions px-4 py-2"
                                    data-col="actions"
                                    onClick={stopOpen}
                                    onDoubleClick={stopOpen}
                                    onPointerDown={stopOpen}
                                  >
                                    <RowActions
                                      primary={
                                        <Button
                                          size="row"
                                          disabled={!item.active}
                                          variant={dueNow ? "default" : "outline"}
                                          onClick={() => handlePostRec(item)}
                                        >
                                          Post
                                        </Button>
                                      }
                                      primaryAsItem={
                                        item.active
                                          ? { label: "Post", onSelect: () => handlePostRec(item) }
                                          : undefined
                                      }
                                      items={[
                                        { label: "Edit", onSelect: () => openRecDialog(item) },
                                        {
                                          label: "Remove",
                                          onSelect: () => setDeletingRec(item),
                                          danger: true,
                                        },
                                      ]}
                                    />
                                  </td>
                                </tr>
                              );
                            })}
                            <VirtPad height={listVirt.padBottom} colSpan={recVisibleCount} />
                          </>
                        </tbody>
                      </table>
                    );
                  })()}
                </ListCard>
              </>
            )}
          </>
        )}
        {due.length > 0 ? (
          <p className="mt-3 text-sm text-muted-foreground">{due.length} due on or before today.</p>
        ) : null}
      </CardContent>
      <Dialog
        open={Boolean(editingRec)}
        onOpenChange={(v) => {
          if (!v) setEditingRec(null);
        }}
      >
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>
              {editingRec === "new" ? "Add recurring schedule" : "Edit recurring schedule"}
            </DialogTitle>
            <DialogDescription>
              Schedule a monthly check or vendor bill. Posting writes a live entry and advances the
              next due date.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-3 py-1 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <Field label="Name">
                <Input
                  value={recName}
                  onChange={(e) => setRecName(e.target.value)}
                  placeholder="Monthly office rent"
                />
              </Field>
            </div>
            <Field label="Document kind">
              <Select value={recKind} onValueChange={(v) => setRecKind(v as "check" | "bill")}>
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="check">Check (paid from bank)</SelectItem>
                  <SelectItem value="bill">Bill (accounts payable)</SelectItem>
                </SelectContent>
              </Select>
            </Field>
            <Field label={`Amount (${data.settings.currency})`}>
              <Input
                value={recAmount}
                onChange={(e) => setRecAmount(e.target.value)}
                inputMode="decimal"
                placeholder="0.00"
              />
            </Field>
            {recKind === "check" ? (
              <Field label="Bank account">
                <BankCombo valueId={recBankId} onChoose={(id) => setRecBankId(id)} />
              </Field>
            ) : null}
            <div className={recKind === "bill" ? "sm:col-span-2" : undefined}>
              <Field label="Expense / category account">
                <AccountCombo
                  valueId={recAccountId}
                  type={["expense", "asset", "liability", "equity"]}
                  onChoose={(id) => setRecAccountId(id)}
                />
              </Field>
            </div>
            {data.settings.taxEnabled || Number(recTaxRate) > 0 ? (
              <div className="sm:col-span-2">
                <Field label="Tax % (optional — included in total)">
                  <Input
                    value={recTaxRate}
                    onChange={(e) => setRecTaxRate(e.target.value)}
                    inputMode="decimal"
                    placeholder="0"
                  />
                </Field>
              </div>
            ) : null}
            <div className="sm:col-span-2">
              <Field label={recKind === "bill" ? "Vendor" : "Vendor / payee (optional)"}>
                <PartyCombo
                  items={realVendors.map((v) => ({ id: v.id, name: v.name }))}
                  valueId={recVendorId}
                  valueName={realVendors.find((v) => v.id === recVendorId)?.name ?? ""}
                  placeholder="Choose or add vendor"
                  onChoose={(id) => setRecVendorId(id)}
                  onCreate={(name) => {
                    const id = newId();
                    addVendor({ ...EMPTY_VENDOR, id, name });
                    return { id, name };
                  }}
                />
              </Field>
            </div>
            <Field label="Next scheduled date">
              <DateInput value={recNextDate} onChange={setRecNextDate} />
            </Field>
            <Field label="Day of month (1–31)">
              <Input
                type="number"
                min={1}
                max={31}
                value={recDay}
                onChange={(e) => setRecDay(e.target.value)}
              />
              <p className="mt-1 text-[11px] text-muted-foreground">
                Days 29–31 use the last day of shorter months (Feb 28, or Feb 29 in leap years).
              </p>
            </Field>
            <div className="sm:col-span-2">
              <Field label="Memo">
                <Input
                  value={recMemo}
                  onChange={(e) => setRecMemo(e.target.value)}
                  placeholder="Optional memo"
                />
              </Field>
            </div>
            <label className="sm:col-span-2 flex items-center justify-between gap-3 rounded-xl border border-border/70 px-3 py-2 text-sm cursor-pointer">
              <span>Active schedule</span>
              <Switch checked={recActive} onCheckedChange={setRecActive} />
            </label>
          </div>
          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" onClick={() => setEditingRec(null)}>
              Cancel
            </Button>
            <Button type="button" onClick={saveRecDialog}>
              {editingRec === "new" ? "Add recurring" : "Save changes"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <ConfirmDelete
        open={Boolean(deletingRec)}
        title="Remove recurring item?"
        body={
          deletingRec
            ? `Stops recurring schedule for ${deletingRec.name}. Already posted checks or bills stay on the books.`
            : ""
        }
        confirmLabel="Remove"
        onClose={() => setDeletingRec(null)}
        onConfirm={() => {
          if (!deletingRec) return;
          removeRecurring(deletingRec.id);
          toast.success(`Removed ${deletingRec.name}.`);
          setDeletingRec(null);
        }}
      />
    </Card>
  );
}

const REC_COLS = {
  name: 200,
  kind: 96,
  next: 124,
  status: 112,
  amount: 128,
  actions: 164,
} as const;
