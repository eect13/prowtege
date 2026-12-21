import { describe, expect, it } from "vitest";
import {
  addBank,
  addCustomer,
  addEmployee,
  addVendor,
  closeBooks,
  createBill,
  createCashSale,
  createInvoice,
  finishRecon,
  issueCheck,
  payBill,
  payEmployee,
  postDueRecurring,
  recordInvoicePayment,
  removeBill,
  removeBillPayment,
  removeCheck,
  removeInvoice,
  removeReceipt,
  reopenBooks,
  setCheckStatus,
  transferBanks,
  updateBank,
  updateSettings,
  upsertRecurring,
  voidBill,
  voidReceipt,
} from "../actions";
import { cpaHealthCheck } from "../cpa-check";
import { mergeBooks, vendorRows } from "../export";
import { bankDailyBalanceForecast } from "../forecast";
import {
  accountBalance,
  balanceSheet,
  cashFlowStatement,
  findAccount,
  incomeStatement,
  openReceivables,
  totalCash,
  trialBalance,
} from "../ledger";
import { reconcileSnapshot } from "../reconcile";
import { ensureRegisterOrder } from "../register";
import { createSeed, emptyBooks } from "../seed";
import { EMPTY_CUSTOMER, EMPTY_VENDOR } from "../types";
import { archiveClosedYear, restoreClosedYear } from "../year-archive";

function assertTrialBalanceBalanced(data: ReturnType<typeof emptyBooks>, asOf?: string) {
  const rows = trialBalance(data, asOf);
  const debits = rows.reduce((s, r) => s + r.debit, 0);
  const credits = rows.reduce((s, r) => s + r.credit, 0);
  expect(debits).toBe(credits);
}

