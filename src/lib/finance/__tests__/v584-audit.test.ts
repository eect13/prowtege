import { describe, it, expect, beforeEach, afterEach } from "vitest";
import {
  addBank,
  addCustomer,
  addExpense,
  addVendor,
  createBill,
  createCashSale,
  finishRecon,
  finishReconWithAdjustments,
  issueCheck,
  mergeCustomers,
  mergeVendors,
  payBill,
  reassignCashBanks,
  setCashRecon,
  setCheckStatus,
  transferBanks,
  undoLastRecon,
  updateBillPayment,
  updateCheck,
  updateJournalEntry,
  updateReceipt,
  voidBill,
} from "../actions";
import { reconcileSnapshot } from "../reconcile";
import { downloadTextWithOutcome, exportCsvWithOutcome, hasAndroidBridge } from "../export";
import { closeBooks } from "../actions";
import { trialBalance } from "../ledger";
import { createSeed, emptyBooks } from "../seed";
import { useFinanceStore } from "../store";
import { EMPTY_CUSTOMER, EMPTY_VENDOR, isEmployeeShadowVendor, type FinanceData } from "../types";

function tbBalanced(d: FinanceData): boolean {
  const rows = trialBalance(d);
  return rows.reduce((s, r) => s + r.debit, 0) === rows.reduce((s, r) => s + r.credit, 0);
}

function balancedFixture(): FinanceData {
  let d = emptyBooks("Audit Co");
  d = addBank(d, {
    id: "b1",
    name: "Main Bank",
    nickname: "MAIN",
    accountNumber: "1001",
    openingBalance: 500_000,
    date: "2026-01-01",
  });
  d = addBank(d, {
    id: "b2",
    name: "Second Bank",
    nickname: "SEC",
    accountNumber: "1002",
    openingBalance: 100_000,
    date: "2026-01-01",
  });
  return d;
}

