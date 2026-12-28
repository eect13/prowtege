import { makeJournal } from "./ledger";
import { validateYearArchiveJson } from "./schemas";
import type {
  Bill,
  CheckRecord,
  FinanceData,
  Invoice,
  JournalEntry,
  Receipt,
  ReconStatement,
} from "./types";

export const YEAR_ARCHIVE_KIND = "prowtege-year";

export interface YearArchive {
  kind: typeof YEAR_ARCHIVE_KIND;
  version: 1;
  through: string;
  condensedJournalId?: string;
  condensedJournalIds?: string[];
  savedAt: string;
  companyName: string;
  invoices: Invoice[];
  bills: Bill[];
  receipts: Receipt[];
  checks: CheckRecord[];
  journals: JournalEntry[];
  reconHistory: ReconStatement[];
}

export interface PackedYear {
  data: FinanceData;
  archive: YearArchive;
  removed: number;
  beforeBytes: number;
  afterBytes: number;
}

function utf8Size(value: unknown): number {
  return new TextEncoder().encode(JSON.stringify(value)).length;
}

function netsOf(journals: JournalEntry[]): Map<string, number> {
  const nets = new Map<string, number>();
  for (const journal of journals) {
    for (const line of journal.lines) {
      const next = (nets.get(line.accountId) ?? 0) + line.debit - line.credit;
      if (next === 0) nets.delete(line.accountId);
      else nets.set(line.accountId, next);
    }
  }
  return nets;
}

function sameNets(a: Map<string, number>, b: Map<string, number>): boolean {
  if (a.size !== b.size) return false;
  for (const [id, net] of a) if (b.get(id) !== net) return false;
  return true;
}

function journalNets(journal: JournalEntry): Map<string, number> {
  return netsOf([journal]);
}

/**
 * Move a closed year out of the hot file. Open documents, budgets, and the roster stay.
 * One condensed journal keeps every account balance. Restore puts the year back.
 */
