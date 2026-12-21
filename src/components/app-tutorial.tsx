import { useNavigate } from "@tanstack/react-router";
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Compass,
  Maximize2,
  Minimize2,
  Sparkles,
  X,
} from "lucide-react";
import { useCallback, useEffect, useRef, useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export type TutorialMode = "quick" | "full";

type TutorialStep = {
  id: string;
  title: string;
  body: string;
  route: string;
  target?: string;
  actionLabel?: string;
};

const QUICK_STEPS: TutorialStep[] = [
  {
    id: "desk",
    title: "Treasury Desk & Period Bar",
    body: "Start here for Spendable vs In Safekeeping (-SK) bank cash, overdue bills/invoices, the synced Period bar, and the live persistence status bar at the bottom.",
    route: "/",
    target: "period-bar",
    actionLabel: "Go to Desk",
  },
  {
    id: "post",
    title: "Fast 3-Tab + Post Entry",
    body: "In Register, switch per-bank tabs or click + Post (Alt+P) for Out, In, or Transfer entries. Type Payee or Account prefixes and press Tab to autofill, Enter to Save & New, or Ctrl+Enter to Save & Close.",
    route: "/register",
    target: "register-post",
    actionLabel: "Open Register",
  },
  {
    id: "safekeeping",
    title: "Per-Bank Safekeeping (-SK)",
    body: "Give any bank a sibling PDC vault (+ Add -SK, e.g. BDO -> BDO-SK). Receive post-dated checks into -SK, open any bank's Register directly, or use 1-click Deposit to Parent when cleared.",
    route: "/banks",
    target: "banks-add-sk",
    actionLabel: "Open Banks",
  },
  {
    id: "forecast",
    title: "Daily Bank Balances Forecast",
    body: "See every bank's projected daily ending balance for 7–365 days in one matrix (or Grid cards), filter operating vs -SK accounts, and export or print in Single, Scroll, 2-up, or Fit 1 page view.",
    route: "/forecast",
    actionLabel: "Open Forecast",
  },
  {
    id: "find",
    title: "Instant Find & Unified Views",
    body: "Press Ctrl+K (Cmd+K) for SQLite FTS5 search. Every table shares consistent Search, Filters, and View (List / Grid, column toggles, and Auto-fit all); right-click headers to align or double-click to auto-fit.",
    route: "/invoices",
    target: "find-trigger",
    actionLabel: "Open Invoices",
  },
];

const DEEP_DIVE_STEPS: TutorialStep[] = [
  {
    id: "calendar",
    title: "Configurable Cash Calendar",
    body: "Switch between Month, Week, and Agenda views (hide weekends anytime). Click any entry to open or use ... / right-click -> Move to date to reschedule.",
    route: "/calendar",
    target: "calendar-grid",
    actionLabel: "Open Calendar",
  },
  {
    id: "reconcile",
    title: "Bank Reconciliation (Step-by-Step)",
    body: "1) Pick a Bank & Statement date (Beginning pulls from the prior finished statement). 2) Enter your bank's Statement ending balance — or click Fill from Cleared / Match book. 3) Click Tick cleared (or press Space) for cleared deposits/payments and post any bank fee/interest below. 4) When Cleared & Explained differences both reach 0.00, click Finish statement — if blocked, use the live blocker banner next to Finish for one-click unblock actions.",
    route: "/reconcile",
    actionLabel: "Open Reconcile",
  },
  {
    id: "ledger",
    title: "General Ledger & Account Register",
    body: "Inspect Journal entries, Chart of Accounts, or drill into any GL account's running-balance Account Register with Filters, List/Grid views, and CSV/Print exports.",
    route: "/ledger",
    actionLabel: "Open Ledger",
  },
  {
    id: "reports",
    title: "Reports, Tax & Print Preview",
    body: "Explore Aging, Trial Balance, P&L, VAT, Payroll (2026 PH / US / SG / AU / UK modules), and FX. Click Print on any page for Single-page (←/→), Scroll, 2-up spread, or Fit 1 page preview.",
    route: "/reports",
    actionLabel: "Open Reports",
  },
  {
    id: "close",
    title: "Month-End Close & Year Archives",
    body: "Review the close checklist, print the period pack, lock closed months, and archive closed years into portable year files while preserving carry-forward and unreconciled balances.",
    route: "/close",
    actionLabel: "Open Close",
  },
  {
    id: "options",
    title: "2-Pane Options & SQLite WAL",
    body: "Manage companies, modular tax/payroll packs, recurring bills/checks, local JSON backup folders, SQLite WAL compaction & live save telemetry, or replay this Coach Dock anytime.",
    route: "/settings",
    target: "options-nav",
    actionLabel: "Open Options",
  },
];

const FULL_STEPS: TutorialStep[] = [...QUICK_STEPS, ...DEEP_DIVE_STEPS];

export const QUICK_STEP_COUNT = QUICK_STEPS.length;
export const FULL_STEP_COUNT = FULL_STEPS.length;

const SEEN_KEY = "prowtege-tutorial-seen-v1";

type CoachState = {
  open: boolean;
  collapsed: boolean;
  mode: TutorialMode;
  index: number;
};

let coachState: CoachState = { open: false, collapsed: false, mode: "quick", index: 0 };
const listeners = new Set<() => void>();

function setCoachState(updater: CoachState | ((prev: CoachState) => CoachState)): void {
  coachState = typeof updater === "function" ? updater(coachState) : updater;
  listeners.forEach((fn) => fn());
}

function subscribeCoach(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function getCoachSnapshot(): CoachState {
  return coachState;
}

export function hasSeenTutorial(): boolean {
  try {
    return typeof localStorage !== "undefined" && localStorage.getItem(SEEN_KEY) === "1";
  } catch {
    return false;
  }
}

export function markTutorialSeen(): void {
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(SEEN_KEY, "1");
    }
  } catch {
    /* ignore */
  }
}

