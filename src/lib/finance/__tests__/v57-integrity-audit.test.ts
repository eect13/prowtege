import { describe, it } from "vitest";
import assert from "node:assert/strict";
import {
  addBank,
  addDeposit,
  addSafekeepingForBank,
  createBill,
  createCashSale,
  createInvoice,
  finishRecon,
  issueCheck,
  payBill,
  recordInvoicePayment,
  removeBank,
  removeBillPayment,
  removeCashLine,
  updateBillPayment,
  updateCheck,
  updateJournalEntry,
  updateReceipt,
  voidBill,
} from "../actions.ts";
import { cashRegisterRowsFromLines, employeeRows, ledgerRows } from "../export.ts";
import {
  accountBalance,
  incomeStatement,
  pendingChecksTotal,
  trialBalance,
  vatBalances,
} from "../ledger.ts";
import { hasSubstantiveBooks } from "../local-backup.ts";
import { normalizeBooks } from "../normalize.ts";
import { rosterStatutoryEstimate } from "../tax/ph-payroll.ts";
import { bookBalanceOn } from "../reconcile.ts";
import { cashBook, withRunningBalance } from "../register.ts";
import type { FinanceData } from "../types.ts";

function fixture(): FinanceData {
  return normalizeBooks({
    settings: {
      companyName: "Prowtege v5.7 Audit Co",
      currency: "PHP",
      fiscalYearStart: 1,
      taxEnabled: true,
      defaultTaxRate: 12,
      modulePhPayroll: true,
    },
    banks: [
      {
        id: "bank-op",
        name: "BDO",
        nickname: "Operating",
        accountNumber: "1001",
        openingBalance: 100_000_00,
        accountId: "acc-op",
        archived: false,
      },
      {
        id: "bank-pay",
        name: "UnionBank",
        nickname: "Payroll",
        accountNumber: "1002",
        openingBalance: 50_000_00,
        accountId: "acc-pay",
        archived: false,
      },
    ],
    accounts: [
      {
        id: "acc-op",
        code: "1000",
        name: "Cash — Operating",
        type: "asset",
        bankId: "bank-op",
        system: true,
      },
      {
        id: "acc-pay",
        code: "1010",
        name: "Cash — Payroll",
        type: "asset",
        bankId: "bank-pay",
        system: true,
      },
      { id: "acc-ar", code: "1200", name: "Accounts Receivable", type: "asset", system: true },
      { id: "acc-in-vat", code: "1300", name: "Input VAT", type: "asset", system: true },
      { id: "acc-ap", code: "2000", name: "Accounts Payable", type: "liability", system: true },
      { id: "acc-out-vat", code: "2200", name: "Output VAT", type: "liability", system: true },
      { id: "acc-eq", code: "3000", name: "Opening Balance Equity", type: "equity", system: true },
      { id: "acc-sales", code: "4000", name: "Sales", type: "income", system: true },
      { id: "acc-opex", code: "5000", name: "Operating Expense", type: "expense", system: true },
    ],
    journals: [
      {
        id: "j-open-op",
        date: "2026-01-01",
        description: "Opening Operating",
        sourceType: "opening",
        sourceId: "bank-op",
        recon: "pending",
        lines: [
          { id: "lo1", accountId: "acc-op", debit: 100_000_00, credit: 0, memo: "" },
          { id: "lo2", accountId: "acc-eq", debit: 0, credit: 100_000_00, memo: "" },
        ],
      },
      {
        id: "j-open-pay",
        date: "2026-01-01",
        description: "Opening Payroll",
        sourceType: "opening",
        sourceId: "bank-pay",
        recon: "pending",
        lines: [
          { id: "lp1", accountId: "acc-pay", debit: 50_000_00, credit: 0, memo: "" },
          { id: "lp2", accountId: "acc-eq", debit: 0, credit: 50_000_00, memo: "" },
        ],
      },
    ],
    customers: [
      {
        id: "cust-1",
        name: "Harbor Buyer",
        contact: "",
        email: "",
        phone: "",
        address: "",
        terms: "",
        notes: "",
        sortOrder: 0,
      },
    ],
    vendors: [
      {
        id: "vend-1",
        name: "Meralco",
        contact: "",
        email: "",
        phone: "",
        address: "",
        terms: "",
        notes: "",
        accountNumber: "",
        sortOrder: 0,
      },
    ],
    employees: [
      {
        id: "emp-1",
        name: "Ana Reyes",
        title: "Manager",
        email: "",
        phone: "",
        payType: "salary",
        rate: 4_500_000,
        bankId: "bank-pay",
        hireDate: "2025-01-01",
        payPeriod: "semimonthly",
        statutory: true,
        active: true,
        notes: "",
        sortOrder: 0,
      },
    ],
  });
}

