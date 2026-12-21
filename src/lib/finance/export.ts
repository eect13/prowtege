import { formatDate, titleCase } from "./format";
import { getFinanceIndex } from "./index-cache";
import {
  balanceSheet,
  billBalance,
  bookByBankId,
  cashFlowStatement,
  customerOpenBalance,
  invoiceBalance,
  invoiceSubtotal,
  invoiceTax,
  invoiceTotal,
  trialBalance,
  vendorOpenBalance,
} from "./ledger";
import { normalizeBooks } from "./normalize";
import { customerTotalSales, vendorTotalSpend } from "./party-history";
import {
  cashBook,
  cashLineTypeLabel,
  KIND_LABEL,
  withOpening,
  withRunningBalance,
} from "./register";
import { validateBackupJson } from "./schemas";
import type { Bank, Employee, FinanceData, ReceiptMethod } from "./types";
import { isEmployeeShadowVendor } from "./types";

const PLAIN_NEGATIVE_DECIMAL = /^-?\d[\d,]*(\.\d+)?$/;

function escapeCell(value: string | number): string {
  if (typeof value === "number") {
    return Number.isFinite(value) ? String(value) : "";
  }
  let text = String(value ?? "");
  // Guard spreadsheets against CSV formula injection while leaving negative decimals intact.
  if (
    /^[\t\r ]*[=+@]/.test(text) ||
    (/^[\t\r ]*-/.test(text) && !PLAIN_NEGATIVE_DECIMAL.test(text.trim()))
  ) {
    text = `'${text}`;
  }
  if (/[",\r\n]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

export function toCsv(rows: Array<Record<string, string | number>>): string {
  if (rows.length === 0) return "\uFEFF";
  const headers = Object.keys(rows[0]);
  const lines = [
    headers.join(","),
    ...rows.map((row) => headers.map((h) => escapeCell(row[h] ?? "")).join(",")),
  ];
  return `\uFEFF${lines.join("\n")}`;
}

type AndroidBridgeWindow = Window & {
  __PROWTEGE_ANDROID__?: {
    beginSave?: (transferId: string) => void;
    appendSaveChunk?: (transferId: string, chunk: string) => void;
    finishSave?: (transferId: string, filename: string, mime: string, callbackId: string) => void;
    cancelSave?: (transferId: string) => void;
    saveDocument?: (filename: string, mime: string, content: string, callbackId: string) => void;
    printWebView?: (jobName: string) => void;
  };
  __prowtegeAndroidSaveResult?: (callbackId: string, status: string, errorMsg: string) => void;
};

const pendingAndroidSaves = new Map<
  string,
  {
    resolve: (v: "saved" | "aborted") => void;
    reject: (err: Error) => void;
    timer: ReturnType<typeof setTimeout>;
  }
>();
let androidSaveSeq = 0;
let lastAndroidSaveLocation: string | null = null;
const ANDROID_BRIDGE_CHUNK_SIZE = 200_000;
const ANDROID_SAVE_TIMEOUT_MS = 180_000;

export function consumeLastAndroidSaveLocation(): string | null {
  const loc = lastAndroidSaveLocation;
  lastAndroidSaveLocation = null;
  return loc;
}

export function hasAndroidBridge(): boolean {
  if (typeof window === "undefined") return false;
  const bridge = (window as AndroidBridgeWindow).__PROWTEGE_ANDROID__;
  return Boolean(
    bridge &&
    (typeof bridge.saveDocument === "function" ||
      (typeof bridge.beginSave === "function" &&
        typeof bridge.appendSaveChunk === "function" &&
        typeof bridge.finishSave === "function")),
  );
}

export function saveViaAndroidBridge(
  filename: string,
  content: string,
  mime: string,
): Promise<"saved" | "aborted"> {
  if (typeof window === "undefined")
    return Promise.reject(new Error("Android bridge unavailable."));
  const w = window as AndroidBridgeWindow;
  const bridge = w.__PROWTEGE_ANDROID__;
  const hasDirect = typeof bridge?.saveDocument === "function";
  const hasChunked =
    typeof bridge?.beginSave === "function" &&
    typeof bridge?.appendSaveChunk === "function" &&
    typeof bridge?.finishSave === "function";
  if (!bridge || (!hasDirect && !hasChunked)) {
    return Promise.reject(new Error("Android save bridge unavailable."));
  }
  if (!w.__prowtegeAndroidSaveResult) {
    w.__prowtegeAndroidSaveResult = (callbackId: string, status: string, errorMsg: string) => {
      const entry = pendingAndroidSaves.get(callbackId);
      if (!entry) return;
      clearTimeout(entry.timer);
      pendingAndroidSaves.delete(callbackId);
      if (status === "saved") {
        lastAndroidSaveLocation = null;
        entry.resolve("saved");
      } else if (status.startsWith("saved:")) {
        lastAndroidSaveLocation = status.slice("saved:".length) || null;
        entry.resolve("saved");
      } else if (status === "aborted") {
        lastAndroidSaveLocation = null;
        entry.resolve("aborted");
      } else {
        lastAndroidSaveLocation = null;
        entry.reject(new Error(errorMsg || "Could not save file on Android."));
      }
    };
  }
  const cleanMime = mime.split(";")[0]?.trim() || "application/octet-stream";
  const id = `android-save-${++androidSaveSeq}`;
  lastAndroidSaveLocation = null;
  return new Promise<"saved" | "aborted">((resolve, reject) => {
    const timer = setTimeout(() => {
      if (!pendingAndroidSaves.delete(id)) return;
      lastAndroidSaveLocation = null;
      reject(new Error("Android save picker timed out — please retry export."));
    }, ANDROID_SAVE_TIMEOUT_MS);
    pendingAndroidSaves.set(id, { resolve, reject, timer });
    try {
      // IMPORTANT: Android WebView's Gin Java Bridge requires calling @JavascriptInterface
      // methods directly as properties of `bridge` (`this === bridge`), never detached.
      if (hasChunked && (content.length > ANDROID_BRIDGE_CHUNK_SIZE || !hasDirect)) {
        const transferId = `tx-${id}`;
        try {
          bridge.beginSave!(transferId);
          for (let offset = 0; offset < content.length;) {
            let end = Math.min(offset + ANDROID_BRIDGE_CHUNK_SIZE, content.length);
            if (end < content.length) {
              const code = content.charCodeAt(end - 1);
              // Avoid splitting a UTF-16 surrogate pair across chunk boundaries.
              if (code >= 0xd800 && code <= 0xdbff && end > offset + 1) {
                end -= 1;
              }
            }
            bridge.appendSaveChunk!(transferId, content.slice(offset, end));
            offset = end;
          }
          bridge.finishSave!(transferId, filename, cleanMime, id);
        } catch (chunkErr) {
          try {
            bridge.cancelSave?.(transferId);
          } catch {
            /* ignore cleanup error */
          }
          throw chunkErr;
        }
      } else {
        bridge.saveDocument!(filename, cleanMime, content, id);
      }
    } catch (err) {
      const entry = pendingAndroidSaves.get(id);
      if (entry) clearTimeout(entry.timer);
      pendingAndroidSaves.delete(id);
      reject(err instanceof Error ? err : new Error("Could not launch Android file picker."));
    }
  });
}

export async function downloadTextWithOutcome(
  filename: string,
  content: string,
  mime: string,
): Promise<"saved" | "downloaded" | false> {
  if (hasAndroidBridge()) {
    const res = await saveViaAndroidBridge(filename, content, mime);
    return res === "saved" ? "saved" : false;
  }
  if (isTauriDesktop()) {
    const [{ save }, { writeTextFile }] = await Promise.all([
      import("@tauri-apps/plugin-dialog"),
      import("@tauri-apps/plugin-fs"),
    ]);
    const isCsv = filename.toLowerCase().endsWith(".csv");
    const picked = await save({
      defaultPath: filename,
      ...(isCsv ? { filters: [{ name: "CSV spreadsheet", extensions: ["csv"] }] } : {}),
    });
    if (!picked) return false;
    await writeTextFile(picked, content);
    return "saved";
  }
  if (
    typeof window !== "undefined" &&
    "__TAURI_INTERNALS__" in window &&
    /Android/i.test(navigator.userAgent || "")
  ) {
    throw new Error("Android file save bridge unavailable — reinstall or update the APK.");
  }
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), isMobileOrAndroid() ? 60_000 : 10_000);
  return "downloaded";
}

export async function downloadText(
  filename: string,
  content: string,
  mime: string,
): Promise<boolean> {
  return Boolean(await downloadTextWithOutcome(filename, content, mime));
}

export function isMobileOrAndroid(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent || "";
  if (/Android|iPhone|iPad|iPod/i.test(ua)) return true;
  // iPadOS 13+ Safari identifies as MacIntel with multi-touch points.
  return navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1;
}

async function tryWebShareFile(
  filename: string,
  content: string,
  mime: string,
): Promise<"shared" | "unsupported"> {
  if (
    typeof navigator === "undefined" ||
    typeof navigator.share !== "function" ||
    typeof File === "undefined"
  ) {
    return "unsupported";
  }
  const cleanMime = mime.split(";")[0]?.trim() || "text/plain";
  const candidates =
    cleanMime === "application/json"
      ? [
          new File([content], filename, { type: cleanMime }),
          new File([content], filename, { type: "text/plain" }),
        ]
      : [new File([content], filename, { type: cleanMime })];
  for (const file of candidates) {
    try {
      if (typeof navigator.canShare === "function" && !navigator.canShare({ files: [file] })) {
        continue;
      }
      await navigator.share({ files: [file], title: filename });
      return "shared";
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") throw err;
    }
  }
  return "unsupported";
}

export async function exportCsvWithOutcome(
  filename: string,
  rows: Array<Record<string, string | number>>,
): Promise<"saved" | "shared" | "downloaded" | false> {
  // toCsv() already includes a single UTF-8 BOM (\uFEFF) for Excel; do not prepend a second BOM.
  const csv = toCsv(rows);
  if (hasAndroidBridge()) {
    const res = await saveViaAndroidBridge(filename, csv, "text/csv");
    return res === "saved" ? "saved" : false;
  }
  try {
    return await downloadTextWithOutcome(filename, csv, "text/csv;charset=utf-8");
  } catch (downloadErr) {
    if (isMobileOrAndroid()) {
      const res = await tryWebShareFile(filename, csv, "text/csv");
      if (res === "shared") return "shared";
    }
    throw downloadErr;
  }
}

export async function exportCsv(
  filename: string,
  rows: Array<Record<string, string | number>>,
): Promise<boolean> {
  return Boolean(await exportCsvWithOutcome(filename, rows));
}

function csvKeyToken(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9]/g, "");
}

