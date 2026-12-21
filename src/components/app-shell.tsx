import type { ReactNode } from "react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link, useNavigate, useRouterState } from "@tanstack/react-router";
import { OPEN_FIND_EVENT, useContextMenu, type ContextMenuEntry } from "./context-menu-provider";
import {
  Banknote,
  BookMarked,
  BookOpen,
  Building2,
  CalendarDays,
  CalendarRange,
  FileSpreadsheet,
  Handshake,
  HelpCircle,
  IdCard,
  LayoutDashboard,
  Lock,
  Menu,
  MoreHorizontal,
  NotebookPen,
  PanelLeftClose,
  PanelLeftOpen,
  Receipt,
  Redo2,
  Scale,
  ScrollText,
  Settings,
  Undo2,
  Users,
} from "lucide-react";
import { toast, Toaster } from "sonner";
import { Button } from "@/components/ui/button";
import { Tip, TooltipProvider } from "@/components/ui/tooltip";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Sheet, SheetContent, SheetTrigger } from "@/components/ui/sheet";
import { useShallow } from "zustand/react/shallow";
import { bootBooks, EMPTY_BOOKS, useFinanceStore } from "@/lib/finance/store";
import { flushPendingPersistence, hasPendingPersistence } from "@/lib/finance/storage";
import { hasNativeWritesSinceCheckpoint, nativeCheckpointDb } from "@/lib/finance/native-db";
import { isTauriRuntime } from "@/lib/runtime";
import { cn } from "@/lib/utils";
import { CompanySwitcher } from "./company-switcher";
import { ExportMenu, ExportMorePanel } from "./export-menu";
import { FindButton, FindTransaction } from "./find-transaction";
import { RecordSheet } from "./record-sheet";
import { PrintStage } from "./print-preview";
import { AppMark, ProwtegeMascot } from "./app-mark";
import { ThemeToggle } from "./theme-toggle";
import { DisplayZoomHeaderControl } from "./ui-zoom-controls";
import { applyTheme, useTheme } from "@/lib/theme";
import { applyStickyHeaderAttr, readStickyHeader } from "@/lib/list-prefs";
import { PERIOD_BAR_ROUTES } from "@/lib/period-store";
import { APP_VERSION_LABEL } from "@/lib/version";
import { isTypingTarget, redoShortcutLabel, undoShortcutLabel } from "@/lib/hotkey";
import { AppTutorial, openTutorial } from "./app-tutorial";
import { GlobalPeriodBar } from "./global-period-bar";
import {
  DesktopStatusBar,
  InlineProgressTrack,
  MobileStatusPill,
  TopProgressBar,
} from "./status-bar";
import { usePersistStatus } from "@/lib/finance/persist-status";

const NAV = [
  {
    label: "Treasury",
    items: [
      { to: "/", label: "Desk", icon: LayoutDashboard },
      { to: "/register", label: "Register", icon: BookMarked },
      { to: "/calendar", label: "Calendar", icon: CalendarDays },
      { to: "/banks", label: "Banks", icon: Building2 },
      { to: "/reconcile", label: "Reconcile", icon: Scale },
      { to: "/receipts", label: "Receipts", icon: Banknote },
      { to: "/checks", label: "Checks", icon: NotebookPen },
    ],
  },
  {
    label: "Receivables",
    items: [
      { to: "/customers", label: "Customers", icon: Users },
      { to: "/invoices", label: "Invoices", icon: Receipt },
    ],
  },
  {
    label: "Payables",
    items: [
      { to: "/vendors", label: "Vendors", icon: Handshake },
      { to: "/bills", label: "Bills", icon: ScrollText },
    ],
  },
  {
    label: "People",
    items: [{ to: "/employees", label: "Employees", icon: IdCard }],
  },
  {
    label: "Planning",
    items: [{ to: "/forecast", label: "Forecast", icon: CalendarRange }],
  },
  {
    label: "Books",
    items: [
      { to: "/ledger", label: "Ledger", icon: BookOpen },
      { to: "/reports", label: "Reports", icon: FileSpreadsheet },
      { to: "/close", label: "Close", icon: Lock },
    ],
  },
];