export function archiveClosedYear(data: FinanceData, throughDate: string): PackedYear {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(throughDate)) throw new Error("Pick a valid date.");
  const closed = (data.settings.closedThrough ?? "").trim();
  if (!closed || closed < throughDate) {
    throw new Error(
      "Close the books through that date first. Packing only takes a closed year out of the file.",
    );
  }

  const journalDateById = new Map(data.journals.map((j) => [j.id, j.date]));
  const receiptsByInvoice = new Map<string, Receipt[]>();
  const addReceiptInvoice = (iid: string, r: Receipt) => {
    if (!iid) return;
    const list = receiptsByInvoice.get(iid);
    if (list) list.push(r);
    else receiptsByInvoice.set(iid, [r]);
  };
  for (const r of data.receipts) {
    if (r.applications && r.applications.length > 0) {
      for (const app of r.applications) addReceiptInvoice(app.invoiceId, r);
    } else if (r.invoiceId) {
      addReceiptInvoice(r.invoiceId, r);
    }
  }
  const jWithin = (id?: string) => !id || (journalDateById.get(id) ?? "") <= throughDate;

  // Banks that have been reconciled at least once need unreconciled cash items kept live
  // so deposits in transit and outstanding checks still clear on the next statement.
  // Banks that have never been reconciled pack cleanly into the condensed opening journal.
  const reconciledBanks = new Set<string>();
  for (const bank of data.banks) {
    if (bank.lastStatementDate) reconciledBanks.add(bank.id);
  }
  for (const rec of data.reconHistory ?? []) {
    if (rec.bankId) reconciledBanks.add(rec.bankId);
  }
  const mustKeepForRecon = (bankId: string, recon?: string) =>
    reconciledBanks.has(bankId) && recon !== "reconciled";

  const keptStatementLines = new Set<string>();
  for (const rec of data.reconHistory ?? []) {
    if ((rec.statementDate || "") > throughDate) {
      for (const l of rec.lines ?? []) keptStatementLines.add(`${l.kind}:${l.sourceId}`);
    }
  }

  const reversalDateBySource = new Map<string, string>();
  for (const j of data.journals) {
    if (j.sourceType === "reversal" && j.sourceId) {
      const prev = reversalDateBySource.get(j.sourceId);
      if (!prev || j.date > prev) reversalDateBySource.set(j.sourceId, j.date);
    }
  }
  const revWithin = (sourceId?: string) => {
    if (!sourceId) return true;
    const revDate = reversalDateBySource.get(sourceId);
    return !revDate || revDate <= throughDate;
  };

  const eligibleInvoiceIds = new Set(
    data.invoices
      .filter((i) => {
        if ((i.status !== "paid" && i.status !== "void") || i.date > throughDate) return false;
        if (
          i.payments.some(
            (p) => p.date > throughDate || !jWithin(p.journalId) || !revWithin(p.journalId),
          )
        )
          return false;
        const linked = receiptsByInvoice.get(i.id) ?? [];
        if (
          linked.some(
            (r) =>
              r.status === "held" ||
              r.date > throughDate ||
              !jWithin(r.journalId) ||
              !jWithin(r.reversalJournalId) ||
              keptStatementLines.has(`${r.kind === "payment" ? "payment" : "receipt"}:${r.id}`) ||
              (r.status !== "void" && mustKeepForRecon(r.bankId, r.recon)),
          )
        ) {
          return false;
        }
        return jWithin(i.journalId) && revWithin(i.journalId);
      })
      .map((i) => i.id),
  );
  // Fixed-point loop: any invoice sharing a grouped payment receipt with a still-kept invoice
  // (including transitively across multiple grouped receipts) stays live so every receipt stays intact.
  const dropInvoices = new Set(eligibleInvoiceIds);
  let changed = true;
  while (changed) {
    changed = false;
    for (const id of [...dropInvoices]) {
      const linked = receiptsByInvoice.get(id) ?? [];
      if (
        linked.some((r) => (r.applications ?? []).some((app) => !dropInvoices.has(app.invoiceId)))
      ) {
        dropInvoices.delete(id);
        changed = true;
      }
    }
  }
  const dropReceipts = new Set(
    data.receipts
      .filter((r) => {
        if (r.status === "held") return false;
        if (keptStatementLines.has(`${r.kind === "payment" ? "payment" : "receipt"}:${r.id}`))
          return false;
        // Keep unreconciled posted receipts live on reconciled banks so deposits in transit still clear.
        if (r.status !== "void" && mustKeepForRecon(r.bankId, r.recon)) return false;
        const linkedInvIds =
          r.applications && r.applications.length > 0
            ? r.applications.map((a) => a.invoiceId)
            : r.invoiceId
              ? [r.invoiceId]
              : [];
        if (linkedInvIds.length > 0) return linkedInvIds.every((iid) => dropInvoices.has(iid));
        if (r.date > throughDate || !jWithin(r.journalId) || !jWithin(r.reversalJournalId))
          return false;
        if (r.kind === "cash-sale") return true;
        if (r.kind === "safekeep" && (r.status === "posted" || r.status === "void")) return true;
        if (r.kind === "payment" && r.status === "void") return true;
        return false;
      })
      .map((r) => r.id),
  );
  const dropBills = new Set(
    data.bills
      .filter((b) => {
        if ((b.status !== "paid" && b.status !== "void") || b.date > throughDate) return false;
        if (
          b.payments.some(
            (p) => p.date > throughDate || !jWithin(p.journalId) || !revWithin(p.journalId),
          )
        )
          return false;
        if (b.payments.some((p) => keptStatementLines.has(`bill-payment:${p.id}`))) return false;
        // Keep bills with any unreconciled cash payment on reconciled banks live so they clear on future statements.
        if (b.status !== "void" && b.payments.some((p) => mustKeepForRecon(p.bankId, p.recon)))
          return false;
        return jWithin(b.journalId) && revWithin(b.journalId);
      })
      .map((b) => b.id),
  );
  const dropChecks = new Set(
    data.checks
      .filter(
        (c) =>
          c.status !== "pending" &&
          !keptStatementLines.has(`check:${c.id}`) &&
          (c.status === "voided" ||
            c.status === "bounced" ||
            !mustKeepForRecon(c.bankId, c.recon)) &&
          c.issueDate <= throughDate &&
          jWithin(c.journalId) &&
          jWithin(c.reversalJournalId),
      )
      .map((c) => c.id),
  );

  // Build bank-account map so we never condense unreconciled direct bank journals on reconciled banks.
  const bankByAccountId = new Map<string, string>();
  for (const a of data.accounts) {
    if (a.bankId) bankByAccountId.set(a.id, a.bankId);
  }
  const hasUnreconciledBankLeg = (j: JournalEntry): boolean => {
    const isManualReversal = j.sourceType === "reversal" && Boolean(j.reconByBank);
    if (
      j.sourceType !== "deposit" &&
      j.sourceType !== "expense" &&
      j.sourceType !== "transfer" &&
      j.sourceType !== "manual" &&
      !isManualReversal
    ) {
      return false;
    }
    const legMap = j.reconByBank ?? {};
    for (const line of j.lines) {
      const bid = bankByAccountId.get(line.accountId);
      if (!bid) continue;
      const legRecon = legMap[bid] ?? j.recon ?? "pending";
      if (mustKeepForRecon(bid, legRecon)) return true;
    }
    return false;
  };

  const keepJournalIds = new Set<string>();
  const note = (id?: string) => {
    if (id) keepJournalIds.add(id);
  };
  for (const invoice of data.invoices) {
    if (dropInvoices.has(invoice.id)) continue;
    note(invoice.journalId);
    for (const pay of invoice.payments) note(pay.journalId);
  }
  for (const receipt of data.receipts) {
    if (dropReceipts.has(receipt.id)) continue;
    note(receipt.journalId);
    note(receipt.reversalJournalId);
  }
  for (const bill of data.bills) {
    if (dropBills.has(bill.id)) continue;
    note(bill.journalId);
    for (const pay of bill.payments) note(pay.journalId);
  }
  for (const check of data.checks) {
    if (dropChecks.has(check.id)) continue;
    note(check.journalId);
    note(check.reversalJournalId);
  }

  const dropJournalIds = new Set<string>();
  for (const journal of data.journals) {
    if (
      journal.sourceType === "condensed" ||
      journal.sourceType === "opening" ||
      journal.sourceType === "close"
    )
      continue;
    if (journal.date > throughDate) continue;
    if (keepJournalIds.has(journal.id)) continue;
    if (keptStatementLines.has(`${journal.sourceType}:${journal.id}`)) continue;
    if (
      journal.sourceType === "manual" &&
      (keptStatementLines.has(`deposit:${journal.id}`) ||
        keptStatementLines.has(`expense:${journal.id}`))
    ) {
      continue;
    }
    if (hasUnreconciledBankLeg(journal)) continue;
    dropJournalIds.add(journal.id);
  }
  for (const journal of data.journals) {
    if (
      journal.sourceType === "reversal" &&
      journal.date <= throughDate &&
      journal.sourceId &&
      dropJournalIds.has(journal.sourceId)
    ) {
      if (!keepJournalIds.has(journal.id)) dropJournalIds.add(journal.id);
    }
  }

  const droppedJournals = data.journals.filter((j) => dropJournalIds.has(j.id));
  const removed =
    dropInvoices.size +
    dropReceipts.size +
    dropBills.size +
    dropChecks.size +
    droppedJournals.length;
  if (removed === 0) throw new Error("Nothing closed on or before that date.");

  const beforeBytes = utf8Size(data);
  let journals = data.journals.filter((j) => !dropJournalIds.has(j.id));

  // Partition condensed nets by active closeHistory boundaries so Register snapshotting
  // (`freezeByBank`), historical Balance Sheets (`asOf < throughDate`), and date-filtered P&L stay accurate.
  const boundaries = Array.from(
    new Set([
      ...(data.closeHistory ?? [])
        .filter((s) => !s.reopenedAt && s.through && s.through < throughDate)
        .map((s) => s.through),
      throughDate,
    ]),
  ).sort();
  const buckets = new Map<string, JournalEntry[]>();
  for (const j of droppedJournals) {
    const bucketDate = boundaries.find((b) => j.date <= b) ?? throughDate;
    const list = buckets.get(bucketDate);
    if (list) list.push(j);
    else buckets.set(bucketDate, [j]);
  }
  const condensedJournals: JournalEntry[] = [];
  for (const boundary of boundaries) {
    const slice = buckets.get(boundary);
    if (!slice || slice.length === 0) continue;
    const sliceNets = netsOf(slice);
    if (sliceNets.size === 0) continue;
    let minDate = slice[0]!.date || boundary;
    for (const j of slice) {
      if (j.date && j.date < minDate) minDate = j.date;
    }
    const lines = [...sliceNets.entries()].map(([accountId, net]) =>
      net > 0 ? { accountId, debit: net, credit: 0 } : { accountId, debit: 0, credit: -net },
    );
    condensedJournals.push(
      makeJournal({
        date: boundary,
        description: `Condensed books ${minDate}..${boundary}`,
        sourceType: "condensed",
        sourceId: boundary,
        lines,
      }),
    );
  }
  const condensedJournalIds = condensedJournals.map((j) => j.id);
  const condensedJournalId =
    condensedJournals.find((j) => j.sourceId === throughDate)?.id ?? condensedJournals.at(-1)?.id;
  if (condensedJournals.length > 0) {
    journals = [...condensedJournals, ...journals];
  }

  const archive: YearArchive = {
    kind: YEAR_ARCHIVE_KIND,
    version: 1,
    through: throughDate,
    ...(condensedJournalId ? { condensedJournalId } : {}),
    ...(condensedJournalIds.length > 0 ? { condensedJournalIds } : {}),
    savedAt: new Date().toISOString(),
    companyName: data.settings.companyName ?? "",
    invoices: data.invoices.filter((i) => dropInvoices.has(i.id)),
    bills: data.bills.filter((b) => dropBills.has(b.id)),
    receipts: data.receipts.filter((r) => dropReceipts.has(r.id)),
    checks: data.checks.filter((c) => dropChecks.has(c.id)),
    journals: droppedJournals,
    reconHistory: (data.reconHistory ?? []).filter((r) => (r.statementDate || "") <= throughDate),
  };

  const next: FinanceData = {
    ...data,
    invoices: data.invoices.filter((i) => !dropInvoices.has(i.id)),
    receipts: data.receipts.filter((r) => !dropReceipts.has(r.id)),
    bills: data.bills.filter((b) => !dropBills.has(b.id)),
    checks: data.checks.filter((c) => !dropChecks.has(c.id)),
    journals,
    reconHistory: (data.reconHistory ?? []).filter((r) => (r.statementDate || "") > throughDate),
  };
  return { data: next, archive, removed, beforeBytes, afterBytes: utf8Size(next) };
}