/** Drop CSV fields whose chip id is hidden. Extra headers (not a chip) stay. */
export function visibleCsv(
  rows: Array<Record<string, string | number>>,
  visible?: Record<string, boolean>,
): Array<Record<string, string | number>> {
  if (!visible || rows.length === 0) return rows;
  const hidden = new Set(
    Object.entries(visible)
      .filter(([, on]) => on === false)
      .map(([id]) => csvKeyToken(id)),
  );
  if (hidden.size === 0) return rows;
  const headers = Object.keys(rows[0]);
  const keep = headers.filter((h) => !hidden.has(csvKeyToken(h)));
  if (keep.length === 0 || keep.length === headers.length) return rows;
  return rows.map((row) => {
    const next: Record<string, string | number> = {};
    for (const key of keep) next[key] = row[key];
    return next;
  });
}

export function ledgerRows(
  data: FinanceData,
  entries?: FinanceData["journals"],
): Array<Record<string, string | number>> {
  const idx = getFinanceIndex(data);
  const rows: Array<Record<string, string | number>> = [];
  const sorted = [...(entries ?? data.journals)].sort(
    (a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id),
  );
  for (const entry of sorted) {
    for (const line of entry.lines) {
      const account = idx.accountsById.get(line.accountId);
      rows.push({
        Date: formatDate(entry.date),
        Description: entry.description,
        Source: titleCase(entry.sourceType),
        Account: account ? `${account.code} ${account.name}` : line.accountId,
        Debit: line.debit / 100,
        Credit: line.credit / 100,
        Memo: line.memo,
      });
    }
  }
  return rows;
}

