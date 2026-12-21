import { describe, it } from "vitest";
import assert from "node:assert/strict";
import {
  addBank,
  addDeposit,
  addExpense,
  addSafekeepingForBank,
  createBill,
  createCashSale,
  createInvoice,
  finishRecon,
  issueCheck,
  payBill,
  payEmployee,
  payEmployees,
  reassignCashBank,
  recordInvoicePayment,
  removeBank,
  removeCheck,
  rescheduleCashLine,
  setCheckStatus,
  transferBanks,
  undoLastRecon,
  updateCheck,
  updateInvoiceRecord,
  updateJournalEntry,
  updateReceipt,
  updateSettings,
  voidInvoice,
} from "../actions.ts";
import { mergeBooks } from "../export.ts";
import { cashForecast } from "../forecast.ts";
import { parseAmountToCents } from "../format.ts";
import { bankBookBalance, invoiceSubtotal, trialBalance } from "../ledger.ts";
import { normalizeBooks } from "../normalize.ts";
import { vendorHistory } from "../party-history.ts";
import { estimate13thMonth } from "../tax/ph-bir.ts";
import { bookBalanceOn, unclearedLines } from "../reconcile.ts";
import { cashBook, rescheduleKind } from "../register.ts";
import { computeSgCpfForPeriod } from "../tax/sg-cpf.ts";
import { customerStatement } from "../statement.ts";
import type { FinanceData } from "../types.ts";
import { archiveClosedYear, restoreClosedYear } from "../year-archive.ts";

