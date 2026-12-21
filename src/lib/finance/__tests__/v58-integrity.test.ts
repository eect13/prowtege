import { describe, it } from "vitest";
import assert from "node:assert/strict";
import { normalizeBooks } from "../normalize.ts";
import {
  addCustomer,
  addDeposit,
  addEmployee,
  addExpense,
  addVendor,
  createBill,
  createCashSale,
  createInvoice,
  finishRecon,
  issueCheck,
  payBill,
  payEmployee,
  postReconAdjustment,
  postReconDiscrepancy,
  recordInvoicePayment,
  removeEmployee,
  setCheckStatus,
} from "../actions.ts";
import { parseStrictAmountCents } from "../format.ts";
import { bankDailyBalanceForecast, cashForecast } from "../forecast.ts";
import {
  customerOpenBalance,
  safekeepingCash,
  spendableCash,
  totalCash,
  trialBalance,
  vendorOpenBalance,
} from "../ledger.ts";
import {
  customerHistory,
  customerTotalSales,
  vendorHistory,
  vendorTotalSpend,
} from "../party-history.ts";
import { reconcileSnapshot } from "../reconcile.ts";
import {
  cashLineTypeLabel,
  detectPreSaveDuplicate,
  nextUnusedCheckNumber,
  receiptRefDisplay,
} from "../register.ts";
import { EMPTY_CUSTOMER, EMPTY_VENDOR, type FinanceData } from "../types.ts";

function testBooks(): FinanceData {
  return normalizeBooks({
    settings: {
      companyName: "v5.8 Test Co",
      currency: "PHP",
      fiscalYearStart: 1,
      taxEnabled: true,
      taxRate: 12,
    },
    banks: [
      {
        id: "bank-op",
        name: "BDO Checking",
        nickname: "BDO",
        accountNumber: "1001",
        openingBalance: 100_000,
        accountId: "acc-op",
        archived: false,
      },
      {
        id: "bank-alt",
        name: "RCBC Checking",
        nickname: "RCBC",
        accountNumber: "2002",
        openingBalance: 50_000,
        accountId: "acc-alt",
        archived: false,
      },
      {
        id: "bank-sk",
        name: "BDO Safekeeping",
        nickname: "BDO-SK",
        accountNumber: "1001-SK",
        openingBalance: 0,
        accountId: "acc-sk",
        archived: false,
        isSafekeeping: true,
        parentBankId: "bank-op",
      },
    ],
    accounts: [
      {
        id: "acc-op",
        code: "1000",
        name: "Cash BDO",
        type: "asset",
        bankId: "bank-op",
        system: true,
      },
      {
        id: "acc-alt",
        code: "1010",
        name: "Cash RCBC",
        type: "asset",
        bankId: "bank-alt",
        system: true,
      },
      {
        id: "acc-sk",
        code: "1015",
        name: "Cash BDO-SK",
        type: "asset",
        bankId: "bank-sk",
        system: true,
      },
      { id: "acc-ar", code: "1200", name: "Accounts Receivable", type: "asset", system: true },
      { id: "acc-ap", code: "2000", name: "Accounts Payable", type: "liability", system: true },
      { id: "acc-vat-out", code: "2200", name: "Output VAT", type: "liability", system: true },
      { id: "acc-vat-in", code: "1400", name: "Input VAT", type: "asset", system: true },
      { id: "acc-eq", code: "3000", name: "Owner Equity", type: "equity", system: true },
      { id: "acc-inc", code: "4000", name: "Sales Income", type: "income", system: true },
      { id: "acc-exp", code: "5100", name: "Operating Expense", type: "expense", system: false },
      { id: "acc-pay", code: "5300", name: "Payroll Expense", type: "expense", system: true },
    ],
    journals: [
      {
        id: "j-open",
        date: "2026-01-01",
        description: "Opening cash balances",
        sourceType: "opening",
        recon: "reconciled",
        lines: [
          { id: "lo-1", accountId: "acc-op", debit: 100_000, credit: 0, memo: "" },
          { id: "lo-2", accountId: "acc-alt", debit: 50_000, credit: 0, memo: "" },
          { id: "lo-3", accountId: "acc-eq", debit: 0, credit: 150_000, memo: "" },
        ],
      },
    ],
    nextNumbers: {
      invoice: 1,
      bill: 1,
      receipt: 1,
      check: { "bank-op": 1001, "bank-alt": 2001, "bank-sk": 1 },
    },
  });
}

