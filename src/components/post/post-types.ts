import { todayIso } from "@/lib/finance/format";
import type { CashLine, CashLineKind } from "@/lib/finance/register";
import type { ReceiptMethod } from "@/lib/finance/types";
import { readStoragePref, writeStoragePref } from "@/lib/storage-keys";

export type PostTab = "out" | "in" | "transfer";

export const POST_TABS: Array<{ id: PostTab; label: string; hint: string }> = [
  { id: "out", label: "Out", hint: "Alt+1" },
  { id: "in", label: "In", hint: "Alt+2" },
  { id: "transfer", label: "Transfer", hint: "Alt+3" },
];

export const OPEN_POST_EVENT = "prowtege:open-post";

export type OpenPostDetail = {
  bankId?: string;
  toBankId?: string;
  amountCents?: number;
  memo?: string;
  tab?: PostTab;
  kind?: string;
};

let contextBankId: string | undefined;

export function setPostContextBank(bankId: string | undefined): void {
  contextBankId = bankId && bankId !== "all" ? bankId : undefined;
}

export function getPostContextBank(): string | undefined {
  return contextBankId;
}

export function normalizePostTab(detail?: OpenPostDetail | null): PostTab | undefined {
  if (!detail) return undefined;
  if (detail.tab && POST_TABS.some((t) => t.id === detail.tab)) return detail.tab;
  const k = detail.kind;
  if (k === "transfer") return "transfer";
  if (
    k === "in" ||
    k === "cash-sale" ||
    k === "safekeep" ||
    k === "deposit" ||
    k === "receive" ||
    k === "payment"
  ) {
    return "in";
  }
  if (
    k === "out" ||
    k === "check" ||
    k === "expense" ||
    k === "vendor-pay" ||
    k === "bill-payment"
  ) {
    return "out";
  }
  return undefined;
}

type PostOpenListener = (detail: OpenPostDetail) => void;
const postListeners = new Set<PostOpenListener>();
let pendingPostOpen: OpenPostDetail | null = null;

export function subscribePostOpen(fn: PostOpenListener): () => void {
  postListeners.add(fn);
  if (pendingPostOpen) {
    const queued = pendingPostOpen;
    pendingPostOpen = null;
    queueMicrotask(() => fn(queued));
  }
  return () => {
    postListeners.delete(fn);
  };
}

export function openPostDialog(detail?: OpenPostDetail): void {
  if (typeof window === "undefined") return;
  const resolved: OpenPostDetail = {
    ...detail,
    bankId: detail?.bankId ?? contextBankId,
  };
  if (postListeners.size === 0) {
    pendingPostOpen = resolved;
    return;
  }
  for (const fn of postListeners) fn(resolved);
}

const TAB_KEY = "prowtege-post-tab";
const LEGACY_KIND_KEY = "prowtege-post-kind";
const DATE_KEY = "prowtege-post-date";
const PAYEE_ACCT_KEY = "prowtege-payee-accounts";
const PAYEE_ACCT_MAX = 300;

export function readLastPostTab(): PostTab {
  const saved = readStoragePref(TAB_KEY);
  if (saved === "out" || saved === "in" || saved === "transfer") return saved;
  const legacy = readStoragePref(LEGACY_KIND_KEY);
  if (legacy) return normalizePostTab({ kind: legacy }) ?? "out";
  return "out";
}

export function rememberPostTab(tab: PostTab): void {
  writeStoragePref(TAB_KEY, tab);
}

export function readLastPostDate(): string {
  const raw = readStoragePref(DATE_KEY);
  if (raw && /^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  return todayIso();
}

export function rememberPostDate(iso: string): void {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return;
  writeStoragePref(DATE_KEY, iso);
}

type PayeeAccountMap = Record<string, { accountId: string; touched: number }>;

function readPayeeAccountMap(): PayeeAccountMap {
  const raw = readStoragePref(PAYEE_ACCT_KEY);
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object") return {};
    return parsed as PayeeAccountMap;
  } catch {
    return {};
  }
}

export function readPayeeAccount(payee: string): string | undefined {
  const key = payee.trim().toLowerCase();
  if (!key) return undefined;
  return readPayeeAccountMap()[key]?.accountId;
}

export function rememberPayeeAccount(payee: string, accountId: string): void {
  const key = payee.trim().toLowerCase();
  if (!key || !accountId) return;
  const map = readPayeeAccountMap();
  map[key] = { accountId, touched: Date.now() };
  const entries = Object.entries(map);
  if (entries.length > PAYEE_ACCT_MAX) {
    entries.sort((a, b) => b[1].touched - a[1].touched);
    const trimmed = Object.fromEntries(entries.slice(0, PAYEE_ACCT_MAX));
    writeStoragePref(PAYEE_ACCT_KEY, JSON.stringify(trimmed));
    return;
  }
  writeStoragePref(PAYEE_ACCT_KEY, JSON.stringify(map));
}

export function tabFromCashLine(line: CashLine): PostTab {
  if (line.kind === "transfer") return "transfer";
  if (line.kind === "receipt" || line.kind === "payment" || line.kind === "deposit") return "in";
  return "out";
}

export type OutMode = "check" | "expense" | "bill-pay";

export function resolveOutMode(opts: {
  billId?: string;
  checkNumber?: string;
  forceCheck?: boolean;
}): OutMode {
  if (opts.billId?.trim()) return "bill-pay";
  if (opts.checkNumber?.trim() || opts.forceCheck) return "check";
  return "expense";
}

export function resolveInMode(opts: {
  receivedFrom?: string;
  method?: ReceiptMethod;
}): "cash-sale" | "deposit" {
  if (!opts.receivedFrom?.trim() && (opts.method ?? "cash") === "cash") return "deposit";
  return "cash-sale";
}

export function dupKindForOut(mode: "bill-pay" | "check" | "expense"): CashLineKind {
  if (mode === "bill-pay") return "bill-payment";
  return mode;
}

export function dupKindForIn(mode: "cash-sale" | "deposit"): CashLineKind {
  return mode === "deposit" ? "deposit" : "receipt";
}