export function checkRegisterRows(data: FinanceData): Array<Record<string, string | number>> {
  const idx = getFinanceIndex(data);
  return [...data.checks]
    .sort((a, b) => b.issueDate.localeCompare(a.issueDate))
    .map((c) => {
      const bank = idx.banksById.get(c.bankId);
      return {
        "Check #": c.checkNumber,
        Bank: bank?.nickname ?? "",
        Payee: c.payee,
        Date: formatDate(c.issueDate),
        Amount: c.amount / 100,
        Status: titleCase(c.status),
        Memo: c.memo,
      };
    });
}

export function invoiceRows(data: FinanceData): Array<Record<string, string | number>> {
  const idx = getFinanceIndex(data);
  return [...data.invoices]
    .sort((a, b) => b.date.localeCompare(a.date))
    .map((inv) => {
      const customer = idx.customersById.get(inv.customerId);
      const sub = invoiceSubtotal(inv.lines);
      const total = invoiceTotal(data, inv.id);
      return {
        Number: inv.number,
        Customer: customer?.name ?? "",
        Date: formatDate(inv.date),
        Due: formatDate(inv.dueDate),
        Subtotal: sub / 100,
        Tax: invoiceTax(sub, inv.taxRate, inv.taxRate > 0) / 100,
        Total: total / 100,
        Balance: invoiceBalance(data, inv.id) / 100,
        Status: titleCase(inv.status),
      };
    });
}

export function customerRows(
  data: FinanceData,
  opts?: { preserveOrder?: boolean; list?: FinanceData["customers"] },
): Array<Record<string, string | number>> {
  const source = opts?.list ?? data.customers;
  const list = opts?.preserveOrder
    ? source
    : [...source].sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
  return list.map((c) => ({
    Name: c.name,
    Contact: c.contact,
    Email: c.email,
    Phone: c.phone,
    Address: c.address,
    Terms: c.terms,
    "Open balance": customerOpenBalance(data, c.id) / 100,
    "Total sales": customerTotalSales(data, c.id) / 100,
    Notes: c.notes,
  }));
}

export function vendorRows(
  data: FinanceData,
  opts?: { preserveOrder?: boolean; list?: FinanceData["vendors"] },
): Array<Record<string, string | number>> {
  const list = (opts?.list ?? data.vendors).filter((v) => !isEmployeeShadowVendor(v));
  const ordered = opts?.preserveOrder
    ? list
    : list.sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
  return ordered.map((v) => ({
    Name: v.name,
    Contact: v.contact,
    Email: v.email,
    Phone: v.phone,
    Address: v.address,
    Terms: v.terms,
    "Account #": v.accountNumber,
    "Open balance": vendorOpenBalance(data, v.id) / 100,
    "Total spend": vendorTotalSpend(data, v.id) / 100,
    Notes: v.notes,
  }));
}

export function receiptRows(data: FinanceData): Array<Record<string, string | number>> {
  const idx = getFinanceIndex(data);
  return [...data.receipts]
    .sort((a, b) => b.date.localeCompare(a.date) || b.number.localeCompare(a.number))
    .map((r) => {
      const bank = idx.banksById.get(r.bankId);
      const kindLabel =
        r.kind === "safekeep"
          ? "Safekeep"
          : cashLineTypeLabel({
              kind: r.kind === "payment" ? "payment" : "receipt",
              method: r.method,
            });
      return {
        Number: r.number,
        Date: formatDate(r.date),
        Kind: kindLabel,
        Method: r.method === "echeck" ? "E-Check" : titleCase(r.method),
        "Check #": r.checkNumber || "",
        From: r.receivedFrom,
        Bank: r.status === "held" ? "On hand (safekeep)" : (bank?.nickname ?? ""),
        Amount: r.amount / 100,
        Status: titleCase(r.status),
        Memo: r.memo,
      };
    });
}