export function packedThrough(data: FinanceData): string {
  let latest = "";
  for (const journal of data.journals) {
    if (journal.sourceType !== "condensed") continue;
    const through = (journal.sourceId || journal.date || "").slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(through) && through > latest) latest = through;
  }
  return latest;
}

export function yearArchivePayload(archive: YearArchive): string {
  return JSON.stringify(archive, null, 2);
}

/**
 * Purge only after the year file is confirmed saved. A fallback download
 * ("downloaded") cannot be confirmed (Android WebView, no save picker), so the
 * entries stay. A throw (e.g. a cancelled picker) also leaves them untouched.
 */
export async function packAfterConfirmedSave<T>(
  save: () => Promise<"saved" | "downloaded">,
  purge: () => T,
): Promise<{ how: "saved"; packed: T } | { how: "downloaded"; packed: null }> {
  const how = await save();
  if (how !== "saved") return { how: "downloaded", packed: null };
  return { how, packed: purge() };
}

export function yearArchiveFilename(archive: YearArchive): string {
  const slug = (archive.companyName || "company")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  return `${slug || "company"}-through-${archive.through}.json`;
}

export function parseYearArchive(raw: string): YearArchive {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("That file is not valid JSON.");
  }
  const o = validateYearArchiveJson(parsed);
  const list = <T>(value: unknown): T[] => (Array.isArray(value) ? (value as T[]) : []);
  return {
    kind: YEAR_ARCHIVE_KIND,
    version: 1,
    through: o.through,
    ...(typeof o.condensedJournalId === "string" && o.condensedJournalId
      ? { condensedJournalId: o.condensedJournalId }
      : {}),
    ...(Array.isArray(o.condensedJournalIds) && o.condensedJournalIds.length > 0
      ? {
          condensedJournalIds: o.condensedJournalIds.filter(
            (id): id is string => typeof id === "string" && Boolean(id),
          ),
        }
      : {}),
    savedAt: typeof o.savedAt === "string" ? o.savedAt : "",
    companyName: typeof o.companyName === "string" ? o.companyName : "",
    invoices: list(o.invoices),
    bills: list(o.bills),
    receipts: list(o.receipts),
    checks: list(o.checks),
    journals: list(o.journals),
    reconHistory: list(o.reconHistory),
  };
}

