import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { ConfirmDelete } from "@/components/confirm-delete";
import { DateInput } from "@/components/date-input";
import { Field } from "@/components/field";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  disableAppLock,
  enableAppLock,
  isAppLockEnabled,
  lockCurrentSession,
} from "@/lib/app-lock";
import {
  canPickBackupFolder,
  chooseBackupFolder,
  clearBackupFolder,
  hydrateBackupFolder,
  useBackupFolderName,
} from "@/lib/finance/backup-folder";
import {
  consumeLastAndroidSaveLocation,
  hasAndroidBridge,
  isMobileOrAndroid,
  saveCompanyFile,
} from "@/lib/finance/export";
import { nativeCheckpointDb, nativeDbInfo, type NativeDbInfo } from "@/lib/finance/native-db";
import { usePersistStatus, withBusyStatus } from "@/lib/finance/persist-status";
import { UNDO_MAX, useFinanceData, useFinanceStore } from "@/lib/finance/store";
import { browserStorage, countEntries, formatBytes, jsonSize } from "@/lib/finance/storage-usage";
import {
  archiveClosedYear,
  packAfterConfirmedSave,
  parseYearArchive,
  yearArchiveFilename,
  yearArchivePayload,
} from "@/lib/finance/year-archive";
import { isTauriRuntime, runtimeDevicePhrase, runtimePlatformTag } from "@/lib/runtime";
import { checkForAppUpdate, type UpdateCheckResult } from "@/lib/update-check";
import { APP_VERSION } from "@/lib/version";