export function billRows(data: FinanceData): Array<Record<string, string | number>> {
  const idx = getFinanceIndex(data);
  return [...data.bills]
    .sort((a, b) => b.date.localeCompare(a.date) || b.number.localeCompare(a.number))
    .map((b) => {
      const vendor = idx.vendorsById.get(b.vendorId);
      return {
        Number: b.number,
        Vendor: vendor?.name ?? "",
        Date: formatDate(b.date),
        Due: formatDate(b.dueDate),
        Amount: b.amount / 100,
        Balance: billBalance(b) / 100,
        Status: titleCase(b.status),
        Reference: b.reference,
        Memo: b.memo,
      };
    });
}

export function bankRows(
  data: FinanceData,
  opts?: { asOf?: string; list?: Bank[] },
): Array<Record<string, string | number>> {
  const byBank = bookByBankId(data, opts?.asOf);
  const banks = opts?.list ?? data.banks;
  return banks.map((b) => ({
    Name: b.name,
    Nickname: b.nickname,
    "Account #": b.accountNumber,
    Opening: b.openingBalance / 100,
    "Book balance": (byBank[b.id] ?? 0) / 100,
    Archived: b.archived ? "Yes" : "No",
  }));
}

export function employeeRows(
  data: FinanceData,
  opts?: { list?: Employee[]; preserveOrder?: boolean },
): Array<Record<string, string | number>> {
  const idx = getFinanceIndex(data);
  const source = opts?.list ?? data.employees ?? [];
  const list = opts?.preserveOrder
    ? source
    : [...source].sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
  return list.map((e) => {
    const bank = idx.banksById.get(e.bankId);
    return {
      Name: e.name,
      Title: e.title,
      "Pay type": titleCase(e.payType),
      "Pay period":
        e.payPeriod === "weekly"
          ? "Weekly"
          : e.payPeriod === "biweekly"
            ? "Biweekly"
            : e.payPeriod === "semimonthly"
              ? "Twice a month"
              : "Monthly",
      Rate: e.rate / 100,
      Bank: bank?.nickname ?? "",
      "Hire date": formatDate(e.hireDate),
      Statutory: e.statutory ? "Yes" : "No",
      Status: e.active ? "Active" : "Inactive",
      Email: e.email,
      Phone: e.phone,
      Notes: e.notes,
    };
  });
}

export function trialBalanceRows(
  data: FinanceData,
  asOf?: string,
): Array<Record<string, string | number>> {
  return trialBalance(data, asOf).map((row) => ({
    Code: row.account.code,
    Account: row.account.name,
    Type: titleCase(row.account.type),
    Debit: row.debit / 100,
    Credit: row.credit / 100,
  }));
}

export function balanceSheetRows(
  data: FinanceData,
  asOf?: string,
): Array<Record<string, string | number>> {
  const bs = balanceSheet(data, asOf);
  const rows: Array<Record<string, string | number>> = [];
  for (const r of bs.assets) {
    rows.push({
      Section: "Assets",
      Code: r.account.code,
      Account: r.account.name,
      Amount: r.balance / 100,
    });
  }
  rows.push({ Section: "Assets", Code: "", Account: "Total Assets", Amount: bs.totalAssets / 100 });
  for (const r of bs.liabilities) {
    rows.push({
      Section: "Liabilities",
      Code: r.account.code,
      Account: r.account.name,
      Amount: r.balance / 100,
    });
  }
  rows.push({
    Section: "Liabilities",
    Code: "",
    Account: "Total Liabilities",
    Amount: bs.totalLiabilities / 100,
  });
  for (const r of bs.equity) {
    rows.push({
      Section: "Equity",
      Code: r.account.code,
      Account: r.account.name,
      Amount: r.balance / 100,
    });
  }
  if (bs.currentEarnings !== 0) {
    rows.push({
      Section: "Equity",
      Code: "",
      Account: "Current period earnings (unclosed P&L)",
      Amount: bs.currentEarnings / 100,
    });
  }
  rows.push({ Section: "Equity", Code: "", Account: "Total Equity", Amount: bs.totalEquity / 100 });
  rows.push({
    Section: "Total",
    Code: "",
    Account: "Total Liabilities & Equity",
    Amount: bs.totalLiabilitiesAndEquity / 100,
  });
  return rows;
}