export function openTutorial(mode: TutorialMode = "quick"): void {
  setCoachState({ open: true, collapsed: false, mode, index: 0 });
}

function clearCoachSpotlight() {
  if (typeof document === "undefined") return;
  document.querySelectorAll<HTMLElement>("[data-coach-active='true']").forEach((el) => {
    el.removeAttribute("data-coach-active");
  });
}

function applyCoachSpotlight(target: string | undefined): () => void {
  clearCoachSpotlight();
  if (!target || typeof document === "undefined") return () => clearCoachSpotlight();

  let cancelled = false;
  let attempts = 0;

  const tryAttach = () => {
    if (cancelled) return;
    const candidates = Array.from(
      document.querySelectorAll<HTMLElement>(`[data-coach="${target}"]`),
    );
    const visible = candidates.find((el) => el.offsetParent !== null) ?? candidates[0];
    if (visible) {
      visible.setAttribute("data-coach-active", "true");
      if (typeof visible.scrollIntoView === "function") {
        visible.scrollIntoView({ block: "nearest", inline: "nearest" });
      }
      return;
    }
    if (attempts < 8) {
      attempts += 1;
      window.setTimeout(tryAttach, 90);
    }
  };

  const raf = window.requestAnimationFrame(tryAttach);
  return () => {
    cancelled = true;
    window.cancelAnimationFrame(raf);
    clearCoachSpotlight();
  };
}