describe("v5.8 integrity & honesty checks", () => {
  it("classifies exact receipt and payment tender labels & ref display", () => {
    assert.equal(cashLineTypeLabel({ kind: "receipt", method: "cash" }), "Cash Sale");
    assert.equal(cashLineTypeLabel({ kind: "receipt", method: "check" }), "Check Sale");
    assert.equal(cashLineTypeLabel({ kind: "receipt", method: "card" }), "Card Sale");
    assert.equal(cashLineTypeLabel({ kind: "receipt", method: "echeck" }), "e-Check Sale");
    assert.equal(cashLineTypeLabel({ kind: "receipt", method: "other" }), "Other Sale");
    assert.equal(cashLineTypeLabel({ kind: "payment", method: "check" }), "Check Receipt");
    assert.equal(cashLineTypeLabel({ kind: "payment", method: "card" }), "Card Receipt");
    assert.equal(cashLineTypeLabel({ kind: "check" }), "Check");
    assert.equal(cashLineTypeLabel({ kind: "deposit" }), "Deposit");
    assert.equal(cashLineTypeLabel({ kind: "expense" }), "Expense");
    assert.equal(cashLineTypeLabel({ kind: "transfer" }), "Transfer");

    assert.equal(receiptRefDisplay("check", "7788", "RCT-0001"), "Chk 7788");
    assert.equal(receiptRefDisplay("card", "9012", "RCT-0002"), "Card 9012");
    assert.equal(receiptRefDisplay("echeck", "EC-9", "RCT-0003"), "e-Chk EC-9");
    assert.equal(receiptRefDisplay("cash", "", "RCT-0004"), "RCT-0004");
  });

  it("validates strict amount parsing cleanly", () => {
    const ok = parseStrictAmountCents("₱1,250.50");
    assert.equal(ok.ok, true);
    if (ok.ok) assert.equal(ok.cents, 125_050);

    const zeroErr = parseStrictAmountCents("0");
    assert.equal(zeroErr.ok, false);
    const zeroOk = parseStrictAmountCents("0.00", { allowZero: true });
    assert.equal(zeroOk.ok, true);
    if (zeroOk.ok) assert.equal(zeroOk.cents, 0);

    const negErr = parseStrictAmountCents("-25");
    assert.equal(negErr.ok, false);
    const negOk = parseStrictAmountCents("-25.00", { allowNegative: true });
    assert.equal(negOk.ok, true);
    if (negOk.ok) assert.equal(negOk.cents, -2500);

    assert.equal(parseStrictAmountCents("abc").ok, false);
    assert.equal(parseStrictAmountCents("").ok, false);
    assert.equal(parseStrictAmountCents("12.34.56").ok, false);
  });

  it("detects duplicate check/ref numbers across dates & same-day duplicate cash lines while ignoring voided checks and other banks", () => {
    let data = testBooks();
    data = issueCheck(data, {
      bankId: "bank-op",
      payee: "Manila Power",
      accountId: "acc-exp",
      amount: 12_500,
      issueDate: "2026-04-02",
      checkNumber: "1001",
    });

    // Next check # skips 1001
    assert.equal(nextUnusedCheckNumber(data, "bank-op"), "1002");

    // Duplicate check # on same bank triggers even on different date & amount
    const dupCheck = detectPreSaveDuplicate(data, {
      bankId: "bank-op",
      date: "2026-05-10",
      amount: 99_900,
      direction: "out",
      refKind: "check",
      refNumber: "1001",
    });
    assert.ok(dupCheck);
    assert.equal(dupCheck.reason, "check-number");

    // Different bank with same check # is allowed
    const otherBank = detectPreSaveDuplicate(data, {
      bankId: "bank-alt",
      date: "2026-05-10",
      amount: 99_900,
      direction: "out",
      refKind: "check",
      refNumber: "1001",
    });
    assert.equal(otherBank, undefined);

    // Same-day matching bank/amount/direction/payee triggers transaction duplicate
    data = createCashSale(data, {
      date: "2026-04-05",
      bankId: "bank-op",
      receivedFrom: "Walk-in Buyer",
      method: "check",
      checkNumber: "7701",
      taxRate: 0,
      lines: [{ description: "Goods", quantity: 1, unitPrice: 5_000 }],
    });
    const dupSale = detectPreSaveDuplicate(data, {
      bankId: "bank-op",
      date: "2026-04-05",
      amount: 5_000,
      direction: "in",
      party: "Walk-in Buyer",
    });
    assert.ok(dupSale);
    assert.equal(dupSale.reason, "transaction");

    // Voided check number is ignored
    const chkId = data.checks[0]!.id;
    data = setCheckStatus(data, chkId, "voided", "2026-04-03");
    const afterVoid = detectPreSaveDuplicate(data, {
      bankId: "bank-op",
      date: "2026-05-10",
      amount: 99_900,
      direction: "out",
      refKind: "check",
      refNumber: "1001",
    });
    assert.equal(afterVoid, undefined);
  });

  it("postReconDiscrepancy clears historical beginning-balance drift and preserves Trial Balance balance", () => {
    let data = testBooks();
    // Simulate a reconciled statement whose ending balance drifted from book reconciled total
    data = normalizeBooks({
      ...data,
      reconHistory: [
        {
          id: "rec-1",
          bankId: "bank-op",
          statementDate: "2026-01-31",
          statementEnding: 105_000,
          lines: [],
          finishedAt: 1,
        },
      ],
    });

    const before = reconcileSnapshot(data, "bank-op", "2026-02-28");
    assert.equal(before.beginning, 105_000);
    assert.equal(before.reconBeg, 100_000);
    assert.equal(before.drift, 5_000);

    const res = postReconDiscrepancy(data, { bankId: "bank-op", date: "2026-02-28" });
    data = res.data;
    assert.equal(res.amount, 5_000);

    const after = reconcileSnapshot(data, "bank-op", "2026-02-28");
    assert.equal(after.drift, 0);
    assert.equal(after.reconBeg, 105_000);

    const tb = trialBalance(data);
    const totalDebit = tb.reduce((s, r) => s + r.debit, 0);
    const totalCredit = tb.reduce((s, r) => s + r.credit, 0);
    assert.equal(totalDebit, totalCredit);
  });

  it("prevents deleting an employee with active paychecks until voided", () => {
    let data = testBooks();
    data = addEmployee(data, {
      name: "Maria Santos",
      payType: "salary",
      rate: 3_000_000,
      bankId: "bank-op",
      active: true,
    });
    const empId = data.employees[0]!.id;
    data = payEmployee(data, {
      employeeId: empId,
      amount: 3_000_000,
      bankId: "bank-op",
      date: "2026-04-15",
    });

    assert.throws(() => removeEmployee(data, empId), /paycheck|cannot delete|check/i);

    const chkId = data.checks[0]!.id;
    data = setCheckStatus(data, chkId, "voided", "2026-04-16");
    const removed = removeEmployee(data, empId);
    assert.equal(removed.employees.length, 0);
  });

  it("rejects bill & invoice overpayments instead of clamping silently", () => {
    let data = testBooks();
    data = addCustomer(data, { ...EMPTY_CUSTOMER, name: "Acme Buyer" });
    data = addVendor(data, { ...EMPTY_VENDOR, name: "Acme Vendor" });

    data = createInvoice(data, {
      customerId: data.customers[0]!.id,
      date: "2026-04-01",
      dueDate: "2026-04-30",
      taxRate: 0,
      lines: [{ description: "Service", quantity: 1, unitPrice: 10_000 }],
    });
    const invId = data.invoices[0]!.id;
    assert.throws(
      () =>
        recordInvoicePayment(data, {
          invoiceId: invId,
          date: "2026-04-02",
          amount: 15_000,
          bankId: "bank-op",
        }),
      /exceed|open balance|overpay/i,
    );

    data = createBill(data, {
      vendorId: data.vendors[0]!.id,
      date: "2026-04-01",
      dueDate: "2026-04-30",
      amount: 8_000,
      accountId: "acc-exp",
      taxRate: 0,
    });
    const billId = data.bills[0]!.id;
    assert.throws(
      () =>
        payBill(data, {
          billId,
          date: "2026-04-02",
          amount: 9_000,
          bankId: "bank-op",
        }),
      /exceed|open balance|overpay/i,
    );
  });

  it("ignores budget items with blank startMonth and respects asOf date on cash helpers", () => {
    let data = testBooks();
    data = normalizeBooks({
      ...data,
      budgetItems: [
        {
          id: "b-empty",
          name: "Blank Month Bug",
          kind: "inflow",
          amount: 50_000,
          startMonth: "",
          notes: "",
        },
        {
          id: "b-future",
          name: "Future Budget",
          kind: "inflow",
          amount: 25_000,
          startMonth: "2026-12",
          notes: "",
        },
      ],
    });
    const points = cashForecast(data, 15, "2026-06-01");
    assert.ok(points.every((p) => p.inflows === 0));

    data = addDeposit(data, {
      date: "2026-05-01",
      bankId: "bank-sk",
      amount: 20_000,
      memo: "Undeposited",
    });
    assert.equal(spendableCash(data, "2026-04-30"), 150_000);
    assert.equal(safekeepingCash(data, "2026-04-30"), 0);
    assert.equal(totalCash(data, "2026-04-30"), 150_000);
    assert.equal(safekeepingCash(data, "2026-05-01"), 20_000);
    assert.equal(totalCash(data, "2026-05-01"), 170_000);
  });

  it("supports past start dates and 1–1825 day ranges in bankDailyBalanceForecast without 7–365 clamping", () => {
    let data = testBooks();
    data = addDeposit(data, {
      date: "2025-11-10",
      bankId: "bank-op",
      amount: 25_000,
      memo: "Past deposit",
    });

    // Single-day historical inspection
    const oneDay = bankDailyBalanceForecast(data, 1, "2025-11-10", { includeSafekeeping: false });
    assert.equal(oneDay.days, 1);
    assert.equal(oneDay.rows.length, 1);
    assert.equal(oneDay.rows[0]!.date, "2025-11-10");
    assert.equal(oneDay.rows[0]!.balances["bank-op"], 125_000);

    // Multi-year horizon (500 days > old 365 clamp)
    const longRange = bankDailyBalanceForecast(data, 500, "2025-11-01", {
      includeSafekeeping: false,
    });
    assert.equal(longRange.days, 500);
    assert.equal(longRange.rows.length, 500);
    assert.equal(longRange.rows[0]!.balances["bank-op"], 100_000);
    assert.equal(longRange.rows[9]!.date, "2025-11-10");
    assert.equal(longRange.rows[9]!.balances["bank-op"], 125_000);
  });

  it("posts positive and negative discrepancy adjustments cleanly for guided 1-click Reconcile finish", () => {
    let data = testBooks();

    // Positive adjustment (+₱150.00 -> statement ending 115,000 vs 100,000 opening)
    const pos = postReconAdjustment(data, {
      bankId: "bank-op",
      date: "2026-03-31",
      amount: 15_000,
      kind: "discrepancy",
    });
    data = finishRecon(pos.data, {
      bankId: "bank-op",
      statementDate: "2026-03-31",
      statementEnding: 115_000,
      lines: [{ id: `journal:${pos.journalId}:bank-op`, kind: "deposit", sourceId: pos.journalId }],
    });

    // Negative adjustment (-₱50.00 -> statement ending 110,000 vs 115,000 beginning)
    const neg = postReconAdjustment(data, {
      bankId: "bank-op",
      date: "2026-04-30",
      amount: -5_000,
      kind: "discrepancy",
    });
    data = finishRecon(neg.data, {
      bankId: "bank-op",
      statementDate: "2026-04-30",
      statementEnding: 110_000,
      lines: [{ id: `journal:${neg.journalId}:bank-op`, kind: "expense", sourceId: neg.journalId }],
    });

    assert.equal(data.banks.find((b) => b.id === "bank-op")?.lastStatementEnding, 110_000);
    const tb = trialBalance(data);
    const totalDebit = tb.reduce((s, r) => s + r.debit, 0);
    const totalCredit = tb.reduce((s, r) => s + r.credit, 0);
    assert.equal(totalDebit, totalCredit);
  });

  it("excludes Draft invoices from customer running balance and links vendorId on direct expenses", () => {
    let data = testBooks();
    data = addCustomer(data, { ...EMPTY_CUSTOMER, name: "Harbor Buyer" });
    data = addVendor(data, { ...EMPTY_VENDOR, name: "Harbor Supplier" });
    const custId = data.customers[0]!.id;
    const vendId = data.vendors[0]!.id;

    // Draft invoice must NOT inflate running balance or open balance or total sales
    data = createInvoice(data, {
      customerId: custId,
      date: "2026-05-01",
      dueDate: "2026-05-31",
      taxRate: 0,
      status: "draft",
      lines: [{ description: "Draft Quote", quantity: 1, unitPrice: 50_000 }],
    });
    assert.equal(customerOpenBalance(data, custId), 0);
    assert.equal(customerTotalSales(data, custId), 0);
    assert.equal(customerHistory(data, custId)[0]!.balance, 0);

    // Cash sale increases customerTotalSales while open balance stays 0
    data = createCashSale(data, {
      date: "2026-05-02",
      bankId: "bank-op",
      customerId: custId,
      receivedFrom: "Harbor Buyer",
      taxRate: 0,
      lines: [{ description: "Walk-in", quantity: 1, unitPrice: 30_000 }],
    });
    assert.equal(customerOpenBalance(data, custId), 0);
    assert.equal(customerTotalSales(data, custId), 30_000);

    // Direct Register expense linked to vendorId appears in vendorHistory and vendorTotalSpend
    data = addExpense(data, {
      bankId: "bank-op",
      date: "2026-05-03",
      amount: 12_500,
      accountId: "acc-exp",
      vendorId: vendId,
      description: "Harbor Supplier",
      memo: "Dock fee",
    });
    const vHist = vendorHistory(data, vendId);
    assert.equal(vHist.length, 1);
    assert.equal(vHist[0]!.type, "Expense");
    assert.equal(vHist[0]!.amount, 12_500);
    assert.equal(vendorOpenBalance(data, vendId), 0);
    assert.equal(vendorTotalSpend(data, vendId), 12_500);
  });
});