const SIDEBAR_KEY = "prowtege-sidebar";
const LEGACY_SIDEBAR_KEY = "finance-manager-sidebar";

function readRail() {
  try {
    return (
      (localStorage.getItem(SIDEBAR_KEY) ?? localStorage.getItem(LEGACY_SIDEBAR_KEY)) === "rail"
    );
  } catch {
    return false;
  }
}

function NavLinks({
  rail,
  onNavigate,
  onToggleRail,
  embedded = true,
}: {
  rail?: boolean;
  onNavigate?: () => void;
  onToggleRail?: () => void;
  embedded?: boolean;
}) {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const navigate = useNavigate();
  const { openMenu } = useContextMenu();
  const navRef = useRef<HTMLElement>(null);
  const [scrollCue, setScrollCue] = useState({ top: false, bottom: false });

  useEffect(() => {
    const el = navRef.current;
    if (!el || !embedded) return;
    const sync = () => {
      const top = el.scrollTop > 4;
      const bottom = el.scrollHeight - el.clientHeight - el.scrollTop > 4;
      setScrollCue((prev) => (prev.top === top && prev.bottom === bottom ? prev : { top, bottom }));
    };
    sync();
    el.addEventListener("scroll", sync, { passive: true });
    window.addEventListener("resize", sync);
    return () => {
      el.removeEventListener("scroll", sync);
      window.removeEventListener("resize", sync);
    };
  }, [embedded, rail, pathname]);

  return (
    <nav
      ref={navRef}
      data-scroll-top={scrollCue.top ? "true" : undefined}
      data-scroll-bottom={scrollCue.bottom ? "true" : undefined}
      className={cn(
        "flex flex-col gap-5 py-3 md:gap-2.5 md:py-2",
        embedded ? "sidebar-scroll min-h-0 flex-1" : "shrink-0",
        rail ? "px-2" : "px-3 md:px-2.5",
      )}
    >
      {NAV.map((group) => (
        <div key={group.label} className="flex flex-col gap-1 md:gap-0.5">
          {rail ? null : (
            <p className="px-3 pb-1 text-xs font-medium tracking-widest text-muted-foreground uppercase md:px-2.5 md:pb-0.5 md:text-[10px]">
              {group.label}
            </p>
          )}
          {group.items.map((item) => {
            const active = item.to === "/" ? pathname === "/" : pathname.startsWith(item.to);
            const Icon = item.icon;
            const node = (
              <Link
                key={item.to}
                to={item.to}
                onClick={onNavigate}
                onContextMenu={(e) => {
                  const items: ContextMenuEntry[] = [
                    {
                      label: `Open ${item.label}`,
                      onSelect: () => {
                        onNavigate?.();
                        void navigate({ to: item.to });
                      },
                    },
                    ...(onToggleRail
                      ? [
                          "separator" as const,
                          {
                            label: rail ? "Expand sidebar" : "Collapse sidebar",
                            onSelect: onToggleRail,
                          },
                        ]
                      : []),
                  ];
                  openMenu(e, items);
                }}
                className={cn(
                  "flex min-h-11 items-center rounded-xl text-sm md:min-h-8 md:rounded-lg md:py-1 md:text-[13px]",
                  rail ? "size-11 justify-center md:size-9" : "gap-3 px-3 md:gap-2.5 md:px-2.5",
                  active
                    ? "bg-primary text-primary-foreground font-medium shadow-xs"
                    : "text-muted-foreground hover:bg-accent hover:text-foreground",
                )}
                aria-current={active ? "page" : undefined}
              >
                <Icon className="size-4 shrink-0" />
                {rail ? null : item.label}
              </Link>
            );
            return rail ? (
              <Tip key={item.to} label={item.label} side="right">
                {node}
              </Tip>
            ) : (
              node
            );
          })}
        </div>
      ))}
    </nav>
  );
}