function assertTbBalanced(data: FinanceData) {
  const rows = trialBalance(data);
  const debit = rows.reduce((s, r) => s + r.debit, 0);
  const credit = rows.reduce((s, r) => s + r.credit, 0);
  assert.equal(debit, credit, `Trial balance mismatch: ${debit} vs ${credit}`);
}

describe("v5.7.0 — Reconciled Strict Lock (C7) & Memo-Only Edits", () => {
  it("blocks non-memo edits & deletes on reconciled lines while preserving recon on memoOnly edits", () => {
    let data = fixture();
    data = issueCheck(data, {
      bankId: "bank-op",
      payee: "Meralco",
      amount: 12_000_00,
      issueDate: "2026-09-05",
      checkNumber: "CHK-700",
      accountId: "acc-opex",
      memo: "Original check memo",
    });
    data = createCashSale(data, {
      bankId: "bank-op",
      receivedFrom: "Walk-in Client",
      date: "2026-09-06",
      method: "cash",
      notes: "Original sale memo",
      taxRate: 0,
      lines: [{ description: "Counter sale", quantity: 1, unitPrice: 8_500_00 }],
    });
    data = addDeposit(data, {
      bankId: "bank-op",
      date: "2026-09-07",
      amount: 4_000_00,
      memo: "Original deposit desc",
      accountId: "acc-sales",
    });
    data = createBill(data, {
      vendorId: "vend-1",
      date: "2026-09-08",
      dueDate: "2026-09-28",
      amount: 3_000_00,
      accountId: "acc-opex",
      memo: "Bill",
      reference: "INV-V1",
      taxRate: 0,
    });
    const bill = data.bills.at(-1)!;
    data = payBill(data, {
      billId: bill.id,
      bankId: "bank-op",
      date: "2026-09-09",
      amount: 3_000_00,
    });

    const chk = data.checks.at(-1)!;
    const rcp = data.receipts.at(-1)!;
    const dep = data.journals.find((j) => j.sourceType === "deposit")!;
    const payId = data.bills.find((b) => b.id === bill.id)!.payments[0]!.id;

    const ending = bookBalanceOn(data, "bank-op", "2026-09-30");
    data = finishRecon(data, {
      bankId: "bank-op",
      statementDate: "2026-09-30",
      statementEnding: ending,
      lines: cashBook(data, "bank-op", { dateTo: "2026-09-30" }).lines.map((l) => ({
        kind: l.kind,
        sourceId: l.sourceId,
      })),
    });

    // All four items must reject edits without explicit allowReconciled and reject deletion.
    assert.throws(() => updateCheck(data, chk.id, { amount: 11_000_00 }), /statement|reconcil/i);
    assert.throws(() => updateReceipt(data, rcp.id, { amount: 9_000_00 }), /statement|reconcil/i);
    assert.throws(
      () => updateJournalEntry(data, dep.id, { amount: 5_000_00 }),
      /statement|reconcil/i,
    );
    assert.throws(
      () =>
        updateBillPayment(data, bill.id, payId, {
          date: "2026-09-09",
          amount: 2_500_00,
          bankId: "bank-op",
        }),
      /statement|reconcil/i,
    );
    assert.throws(
      () => removeCashLine(data, { kind: "check", sourceId: chk.id }),
      /statement|reconcil/i,
    );

    // Memo-only edits with allowReconciled: true keep recon === "reconciled".
    data = updateCheck(data, chk.id, { memo: "Clarified check memo", allowReconciled: true });
    data = updateReceipt(data, rcp.id, { memo: "Clarified sale memo", allowReconciled: true });
    data = updateJournalEntry(data, dep.id, {
      description: "Clarified deposit",
      allowReconciled: true,
    });

    assert.equal(data.checks.find((c) => c.id === chk.id)?.memo, "Clarified check memo");
    assert.equal(data.checks.find((c) => c.id === chk.id)?.recon, "reconciled");
    assert.equal(data.receipts.find((r) => r.id === rcp.id)?.memo, "Clarified sale memo");
    assert.equal(data.receipts.find((r) => r.id === rcp.id)?.recon, "reconciled");
    assert.equal(data.journals.find((j) => j.id === dep.id)?.description, "Clarified deposit");
    assert.equal(data.journals.find((j) => j.id === dep.id)?.recon, "reconciled");
    assertTbBalanced(data);
  });
});