export function cashFlowRows(
  data: FinanceData,
  from?: string,
  to?: string,
): Array<Record<string, string | number>> {
  const cf = cashFlowStatement(data, from, to);
  const rows: Array<Record<string, string | number>> = [
    {
      Section: "Summary",
      Date: from ? formatDate(from) : "",
      Description: "Beginning cash",
      Source: "",
      Amount: cf.beginningCash / 100,
    },
  ];
  for (const r of cf.operating) {
    rows.push({
      Section: "Operating",
      Date: formatDate(r.date),
      Description: r.description,
      Source: titleCase(r.sourceType),
      Amount: r.amount / 100,
    });
  }
  for (const r of cf.investing) {
    rows.push({
      Section: "Investing",
      Date: formatDate(r.date),
      Description: r.description,
      Source: titleCase(r.sourceType),
      Amount: r.amount / 100,
    });
  }
  for (const r of cf.financing) {
    rows.push({
      Section: "Financing",
      Date: formatDate(r.date),
      Description: r.description,
      Source: titleCase(r.sourceType),
      Amount: r.amount / 100,
    });
  }
  rows.push(
    {
      Section: "Summary",
      Date: "",
      Description: "Net operating cash",
      Source: "",
      Amount: cf.netOperating / 100,
    },
    {
      Section: "Summary",
      Date: "",
      Description: "Net investing cash",
      Source: "",
      Amount: cf.netInvesting / 100,
    },
    {
      Section: "Summary",
      Date: "",
      Description: "Net financing cash",
      Source: "",
      Amount: cf.netFinancing / 100,
    },
    {
      Section: "Summary",
      Date: to ? formatDate(to) : "",
      Description: "Ending cash",
      Source: "",
      Amount: cf.endingCash / 100,
    },
  );
  return rows;
}

export function cashRegisterRowsFromLines(
  data: FinanceData,
  lines: Array<{
    date: string;
    kind: keyof typeof KIND_LABEL;
    method?: ReceiptMethod;
    number: string;
    party: string;
    memo: string;
    bankId: string;
    payment: number;
    deposit: number;
    balance: number;
    status: string;
  }>,
): Array<Record<string, string | number>> {
  const idx = getFinanceIndex(data);
  return lines.map((line) => {
    const bank = idx.banksById.get(line.bankId);
    return {
      Date: line.kind === "opening" ? "Opening" : formatDate(line.date),
      Type: cashLineTypeLabel(line),
      Number: line.number,
      Payee: line.party,
      Memo: line.memo,
      Bank: bank?.nickname ?? "",
      Payment: line.payment / 100,
      Deposit: line.deposit / 100,
      Balance: line.balance / 100,
      Status: titleCase(line.status),
    };
  });
}

export function cashRegisterRows(
  data: FinanceData,
  bankId?: string,
): Array<Record<string, string | number>> {
  const book = cashBook(data, bankId);
  const lines = withRunningBalance(withOpening(book.lines, book.opening));
  return cashRegisterRowsFromLines(data, lines);
}

export const WORKSPACE_BACKUP_KIND = "prowtege-backup";
export const COMPANY_FILE_KIND = "prowtege-company";
export const COMPANY_FILE_VERSION = 16;

/** Flat tables in a company file. Parties do not nest transactions. Journal `lines` stay on the journal (two legs, one document). New ids are UUIDs. */
export const BOOKS_TABLES = [
  "settings",
  "banks",
  "accounts",
  "customers",
  "vendors",
  "employees",
  "invoices",
  "bills",
  "receipts",
  "checks",
  "journals",
  "budgetItems",
  "recurrences",
  "reconHistory",
  "closeHistory",
  "audit",
  "registerOrder",
  "nextNumbers",
] as const;

function companyBooksObject(data: FinanceData) {
  return {
    settings: data.settings,
    banks: data.banks,
    accounts: data.accounts,
    customers: data.customers,
    vendors: data.vendors,
    employees: data.employees ?? [],
    invoices: data.invoices,
    bills: data.bills,
    receipts: data.receipts,
    checks: data.checks,
    journals: data.journals,
    budgetItems: data.budgetItems,
    recurrences: data.recurrences ?? [],
    reconHistory: data.reconHistory ?? [],
    closeHistory: data.closeHistory ?? [],
    audit: data.audit ?? [],
    registerOrder: data.registerOrder ?? {},
    nextNumbers: data.nextNumbers,
  };
}

export function backupPayload(data: FinanceData): string {
  return JSON.stringify(
    {
      kind: COMPANY_FILE_KIND,
      version: COMPANY_FILE_VERSION,
      savedAt: new Date().toISOString(),
      books: companyBooksObject(data),
    },
    null,
    2,
  );
}

export function workspaceBackupPayload(state: {
  companies: Record<string, FinanceData>;
  companyOrder: string[];
  activeCompanyId: string;
}): string {
  const companies: Record<string, ReturnType<typeof companyBooksObject>> = {};
  for (const [id, data] of Object.entries(state.companies)) {
    companies[id] = companyBooksObject(data);
  }
  return JSON.stringify(
    {
      kind: WORKSPACE_BACKUP_KIND,
      version: COMPANY_FILE_VERSION,
      companies,
      companyOrder: state.companyOrder,
      activeCompanyId: state.activeCompanyId,
    },
    null,
    2,
  );
}

export type BackupFile =
  | { type: "company"; data: FinanceData }
  | {
      type: "workspace";
      companies: Record<string, FinanceData>;
      companyOrder: string[];
      activeCompanyId: string;
    };

function assertBalancedBackupJournals(books: FinanceData, label?: string): void {
  const prefix = label ? `${label}: ` : "";
  for (const j of books.journals ?? []) {
    if (!Array.isArray(j.lines)) {
      throw new Error(
        `${prefix}Backup contains a journal (${j.id || "unknown"}) without a lines array.`,
      );
    }
    let debit = 0;
    let credit = 0;
    for (const line of j.lines) {
      if (
        typeof line.debit !== "number" ||
        typeof line.credit !== "number" ||
        !Number.isSafeInteger(line.debit) ||
        !Number.isSafeInteger(line.credit) ||
        line.debit < 0 ||
        line.credit < 0
      ) {
        throw new Error(
          `${prefix}Backup contains an invalid journal line amount in ${j.id || "unknown"}.`,
        );
      }
      debit += line.debit;
      credit += line.credit;
    }
    if (debit !== credit) {
      throw new Error(
        `${prefix}Backup contains an unbalanced journal (${j.id || "unknown"}: debit ${debit} != credit ${credit}).`,
      );
    }
  }
}