describe("v5.8.4 audit fixes & feature suite", () => {
  beforeEach(() => {
    useFinanceStore.setState({
      companies: { seed: createSeed() },
      companyOrder: ["seed"],
      activeCompanyId: "seed",
      undoStack: [],
      redoStack: [],
      undoByCompany: {},
      redoByCompany: {},
      openRecord: null,
      hydrated: true,
    });
  });

  afterEach(() => {
    delete (globalThis as Record<string, unknown>).window;
  });

  it("auto-enables currency VAT pack in addCompany and preserves per-company undo/redo across switches & display updates", () => {
    const store = useFinanceStore.getState();
    const sgId = store.addCompany("SG Trading", { currency: "SGD" });
    const hkId = store.addCompany("HK Holdings", { currency: "HKD" });
    const customId = store.addCompany("Custom Co", {
      currency: "USD",
      taxEnabled: true,
      defaultTaxRate: 8.5,
    });

    const stateAfterAdd = useFinanceStore.getState();
    expect(stateAfterAdd.companies[sgId]?.settings.taxEnabled).toBe(true);
    expect(stateAfterAdd.companies[sgId]?.settings.defaultTaxRate).toBe(9);
    expect(stateAfterAdd.companies[sgId]?.settings.modules.sgCpf).toBe(true);
    expect(stateAfterAdd.companies[hkId]?.settings.taxEnabled).toBe(false);
    expect(stateAfterAdd.companies[customId]?.settings.defaultTaxRate).toBe(8.5);

    // Build history on Custom Co and undo one step
    useFinanceStore.getState().addBank({
      name: "Chase",
      nickname: "CHASE",
      accountNumber: "555",
      openingBalance: 100_000,
      date: "2026-01-01",
    });
    useFinanceStore.getState().addCustomer({ ...EMPTY_CUSTOMER, name: "Alpha" });
    expect(useFinanceStore.getState().undoStack.length).toBe(2);
    useFinanceStore.getState().undo();
    expect(useFinanceStore.getState().undoStack.length).toBe(1);
    expect(useFinanceStore.getState().redoStack.length).toBe(1);

    // Display-only updateSettings must NOT push undo or wipe redo
    useFinanceStore.getState().updateSettings({
      registerFontSize: 15,
      dateFormat: "DMY",
      decimalPlaces: 0,
    });
    expect(useFinanceStore.getState().undoStack.length).toBe(1);
    expect(useFinanceStore.getState().redoStack.length).toBe(1);

    // Switching away and back restores exact per-company undo/redo stacks
    useFinanceStore.getState().switchCompany(sgId);
    expect(useFinanceStore.getState().undoStack.length).toBe(0);
    useFinanceStore.getState().addBank({
      name: "DBS",
      nickname: "DBS",
      accountNumber: "888",
      openingBalance: 50_000,
      date: "2026-01-01",
    });
    expect(useFinanceStore.getState().undoStack.length).toBe(1);

    useFinanceStore.getState().switchCompany(customId);
    expect(useFinanceStore.getState().undoStack.length).toBe(1);
    expect(useFinanceStore.getState().redoStack.length).toBe(1);
    useFinanceStore.getState().redo();
    expect(useFinanceStore.getState().companies[customId]?.customers.length).toBe(1);
  });

  it("supports walk-in cash sales, inclusive vs exclusive tax, and editing taxRate on updateReceipt", () => {
    let d = balancedFixture();
    d = { ...d, settings: { ...d.settings, taxEnabled: true, defaultTaxRate: 12 } };

    // Blank payer defaults to Walk-in customer; taxRate: 0 stays exact
    d = createCashSale(d, {
      date: "2026-03-01",
      bankId: "b1",
      lines: [{ description: "Counter sale", quantity: 1, unitPrice: 10_000 }],
      taxRate: 0,
    });
    const r0 = d.receipts[0]!;
    expect(r0.receivedFrom).toBe("Walk-in customer");
    expect(r0.amount).toBe(10_000);
    expect(r0.taxRate).toBe(0);

    // Tax-inclusive cash sale: 11,200 gross at 12% => 10,000 sales + 1,200 Output VAT (2200)
    d = createCashSale(d, {
      date: "2026-03-02",
      bankId: "b1",
      receivedFrom: "Maria",
      lines: [{ description: "Service", quantity: 1, unitPrice: 11_200 }],
      taxRate: 12,
      taxInclusive: true,
    });
    const r1 = d.receipts[1]!;
    expect(r1.amount).toBe(11_200);
    expect(r1.lines[0]?.unitPrice).toBe(10_000);
    const vatAcct = d.accounts.find((a) => a.code === "2200")!;
    const j1 = d.journals.find((j) => j.id === r1.journalId)!;
    expect(j1.lines.find((l) => l.accountId === vatAcct.id)?.credit).toBe(1_200);

    // Toggle tax OFF via updateReceipt and verify VAT line removed cleanly + balanced TB
    d = updateReceipt(d, r1.id, { taxRate: 0, amount: 11_200 });
    const r1Updated = d.receipts.find((r) => r.id === r1.id)!;
    expect(r1Updated.taxRate).toBe(0);
    const j1Updated = d.journals.find((j) => j.id === r1.journalId)!;
    expect(j1Updated.lines.some((l) => l.accountId === vatAcct.id)).toBe(false);
    expect(tbBalanced(d)).toBe(true);
  });

  it("splits Input VAT (1300) cleanly on issueCheck/updateCheck and addExpense/updateJournalEntry", () => {
    let d = balancedFixture();
    const expAcct = d.accounts.find((a) => !a.bankId && a.type === "expense")!;
    const inputVat = d.accounts.find((a) => a.code === "1300")!;

    d = issueCheck(d, {
      bankId: "b1",
      payee: "MERALCO",
      accountId: expAcct.id,
      amount: 11_200,
      issueDate: "2026-04-01",
      taxRate: 12,
    });
    const chk = d.checks[0]!;
    expect(chk.taxRate).toBe(12);
    const chkJournal = d.journals.find((j) => j.id === chk.journalId)!;
    expect(chkJournal.lines.find((l) => l.accountId === expAcct.id)?.debit).toBe(10_000);
    expect(chkJournal.lines.find((l) => l.accountId === inputVat.id)?.debit).toBe(1_200);

    d = updateCheck(d, chk.id, { taxRate: 0, amount: 11_200 });
    expect(d.checks[0]!.taxRate).toBeUndefined();
    expect(
      d.journals
        .find((j) => j.id === chk.journalId)!
        .lines.some((l) => l.accountId === inputVat.id),
    ).toBe(false);

    d = addExpense(d, {
      date: "2026-04-02",
      bankId: "b1",
      accountId: expAcct.id,
      amount: 22_400,
      description: "PLDT",
      taxRate: 12,
    });
    const expJ = d.journals.at(-1)!;
    expect(expJ.taxRate).toBe(12);
    expect(expJ.lines.find((l) => l.accountId === expAcct.id)?.debit).toBe(20_000);
    expect(expJ.lines.find((l) => l.accountId === inputVat.id)?.debit).toBe(2_400);

    d = updateJournalEntry(d, expJ.id, { taxRate: 0, amount: 22_400 });
    const expJUpdated = d.journals.find((j) => j.id === expJ.id)!;
    expect(expJUpdated.taxRate).toBeUndefined();
    expect(expJUpdated.lines.some((l) => l.accountId === inputVat.id)).toBe(false);
    expect(tbBalanced(d)).toBe(true);
  });

  it("removes auto discrepancy adjustment journals on undoLastRecon, resets bill payment recon on voidBill, preserves shadow vendors & closed/reconciled names on merge, and safely moves banks", () => {
    let d = balancedFixture();
    const expAcct = d.accounts.find((a) => !a.bankId && a.type === "expense")!;
    d = addVendor(d, {
      ...EMPTY_VENDOR,
      id: "v-shadow",
      name: "EMP SHADOW",
      notes: "Employee payee (emp-1)",
    });
    d = addVendor(d, {
      ...EMPTY_VENDOR,
      id: "v-real",
      name: "REAL VENDOR",
      notes: "Main supplier",
    });
    d = addCustomer(d, { ...EMPTY_CUSTOMER, id: "c-drop", name: "Old Client" });
    d = addCustomer(d, { ...EMPTY_CUSTOMER, id: "c-keep", name: "New Client" });

    // Create a reconciled receipt for c-drop and an open receipt for c-drop
    d = createCashSale(d, {
      date: "2026-01-10",
      bankId: "b1",
      customerId: "c-drop",
      receivedFrom: "Old Client",
      lines: [{ description: "Jan sale", quantity: 1, unitPrice: 10_000 }],
      taxRate: 0,
    });
    const rJan = d.receipts[0]!;
    const snapJan = reconcileSnapshot(d, "b1", "2026-01-31");
    // Finish & Adjust with extra 500 statement discrepancy adjustment
    d = finishReconWithAdjustments(d, {
      bankId: "b1",
      statementDate: "2026-01-31",
      statementEnding: snapJan.beginning + 10_500,
      lines: [{ id: `receipt:${rJan.id}:b1`, kind: "receipt", sourceId: rJan.id }],
    });
    const reconRec = d.reconHistory.at(-1)!;
    expect((reconRec.autoJournalIds ?? []).length).toBe(1);
    const autoId = reconRec.autoJournalIds![0]!;
    expect(d.journals.some((j) => j.id === autoId)).toBe(true);

    // Undo recon should remove the auto-created adjustment journal cleanly
    d = undoLastRecon(d, "b1");
    expect(d.journals.some((j) => j.id === autoId)).toBe(false);

    // Re-reconcile Jan cleanly without discrepancy on both banks, close Jan, then test merge preservation
    d = finishRecon(d, {
      bankId: "b1",
      statementDate: "2026-01-31",
      statementEnding: snapJan.beginning + 10_000,
      lines: [{ id: `receipt:${rJan.id}:b1`, kind: "receipt", sourceId: rJan.id }],
    });
    const snapB2 = reconcileSnapshot(d, "b2", "2026-01-31");
    d = finishRecon(d, {
      bankId: "b2",
      statementDate: "2026-01-31",
      statementEnding: snapB2.book,
      lines: [],
    });
    d = closeBooks(d, "2026-01-31", true);

    // Reconciled Jan receipt keeps its historical receivedFrom even after merge
    d = createCashSale(d, {
      date: "2026-02-05",
      bankId: "b1",
      customerId: "c-drop",
      receivedFrom: "Old Client",
      lines: [{ description: "Feb sale", quantity: 1, unitPrice: 5_000 }],
      taxRate: 0,
    });
    const rFebId = d.receipts[1]!.id;
    d = mergeCustomers(d, "c-keep", "c-drop");
    expect(d.receipts.find((r) => r.id === rJan.id)!.receivedFrom).toBe("Old Client");
    expect(d.receipts.find((r) => r.id === rFebId)!.receivedFrom).toBe("New Client");

    // Merging shadow vendor preserves Employee payee marker
    d = issueCheck(d, {
      bankId: "b1",
      vendorId: "v-shadow",
      payee: "EMP SHADOW",
      accountId: expAcct.id,
      amount: 4_000,
      issueDate: "2026-02-05",
    });
    const chkId = d.checks[0]!.id;
    d = setCheckStatus(d, chkId, "voided", "2026-02-06");
    d = mergeVendors(d, "v-real", "v-shadow");
    const keptVendor = d.vendors.find((v) => v.id === "v-real")!;
    expect(isEmployeeShadowVendor(keptVendor)).toBe(true);
    // Voided check payee name is not retroactively rewritten
    expect(d.checks.find((c) => c.id === chkId)!.payee).toBe("EMP SHADOW");

    // voidBill resets payment recon ticks to pending
    d = createBill(d, {
      vendorId: "v-real",
      date: "2026-02-10",
      dueDate: "2026-02-20",
      amount: 3_000,
      accountId: expAcct.id,
    });
    const billId = d.bills[0]!.id;
    d = payBill(d, { billId, date: "2026-02-11", amount: 3_000, bankId: "b1" });
    const payId = d.bills[0]!.payments[0]!.id;
    d = setCashRecon(d, { kind: "bill-payment", sourceId: payId, bankId: "b1", recon: "cleared" });
    d = updateBillPayment(d, billId, payId, { memo: "Wire ref 99" });
    expect(d.journals.at(-1)?.lines.some((l) => l.memo === "Wire ref 99")).toBe(true);
    d = voidBill(d, billId, "2026-02-12");
    expect(d.bills[0]!.payments[0]!.recon).toBe("pending");

    // reassignCashBanks skips dual-leg transfer collision while moving other items & updating sourceId
    d = transferBanks(d, { fromId: "b1", toId: "b2", amount: 2_000, date: "2026-02-15" });
    const trJournal = d.journals.at(-1)!;
    d = addExpense(d, { date: "2026-02-15", bankId: "b1", accountId: expAcct.id, amount: 1_500 });
    const expJournal = d.journals.at(-1)!;
    d = reassignCashBanks(
      d,
      [
        { kind: "transfer", sourceId: trJournal.id, bankId: "b1" },
        { kind: "expense", sourceId: expJournal.id, bankId: "b1" },
      ],
      "b2",
    );
    const movedExp = d.journals.find((j) => j.id === expJournal.id)!;
    expect(movedExp.sourceId).toBe("b2");
    expect(movedExp.description).toBe("Expense — SEC");
  });

  it("routes CSV and JSON saves through Android SAF bridge when __PROWTEGE_ANDROID__ is present", async () => {
    const calls: Array<{ filename: string; mime: string; content: string; callbackId: string }> =
      [];
    const fakeWin: Record<string, unknown> = {
      __PROWTEGE_ANDROID__: {
        saveDocument(filename: string, mime: string, content: string, callbackId: string) {
          calls.push({ filename, mime, content, callbackId });
          queueMicrotask(() => {
            const cb = fakeWin.__prowtegeAndroidSaveResult as
              ((id: string, status: string, err: string) => void) | undefined;
            cb?.(callbackId, filename.includes("cancel") ? "aborted" : "saved", "");
          });
        },
      },
    };
    (globalThis as Record<string, unknown>).window = fakeWin;
    expect(hasAndroidBridge()).toBe(true);

    const saved = await exportCsvWithOutcome("ledger.csv", [
      { Date: "2026-01-01", Amount: "100.00" },
    ]);
    expect(saved).toBe("saved");
    expect(calls[0]?.mime).toBe("text/csv");

    const aborted = await downloadTextWithOutcome(
      "cancel-backup.json",
      "{}",
      "application/json;charset=utf-8",
    );
    expect(aborted).toBe(false);
    expect(calls[1]?.mime).toBe("application/json");
  });
});