describe("v5.7.0 — Receipts Allocation, Exact Deposit Default & Void Bill Payments", () => {
  it("supports walk-in cash sale edits without customerId and updates existing invoice payments without duplicating applications (C4)", () => {
    let data = fixture();
    data = createInvoice(data, {
      customerId: "cust-1",
      date: "2026-09-01",
      dueDate: "2026-09-30",
      lines: [{ description: "Freight", quantity: 1, unitPrice: 20_000_00 }],
      taxRate: 0,
      notes: "",
    });
    const inv = data.invoices.at(-1)!;
    data = recordInvoicePayment(data, {
      invoiceId: inv.id,
      bankId: "bank-op",
      date: "2026-09-05",
      amount: 10_000_00,
    });
    const payReceipt = data.receipts.at(-1)!;
    assert.equal(data.invoices.find((i) => i.id === inv.id)?.payments.length, 1);

    // Updating the existing payment receipt adjusts its linked payment cleanly in-place.
    data = updateReceipt(data, payReceipt.id, { amount: 15_000_00, memo: "Partial increased" });
    const invAfter = data.invoices.find((i) => i.id === inv.id)!;
    assert.equal(invAfter.payments.length, 1);
    assert.equal(invAfter.payments[0]?.amount, 15_000_00);
    assert.equal(invAfter.status, "partial");

    // Walk-in cash sale with blank customerId + taxRate: 0 records exact deposit with zero Output VAT (H7).
    const beforeVat = vatBalances(data).output;
    data = createCashSale(data, {
      bankId: "bank-op",
      customerId: "",
      receivedFrom: "Walk-in Cash Customer",
      date: "2026-09-10",
      method: "cash",
      notes: "Exact deposit",
      taxRate: 0,
      lines: [{ description: "Cash sale", quantity: 1, unitPrice: 10_000_00 }],
    });
    const walkIn = data.receipts.at(-1)!;
    assert.equal(walkIn.amount, 10_000_00);
    assert.equal(vatBalances(data).output, beforeVat);

    data = updateReceipt(data, walkIn.id, {
      receivedFrom: "Walk-in Counter #2",
      amount: 12_500_00,
    });
    assert.equal(data.receipts.find((r) => r.id === walkIn.id)?.amount, 12_500_00);
    assertTbBalanced(data);
  });

  it("keeps bill status void when removeBillPayment removes a payment on a voided bill", () => {
    let data = fixture();
    data = createBill(data, {
      vendorId: "vend-1",
      date: "2026-09-02",
      dueDate: "2026-09-22",
      amount: 5_000_00,
      accountId: "acc-opex",
      memo: "Void bill test",
      reference: "VB-1",
      taxRate: 0,
    });
    const bill = data.bills.at(-1)!;
    data = payBill(data, {
      billId: bill.id,
      bankId: "bank-op",
      date: "2026-09-04",
      amount: 2_000_00,
    });
    const payId = data.bills.find((b) => b.id === bill.id)!.payments[0]!.id;
    data = voidBill(data, bill.id, "2026-09-05");
    assert.equal(data.bills.find((b) => b.id === bill.id)?.status, "void");

    data = removeBillPayment(data, payId);
    const after = data.bills.find((b) => b.id === bill.id)!;
    assert.equal(after.status, "void");
    assert.equal(after.payments.length, 0);
    assertTbBalanced(data);
  });
});