export function parseBackupFile(raw: string): BackupFile {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("That file is not valid JSON.");
  }
  const validated = validateBackupJson(parsed);
  if (validated.type === "workspace") {
    const companies: Record<string, FinanceData> = {};
    for (const [id, books] of Object.entries(validated.companies)) {
      const normalized = normalizeBooks(books);
      assertBalancedBackupJournals(normalized, normalized.settings.companyName || id);
      companies[id] = normalized;
    }
    if (Object.keys(companies).length === 0) throw new Error("Backup has no companies.");
    const order = (
      Array.isArray(validated.companyOrder)
        ? validated.companyOrder.filter((id): id is string => typeof id === "string")
        : Object.keys(companies)
    ).filter((id) => companies[id]);
    for (const id of Object.keys(companies)) {
      if (!order.includes(id)) order.push(id);
    }
    const active =
      typeof validated.activeCompanyId === "string" && companies[validated.activeCompanyId]
        ? validated.activeCompanyId
        : order[0];
    return { type: "workspace", companies, companyOrder: order, activeCompanyId: active };
  }
  const normalized = normalizeBooks(validated.books);
  assertBalancedBackupJournals(normalized, normalized.settings.companyName);
  return { type: "company", data: normalized };
}

export function parseBackup(raw: string): FinanceData {
  const file = parseBackupFile(raw);
  if (file.type === "company") return file.data;
  return file.companies[file.activeCompanyId] ?? Object.values(file.companies)[0];
}

const MERGE_TABLES = [
  "banks",
  "customers",
  "vendors",
  "employees",
  "invoices",
  "bills",
  "receipts",
  "checks",
  "journals",
  "budgetItems",
  "recurrences",
  "reconHistory",
] as const;

