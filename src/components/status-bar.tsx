import { Link, useRouterState } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { ProwtegeMascot } from "@/components/app-mark";
import { Tip } from "@/components/ui/tooltip";
import { backupFreshness } from "@/lib/finance/backup-freshness";
import { useBackupFolderName } from "@/lib/finance/backup-folder";
import { usePersistStatus } from "@/lib/finance/persist-status";
import { useFinanceStore } from "@/lib/finance/store";
import { formatGlobalPeriodLabel, PERIOD_BAR_ROUTES, useGlobalPeriod } from "@/lib/period-store";
import { runtimePlatformTag } from "@/lib/runtime";
import { cn } from "@/lib/utils";
import { APP_VERSION_LABEL } from "@/lib/version";

export function useReportViewCount(label: string, count: number) {
  useEffect(() => {
    usePersistStatus.getState().setActiveViewCount(label, count);
    return () => {
      usePersistStatus.getState().setActiveViewCount("", null);
    };
  }, [label, count]);
}

/** Syncs a React transition or async busy flag with the global live status bar & radial spinner. */
export function useSyncBusyStatus(busy: boolean, label: string) {
  useEffect(() => {
    if (!busy) return;
    const store = usePersistStatus.getState();
    store.beginBusy(label);
    return () => {
      store.endBusy();
    };
  }, [busy, label]);
}

/**
 * Compact animated radial progress spinner.
 * Pass `progress` (0–100) for a determinate arc, or omit for an indeterminate live radial sweep.
 */
export function ProgressRadial({
  size = 14,
  progress,
  className,
}: {
  size?: number;
  progress?: number | null;
  className?: string;
}) {
  const r = 5.5;
  const circ = 2 * Math.PI * r;
  const determinate = typeof progress === "number" && Number.isFinite(progress);
  const clamped = determinate ? Math.max(0, Math.min(100, progress)) : 0;
  const dashOffset = determinate ? circ * (1 - clamped / 100) : circ * 0.72;

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 14 14"
      fill="none"
      aria-hidden="true"
      className={cn("shrink-0 text-primary", !determinate && "animate-spin", className)}
    >
      <circle cx="7" cy="7" r={r} stroke="currentColor" strokeOpacity="0.22" strokeWidth="1.75" />
      <circle
        cx="7"
        cy="7"
        r={r}
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeDasharray={circ}
        strokeDashoffset={dashOffset}
        transform="rotate(-90 7 7)"
      />
    </svg>
  );
}

/** Inline linear progress track (determinate % or smooth indeterminate sweep). */
export function InlineProgressTrack({
  progress,
  className,
}: {
  progress?: number | null;
  className?: string;
}) {
  const determinate = typeof progress === "number" && Number.isFinite(progress);
  const clamped = determinate ? Math.max(4, Math.min(100, Math.round(progress))) : null;
  return (
    <div
      className={cn(
        "relative h-1.5 w-20 shrink-0 overflow-hidden rounded-full bg-primary/15",
        className,
      )}
      aria-hidden="true"
    >
      {clamped !== null ? (
        <div
          className="h-full rounded-full bg-primary transition-[width] duration-150 ease-out"
          style={{ width: `${clamped}%` }}
        />
      ) : (
        <div className="status-progress-bar h-full w-2/5 rounded-full bg-primary" />
      )}
    </div>
  );
}

export function TopProgressBar() {
  const navLoading = useRouterState({
    select: (s) => s.status === "pending" || s.isLoading,
  });
  const { phase, busyLabel, saveLabel, progress } = usePersistStatus(
    useShallow((s) => ({
      phase: s.phase,
      busyLabel: s.busyLabel,
      saveLabel: s.saveLabel,
      progress: s.progress,
    })),
  );
  const active =
    navLoading ||
    phase === "booting" ||
    phase === "pending" ||
    phase === "saving" ||
    phase === "busy";
  if (!active) return null;
  const determinate = !navLoading && typeof progress === "number" && Number.isFinite(progress);
  const clamped = determinate ? Math.max(6, Math.min(100, Math.round(progress))) : null;
  return (
    <div
      className="no-print pointer-events-none relative h-[3px] w-full shrink-0 overflow-hidden bg-primary/15"
      role="progressbar"
      aria-valuenow={clamped ?? undefined}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label={
        navLoading
          ? "Loading view"
          : busyLabel || saveLabel || (phase === "saving" ? "Saving changes" : "Loading")
      }
      aria-busy="true"
    >
      {clamped !== null ? (
        <div
          className="h-full rounded-r-full bg-primary transition-[width] duration-150 ease-out"
          style={{ width: `${clamped}%` }}
        />
      ) : (
        <div className="status-progress-bar h-full w-2/5 rounded-full bg-primary" />
      )}
    </div>
  );
}