function SidebarBody({
  rail,
  onToggleRail,
  onNavigate,
}: {
  rail?: boolean;
  onToggleRail?: () => void;
  onNavigate?: () => void;
}) {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div
        className={cn(
          "app-sidebar-brand flex items-center gap-2 px-3 py-3.5 md:py-2.5",
          rail && "justify-center px-2",
        )}
      >
        <AppMark className="size-9 md:size-8" title="Prowtege" />
        {rail ? null : (
          <div className="min-w-0">
            <p className="font-display text-sm font-medium leading-tight">Prowtege</p>
            <p className="text-[11px] text-muted-foreground">{APP_VERSION_LABEL}</p>
          </div>
        )}
      </div>
      <NavLinks rail={rail} onNavigate={onNavigate} onToggleRail={onToggleRail} />
      <div
        className={cn(
          "app-sidebar-footer mt-auto flex shrink-0 flex-col gap-1 border-t border-border py-3 md:gap-0.5 md:py-2",
          rail ? "px-2" : "px-3 md:px-2.5",
        )}
      >
        {onToggleRail ? (
          <button
            type="button"
            onClick={onToggleRail}
            className={cn(
              "flex min-h-11 items-center rounded-xl text-sm text-muted-foreground hover:bg-accent hover:text-foreground md:min-h-8 md:rounded-lg md:py-1 md:text-[13px]",
              rail ? "size-11 justify-center md:size-9" : "gap-3 px-3 md:gap-2.5 md:px-2.5",
            )}
            aria-label={rail ? "Expand menu" : "Collapse menu"}
          >
            {rail ? <PanelLeftOpen className="size-4" /> : <PanelLeftClose className="size-4" />}
            {rail ? null : "Collapse"}
          </button>
        ) : null}
        <Link
          to="/settings"
          aria-label="Options"
          aria-current={pathname.startsWith("/settings") ? "page" : undefined}
          onClick={onNavigate}
          className={cn(
            "flex min-h-11 items-center rounded-xl text-sm md:min-h-8 md:rounded-lg md:py-1 md:text-[13px]",
            rail ? "size-11 justify-center md:size-9" : "gap-3 px-3 md:gap-2.5 md:px-2.5",
            pathname.startsWith("/settings")
              ? "bg-primary text-primary-foreground font-medium shadow-xs"
              : "text-muted-foreground hover:bg-accent hover:text-foreground",
          )}
        >
          <Settings className="size-4 shrink-0" />
          {rail ? null : "Options"}
        </Link>
      </div>
    </div>
  );
}

function markTauriAndroid() {
  try {
    const ua = navigator.userAgent || "";
    const tauri = Boolean(
      (window as any).__TAURI_INTERNALS__ || (window as any).__TAURI__ || /Tauri/i.test(ua),
    );
    const android = /Android/i.test(ua);
    document.documentElement.classList.toggle("tauri-android", tauri && android);
  } catch {
    /* ignore */
  }
}

function ThemeSync() {
  useEffect(() => {
    markTauriAndroid();
  }, []);
  const { theme, resolved } = useTheme();
  useLayoutEffect(() => {
    applyTheme(theme);
    applyStickyHeaderAttr(readStickyHeader());
  }, [theme, resolved]);
  return null;
}

let tauriCloseInstalled = false;

