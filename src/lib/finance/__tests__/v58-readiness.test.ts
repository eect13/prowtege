import { describe, expect, it } from "vitest";
import {
  addBank,
  addExpense,
  closeBooks,
  finishRecon,
  finishReconWithAdjustments,
  issueCheck,
  postDueRecurring,
  removeCheck,
  reopenBooks,
  updateBank,
  updateInvoiceRecord,
  updateSettings,
} from "../actions";
import { cpaHealthCheck } from "../cpa-check";
import { balanceSheetRows, cashFlowRows, mergeBooks } from "../export";
import {
  accountBalance,
  balanceSheet,
  cashFlowStatement,
  findAccount,
  incomeStatement,
  totalCash,
} from "../ledger";
import { reconcileSnapshot } from "../reconcile";
import { createSeed } from "../seed";
import { archiveClosedYear, restoreClosedYear } from "../year-archive";

describe("v5.8 production readiness invariants", () => {
  it("computes balanced Balance Sheet and Cash Flow Statement matching ledger & totalCash", () => {
    const seed = createSeed();
    const bs = balanceSheet(seed, "2026-12-31");
    expect(bs.balanced).toBe(true);
    expect(bs.totalAssets).toBe(bs.totalLiabilitiesAndEquity);
    expect(findAccount(seed, "3100")).toBeTruthy();

    const bsRows = balanceSheetRows(seed, "2026-12-31");
    expect(bsRows.some((r) => r.Account === "Total Assets")).toBe(true);
    expect(bsRows.some((r) => r.Account === "Total Liabilities & Equity")).toBe(true);

    const cf = cashFlowStatement(seed, "2026-01-01", "2026-12-31");
    expect(cf.reconciled).toBe(true);
    expect(cf.beginningCash + cf.netChange).toBe(cf.endingCash);
    expect(cf.endingCash).toBe(totalCash(seed, "2026-12-31"));

    const cfRows = cashFlowRows(seed, "2026-01-01", "2026-12-31");
    expect(cfRows.some((r) => r.Description === "Ending cash")).toBe(true);
  });

  it("closes fiscal year into 3100 Retained Earnings and reverses cleanly on reopen", () => {
    let data = createSeed();
    const closeDate = "2026-12-31";

    // Clear checklist: post any due recurring items and finish statements for active banks.
    data = postDueRecurring(data, closeDate).data;
    const plBefore = incomeStatement(data, closeDate);
    expect(plBefore.net).not.toBe(0);
    for (const bank of data.banks.filter((b) => !b.archived)) {
      const snap = reconcileSnapshot(data, bank.id, closeDate);
      data = finishRecon(data, {
        bankId: bank.id,
        statementDate: closeDate,
        statementEnding: snap.book,
        lines: snap.uncleared.map((l) => ({ id: l.id, kind: l.kind, sourceId: l.sourceId })),
      });
    }

    const retainedAcct = findAccount(data, "3100")!;
    const retainedBefore = accountBalance(data, retainedAcct.id, closeDate);
    data = closeBooks(data, closeDate, true, { closeFiscalYear: true });
    const latestSnap = data.closeHistory?.find((s) => s.through === closeDate && !s.reopenedAt);
    expect(latestSnap?.fiscalYearClosed).toBe(true);

    const plClosed = incomeStatement(data, closeDate);
    expect(plClosed.income).toBe(plBefore.income);
    expect(plClosed.expense).toBe(plBefore.expense);
    expect(plClosed.net).toBe(plBefore.net);

    const plClosedRaw = incomeStatement(data, closeDate, undefined, { excludeClosing: false });
    expect(plClosedRaw.income).toBe(0);
    expect(plClosedRaw.expense).toBe(0);

    expect(accountBalance(data, retainedAcct.id, closeDate)).toBe(plBefore.net);

    const bsClosed = balanceSheet(data, closeDate);
    expect(bsClosed.balanced).toBe(true);

    data = reopenBooks(data, "Verify fiscal reopen");
    const plReopened = incomeStatement(data, closeDate);
    expect(plReopened.net).toBe(plBefore.net);
    expect(accountBalance(data, retainedAcct.id, closeDate)).toBe(retainedBefore);
  });

  it("cpaHealthCheck passes on seed data and catches GL & AR discrepancies", () => {
    const seed = createSeed();
    const okReport = cpaHealthCheck(seed, "2026-12-31");
    expect(okReport.ok).toBe(true);
    expect(okReport.errorCount).toBe(0);

    const arAcct = findAccount(seed, "1200")!;
    const broken = {
      ...seed,
      journals: [
        ...seed.journals,
        {
          id: "j-broken",
          date: "2026-11-15",
          description: "Out-of-balance test entry",
          sourceType: "manual" as const,
          sourceId: "broken",
          recon: "pending" as const,
          lines: [{ id: "jl-1", accountId: arAcct.id, debit: 5000, credit: 0, memo: "" }],
        },
      ],
    };
    const errReport = cpaHealthCheck(broken, "2026-12-31");
    expect(errReport.ok).toBe(false);
    expect(errReport.errorCount).toBeGreaterThanOrEqual(2);
    expect(errReport.checks.find((c) => c.id === "tb")?.status).toBe("error");
    expect(errReport.checks.find((c) => c.id === "ar-tie")?.status).toBe("error");
  });

  it("finishReconWithAdjustments handles discrepancy adjustments atomically", () => {
    let data = createSeed();
    const bank = data.banks.find((b) => !b.archived && !b.isSafekeeping)!;
    const snap = reconcileSnapshot(data, bank.id, "2026-12-31");
    const targetEnding = snap.book + 1234;

    data = finishReconWithAdjustments(data, {
      bankId: bank.id,
      statementDate: "2026-12-31",
      statementEnding: targetEnding,
      lines: snap.uncleared.map((l) => ({ id: l.id, kind: l.kind, sourceId: l.sourceId })),
    });

    const after = reconcileSnapshot(data, bank.id, "2027-01-31");
    expect(after.latest?.statementEnding).toBe(targetEnding);
    expect(after.beginning).toBe(targetEnding);
    expect(after.drift).toBe(0);
    expect(after.uncleared.length).toBe(0);
    expect(cpaHealthCheck(data, "2026-12-31").ok).toBe(true);
  });

  it("blocks archiving non-zero/uncleared banks and blocks 1200/2000/bank GL misuse", () => {
    let data = createSeed();
    const activeBank = data.banks.find((b) => !b.archived && !b.isSafekeeping)!;
    expect(() => updateBank(data, activeBank.id, { archived: true })).toThrow();

    // Archiving a brand-new zero-balance bank succeeds and logs an audit entry.
    data = addBank(data, { name: "Zero Archive Bank", accountNumber: "000-00", openingBalance: 0 });
    const zeroBank = data.banks[data.banks.length - 1];
    const auditBefore = (data.audit ?? []).length;
    data = updateBank(data, zeroBank.id, { archived: true });
    expect(data.banks.find((b) => b.id === zeroBank.id)?.archived).toBe(true);
    expect((data.audit ?? []).length).toBeGreaterThan(auditBefore);

    const ar = findAccount(data, "1200")!;
    const ap = findAccount(data, "2000")!;
    const bankGl = data.accounts.find((a) => a.bankId === activeBank.id)!;
    expect(() =>
      issueCheck(data, {
        bankId: activeBank.id,
        payee: "Test",
        accountId: ar.id,
        amount: 1000,
        issueDate: "2026-12-04",
      }),
    ).toThrow(/subledger|control|receivable/i);
    expect(() =>
      addExpense(data, {
        date: "2026-12-04",
        bankId: activeBank.id,
        amount: 1000,
        accountId: ap.id,
      }),
    ).toThrow(/subledger|control|payable/i);
    expect(() =>
      addExpense(data, {
        date: "2026-12-04",
        bankId: activeBank.id,
        amount: 1000,
        accountId: bankGl.id,
      }),
    ).toThrow(/bank|transfer/i);
  });

  it("preserves bank GL code uniqueness & closed-period lock on mergeBooks, multi-batch archive, and open-period audit", () => {
    const local = createSeed();
    let incoming = createSeed();
    // Create an extra bank on incoming so its bank GL code stays unique upon merge.
    incoming = addBank(incoming, {
      id: "bank-extra-inc",
      name: "Branch Incoming",
      accountNumber: "999",
      openingBalance: 25000,
      date: "2026-12-04",
    });
    const merged = mergeBooks(local, incoming);
    const bankAccts = merged.data.accounts.filter((a) => Boolean(a.bankId));
    const codes = new Set(bankAccts.map((a) => a.code));
    expect(codes.size).toBe(bankAccts.length);

    // Closed-period invoices from incoming <= local.settings.closedThrough are skipped.
    const withClosed = { ...local, settings: { ...local.settings, closedThrough: "2026-11-30" } };
    const incNewClosed = {
      ...createSeed(),
      invoices: [
        {
          id: "inv-closed-inc",
          number: "INV-CLOSED-99",
          customerId: withClosed.customers[0].id,
          date: "2026-11-15",
          dueDate: "2026-12-15",
          status: "sent" as const,
          taxRate: 0,
          lines: [{ id: "il-1", description: "Old item", quantity: 1, unitPrice: 10000 }],
          payments: [],
          journalId: "j-closed-inc",
          notes: "",
          sortOrder: 99,
        },
      ],
    };
    const mergedLocked = mergeBooks(withClosed, incNewClosed);
    expect(mergedLocked.data.invoices.some((i) => i.id === "inv-closed-inc")).toBe(false);

    // Multi-batch year-archive on same throughDate keeps distinct condensed journals & exact balances.
    const packed1 = archiveClosedYear(local, "2025-12-31");
    let pruned = packed1.data;
    const cashAfterFirst = totalCash(pruned, "2026-12-31");
    expect(cashAfterFirst).toBe(totalCash(local, "2026-12-31"));

    // Unlock closed period briefly to post one closed expense <= 2025-12-31, re-lock, then pack again on the same throughDate.
    const activeBdo = pruned.banks.find((b) => !b.archived && !b.isSafekeeping)!;
    const expAcct = pruned.accounts.find((a) => !a.bankId && a.type === "expense")!;
    pruned = updateSettings(pruned, { allowEditClosedPeriods: true });
    pruned = addExpense(pruned, {
      date: "2025-12-20",
      bankId: activeBdo.id,
      amount: 5000,
      accountId: expAcct.id,
      description: "Late closed batch item",
    });
    const extraJ = pruned.journals[pruned.journals.length - 1];
    pruned = {
      ...pruned,
      journals: pruned.journals.map((j) =>
        j.id === extraJ.id ? { ...j, recon: "reconciled" as const } : j,
      ),
    };
    pruned = updateSettings(pruned, { allowEditClosedPeriods: false });
    const cashBeforeSecond = totalCash(pruned, "2026-12-31");
    expect(cashBeforeSecond).toBe(cashAfterFirst - 5000);

    const packed2 = archiveClosedYear(pruned, "2025-12-31");
    pruned = packed2.data;
    expect(totalCash(pruned, "2026-12-31")).toBe(cashBeforeSecond);
    expect(packed2.archive.condensedJournalId).not.toBe(packed1.archive.condensedJournalId);
    const restored2 = restoreClosedYear(pruned, packed2.archive);
    expect(totalCash(restored2, "2026-12-31")).toBe(cashBeforeSecond);

    // Open-period edits & deletes log audit entries.
    const inv = local.invoices.find(
      (i) => i.status === "sent" && i.date > (local.settings.closedThrough ?? ""),
    )!;
    const a0 = (local.audit ?? []).length;
    const edited = updateInvoiceRecord(local, inv.id, { notes: "Audit logged edit" });
    expect((edited.audit ?? []).length).toBeGreaterThan(a0);

    const chk = local.checks.find(
      (c) => c.recon !== "reconciled" && c.issueDate > (local.settings.closedThrough ?? ""),
    )!;
    const a1 = (edited.audit ?? []).length;
    const removed = removeCheck(edited, chk.id);
    expect((removed.audit ?? []).length).toBeGreaterThan(a1);
  });
});