/** Put a packed year back. Removes the one-line summary so balances are not doubled. */
export function restoreClosedYear(data: FinanceData, archive: YearArchive): FinanceData {
  if (archive.kind !== YEAR_ARCHIVE_KIND) throw new Error("That is not a packed year file.");
  if (
    archive.companyName &&
    data.settings.companyName &&
    archive.companyName !== data.settings.companyName
  ) {
    throw new Error("That year file is for a different company.");
  }
  const already = new Set(data.journals.map((j) => j.id));
  if (archive.journals.some((j) => already.has(j.id))) {
    throw new Error("This year is already in the open file.");
  }
  const archivedNets = netsOf(archive.journals);
  const idList =
    archive.condensedJournalIds && archive.condensedJournalIds.length > 0
      ? archive.condensedJournalIds
      : archive.condensedJournalId
        ? [archive.condensedJournalId]
        : [];
  let matchedCondensed: JournalEntry[] = [];
  if (idList.length > 0) {
    const idSet = new Set(idList);
    matchedCondensed = data.journals.filter((j) => j.sourceType === "condensed" && idSet.has(j.id));
  }
  if (matchedCondensed.length === 0) {
    const fallback =
      data.journals.find(
        (j) =>
          j.sourceType === "condensed" &&
          j.sourceId === archive.through &&
          sameNets(archivedNets, journalNets(j)),
      ) ??
      data.journals.find((j) => j.sourceType === "condensed" && j.sourceId === archive.through);
    if (fallback) matchedCondensed = [fallback];
  }
  const matchedNets = netsOf(matchedCondensed);
  if (archivedNets.size === 0) {
    if (matchedCondensed.length > 0 && matchedNets.size > 0) {
      throw new Error("This year file does not match the summary in the open file.");
    }
  } else if (matchedCondensed.length === 0 || !sameNets(archivedNets, matchedNets)) {
    throw new Error(
      matchedCondensed.length > 0
        ? "This year file does not match the summary in the open file."
        : "No packed summary for that date is in this file.",
    );
  }
  const removeCondensedIds = new Set(matchedCondensed.map((j) => j.id));
  const haveInvoice = new Set(data.invoices.map((i) => i.id));
  const haveBill = new Set(data.bills.map((b) => b.id));
  const haveReceipt = new Set(data.receipts.map((r) => r.id));
  const haveCheck = new Set(data.checks.map((c) => c.id));
  const haveRecon = new Set((data.reconHistory ?? []).map((r) => r.id));
  return {
    ...data,
    invoices: [...data.invoices, ...archive.invoices.filter((i) => !haveInvoice.has(i.id))],
    bills: [...data.bills, ...archive.bills.filter((b) => !haveBill.has(b.id))],
    receipts: [...data.receipts, ...archive.receipts.filter((r) => !haveReceipt.has(r.id))],
    checks: [...data.checks, ...archive.checks.filter((c) => !haveCheck.has(c.id))],
    journals: [...data.journals.filter((j) => !removeCondensedIds.has(j.id)), ...archive.journals],
    reconHistory: [
      ...(data.reconHistory ?? []),
      ...archive.reconHistory.filter((r) => !haveRecon.has(r.id)),
    ],
  };
}