function installTauriCloseGuard() {
  if (tauriCloseInstalled || !isTauriRuntime()) return;
  tauriCloseInstalled = true;
  void (async () => {
    try {
      const { getCurrentWindow } = await import("@tauri-apps/api/window");
      const win = getCurrentWindow();
      let destroying = false;
      let hasForceClosePrompted = false;
      await win.onCloseRequested(async (event) => {
        const needsFlush = hasPendingPersistence();
        const needsCheckpoint = hasNativeWritesSinceCheckpoint();
        // Nothing queued and no uncheckpointed WAL writes: let the OS close immediately.
        if (destroying || (!needsFlush && !needsCheckpoint)) return;
        event.preventDefault();
        destroying = true;
        let timedOut = false;
        await Promise.race([
          (async () => {
            if (needsFlush) await flushPendingPersistence();
            if (needsFlush || needsCheckpoint) await nativeCheckpointDb();
          })(),
          new Promise<void>((resolve) =>
            window.setTimeout(() => {
              timedOut = true;
              resolve();
            }, 3500),
          ),
        ]).catch(() => undefined);
        const persistFailed = timedOut || usePersistStatus.getState().phase === "error";
        if (persistFailed && !hasForceClosePrompted) {
          hasForceClosePrompted = true;
          toast.error(
            "Last save could not finish — export a backup or click Close again to exit anyway.",
          );
          destroying = false;
          return;
        }
        try {
          await win.destroy();
        } catch {
          destroying = false;
        }
      });
    } catch {
      tauriCloseInstalled = false;
    }
  })();
}

function BootSplash() {
  const bootLabel = usePersistStatus((s) => s.busyLabel);
  const bootProgress = usePersistStatus((s) => s.progress);
  return (
    <div className="app-zoom-root app-shell-loading flex h-dvh flex-col items-center justify-center gap-3 bg-background px-6 text-foreground">
      <ThemeSync />
      <ProwtegeMascot className="h-16 w-16" animated title="Prowtege" />
      <div className="flex flex-col items-center text-center">
        <p className="font-display text-base font-medium tracking-tight">Prowtege</p>
        <p className="mt-1 text-sm text-muted-foreground">{bootLabel || "Opening the books…"}</p>
        <InlineProgressTrack progress={bootProgress} className="mt-3 h-1.5 w-40" />
      </div>
    </div>
  );
}