function fixture(): FinanceData {
  return normalizeBooks({
    settings: {
      companyName: "Prowtege Test Co",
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
        name: "Metrobank",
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
      { id: "acc-ap", code: "2000", name: "Accounts Payable", type: "liability", system: true },
      { id: "acc-eq", code: "3000", name: "Opening Balance Equity", type: "equity", system: true },
      { id: "acc-sales", code: "4000", name: "Sales", type: "income", system: true },
      { id: "acc-opex", code: "5000", name: "Operating Expense", type: "expense", system: true },
      { id: "acc-payroll", code: "5300", name: "Payroll", type: "expense", system: true },
    ],
    journals: [
      {
        id: "j-open-op",
        date: "2025-01-01",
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
        date: "2025-01-01",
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
  const d = rows.reduce((s, r) => s + r.debit, 0);
  const c = rows.reduce((s, r) => s + r.credit, 0);
  assert.equal(d, c, `Trial balance mismatch: ${d} vs ${c}`);
}

describe("Phase 2 — statutory payroll edits & semi-monthly runs", () => {
  it("preserves statutory split & TB balance on metadata edit and bank reassignment", () => {
    let data = payEmployee(fixture(), {
      employeeId: "emp-1",
      amount: 2_250_000,
      date: "2026-09-15",
      bankId: "bank-pay",
      statutory: true,
    });
    const chk = data.checks.at(-1)!;
    const origJournal = data.journals.find((j) => j.id === chk.journalId)!;
    assert.ok(origJournal.lines.length > 2);

    // Move bank & edit memo/checkNumber without corrupting statutory liabilities.
    data = updateCheck(data, chk.id, { memo: "Updated memo", checkNumber: "9001" });
    data = reassignCashBank(data, { kind: "check", sourceId: chk.id, bankId: "bank-op" });

    assertTbBalanced(data);
    const updatedChk = data.checks.find((c) => c.id === chk.id)!;
    assert.equal(updatedChk.bankId, "bank-op");
    assert.equal(updatedChk.checkNumber, "9001");
    const updatedJournal = data.journals.find((j) => j.id === chk.journalId)!;
    assert.equal(updatedJournal.lines.length, origJournal.lines.length);
    assert.ok(
      updatedJournal.lines.some((l) => l.accountId === "acc-op" && l.credit === chk.amount),
    );
    assert.ok(!updatedJournal.lines.some((l) => l.accountId === "acc-pay" && l.credit > 0));

    // Changing net amount directly on a split payroll check is blocked cleanly.
    assert.throws(
      () => updateCheck(data, chk.id, { amount: chk.amount + 100 }),
      /split payroll check/,
    );
  });

  it("allows 1st-half and 2nd-half semi-monthly Pay all runs while blocking same-half duplicates", () => {
    let data = fixture();
    const run1 = payEmployees(data, { date: "2026-09-15", bankId: "bank-pay" });
    assert.equal(run1.posted, 1);
    data = run1.data;

    assert.throws(
      () => payEmployees(data, { date: "2026-09-10", bankId: "bank-pay" }),
      /already has paychecks/,
    );

    const run2 = payEmployees(data, { date: "2026-09-30", bankId: "bank-pay" });
    assert.equal(run2.posted, 1);
    assert.equal(run2.data.checks.filter((c) => c.employeeId === "emp-1").length, 2);
  });
});

describe("Phase 2 — year-archive, reconcile & reversal-dated voids", () => {
  it("keeps bookBalanceOn equal to GL bankBookBalance after packing closed year and preserves cross-year payments", () => {
    let data = fixture();
    data = addExpense(data, {
      bankId: "bank-op",
      date: "2025-06-10",
      amount: 15_000_00,
      accountId: "acc-opex",
      memo: "2025 rent",
    });
    // Cross-year invoice: dated Dec 2025, paid Jan 2026.
    data = createInvoice(data, {
      customerId: "cust-1",
      date: "2025-12-20",
      dueDate: "2026-01-19",
      lines: [{ description: "Year-end order", quantity: 1, unitPrice: 10_000_00 }],
      taxRate: 0,
      notes: "",
    });
    const inv = data.invoices.at(-1)!;
    data = recordInvoicePayment(data, {
      invoiceId: inv.id,
      bankId: "bank-op",
      date: "2026-01-08",
      amount: 10_000_00,
    });

    // Cross-year bill: dated Dec 2025, paid Jan 2026.
    data = createBill(data, {
      vendorId: "vend-1",
      date: "2025-12-22",
      dueDate: "2026-01-22",
      amount: 4_000_00,
      accountId: "acc-opex",
      memo: "2025 power",
      reference: "B-1",
      taxRate: 0,
    });
    const bill = data.bills.at(-1)!;
    data = payBill(data, {
      billId: bill.id,
      bankId: "bank-op",
      date: "2026-01-10",
      amount: 4_000_00,
    });

    data = updateSettings(data, { closedThrough: "2025-12-31" });
    const packed = archiveClosedYear(data, "2025-12-31");

    // Cross-year invoice, its 2026 receipt, and cross-year bill must NOT be dropped.
    assert.ok(packed.data.invoices.some((i) => i.id === inv.id));
    assert.ok(packed.data.receipts.some((r) => r.invoiceId === inv.id));
    assert.ok(packed.data.bills.some((b) => b.id === bill.id));

    // GL and cashBook must match after packing.
    assert.equal(
      bookBalanceOn(packed.data, "bank-op", "2026-01-31"),
      bankBookBalance(packed.data, "bank-op", "2026-01-31"),
    );
    assert.equal(
      bookBalanceOn(packed.data, "bank-pay", "2026-01-31"),
      bankBookBalance(packed.data, "bank-pay", "2026-01-31"),
    );
    assertTbBalanced(packed.data);
  });

  it("undoLastRecon targets chronologically newest statement even after restoreClosedYear", () => {
    let data = fixture();
    data = addDeposit(data, {
      bankId: "bank-op",
      date: "2025-03-01",
      amount: 5_000_00,
      memo: "Mar",
    });
    const marBook = bookBalanceOn(data, "bank-op", "2025-03-31");
    data = finishRecon(data, {
      bankId: "bank-op",
      statementDate: "2025-03-31",
      statementEnding: marBook,
      lines: cashBook(data, "bank-op", { dateTo: "2025-03-31" }).lines.map((l) => ({
        kind: l.kind,
        sourceId: l.sourceId,
      })),
    });
    data = updateSettings(data, { closedThrough: "2025-12-31" });
    const packed = archiveClosedYear(data, "2025-12-31");

    let hot = addDeposit(packed.data, {
      bankId: "bank-op",
      date: "2026-02-01",
      amount: 2_000_00,
      memo: "Feb",
    });
    const febBook = bookBalanceOn(hot, "bank-op", "2026-02-28");
    const febLine = cashBook(hot, "bank-op", {
      dateFrom: "2026-02-01",
      dateTo: "2026-02-28",
    }).lines.find((l) => l.party === "Feb")!;
    hot = finishRecon(hot, {
      bankId: "bank-op",
      statementDate: "2026-02-28",
      statementEnding: febBook,
      lines: [{ kind: febLine.kind, sourceId: febLine.sourceId }],
    });

    // Restoring 2025 appends 2025-03-31 to the end of reconHistory.
    const restored = restoreClosedYear(hot, packed.archive);
    const undone = undoLastRecon(restored, "bank-op");
    assert.equal(undone.banks.find((b) => b.id === "bank-op")?.lastStatementDate, "2025-03-31");
  });

  it("keeps Register bookBalanceOn equal to GL across months on retroactive check/bill voids", () => {
    let data = fixture();
    data = issueCheck(data, {
      bankId: "bank-op",
      vendorId: "vend-1",
      payee: "Meralco",
      issueDate: "2026-01-10",
      postDate: "2026-01-10",
      amount: 10_000_00,
      memo: "Jan check",
      accountId: "acc-opex",
    });
    const chk = data.checks.at(-1)!;
    data = setCheckStatus(data, chk.id, "voided", "2026-02-05");

    // As of Jan 31, the check was not yet voided.
    assert.equal(
      bookBalanceOn(data, "bank-op", "2026-01-31"),
      bankBookBalance(data, "bank-op", "2026-01-31"),
    );
    // As of Feb 28, both original and void reversal have posted; unclearedLines must not include voided check.
    assert.equal(
      bookBalanceOn(data, "bank-op", "2026-02-28"),
      bankBookBalance(data, "bank-op", "2026-02-28"),
    );
    assert.equal(
      unclearedLines(data, "bank-op", "2026-02-28").some((l) => l.sourceId === chk.id),
      false,
    );
    // Feb-filtered cashBook starts from Jan 31 balance and adds the Feb 5 reversal line.
    const feb = cashBook(data, "bank-op", { dateFrom: "2026-02-01", dateTo: "2026-02-28" });
    assert.equal(feb.opening, bankBookBalance(data, "bank-op", "2026-01-31"));
    assert.equal(
      feb.opening + feb.lines.reduce((s, l) => s + l.deposit - l.payment, 0),
      bankBookBalance(data, "bank-op", "2026-02-28"),
    );
  });
});

describe("Phase 2 — period locks, closed-period override & recon locks", () => {
  it("blocks closed-period mutations unless allowEditClosedPeriods is enabled, while keeping reconciled lines locked", () => {
    let data = fixture();
    data = issueCheck(data, {
      bankId: "bank-op",
      vendorId: "vend-1",
      payee: "Meralco",
      issueDate: "2026-01-15",
      postDate: "2026-01-15",
      amount: 1_000_00,
      memo: "Jan",
      accountId: "acc-opex",
    });
    const chk = data.checks.at(-1)!;
    data = transferBanks(data, {
      date: "2026-01-20",
      fromId: "bank-op",
      toId: "bank-pay",
      amount: 2_000_00,
      memo: "Xfer",
    });
    const xfer = data.journals.at(-1)!;
    // Reconcile Operating leg of the transfer on 2026-01-31.
    const janEnd = bookBalanceOn(data, "bank-op", "2026-01-31");
    data = finishRecon(data, {
      bankId: "bank-op",
      statementDate: "2026-01-31",
      statementEnding: janEnd,
      lines: [
        { kind: "check", sourceId: chk.id },
        { kind: "transfer", sourceId: xfer.id },
      ],
    });
    // Add an unreconciled Feb check and close through 2026-02-28.
    data = issueCheck(data, {
      bankId: "bank-op",
      vendorId: "vend-1",
      payee: "Meralco",
      issueDate: "2026-02-10",
      postDate: "2026-02-10",
      amount: 500_00,
      memo: "Feb",
      accountId: "acc-opex",
    });
    const febChk = data.checks.at(-1)!;
    data = updateSettings(data, { closedThrough: "2026-02-28" });

    // Closed-period edits are blocked by default.
    assert.throws(
      () => updateCheck(data, febChk.id, { memo: "Edited" }),
      /closed through 2026-02-28/,
    );
    assert.throws(
      () => updateJournalEntry(data, xfer.id, { description: "Edited xfer" }),
      /reconciled/i,
    );
    assert.throws(
      () => rescheduleCashLine(data, { kind: "check", sourceId: febChk.id, date: "2026-03-05" }),
      /closed through/,
    );
    assert.throws(() => removeCheck(data, febChk.id), /closed through/);

    // Reconciled transfer leg is blocked even via kind: "journal".
    assert.throws(
      () =>
        rescheduleCashLine(data, {
          kind: rescheduleKind("transfer")!,
          sourceId: xfer.id,
          date: "2026-03-05",
        }),
      /reconciled/i,
    );

    // Enable closed-period override.
    const unlocked = updateSettings(data, { allowEditClosedPeriods: true });
    const edited = updateCheck(unlocked, febChk.id, { memo: "Edited in closed period" });
    assert.equal(edited.checks.find((c) => c.id === febChk.id)?.memo, "Edited in closed period");
    assert.ok(edited.audit.some((a) => a.action === "closed-override"));

    // Reconciled lines remain strictly locked even when closed-period override is active.
    assert.throws(() => updateCheck(unlocked, chk.id, { memo: "Should fail" }), /reconciled/i);
    assert.throws(
      () =>
        rescheduleCashLine(unlocked, { kind: "journal", sourceId: xfer.id, date: "2026-03-05" }),
      /reconciled/i,
    );

    // voidInvoice resets child receipt recon to pending and stores reversalJournalId.
    let invBooks = createInvoice(fixture(), {
      customerId: "cust-1",
      date: "2026-09-01",
      dueDate: "2026-09-30",
      lines: [{ description: "Void test", quantity: 1, unitPrice: 1_000_00 }],
      taxRate: 0,
      notes: "",
    });
    const invId = invBooks.invoices.at(-1)!.id;
    invBooks = recordInvoicePayment(invBooks, {
      invoiceId: invId,
      bankId: "bank-op",
      date: "2026-09-05",
      amount: 1_000_00,
    });
    invBooks = voidInvoice(invBooks, invId, "2026-09-06");
    const voidedRcpt = invBooks.receipts.find((r) => r.invoiceId === invId)!;
    assert.equal(voidedRcpt.status, "void");
    assert.equal(voidedRcpt.recon, "pending");
    assert.ok(voidedRcpt.reversalJournalId);
  });
});

describe("Phase 2 — mergeBooks, statements, party history, forecast & rounding", () => {
  it("mergeBooks deduplicates closeHistory by through, remaps duplicate account codes, and skips orphan child payments", () => {
    let local = fixture();
    local = createInvoice(local, {
      customerId: "cust-1",
      date: "2026-03-01",
      dueDate: "2026-03-31",
      lines: [{ description: "Item", quantity: 1, unitPrice: 10_000_00 }],
      taxRate: 0,
      notes: "",
    });
    const inv = local.invoices[0]!;
    local.closeHistory = [
      {
        through: "2026-01-31",
        closedAt: 1,
        journalId: "j1",
        packetPrinted: true,
        banks: [],
        ar: 0,
        ap: 0,
        tbDebit: 0,
        tbCredit: 0,
      },
    ];

    const incoming = structuredClone(local);
    // Incoming has a payment on the shared invoice + a duplicate closeHistory + an extra closeHistory + a duplicate code 4000 account.
    const withPay = recordInvoicePayment(incoming, {
      invoiceId: inv.id,
      bankId: "bank-op",
      date: "2026-03-05",
      amount: 5_000_00,
    });
    withPay.accounts.push({
      id: "acc-sales-dup",
      code: "4000",
      name: "Sales Dup",
      type: "income",
      system: false,
    });
    withPay.closeHistory.push({
      through: "2026-02-28",
      closedAt: 2,
      journalId: "j2",
      packetPrinted: true,
      banks: [],
      ar: 0,
      ap: 0,
      tbDebit: 0,
      tbCredit: 0,
    });

    const merged = mergeBooks(local, withPay);
    assert.equal(merged.data.closeHistory.length, 2);
    assert.equal(merged.data.accounts.filter((a) => a.code === "4000").length, 1);
    // Orphan payment receipt for skipped local invoice must not be merged.
    assert.equal(merged.data.receipts.length, 0);
  });

  it("customerStatement uses tax-inclusive invoiceTotal and vendorHistory tracks bill payments without subtracting direct checks", () => {
    let data = fixture();
    data = createInvoice(data, {
      customerId: "cust-1",
      date: "2026-09-01",
      dueDate: "2026-09-30",
      lines: [{ description: "Taxed", quantity: 1, unitPrice: 10_000_00 }],
      taxRate: 12,
      notes: "",
    });
    const stmt = customerStatement(data, "cust-1", "2026-09-15")!;
    assert.equal(stmt.lines[0]?.amount, 11_200_00);
    assert.equal(stmt.lines[0]?.open, 11_200_00);

    data = createBill(data, {
      vendorId: "vend-1",
      date: "2026-09-01",
      dueDate: "2026-09-30",
      amount: 5_000_00,
      accountId: "acc-opex",
      memo: "Bill",
      reference: "",
      taxRate: 0,
    });
    const bill = data.bills[0]!;
    data = payBill(data, {
      billId: bill.id,
      bankId: "bank-op",
      date: "2026-09-05",
      amount: 2_000_00,
    });
    data = issueCheck(data, {
      bankId: "bank-op",
      vendorId: "vend-1",
      payee: "Meralco",
      issueDate: "2026-09-06",
      postDate: "2026-09-06",
      amount: 1_500_00,
      memo: "Direct expense",
      accountId: "acc-opex",
    });
    const hist = vendorHistory(data, "vend-1");
    assert.equal(hist[0]?.balance, 3_000_00); // 5,000 bill - 2,000 bill payment; direct check neutral
  });

  it("forecast ignores prior-dated pending checks in add-back, drafts block payments, addBank avoids 1030, and rounding/asOf/CPF invariants hold", () => {
    let data = fixture();
    data = issueCheck(data, {
      bankId: "bank-op",
      vendorId: "vend-1",
      payee: "Meralco",
      issueDate: "2026-09-01",
      postDate: "2026-09-01",
      amount: 10_000_00,
      memo: "Prior pending",
      accountId: "acc-opex",
    });
    const pts = cashForecast(data, 5, "2026-09-10");
    assert.equal(pts[0]?.cash, 140_000_00);

    // Draft invoice blocks payment until finalized to sent.
    data = createInvoice(data, {
      customerId: "cust-1",
      date: "2026-09-10",
      dueDate: "2026-09-30",
      status: "draft",
      lines: [{ description: "Draft", quantity: 1, unitPrice: 1_000_00 }],
      taxRate: 0,
      notes: "",
    });
    const draft = data.invoices.at(-1)!;
    assert.throws(
      () =>
        recordInvoicePayment(data, {
          invoiceId: draft.id,
          bankId: "bank-op",
          date: "2026-09-11",
          amount: 1_000_00,
        }),
      /draft/,
    );
    data = updateInvoiceRecord(data, draft.id, { status: "sent" });
    data = recordInvoicePayment(data, {
      invoiceId: draft.id,
      bankId: "bank-op",
      date: "2026-09-11",
      amount: 1_000_00,
    });
    assert.equal(data.invoices.find((i) => i.id === draft.id)?.status, "paid");

    // addBank must not collide with existing asset account codes; linked -SK blocks parent delete.
    const withBank3 = addBank(data, {
      name: "UnionBank",
      nickname: "Union",
      accountNumber: "99",
      openingBalance: 0,
    });
    const codes = withBank3.accounts.map((a) => a.code);
    assert.equal(new Set(codes).size, codes.length);
    const parentBankId = withBank3.banks.find((b) => !b.isSafekeeping)!.id;
    const withSk = addSafekeepingForBank(withBank3, parentBankId);
    assert.throws(() => removeBank(withSk, parentBankId), /safekeeping/i);

    // Untaxed cash sale edit rescales lines.
    let saleBooks = createCashSale(fixture(), {
      bankId: "bank-op",
      customerId: "cust-1",
      date: "2026-09-10",
      method: "cash",
      notes: "",
      taxRate: 0,
      lines: [{ description: "Item", quantity: 3, unitPrice: 10_000 }],
    });
    const sale = saleBooks.receipts.at(-1)!;
    saleBooks = updateReceipt(saleBooks, sale.id, { amount: 50_000 });
    assert.equal(invoiceSubtotal(saleBooks.receipts.find((r) => r.id === sale.id)!.lines), 50_000);

    // parseAmountToCents rounding, 13th month asOf clamp, SG CPF total = ee + er.
    assert.equal(parseAmountToCents("10.999"), 1100);
    assert.equal(parseAmountToCents(".999"), 100);

    const cpf = computeSgCpfForPeriod(125, "semimonthly");
    assert.equal(cpf.total, cpf.ee + cpf.er);

    let payBooks = payEmployee(fixture(), {
      employeeId: "emp-1",
      amount: 2_250_000,
      date: "2026-03-15",
      bankId: "bank-pay",
      statutory: true,
    });
    payBooks = payEmployee(payBooks, {
      employeeId: "emp-1",
      amount: 2_250_000,
      date: "2026-09-15",
      bankId: "bank-pay",
      statutory: true,
    });
    const midYear = estimate13thMonth(payBooks, payBooks.employees[0]!, 2026, "2026-06-30");
    assert.equal(midYear.postedGross, 2_250_000);
  });
});