/** Union by id: keep local on conflict, add incoming-only rows. Settings stay local. */
export function mergeBooks(
  local: FinanceData,
  incoming: FinanceData,
): { data: FinanceData; added: number; skipped: number } {
  let added = 0;
  let skipped = 0;
  const next: FinanceData = { ...local };

  // Deduplicate accounts by id. Non-bank accounts deduplicate by code; distinct bank GL accounts
  // get a fresh unused GL code instead of merging two different banks onto the same cash account.
  const localAccounts = local.accounts ?? [];
  const localBankById = new Map((local.banks ?? []).map((b) => [b.id, b]));
  const accountIds = new Set(localAccounts.map((a) => a.id));
  const usedCodes = new Set(localAccounts.map((a) => a.code));
  const accountByCode = new Map(localAccounts.map((a) => [a.code, a.id]));
  const localBankAcctByBankId = new Map(
    localAccounts.filter((a) => a.bankId).map((a) => [a.bankId!, a.id]),
  );
  const accountRemap = new Map<string, string>();
  const extraAccounts = [...localAccounts];
  for (const acct of incoming.accounts ?? []) {
    if (accountIds.has(acct.id)) {
      skipped += 1;
      continue;
    }
    if (acct.bankId && localBankById.has(acct.bankId)) {
      const localBankAcct = localBankAcctByBankId.get(acct.bankId);
      if (localBankAcct) accountRemap.set(acct.id, localBankAcct);
      skipped += 1;
      continue;
    }
    const existingByCode = acct.code ? accountByCode.get(acct.code) : undefined;
    if (existingByCode && !acct.bankId) {
      accountRemap.set(acct.id, existingByCode);
      skipped += 1;
      continue;
    }
    let finalCode = acct.code;
    if (acct.bankId && usedCodes.has(acct.code)) {
      let n = 1000;
      while (usedCodes.has(String(n))) n += 10;
      finalCode = String(n);
    }
    accountIds.add(acct.id);
    if (finalCode) {
      usedCodes.add(finalCode);
      if (!acct.bankId) accountByCode.set(finalCode, acct.id);
    }
    extraAccounts.push(finalCode === acct.code ? acct : { ...acct, code: finalCode });
    added += 1;
  }
  next.accounts = extraAccounts;

  const closedThrough = (local.settings?.closedThrough ?? "").trim();
  const isClosedDoc = (date?: string) => Boolean(closedThrough && date && date <= closedThrough);
  const remapAcct = (id: string) => accountRemap.get(id) ?? id;
  const skippedInvoiceIds = new Set<string>();
  const localInvoiceIds = new Set((local.invoices ?? []).map((i) => i.id));
  const orphanJournalIds = new Set<string>();
  const skippedPrimaryJournals = new Set<string>();
  const markSkippedJournal = (jid?: string) => {
    if (!jid) return;
    orphanJournalIds.add(jid);
    skippedPrimaryJournals.add(jid);
  };
  for (const inv of incoming.invoices ?? []) {
    if (
      localInvoiceIds.has(inv.id) ||
      isClosedDoc(inv.date) ||
      (inv.payments ?? []).some((p) => isClosedDoc(p.date))
    ) {
      skippedInvoiceIds.add(inv.id);
      markSkippedJournal(inv.journalId);
      for (const p of inv.payments ?? []) markSkippedJournal(p.journalId);
    }
  }
  const localBillIds = new Set((local.bills ?? []).map((b) => b.id));
  const skippedBillIds = new Set<string>();
  for (const bill of incoming.bills ?? []) {
    if (
      localBillIds.has(bill.id) ||
      isClosedDoc(bill.date) ||
      (bill.payments ?? []).some((p) => isClosedDoc(p.date))
    ) {
      skippedBillIds.add(bill.id);
      markSkippedJournal(bill.journalId);
      for (const p of bill.payments ?? []) markSkippedJournal(p.journalId);
    }
  }
  const localCheckIds = new Set((local.checks ?? []).map((c) => c.id));
  const skippedCheckIds = new Set<string>();
  for (const chk of incoming.checks ?? []) {
    if (localCheckIds.has(chk.id) || isClosedDoc(chk.issueDate)) {
      skippedCheckIds.add(chk.id);
      markSkippedJournal(chk.journalId);
      markSkippedJournal(chk.reversalJournalId);
    }
  }
  const localReceiptIds = new Set((local.receipts ?? []).map((r) => r.id));
  const orphanReceiptIds = new Set<string>();
  for (const r of incoming.receipts ?? []) {
    const hasSkippedGroupedInvoice = (r.applications ?? []).some((a) =>
      skippedInvoiceIds.has(a.invoiceId),
    );
    if (
      (r.invoiceId && skippedInvoiceIds.has(r.invoiceId)) ||
      hasSkippedGroupedInvoice ||
      localReceiptIds.has(r.id) ||
      isClosedDoc(r.date)
    ) {
      orphanReceiptIds.add(r.id);
      markSkippedJournal(r.journalId);
      markSkippedJournal(r.reversalJournalId);
    }
  }
  for (const j of incoming.journals ?? []) {
    const isExistingBankOpening =
      j.sourceType === "opening" && j.sourceId && localBankById.has(j.sourceId);
    const isUnclosedYearEndClose =
      j.sourceType === "close" && (!closedThrough || j.date > closedThrough);
    if (
      isClosedDoc(j.date) ||
      isExistingBankOpening ||
      isUnclosedYearEndClose ||
      (j.sourceType === "reversal" && j.sourceId && skippedPrimaryJournals.has(j.sourceId))
    ) {
      orphanJournalIds.add(j.id);
    }
  }

  const localReconKeys = new Set(
    (local.reconHistory ?? []).map((r) => `${r.bankId}:${r.statementDate}`),
  );
  for (const table of MERGE_TABLES) {
    const loc = (local[table] ?? []) as Array<{ id: string }>;
    const ids = new Set(loc.map((row) => row.id));
    const extra: Array<{ id: string }> = [];
    for (const rawRow of (incoming[table] ?? []) as Array<{ id: string }>) {
      if (ids.has(rawRow.id)) {
        skipped += 1;
        continue;
      }
      if (
        (table === "invoices" && skippedInvoiceIds.has(rawRow.id)) ||
        (table === "bills" && skippedBillIds.has(rawRow.id)) ||
        (table === "checks" && skippedCheckIds.has(rawRow.id)) ||
        (table === "receipts" && orphanReceiptIds.has(rawRow.id)) ||
        (table === "journals" && orphanJournalIds.has(rawRow.id))
      ) {
        skipped += 1;
        continue;
      }
      if (table === "reconHistory") {
        const rec = rawRow as unknown as FinanceData["reconHistory"][number];
        const key = `${rec.bankId}:${rec.statementDate}`;
        if (isClosedDoc(rec.statementDate) || localReconKeys.has(key)) {
          skipped += 1;
          continue;
        }
        localReconKeys.add(key);
      }
      let row = rawRow;
      if (table === "invoices" && orphanJournalIds.size > 0) {
        const inv = rawRow as unknown as FinanceData["invoices"][number];
        if ((inv.payments ?? []).some((p) => p.journalId && orphanJournalIds.has(p.journalId))) {
          const keptPayments = (inv.payments ?? []).filter(
            (p) => !p.journalId || !orphanJournalIds.has(p.journalId),
          );
          const total = invoiceTotal(incoming, inv.id);
          const paid = keptPayments.reduce((s, p) => s + p.amount, 0);
          const nextStatus =
            inv.status === "void" || inv.status === "draft"
              ? inv.status
              : paid <= 0
                ? "sent"
                : paid >= total
                  ? "paid"
                  : "partial";
          row = { ...inv, payments: keptPayments, status: nextStatus } as unknown as { id: string };
        }
      }
      if (accountRemap.size > 0) {
        if (table === "journals") {
          const j = rawRow as unknown as FinanceData["journals"][number];
          row = {
            ...j,
            lines: (j.lines ?? []).map((l) => ({ ...l, accountId: remapAcct(l.accountId) })),
          } as unknown as { id: string };
        } else if (
          table === "banks" ||
          table === "checks" ||
          table === "bills" ||
          table === "receipts" ||
          table === "recurrences" ||
          table === "budgetItems"
        ) {
          const doc = rawRow as unknown as { accountId?: string };
          if (doc.accountId)
            row = { ...doc, accountId: remapAcct(doc.accountId) } as unknown as { id: string };
        }
      }
      ids.add(row.id);
      extra.push(row);
      added += 1;
    }
    (next as unknown as Record<string, unknown>)[table] = extra.length ? [...loc, ...extra] : loc;
  }

  // Keep local closeHistory snapshots intact (skip duplicates, closed-date conflicts,
  // snapshots past local closedThrough, and snapshots whose closing journal was dropped).
  const localClose = local.closeHistory ?? [];
  const closeThroughs = new Set(localClose.map((s) => s.through));
  const extraClose = [...localClose];
  for (const snap of incoming.closeHistory ?? []) {
    const droppedJournal = Boolean(snap.journalId && orphanJournalIds.has(snap.journalId));
    const beyondLocalClose = Boolean(closedThrough && snap.through > closedThrough);
    if (
      closeThroughs.has(snap.through) ||
      isClosedDoc(snap.through) ||
      droppedJournal ||
      beyondLocalClose
    ) {
      skipped += 1;
      continue;
    }
    closeThroughs.add(snap.through);
    extraClose.push(snap);
    added += 1;
  }
  next.closeHistory = extraClose;

  const localAudit = local.audit ?? [];
  const auditIds = new Set(localAudit.map((ev) => ev.id));
  const extraAudit = [...localAudit];
  for (const ev of incoming.audit ?? []) {
    if (auditIds.has(ev.id)) {
      skipped += 1;
      continue;
    }
    auditIds.add(ev.id);
    extraAudit.push(ev);
    added += 1;
  }
  next.audit = extraAudit;

  next.registerOrder = { ...(incoming.registerOrder ?? {}), ...(local.registerOrder ?? {}) };
  const inChecks = incoming.nextNumbers?.check ?? {};
  const locChecks = local.nextNumbers?.check ?? {};
  const check: Record<string, number> = { ...inChecks };
  for (const [bankId, n] of Object.entries(locChecks)) {
    check[bankId] = Math.max(n, inChecks[bankId] ?? 0);
  }
  next.nextNumbers = {
    invoice: Math.max(local.nextNumbers?.invoice ?? 1, incoming.nextNumbers?.invoice ?? 1),
    receipt: Math.max(local.nextNumbers?.receipt ?? 1, incoming.nextNumbers?.receipt ?? 1),
    bill: Math.max(local.nextNumbers?.bill ?? 1, incoming.nextNumbers?.bill ?? 1),
    check,
  };
  return { data: normalizeBooks(next), added, skipped };
}