describe("v5.7.0 — Reporting Window Sync, Exports, Payroll & Backup Guards", () => {
  it("filters P&L by Global Period from-date, excludes safekeeping/archived pending checks, and computes PH period statutory totals", () => {
    let data = fixture();
    // Create Sept revenue and Oct revenue to verify from-date filtering.
    data = addDeposit(data, {
      bankId: "bank-op",
      date: "2026-09-15",
      amount: 20_000_00,
      memo: "Sept revenue",
      accountId: "acc-sales",
    });
    data = addDeposit(data, {
      bankId: "bank-op",
      date: "2026-10-10",
      amount: 35_000_00,
      memo: "Oct revenue",
      accountId: "acc-sales",
    });

    const octOnly = incomeStatement(data, "2026-10-31", "2026-10-01");
    assert.equal(octOnly.income, 35_000_00);
    const cumulative = incomeStatement(data, "2026-10-31");
    assert.equal(cumulative.income, 55_000_00);
    assert.equal(accountBalance(data, "acc-sales", "2026-09-30"), 20_000_00);

    // Pending checks activeOnly + excludeSafekeeping ignores -SK and archived banks.
    data = issueCheck(data, {
      bankId: "bank-op",
      payee: "Meralco",
      amount: 5_000_00,
      issueDate: "2026-10-12",
      checkNumber: "101",
      accountId: "acc-opex",
    });
    data = addSafekeepingForBank(data, "bank-op");
    const skBank = data.banks.find((b) => b.isSafekeeping)!;
    data = issueCheck(data, {
      bankId: skBank.id,
      payee: "Safekeep test",
      amount: 9_000_00,
      issueDate: "2026-10-12",
      checkNumber: "102",
      accountId: "acc-opex",
    });
    const activePending = pendingChecksTotal(data, undefined, {
      activeOnly: true,
      excludeSafekeeping: true,
    });
    assert.equal(activePending, 5_000_00);

    // PH Roster period vs monthly figures stay consistent for semi-monthly staff.
    const roster = rosterStatutoryEstimate(data);
    assert.equal(roster.rows.length, 1);
    assert.equal(roster.period.monthlyGross, roster.rows[0]!.parts.monthlyGross);
    assert.ok(roster.monthly.net > roster.period.net);

    // Filtered CSV helpers export exact subsets cleanly.
    const filteredBook = withRunningBalance(
      cashBook(data, "bank-op", { dateFrom: "2026-10-01", dateTo: "2026-10-31" }).lines.filter(
        (l) => l.kind !== "opening",
      ),
    );
    const csvCash = cashRegisterRowsFromLines(data, filteredBook);
    assert.equal(csvCash.length, filteredBook.length);

    const octJournals = data.journals.filter((j) => j.date >= "2026-10-01");
    const csvLedger = ledgerRows(data, octJournals);
    assert.equal(
      csvLedger.length,
      octJournals.reduce((s, j) => s + j.lines.length, 0),
    );

    const csvEmp = employeeRows(data);
    assert.equal(csvEmp.length, 1);

    // Bank removal guard + substantive backup check.
    assert.throws(() => removeBank(data, "bank-op"), /safekeeping/i);
    assert.equal(hasSubstantiveBooks(data), true);
    const blankShell = normalizeBooks({
      settings: data.settings,
      banks: [],
      accounts: [],
      journals: [],
      customers: [],
      vendors: [],
      employees: [],
    });
    assert.equal(hasSubstantiveBooks(blankShell), false);

    // Adding a bank still keeps unique GL account codes.
    const withThird = addBank(data, {
      name: "RCBC",
      nickname: "RCBC Main",
      accountNumber: "9009",
      openingBalance: 0,
    });
    assert.equal(new Set(withThird.accounts.map((a) => a.code)).size, withThird.accounts.length);
  });
});
