import { describe, expect, it } from "vitest";
import {
  addBank,
  addEmployee,
  addExpense,
  addVendor,
  closeBooks,
  createBill,
  createInvoice,
  finishRecon,
  issueCheck,
  payBill,
  payEmployee,
  payEmployees,
  postRecurring,
  recordInvoicePayment,
  reopenBooks,
  setCheckStatus,
  transferBanks,
  updateBillRecord,
  updateInvoiceRecord,
  updateJournalEntry,
  updateSettings,
  upsertRecurring,
  voidBill,
  voidInvoice,
} from "../actions";
import { computeAuPayg } from "../tax/au-bas";
import { pendingByBankId, pendingChecksTotal, spendableCash, totalCash } from "../ledger";
import { postedEmployeePays } from "../tax/payroll-posts";
import { estimate13thMonth, monthsWorkedInYear, withholding1601cRows } from "../tax/ph-bir";
import { reconcileSnapshot } from "../reconcile";
import { cashBook } from "../register";
import { emptyBooks } from "../seed";
import { computeSgCpf } from "../tax/sg-cpf";
import { activePayrollRegime, computeCompanyPayroll } from "../tax/statutory-payroll";
import {
  ALL_STATUTORY_OFF,
  DEFAULT_REGIONAL_MODULES,
  EMPTY_CUSTOMER,
  EMPTY_VENDOR,
  parseForecastDays,
  type FinanceData,
} from "../types";

function cleanBooks(patch?: Partial<FinanceData["settings"]>): FinanceData {
  const base = emptyBooks();
  return {
    ...base,
    settings: {
      ...base.settings,
      taxEnabled: false,
      defaultTaxRate: 0,
      closedThrough: "",
      ...(patch ?? {}),
    },
  };
}

