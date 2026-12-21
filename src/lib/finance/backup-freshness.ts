export const BACKUP_STALE_DAYS = 14;

export interface BackupFreshness {
  state: "never" | "fresh" | "stale";
  daysAgo: number | null;
  label: string;
  tip: string;
}

/**
 * Evaluate how recently the user exported a manual JSON backup copy.
 * Pure & deterministic (pass `nowMs` in tests).
 */
export function backupFreshness(
  lastBackupExportedAt?: string | null,
  nowMs = Date.now(),
  folderName?: string | null,
): BackupFreshness {
  const raw = (lastBackupExportedAt ?? "").trim();
  const parsed = raw ? Date.parse(raw) : Number.NaN;
  const dest = folderName ? ` (${folderName})` : "";

  if (!raw || !Number.isFinite(parsed)) {
    return {
      state: "never",
      daysAgo: null,
      label: folderName ? `Backup: manual (${folderName})` : "Backup: manual JSON",
      tip: "No manual JSON backup exported yet. Prowtege is local-only — export a JSON backup in Options → Backups.",
    };
  }

  const daysAgo = Math.max(0, Math.floor((nowMs - parsed) / 86_400_000));
  const when = daysAgo === 0 ? "today" : daysAgo === 1 ? "1d ago" : `${daysAgo}d ago`;
  const formatted = new Date(parsed).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });

  if (daysAgo >= BACKUP_STALE_DAYS) {
    return {
      state: "stale",
      daysAgo,
      label: `Backup overdue (${daysAgo}d)`,
      tip: `Last JSON backup exported ${formatted} (${daysAgo} days ago). Export a fresh backup in Options → Backups.`,
    };
  }

  return {
    state: "fresh",
    daysAgo,
    label: `Backed up ${when}${dest}`,
    tip: `Last JSON backup exported ${formatted}. Click to open Options → Backups.`,
  };
}