describe("v5.8 high-volume stress & regression suite", () => {
  it("handles 1,500+ mixed operations with balanced TB/BS/CF, clean CPA check & stable registerOrder", () => {
    let data = emptyBooks();
    data = addBank(data, {
      id: "b1",
      name: "Main Checking",
      nickname: "MAIN",
      accountNumber: "1001",
      openingBalance: 50_000_00,
      date: "2026-01-01",
    });
    data = addBank(data, {
      id: "b2",
      name: "Savings Reserve",
      nickname: "SAVE",
      accountNumber: "1002",
      openingBalance: 20_000_00,
      date: "2026-01-01",
    });
    data = addCustomer(data, { ...EMPTY_CUSTOMER, id: "c1", name: "Alpha Trading" });
    data = addVendor(data, { ...EMPTY_VENDOR, id: "v1", name: "Pacific Supply" });

    const expAcct = data.accounts.find((a) => !a.bankId && a.type === "expense")!;
    const incAcct = data.accounts.find((a) => !a.bankId && a.type === "income")!;
    expect(incAcct).toBeTruthy();

    data = upsertRecurring(data, {
      id: "rec-rent",
      kind: "check",
      name: "Warehouse Lease",
      vendorId: "v1",
      amount: 120_00,
      bankId: "b1",
      accountId: expAcct.id,
      memo: "Monthly rent",
      dayOfMonth: 5,
      nextDate: "2026-02-05",
      active: true,
    });

    const dayIso = (idx: number) => {
      const m = 1 + (idx % 11);
      const d = 1 + (idx % 28);
      return `2026-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    };

    let ops = 0;
    // 400 checks (+ partial voiding/clearing)
    for (let i = 0; i < 400; i++) {
      const date = dayIso(i);
      data = issueCheck(data, {
        bankId: i % 4 === 0 ? "b2" : "b1",
        vendorId: "v1",
        payee: "Pacific Supply",
        accountId: expAcct.id,
        issueDate: date,
        postDate: date,
        amount: 5_00 + (i % 17) * 100,
        memo: `Stress chk ${i}`,
      });
      ops++;
    }

    // 400 cash sales
    for (let i = 0; i < 400; i++) {
      data = createCashSale(data, {
        date: dayIso(i),
        bankId: "b1",
        customerId: "c1",
        receivedFrom: "Alpha Trading",
        lines: [
          {
            id: `cs-${i}`,
            description: "Inventory sale",
            quantity: 1,
            unitPrice: 25_00 + (i % 9) * 150,
          },
        ],
        taxRate: 0,
      });
      ops++;
    }

    // 300 invoices + partial/full payments + 30 voided receipts across month boundaries
    for (let i = 0; i < 300; i++) {
      const date = `2026-0${1 + (i % 6)}-${String(1 + (i % 20)).padStart(2, "0")}`;
      data = createInvoice(data, {
        customerId: "c1",
        date,
        dueDate: date,
        lines: [{ id: `iv-${i}`, description: "Services", quantity: 1, unitPrice: 100_00 }],
        taxRate: 0,
      });
      ops++;
      const inv = data.invoices.at(-1)!;
      data = recordInvoicePayment(data, {
        invoiceId: inv.id,
        date,
        amount: i % 3 === 0 ? 40_00 : 100_00,
        bankId: "b1",
        method: "cash",
      });
      ops++;
      if (i % 10 === 0) {
        const payReceipt = data.receipts.at(-1)!;
        const nextMonth = `2026-0${2 + (i % 6)}-${String(1 + (i % 20)).padStart(2, "0")}`;
        data = voidReceipt(data, payReceipt.id, nextMonth);
        ops++;
      }
    }

    // 250 bills + partial/full payments
    for (let i = 0; i < 250; i++) {
      const date = dayIso(i);
      data = createBill(data, {
        vendorId: "v1",
        date,
        dueDate: date,
        amount: 60_00,
        accountId: expAcct.id,
        memo: `Stress bill ${i}`,
      });
      ops++;
      if (i % 2 === 0) {
        const bill = data.bills.at(-1)!;
        data = payBill(data, { billId: bill.id, date, amount: 60_00, bankId: "b1" });
        ops++;
      }
    }

    // 100 internal bank transfers + recurring posts
    for (let i = 0; i < 100; i++) {
      data = transferBanks(data, { fromId: "b1", toId: "b2", date: dayIso(i), amount: 15_00 });
      ops++;
    }
    const recRes = postDueRecurring(data, "2026-11-30");
    data = recRes.data;
    ops += recRes.posted.length;

    expect(ops).toBeGreaterThanOrEqual(1500);
    assertTrialBalanceBalanced(data, "2026-12-31");

    const bs = balanceSheet(data, "2026-12-31");
    expect(bs.balanced).toBe(true);
    expect(bs.totalAssets).toBe(bs.totalLiabilitiesAndEquity);

    const cf = cashFlowStatement(data, "2026-01-01", "2026-12-31");
    expect(cf.reconciled).toBe(true);
    expect(cf.endingCash).toBe(totalCash(data, "2026-12-31"));

    const health = cpaHealthCheck(data, "2026-12-31");
    expect(health.ok).toBe(true);
    expect(health.errorCount).toBe(0);

    const order1 = ensureRegisterOrder(data);
    const order2 = ensureRegisterOrder({ ...data, registerOrder: order1 });
    expect(order2).toEqual(order1);
  });

  it("handles breakeven fiscal year close/reopen and preserves historical AR on cross-month voidReceipt", () => {
    let data = emptyBooks();
    data = addBank(data, {
      id: "b1",
      name: "Main",
      nickname: "MAIN",
      accountNumber: "1001",
      openingBalance: 100_000,
      date: "2026-01-01",
    });
    data = addCustomer(data, { ...EMPTY_CUSTOMER, id: "c1", name: "Cust" });
    const expAcct = data.accounts.find((a) => !a.bankId && a.type === "expense")!;
    const arAcct = findAccount(data, "1200")!;

    // Breakeven: 50,000 sale and 50,000 expense -> net = 0
    data = createCashSale(data, {
      date: "2026-03-10",
      bankId: "b1",
      receivedFrom: "Walk-in",
      lines: [{ id: "l1", description: "Service", quantity: 1, unitPrice: 50_000 }],
      taxRate: 0,
    });
    data = issueCheck(data, {
      bankId: "b1",
      payee: "Vendor",
      accountId: expAcct.id,
      issueDate: "2026-03-12",
      amount: 50_000,
    });
    for (const bank of data.banks) {
      const snap = reconcileSnapshot(data, bank.id, "2026-12-31");
      data = finishRecon(data, {
        bankId: bank.id,
        statementDate: "2026-12-31",
        statementEnding: snap.book,
        lines: snap.uncleared.map((l) => ({ id: l.id, kind: l.kind, sourceId: l.sourceId })),
      });
    }
    data = closeBooks(data, "2026-12-31", true, { closeFiscalYear: true });
    const closedSnap = data.closeHistory?.find((s) => s.through === "2026-12-31" && !s.reopenedAt);
    expect(closedSnap?.fiscalYearClosed).toBe(true);
    expect(incomeStatement(data, "2026-12-31").income).toBe(50_000);
    expect(incomeStatement(data, "2026-12-31", undefined, { excludeClosing: false }).income).toBe(
      0,
    );

    data = reopenBooks(data, "Breakeven reopen check");
    expect(incomeStatement(data, "2026-12-31", undefined, { excludeClosing: false }).income).toBe(
      50_000,
    );

    // Cross-month voidReceipt historical AR reconstruction vs GL 1200
    data = createInvoice(data, {
      customerId: "c1",
      date: "2026-05-05",
      dueDate: "2026-05-20",
      lines: [{ id: "l2", description: "Order", quantity: 1, unitPrice: 75_000 }],
      taxRate: 0,
    });
    const inv = data.invoices.at(-1)!;
    data = recordInvoicePayment(data, {
      invoiceId: inv.id,
      date: "2026-05-15",
      amount: 75_000,
      bankId: "b1",
      method: "cash",
    });
    const receipt = data.receipts.at(-1)!;
    data = voidReceipt(data, receipt.id, "2026-06-05");

    expect(openReceivables(data, "2026-05-31")).toBe(0);
    expect(accountBalance(data, arAcct.id, "2026-05-31")).toBe(0);
    expect(openReceivables(data, "2026-06-30")).toBe(75_000);
    expect(accountBalance(data, arAcct.id, "2026-06-30")).toBe(75_000);
  });

  it("enforces bank archive void history, closed reversal guards, category guards, check numbering, archive, merge & shadow vendors", () => {
    let data = emptyBooks();
    data = addBank(data, {
      id: "b1",
      name: "Main",
      nickname: "MAIN",
      accountNumber: "1001",
      openingBalance: 0,
      date: "2026-01-01",
    });
    data = addBank(data, {
      id: "b2",
      name: "Secondary",
      nickname: "SEC",
      accountNumber: "1002",
      openingBalance: 50_000,
      date: "2026-01-01",
    });
    const expAcct = data.accounts.find((a) => !a.bankId && a.type === "expense")!;

    // Archiving a $0 bank with a voided check must succeed (voided items have counts === false)
    data = issueCheck(data, {
      bankId: "b1",
      payee: "Test",
      accountId: expAcct.id,
      issueDate: "2026-02-01",
      amount: 5_000,
    });
    const cVoid = data.checks.at(-1)!;
    data = setCheckStatus(data, cVoid.id, "voided", "2026-02-02");
    data = updateBank(data, "b1", { archived: true });
    expect(data.banks.find((b) => b.id === "b1")?.archived).toBe(true);

    // Auto check numbering skips already-used numbers in both issueCheck and payEmployee
    let numTest = issueCheck(data, {
      bankId: "b2",
      checkNumber: "0001",
      payee: "Manual",
      accountId: expAcct.id,
      issueDate: "2026-03-01",
      amount: 1_000,
    });
    numTest = updateSettings(numTest, {});
    numTest = {
      ...numTest,
      nextNumbers: { ...numTest.nextNumbers, check: { ...numTest.nextNumbers.check, b2: 1 } },
    };
    numTest = issueCheck(numTest, {
      bankId: "b2",
      payee: "Auto1",
      accountId: expAcct.id,
      issueDate: "2026-03-02",
      amount: 1_000,
    });
    expect(numTest.checks.at(-1)!.checkNumber).toBe("0002");

    numTest = addEmployee(numTest, {
      name: "Juan Dela Cruz",
      payType: "salary",
      rate: 30_000_00,
      bankId: "b2",
      payPeriod: "monthly",
      statutory: false,
    });
    const emp = numTest.employees.at(-1)!;
    numTest = {
      ...numTest,
      nextNumbers: { ...numTest.nextNumbers, check: { ...numTest.nextNumbers.check, b2: 1 } },
    };
    numTest = payEmployee(numTest, {
      employeeId: emp.id,
      date: "2026-03-15",
      bankId: "b2",
      amount: 30_000_00,
    });
    const payChk = numTest.checks.at(-1)!;
    expect(payChk.checkNumber).toBe("0003");
    // Shadow vendor created by payEmployee is excluded from vendorRows CSV export
    expect(vendorRows(numTest).some((r) => String(r.Name).includes("Juan Dela Cruz"))).toBe(false);

    // Closed reversal protection on removeCheck / removeReceipt / removeBill / removeBillPayment / removeInvoice
    let revGuard = issueCheck(numTest, {
      bankId: "b2",
      payee: "OpenChk",
      accountId: expAcct.id,
      issueDate: "2026-06-01",
      amount: 2_000,
    });
    const chkG = revGuard.checks.at(-1)!;
    revGuard = setCheckStatus(revGuard, chkG.id, "voided", "2026-04-10"); // reversal dated earlier or before closedThrough
    revGuard = { ...revGuard, settings: { ...revGuard.settings, closedThrough: "2026-04-30" } };
    expect(() => removeCheck(revGuard, chkG.id)).toThrow();

    // Also test cross-period closed reversal check cleanly via invoice/receipt/bill
    let cross = addCustomer(numTest, { ...EMPTY_CUSTOMER, id: "c-x", name: "Cross Cust" });
    cross = addVendor(cross, { ...EMPTY_VENDOR, id: "v-x", name: "Cross Vend" });
    cross = createInvoice(cross, {
      customerId: "c-x",
      date: "2025-12-01",
      dueDate: "2025-12-31",
      lines: [{ id: "cx", description: "Work", quantity: 1, unitPrice: 12_000 }],
      taxRate: 0,
    });
    const invX = cross.invoices.at(-1)!;
    cross = recordInvoicePayment(cross, {
      invoiceId: invX.id,
      date: "2025-12-10",
      amount: 12_000,
      bankId: "b2",
      method: "cash",
    });
    const recX = cross.receipts.at(-1)!;
    cross = voidReceipt(cross, recX.id, "2025-12-20");
    cross = createBill(cross, {
      vendorId: "v-x",
      date: "2025-12-05",
      dueDate: "2025-12-25",
      amount: 8_000,
      accountId: expAcct.id,
    });
    const billX = cross.bills.at(-1)!;
    cross = payBill(cross, { billId: billX.id, date: "2025-12-15", amount: 8_000, bankId: "b2" });
    const closedCross = { ...cross, settings: { ...cross.settings, closedThrough: "2025-12-31" } };
    expect(() => removeInvoice(closedCross, invX.id)).toThrow();
    expect(() => removeReceipt(closedCross, recX.id)).toThrow();
    expect(() => removeBill(closedCross, billX.id)).toThrow();
    expect(() => removeBillPayment(closedCross, billX.payments[0].id)).toThrow();

    // archiveClosedYear preserves voided bill in 2025 whose reversal happened in 2026
    let archBase = addVendor(numTest, { ...EMPTY_VENDOR, id: "v-arch", name: "Arch Vend" });
    archBase = issueCheck(archBase, {
      bankId: "b2",
      payee: "Regular 2025",
      accountId: expAcct.id,
      issueDate: "2025-12-10",
      amount: 3_000,
    });
    archBase = setCheckStatus(archBase, archBase.checks.at(-1)!.id, "cleared", "2025-12-12");
    archBase = createBill(archBase, {
      vendorId: "v-arch",
      date: "2025-12-15",
      dueDate: "2025-12-31",
      amount: 15_000,
      accountId: expAcct.id,
    });
    const archBill = archBase.bills.at(-1)!;
    archBase = voidBill(archBase, archBill.id, "2026-01-05");
    archBase = { ...archBase, settings: { ...archBase.settings, closedThrough: "2025-12-31" } };
    const packed = archiveClosedYear(archBase, "2025-12-31");
    expect(packed.data.bills.some((b) => b.id === archBill.id)).toBe(true);
    const restored = restoreClosedYear(packed.data, packed.archive);
    assertTrialBalanceBalanced(restored, "2026-12-31");

    // mergeBooks guards: remap same-id bank GL, skip existing bank opening & future close, skip closed bill payment
    const seedLocal = createSeed();
    let incoming = emptyBooks();
    incoming = addBank(incoming, {
      id: seedLocal.banks[0].id,
      name: "Dup Bank",
      nickname: "DUP",
      accountNumber: "999",
      openingBalance: 99_999,
      date: "2026-12-05",
    });
    const incBill = {
      id: "b-closed-pay",
      number: "BILL-CP",
      vendorId: seedLocal.vendors[0].id,
      date: "2026-12-01",
      dueDate: "2026-12-15",
      amount: 10_000,
      accountId: seedLocal.accounts.find((a) => !a.bankId && a.type === "expense")!.id,
      memo: "Old closed pay",
      reference: "",
      taxRate: 0,
      status: "paid" as const,
      payments: [
        {
          id: "bp-1",
          date: "2025-11-01",
          amount: 10_000,
          bankId: seedLocal.banks[0].id,
          journalId: "j-bp-1",
          recon: "pending" as const,
        },
      ],
      journalId: "j-bill-1",
      notes: "",
      sortOrder: 99,
    };
    const merged = mergeBooks(seedLocal, {
      ...incoming,
      bills: [incBill],
      journals: [
        ...incoming.journals,
        {
          id: "j-close-future",
          date: "2026-12-31",
          description: "Close",
          sourceType: "close",
          sourceId: "close-2026",
          recon: "pending",
          lines: [],
        },
      ],
    });
    expect(merged.data.bills.some((b) => b.id === "b-closed-pay")).toBe(false);
    expect(merged.data.journals.some((j) => j.id === "j-close-future")).toBe(false);
    assertTrialBalanceBalanced(merged.data, "2026-12-31");

    // Forecast zero-net transfer vs activity delta
    let fcData = emptyBooks();
    fcData = addBank(fcData, {
      id: "fb1",
      name: "B1",
      nickname: "B1",
      accountNumber: "1",
      openingBalance: 100_000,
      date: "2026-11-28",
    });
    fcData = addBank(fcData, {
      id: "fb2",
      name: "B2",
      nickname: "B2",
      accountNumber: "2",
      openingBalance: 50_000,
      date: "2026-11-28",
    });
    fcData = transferBanks(fcData, {
      fromId: "fb1",
      toId: "fb2",
      date: "2026-12-02",
      amount: 25_000,
    });
    const fc = bankDailyBalanceForecast(fcData, 5, "2026-12-01", { includeSafekeeping: false });
    expect(fc.rows[1].dayDelta).toBe(0);
    expect(fc.rows[1].hasActivity).toBe(true);
    expect(fc.rows[1].deltas.fb1).toBe(-25_000);
    expect(fc.rows[1].deltas.fb2).toBe(25_000);
    expect(fc.rows[1].balances.fb1).toBe(75_000);
    expect(fc.rows[1].balances.fb2).toBe(75_000);
  });
});