/**
 * Non-blocking live progress pill with 2-color agent-loading mark:
 * - On mobile: appears whenever work or saving/error is active.
 * - On desktop: appears automatically when an operation exceeds 250ms (or on save error),
 *   showing live elapsed time & progress bar so you always know the app has NOT frozen.
 */
export function MobileStatusPill() {
  const navLoading = useRouterState({
    select: (s) => s.status === "pending" || s.isLoading,
  });
  const { phase, busyLabel, saveLabel, busySince, progress, errorMessage } = usePersistStatus(
    useShallow((s) => ({
      phase: s.phase,
      busyLabel: s.busyLabel,
      saveLabel: s.saveLabel,
      busySince: s.busySince,
      progress: s.progress,
      errorMessage: s.errorMessage,
    })),
  );
  const isBusy =
    navLoading ||
    phase === "booting" ||
    phase === "pending" ||
    phase === "saving" ||
    phase === "busy";
  const isError = phase === "error";
  const [elapsedMs, setElapsedMs] = useState(0);

  useEffect(() => {
    if (!isBusy) {
      setElapsedMs(0);
      return;
    }
    const started = busySince ?? Date.now();
    const tick = () => setElapsedMs(Math.max(0, Date.now() - started));
    tick();
    const id = window.setInterval(tick, 120);
    return () => window.clearInterval(id);
  }, [isBusy, busySince]);

  if (!isBusy && !isError) return null;

  const showOnDesktop = isError || elapsedMs >= 250;
  const pctSuffix =
    typeof progress === "number" && Number.isFinite(progress) ? ` · ${Math.round(progress)}%` : "";
  const elapsedSuffix = elapsedMs >= 1000 ? ` (${(elapsedMs / 1000).toFixed(1)}s)` : "";
  const text = isError
    ? `Save error: ${errorMessage ?? "check backup"}`
    : navLoading
      ? `Loading view…${elapsedSuffix}`
      : phase === "saving"
        ? `${saveLabel || "Saving…"}${pctSuffix}${elapsedSuffix}`
        : phase === "pending"
          ? `${saveLabel || "Pending save…"}`
          : `${busyLabel || "Working…"}${pctSuffix}${elapsedSuffix}`;

  return (
    <div
      role="status"
      aria-live="polite"
      className={cn(
        "no-print fixed bottom-[calc(env(safe-area-inset-bottom,0px)+4.5rem)] left-1/2 z-40 flex max-w-[calc(100vw-2rem)] -translate-x-1/2 items-center justify-center gap-2.5 rounded-full border px-3 py-1.5 text-xs font-medium shadow-md backdrop-blur md:bottom-9",
        !showOnDesktop && "md:hidden",
        isError
          ? "border-destructive/40 bg-destructive/95 text-destructive-foreground"
          : "border-border/80 bg-card/95 text-foreground",
      )}
    >
      {isBusy ? (
        <ProwtegeMascot className="size-5 shrink-0" animated />
      ) : (
        <span className="size-2 shrink-0 rounded-full bg-destructive-foreground" />
      )}
      <span className="truncate">{text}</span>
      {isBusy ? <InlineProgressTrack progress={progress} className="w-16" /> : null}
    </div>
  );
}