describe("v5.8.3 audit — statutory toggles, 2026 taxes, and accounting fixes", () => {
  it("supports separate PH, US, UK, AU, SG statutory toggles and posts balanced GL journals", () => {
    let data = cleanBooks({ modulePhPayroll: true, currency: "PHP" });
    data = addBank(data, {
      id: "b1",
      name: "BDO",
      nickname: "BDO",
      accountNumber: "1001",
      openingBalance: 10_000_000,
      date: "2026-01-01",
    });

    // PH: SSS only (PhilHealth, Pag-IBIG, TRAIN off)
    data = addEmployee(data, {
      name: "PH Worker",
      payType: "salary",
      rate: 3_000_000,
      bankId: "b1",
      statutoryItems: {
        ...ALL_STATUTORY_OFF,
        phSss: true,
      },
    });
    const phEmp = data.employees[0]!;
    data = payEmployee(data, {
      employeeId: phEmp.id,
      amount: 3_000_000,
      date: "2026-03-15",
      bankId: "b1",
    });
    const phChk = data.checks.at(-1)!;
    const phJrn = data.journals.find((j) => j.id === phChk.journalId)!;
    const phCredits = new Map(
      phJrn.lines
        .filter((l) => l.credit > 0)
        .map((l) => [data.accounts.find((a) => a.id === l.accountId)?.code, l.credit]),
    );
    expect(phCredits.has("2211")).toBe(true);
    expect(phCredits.has("2212")).toBe(false);
    expect(phCredits.has("2213")).toBe(false);
    expect(phCredits.has("2214")).toBe(false);
    expect(phJrn.lines.reduce((s, l) => s + l.debit, 0)).toBe(
      phJrn.lines.reduce((s, l) => s + l.credit, 0),
    );

    // US / UK / AU / SG: payEmployees posts balanced multi-region GL entries and creates 2214 + 5310 lazily
    for (const cfg of [
      { key: "usPayroll" as const, currency: "USD", regime: "us" as const },
      { key: "ukPaye" as const, currency: "GBP", regime: "uk" as const },
      { key: "auBas" as const, currency: "AUD", regime: "au" as const },
      { key: "sgCpf" as const, currency: "SGD", regime: "sg" as const },
    ]) {
      let regData = cleanBooks({ modulePhPayroll: false, currency: cfg.currency });
      regData = updateSettings(regData, {
        modules: { ...DEFAULT_REGIONAL_MODULES, [cfg.key]: true },
      });
      expect(activePayrollRegime(regData.settings)).toBe(cfg.regime);
      regData = addBank(regData, {
        id: "b1",
        name: "Main",
        nickname: "Main",
        accountNumber: "1001",
        openingBalance: 50_000_000,
        date: "2026-01-01",
      });
      regData = addEmployee(regData, {
        name: `${cfg.regime} Emp`,
        payType: "salary",
        rate: 600_000,
        bankId: "b1",
      });
      const res = payEmployees(regData, { date: "2026-04-15", bankId: "b1" });
      expect(res.posted).toBe(1);
      const j = res.data.journals.at(-1)!;
      expect(j.lines.reduce((s, l) => s + l.debit, 0)).toBe(
        j.lines.reduce((s, l) => s + l.credit, 0),
      );
      expect(res.data.accounts.some((a) => a.code === "2214")).toBe(true);
      expect(res.data.accounts.some((a) => a.code === "5310")).toBe(true);
    }

    // Individual AU Super-only toggle produces 0 employee withholding & >0 employer cost
    const auSuperOnly = computeCompanyPayroll({
      regime: "au",
      gross: 500_000,
      period: "monthly",
      toggles: { ...ALL_STATUTORY_OFF, auSuper: true },
    });
    expect(auSuperOnly.employeeDeduct).toBe(0);
    expect(auSuperOnly.net).toBe(500_000);
    expect(auSuperOnly.employerCost).toBeGreaterThan(0);

    // 2026–27 AU & 2026 SG formulas smoke check
    expect(computeAuPayg(2_820_000).payg).toBe(150_000);
    expect(computeSgCpf(40_000)).toEqual({ ordinaryWage: 40_000, ee: 0, er: 6_800, total: 6_800 });
  });

  it("validates forecastDays presets and supports mid-year bank opening asOf tie-out", () => {
    expect(parseForecastDays(60)).toBe(60);
    expect(parseForecastDays(180)).toBe(180);
    expect(parseForecastDays(0)).toBe(90);

    let data = cleanBooks();
    data = addBank(data, {
      id: "b1",
      name: "Jan Bank",
      nickname: "Jan",
      accountNumber: "1",
      openingBalance: 100_000,
      date: "2026-01-01",
    });
    data = addBank(data, {
      id: "b2",
      name: "Jun Bank",
      nickname: "Jun",
      accountNumber: "2",
      openingBalance: 500_000,
      date: "2026-06-15",
    });
    const q1 = cashBook(data, undefined, { dateFrom: "", dateTo: "2026-03-31" });
    expect(q1.opening).toBe(100_000);
    expect(
      q1.opening + q1.lines.filter((l) => l.counts).reduce((s, l) => s + l.deposit - l.payment, 0),
    ).toBe(totalCash(data, "2026-03-31"));
    const jul = cashBook(data, undefined, { dateFrom: "", dateTo: "2026-07-01" });
    expect(jul.opening).toBe(600_000);
    expect(
      jul.opening +
        jul.lines.filter((l) => l.counts).reduce((s, l) => s + l.deposit - l.payment, 0),
    ).toBe(totalCash(data, "2026-07-01"));
  });

  it("excludes future PDCs from asOf cash and pending check totals", () => {
    let data = cleanBooks();
    data = addBank(data, {
      id: "b1",
      name: "Main",
      nickname: "Main",
      accountNumber: "1",
      openingBalance: 100_000,
      date: "2026-01-01",
    });
    const expAcct = data.accounts.find((a) => !a.bankId && a.type === "expense")!;
    data = issueCheck(data, {
      bankId: "b1",
      payee: "PDC Vendor",
      accountId: expAcct.id,
      issueDate: "2026-12-20",
      postDate: "2026-12-20",
      amount: 25_000,
    });
    expect(totalCash(data, "2026-12-02")).toBe(100_000);
    expect(spendableCash(data, "2026-12-02")).toBe(100_000);
    expect(
      pendingChecksTotal(data, undefined, {
        activeOnly: true,
        excludeSafekeeping: true,
        asOf: "2026-12-02",
      }),
    ).toBe(0);
    expect(pendingByBankId(data, "2026-12-02").b1 ?? 0).toBe(0);
    expect(totalCash(data, "2026-12-25")).toBe(75_000);
    expect(pendingByBankId(data, "2026-12-25").b1).toBe(25_000);
  });

  it("preserves reconciliation status on reconciled memo-only edits for transfers and expenses", () => {
    let data = cleanBooks();
    data = addBank(data, {
      id: "b1",
      name: "B1",
      nickname: "B1",
      accountNumber: "1",
      openingBalance: 500_000,
      date: "2026-01-01",
    });
    data = addBank(data, {
      id: "b2",
      name: "B2",
      nickname: "B2",
      accountNumber: "2",
      openingBalance: 0,
      date: "2026-01-01",
    });
    const expAcct = data.accounts.find((a) => !a.bankId && a.type === "expense")!;
    data = addExpense(data, {
      date: "2026-02-05",
      bankId: "b1",
      amount: 10_000,
      accountId: expAcct.id,
      description: "Supplies",
    });
    const expJ = data.journals.at(-1)!;
    data = transferBanks(data, {
      fromBankId: "b1",
      toBankId: "b2",
      amount: 50_000,
      date: "2026-02-06",
      memo: "Fund B2",
    });
    const trfJ = data.journals.at(-1)!;

    const snap1 = reconcileSnapshot(data, "b1", "2026-02-28");
    data = finishRecon(data, {
      bankId: "b1",
      statementDate: "2026-02-28",
      statementEnding: snap1.book,
      lines: [
        { kind: "expense", sourceId: expJ.id },
        { kind: "transfer", sourceId: trfJ.id },
      ],
    });

    // Memo-only edit on reconciled expense (passing same bankId & accountId as post-dialog does)
    data = updateJournalEntry(data, expJ.id, {
      date: expJ.date,
      amount: 10_000,
      bankId: "b1",
      accountId: expAcct.id,
      memo: "Updated memo",
      allowReconciled: true,
    });
    expect(data.journals.find((j) => j.id === expJ.id)?.recon).toBe("reconciled");
    expect(data.reconHistory).toHaveLength(1);

    // Memo-only edit on reconciled transfer (passing same fromBankId & toBankId)
    data = updateJournalEntry(data, trfJ.id, {
      date: trfJ.date,
      amount: 50_000,
      fromBankId: "b1",
      toBankId: "b2",
      memo: "Updated transfer memo",
      allowReconciled: true,
    });
    expect(data.journals.find((j) => j.id === trfJ.id)?.reconByBank?.b1).toBe("reconciled");
    expect(data.reconHistory).toHaveLength(1);
  });

  it("allows voiding stale prior-period invoices and bills into an open reversal period while enforcing payment-date and packed-year guards", () => {
    let data = cleanBooks();
    data = addBank(data, {
      id: "b1",
      name: "Main",
      nickname: "Main",
      accountNumber: "1",
      openingBalance: 1_000_000,
      date: "2026-01-01",
    });
    data = addVendor(data, { ...EMPTY_VENDOR, name: "Acme Vendor" });
    const vendId = data.vendors[0]!.id;
    const custId = "c1";
    data = {
      ...data,
      customers: [{ ...EMPTY_CUSTOMER, id: custId, name: "Acme Cust" }],
    };
    const expAcct = data.accounts.find((a) => !a.bankId && a.type === "expense")!;

    data = createInvoice(data, {
      customerId: custId,
      date: "2026-01-10",
      dueDate: "2026-02-10",
      lines: [{ description: "Work", quantity: 1, unitPrice: 100_000 }],
    });
    const invId = data.invoices[0]!.id;
    data = recordInvoicePayment(data, {
      invoiceId: invId,
      date: "2026-01-15",
      bankId: "b1",
      amount: 50_000,
      method: "cash",
    });
    expect(() => updateInvoiceRecord(data, invId, { date: "2026-01-20" })).toThrow(/payment/i);

    data = createBill(data, {
      vendorId: vendId,
      date: "2026-01-12",
      dueDate: "2026-02-12",
      amount: 80_000,
      accountId: expAcct.id,
      reference: "INV-01",
    });
    const billId = data.bills[0]!.id;
    data = payBill(data, { billId, date: "2026-01-16", bankId: "b1", amount: 20_000 });
    expect(() => updateBillRecord(data, billId, { date: "2026-01-25" })).toThrow(/payment/i);

    const closed = { ...data, settings: { ...data.settings, closedThrough: "2026-01-31" } };
    const voidedInv = voidInvoice(closed, invId, "2026-02-05");
    expect(voidedInv.invoices[0]!.status).toBe("void");
    const voidedBill = voidBill(closed, billId, "2026-02-05");
    expect(voidedBill.bills[0]!.status).toBe("void");

    // Packed year guard on reopenBooks
    const closed2025 = closeBooks(cleanBooks(), "2025-12-31", true);
    const packed2025: FinanceData = {
      ...closed2025,
      journals: [
        ...closed2025.journals,
        {
          id: "jrn-cond-2025",
          date: "2025-12-31",
          description: "Condensed 2025",
          sourceType: "condensed",
          sourceId: "2025-12-31",
          recon: "reconciled",
          lines: [],
        },
      ],
    };
    expect(() => reopenBooks(packed2025, "test")).toThrow(/archived|packed/i);
  });

  it("supports RecurringItem taxRate and excludes bonus/13th-month & post-cutoff voids accurately in payroll", () => {
    let data = cleanBooks({
      taxEnabled: true,
      defaultTaxRate: 12,
      modulePhPayroll: true,
      currency: "PHP",
    });
    data = addBank(data, {
      id: "b1",
      name: "Main",
      nickname: "Main",
      accountNumber: "1",
      openingBalance: 10_000_000,
      date: "2026-01-01",
    });
    data = addVendor(data, { ...EMPTY_VENDOR, name: "ISP Vendor" });
    const vendId = data.vendors[0]!.id;
    const expAcct = data.accounts.find((a) => !a.bankId && a.type === "expense")!;

    data = upsertRecurring(data, {
      kind: "bill",
      name: "Monthly Fiber",
      vendorId: vendId,
      amount: 112_000,
      bankId: "",
      accountId: expAcct.id,
      memo: "Fiber",
      dayOfMonth: 5,
      nextDate: "2026-03-05",
      active: true,
      taxRate: 12,
    });
    data = postRecurring(data, data.recurrences[0]!.id);
    const recBill = data.bills[0]!;
    expect(recBill.taxRate).toBe(12);
    expect(recBill.amount).toBe(112_000);

    // PH 13th month: monthsWorkedInYear stays inclusive, 13th/bonus excluded from postedGrossInYear, historical void respected
    expect(monthsWorkedInYear("2026-03-20", 2026, "2026-12-31")).toBe(10);
    data = addEmployee(data, {
      name: "Ana",
      payType: "salary",
      rate: 1_200_000,
      bankId: "b1",
      hireDate: "2026-01-01",
    });
    const ana = data.employees[0]!;
    data = payEmployee(data, {
      employeeId: ana.id,
      amount: 1_200_000,
      date: "2026-01-30",
      bankId: "b1",
    });
    data = payEmployee(data, {
      employeeId: ana.id,
      amount: 1_200_000,
      date: "2026-02-28",
      bankId: "b1",
    });
    const febChk = data.checks.at(-1)!;
    // Pay 13th-month bonus in Dec (memo includes "13th") — must NOT inflate postedGrossInYear!
    data = payEmployee(data, {
      employeeId: ana.id,
      amount: 1_200_000,
      date: "2026-12-15",
      bankId: "b1",
      memo: "13th month payout",
    });
    const est = estimate13thMonth(data, ana, 2026, "2026-12-31");
    expect(est.postedGross).toBe(2_400_000);

    // Void Feb check in March -> historical report asOf 2026-02-28 STILL sees Feb check; asOf 2026-03-31 excludes it
    data = setCheckStatus(data, febChk.id, "voided", "2026-03-05");
    expect(postedEmployeePays(data, "2026-01-01", "2026-02-28")).toHaveLength(2);
    expect(
      postedEmployeePays(data, "2026-01-01", "2026-03-31").filter((r) => r.period === "2026-02"),
    ).toHaveLength(0);
    expect(withholding1601cRows(data, "2026-01-01", "2026-01-31").length).toBe(1);
  });
});
