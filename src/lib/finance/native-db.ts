import { invokeTauri, isTauriRuntime } from "@/lib/runtime";
import type { CompanyDelta } from "./company-delta";
import type { FinanceData } from "./types";

export interface NativeDbInfo {
  engine: string;
  path: string;
  sizeBytes: number;
  walMode: string;
  companyCount: number;
  journalCount: number;
  ftsCount: number;
  schemaVersion: number;
}

export interface NativeWorkspaceSnapshot {
  companies: Record<string, FinanceData>;
  companyOrder: string[];
  activeCompanyId: string;
}

export interface NativeSaveMetrics {
  savedAt: number;
  elapsedMs: number;
  sizeBytes: number;
  journalCount: number;
  ftsCount: number;
}

export interface NativeCheckpointMetrics {
  busy: number;
  logFrames: number;
  checkpointedFrames: number;
  sizeBytes: number;
  elapsedMs: number;
}

let writtenSinceCheckpoint = false;

export function hasNativeWritesSinceCheckpoint(): boolean {
  return writtenSinceCheckpoint;
}

export interface NativeSearchHit {
  kind: string;
  sourceId: string;
  date: string;
  bankId: string;
  amount: number;
  title: string;
  subtitle: string;
}

export async function nativeDbInfo(): Promise<NativeDbInfo | null> {
  if (!isTauriRuntime()) return null;
  return invokeTauri<NativeDbInfo>("db_info");
}

export async function nativeLoadWorkspace(): Promise<NativeWorkspaceSnapshot | null> {
  if (!isTauriRuntime()) return null;
  return invokeTauri<NativeWorkspaceSnapshot | null>("db_load_workspace");
}

export async function nativeSaveCompany(
  companyId: string,
  sortOrder: number,
  company: FinanceData,
): Promise<NativeSaveMetrics | null> {
  if (!isTauriRuntime()) return null;
  const res = await invokeTauri<NativeSaveMetrics>("db_save_company", {
    companyId,
    sortOrder,
    companyJson: JSON.stringify(company),
  });
  writtenSinceCheckpoint = true;
  return res;
}

export async function nativeSaveCompanyDelta(
  companyId: string,
  sortOrder: number,
  delta: CompanyDelta,
): Promise<NativeSaveMetrics | null> {
  if (!isTauriRuntime()) return null;
  const res = await invokeTauri<NativeSaveMetrics>("db_save_company_delta", {
    companyId,
    sortOrder,
    deltaJson: JSON.stringify(delta),
  });
  writtenSinceCheckpoint = true;
  return res;
}

export async function nativeCheckpointDb(): Promise<NativeCheckpointMetrics | null> {
  if (!isTauriRuntime()) return null;
  const res = await invokeTauri<NativeCheckpointMetrics>("db_checkpoint");
  writtenSinceCheckpoint = false;
  return res;
}

export async function nativeSaveWorkspaceMeta(
  companyOrder: string[],
  activeCompanyId: string,
): Promise<boolean> {
  if (!isTauriRuntime()) return false;
  await invokeTauri<void>("db_save_workspace_meta", {
    companyOrder,
    activeCompanyId,
  });
  return true;
}

export interface NativeAuditLogRow {
  id: string;
  at: string;
  who: string;
  action: string;
  detail: string;
  oldVal: string;
  newVal: string;
}

export async function nativeExportAuditLog(companyId: string): Promise<NativeAuditLogRow[] | null> {
  if (!isTauriRuntime()) return null;
  return invokeTauri<NativeAuditLogRow[]>("db_export_audit_log", { companyId });
}

export async function nativeSearchFts(
  companyId: string,
  query: string,
  kind = "all",
  bankId = "all",
  limit = 100,
): Promise<NativeSearchHit[] | null> {
  if (!isTauriRuntime()) return null;
  return invokeTauri<NativeSearchHit[]>("db_search_fts", {
    companyId,
    query,
    kind,
    bankId,
    limit,
  });
}