export function auditRows(data: FinanceData): Array<Record<string, string | number>> {
  return (data.audit ?? []).map((ev) => ({
    When: new Date(ev.at).toISOString(),
    Who: ev.who || "this browser",
    Action: ev.action,
    Detail: ev.detail,
    Old: ev.old ?? "",
    New: ev.new ?? "",
  }));
}

export function isTauriDesktop(): boolean {
  if (typeof window === "undefined") return false;
  const w = window as unknown as { __TAURI_INTERNALS__?: unknown; __TAURI__?: unknown };
  const hasTauri = Boolean(
    w.__TAURI_INTERNALS__ || w.__TAURI__ || /Tauri/i.test(navigator.userAgent || ""),
  );
  return hasTauri && !/Android/i.test(navigator.userAgent || "");
}

type FilePickerWindow = Window & {
  showSaveFilePicker?: (opts: {
    suggestedName?: string;
    types?: Array<{ description: string; accept: Record<string, string[]> }>;
  }) => Promise<{
    createWritable: () => Promise<{
      write: (data: string) => Promise<void>;
      close: () => Promise<void>;
    }>;
  }>;
};

export async function saveCompanyFile(
  filename: string,
  content: string,
): Promise<"saved" | "downloaded"> {
  if (hasAndroidBridge()) {
    const res = await saveViaAndroidBridge(filename, content, "application/json");
    if (res === "aborted") throw new DOMException("The user aborted a request.", "AbortError");
    return "saved";
  }
  if (isTauriDesktop()) {
    const [{ save }, { writeTextFile }] = await Promise.all([
      import("@tauri-apps/plugin-dialog"),
      import("@tauri-apps/plugin-fs"),
    ]);
    const path = await save({
      defaultPath: filename,
      filters: [{ name: "Prowtege backup", extensions: ["json"] }],
    });
    if (!path) throw new DOMException("The user aborted a request.", "AbortError");
    await writeTextFile(path, content);
    return "saved";
  }
  const w = window as FilePickerWindow;
  try {
    if (typeof w.showSaveFilePicker === "function") {
      const handle = await w.showSaveFilePicker({
        suggestedName: filename,
        types: [{ description: "Company file", accept: { "application/json": [".json"] } }],
      });
      const writable = await handle.createWritable();
      await writable.write(content);
      await writable.close();
      return "saved";
    }
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") throw err;
  }
  try {
    const ok = await downloadText(filename, content, "application/json");
    if (!ok) throw new DOMException("The user aborted a request.", "AbortError");
    return "downloaded";
  } catch (downloadErr) {
    if (downloadErr instanceof DOMException && downloadErr.name === "AbortError") throw downloadErr;
    if (isMobileOrAndroid()) {
      const shared = await tryWebShareFile(filename, content, "application/json");
      if (shared === "shared") return "saved";
    }
    throw downloadErr;
  }
}