export function AppShell({
  title,
  description,
  actions,
  align = "start",
  compact = false,
  wide = false,
  children,
}: {
  title: string;
  description?: string;
  actions?: ReactNode;
  align?: "start" | "center";
  compact?: boolean;
  wide?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [findOpen, setFindOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [moreView, setMoreView] = useState<"main" | "export">("main");
  const [rail, setRail] = useState(false);
  const hydrated = useFinanceStore((s) => s.hydrated);
  const { registerFontSize, allowEditClosedPeriods, closedThrough } = useFinanceStore(
    useShallow((s) => {
      const set = (s.companies[s.activeCompanyId] ?? EMPTY_BOOKS).settings;
      return {
        registerFontSize: set.registerFontSize ?? 12,
        allowEditClosedPeriods: Boolean(set.allowEditClosedPeriods),
        closedThrough: set.closedThrough ?? "",
      };
    }),
  );
  const { resolved, setTheme } = useTheme();
  const canUndo = useFinanceStore((s) => (s.undoStack?.length ?? 0) > 0);
  const canRedo = useFinanceStore((s) => (s.redoStack?.length ?? 0) > 0);
  const undoPeek = useFinanceStore((s) => s.undoStack?.at(-1)?.label ?? "");
  const redoPeek = useFinanceStore((s) => s.redoStack?.at(-1)?.label ?? "");
  const [undoChord, setUndoChord] = useState("Ctrl+Z");
  const [redoChord, setRedoChord] = useState("Ctrl+Y");

  useLayoutEffect(() => {
    setRail(readRail());
  }, []);

  useLayoutEffect(() => {
    const px = `${Math.min(18, Math.max(10, registerFontSize))}px`;
    document.documentElement.style.setProperty("--list-type", px);
    document.documentElement.style.setProperty("--register-font", px);
  }, [registerFontSize]);

  useEffect(() => {
    void bootBooks();
  }, []);

  useEffect(() => {
    installTauriCloseGuard();
  }, []);

  useEffect(() => {
    setUndoChord(undoShortcutLabel());
    setRedoChord(redoShortcutLabel());
  }, []);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const hasDialog = Boolean(document.querySelector("[role='dialog']"));
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        if (hasDialog) return;
        e.preventDefault();
        setFindOpen(true);
        return;
      }
      if (!(e.metaKey || e.ctrlKey) || e.altKey) return;
      if (hasDialog || isTypingTarget(e.target)) return;
      const key = e.key.toLowerCase();
      if (key === "z" && !e.shiftKey) {
        e.preventDefault();
        const undone = useFinanceStore.getState().undo();
        if (undone) toast.success(`Undid: ${undone}`);
        return;
      }
      if (key === "y" || (key === "z" && e.shiftKey)) {
        e.preventDefault();
        const redone = useFinanceStore.getState().redo();
        if (redone) toast.success(`Redid: ${redone}`);
      }
    }
    function onOpenFind() {
      setFindOpen(true);
    }
    window.addEventListener("keydown", onKey);
    window.addEventListener(OPEN_FIND_EVENT, onOpenFind);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener(OPEN_FIND_EVENT, onOpenFind);
    };
  }, []);

  function toggleRail() {
    setRail((on) => {
      const next = !on;
      try {
        localStorage.setItem(SIDEBAR_KEY, next ? "rail" : "full");
        localStorage.removeItem(LEGACY_SIDEBAR_KEY);
      } catch {
        /* private mode */
      }
      return next;
    });
  }

  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const showPeriodBar = PERIOD_BAR_ROUTES.has(pathname);

  if (!hydrated) {
    return <BootSplash />;
  }

  return (
    <TooltipProvider delayDuration={400} skipDelayDuration={0}>
      <div className="app-zoom-root flex h-dvh min-h-0 min-w-0 overflow-hidden bg-background text-foreground">
        <a href="#main-content" className="skip-link">
          Skip to main content
        </a>
        <ThemeSync />
        <aside
          className={cn(
            "app-sidebar no-print hidden h-full shrink-0 flex-col overflow-hidden border-r border-border bg-sidebar md:flex",
            rail ? "w-16" : "w-60",
          )}
        >
          <SidebarBody rail={rail} onToggleRail={toggleRail} />
        </aside>

        <div className="app-workspace flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          <TopProgressBar />
          <header className="app-header-bar no-print min-w-0 shrink-0">
            <div className="app-header-inner flex items-center gap-1.5 px-2.5 py-1.5 sm:gap-3 sm:px-3 sm:py-2 md:px-8 md:py-3">
              <Sheet open={open} onOpenChange={setOpen}>
                <SheetTrigger asChild>
                  <Button
                    variant="outline"
                    size="icon"
                    className="size-11 shrink-0 md:hidden"
                    aria-label="Open menu"
                  >
                    <Menu />
                  </Button>
                </SheetTrigger>
                <SheetContent side="left" className="sheet-nav w-[min(18rem,100%)]">
                  <SidebarBody rail={false} onNavigate={() => setOpen(false)} />
                </SheetContent>
              </Sheet>
              <div className="app-header-company min-w-0 flex-1">
                <CompanySwitcher className="w-full rounded-xl border border-border bg-muted/50" />
              </div>
              <div className="app-header-actions flex shrink-0 items-center gap-1 sm:gap-2">
                <div className="flex">
                  <Tip
                    label={undoPeek ? `Undo: ${undoPeek} (${undoChord})` : `Undo (${undoChord})`}
                  >
                    <span className="inline-flex">
                      <Button
                        variant="outline"
                        size="icon"
                        className="size-11 rounded-r-none"
                        disabled={!canUndo}
                        aria-label={
                          undoPeek ? `Undo: ${undoPeek} (${undoChord})` : `Undo ${undoChord}`
                        }
                        onClick={() => {
                          const undone = useFinanceStore.getState().undo();
                          if (undone) toast.success(`Undid: ${undone}`);
                        }}
                      >
                        <Undo2 />
                      </Button>
                    </span>
                  </Tip>
                  <Tip
                    label={redoPeek ? `Redo: ${redoPeek} (${redoChord})` : `Redo (${redoChord})`}
                  >
                    <span className="inline-flex">
                      <Button
                        variant="outline"
                        size="icon"
                        className="size-11 -ml-px rounded-l-none"
                        disabled={!canRedo}
                        aria-label={
                          redoPeek ? `Redo: ${redoPeek} (${redoChord})` : `Redo ${redoChord}`
                        }
                        onClick={() => {
                          const redone = useFinanceStore.getState().redo();
                          if (redone) toast.success(`Redid: ${redone}`);
                        }}
                      >
                        <Redo2 />
                      </Button>
                    </span>
                  </Tip>
                </div>
                {/* Desktop keeps full chrome; phone folds Find / zoom / theme / export into More */}
                <div className="hidden items-center gap-2 md:flex">
                  {showPeriodBar ? <GlobalPeriodBar variant="header" /> : null}
                  <FindButton onClick={() => setFindOpen(true)} />
                  <DisplayZoomHeaderControl />
                  <ThemeToggle compact />
                  <Tip label="Quick tutorial…">
                    <Button
                      type="button"
                      variant="outline"
                      size="icon"
                      className="lg:h-11 lg:w-11"
                      aria-label="Quick tutorial"
                      onClick={() => openTutorial("quick")}
                    >
                      <HelpCircle />
                    </Button>
                  </Tip>
                  <ExportMenu />
                </div>
                <Tip label="More — Find, zoom, export, theme, Options">
                  <Button
                    variant="outline"
                    size="icon"
                    className="size-11 shrink-0 touch-manipulation md:hidden"
                    aria-label="More"
                    onClick={() => {
                      setMoreView("main");
                      setMoreOpen(true);
                    }}
                  >
                    <MoreHorizontal />
                  </Button>
                </Tip>
                <Dialog
                  open={moreOpen}
                  onOpenChange={(open) => {
                    setMoreOpen(open);
                    if (!open) setMoreView("main");
                  }}
                >
                  <DialogContent className="max-w-sm">
                    <DialogHeader>
                      <DialogTitle>{moreView === "export" ? "Export" : "More"}</DialogTitle>
                      <DialogDescription>
                        {moreView === "export"
                          ? "Download spreadsheets (CSV)."
                          : "Find, display zoom, export, theme, and Options."}
                      </DialogDescription>
                    </DialogHeader>
                    {moreView === "export" ? (
                      <div className="grid gap-2">
                        <button
                          type="button"
                          className="flex min-h-11 w-full items-center rounded-xl px-3 text-left text-sm text-muted-foreground hover:bg-muted"
                          onClick={() => setMoreView("main")}
                        >
                          ← Back
                        </button>
                        <ExportMorePanel onDone={() => setMoreOpen(false)} />
                      </div>
                    ) : (
                      <div className="grid gap-1">
                        <button
                          type="button"
                          className="flex min-h-11 w-full items-center rounded-xl px-3 text-left text-sm hover:bg-muted"
                          onClick={() => {
                            setMoreOpen(false);
                            setFindOpen(true);
                          }}
                        >
                          Find transaction
                        </button>
                        <div className="flex min-h-11 items-center justify-between gap-3 rounded-xl px-3">
                          <span className="text-sm">Display zoom</span>
                          <DisplayZoomHeaderControl />
                        </div>
                        <button
                          type="button"
                          className="flex min-h-11 w-full items-center rounded-xl px-3 text-left text-sm hover:bg-muted"
                          onClick={() => setMoreView("export")}
                        >
                          Export spreadsheets…
                        </button>
                        <button
                          type="button"
                          className="flex min-h-11 w-full items-center rounded-xl px-3 text-left text-sm hover:bg-muted"
                          onClick={() => {
                            setTheme(resolved === "dark" ? "light" : "dark");
                            setMoreOpen(false);
                          }}
                        >
                          {resolved === "dark" ? "Switch to light" : "Switch to dark"}
                        </button>
                        <button
                          type="button"
                          className="flex min-h-11 w-full items-center rounded-xl px-3 text-left text-sm hover:bg-muted"
                          onClick={() => {
                            setMoreOpen(false);
                            openTutorial("quick");
                          }}
                        >
                          Quick tutorial…
                        </button>
                        <Link
                          to="/settings"
                          className="flex min-h-11 w-full items-center rounded-xl px-3 text-left text-sm hover:bg-muted"
                          onClick={() => setMoreOpen(false)}
                        >
                          Options (companies, backup, …)
                        </Link>
                      </div>
                    )}
                  </DialogContent>
                </Dialog>
              </div>
            </div>
          </header>
          {showPeriodBar ? <GlobalPeriodBar variant="mobile-strip" /> : null}

          <main
            id="main-content"
            tabIndex={-1}
            data-workspace-scroll
            className={cn(
              "mx-auto w-full min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto px-2.5 py-3 sm:px-4 sm:py-6 md:px-8 md:py-8",
              wide ? "max-w-none" : "max-w-6xl",
            )}
          >
            {allowEditClosedPeriods && closedThrough ? (
              <div className="no-print mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-warning/45 bg-warning/10 px-3.5 py-2 text-xs text-warning">
                <span>
                  Closed-period override active (closed through {closedThrough}) — edits are logged
                  in Audit.
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 px-2.5 text-xs"
                  onClick={() =>
                    useFinanceStore.getState().updateSettings({ allowEditClosedPeriods: false })
                  }
                >
                  Re-lock
                </Button>
              </div>
            ) : null}
            <div
              className={cn(
                "app-page-head no-print flex flex-col gap-3",
                compact ? "mb-3" : "mb-4 sm:mb-6",
                align === "center"
                  ? "items-center text-center"
                  : "items-center text-center sm:flex-row sm:items-end sm:justify-between sm:text-left",
              )}
            >
              <div className="min-w-0 flex-1">
                <h1
                  className={cn(
                    "app-page-title font-display font-medium tracking-tight",
                    compact
                      ? "app-page-title-compact text-xl sm:text-2xl md:text-3xl"
                      : "text-2xl sm:text-3xl md:text-4xl",
                  )}
                >
                  {title}
                </h1>
                {description ? (
                  <p
                    className={cn(
                      "app-page-hint mt-1 text-sm text-muted-foreground",
                      align === "center" ? "mx-auto max-w-2xl" : "mx-auto max-w-2xl sm:mx-0",
                    )}
                  >
                    {description}
                  </p>
                ) : null}
              </div>
              {actions ? (
                <div
                  className={cn(
                    "page-actions justify-center sm:shrink-0",
                    align === "center" ? "sm:justify-center" : "sm:justify-end",
                  )}
                >
                  {actions}
                </div>
              ) : null}
            </div>
            <div className="page-scroll-x min-w-0 max-w-full">{children}</div>
          </main>
          <DesktopStatusBar />
          <MobileStatusPill />
        </div>
        <Toaster
          className="no-print app-toaster"
          position="bottom-center"
          theme={resolved}
          richColors={false}
          closeButton
          offset={{ bottom: "2.25rem" }}
          mobileOffset={{ bottom: "1.1rem" }}
          visibleToasts={3}
          toastOptions={{ duration: 3200 }}
        />
        <RecordSheet />
        <AppTutorial />
        <PrintStage />
        <FindTransaction open={findOpen} onClose={() => setFindOpen(false)} />
      </div>
    </TooltipProvider>
  );
}
