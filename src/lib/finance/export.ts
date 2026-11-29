import { formatDate, titleCase } from "./format";
import { getFinanceIndex } from "./index-cache";
import {
  billBalance,
  bookByBankId,
  customerOpenBalance,
  invoiceBalance,
  invoiceSubtotal,
  invoiceTax,
  invoiceTotal,
  trialBalance,
  vendorOpenBalance,
} from "./ledger";
import { normalizeBooks } from "./normalize";
import { cashRegisterLines, KIND_LABEL, openingForBanks, withOpening, withRunningBalance } from "./register";
import { validateBackupJson } from "./schemas";
import type { FinanceData } from "./types";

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

export async function downloadText(filename: string, content: string, mime: string): Promise<boolean> {
  if (typeof window !== "undefined" && "__TAURI_INTERNALS__" in window) {
    try {
      const [{ save }, { writeTextFile }] = await Promise.all([
        import("@tauri-apps/plugin-dialog"),
        import("@tauri-apps/plugin-fs"),
      ]);
      const picked = await save({ defaultPath: filename });
      if (!picked) return false;
      await writeTextFile(picked, content);
      return true;
    } catch {
      // Fall back to standard blob download if native dialog/fs fails.
    }
  }
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return true;
}

export function isMobileOrAndroid(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent || "";
  return /Android|iPhone|iPad|iPod/i.test(ua);
}

async function tryWebShareFile(
  filename: string,
  content: string,
  mime: string,
): Promise<"shared" | "unsupported"> {
  if (typeof navigator === "undefined" || typeof navigator.share !== "function" || typeof File === "undefined") {
    return "unsupported";
  }
  const file = new File([content], filename, { type: mime });
  try {
    if (typeof navigator.canShare === "function" && !navigator.canShare({ files: [file] })) {
      return "unsupported";
    }
    await navigator.share({ files: [file], title: filename });
    return "shared";
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") throw err;
    return "unsupported";
  }
}

export async function exportCsv(filename: string, rows: Array<Record<string, string | number>>): Promise<boolean> {
  // toCsv() already includes a single UTF-8 BOM (\uFEFF) for Excel; do not prepend a second BOM.
  const csv = toCsv(rows);
  if (isMobileOrAndroid()) {
    try {
      const res = await tryWebShareFile(filename, csv, "text/csv;charset=utf-8");
      if (res === "shared") return true;
      return await downloadText(filename, csv, "text/csv;charset=utf-8");
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return false;
      return await downloadText(filename, csv, "text/csv;charset=utf-8");
    }
  }
  return downloadText(filename, csv, "text/csv;charset=utf-8");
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

export function ledgerRows(data: FinanceData): Array<Record<string, string | number>> {
  const idx = getFinanceIndex(data);
  const rows: Array<Record<string, string | number>> = [];
  const sorted = [...data.journals].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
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

export function customerRows(data: FinanceData): Array<Record<string, string | number>> {
  return [...data.customers]
    .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name))
    .map((c) => ({
      Name: c.name,
      Contact: c.contact,
      Email: c.email,
      Phone: c.phone,
      Address: c.address,
      Terms: c.terms,
      "Open balance": customerOpenBalance(data, c.id) / 100,
      Notes: c.notes,
    }));
}

export function vendorRows(data: FinanceData): Array<Record<string, string | number>> {
  return [...data.vendors]
    .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name))
    .map((v) => ({
      Name: v.name,
      Contact: v.contact,
      Email: v.email,
      Phone: v.phone,
      Address: v.address,
      Terms: v.terms,
      "Account #": v.accountNumber,
      "Open balance": vendorOpenBalance(data, v.id) / 100,
      Notes: v.notes,
    }));
}