export function DesktopStatusBar() {
  const folderName = useBackupFolderName();
  const { preset, from, to } = useGlobalPeriod();
  const periodLabel = formatGlobalPeriodLabel(preset, from, to);
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const showPeriod = PERIOD_BAR_ROUTES.has(pathname);
  const navLoading = useRouterState({
    select: (s) => s.status === "pending" || s.isLoading,
  });

  const {
    phase,
    busyLabel,
    saveLabel,
    progress,
    engine,
    lastSaveMs,
    lastSavedAt,
    errorMessage,
    activeViewLabel,
    activeRowCount,
  } = usePersistStatus(
    useShallow((s) => ({
      phase: s.phase,
      busyLabel: s.busyLabel,
      saveLabel: s.saveLabel,
      progress: s.progress,
      engine: s.engine,
      lastSaveMs: s.lastSaveMs,
      lastSavedAt: s.lastSavedAt,
      errorMessage: s.errorMessage,
      activeViewLabel: s.activeViewLabel,
      activeRowCount: s.activeRowCount,
    })),
  );

  const lastBackupExportedAt = useFinanceStore(
    (s) => s.companies[s.activeCompanyId]?.settings.lastBackupExportedAt,
  );
  const bf = backupFreshness(lastBackupExportedAt, undefined, folderName);

  const engineLabel =
    engine === "sqlite-wal" ? "SQLite WAL" : engine === "indexeddb" ? "IndexedDB" : "localStorage";

  const isPending = phase === "pending";
  const isBusy = navLoading || phase === "saving" || phase === "busy" || phase === "booting";
  const showTrack = isBusy || isPending;
  const pctLabel =
    typeof progress === "number" && Number.isFinite(progress) && !navLoading
      ? ` ${Math.round(progress)}%`
      : "";

  const statusText =
    phase === "error"
      ? `Error: ${errorMessage ?? "save failed"}`
      : navLoading
        ? "Loading view…"
        : phase === "busy" || phase === "booting"
          ? `${busyLabel || "Working…"}${pctLabel}`
          : phase === "saving"
            ? `${saveLabel || "Saving…"}${pctLabel}`
            : isPending
              ? saveLabel || "Pending save…"
              : phase === "idle" && !lastSavedAt
                ? "Ready"
                : lastSaveMs > 0
                  ? `Saved (${lastSaveMs.toFixed(0)}ms)`
                  : "Saved";

  const savedTip =
    phase === "idle" && !lastSavedAt
      ? `Persistence engine: ${engineLabel} (waiting for first write)`
      : lastSavedAt
        ? `Last persisted at ${new Date(lastSavedAt).toLocaleTimeString()} via ${engineLabel}`
        : `Persistence engine: ${engineLabel}`;

  return (
    <footer
      data-status-bar
      aria-label="Application status bar"
      aria-busy={showTrack ? "true" : undefined}
      className="no-print hidden h-7 shrink-0 items-center justify-between gap-4 border-t border-border/80 bg-muted/35 px-4 text-[11px] text-muted-foreground md:flex"
    >
      <div className="flex min-w-0 items-center gap-3">
        <Tip label={savedTip} side="top">
          <span className="inline-flex min-w-0 items-center gap-1.5 font-medium text-foreground">
            {showTrack ? (
              <ProgressRadial size={13} progress={navLoading ? null : progress} />
            ) : (
              <span
                className={cn(
                  "size-1.5 shrink-0 rounded-full",
                  phase === "error"
                    ? "bg-destructive"
                    : phase === "idle" && !lastSavedAt
                      ? "bg-muted-foreground/60"
                      : "bg-credit",
                )}
              />
            )}
            <span className="truncate">{statusText}</span>
            {showTrack ? (
              <InlineProgressTrack progress={navLoading ? null : progress} className="ml-1" />
            ) : null}
          </span>
        </Tip>
        <span aria-hidden="true" className="text-muted-foreground/75">
          ·
        </span>
        <Tip label="Open local storage & SQLite WAL diagnostics" side="top">
          <Link
            to="/settings"
            hash="opt-storage"
            className="inline-flex max-w-full items-center hover:text-foreground hover:underline"
          >
            <span className="truncate">
              {engineLabel} · {runtimePlatformTag()}
            </span>
          </Link>
        </Tip>
        <span aria-hidden="true" className="text-muted-foreground/75">
          ·
        </span>
        <Tip label={bf.tip} side="top">
          <Link
            to="/settings"
            hash="opt-backup"
            className={cn(
              "inline-flex max-w-full items-center hover:text-foreground hover:underline",
              bf.state === "stale" && "font-medium text-warning",
            )}
          >
            <span className="truncate">{bf.label}</span>
          </Link>
        </Tip>
      </div>
      <div className="flex shrink-0 items-center gap-3 tabular-nums">
        {activeRowCount !== null && activeViewLabel ? (
          <>
            <span>
              {activeRowCount} {activeViewLabel}
            </span>
            <span aria-hidden="true" className="text-muted-foreground/75">
              ·
            </span>
          </>
        ) : null}
        {showPeriod ? (
          <>
            <span>{periodLabel}</span>
            <span aria-hidden="true" className="text-muted-foreground/75">
              ·
            </span>
          </>
        ) : null}
        <span>{APP_VERSION_LABEL}</span>
      </div>
    </footer>
  );
}