export function AppLockRow() {
  const [enabled, setEnabled] = useState(() => isAppLockEnabled());
  const [dialogMode, setDialogMode] = useState<"enable" | "disable" | null>(null);
  const [pass, setPass] = useState("");
  const [passConfirm, setPassConfirm] = useState("");
  const [busy, setBusy] = useState(false);

  return (
    <>
      <div className="flex flex-col gap-2 rounded-xl border border-border/70 bg-muted/20 px-3.5 py-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <p className="text-sm font-medium text-foreground">
            Local app lock{" "}
            <span className="text-xs font-normal text-muted-foreground">
              ({enabled ? "Enabled" : "Off"})
            </span>
          </p>
          <p className="text-xs text-muted-foreground">
            Require a local passcode (PBKDF2-SHA256) to open Prowtege on this device.
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap gap-2">
          {enabled ? (
            <>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  lockCurrentSession();
                  window.location.reload();
                }}
              >
                Lock now
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  setPass("");
                  setDialogMode("disable");
                }}
              >
                Turn off
              </Button>
            </>
          ) : (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setPass("");
                setPassConfirm("");
                setDialogMode("enable");
              }}
            >
              Set passcode…
            </Button>
          )}
        </div>
      </div>
      <Dialog open={dialogMode !== null} onOpenChange={(o) => !o && !busy && setDialogMode(null)}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>
              {dialogMode === "enable" ? "Enable local app lock" : "Disable local app lock"}
            </DialogTitle>
            <DialogDescription>
              {dialogMode === "enable"
                ? "Set a passcode (minimum 4 characters) stored as a salted PBKDF2-SHA256 hash on this device."
                : "Enter your current passcode to turn off local app lock."}
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-3">
            <Field label={dialogMode === "enable" ? "New passcode" : "Current passcode"}>
              <Input
                type="password"
                autoFocus
                value={pass}
                onChange={(e) => setPass(e.target.value)}
              />
            </Field>
            {dialogMode === "enable" ? (
              <Field label="Confirm passcode">
                <Input
                  type="password"
                  value={passConfirm}
                  onChange={(e) => setPassConfirm(e.target.value)}
                />
              </Field>
            ) : null}
          </div>
          <DialogFooter className="gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => setDialogMode(null)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  if (dialogMode === "enable") {
                    if (pass.trim().length < 4) {
                      toast.error("Passcode must be at least 4 characters.");
                      return;
                    }
                    if (pass !== passConfirm) {
                      toast.error("Passcodes do not match.");
                      return;
                    }
                    await enableAppLock(pass);
                    setEnabled(true);
                    toast.success("Local app lock enabled.");
                  } else {
                    await disableAppLock(pass);
                    setEnabled(false);
                    toast.success("Local app lock turned off.");
                  }
                  setDialogMode(null);
                  setPass("");
                  setPassConfirm("");
                } catch (err) {
                  toast.error(err instanceof Error ? err.message : "Could not update app lock.");
                } finally {
                  setBusy(false);
                }
              }}
            >
              {dialogMode === "enable" ? "Enable lock" : "Turn off lock"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

export function AppUpdateRow() {
  const [checking, setChecking] = useState(false);
  const [result, setResult] = useState<UpdateCheckResult | null>(null);

  async function onCheck() {
    setChecking(true);
    try {
      setResult(await checkForAppUpdate());
    } finally {
      setChecking(false);
    }
  }

  return (
    <div className="flex flex-col gap-2 rounded-xl border border-border/70 bg-muted/20 px-3.5 py-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <p className="text-sm font-medium text-foreground">
          App version <span className="tabular-nums text-muted-foreground">v{APP_VERSION}</span>
        </p>
        <p className="text-xs text-muted-foreground">
          {result ? (
            result.status === "update-available" ? (
              <>
                <span className="font-medium text-warning">{result.message}</span>{" "}
                <a
                  href={result.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="underline underline-offset-4 hover:text-foreground"
                >
                  Open GitHub Release →
                </a>
              </>
            ) : (
              <span className={result.status === "up-to-date" ? "text-credit" : undefined}>
                {result.message}
              </span>
            )
          ) : (
            "Opt-in check against GitHub Releases (never runs automatically in the background)."
          )}
        </p>
      </div>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="shrink-0"
        disabled={checking}
        onClick={() => void onCheck()}
      >
        {checking ? "Checking…" : "Check for app updates"}
      </Button>
    </div>
  );
}

export function BackupFolderPanel() {
  const folderName = useBackupFolderName();
  const [canPick, setCanPick] = useState(false);
  const [pickingFolder, setPickingFolder] = useState(false);

  useEffect(() => {
    setCanPick(canPickBackupFolder());
    void hydrateBackupFolder();
  }, []);

  return (
    <div className="grid gap-3 rounded-xl bg-muted/70 px-4 py-3">
      <div className="min-w-0">
        <p className="text-sm font-medium">Backup folder</p>
        <p className="text-xs text-muted-foreground">
          JSON company files land here when you tap Save company file. Clear forgets the folder.
          Open and Merge still pick a file.
        </p>
      </div>
      <p className="text-sm">{folderName ?? "Not set"}</p>
      {canPick ? (
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            disabled={pickingFolder}
            onClick={async () => {
              setPickingFolder(true);
              try {
                const name = await chooseBackupFolder();
                toast.success(`Backup folder set to ${name}.`);
              } catch (err) {
                if (err instanceof DOMException && err.name === "AbortError") return;
                toast.error(
                  err instanceof Error ? err.message : "Could not set the backup folder.",
                );
              } finally {
                setPickingFolder(false);
              }
            }}
          >
            {pickingFolder ? "Opening…" : "Choose backup folder"}
          </Button>
          {folderName ? (
            <Button
              type="button"
              variant="ghost"
              onClick={async () => {
                try {
                  await clearBackupFolder();
                  toast.message("Backup folder cleared.");
                } catch (err) {
                  toast.error(
                    err instanceof Error ? err.message : "Could not clear the backup folder.",
                  );
                }
              }}
            >
              Clear
            </Button>
          ) : null}
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">
          {hasAndroidBridge()
            ? "Android lets you choose a save folder each time you tap Save company file."
            : "Folder picker isn’t available on this device — use Save company file (download)."}
        </p>
      )}
    </div>
  );
}

export function StoragePanel() {
  const data = useFinanceData();
  const companies = useFinanceStore((s) => s.companies);
  const purgeClosedThrough = useFinanceStore((s) => s.purgeClosedThrough);
  const restoreYearArchive = useFinanceStore((s) => s.restoreYearArchive);
  const persistStatus = usePersistStatus();
  const counts = countEntries(data);
  const [companyBytes, setCompanyBytes] = useState(0);
  const [allBytes, setAllBytes] = useState(0);
  const [dbInfo, setDbInfo] = useState<NativeDbInfo | null>(null);
  const [browser, setBrowser] = useState<{
    usage: number;
    quota: number;
    persisted: boolean | null;
    engine: "indexeddb" | "localstorage" | "unknown";
  }>({ usage: 0, quota: 0, persisted: null, engine: "unknown" });
  const [through, setThrough] = useState(`${new Date().getFullYear() - 1}-12-31`);
  const [purging, setPurging] = useState(false);
  const [packingYear, setPackingYear] = useState(false);
  const [compactingDb, setCompactingDb] = useState(false);
  const yearFileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let alive = true;
    const id = window.setTimeout(() => {
      if (!alive) return;
      const cBytes = jsonSize(data);
      const aBytes = jsonSize(companies);
      setCompanyBytes(cBytes);
      setAllBytes(aBytes);
      void browserStorage().then((next) => {
        if (alive) setBrowser(next);
      });
      if (isTauriRuntime()) {
        void nativeDbInfo().then((info) => {
          if (alive && info) setDbInfo(info);
        });
      }
    }, 0);
    return () => {
      alive = false;
      window.clearTimeout(id);
    };
  }, [data, companies]);

  const quota = browser.quota;
  const used = Math.max(browser.usage, allBytes, dbInfo?.sizeBytes ?? 0);
  const pct = quota > 0 ? Math.min(100, Math.round((used / quota) * 100)) : 0;
  const isSqlite = isTauriRuntime() && (persistStatus.engine === "sqlite-wal" || Boolean(dbInfo));

  return (
    <div className="grid gap-5">
      <div>
        <div className="mb-2 flex flex-wrap items-end justify-between gap-2">
          <p className="text-sm font-medium">
            {isSqlite && dbInfo
              ? `${formatBytes(dbInfo.sizeBytes)} SQLite WAL database`
              : quota > 0
                ? `${formatBytes(used)} used of ${formatBytes(quota)} granted`
                : formatBytes(used)}
          </p>
          {!isSqlite && quota > 0 ? (
            <p className="text-xs tabular-nums text-muted-foreground">
              {pct}% · {formatBytes(Math.max(0, quota - used))} free
            </p>
          ) : null}
        </div>
        {!isSqlite && quota > 0 ? (
          <div className="h-2 overflow-hidden rounded-full bg-muted" aria-hidden="true">
            <div className="h-full rounded-full bg-primary" style={{ width: `${pct}%` }} />
          </div>
        ) : null}
        <p className="mt-2 text-xs text-muted-foreground">
          {isSqlite
            ? `SQLite (${dbInfo?.walMode ?? "WAL"} mode) · ${runtimePlatformTag()} · ${dbInfo?.journalCount ?? persistStatus.journalCount} journals · ${dbInfo?.ftsCount ?? persistStatus.ftsCount} FTS5 search rows`
            : browser.engine === "indexeddb"
              ? "IndexedDB (per-company store)"
              : browser.engine === "localstorage"
                ? "localStorage fallback"
                : runtimeDevicePhrase()}
          {!isSqlite && browser.persisted === true
            ? " · persistent storage granted"
            : !isSqlite && browser.persisted === false
              ? " · not persistent — download a company JSON backup regularly"
              : ""}
          . Zero cloud sync — books stay on {runtimeDevicePhrase()}. Undo/redo keeps up to{" "}
          {UNDO_MAX} in-memory steps per session.
        </p>
        {isSqlite && dbInfo?.path ? (
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
            <p
              className="min-w-0 flex-1 truncate text-[11px] font-mono text-muted-foreground"
              title={dbInfo.path}
            >
              DB: {dbInfo.path}
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-8 px-2.5 text-xs"
              disabled={compactingDb}
              onClick={() => {
                setCompactingDb(true);
                void withBusyStatus("Compacting SQLite WAL…", async () => {
                  const res = await nativeCheckpointDb();
                  const fresh = await nativeDbInfo();
                  if (fresh) setDbInfo(fresh);
                  if (res) {
                    toast.success(
                      `SQLite WAL checkpointed (${formatBytes(res.sizeBytes)} · ${res.elapsedMs.toFixed(0)}ms).`,
                    );
                  }
                })
                  .catch((err) => {
                    toast.error(
                      err instanceof Error ? err.message : "Could not checkpoint database.",
                    );
                  })
                  .finally(() => setCompactingDb(false));
              }}
            >
              {compactingDb ? "Compacting…" : "Compact & checkpoint DB"}
            </Button>
          </div>
        ) : null}
      </div>
      <dl className="stat-grid stat-grid-4">
        <Stat
          label="This company"
          value={formatBytes(companyBytes)}
          hint={`${counts.total} entries`}
        />
        <Stat
          label="All companies"
          value={formatBytes(allBytes)}
          hint={`${Object.keys(companies).length} ${Object.keys(companies).length === 1 ? "file" : "files"}`}
        />
        <Stat
          label="Documents"
          value={String(counts.invoices + counts.bills + counts.receipts + counts.checks)}
          hint={`${counts.invoices} invoices · ${counts.bills} bills · ${counts.receipts} receipts · ${counts.checks} checks`}
        />
        <Stat
          label="Parties"
          value={String(counts.customers + counts.vendors)}
          hint={`${counts.customers} customers · ${counts.vendors} vendors`}
        />
      </dl>
      <div className="flex flex-col gap-3 rounded-2xl bg-muted/70 p-4 sm:flex-row sm:flex-wrap sm:items-end">
        <div className="min-w-0 flex-1">
          <Field label="Purge closed activity through">
            <DateInput value={through} onChange={setThrough} />
          </Field>
        </div>
        <Button
          variant="outline"
          onClick={() => setPurging(true)}
          disabled={!through || packingYear}
        >
          {packingYear ? "Packing…" : "Pack closed year"}
        </Button>
        <Button variant="outline" onClick={() => yearFileRef.current?.click()}>
          Restore year
        </Button>
        <input
          ref={yearFileRef}
          type="file"
          accept=".json,application/json,text/plain"
          className="hidden"
          onChange={async (event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (!file) return;
            try {
              const archive = parseYearArchive(await file.text());
              restoreYearArchive(archive);
              toast.success(
                `Restored the year packed through ${archive.through}. Balances are unchanged.`,
              );
            } catch (err) {
              toast.error(err instanceof Error ? err.message : "Could not restore that year.");
            }
          }}
        />
        <p className="w-full text-xs text-muted-foreground">
          Books must already be closed through that date. Paid, void, and cleared activity leaves
          this file, including expenses and deposits. Open invoices, bills, pending checks, budgets,
          and the roster stay. A year file downloads so you can put that year back. Balances stay
          the same.
        </p>
      </div>
      <ConfirmDelete
        open={purging}
        title="Pack this closed year?"
        body={`Moves closed activity through ${through} out of this file and downloads a year file. Open items, budgets, and the roster stay. Balances stay the same. Restore that file to bring the year back.`}
        confirmLabel={packingYear ? "Packing…" : "Pack year"}
        requirePhrase="PACK"
        busy={packingYear}
        onClose={() => {
          if (!packingYear) setPurging(false);
        }}
        onConfirm={() => {
          if (packingYear) return;
          setPackingYear(true);
          void withBusyStatus(
            "Packing closed year archive…",
            async () => {
              try {
                const preview = archiveClosedYear(data, through);
                const result = await packAfterConfirmedSave(
                  () =>
                    saveCompanyFile(
                      yearArchiveFilename(preview.archive),
                      yearArchivePayload(preview.archive),
                    ),
                  () => purgeClosedThrough(through),
                );
                const androidLoc = consumeLastAndroidSaveLocation();
                if (!result.packed) {
                  toast.error(
                    "The year file downloaded, but the save could not be confirmed, so nothing was packed.",
                  );
                  setPurging(false);
                  return;
                }
                const packed = result.packed;
                toast.success(
                  `Packed ${packed.removed} entries${androidLoc ? ` (saved to ${androidLoc})` : ""}. This file ${formatBytes(packed.beforeBytes)} → ${formatBytes(packed.afterBytes)}.`,
                );
                setPurging(false);
              } catch (err) {
                if (!(err instanceof DOMException && err.name === "AbortError")) {
                  toast.error(err instanceof Error ? err.message : "Could not pack that year.");
                }
                setPurging(false);
              } finally {
                setPackingYear(false);
              }
            },
            { yieldFirst: !isMobileOrAndroid() },
          );
        }}
      />
    </div>
  );
}

function Stat({ label, value, hint }: { label: string; value: string; hint: string }) {
  return (
    <div className="rounded-2xl bg-muted/70 px-4 py-3">
      <p className="eyebrow">{label}</p>
      <p className="stat-value">{value}</p>
      <p className="mt-1 text-xs text-muted-foreground">{hint}</p>
    </div>
  );
}