export function receiptRows(data: FinanceData): Array<Record<string, string | number>> {
  const idx = getFinanceIndex(data);
  return [...data.receipts]
    .sort((a, b) => b.date.localeCompare(a.date) || b.number.localeCompare(a.number))
    .map((r) => {
      const bank = idx.banksById.get(r.bankId);
      const kindLabel = r.kind === "cash-sale" ? "Cash Sale" : r.kind === "safekeep" ? "Safekeep" : "On Account";
      return {
        Number: r.number,
        Date: formatDate(r.date),
        Kind: kindLabel,
        Method: r.method === "echeck" ? "E-Check" : titleCase(r.method),
        "Check #": r.checkNumber || "",
        From: r.receivedFrom,
        Bank: r.status === "held" ? "On hand (safekeep)" : bank?.nickname ?? "",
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

export function bankRows(data: FinanceData): Array<Record<string, string | number>> {
  const byBank = bookByBankId(data);
  return data.banks.map((b) => ({
    Name: b.name,
    Nickname: b.nickname,
    "Account #": b.accountNumber,
    Opening: b.openingBalance / 100,
    "Book balance": (byBank[b.id] ?? 0) / 100,
    Archived: b.archived ? "Yes" : "No",
  }));
}

export function employeeRows(data: FinanceData): Array<Record<string, string | number>> {
  const idx = getFinanceIndex(data);
  return [...(data.employees ?? [])]
    .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name))
    .map((e) => {
      const bank = idx.banksById.get(e.bankId);
      return {
        Name: e.name,
        Title: e.title,
        "Pay type": titleCase(e.payType),
        "Pay period": e.payPeriod === "semimonthly" ? "Semi-monthly" : "Monthly",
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

export function trialBalanceRows(data: FinanceData, asOf?: string): Array<Record<string, string | number>> {
  return trialBalance(data, asOf).map((row) => ({
    Code: row.account.code,
    Account: row.account.name,
    Type: titleCase(row.account.type),
    Debit: row.debit / 100,
    Credit: row.credit / 100,
  }));
}

export function cashRegisterRows(data: FinanceData, bankId?: string): Array<Record<string, string | number>> {
  const idx = getFinanceIndex(data);
  const opening = openingForBanks(data, bankId);
  const lines = withRunningBalance(withOpening(cashRegisterLines(data, bankId), opening));
  return lines.map((line) => {
    const bank = idx.banksById.get(line.bankId);
    return {
      Date: line.kind === "opening" ? "Opening" : formatDate(line.date),
      Type: KIND_LABEL[line.kind],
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
      companies[id] = normalizeBooks(books);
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
  return { type: "company", data: normalizeBooks(validated.books) };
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
export function mergeBooks(local: FinanceData, incoming: FinanceData): { data: FinanceData; added: number; skipped: number } {
  let added = 0;
  let skipped = 0;
  const next: FinanceData = { ...local };

  // Deduplicate accounts by id and code, remapping any matched code to local id.
  const localAccounts = local.accounts ?? [];
  const accountIds = new Set(localAccounts.map((a) => a.id));
  const accountByCode = new Map(localAccounts.map((a) => [a.code, a.id]));
  const accountRemap = new Map<string, string>();
  const extraAccounts = [...localAccounts];
  for (const acct of incoming.accounts ?? []) {
    if (accountIds.has(acct.id)) {
      skipped += 1;
      continue;
    }
    const existingByCode = acct.code ? accountByCode.get(acct.code) : undefined;
    if (existingByCode) {
      accountRemap.set(acct.id, existingByCode);
      skipped += 1;
      continue;
    }
    accountIds.add(acct.id);
    if (acct.code) accountByCode.set(acct.code, acct.id);
    extraAccounts.push(acct);
    added += 1;
  }
  next.accounts = extraAccounts;

  const remapAcct = (id: string) => accountRemap.get(id) ?? id;
  const skippedInvoiceIds = new Set<string>();
  const localInvoiceIds = new Set((local.invoices ?? []).map((i) => i.id));
  for (const inv of incoming.invoices ?? []) {
    if (localInvoiceIds.has(inv.id)) skippedInvoiceIds.add(inv.id);
  }
  const orphanReceiptIds = new Set<string>();
  const orphanJournalIds = new Set<string>();
  for (const r of incoming.receipts ?? []) {
    if (r.invoiceId && skippedInvoiceIds.has(r.invoiceId)) {
      orphanReceiptIds.add(r.id);
      if (r.journalId) orphanJournalIds.add(r.journalId);
      if (r.reversalJournalId) orphanJournalIds.add(r.reversalJournalId);
    }
  }

  for (const table of MERGE_TABLES) {
    const loc = (local[table] ?? []) as Array<{ id: string }>;
    const ids = new Set(loc.map((row) => row.id));
    const extra: Array<{ id: string }> = [];
    for (const rawRow of (incoming[table] ?? []) as Array<{ id: string }>) {
      if (ids.has(rawRow.id)) {
        skipped += 1;
        continue;
      }
      if (table === "receipts" && orphanReceiptIds.has(rawRow.id)) {
        skipped += 1;
        continue;
      }
      if (table === "journals" && orphanJournalIds.has(rawRow.id)) {
        skipped += 1;
        continue;
      }
      let row = rawRow;
      if (accountRemap.size > 0) {
        if (table === "journals") {
          const j = rawRow as unknown as FinanceData["journals"][number];
          row = { ...j, lines: (j.lines ?? []).map((l) => ({ ...l, accountId: remapAcct(l.accountId) })) } as unknown as { id: string };
        } else if (table === "checks" || table === "bills" || table === "recurrences") {
          const doc = rawRow as unknown as { accountId?: string };
          if (doc.accountId) row = { ...doc, accountId: remapAcct(doc.accountId) } as unknown as { id: string };
        } else if (table === "budgetItems") {
          const bud = rawRow as unknown as { accountId?: string };
          if (bud.accountId) row = { ...bud, accountId: remapAcct(bud.accountId) } as unknown as { id: string };
        }
      }
      ids.add(row.id);
      extra.push(row);
      added += 1;
    }
    (next as unknown as Record<string, unknown>)[table] = extra.length ? [...loc, ...extra] : loc;
  }

  const localClose = local.closeHistory ?? [];
  const closeThroughs = new Set(localClose.map((s) => s.through));
  const extraClose = [...localClose];
  for (const snap of incoming.closeHistory ?? []) {
    if (closeThroughs.has(snap.through)) {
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
  const hasTauri = Boolean(w.__TAURI_INTERNALS__ || w.__TAURI__ || /Tauri/i.test(navigator.userAgent || ""));
  return hasTauri && !/Android/i.test(navigator.userAgent || "");
}

type FilePickerWindow = Window & {
  showSaveFilePicker?: (opts: {
    suggestedName?: string;
    types?: Array<{ description: string; accept: Record<string, string[]> }>;
  }) => Promise<{ createWritable: () => Promise<{ write: (data: string) => Promise<void>; close: () => Promise<void> }> }>;
};

export async function saveCompanyFile(filename: string, content: string): Promise<"saved" | "downloaded"> {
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
  if (isMobileOrAndroid()) {
    const shared = await tryWebShareFile(filename, content, "application/json");
    if (shared === "shared") return "saved";
  }
  downloadText(filename, content, "application/json");
  return "downloaded";
}

