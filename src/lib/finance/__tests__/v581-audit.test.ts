import { describe, expect, it } from "vitest";
import type { StateStorage } from "zustand/middleware";
import {
  addBank,
  addDeposit,
  addEmployee,
  addExpense,
  addVendor,
  closeBooks,
  createBill,
  createCashSale,
  finishRecon,
  finishReconWithAdjustments,
  issueCheck,
  payBill,
  payEmployee,
  postDueRecurring,
  removeCashLine,
  removeEmployee,
  removeVendor,
  reopenBooks,
  setCheckStatus,
  undoLastRecon,
} from "../actions";
import { customerRows, vendorRows } from "../export";
import { accountBalance, cashFlowStatement, findAccount, incomeStatement } from "../ledger";
import { vendorHistory } from "../party-history";
import { usePersistStatus } from "../persist-status";
import { reconcileSnapshot } from "../reconcile";
import { createSeed, emptyBooks } from "../seed";
import {
  createDebouncedPersistStorage,
  flushPendingPersistence,
  hasPendingPersistence,
} from "../storage";
import { EMPTY_CUSTOMER, EMPTY_VENDOR } from "../types";

describe("v5.8.1 audit fixes: persistence honesty, accounting integrity & vendor/customer safety", () => {
  it("reopenBooks posts an append-only reversal journal without double-counting P&L", () => {
    let data = createSeed();
    const closeDate = "2026-12-31";
    data = postDueRecurring(data, closeDate).data;
    const plBefore = incomeStatement(data, closeDate);
    for (const bank of data.banks.filter((b) => !b.archived)) {
      const snap = reconcileSnapshot(data, bank.id, closeDate);
      data = finishRecon(data, {
        bankId: bank.id,
        statementDate: closeDate,
        statementEnding: snap.book,
        lines: snap.uncleared.map((l) => ({ id: l.id, kind: l.kind, sourceId: l.sourceId })),
      });
    }

    const retainedBefore = accountBalance(data, findAccount(data, "3100")!.id, closeDate);
    data = closeBooks(data, closeDate, true, { closeFiscalYear: true });
    const snap = (data.closeHistory ?? []).find((s) => s.through === closeDate && !s.reopenedAt);
    expect(snap).toBeDefined();
    expect(snap!.fiscalYearClosed).toBe(true);
    expect(snap!.journalId).toBeTruthy();

    const reopened = reopenBooks(data, "Audit reopen test");
    // Original closing journal must stay intact alongside its append-only reversal.
    expect(reopened.journals.some((j) => j.id === snap!.journalId)).toBe(true);
    expect(
      reopened.journals.some((j) => j.sourceType === "reversal" && j.sourceId === snap!.journalId),
    ).toBe(true);

    const plAfter = incomeStatement(reopened, closeDate);
    expect(plAfter.income).toBe(plBefore.income);
    expect(plAfter.expense).toBe(plBefore.expense);
    expect(plAfter.net).toBe(plBefore.net);

    const retained = findAccount(reopened, "3100")!;
    expect(accountBalance(reopened, retained.id, closeDate)).toBe(retainedBefore);
  });

  it("classifies 2400+ long-term liability deposits, checks, and expenses as Financing cash flows", () => {
    let data = emptyBooks();
    data = addBank(data, {
      id: "b1",
      name: "Main",
      nickname: "MAIN",
      accountNumber: "1001",
      openingBalance: 100_000,
      date: "2026-01-01",
    });
    const apBase = findAccount(data, "2000")!;
    const loanAcct = { ...apBase, id: "acc-loan", code: "2400", name: "Long-Term Loan" };
    data = { ...data, accounts: [...data.accounts, loanAcct] };

    data = addDeposit(data, {
      date: "2026-02-01",
      bankId: "b1",
      amount: 500_000,
      accountId: loanAcct.id,
      description: "Term loan proceeds",
    });
    data = addExpense(data, {
      date: "2026-02-15",
      bankId: "b1",
      amount: 120_000,
      accountId: loanAcct.id,
      description: "Loan principal payment",
    });

    const cf = cashFlowStatement(data, "2026-01-01", "2026-12-31");
    expect(cf.reconciled).toBe(true);
    expect(cf.financing.some((r) => r.amount === 500_000)).toBe(true);
    expect(cf.financing.some((r) => r.amount === -120_000)).toBe(true);
    expect(cf.netFinancing).toBe(100_000 + 500_000 - 120_000);
  });

  it("enforces closed-period locks in setCheckStatus and removeCashLine", () => {
    let data = emptyBooks();
    data = addBank(data, {
      id: "b1",
      name: "Main",
      nickname: "MAIN",
      accountNumber: "1001",
      openingBalance: 100_000,
      date: "2026-01-01",
    });
    const expAcct = data.accounts.find((a) => !a.bankId && a.type === "expense")!;
    data = issueCheck(data, {
      bankId: "b1",
      payee: "Vendor",
      accountId: expAcct.id,
      issueDate: "2026-01-15",
      amount: 10_000,
    });
    const chk = data.checks.at(-1)!;
    const locked = { ...data, settings: { ...data.settings, closedThrough: "2026-01-31" } };

    // Toggling pending -> cleared or backdating a void into a closed period must throw;
    // voiding an uncleared prior-period check into an OPEN reversal period is allowed (posts reversal on the open date).
    expect(() => setCheckStatus(locked, chk.id, "cleared", "2026-02-10")).toThrow(/closed/i);
    expect(() => setCheckStatus(locked, chk.id, "voided", "2026-01-20")).toThrow(/closed/i);
    const voidedInOpenFeb = setCheckStatus(locked, chk.id, "voided", "2026-02-10");
    expect(voidedInOpenFeb.checks.find((c) => c.id === chk.id)?.status).toBe("voided");
    expect(voidedInOpenFeb.journals.at(-1)?.date).toBe("2026-02-10");

    // Deleting an expense cash line whose reversal or primary is locked must enforce reversal guards cleanly.
    const expData = addExpense(data, {
      date: "2026-02-05",
      bankId: "b1",
      amount: 5_000,
      accountId: expAcct.id,
      description: "Bank charge",
    });
    const j = expData.journals.at(-1)!;
    const reconLocked = {
      ...expData,
      journals: expData.journals.map((x) =>
        x.id === j.id ? { ...x, recon: "reconciled" as const } : x,
      ),
    };
    expect(() =>
      removeCashLine(reconLocked, { kind: "expense", sourceId: j.id, bankId: "b1" }),
    ).toThrow();
  });

  it("includes discrepancy adjustment in statement lines so undoLastRecon cleanly clears it", () => {
    let data = emptyBooks();
    data = addBank(data, {
      id: "b1",
      name: "Main",
      nickname: "MAIN",
      accountNumber: "1001",
      openingBalance: 100_000,
      date: "2026-01-01",
    });
    const expAcct = data.accounts.find((a) => !a.bankId && a.type === "expense")!;
    data = createCashSale(data, {
      date: "2026-01-10",
      bankId: "b1",
      receivedFrom: "Walk-in",
      lines: [{ id: "cs", description: "Sale", quantity: 1, unitPrice: 20_000 }],
      taxRate: 0,
    });
    const recSnap = reconcileSnapshot(data, "b1", "2026-01-31");
    data = finishRecon(data, {
      bankId: "b1",
      statementDate: "2026-01-31",
      statementEnding: recSnap.book,
      lines: recSnap.uncleared.map((l) => ({ id: l.id, kind: l.kind, sourceId: l.sourceId })),
    });
    // Introduce prior-statement drift on Feb by deleting an expense with closed/prior effect or manually injecting prior reconciled drift:
    data = addExpense(data, {
      date: "2026-01-20",
      bankId: "b1",
      amount: 2_500,
      accountId: expAcct.id,
      description: "Late fee",
    });
    const lateExp = data.journals.at(-1)!;
    data = {
      ...data,
      journals: data.journals.map((j) =>
        j.id === lateExp.id ? { ...j, recon: "reconciled" as const } : j,
      ),
    };
    const febSnap = reconcileSnapshot(data, "b1", "2026-02-28");
    expect(febSnap.drift).toBe(2_500);

    data = finishReconWithAdjustments(data, {
      bankId: "b1",
      statementDate: "2026-02-28",
      statementEnding: febSnap.book,
      lines: [],
    });
    const undone = undoLastRecon(data, "b1");
    const discJournal = undone.journals.find((j) =>
      j.description.startsWith("Reconciliation Discrepancy"),
    );
    expect(discJournal).toBeUndefined();
  });

  it("blocks removing vendors with direct expenses, safeguards employee removal, gives unique vendorHistory keys & preserves CSV order", () => {
    let data = emptyBooks();
    data = addBank(data, {
      id: "b1",
      name: "Main",
      nickname: "MAIN",
      accountNumber: "1001",
      openingBalance: 200_000,
      date: "2026-01-01",
    });
    const expAcct = data.accounts.find((a) => !a.bankId && a.type === "expense")!;
    data = addVendor(data, { ...EMPTY_VENDOR, id: "v-exp", name: "Zebra Direct" });
    data = addVendor(data, { ...EMPTY_VENDOR, id: "v-bill", name: "Alpha Supply" });

    data = addExpense(data, {
      date: "2026-02-01",
      bankId: "b1",
      amount: 4_000,
      accountId: expAcct.id,
      vendorId: "v-exp",
      description: "Direct supply",
    });
    expect(() => removeVendor(data, "v-exp")).toThrow(/direct expenses/i);

    data = createBill(data, {
      vendorId: "v-bill",
      date: "2026-02-01",
      dueDate: "2026-02-15",
      amount: 30_000,
      accountId: expAcct.id,
    });
    const bill = data.bills.at(-1)!;
    data = payBill(data, { billId: bill.id, date: "2026-02-05", amount: 15_000, bankId: "b1" });
    data = payBill(data, { billId: bill.id, date: "2026-02-10", amount: 15_000, bankId: "b1" });
    const hist = vendorHistory(data, "v-bill");
    const keys = hist.map((h) => h.rowKey ?? `${h.openKind}-${h.id}`);
    expect(new Set(keys).size).toBe(keys.length);

    // preserveOrder keeps custom descending sort instead of re-sorting by sortOrder
    const rows = vendorRows(
      { ...data, vendors: [data.vendors[1], data.vendors[0]] },
      { preserveOrder: true },
    );
    expect(rows.map((r) => r.Name)).toEqual(["Alpha Supply", "Zebra Direct"]);

    // customerRows preserveOrder
    const custData = {
      ...data,
      customers: [
        { ...EMPTY_CUSTOMER, id: "c2", name: "Zeta", sortOrder: 1 },
        { ...EMPTY_CUSTOMER, id: "c1", name: "Alpha", sortOrder: 0 },
      ],
    };
    expect(customerRows(custData, { preserveOrder: true }).map((r) => r.Name)).toEqual([
      "Zeta",
      "Alpha",
    ]);

    // removeEmployee without paychecks keeps linked shadow vendor if referenced elsewhere
    data = addEmployee(data, {
      name: "Staff Member",
      payType: "salary",
      rate: 20_000_00,
      bankId: "b1",
      payPeriod: "monthly",
      statutory: false,
    });
    const emp = data.employees.at(-1)!;
    data = payEmployee(data, {
      employeeId: emp.id,
      date: "2026-02-15",
      bankId: "b1",
      amount: 20_000_00,
    });
    expect(() => removeEmployee(data, emp.id)).toThrow(/paychecks/i);
    // Test unreferenced removeEmployee cleanly deletes employee + returns valid state
    data = addEmployee(data, {
      name: "No Pay Staff",
      payType: "salary",
      rate: 10_000_00,
      bankId: "b1",
      payPeriod: "monthly",
      statutory: false,
    });
    const emp2 = data.employees.at(-1)!;
    data = removeEmployee(data, emp2.id);
    expect(data.employees.some((e) => e.id === emp2.id)).toBe(false);
  });

  it("suppresses no-op saves after hydrate and retains pending status when a save fails", async () => {
    const map = new Map<string, string>();
    let failWrites = false;
    const kv: StateStorage = {
      getItem: (k) => map.get(k) ?? null,
      setItem: (k, v) => {
        if (failWrites) throw new Error("Disk full");
        map.set(k, v);
      },
      removeItem: (k) => {
        map.delete(k);
      },
    };
    const comp = emptyBooks();
    const initial = {
      version: 14,
      state: {
        companies: { c1: comp },
        companyOrder: ["c1"],
        activeCompanyId: "c1",
      },
    };
    map.set("test-books", JSON.stringify(initial));

    const storage = createDebouncedPersistStorage<typeof initial.state>(kv, 10);
    const loaded = await storage.getItem("test-books");
    expect(loaded).toBeTruthy();

    const savedAtBefore = usePersistStatus.getState().lastSavedAt;
    // Referentially identical workspace state (e.g. openTxn / closeTxn) must NOT schedule save or bump Saved!
    await storage.setItem("test-books", loaded!);
    expect(hasPendingPersistence()).toBe(false);
    expect(usePersistStatus.getState().phase).not.toBe("pending");
    expect(usePersistStatus.getState().lastSavedAt).toBe(savedAtBefore);

    // Failed write keeps hasPendingPersistence() true until retry succeeds
    failWrites = true;
    const mutated = {
      version: 14,
      state: {
        companies: { c1: { ...comp } },
        companyOrder: ["c1"],
        activeCompanyId: "c1",
      },
    };
    await storage.setItem("test-books", mutated);
    expect(hasPendingPersistence()).toBe(true);
    await flushPendingPersistence();
    expect(hasPendingPersistence()).toBe(true);

    failWrites = false;
    await flushPendingPersistence();
    expect(hasPendingPersistence()).toBe(false);
  });
});