/** Non-blocking floating Coach Dock that stays open across routes and spotlights targets. */
export function AppTutorial() {
  const navigate = useNavigate();
  const { open, collapsed, mode, index } = useSyncExternalStore(
    subscribeCoach,
    getCoachSnapshot,
    getCoachSnapshot,
  );
  const closeRef = useRef<HTMLButtonElement>(null);

  const steps = mode === "full" ? FULL_STEPS : QUICK_STEPS;
  const clampedIndex = Math.min(index, steps.length - 1);
  const step = steps[clampedIndex] ?? steps[0]!;
  const isLastQuick = mode === "quick" && clampedIndex === QUICK_STEPS.length - 1;
  const isLastOverall = clampedIndex === steps.length - 1;

  const closeDock = useCallback(() => {
    markTutorialSeen();
    clearCoachSpotlight();
    setCoachState((prev) => ({ ...prev, open: false, collapsed: false }));
  }, []);

  useEffect(() => {
    if (!open || collapsed) {
      clearCoachSpotlight();
      return;
    }
    return applyCoachSpotlight(step.target);
  }, [open, collapsed, step.id, step.target]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeDock();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, closeDock]);

  if (!open) return null;

  if (collapsed) {
    return (
      <aside
        role="region"
        aria-label="Interactive Coach Dock (minimized)"
        className="coach-dock no-print flex items-center justify-between gap-2 px-3 py-2"
      >
        <button
          type="button"
          className="inline-flex min-w-0 flex-1 items-center gap-2 text-left text-xs font-medium hover:text-primary"
          onClick={() => setCoachState((prev) => ({ ...prev, collapsed: false }))}
        >
          <Sparkles className="size-3.5 shrink-0 text-primary" />
          <span className="truncate">
            Coach · Step {clampedIndex + 1}/{steps.length}: {step.title}
          </span>
        </button>
        <Button
          type="button"
          size="icon"
          variant="ghost"
          data-coach-btn
          className="size-7 shrink-0"
          aria-label="Expand Coach Dock"
          onClick={() => setCoachState((prev) => ({ ...prev, collapsed: false }))}
        >
          <Maximize2 className="size-3.5" />
        </Button>
        <Button
          type="button"
          size="icon"
          variant="ghost"
          data-coach-btn
          className="size-7 shrink-0"
          aria-label="Close Coach Dock"
          onClick={closeDock}
        >
          <X className="size-3.5" />
        </Button>
      </aside>
    );
  }

  return (
    <aside role="region" aria-label="Interactive Coach Dock" className="coach-dock no-print p-4">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-primary">
            <Sparkles className="size-3.5 shrink-0" />
            <span>
              {mode === "quick" ? "Quick Tour" : "Full Guide"} · Step {clampedIndex + 1} of{" "}
              {steps.length}
            </span>
          </div>
          <h2 className="mt-1 text-sm font-semibold leading-snug text-foreground">{step.title}</h2>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <Button
            type="button"
            size="icon"
            variant="ghost"
            data-coach-btn
            className="size-7"
            aria-label="Minimize Coach Dock"
            onClick={() => setCoachState((prev) => ({ ...prev, collapsed: true }))}
          >
            <Minimize2 className="size-3.5" />
          </Button>
          <Button
            ref={closeRef}
            type="button"
            size="icon"
            variant="ghost"
            data-coach-btn
            className="size-7"
            aria-label="Close Coach Dock"
            onClick={closeDock}
          >
            <X className="size-3.5" />
          </Button>
        </div>
      </div>

      <p className="mt-2 text-xs leading-relaxed text-muted-foreground">{step.body}</p>

      <div className="mt-3 flex items-center gap-1" aria-hidden="true">
        {steps.map((s, i) => (
          <span
            key={s.id}
            className={cn(
              "h-1 flex-1 rounded-full transition-colors",
              i <= clampedIndex ? "bg-primary" : "bg-muted",
            )}
          />
        ))}
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={clampedIndex === 0}
            onClick={() =>
              setCoachState((prev) => ({ ...prev, index: Math.max(0, prev.index - 1) }))
            }
          >
            <ArrowLeft className="mr-1 size-3.5" />
            Back
          </Button>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            onClick={() => {
              void navigate({ to: step.route });
              window.setTimeout(() => applyCoachSpotlight(step.target), 120);
            }}
          >
            <Compass className="mr-1 size-3.5" />
            {step.actionLabel ?? "Go there"}
          </Button>
        </div>

        <div className="flex items-center gap-1.5">
          {isLastQuick ? (
            <>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() =>
                  setCoachState((prev) => ({ ...prev, mode: "full", index: QUICK_STEPS.length }))
                }
              >
                Continue: Full Guide
              </Button>
              <Button type="button" size="sm" onClick={closeDock}>
                <CheckCircle2 className="mr-1 size-3.5" />
                Finish
              </Button>
            </>
          ) : isLastOverall ? (
            <Button type="button" size="sm" onClick={closeDock}>
              <CheckCircle2 className="mr-1 size-3.5" />
              Done
            </Button>
          ) : (
            <Button
              type="button"
              size="sm"
              onClick={() =>
                setCoachState((prev) => ({
                  ...prev,
                  index: Math.min(steps.length - 1, prev.index + 1),
                }))
              }
            >
              Next
              <ArrowRight className="ml-1 size-3.5" />
            </Button>
          )}
        </div>
      </div>
    </aside>
  );
}
